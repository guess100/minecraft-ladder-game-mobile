'use strict';
// 진행 회차 엔진: 진행 상태, 응답 접수, 집계, 참가자·발표 화면용 상태 만들기.
//
// 동작 모델
//  - 시작 전에는 대기실. 발표자가 "다음"을 누르면 첫 슬라이드로 들어간다.
//  - 투표형 슬라이드는 띄우는 즉시 응답을 받고, 결과를 바로 보여 준다. "다음"은 다음 슬라이드다.
//    결과 숨김(hidden), 응답 닫기(closed), 정답 공개(shown)는 슬라이드마다 따로 켜고 끈다.
//    정답을 공개하면 그 슬라이드는 더 답을 받지 않는다(공개를 거두면 다시 받는다).
//  - 퀴즈는 wait → ready(준비 3·2·1) → open(제한 시간) → result(자동 공개) → board(순위표) 순서로 간다.
const crypto = require('node:crypto');
const { rid, sha, cleanText, HttpError, bad } = require('./util');
const T = require('./types');

const MAX_PARTICIPANTS = 3000;
const MAX_QUESTIONS_PER_PERSON = 5;
const POLL_ALIVE_MS = 9000;
const PEOPLE_MAX = 300;
const MAX_TIMER_MS = 30 * 60 * 1000;
const QUIZ_READY_MS = 3000; // 퀴즈를 시작하고 보기와 타이머를 열기까지. 늦게 갱신되는 화면도 같은 순간에 시작하게 한다
const REACTIONS = ['heart', 'up', 'down', 'question', 'cat'];
// 무대 테마는 세 가지(종이·컬러 룸·나이트). 예전 여섯 가지 이름으로 저장된 자료와 진행은 가까운 새 테마로 읽는다.
const THEMES = ['paper', 'room', 'night'];
const OLD_THEMES = { light: 'paper', cream: 'paper', lavender: 'room', ocean: 'room', dark: 'night', plum: 'night' };
const themeOf = (id) => (THEMES.includes(id) ? id : OLD_THEMES[id] || 'paper');
// public/js/avatars.js 의 캐릭터·배경·표정 수와 같아야 한다. 표정 0~3은 입장할 때 무작위로 뽑히고, 4~6(놀람·아쉬움·환호)은 장면에서 쓴다.
const AVATAR = { kinds: 32, bgs: 8, moods: 7 };

function cleanSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const reactions = Array.isArray(s.reactions) ? REACTIONS.filter((r) => s.reactions.includes(r)) : REACTIONS.slice();
  return {
    theme: themeOf(s.theme),
    reactions,
    qna: s.qna === 'all' ? 'all' : 'slide',
    qnaModeration: !!s.qnaModeration,
    pace: s.pace === 'audience' ? 'audience' : 'presenter',
    deviceResults: !!s.deviceResults,
    names: !!s.names,
    quizBoard: s.quizBoard === 'final' ? 'final' : 'each',
  };
}
function cleanAvatar(v) {
  const m = /^(\d{1,2})-(\d)-(\d)$/.exec(String(v || ''));
  if (!m || Number(m[1]) >= AVATAR.kinds || Number(m[2]) >= AVATAR.bgs || Number(m[3]) >= AVATAR.moods) throw bad('캐릭터를 다시 골라 주세요.');
  return `${Number(m[1])}-${m[2]}-${m[3]}`;
}
const newState = () => ({ started: false, index: 0, phase: 'open', closed: {}, hidden: {}, shown: {}, seen: {}, voting: {}, revealed: [], hiddenWords: {}, deadline: 0, openedAt: 0, readyAt: 0, timerMs: 0, highlight: null, qnaClosed: false });

class LiveSession {
  constructor(mgr, row) {
    this.mgr = mgr;
    this.db = mgr.db;
    this.id = row.id;
    this.code = row.code;
    this.ownerId = row.owner_id;
    this.presentationId = row.presentation_id;
    this.title = row.title;
    this.status = row.status;
    this.startedAt = row.started_at;
    this.endedAt = row.ended_at;
    this.slides = JSON.parse(row.slides);
    this.settings = cleanSettings(JSON.parse(row.settings || '{}'));
    this.audience = this.settings.pace === 'audience';
    this.lastQuiz = this.slides.map((s) => s.type).lastIndexOf('quiz');
    this.v = Date.now(); // 발표 화면용 버전
    this.pv = this.v; // 참가자용 버전 (슬라이드·단계가 바뀔 때 오른다)
    this.peopleV = 1; // 입장자 목록 버전
    this.participants = new Map(); // pid -> {id, nickname, avatar, named(이름을 정한 때), lastPoll, rxAt}. 이름을 정한 순서로 둔다(마지막이 방금 들어온 사람)
    this.byToken = new Map(); // token_hash -> pid
    this.conns = new Map(); // pid -> Set(ws)
    this.responses = new Map(); // slideId -> Map(pid -> {id, pid, value, at})
    this.questions = new Map(); // id -> {id, pid, text, status, votes:Set, at}
    this.ratings = new Map(); // pid -> stars
    this.rx = Object.fromEntries(REACTIONS.map((r) => [r, 0])); // 반응 누적 수(메모리에만 둔다)
    this.timer = null;
    this.pushTimer = null;
    this.revealTimer = null;
    this.lastOnline = 0;
    this.boardCache = null;
    this.done = []; // 최근에 받은 조작 [번호, 지나간 장면의 것이라 하지 않았나](메모리에만 둔다)

    this.lastActive = this.startedAt; // 발표자나 참가자가 마지막으로 무언가 한 때. 방치된 진행을 가려낸다
    const active = (t) => (this.lastActive = Math.max(this.lastActive, t || 0));
    for (const p of this.db.all('SELECT id, token_hash, nickname, avatar, joined_at FROM participants WHERE session_id=? ORDER BY joined_at, rowid', this.id)) {
      this.participants.set(p.id, { id: p.id, nickname: p.nickname, avatar: p.avatar, named: p.nickname ? p.joined_at : 0, lastPoll: 0, rxAt: 0 });
      this.byToken.set(p.token_hash, p.id);
      active(p.joined_at);
    }
    for (const r of this.db.all('SELECT id, slide_id, participant_id, value, created_at FROM responses WHERE session_id=?', this.id)) {
      this.bucket(r.slide_id).set(r.participant_id, { id: r.id, pid: r.participant_id, value: JSON.parse(r.value), at: r.created_at });
      active(r.created_at);
    }
    for (const q of this.db.all('SELECT id, participant_id, text, status, votes, created_at FROM questions WHERE session_id=?', this.id)) {
      this.questions.set(q.id, { id: q.id, pid: q.participant_id, text: q.text, status: q.status, votes: new Set(JSON.parse(q.votes)), at: q.created_at });
      active(q.created_at);
    }
    for (const r of this.db.all('SELECT participant_id, stars FROM ratings WHERE session_id=?', this.id)) this.ratings.set(r.participant_id, r.stars);
    this.state = Object.assign(newState(), row.state ? JSON.parse(row.state) : null);
    if (!row.state) this.state.phase = this.entryPhase(this.slides[0]);
    // 서버가 다시 켜질 때 열려 있던 문제: 사람들이 하나둘 다시 붙는 동안에는 "모두 답했다"고 볼 수 없어 제한 시간까지 기다린다
    this.noEarly = this.state.phase === 'open' && this.slide.type === 'quiz' ? this.slide.id : '';
    if (this.status === 'live') this.armTimer();
  }

