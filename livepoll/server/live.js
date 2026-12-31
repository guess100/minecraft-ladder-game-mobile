'use strict';
// 진행 회차 엔진: 진행 상태, 응답 접수, 집계, 참가자·발표 화면용 상태 만들기.
const { rid, sha, cleanText, HttpError, bad } = require('./util');
const T = require('./types');

const MAX_PARTICIPANTS = 3000;
const MAX_QUESTIONS_PER_PERSON = 5;
const POLL_ALIVE_MS = 9000;
const POLL_TYPES = ['choice', 'wordcloud', 'open', 'scale', 'ranking'];

class LiveSession {
  constructor(mgr, row) {
    this.mgr = mgr;
    this.db = mgr.db;
    this.id = row.id;
    this.code = row.code;
    this.ownerId = row.owner_id;
    this.title = row.title;
    this.status = row.status;
    this.startedAt = row.started_at;
    this.endedAt = row.ended_at;
    this.slides = JSON.parse(row.slides);
    this.settings = JSON.parse(row.settings || '{}');
    this.needName = !!this.settings.names || this.slides.some((s) => s.type === 'quiz');
    this.v = Date.now(); // 발표 화면용 버전
    this.pv = this.v; // 참가자용 버전 (슬라이드·단계가 바뀔 때만 오른다)
    this.participants = new Map(); // pid -> {id, nickname, seq, lastPoll}
    this.byToken = new Map(); // token_hash -> pid
    this.conns = new Map(); // pid -> Set(ws)
    this.responses = new Map(); // slideId -> Map(pid -> {id, pid, value, hidden, at})
    this.questions = new Map(); // id -> {id, pid, text, status, votes:Set, at}
    this.timer = null;
    this.qnaTimer = null;
    this.lastOnline = 0;
    this.boardCache = null;

    for (const p of this.db.all('SELECT id, token_hash, nickname FROM participants WHERE session_id=? ORDER BY joined_at, rowid', this.id)) {
      this.participants.set(p.id, { id: p.id, nickname: p.nickname, seq: this.participants.size + 1, lastPoll: 0 });
      this.byToken.set(p.token_hash, p.id);
    }
    for (const r of this.db.all('SELECT id, slide_id, participant_id, value, hidden, created_at FROM responses WHERE session_id=?', this.id)) {
      this.bucket(r.slide_id).set(r.participant_id, { id: r.id, pid: r.participant_id, value: JSON.parse(r.value), hidden: !!r.hidden, at: r.created_at });
    }
    for (const q of this.db.all('SELECT id, participant_id, text, status, votes, created_at FROM questions WHERE session_id=?', this.id)) {
      this.questions.set(q.id, { id: q.id, pid: q.participant_id, text: q.text, status: q.status, votes: new Set(JSON.parse(q.votes)), at: q.created_at });
    }
    const st = row.state ? JSON.parse(row.state) : null;
    this.state = st || { index: 0, phase: this.seq(this.slides[0])[0], resultsHidden: false, revealed: [], hiddenWords: {}, deadline: 0, openedAt: 0, highlight: null };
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
  seq(slide) {
    const s = this.settings;
    const pre = s.autoOpen === false ? ['wait'] : [];
    switch (slide.type) {
      case 'content':
        return ['show'];
      case 'qna':
        return ['open', 'closed'];
      case 'quiz':
        return ['wait', 'open', 'closed', 'result', 'board'];
      default:
        return s.liveResults === false ? [...pre, 'open', 'closed', 'result'] : [...pre, 'open', 'result'];
    }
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
  armTimer() {
    clearTimeout(this.timer);
    this.timer = null;
    const st = this.state;
    if (this.slide.type !== 'quiz' || st.phase !== 'open' || !st.deadline) return;
    const left = st.deadline - Date.now();
    const close = () => {
      if (this.status === 'live' && this.state.phase === 'open' && this.slide.type === 'quiz') {
        this.state.phase = 'closed';
        this.save();
        this.bump(true);
      }
    };
    if (left <= 0) close();
    else {
      this.timer = setTimeout(close, left + 30);
      this.timer.unref();
    }
  }

  // ---------- 진행 조작 ----------
  setPhase(phase) {
    const st = this.state;
    const slide = this.slide;
    if (!this.seq(slide).includes(phase) && !(phase === 'wait' && POLL_TYPES.includes(slide.type))) throw bad('이 슬라이드에서 쓸 수 없는 단계입니다.');
    st.phase = phase;
    if (phase === 'open') {
      st.openedAt = Date.now();
      st.deadline = slide.type === 'quiz' ? st.openedAt + slide.config.seconds * 1000 : 0;
    } else st.deadline = 0;
    if (slide.type === 'quiz' && (phase === 'result' || phase === 'board') && !st.revealed.includes(slide.id)) st.revealed.push(slide.id);
    this.armTimer();
  }
  firstPhaseFor(slide) {
    const q = this.seq(slide);
    if (slide.type === 'quiz' && this.state.revealed.includes(slide.id)) return 'result';
    if (this.bucket(slide.id).size > 0 && q.includes('result')) return 'result';
    return q[0];
  }
  gotoSlide(i) {
    if (!Number.isInteger(i) || i < 0 || i >= this.slides.length) throw bad('없는 슬라이드입니다.');
    this.state.index = i;
    this.state.highlight = null;
    this.state.resultsHidden = false;
    this.setPhase(this.firstPhaseFor(this.slides[i]));
  }
  advance() {
    const q = this.seq(this.slide);
    const i = q.indexOf(this.state.phase);
    if (i >= 0 && i < q.length - 1) this.setPhase(q[i + 1]);
    else if (i < 0) this.setPhase(q[0]);
    else if (this.state.index < this.slides.length - 1) this.gotoSlide(this.state.index + 1);
    else return false;
    return true;
  }

  command(cmd) {
    if (this.status !== 'live') throw new HttpError(409, '이미 종료된 진행입니다.');
    const st = this.state;
    const slide = this.slide;
    switch (cmd.type) {
      case 'next':
        this.advance();
        break;
      case 'prev':
        if (st.index > 0) this.gotoSlide(st.index - 1);
        break;
      case 'goto':
        this.gotoSlide(cmd.index);
        break;
      case 'phase':
        this.setPhase(String(cmd.phase));
        break;
      case 'toggleResults':
        st.resultsHidden = !st.resultsHidden;
        break;
      case 'reset': {
        this.db.run('DELETE FROM responses WHERE session_id=? AND slide_id=?', this.id, slide.id);
        this.responses.delete(slide.id);
        st.revealed = st.revealed.filter((x) => x !== slide.id);
        delete st.hiddenWords[slide.id];
        this.setPhase(this.seq(slide)[0]);
        break;
      }
      case 'hideResponse': {
        for (const b of this.responses.values())
          for (const r of b.values())
            if (r.id === cmd.id) {
              r.hidden = !!cmd.hidden;
              this.db.run('UPDATE responses SET hidden=? WHERE id=?', r.hidden ? 1 : 0, r.id);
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
        if (cmd.action === 'highlight') st.highlight = st.highlight === q.id ? null : q.id;
        else {
          const map = { approve: 'visible', unhide: 'visible', hide: 'hidden', answer: 'answered', unanswer: 'visible' };
          if (!map[cmd.action]) throw bad('알 수 없는 조작입니다.');
          q.status = map[cmd.action];
          if (q.status !== 'visible' && st.highlight === q.id) st.highlight = null;
          this.db.run('UPDATE questions SET status=? WHERE id=?', q.status, q.id);
        }
        break;
      }
      case 'end':
        this.end();
        return;
      default:
        throw bad('알 수 없는 조작입니다.');
    }
    this.save();
    this.bump(true);
  }

  end() {
    clearTimeout(this.timer);
    clearTimeout(this.qnaTimer);
    this.status = 'ended';
    this.endedAt = Date.now();
    this.db.run("UPDATE sessions SET status='ended', ended_at=?, state=? WHERE id=?", this.endedAt, JSON.stringify(this.state), this.id);
    this.bump(true);
    for (const set of this.conns.values()) for (const ws of set) ws.close(1000, 'ended');
    this.conns.clear();
    this.mgr.forget(this);
  }

  // ---------- 참가자 ----------
  join(token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw bad('기기 정보가 올바르지 않습니다.');
    const th = sha(token);
    let pid = this.byToken.get(th);
    if (!pid) {
      if (this.participants.size >= MAX_PARTICIPANTS) throw new HttpError(429, '참가 인원이 가득 찼습니다.');
      pid = rid(9);
      this.db.run('INSERT INTO participants(id, session_id, token_hash, nickname, joined_at) VALUES(?,?,?,?,?)', pid, this.id, th, null, Date.now());
      this.participants.set(pid, { id: pid, nickname: null, seq: this.participants.size + 1, lastPoll: 0 });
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
  online() {
    const t = Date.now() - POLL_ALIVE_MS;
    let n = this.conns.size;
    for (const p of this.participants.values()) if (p.lastPoll > t && !this.conns.has(p.id)) n++;
    return n;
  }
  checkOnline() {
    const n = this.online();
    if (n !== this.lastOnline) {
      this.lastOnline = n;
      this.v++;
    }
  }
  setName(pid, nickname) {
    const p = this.participants.get(pid);
    if (!p) throw bad('참가 정보를 찾을 수 없습니다.');
    const name = cleanText(nickname, 12);
    if (!name) throw bad('이름을 입력해 주세요.');
    if (this.mgr.isBanned(name)) throw bad('사용할 수 없는 이름입니다.');
    for (const o of this.participants.values()) if (o.id !== pid && o.nickname === name) throw bad('이미 사용 중인 이름입니다.');
    p.nickname = name;
    this.db.run('UPDATE participants SET nickname=? WHERE id=?', name, pid);
    this.bump(false);
    return name;
  }

  answer(pid, slideId, value) {
    if (this.status !== 'live') throw new HttpError(409, '진행이 종료되었습니다.');
    const slide = this.slide;
    const st = this.state;
    const p = this.participants.get(pid);
    if (!p) throw bad('참가 정보를 찾을 수 없습니다.');
    if (slide.id !== slideId) throw new HttpError(409, '다른 질문으로 넘어갔습니다.');
    if (st.phase !== 'open') throw new HttpError(409, '지금은 응답을 받지 않습니다.');
    if (this.needName && !p.nickname) throw bad('이름을 먼저 입력해 주세요.');
    const b = this.bucket(slide.id);
    const prev = b.get(pid);
    let v = T.checkAnswer(slide, value, this.mgr.isBanned);
    const now = Date.now();
    if (slide.type === 'quiz') {
      if (prev) throw new HttpError(409, '이미 응답했습니다.');
      if (st.deadline && now > st.deadline) throw new HttpError(409, '시간이 끝났습니다.');
      v = { choice: v, ms: now - st.openedAt };
    }
    if (prev) {
      prev.value = v;
      prev.at = now;
      prev.hidden = false;
      this.db.run('UPDATE responses SET value=?, hidden=0, created_at=? WHERE id=?', JSON.stringify(v), now, prev.id);
    } else {
      const r = { id: rid(9), pid, value: v, hidden: false, at: now };
      this.db.run('INSERT INTO responses(id, session_id, slide_id, participant_id, value, hidden, created_at) VALUES(?,?,?,?,?,0,?)', r.id, this.id, slide.id, pid, JSON.stringify(v), now);
      b.set(pid, r);
    }
    this.bump(false);
    return slide.type === 'quiz' ? v.choice : v;
  }

  qnaAction(pid, action, payload) {
    if (this.status !== 'live') throw new HttpError(409, '진행이 종료되었습니다.');
    const p = this.participants.get(pid);
    if (!p) throw bad('참가 정보를 찾을 수 없습니다.');
    if (this.slide.type !== 'qna' || this.state.phase !== 'open') throw new HttpError(409, '지금은 질문을 받지 않습니다.');
    if (action === 'ask') {
      const text = cleanText(payload, 150);
      if (!text) throw bad('질문을 입력해 주세요.');
      if (this.mgr.isBanned(text)) throw bad('사용할 수 없는 표현이 들어 있습니다.');
      let mine = 0;
      for (const q of this.questions.values()) if (q.pid === pid) mine++;
      if (mine >= MAX_QUESTIONS_PER_PERSON) throw new HttpError(429, `질문은 ${MAX_QUESTIONS_PER_PERSON}개까지 올릴 수 있습니다.`);
      const q = { id: rid(9), pid, text, status: this.settings.qnaModeration ? 'pending' : 'visible', votes: new Set(), at: Date.now() };
      this.questions.set(q.id, q);
      this.db.run('INSERT INTO questions(id, session_id, participant_id, text, status, votes, created_at) VALUES(?,?,?,?,?,?,?)', q.id, this.id, pid, text, q.status, '[]', q.at);
    } else if (action === 'vote') {
      const q = this.questions.get(payload);
      if (!q || q.status === 'hidden' || q.status === 'pending') throw bad('질문을 찾을 수 없습니다.');
      if (q.votes.has(pid)) q.votes.delete(pid);
      else q.votes.add(pid);
      this.db.run('UPDATE questions SET votes=? WHERE id=?', JSON.stringify([...q.votes]), q.id);
    } else throw bad('알 수 없는 요청입니다.');
    this.v++;
    // 질문 목록은 1초에 한 번만 참가자에게 다시 보낸다.
    if (!this.qnaTimer) {
      this.qnaTimer = setTimeout(() => {
        this.qnaTimer = null;
        if (this.status === 'live') {
          this.pv++;
          this.pushAll();
        }
      }, 1000);
      this.qnaTimer.unref();
    }
  }

  // ---------- 점수 ----------
  leaderboard() {
    if (this.boardCache) return this.boardCache;
    const total = new Map();
    for (const id of this.state.revealed) {
      const slide = this.slides.find((s) => s.id === id);
      if (!slide) continue;
      for (const r of this.bucket(id).values()) total.set(r.pid, (total.get(r.pid) || 0) + T.quizScore(slide, r.value));
    }
    const rows = [...this.participants.values()]
      .filter((p) => p.nickname)
      .map((p) => ({ pid: p.id, name: p.nickname, score: total.get(p.id) || 0 }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    let rank = 0;
    let last = null;
    rows.forEach((r, i) => {
      if (r.score !== last) {
        rank = i + 1;
        last = r.score;
      }
      r.rank = rank;
    });
    this.boardCache = { rows, byPid: new Map(rows.map((r) => [r.pid, r])) };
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

  stateFor(pid) {
    const p = this.participants.get(pid);
    const st = this.state;
    const slide = this.slide;
    const reveal = slide.type === 'quiz' && (st.phase === 'result' || st.phase === 'board');
    const out = {
      type: 'state', pv: this.pv, status: this.status, title: this.title,
      index: st.index, total: this.slides.length, phase: st.phase,
      needName: this.needName && !(p && p.nickname), nickname: p ? p.nickname : null,
      slide: { id: slide.id, type: slide.type, question: slide.question, config: T.publicConfig(slide, reveal) },
      mine: null,
    };
    const r = this.bucket(slide.id).get(pid);
    if (r) out.mine = slide.type === 'quiz' ? r.value.choice : r.value;
    if (slide.type === 'quiz') {
      out.deadline = st.deadline;
      out.now = Date.now();
      if (reveal) {
        const me = this.leaderboard().byPid.get(pid);
        out.quiz = { got: r ? T.quizScore(slide, r.value) : 0, total: me ? me.score : 0, rank: me ? me.rank : null, players: this.leaderboard().rows.length };
      }
    }
    if (slide.type === 'qna') out.qna = this.qnaList(pid, false);
    return out;
  }

  pushAll() {
    for (const [pid, set] of this.conns) {
      const msg = JSON.stringify(this.stateFor(pid));
      for (const ws of set) if (ws.readyState === 1) ws.send(msg);
    }
  }

  tallyFor(slide, forHost, forExport) {
    const list = [...this.bucket(slide.id).values()];
    return T.tally(slide, list, {
      hiddenWords: new Set(this.state.hiddenWords[slide.id] || []),
      forHost, includeHidden: forHost && forExport, maxItems: forExport ? 5000 : 120, maxWords: forExport ? 5000 : 70,
    });
  }

  // 발표 화면(폴링)용 상태. peek=true면 결과 숨김 여부와 무관하게 집계를 준다(리모컨용).
  hostView(peek) {
    const st = this.state;
    const slide = this.slide;
    const seq = this.seq(slide);
    const b = this.bucket(slide.id);
    const isQuiz = slide.type === 'quiz';
    const reveal = isQuiz && (st.phase === 'result' || st.phase === 'board');
    const live = this.settings.liveResults !== false;
    let showTally = false;
    if (isQuiz) showTally = reveal;
    else if (POLL_TYPES.includes(slide.type)) showTally = st.phase === 'result' || (live && (st.phase === 'open' || st.phase === 'closed'));
    if (st.resultsHidden && !peek) showTally = false;
    if (peek && !isQuiz && POLL_TYPES.includes(slide.type)) showTally = true;
    const out = {
      v: this.v, id: this.id, status: this.status, code: this.code, title: this.title,
      index: st.index, total: this.slides.length, phase: st.phase, seq,
      atEnd: st.index === this.slides.length - 1 && seq.indexOf(st.phase) === seq.length - 1,
      resultsHidden: st.resultsHidden, participants: this.online(), joined: this.participants.size,
      answered: b.size, needName: this.needName,
      slide: { id: slide.id, type: slide.type, question: slide.question, config: T.publicConfig(slide, reveal) },
      slideTitles: this.slides.map((s) => ({ type: s.type, question: s.question })),
      tally: showTally ? this.tallyFor(slide, true, false) : null,
      now: Date.now(), deadline: st.deadline,
    };
    if (slide.type === 'open' && peek) out.tally = T.tally(slide, [...b.values()], { includeHidden: true });
    if (isQuiz && st.phase === 'board') out.board = this.leaderboard().rows.slice(0, 10).map((r) => ({ name: r.name, score: r.score, rank: r.rank }));
    if (slide.type === 'qna') {
      const all = this.qnaList(null, true);
      out.qna = peek ? all : all.filter((q) => q.status === 'visible' || q.status === 'answered');
      out.pending = all.filter((q) => q.status === 'pending').length;
      out.highlight = st.highlight;
    }
    return out;
  }

  // 결과 화면·내보내기용 전체 집계
  results() {
    return {
      id: this.id, title: this.title, status: this.status, code: this.code,
      startedAt: this.startedAt, endedAt: this.endedAt, joined: this.participants.size,
      slides: this.slides.map((slide) => ({
        id: slide.id, type: slide.type, question: slide.question, config: slide.config,
        tally: slide.type === 'qna' || slide.type === 'content' ? null : this.tallyFor(slide, true, true),
        qna: slide.type === 'qna' ? this.qnaList(null, true) : undefined,
      })),
      board: this.slides.some((s) => s.type === 'quiz') ? this.leaderboard().rows.map((r) => ({ name: r.name, score: r.score, rank: r.rank })) : null,
    };
  }
}

class Manager {
  constructor(db) {
    this.db = db;
    this.live = new Map(); // id -> LiveSession
    this.byCode = new Map(); // code -> LiveSession
    this.ended = new Map(); // code -> {s, until}
    this.banned = [];
    this.isBanned = (text) => {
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
      const code = String(100000 + require('node:crypto').randomInt(900000));
      if (!this.byCode.has(code) && !this.ended.has(code)) return code;
    }
    throw new HttpError(503, '참가 코드를 만들 수 없습니다. 잠시 후 다시 시도해 주세요.');
  }
  start(user, pres) {
    const { slides, problems } = T.prepareForStart(JSON.parse(pres.slides));
    if (problems.length) throw new HttpError(400, problems.join('\n'));
    const id = rid(12);
    const code = this.newCode();
    this.db.run(
      'INSERT INTO sessions(id, presentation_id, owner_id, title, code, status, settings, slides, state, started_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      id, pres.id, user.id, pres.title, code, 'live', pres.settings, JSON.stringify(slides), null, Date.now()
    );
    const s = new LiveSession(this, this.db.get('SELECT * FROM sessions WHERE id=?', id));
    s.save();
    this.live.set(id, s);
    this.byCode.set(code, s);
    return s;
  }
  forget(s) {
    this.live.delete(s.id);
    if (this.byCode.get(s.code) === s) this.byCode.delete(s.code);
    // 폴링으로 참가한 기기도 "끝났습니다"를 받을 수 있게 10분 동안 코드를 기억한다.
    this.ended.set(s.code, { s, until: Date.now() + 10 * 60 * 1000 });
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
      clearTimeout(s.qnaTimer);
    }
  }
}

module.exports = { Manager, LiveSession };