  // ---------- 기본 도우미 ----------
  bucket(slideId) {
    let b = this.responses.get(slideId);
    if (!b) {
      b = new Map();
      this.responses.set(slideId, b);
    }
    return b;
  }
  get slide() {
    return this.slides[this.state.index];
  }
  isPoll(slide) {
    return T.POLL_TYPES.includes(slide.type);
  }
  entryPhase(slide) {
    if (slide.type === 'quiz') return this.state && this.state.revealed.includes(slide.id) ? 'result' : 'wait';
    return slide.type === 'content' ? 'show' : 'open';
  }
  // 화면에 보여 줄 단계
  displayPhase(slide) {
    const st = this.state;
    if (!st.started) return 'lobby';
    if (slide.type === 'quiz') return slide === this.slide ? st.phase : st.revealed.includes(slide.id) ? 'result' : 'wait';
    if (slide.type === 'content') return 'show';
    return this.isClosed(slide) ? 'closed' : 'open';
  }
  // 닫았는가. 모든 슬라이드에서 질문을 받는 발표에서는 질문 받기 스위치가 하나뿐이다: Q&A 슬라이드에서 마감해도 그 스위치가 꺼진다
  isClosed(slide) {
    const st = this.state;
    return slide.type === 'qna' && this.settings.qna === 'all' ? !!st.qnaClosed : !!st.closed[slide.id];
  }
  // 지금 장면의 이름(시작 여부·슬라이드·퀴즈 단계). 발표 화면과 리모컨의 spot()과 같은 글이다
  spot() {
    const st = this.state;
    return `${st.started}|${st.index}|${this.slide.type === 'quiz' ? this.displayPhase(this.slide) : ''}`;
  }
  canAnswer(slide) {
    const st = this.state;
    if (this.status !== 'live' || !st.started) return false;
    if (slide.type === 'quiz') return slide === this.slide && st.phase === 'open';
    if (!this.isPoll(slide) || st.closed[slide.id]) return false;
    if (this.answerShown(slide)) return false; // 정답이 나온 뒤에는 답을 바꾸거나 새로 낼 수 없다
    if (this.votingOf(slide)) return false; // 공감 투표를 시작한 뒤에는 새 응답을 받지 않는다
    return this.audience || slide === this.slide;
  }
  // 주관식 응답의 공감 투표: 0 = 응답 받는 중, 1 = 투표 중, 2 = 투표 끝
  votable(slide) {
    return slide.type === 'open' && !!slide.config.vote && !this.audience;
  }
  votingOf(slide) {
    return this.votable(slide) ? (this.state.voting || {})[slide.id] || 0 : 0;
  }
  // 공감을 줄 의견이 하나라도 있는가(가린 것은 세지 않는다)
  canVote(slide) {
    for (const r of this.bucket(slide.id).values()) for (const e of r.value) if (!e.h) return true;
    return false;
  }
  // 투표형 슬라이드의 정답이 지금 화면에 공개돼 있는가
  answerShown(slide) {
    return this.isPoll(slide) && !!this.state.shown[slide.id] && T.hasCorrect(slide);
  }
  // 휴대폰에 결과를 보내지 않아야 하는 슬라이드인지. "결과를 가린 채 시작"은 발표자가 아직 들르지 않은 슬라이드에도 통한다(각자 속도로 먼저 온 사람)
  isHidden(slide) {
    return !!this.state.hidden[slide.id] || (!!slide.config.hideStart && !(this.state.seen || {})[slide.id]);
  }
  isRevealed(slide) {
    return slide.type === 'quiz' ? this.state.revealed.includes(slide.id) : !!this.state.shown[slide.id];
  }
  boardAfter(slide) {
    return this.settings.quizBoard === 'each' || this.slides.indexOf(slide) === this.lastQuiz;
  }
  // 지금 질문할 수 있는 Q&A 슬라이드들. 각자 넘기는 발표에서는 발표자가 어디에 있든 참가자가 가서 질문한다
  qnaSlides() {
    return this.slides.filter((s) => s.type === 'qna' && (this.audience || s === this.slide));
  }
  qnaVisible() {
    return this.settings.qna === 'all' || this.qnaSlides().length > 0;
  }
  // slide를 주면 그 Q&A 슬라이드에서, 주지 않으면 어디서든 질문을 받고 있는가
  qnaAccepting(slide) {
    if (this.status !== 'live' || !this.state.started) return false;
    if (this.settings.qna === 'all') return !this.state.qnaClosed;
    return this.qnaSlides().some((s) => (!slide || s === slide) && !this.isClosed(s));
  }
  save() {
    this.db.run('UPDATE sessions SET state=? WHERE id=?', JSON.stringify(this.state), this.id);
  }
  bump(forParticipants) {
    this.v++;
    this.boardCache = null;
    if (forParticipants) {
      this.pv++;
      this.pushAll();
    }
  }
  // 자주 바뀌는 내용(질문 목록, 기기에 보여 주는 결과)은 1초에 한 번만 참가자에게 다시 보낸다.
  pushSoon() {
    if (this.pushTimer) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      if (this.status === 'live') {
        this.pv++;
        this.pushAll();
      }
    }, 1000);
    this.pushTimer.unref();
  }
  armTimer() {
    clearTimeout(this.timer);
    this.timer = null;
    const at = this.state.phase === 'ready' ? this.state.readyAt : this.state.deadline;
    if (!at) return;
    const left = at - Date.now();
    const fire = () => this.onDeadline();
    if (left <= 0) fire();
    else {
      this.timer = setTimeout(fire, left + 30);
      this.timer.unref();
    }
  }
  onDeadline() {
    const st = this.state;
    if (this.status !== 'live') return;
    const slide = this.slide;
    if (st.phase === 'ready') {
      this.openQuiz(); // 준비 3·2·1이 끝났다: 보기와 타이머를 함께 연다
      this.save();
      this.bump(true);
      return;
    }
    if (!st.deadline) return;
    st.deadline = 0;
    if (slide.type === 'quiz') {
      if (st.phase === 'open') this.revealQuiz();
    } else if (this.votingOf(slide) === 1) st.voting[slide.id] = 2; // 투표 중이었다면 투표를 마감한다
    else st.closed[slide.id] = true; // 카운트다운이 끝나면 응답을 닫는다
    this.save();
    this.bump(true);
  }

  // ---------- 진행 조작 ----------
  gotoSlide(i) {
    if (!Number.isInteger(i) || i < 0 || i >= this.slides.length) throw bad('없는 슬라이드예요.');
    const st = this.state;
    clearTimeout(this.revealTimer);
    st.started = true;
    st.index = i;
    st.highlight = null;
    st.deadline = 0;
    st.timerMs = 0;
    st.phase = this.entryPhase(this.slides[i]);
    // 처음 들어가는 슬라이드가 "결과를 숨긴 채 시작"이면 숨겨 둔다. 발표자가 한 번 보이게 한 뒤에는 다시 숨기지 않는다.
    const sl = this.slides[i];
    st.seen = st.seen || {};
    if (!st.seen[sl.id]) {
      st.seen[sl.id] = 1;
      if (sl.config.hideStart) st.hidden[sl.id] = true;
      this.startLimit(sl);
    }
    this.armTimer();
  }
  // 제한 시간을 정해 둔 투표형: 처음 띄울 때와 응답을 지우고 다시 받을 때 카운트다운을 시작한다
  startLimit(slide) {
    if (!slide.config.seconds || !this.isPoll(slide) || this.audience) return;
    this.state.timerMs = slide.config.seconds * 1000;
    this.state.deadline = Date.now() + this.state.timerMs;
  }
  startQuiz() {
    this.state.highlight = null; // 크게 띄워 둔 질문은 장면이 바뀌면 내려간다: 시작된 문제를 가리지 않는다
    const wait = this.mgr.quizReadyMs;
    if (!wait) return this.openQuiz();
    this.state.phase = 'ready';
    this.state.readyAt = Date.now() + wait;
    this.armTimer();
    return undefined;
  }
  openQuiz() {
    const st = this.state;
    st.phase = 'open';
    st.readyAt = 0;
    st.openedAt = Date.now();
    st.timerMs = this.slide.config.seconds * 1000;
    st.deadline = st.openedAt + st.timerMs;
    this.armTimer();
    this.maybeRevealEarly(this.slide); // 하다 만 문제를 다시 열었는데 모두 이미 답했으면 시간을 다 기다리지 않는다
  }
  revealQuiz() {
    const st = this.state;
    clearTimeout(this.revealTimer);
    st.phase = 'result';
    st.highlight = null;
    st.deadline = 0;
    if (!st.revealed.includes(this.slide.id)) {
      st.revealed.push(this.slide.id);
      st.revealedAt = st.revealedAt || {};
      st.revealedAt[this.slide.id] = Date.now();
    }
    this.armTimer();
  }
  advance() {
    const st = this.state;
    if (!st.started) return this.gotoSlide(0);
    const slide = this.slide;
    if (slide.type === 'quiz') {
      if (st.phase === 'wait') return this.startQuiz();
      if (st.phase === 'ready') return undefined; // 준비 중에 한 번 더 누른 것은 흘려보낸다
      if (st.phase === 'open') return this.revealQuiz();
      if (st.phase === 'result' && this.boardAfter(slide)) {
        st.phase = 'board';
        st.boardAt = Date.now();
        st.highlight = null;
        return undefined;
      }
    }
    if (st.index < this.slides.length - 1) this.gotoSlide(st.index + 1);
    return undefined;
  }

  // 돌려주는 값: 누른 장면이 이미 지나가서 하지 않았으면 true. 누른 화면이 그것을 보고 "하지 않았어요"라고 말한다
  command(cmd) {
    if (this.status !== 'live') throw new HttpError(409, '이미 끝난 발표예요.');
    // once = 조작의 번호. 답이 오는 길에 끊겨 같은 조작이 다시 오면 두 번 하지 않고 처음과 같은 답을 준다(그사이 새로 받은 응답을 또 지우거나 시간을 두 번 더하지 않는다)
    const before = cmd.once && this.done.find((d) => d[0] === cmd.once);
    if (before) return before[1];
    // from = 누른 사람이 보고 있던 장면. 그사이 장면이 넘어갔으면(느린 회선에서 거듭 눌렀거나, PC와 리모컨이 함께 눌렀거나,
    // 모두 답해 정답이 막 공개됐으면) 아무것도 하지 않는다. 화면은 돌려받은 지금 장면을 그린다
    // slide = 누른 사람이 보고 있던 슬라이드. 한 기기에서 "응답을 지울까요?"를 띄워 둔 사이 다른 기기로 넘어갔으면 엉뚱한 슬라이드의 응답을 지우거나 닫지 않는다
    const late = (cmd.from !== undefined && ['next', 'prev', 'goto', 'reveal'].includes(cmd.type) && String(cmd.from) !== this.spot())
      || (cmd.slide !== undefined && cmd.slide !== this.slide.id);
    if (cmd.once) {
      this.done.push([cmd.once, late]);
      if (this.done.length > 60) this.done.shift();
    }
    if (late) return true;
    this.lastActive = Date.now();
    const st = this.state;
    const slide = this.slide;
    const toggle = (map, want) => {
      const on = typeof want === 'boolean' ? want : !map[slide.id];
      if (on) map[slide.id] = true;
      else delete map[slide.id];
      return on;
    };
    switch (cmd.type) {
      case 'next':
        this.advance();
        break;
      case 'prev':
        if (st.started && st.index > 0) this.gotoSlide(st.index - 1);
        break;
      case 'goto':
        // 이미 떠 있는 슬라이드를 목록에서 다시 골랐다("지금" 줄): 받던 답도 남은 시간도 그대로 둔다.
        // 순위표에서만 정답 장면으로 돌아간다
        if (st.started && cmd.index === st.index) {
          st.highlight = null;
          if (st.phase === 'board') st.phase = 'result';
        } else this.gotoSlide(cmd.index);
        break;
      case 'reveal': // Enter: 퀴즈 시작·정답 공개, 투표형은 정답 표시 켜고 끄기
        st.highlight = null; // 정답이나 투표가 크게 띄운 질문 뒤에서 나오지 않게
        if (!st.started) this.gotoSlide(0);
        else if (slide.type === 'quiz') {
          if (st.phase === 'wait') this.startQuiz();
          else if (st.phase === 'open') this.revealQuiz();
        } else if (this.votable(slide)) {
          // 주관식: Enter로 공감 투표를 시작하고, 다시 누르면 마감한다.
          // on이 있으면 켜라/꺼라: PC와 리모컨이 거의 함께 눌렀을 때 막 시작한 투표가 바로 끝나지 않는다
          st.voting = st.voting || {};
          const going = st.voting[slide.id] === 1;
          const on = typeof cmd.on === 'boolean' ? cmd.on : !going;
          if (on === going || (on && !this.canVote(slide))) break; // 고를 의견이 하나도 없으면 시작하지 않는다: 응답도 투표도 못 하는 화면이 된다
          st.voting[slide.id] = on ? 1 : 2;
          if (on) delete st.hidden[slide.id]; // 휴대폰에서 고르고 있는 의견을 큰 화면에서도 읽을 수 있게 가린 것을 푼다
          st.deadline = 0;
          st.timerMs = 0;
          this.armTimer();
        } else if (T.hasCorrect(slide) && toggle(st.shown, cmd.on)) {
          delete st.hidden[slide.id]; // 휴대폰이 맞았는지 틀렸는지 말하는데 큰 화면만 가려져 있으면 안 된다
          st.deadline = 0;
          st.timerMs = 0;
          this.armTimer();
        }
        break;
      case 'close': // 응답 닫기/다시 열기
        if (!st.started) break;
        if (this.votingOf(slide) === 1) {
          if (cmd.on === false) break; // "다시 받기"는 투표가 끝난 모습에서 누른다: 그새 다른 기기에서 투표를 다시 열었다
          st.voting[slide.id] = 2; // 투표 중에 닫으면 투표가 마감된다
          st.deadline = 0;
          st.timerMs = 0;
          this.armTimer();
        } else if (this.votingOf(slide) === 2) {
          if (cmd.on === true) break;
          delete st.voting[slide.id]; // 너무 일찍 시작한 투표를 물리고 응답을 다시 받는다. 그때까지 받은 공감은 남는다
          delete st.closed[slide.id];
        } else if (slide.type === 'qna' && this.settings.qna === 'all') {
          st.qnaClosed = typeof cmd.on === 'boolean' ? cmd.on : !st.qnaClosed;
        } else if (this.isPoll(slide) || slide.type === 'qna') {
          if (toggle(st.closed, cmd.on)) {
            st.deadline = 0;
            st.timerMs = 0;
            this.armTimer();
          }
        }
        break;
      case 'hide': // 결과 숨기기/보이기. 시작하기 전에는 아직 보이는 결과가 없다: 대기실에서 잘못 누른 것이 첫 질문의 결과를 가리지 않게
        if (st.started && this.isPoll(slide)) toggle(st.hidden, cmd.on);
        break;
      case 'timer': { // 카운트다운 더하기(초). 0이면 취소
        if (!st.started || !this.isPoll(slide)) break;
        const sec = Math.min(MAX_TIMER_MS / 1000, Math.round(Number(cmd.seconds)));
        if (!Number.isFinite(sec)) throw bad('시간을 다시 골라 주세요.');
        if (sec > 0 && (this.votingOf(slide) === 2 || this.answerShown(slide))) break; // 더 받을 것이 없는 장면에서는 세지 않는다
        if (sec <= 0) {
          st.deadline = 0;
          st.timerMs = 0;
        } else {
          const now = Date.now();
          delete st.closed[slide.id];
          const base = st.deadline > now ? st.deadline : now;
          st.deadline = Math.min(now + MAX_TIMER_MS, base + sec * 1000);
          st.timerMs = st.deadline - now;
        }
        this.armTimer();
        break;
      }
      case 'reset': {
        this.db.run('DELETE FROM responses WHERE session_id=? AND slide_id=?', this.id, slide.id);
        this.responses.delete(slide.id);
        st.revealed = st.revealed.filter((x) => x !== slide.id);
        delete st.hiddenWords[slide.id];
        delete st.closed[slide.id];
        delete st.shown[slide.id];
        if (st.revealedAt) delete st.revealedAt[slide.id];
        if (this.noEarly === slide.id) this.noEarly = '';
        if (st.voting) delete st.voting[slide.id];
        if (slide.config.hideStart) st.hidden[slide.id] = true;
        st.deadline = 0;
        st.timerMs = 0;
        if (st.started) {
          st.phase = this.entryPhase(slide);
          this.startLimit(slide);
        }
        this.armTimer();
        break;
      }
      case 'hideResponse': { // 주관식 응답 한 건 숨기기
        for (const b of this.responses.values()) {
          for (const r of b.values()) {
            if (!Array.isArray(r.value)) continue;
            const e = r.value.find((x) => x && x.i === cmd.id);
            if (e) {
              e.h = cmd.hidden === false ? 0 : 1;
              this.db.run('UPDATE responses SET value=? WHERE id=?', JSON.stringify(r.value), r.id);
            }
          }
        }
        break;
      }
      case 'hideWord': {
        const w = T.normWord(String(cmd.word || ''));
        if (!w) break;
        const set = new Set(st.hiddenWords[slide.id] || []);
        if (cmd.hidden === false) set.delete(w);
        else set.add(w);
        st.hiddenWords[slide.id] = [...set];
        break;
      }
      case 'qna': {
        const q = this.questions.get(cmd.id);
        if (!q) break;
        if (cmd.action === 'highlight') { // on이 있으면 켜라/꺼라, 없으면 뒤집는다
          const on = typeof cmd.on === 'boolean' ? cmd.on : st.highlight !== q.id;
          if (on) st.highlight = q.id;
          else if (st.highlight === q.id) st.highlight = null;
        } else {
          const map = { approve: 'visible', unhide: 'visible', hide: 'hidden', answer: 'answered', unanswer: 'visible' };
          if (!map[cmd.action]) throw bad('알 수 없는 조작이에요.');
          q.status = map[cmd.action];
          if (q.status !== 'visible' && st.highlight === q.id) st.highlight = null;
          this.db.run('UPDATE questions SET status=? WHERE id=?', q.status, q.id);
        }
        break;
      }
      case 'qnaClose': // "모든 슬라이드에서 질문 받기"일 때 질문 받기를 닫거나 연다
        st.qnaClosed = typeof cmd.on === 'boolean' ? cmd.on : !st.qnaClosed;
        break;
      case 'end':
        this.end();
        return false;
      default:
        throw bad('알 수 없는 조작이에요.');
    }
    this.save();
    this.bump(true);
    return false;
  }

  end() {
    clearTimeout(this.timer);
    clearTimeout(this.pushTimer);
    clearTimeout(this.revealTimer);
    this.pushTimer = null;
    this.status = 'ended';
    this.endedAt = Date.now();
    this.state.deadline = 0;
    this.db.run("UPDATE sessions SET status='ended', ended_at=?, state=? WHERE id=?", this.endedAt, JSON.stringify(this.state), this.id);
    this.bump(true);
    for (const set of this.conns.values()) for (const ws of set) ws.close(1000, 'ended');
    this.conns.clear();
    this.mgr.forget(this);
  }

  // ---------- 참가자 ----------
  join(token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw bad('기기 정보가 맞지 않아요. 화면을 새로 고쳐 주세요.');
    const th = sha(token);
    let pid = this.byToken.get(th);
    if (!pid) {
      if (this.participants.size >= MAX_PARTICIPANTS) throw new HttpError(429, '참가 인원이 가득 찼어요.');
      pid = rid(9);
      this.db.run('INSERT INTO participants(id, session_id, token_hash, nickname, joined_at, avatar) VALUES(?,?,?,?,?,?)', pid, this.id, th, null, Date.now(), null);
      this.participants.set(pid, { id: pid, nickname: null, avatar: null, lastPoll: 0, rxAt: 0 });
      this.byToken.set(th, pid);
    }
    return pid;
  }
  attach(pid, ws) {
    let set = this.conns.get(pid);
    if (!set) {
      set = new Set();
      this.conns.set(pid, set);
    }
    set.add(ws);
    this.checkOnline();
  }
  detach(pid, ws) {
    const set = this.conns.get(pid);
    if (!set) return;
    set.delete(ws);
    if (!set.size) this.conns.delete(pid);
    this.checkOnline();
  }
  touchPoll(pid) {
    const p = this.participants.get(pid);
    if (p) p.lastPoll = Date.now();
    this.checkOnline();
  }
  isOnline(p, t) {
    return this.conns.has(p.id) || p.lastPoll > t;
  }
  online() {
    const t = Date.now() - POLL_ALIVE_MS;
    let n = 0;
    for (const p of this.participants.values()) if (p.nickname && this.isOnline(p, t)) n++;
    return n;
  }
  checkOnline() {
    const n = this.online();
    if (n !== this.lastOnline) {
      this.lastOnline = n;
      this.v++;
    }
  }
  // 이름과 캐릭터를 정하면 입장이 끝난다. 나중에 바꿀 수도 있다.
  setProfile(pid, nickname, avatar) {
    const p = this.participants.get(pid);
    if (!p) throw bad('참가 정보를 찾지 못했어요. 다시 입장해 주세요.');
    const name = cleanText(nickname, 16);
    if (!name) throw bad('이름을 입력해 주세요.');
    if (this.mgr.isBanned(name)) throw bad('쓸 수 없는 이름이에요. 다른 이름을 적어 주세요.');
    for (const o of this.participants.values()) if (o.id !== pid && o.nickname === name) throw bad('이미 다른 사람이 쓰는 이름이에요.');
    const face = cleanAvatar(avatar);
    if (!p.nickname) {
      // 처음 이름을 정한 순간이 입장이다: 목록의 맨 뒤로 옮겨, 큰 화면이 마지막 사람을 "들어왔어요"로 알리게 한다.
      // (화면을 먼저 열어 두고 이름은 나중에 정하는 사람이 많아서, 접속한 순서와 다르다)
      p.named = Date.now();
      this.participants.delete(pid);
      this.participants.set(pid, p);
    }
    this.lastActive = Date.now();
    p.nickname = name;
    p.avatar = face;
    this.db.run('UPDATE participants SET nickname=?, avatar=? WHERE id=?', name, p.avatar, pid);
    this.peopleV++;
    this.lastOnline = this.online();
    this.bump(false);
    if (!this.state.started) this.pushSoon(); // 대기실의 "몇 명이 함께" 숫자를 새로 알린다
  }

  // once = 보내기 한 번의 번호. 받았다는 답이 돌아가는 길에 끊기면 휴대폰이 같은 것을 다시 보낸다(브라우저가 저 혼자 다시 보내기도 한다).
  // 이미 담은 것이면 두 번 담지 않고, 그사이 질문이 닫혔어도 받았다고 답한다
  wasSent(p, once) {
    return typeof once === 'string' && !!p.sent && p.sent.includes(once);
  }
  noteSent(p, once) {
    if (typeof once !== 'string' || !once || once.length > 24) return;
    p.sent = [...(p.sent || []), once].slice(-30);
  }
  answer(pid, slideId, value, once) {
    if (this.status !== 'live') throw new HttpError(409, '발표가 끝났어요.');
    const p = this.participants.get(pid);
    if (!p) throw bad('참가 정보를 찾지 못했어요. 다시 입장해 주세요.');
    if (!p.nickname) throw bad('먼저 이름을 정하고 입장해 주세요.');
    if (this.wasSent(p, once)) {
      const sl = this.slides.find((s) => s.id === slideId);
      return sl ? this.mineOf(sl, this.bucket(sl.id).get(pid)) : null;
    }
    const st = this.state;
    const slide = this.audience ? this.slides.find((s) => s.id === slideId) : this.slide;
    if (!slide || slide.id !== slideId) throw new HttpError(409, '다른 질문으로 넘어갔어요.');
    if (!this.canAnswer(slide)) throw new HttpError(409, '지금은 응답을 받지 않아요.');
    const b = this.bucket(slide.id);
    const prev = b.get(pid);
    const c = slide.config;
    const now = Date.now();
    this.lastActive = now;
    let v = T.checkAnswer(slide, value);
    if (slide.type === 'quiz') {
      if (prev) throw new HttpError(409, '이미 응답했어요.');
      if (st.deadline && now > st.deadline) throw new HttpError(409, '시간이 끝났어요.');
      v = { choice: v, ms: now - st.openedAt };
    } else if (slide.type === 'open') {
      // 금칙어가 들어간 응답은 거절하지 않고 화면에서만 가린다(결과 화면에서는 볼 수 있다).
      const entry = { i: rid(6), t: v, a: now, h: this.mgr.isBanned(v) ? 1 : 0 };
      if (c.multi && prev) {
        if (prev.value.length >= T.MAX_ENTRIES) throw new HttpError(429, `응답은 ${T.MAX_ENTRIES}개까지 보낼 수 있어요.`);
        v = [...prev.value, entry];
      } else v = [entry];
    } else if (slide.type === 'wordcloud' && c.multi && prev) {
      if (prev.value.length >= T.MAX_CLOUD_WORDS) throw new HttpError(429, `단어는 ${T.MAX_CLOUD_WORDS}개까지 보낼 수 있어요.`);
      v = [...new Set([...prev.value, ...v])].slice(0, T.MAX_CLOUD_WORDS);
    }
    if (prev) {
      prev.value = v;
      prev.at = now;
      this.db.run('UPDATE responses SET value=?, created_at=? WHERE id=?', JSON.stringify(v), now, prev.id);
    } else {
      const r = { id: rid(9), pid, value: v, at: now };
      this.db.run('INSERT INTO responses(id, session_id, slide_id, participant_id, value, hidden, created_at) VALUES(?,?,?,?,?,0,?)', r.id, this.id, slide.id, pid, JSON.stringify(v), now);
      b.set(pid, r);
    }
    this.noteSent(p, once);
    this.bump(false);
    if (this.settings.deviceResults && slide.type !== 'quiz') this.pushSoon();
    if (slide.type === 'quiz') this.maybeRevealEarly(slide);
    return this.mineOf(slide, b.get(pid));
  }
  // 지금 접속해 있는 사람이 모두 이 문제에 답했는가
  allAnswered(slide) {
    const t = Date.now() - POLL_ALIVE_MS;
    const b = this.bucket(slide.id);
    let players = 0;
    for (const p of this.participants.values()) {
      if (!p.nickname || !this.isOnline(p, t)) continue;
      players++;
      if (!b.has(p.id)) return false;
    }
    return players > 0;
  }
  // 접속해 있는 사람이 모두 답했으면 시간을 기다리지 않고 정답을 공개한다.
  // 잠깐 뒤에 한 번 더 센다: 회선이 끊겼다 돌아오는 때에는 먼저 붙은 몇 사람만 보고 닫아 버릴 수 있다.
  maybeRevealEarly(slide) {
    if (this.noEarly === slide.id || !this.allAnswered(slide)) return;
    clearTimeout(this.revealTimer);
    this.revealTimer = setTimeout(() => {
      if (this.status === 'live' && this.slide === slide && this.state.phase === 'open' && this.allAnswered(slide)) {
        this.revealQuiz();
        this.save();
        this.bump(true);
      }
    }, 700);
    this.revealTimer.unref();
  }
  mineOf(slide, r) {
    if (!r) return null;
    if (slide.type === 'quiz') return r.value.choice;
    if (slide.type === 'open') return r.value.map((e) => e.t);
    return r.value;
  }

  react(pid, kind) {
    const p = this.participants.get(pid);
    if (!p || !p.nickname || this.status !== 'live' || !this.settings.reactions.includes(kind)) return;
    const now = Date.now();
    if (now - p.rxAt < 250) return; // 한 사람이 너무 빨리 누르는 것은 버린다
    p.rxAt = now;
    this.rx[kind]++;
    this.v++;
  }

  // o: {once: 질문 하나의 번호, on: 공감을 켜려는지(없으면 뒤집는다)}
  qnaAction(pid, action, payload, o = {}) {
    if (this.status !== 'live') throw new HttpError(409, '발표가 끝났어요.');
    const p = this.participants.get(pid);
    if (!p || !p.nickname) throw bad('먼저 이름을 정하고 입장해 주세요.');
    if (action === 'ask' && this.wasSent(p, o.once)) return;
    if (!this.qnaVisible()) throw new HttpError(409, '지금은 질문을 받지 않아요.');
    this.lastActive = Date.now();
    if (action === 'ask') {
      if (!this.qnaAccepting()) throw new HttpError(409, '지금은 질문을 받지 않아요.');
      const text = cleanText(payload, 150);
      if (!text) throw bad('질문을 입력해 주세요.');
      let mine = 0;
      for (const q of this.questions.values()) if (q.pid === pid) mine++;
      if (mine >= MAX_QUESTIONS_PER_PERSON) throw new HttpError(429, `질문은 ${MAX_QUESTIONS_PER_PERSON}개까지 올릴 수 있어요.`);
      // 금칙어가 들어간 질문은 숨김 상태로 저장한다.
      const status = this.mgr.isBanned(text) ? 'hidden' : this.settings.qnaModeration ? 'pending' : 'visible';
      const q = { id: rid(9), pid, text, status, votes: new Set(), at: Date.now() };
      this.questions.set(q.id, q);
      this.noteSent(p, o.once);
      this.db.run('INSERT INTO questions(id, session_id, participant_id, text, status, votes, created_at) VALUES(?,?,?,?,?,?,?)', q.id, this.id, pid, text, q.status, '[]', q.at);
    } else if (action === 'vote') {
      const q = this.questions.get(payload);
      if (!q || q.status === 'hidden' || q.status === 'pending') throw bad('질문을 찾지 못했어요.');
      if (q.pid === pid) throw bad('내 질문에는 공감할 수 없어요.');
      if (o.on === undefined ? !q.votes.has(pid) : o.on) q.votes.add(pid);
      else q.votes.delete(pid);
      this.db.run('UPDATE questions SET votes=? WHERE id=?', JSON.stringify([...q.votes]), q.id);
    } else throw bad('알 수 없는 요청이에요.');
    this.v++;
    this.pushSoon();
  }

  // ---------- 휴대폰 리모컨 연결 ----------
  // 발표자가 연결 코드를 만들면(QR로 보여 준다) 그 코드를 처음 연 기기 하나만 리모컨이 된다.
  // 코드는 한 번 쓰면 사라지고, 새 코드를 만들면 앞서 연결한 리모컨은 끊긴다.
  newRemoteKey() {
    const key = rid(20);
    this.state.remote = { pair: sha(key), token: null, at: Date.now() };
    this.save();
    return key;
  }
  pairRemote(key) {
    const r = this.state.remote;
    if (this.status !== 'live' || !r || !r.pair || !key || sha(String(key)) !== r.pair) throw new HttpError(403, '연결 코드가 맞지 않거나 이미 사용됐어요. 큰 화면에서 QR을 다시 만들어 주세요.');
    if (Date.now() - r.at > 10 * 60 * 1000) throw new HttpError(403, '연결 코드의 시간이 지났어요. 큰 화면에서 QR을 다시 만들어 주세요.');
    const token = rid(32);
    this.state.remote = { pair: null, token: sha(token), at: Date.now() };
    this.save();
    this.v++;
    return token;
  }
  // past: 끝난 발표도 알아본다. 큰 화면에서 발표를 마쳤을 때 리모컨이 '연결이 끊겼다'가 아니라 '끝났다'고 말할 수 있게
  remoteOk(token, past) {
    const r = this.state.remote;
    return (past || this.status === 'live') && !!r && !!r.token && !!token && sha(String(token)) === r.token;
  }

  // 주관식 응답에 공감을 주거나(on) 거둔다. 한 사람이 줄 수 있는 수는 슬라이드 설정(votes)까지다.
  // on을 주면 두 번 와도 한 번이다: 느린 회선에서 반응이 없어 한 번 더 누른 것이 공감을 도로 거두지 않는다
  vote(pid, slideId, entryId, on) {
    if (this.status !== 'live') throw new HttpError(409, '발표가 끝났어요.');
    const p = this.participants.get(pid);
    if (!p || !p.nickname) throw bad('먼저 이름을 정하고 입장해 주세요.');
    const slide = this.slide;
    if (!slide || slide.id !== slideId) throw new HttpError(409, '다른 질문으로 넘어갔어요.');
    if (this.votingOf(slide) !== 1) throw new HttpError(409, '지금은 공감 투표를 받지 않아요.');
    let target = null;
    let owner = null;
    let used = 0;
    for (const r of this.bucket(slide.id).values()) {
      for (const e of r.value) {
        if ((e.v || []).includes(pid)) used++;
        if (e.i === entryId && !e.h) {
          target = e;
          owner = r;
        }
      }
    }
    if (!target) throw bad('응답을 찾지 못했어요.');
    if (owner.pid === pid) throw bad('내 응답에는 공감할 수 없어요.');
    const list = target.v || [];
    if (on !== undefined && !!on === list.includes(pid)) return;
    if (list.includes(pid)) target.v = list.filter((x) => x !== pid);
    else {
      if (used >= slide.config.votes) throw new HttpError(409, `공감은 ${slide.config.votes}개까지 줄 수 있어요.`);
      target.v = [...list, pid];
    }
    this.db.run('UPDATE responses SET value=? WHERE id=?', JSON.stringify(owner.value), owner.id);
    this.v++; // 발표 화면은 다음 갱신 때 새 숫자를 받는다. 다른 참가자에게는 따로 알리지 않는다.
  }

  rate(pid, stars) {
    const n = Math.round(Number(stars));
    if (!this.participants.has(pid) || !(n >= 1 && n <= 5)) throw bad('별점을 골라 주세요.');
    this.ratings.set(pid, n);
    this.db.run('INSERT INTO ratings(session_id, participant_id, stars) VALUES(?,?,?) ON CONFLICT(session_id, participant_id) DO UPDATE SET stars=excluded.stars', this.id, pid, n);
  }

  // ---------- 점수 ----------
  // was = 가장 최근에 공개한 문제를 빼고 줄 세운 순위. 화면에 보이는 몇 줄이 아니라 모든 참가자를 놓고 세워야 "몇 계단 올랐다"가 맞는다
  leaderboard() {
    if (this.boardCache) return this.boardCache;
    const sum = new Map(); // pid -> {score, ms, score0, ms0}. ms는 정답을 맞히는 데 쓴 시간의 합, 0이 붙은 것은 가장 최근 문제를 뺀 값
    const lastId = this.state.revealed[this.state.revealed.length - 1];
    for (const id of this.state.revealed) {
      const slide = this.slides.find((s) => s.id === id);
      if (!slide) continue;
      for (const r of this.bucket(id).values()) {
        const sc = T.quizScore(slide, r.value);
        if (!(sc > 0)) continue;
        const ms = Number(r.value.ms) || 0;
        const t = sum.get(r.pid) || { score: 0, ms: 0, score0: 0, ms0: 0 };
        t.score += sc;
        t.ms += ms;
        if (id !== lastId) {
          t.score0 += sc;
          t.ms0 += ms;
        }
        sum.set(r.pid, t);
      }
    }
    const rows = [...this.participants.values()]
      .filter((p) => p.nickname)
      .map((p) => Object.assign({ pid: p.id, name: p.nickname, avatar: p.avatar }, sum.get(p.id) || { score: 0, ms: 0, score0: 0, ms0: 0 }));
    // 점수가 높은 사람부터, 점수가 같으면 빨리 맞힌 사람부터. 둘 다 같을 때만 같은 순위다
    const stand = (score, ms, put) => {
      rows.sort((a, b) => b[score] - a[score] || a[ms] - b[ms] || a.name.localeCompare(b.name));
      rows.forEach((r, i) => {
        const up = rows[i - 1];
        r[put] = up && up[score] === r[score] && up[ms] === r[ms] ? up[put] : i + 1;
      });
    };
    stand('score0', 'ms0', 'was');
    stand('score', 'ms', 'rank');
    // 점수가 같은데 시간으로 순위가 갈린 줄. 화면이 "같은 점수는 빨리 맞힌 순"이라고 알려 준다
    const split = (a, b) => !!a && !!b && a.score > 0 && a.score === b.score && a.rank !== b.rank;
    rows.forEach((r, i) => (r.tie = split(r, rows[i - 1]) || split(r, rows[i + 1])));
    this.boardCache = { rows, byPid: new Map(rows.map((r) => [r.pid, r])), moved: rows.some((r) => r.score0 > 0) };
    return this.boardCache;
  }

  // ---------- 화면용 상태 ----------
  qnaList(pid, forHost) {
    const out = [];
    for (const q of this.questions.values()) {
      if (!forHost && (q.status === 'hidden' || q.status === 'pending') && q.pid !== pid) continue;
      out.push({
        id: q.id, text: q.text, votes: q.votes.size, status: q.status, at: q.at,
        voted: pid ? q.votes.has(pid) : undefined, mine: pid ? q.pid === pid : undefined,
      });
    }
    return out.sort((a, b) => b.votes - a.votes || a.at - b.at);
  }
  tallyFor(slide, o = {}) {
    return T.tally(slide, [...this.bucket(slide.id).values()], {
      reveal: o.forExport || this.isRevealed(slide),
      hiddenWords: new Set(this.state.hiddenWords[slide.id] || []),
      voted: o.forExport ? this.votable(slide) : this.votingOf(slide) > 0,
      isBanned: this.mgr.isBanned,
      forHost: !!o.forHost, includeHidden: !!o.includeHidden,
      maxItems: o.forExport ? 5000 : 150, maxWords: o.forExport ? 5000 : 70, maxAnswers: o.forExport ? 5000 : 12,
    });
  }
  // 참가자에게 보내는 슬라이드 한 장
  slideFor(slide, pid) {
    const st = this.state;
    const o = {
      id: slide.id, type: slide.type, question: slide.question,
      config: T.publicConfig(slide, this.isRevealed(slide)),
      open: slide.type === 'qna' ? this.qnaAccepting(slide) : this.canAnswer(slide), phase: this.displayPhase(slide),
      mine: this.mineOf(slide, this.bucket(slide.id).get(pid)),
    };
    if (slide.type === 'quiz' && (o.phase === 'wait' || o.phase === 'ready') && o.mine === null) {
      // 보기는 모두에게 한꺼번에 열린다: 열리기 전에는 몇 개인지만 보낸다.
      // 이미 답한 사람(발표자가 문제를 하다 말고 다른 슬라이드에 다녀왔다)에게는 내 답을 보여 주도록 그대로 보낸다
      o.config.optionCount = (o.config.options || []).length;
      o.config.options = [];
    }
    if (this.answerShown(slide)) {
      // 정답 공개 뒤: 휴대폰은 내 답이 맞았는지 보여 준다. 답하지 않았으면 right는 null
      o.shown = true;
      const mine = this.bucket(slide.id).get(pid);
      o.right = mine ? T.pollRight(slide, mine.value) : null;
    }
    if (this.settings.deviceResults && this.isPoll(slide) && !this.isHidden(slide) && (o.mine !== null || !o.open)) o.tally = this.tallyFor(slide);
    if (this.votable(slide)) {
      const phase = this.votingOf(slide);
      o.voting = phase;
      if (phase) {
        // 투표 중에는 남의 공감 수를 보여 주지 않는다(쏠림 방지). 끝나면 공감 순으로 보여 준다.
        const list = [];
        let used = 0;
        for (const r of this.bucket(slide.id).values()) {
          for (const e of r.value) {
            const mine = (e.v || []).includes(pid);
            if (mine) used++;
            if (e.h) continue;
            list.push({ id: e.i, text: e.t, at: e.a, voted: mine, own: r.pid === pid, votes: phase === 2 ? (e.v || []).length : undefined });
          }
        }
        list.sort(phase === 2 ? (a, b) => b.votes - a.votes || a.at - b.at : (a, b) => a.at - b.at);
        o.entries = list.slice(0, 150).map(({ at, ...x }) => x);
        o.votesLeft = Math.max(0, slide.config.votes - used);
      }
    }
    return o;
  }
  stateFor(pid) {
    const p = this.participants.get(pid);
    const st = this.state;
    const s = this.settings;
    const out = {
      type: 'state', pv: this.pv, status: this.status, title: this.title, theme: s.theme,
      started: st.started, total: this.slides.length, names: s.names, reactions: s.reactions,
      me: p && p.nickname ? { name: p.nickname, avatar: p.avatar } : null,
    };
    if (this.status !== 'live') {
      out.rated = this.ratings.get(pid) || 0;
      if (this.quizzesDone()) {
        const { rows, byPid } = this.leaderboard();
        const me = byPid.get(pid);
        out.score = { total: me ? me.score : 0, rank: me && me.score > 0 ? me.rank : 0, players: rows.length }; // 점수가 없는 순위는 뜻이 없다
      }
      return out;
    }
    if (!st.started) {
      out.phase = 'lobby';
      out.joined = this.lastOnline;
      out.faces = this.lobbyFaces(pid); // 대기실의 "함께하고 있어요" 줄: 먼저 온 다른 사람 몇 명의 캐릭터(이름은 넣지 않는다)
      return out;
    }
    const slide = this.slide;
    out.index = st.index;
    out.phase = this.displayPhase(slide);
    out.slide = this.slideFor(slide, pid);
    if (st.deadline) {
      out.deadline = st.deadline;
      out.timerMs = st.timerMs;
    }
    out.now = Date.now();
    if (out.phase === 'ready') out.readyMs = Math.max(0, st.readyAt - out.now); // 보기가 열리기까지 남은 시간
    if (slide.type === 'quiz' && (st.phase === 'result' || st.phase === 'board')) {
      const r = this.bucket(slide.id).get(pid);
      const me = this.leaderboard().byPid.get(pid);
      out.quiz = {
        answered: !!r, right: r ? T.quizRight(slide, r.value) : false, got: r ? T.quizScore(slide, r.value) : 0,
        total: me ? me.score : 0, rank: me ? me.rank : null, tie: !!me && me.tie, players: this.leaderboard().rows.length,
        final: st.phase === 'board' && st.index === this.lastQuiz,
        age: st.phase === 'board' ? out.now - (st.boardAt || 0) : 0, // 순위표가 나온 지 얼마나 됐나
        last: st.index === this.lastQuiz, // 이 발표의 마지막 퀴즈: "다음 문제에서 만회" 같은 말을 하지 않는다
        late: !r && !!p && p.named > ((st.revealedAt || {})[slide.id] || Infinity), // 정답이 나온 뒤에 들어온 사람: 시간 초과가 아니다
        ms: r ? Number(r.value.ms) || 0 : 0, // 이 문제에 답하기까지 걸린 시간
      };
      if (out.quiz.final) Object.assign(out.quiz, this.quizRecap(pid));
    }
    if (this.qnaVisible()) {
      out.qna = this.qnaList(pid, false);
      out.qnaOpen = this.qnaAccepting();
      out.qnaAll = this.settings.qna === 'all'; // 아니면 Q&A 슬라이드에서만 질문한다: 다른 슬라이드에는 질문하기 단추를 두지 않는다
    }
    if (this.audience) out.deck = this.slides.map((x) => this.slideFor(x, pid));
    return out;
  }

  pushAll() {
    for (const [pid, set] of this.conns) {
      const msg = JSON.stringify(this.stateFor(pid));
      for (const ws of set) if (ws.readyState === 1) ws.send(msg);
    }
  }

  namedCount() {
    let n = 0;
    for (const p of this.participants.values()) if (p.nickname) n++;
    return n;
  }
  people() {
    const list = [];
    for (const p of this.participants.values()) if (p.nickname) list.push([p.nickname, p.avatar]);
    return list.slice(-PEOPLE_MAX);
  }

  // 대기실에서 휴대폰에 보여 줄 캐릭터: 가장 먼저 이름을 정한 사람부터 다섯(보는 사람 자신은 뺀다).
  // 참가자마다 목록 전체를 훑지 않게, 앞의 여섯 명만 한 번 골라 두고 누가 이름·캐릭터를 정할 때만 다시 고른다.
  lobbyFaces(pid) {
    if (!this._faces || this._faces.v !== this.peopleV) {
      const list = [];
      for (const [id, p] of this.participants) {
        if (p.nickname) list.push([id, p.avatar]);
        if (list.length >= 6) break;
      }
      this._faces = { v: this.peopleV, list };
    }
    return this._faces.list.filter((x) => x[0] !== pid).slice(0, 5).map((x) => x[1]);
  }
  // 정답까지 공개한 퀴즈의 수. 하다 말고 건너뛴 문제는 점수에도, 요약에도 들어가지 않는다
  quizzesDone() {
    return this.slides.filter((s) => s.type === 'quiz' && this.state.revealed.includes(s.id)).length;
  }
  // 마지막 순위 화면에 붙이는 내 퀴즈 요약: 맞힌 문제 수 / 문제 수, 맞힌 문제의 평균 시간, 한 문제에서 얻은 가장 높은 점수
  quizRecap(pid) {
    const quizzes = this.quizzesDone();
    let rights = 0, ms = 0, best = 0;
    for (const sl of this.slides) {
      if (sl.type !== 'quiz' || !this.state.revealed.includes(sl.id)) continue;
      const r = this.bucket(sl.id).get(pid);
      if (!r || !T.quizRight(sl, r.value)) continue;
      rights++;
      ms += Number(r.value.ms) || 0;
      best = Math.max(best, T.quizScore(sl, r.value));
    }
    return { quizzes, rights, avgMs: rights ? Math.round(ms / rights) : 0, best };
  }

  // 방금 답한 사람들의 캐릭터(최대 3, 가장 최근이 마지막). 이름과 답은 넣지 않는다.
  // 답한 사람이 셋이 되기 전에는 비워 둔다(한두 명일 때 결과를 공개하면 누구의 답인지 드러난다).
  recentFaces(b) {
    if (b.size < 3) return [];
    const last = [...b.values()].sort((x, y) => y.at - x.at).slice(0, 3).reverse();
    return last.map((r) => (this.participants.get(r.pid) || {}).avatar).filter(Boolean);
  }
  // 퀴즈 정답 공개 화면의 "맞힌 사람" 줄: 빨리 맞힌 순서의 캐릭터(최대 14), 맞힌 사람 수, 가장 빨랐던 사람.
  // 퀴즈는 순위표에 이름과 점수가 나오는 놀이라서 맞힌 사람을 보여 준다. 틀린 사람과 고른 답은 넣지 않는다.
  quizWinners(slide, b) {
    const right = [];
    for (const r of b.values()) {
      const p = this.participants.get(r.pid);
      if (p && p.nickname && T.quizRight(slide, r.value)) right.push({ name: p.nickname, avatar: p.avatar, ms: Number(r.value.ms) || 0 });
    }
    right.sort((x, y) => x.ms - y.ms || x.name.localeCompare(y.name));
    return { n: right.length, faces: right.slice(0, 14).map((x) => x.avatar), fast: right[0] || null };
  }

  // 발표 화면(폴링)용 상태. peek=true면 숨긴 결과와 발표자 메모도 준다(리모컨용).
  // pk는 화면이 이미 가진 입장자 목록 버전. 다르면 목록을 다시 보낸다.
  hostView(peek, pk) {
    const st = this.state;
    const slide = this.slide;
    const b = this.bucket(slide.id);
    const phase = this.displayPhase(slide);
    const isQuiz = slide.type === 'quiz';
    const hidden = !!st.hidden[slide.id];
    let showTally = false;
    if (isQuiz) showTally = st.phase === 'result' || st.phase === 'board';
    else if (this.isPoll(slide)) showTally = st.started && (peek || !hidden);
    const out = {
      v: this.v, id: this.id, status: this.status, code: this.code, title: this.title,
      started: st.started, index: st.index, total: this.slides.length, phase,
      atEnd: st.started && st.index === this.slides.length - 1 && !(isQuiz && (st.phase === 'wait' || st.phase === 'ready' || st.phase === 'open' || (st.phase === 'result' && this.boardAfter(slide)))),
      hidden, closed: this.isClosed(slide), shown: !!st.shown[slide.id], accepting: this.canAnswer(slide),
      participants: this.lastOnline, joined: this.namedCount(), answered: b.size,
      slide: { id: slide.id, type: slide.type, question: slide.question, config: T.publicConfig(slide, this.isRevealed(slide)) },
      tally: showTally ? this.tallyFor(slide, { forHost: true, includeHidden: !!peek && slide.type === 'open' }) : null,
      now: Date.now(), deadline: st.deadline, timerMs: st.timerMs,
      rx: this.rx, settings: this.settings, pk: this.peopleV,
    };
    if (phase === 'ready') out.readyMs = Math.max(0, st.readyAt - out.now);
    if (String(pk) !== String(this.peopleV)) out.people = this.people();
    // 큰 화면의 "방금 답했어요" 줄에 쓰는 캐릭터. 집계가 화면에 보이지 않을 때만 준다:
    // 막대가 자라는 순간에 캐릭터가 함께 나타나면 누가 무엇을 골랐는지 이어 볼 수 있기 때문이다.
    if (st.started && !showTally && (this.isPoll(slide) || (isQuiz && st.phase === 'open'))) out.recent = this.recentFaces(b);
    if (isQuiz && st.phase === 'result') out.winners = this.quizWinners(slide, b);
    if (isQuiz && st.phase === 'board') {
      const { rows, moved } = this.leaderboard();
      const got = (pid) => (b.has(pid) ? T.quizScore(slide, b.get(pid).value) : 0); // 지난 문제로 돌아왔으면 그 문제에서 얻은 점수(휴대폰의 "이번 문제"와 같다)
      const fresh = moved && st.revealed[st.revealed.length - 1] === slide.id; // 오르내림은 방금 푼 문제의 순위표에서만, 앞선 점수가 있을 때만 말한다
      const top = rows.slice(0, 10);
      out.board = top.map((r) => ({ name: r.name, avatar: r.avatar, score: r.score, rank: r.rank, gain: got(r.pid), was: fresh ? r.was : undefined }));
      out.tie = top.some((r) => r.tie);
      out.final = st.index === this.lastQuiz;
      out.quizzes = this.quizzesDone(); // 점수에 들어간 문제 수: 건너뛴 문제는 세지 않는다
    }
    const all = this.qnaList(null, true);
    out.qnaCount = all.filter((q) => q.status === 'visible').length;
    out.pending = all.filter((q) => q.status === 'pending').length;
    out.qna = peek ? all : all.filter((q) => q.status === 'visible' || q.status === 'answered');
    out.highlight = st.highlight;
    if (this.votable(slide)) {
      out.votable = true;
      out.voting = this.votingOf(slide);
      out.canVote = this.canVote(slide);
      if (out.voting) {
        const voters = new Set();
        for (const r of b.values()) for (const e of r.value) for (const x of e.v || []) voters.add(x);
        out.voters = voters.size;
      }
    }
    out.qnaOpen = this.qnaAccepting(slide.type === 'qna' ? slide : undefined);
    out.remote = st.remote && st.remote.token ? 'paired' : st.remote && st.remote.pair ? 'waiting' : 'none';
    out.boardNext = isQuiz && st.phase === 'result' && this.boardAfter(slide);
    out.finalNext = out.boardNext && this.slides.indexOf(slide) === this.lastQuiz; // 다음에 나올 순위표가 최종 순위다
    if (peek) {
      out.notes = slide.notes || '';
      out.slideTitles = this.slides.map((s) => ({ type: s.type, question: s.question }));
    }
    return out;
  }

  // 결과 화면·내보내기용 전체 집계
  results() {
    const stars = [...this.ratings.values()];
    return {
      id: this.id, title: this.title, status: this.status, code: this.code, settings: this.settings,
      startedAt: this.startedAt, endedAt: this.endedAt, joined: this.namedCount(),
      rating: { count: stars.length, avg: stars.length ? Math.round((stars.reduce((a, b) => a + b, 0) / stars.length) * 10) / 10 : 0, dist: [1, 2, 3, 4, 5].map((k) => stars.filter((x) => x === k).length) },
      slides: this.slides.map((slide) => ({
        id: slide.id, type: slide.type, question: slide.question, config: slide.config,
        tally: slide.type === 'qna' || slide.type === 'content' ? null : this.tallyFor(slide, { forHost: true, forExport: true, includeHidden: true }),
        qna: slide.type === 'qna' ? this.qnaList(null, true) : undefined,
      })),
      qna: this.settings.qna === 'all' && !this.slides.some((s) => s.type === 'qna') ? this.qnaList(null, true) : undefined,
      quizzes: this.quizzesDone(),
      board: this.slides.some((s) => s.type === 'quiz') ? this.leaderboard().rows.map((r) => ({ name: r.name, avatar: r.avatar, score: r.score, rank: r.rank })) : null,
    };
  }
}

class Manager {
  constructor(db, opts = {}) {
    this.db = db;
    this.quizReadyMs = Number.isFinite(opts.quizReadyMs) && opts.quizReadyMs >= 0 ? opts.quizReadyMs : QUIZ_READY_MS;
    this.live = new Map(); // id -> LiveSession
    this.byCode = new Map(); // code -> LiveSession
    this.ended = new Map(); // code -> {s, until}
    this.banned = [];
    this.isBanned = (text) => {
      if (!this.banned.length) return false;
      const t = String(text).toLowerCase().replace(/\s+/g, '');
      return this.banned.some((w) => t.includes(w));
    };
    this.loadBanned();
    for (const row of db.all("SELECT * FROM sessions WHERE status='live'")) {
      const s = new LiveSession(this, row);
      this.live.set(s.id, s);
      this.byCode.set(s.code, s);
    }
    this.tick = setInterval(() => {
      for (const s of this.live.values()) s.checkOnline();
      const t = Date.now();
      for (const [code, e] of this.ended) if (e.until < t) this.ended.delete(code);
    }, 3000);
    this.tick.unref();
  }
  loadBanned() {
    const list = this.db.setting('bannedWords', []);
    this.banned = (Array.isArray(list) ? list : []).map((w) => String(w).toLowerCase().replace(/\s+/g, '')).filter(Boolean);
  }
  newCode() {
    for (let i = 0; i < 200; i++) {
      const code = String(100000 + crypto.randomInt(900000));
      if (!this.byCode.has(code) && !this.ended.has(code)) return code;
    }
    throw new HttpError(503, '참여 코드를 만들지 못했어요. 잠시 뒤에 다시 해 주세요.');
  }
  start(user, pres) {
    const { slides, problems, where } = T.prepareForStart(JSON.parse(pres.slides));
    if (problems.length) throw new HttpError(400, problems.join('\n'), { problems: where });
    const id = rid(12);
    const code = this.newCode();
    this.db.run(
      'INSERT INTO sessions(id, presentation_id, owner_id, title, code, status, settings, slides, state, started_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      id, pres.id, user.id, pres.title, code, 'live', JSON.stringify(cleanSettings(JSON.parse(pres.settings || '{}'))), JSON.stringify(slides), null, Date.now()
    );
    const s = new LiveSession(this, this.db.get('SELECT * FROM sessions WHERE id=?', id));
    s.save();
    this.live.set(id, s);
    this.byCode.set(code, s);
    return s;
  }
  // 같은 발표 자료로 아직 진행 중인 회차들
  liveOf(presId) {
    return [...this.live.values()].filter((s) => s.presentationId === presId && s.status === 'live');
  }
  forget(s) {
    this.live.delete(s.id);
    if (this.byCode.get(s.code) === s) this.byCode.delete(s.code);
    // 참가자가 "끝났습니다" 화면과 별점을 볼 수 있게 30분 동안 코드를 기억한다.
    this.ended.set(s.code, { s, until: Date.now() + 30 * 60 * 1000 });
  }
  // 진행 중인 발표가 없는 코드에 알맞은 안내. 끝난 지 30분이 안 됐으면 잘못된 코드가 아니라 끝난 발표라고 알려 준다.
  goneFor(code) {
    const e = this.ended.get(String(code));
    return e ? { ended: true, title: e.s.title, theme: e.s.settings.theme, message: '이미 끝난 발표예요.' } : { ended: false, message: '진행 중인 발표를 찾지 못했어요. 코드를 다시 확인해 주세요.' };
  }
  // 방금 끝난 발표에 이미 참가했던 기기인지 확인한다. 맞으면 {s, pid}.
  endedFor(code, token) {
    const e = this.ended.get(String(code));
    if (!e || typeof token !== 'string') return null;
    const pid = e.s.byToken.get(sha(token));
    return pid ? { s: e.s, pid } : null;
  }
  // 종료된 회차도 결과를 볼 수 있게 읽기 전용으로 불러온다.
  load(id) {
    const s = this.live.get(id);
    if (s) return s;
    const row = this.db.get('SELECT * FROM sessions WHERE id=?', id);
    return row ? new LiveSession(this, row) : null;
  }
  stop() {
    clearInterval(this.tick);
    for (const s of this.live.values()) {
      clearTimeout(s.timer);
      clearTimeout(s.pushTimer);
      clearTimeout(s.revealTimer);
    }
  }
}

module.exports = { Manager, LiveSession, cleanSettings, themeOf, REACTIONS, THEMES, AVATAR };
