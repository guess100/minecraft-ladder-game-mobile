'use strict';
// 발표 화면. WebSocket 없이 HTTPS 요청만으로 1초마다 최신 상태를 받아 온다.
(function () {
  const { $, el, put, clear, api, toast, qs, fmtCode, icon, reactionIcon, qrSvg, confirmBox, menu, modal, TYPE_NAMES } = LP;
  const sid = qs('s');
  if (!sid) {
    location.replace('/app');
    return;
  }
  const INTERVAL = Math.min(5000, Math.max(300, Number(qs('interval')) || 1000));
  const joinUrl = (code) => `${location.origin}/j/${code}`;
  const POLL = ['choice', 'wordcloud', 'open', 'scale', 'ranking', 'points', 'grid', 'pin', 'number'];

  let view = null;
  let version = '';
  let people = [];
  let pk = '';
  let skew = 0;
  let fails = 0;
  let busy = false;
  let lobbyOpen = false; // 참가 안내를 일부러 띄운 상태
  let qpanelOpen = false;
  let keysOpen = false;
  let blank = false;
  let testMode = false;
  let lastSlideId = null;
  let lastRx = null;
  let lastQna = -1;

  // ----- 뼈대 -----
  const root = $('#root');
  root.className = 'st';
  const title = el('div', { class: 'st-title' });
  const joinBtn = el('button', { class: 'st-join', title: '참가 안내 크게 보기 (I)' });
  const conn = el('span', { class: 'st-conn hidden', text: '연결 확인 중' });
  const question = el('div', { class: 'st-q' });
  const meta = el('div', { class: 'st-meta' });
  const viz = el('div', { class: 'st-viz' });
  const body = el('div', { class: 'st-body' }, question, meta, viz);
  const clockWrap = el('div', { class: 'st-clockwrap hidden' });
  const tools = el('div', { class: 'st-tools' });
  const pos = el('div', { class: 'st-pos' });
  const qbtn = el('button', { class: 'st-qbtn hidden', title: '질문 목록 (Q)' });
  const count = el('div', { class: 'st-count' });
  const rxLayer = el('div', { class: 'st-rx' });
  const bar = el('div', { class: 'st-progress' });
  const layer = el('div', { class: 'st-layer' }); // 대기실·패널·단축키
  put(root, el('div', { class: 'st-top' }, title, joinBtn, el('div', { class: 'st-right' }, conn)), body, clockWrap,
    el('div', { class: 'st-bottom' }, tools, pos, el('div', { class: 'st-side' }, qbtn, count)), rxLayer, bar, layer);

  // ----- 서버와 주고받기 -----
  function apply(r) {
    view = r;
    version = r.v;
    window.__lpVersion = r.v;
    if (r.now) skew = r.now - Date.now();
    if (r.people) people = r.people;
    if (r.pk) pk = r.pk;
    if (r.status === 'ended') {
      location.replace('/results?s=' + encodeURIComponent(sid));
      return;
    }
    render();
  }
  async function loop() {
    const started = Date.now();
    let r = null;
    try {
      r = await api('GET', `/api/host/sessions/${sid}/view?v=${version}&pk=${pk}`);
      fails = 0;
      conn.classList.add('hidden');
    } catch (e) {
      if (e.status === 404) {
        toast('진행 회차를 찾을 수 없습니다.', true);
        setTimeout(() => location.replace('/app'), 1500);
        return;
      }
      if (++fails >= 2) conn.classList.remove('hidden');
    }
    setTimeout(loop, Math.max(0, INTERVAL - (Date.now() - started)));
    if (r) apply(r); // 그리는 중에 난 오류가 통신 오류로 묻히지 않게 따로 부른다
  }
  async function command(type, extra) {
    if (busy) return;
    busy = true;
    try {
      apply(await api('POST', `/api/host/sessions/${sid}/command?pk=${pk}`, Object.assign({ type }, extra)));
    } catch (e) {
      toast(e.message, true);
    }
    busy = false;
  }

  // 휴대폰처럼 좁은 화면으로 열었으면 리모컨을 권한다(발표 화면은 큰 화면용).
  if (window.innerWidth < 700) {
    const tip = document.body.appendChild(el('div', { class: 'phone-tip' }, el('span', { text: '휴대폰에서는 리모컨이 더 편해요' }),
      el('a', { class: 'btn primary sm', href: '/remote?s=' + encodeURIComponent(sid), text: '리모컨 열기' }), el('button', { class: 'icon-btn sm', 'aria-label': '닫기', onclick: () => tip.remove() }, icon('x', 16))));
  }

  // 위쪽의 참가 주소·코드 줄을 보일지. 발표자가 끄면 이 기기에 기억해 둔다.
  let joinBar = true;
  try { joinBar = localStorage.getItem('lp-joinbar') !== '0'; } catch (e) { /* 기본값 사용 */ }

  // ----- 조작 도구 -----
  function nextLabel(v) {
    if (!v.started) return '시작하기';
    if (v.slide.type === 'quiz') {
      if (v.phase === 'wait') return '카운트다운 시작';
      if (v.phase === 'open') return '정답 공개';
      if (v.boardNext) return '순위 보기';
    }
    return v.atEnd ? '발표 마치기' : '다음';
  }
  const tool = (ic, label, fn, o) => el('button', Object.assign({ class: 'tool' + (o && o.on ? ' on' : '') + (o && o.danger ? ' danger' : ''), title: o && o.title, disabled: o && o.disabled, onclick: (e) => { e.currentTarget.blur(); fn(e); } }), icon(ic, 19), el('span', { text: label }));
  function renderTools(v) {
    const isPoll = POLL.includes(v.slide.type);
    const live = v.started;
    clear(tools);
    put(tools,
      el('button', { class: 'btn ghost', disabled: !live || v.index === 0, title: '이전 슬라이드 (←)', onclick: (e) => { e.currentTarget.blur(); command('prev'); } }, icon('arrowLeft', 18)),
      el('button', { class: 'btn primary', id: 'next-btn', title: v.atEnd ? '발표를 종료하고 결과를 봅니다' : 'Space 또는 →', data: { end: v.atEnd ? '1' : '' }, onclick: (e) => { e.currentTarget.blur(); if (v.atEnd) endSession(); else next(); } }, nextLabel(v), icon(v.atEnd ? 'check' : 'arrowRight', 18)),
      tool('tContent', '슬라이드', slideList, { disabled: !live, title: '슬라이드 목록에서 골라 이동' }),
      el('span', { class: 'sep' }),
      tool(v.hidden ? 'eye' : 'eyeOff', v.hidden ? '결과 보이기' : '결과 숨김', () => command('hide'), { disabled: !live || !isPoll, on: v.hidden, title: 'H' }),
      tool(v.closed ? 'unlock' : 'lock', v.closed ? '응답 열기' : '응답 닫기', () => command('close'), { disabled: !live || !(isPoll || v.slide.type === 'qna') || !!v.voting, on: v.closed, title: 'C' }),
      v.votable ? tool('heart', v.voting === 1 ? '투표 마감' : v.voting === 2 ? '투표 다시 열기' : '공감 투표', () => command('reveal'), { disabled: !live, on: v.voting === 1, title: 'Enter' }) : null,
      v.slide.config.hasCorrect && v.slide.type !== 'quiz' ? tool('check', v.shown ? '정답 숨김' : '정답 공개', () => command('reveal'), { disabled: !live, on: v.shown, title: 'Enter' }) : null,
      tool('timer', '타이머', (e) => menu(e.currentTarget, [
        ...[[10, '10초'], [30, '30초'], [60, '1분'], [120, '2분'], [180, '3분'], [300, '5분']].map(([sec, label]) => ({ label: `${label} 더하기`, icon: 'timer', onclick: () => command('timer', { seconds: sec }) })),
        { label: '타이머 취소', icon: 'x', onclick: () => command('timer', { seconds: 0 }) },
      ]), { disabled: !live || !isPoll, on: !!v.deadline && isPoll, title: '숫자 키 1~5(분), 8(30초), 9(10초), 0(취소)' }),
      el('span', { class: 'sep' }),
      tool('qr', '참가 안내', () => toggleLobby(), { on: lobbyOpen, title: 'I' }),
      tool('chat', 'Q&A', () => toggleQ(), { on: qpanelOpen, title: 'Q' }),
      tool('expand', '전체 화면', fullscreen, { title: 'F' }),
      tool('more', '더 보기', (e) => menu(e.currentTarget, [
        { label: testMode ? '시험 응답 끄기 (T)' : '시험 응답 보기 (T)', icon: 'flask', onclick: toggleTest },
        { label: '이 슬라이드 응답 초기화', icon: 'reset', onclick: resetSlide },
        { label: '빈 화면 (B)', icon: 'blank', onclick: () => toggleBlank() },
        { label: joinBar ? '위쪽 참가 안내 줄 숨기기' : '위쪽 참가 안내 줄 보이기', icon: 'qr', onclick: () => {
          joinBar = !joinBar;
          try { localStorage.setItem('lp-joinbar', joinBar ? '1' : '0'); } catch (e) { /* 저장 못 해도 이번 화면에는 적용된다 */ }
          render();
        } },
        { label: '단축키 보기 (K)', icon: 'keyboard', onclick: () => toggleKeys() },
        { label: '휴대폰 리모컨 연결 (QR)', icon: 'phone', onclick: pairRemote },
        { label: '발표 종료', icon: 'x', danger: true, onclick: endSession },
      ])));
  }
  // 슬라이드 목록을 띄워 원하는 곳으로 바로 이동한다.
  let titles = null;
  async function slideList(e) {
    const anchor = e.currentTarget;
    try {
      if (!titles) titles = (await api('GET', `/api/host/sessions/${sid}/view?peek=1&pk=${pk}`)).slideTitles;
    } catch (err) {
      return toast(err.message, true);
    }
    return menu(anchor, titles.map((t, i) => ({ label: `${i + 1}. ${t.question || TYPE_NAMES[t.type]}`, icon: LP.TYPES[t.type].icon, on: i === view.index, onclick: () => command('goto', { index: i }) })));
  }
  // 휴대폰 리모컨 연결: 한 번만 쓸 수 있는 QR을 만들어 보여 준다. 찍은 휴대폰은 로그인 없이 리모컨이 된다.
  let remoteNote = null;
  async function pairRemote() {
    let r;
    try {
      r = await api('POST', `/api/host/sessions/${sid}/remote-key`, {});
    } catch (e) {
      return toast(e.message, true);
    }
    const url = `${location.origin}/remote?s=${encodeURIComponent(sid)}&k=${r.key}`;
    remoteNote = el('p', { class: 'remote-note', text: '휴대폰 카메라로 찍으면 바로 리모컨이 열려요.' });
    await modal('휴대폰 리모컨 연결', [el('div', { class: 'remote-qr', data: { url } }, qrSvg(url)), remoteNote,
      el('p', { class: 'hint', text: '발표자만 찍어 주세요. 한 번 연결하면 이 QR은 더 쓸 수 없어요. 다른 사람이 먼저 찍었다면 창을 닫고 다시 열어 새 QR을 만드세요.' })], [{ label: '닫기', kind: 'primary', value: true }]);
    remoteNote = null;
    return undefined;
  }
  async function resetSlide() {
    if (await confirmBox('응답을 초기화할까요?', '이 슬라이드에 들어온 응답을 모두 지우고 다시 받습니다.', '초기화', true)) command('reset');
  }
  async function endSession() {
    if (await confirmBox('발표를 종료할까요?', '참가 코드는 더 이상 쓸 수 없게 되고, 결과 화면으로 이동합니다.', '종료', true)) command('end');
  }
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}));

  // ----- 위·아래 줄 -----
  function renderChrome(v) {
    document.title = `${v.title} - 라이브폴`;
    document.body.className = 'present theme-' + v.settings.theme;
    title.textContent = v.title;
    joinBtn.classList.toggle('hidden', !joinBar);
    if (joinBtn.dataset.code !== v.code) {
      joinBtn.dataset.code = v.code;
      put(clear(joinBtn), el('span', null, '참가 ', el('b', { text: location.host })), el('span', { class: 'sep' }), el('span', null, '코드 ', el('b', { class: 'code', text: fmtCode(v.code) })), el('span', { class: 'qr' }, icon('qr', 18)));
    }
    pos.textContent = v.started ? `${v.index + 1} / ${v.total}` : '';
    bar.style.width = v.started ? ((v.index + 1) / v.total) * 100 + '%' : '0';
    // 접속 인원: 최근에 들어온 캐릭터 셋 + 숫자
    const last3 = people.slice(-3).map((p) => p[1]).join(',');
    if (count.dataset.sig !== last3 + v.participants) {
      count.dataset.sig = last3 + v.participants;
      put(clear(count), el('span', { class: 'stack' }, people.slice(-3).map((p) => Avatars.el(p[1]))), people.length ? null : icon('users', 18), el('span', { text: `${v.participants}명` }));
    }
    // Q&A 버튼
    const showQ = v.settings.qna === 'all' || v.qnaCount > 0 || v.pending > 0;
    qbtn.classList.toggle('hidden', !showQ || v.slide.type === 'qna');
    if (showQ) put(clear(qbtn), icon('chat'), el('span', { text: String(v.qnaCount) }));
    if (lastQna >= 0 && v.qnaCount > lastQna && !qpanelOpen) {
      qbtn.classList.add('new');
      setTimeout(() => qbtn.classList.remove('new'), 2500);
    }
    lastQna = v.qnaCount;
  }

  // ----- 카운트다운 -----
  let clockRaf = 0;
  function renderClock(v) {
    cancelAnimationFrame(clockRaf);
    const on = v.started && v.deadline && v.timerMs;
    clockWrap.classList.toggle('hidden', !on);
    if (!on) return;
    if (!clockWrap.firstChild) {
      const R = 42;
      clockWrap._c = 2 * Math.PI * R;
      const NS = 'http://www.w3.org/2000/svg';
      const s = document.createElementNS(NS, 'svg');
      s.setAttribute('viewBox', '0 0 100 100');
      for (const cls of ['bg', 'fg']) {
        const c = document.createElementNS(NS, 'circle');
        c.setAttribute('cx', 50);
        c.setAttribute('cy', 50);
        c.setAttribute('r', R);
        c.setAttribute('class', cls);
        s.appendChild(c);
      }
      clockWrap._fg = s.lastChild;
      clockWrap._fg.setAttribute('stroke-dasharray', clockWrap._c);
      clockWrap._num = el('b');
      clockWrap.appendChild(el('div', { class: 'st-clock' }, s, clockWrap._num));
    }
    const box = clockWrap.firstChild;
    const tick = () => {
      if (!view || view.deadline !== v.deadline) return;
      const left = Math.max(0, v.deadline - (Date.now() + skew));
      const sec = Math.ceil(left / 1000);
      clockWrap._num.textContent = sec >= 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : String(sec);
      clockWrap._fg.setAttribute('stroke-dashoffset', clockWrap._c * (1 - Math.min(1, left / v.timerMs)));
      box.classList.toggle('low', left <= 5000);
      if (left > 0) clockRaf = requestAnimationFrame(tick);
    };
    tick();
  }

  // ----- 질문 아래 상태 줄 -----
  const chip = (cls, ic, text) => el('span', { class: 'chip ' + (cls || '') }, ic ? icon(ic) : null, text);
  const kbd = (k) => el('kbd', { text: k });
  function renderMeta(v) {
    clear(meta);
    const t = v.slide.type;
    if (t === 'content') return;
    if (testMode) meta.append(chip('test', 'flask', '시험 응답 표시 중 · 저장되지 않음'));
    if (t === 'qna') {
      meta.append(chip(v.qnaOpen ? 'live' : '', v.qnaOpen ? null : 'lock', v.qnaOpen ? '질문을 받고 있어요' : '질문 받기 종료'), chip('', 'chat', `질문 ${v.qna.length}개`));
      if (v.pending) meta.append(chip('warn', null, `승인 대기 ${v.pending}개`));
      return;
    }
    if (t === 'quiz') {
      if (v.phase === 'wait') meta.append(chip('', 'users', `${v.participants}명 참가 중`), put(el('span', { class: 'st-hint' }), '준비되면 ', kbd('Enter'), ' 를 눌러 시작하세요'));
      else if (v.phase === 'open') meta.append(chip('live', null, '답을 받고 있어요'), chip('', 'users', `${v.answered} / ${v.participants}명 응답`));
      else if (v.phase === 'result') meta.append(chip('ok', 'check', `정답 ${v.tally ? v.tally.right : 0}명`), chip('', 'users', `${v.answered}명 응답`));
      else meta.append(chip('', 'trophy', v.final ? '모든 문제가 끝났어요' : `${v.index + 1}번 문제까지의 점수`), chip('', 'users', `${v.joined}명 참가`));
      return;
    }
    if (v.voting === 1) meta.append(chip('live', null, '공감 투표 중'), chip('', 'heart', `${v.voters || 0}명 투표`), put(el('span', { class: 'st-hint' }), kbd('Enter'), ' 투표 마감'));
    else if (v.voting === 2) meta.append(chip('', 'lock', '투표 마감'), chip('', 'heart', `${v.voters || 0}명 투표`), chip('', 'users', `${v.answered}명 응답`));
    else meta.append(v.closed ? chip('', 'lock', '응답 마감') : chip('live', null, '응답을 받고 있어요'), chip('', 'users', `${testMode ? '–' : v.answered}명 응답`));
    if (v.votable && !v.voting) meta.append(put(el('span', { class: 'st-hint' }), kbd('Enter'), ' 공감 투표 시작'));
    if (v.hidden) meta.append(chip('warn', 'eyeOff', '결과 숨김'));
    if (v.slide.config.hasCorrect && !v.shown) meta.append(put(el('span', { class: 'st-hint' }), kbd('Enter'), ' 정답 공개'));
  }

  // ----- 가운데 결과 -----
  function hero(key, big, text) {
    if (viz.dataset.vkey === key && viz._big) {
      viz._big.textContent = big;
      viz._txt.textContent = text;
      return;
    }
    clear(viz);
    viz.className = 'st-viz';
    viz.dataset.vkey = key;
    viz._big = el('b', { text: big });
    viz._txt = el('span', { text });
    viz._v = null;
    viz.append(el('div', { class: 'st-hero' }, viz._big, viz._txt));
  }
  function joinBlock(v) {
    return el('div', { class: 'lobby-join' }, el('div', { class: 'lobby-qr' }, qrSvg(joinUrl(v.code))),
      el('div', { class: 'lobby-steps' }, put(el('span'), '휴대폰으로 QR을 찍거나 ', el('b', { text: location.host }), ' 에 접속해서')), el('div', { class: 'lobby-code', text: fmtCode(v.code) }), el('div', { class: 'lobby-steps', text: '코드를 입력하세요' }));
  }
  function renderViz(v) {
    const s = v.slide;
    const heading = s.type === 'content' && ['heading', 'quote', 'number', 'join'].includes(s.config.layout);
    const onBoard = s.type === 'quiz' && v.phase === 'board';
    const title = onBoard ? (v.final ? '최종 순위' : '현재 순위') : s.question;
    question.textContent = title;
    question.classList.toggle('hidden', !title || heading);
    question.classList.toggle('long', title.length > 46);
    viz.classList.toggle('fit', ['wordcloud', 'pin', 'grid', 'number', 'content'].includes(s.type) || (s.type === 'choice' && (s.config.layout || 'bars') !== 'bars') || (s.type === 'scale' && s.config.layout === 'spider') || (s.type === 'open' && s.config.layout === 'spotlight'));
    if (s.type === 'content') return Viz.draw(viz, s, null, { fit: true, join: () => joinBlock(v) });
    if (s.type === 'qna') return Viz.qna(viz, v.qna, s.id + ':qna', { fit: true, highlight: v.highlight, onItem: qnaButtons });
    if (s.type === 'quiz') {
      if (v.phase === 'board') return Viz.board(viz, v.board, s.id + ':board', { fit: true, final: v.final });
      if (v.phase === 'result' && v.tally) return Viz.draw(viz, s, v.tally, { fit: true });
      if (s.config.mode === 'type') return hero(s.id + ':type', v.phase === 'open' ? String(v.answered) : '?', v.phase === 'open' ? '명이 답을 보냈어요' : '답을 직접 입력하는 문제예요');
      return Viz.options(viz, s, { fit: true });
    }
    const tally = testMode ? Viz.sample(s, v.index + 3) : v.tally;
    if (!tally) return hero(s.id + ':hidden', String(v.answered), '명이 응답했어요 · 결과는 숨겨 두었어요');
    return Viz.draw(viz, s, tally, {
      fit: true,
      reveal: v.shown,
      onItem(card, it) {
        if (card._bound || testMode) return;
        card._bound = true;
        card.style.cursor = 'pointer';
        card.title = '누르면 이 응답을 화면에서 숨깁니다';
        card.addEventListener('click', async () => (await confirmBox('이 응답을 숨길까요?', it.text, '숨기기')) && command('hideResponse', { id: it.id }));
      },
      onWord(span, word) {
        if (span._bound || testMode) return;
        span._bound = true;
        span.style.cursor = 'pointer';
        span.addEventListener('click', async () => (await confirmBox('이 단어를 숨길까요?', word, '숨기기')) && command('hideWord', { word }));
      },
    });
  }
  function qnaButtons(box, q) {
    const act = (label, action, kind) => el('button', { class: 'btn sm ' + (kind || ''), text: label, onclick: (e) => { e.stopPropagation(); command('qna', { id: q.id, action }); } });
    box.append(act(view.highlight === q.id ? '강조 해제' : '크게 보기', 'highlight', 'soft'), act(q.status === 'answered' ? '답변 취소' : '답변 완료', q.status === 'answered' ? 'unanswer' : 'answer'), act('숨김', 'hide'));
  }

  // ----- 반응 -----
  function renderReactions(v) {
    const prev = lastRx;
    lastRx = Object.assign({}, v.rx);
    if (!prev) return;
    for (const k of Object.keys(v.rx)) {
      const n = Math.min(14, v.rx[k] - (prev[k] || 0));
      for (let i = 0; i < n; i++) {
        const s = rxLayer.appendChild(el('span', null, reactionIcon(k, 40)));
        s.style.right = Math.random() * 70 + '%';
        s.style.animationDelay = Math.random() * 0.7 + 's';
        s.style.setProperty('--dx', (Math.random() * 12 - 6) + 'vw');
        s.style.setProperty('--rot', (Math.random() * 50 - 25) + 'deg');
        setTimeout(() => s.remove(), 3500);
      }
    }
  }

  // ----- 대기실 / 참가 안내 -----
  let lobbyEl = null;
  function renderLobby(v) {
    const show = !v.started || lobbyOpen;
    if (!show) {
      if (lobbyEl) lobbyEl.remove();
      lobbyEl = null;
      return;
    }
    if (!lobbyEl || lobbyEl.dataset.code !== v.code || lobbyEl.dataset.started !== String(v.started)) {
      if (lobbyEl) lobbyEl.remove();
      const crowd = el('div', { class: 'vz' });
      const empty = el('div', { class: 'lobby-empty' }, el('div', { class: 'faces' }, ['3-4-1', '19-3-0', '8-0-3'].map((c) => Avatars.el(c))), el('span', { text: '들어오는 분들의 캐릭터가 여기에 나타나요' }));
      const h2 = el('h2');
      lobbyEl = el('div', { class: 'lobby', data: { code: v.code, started: String(v.started) } },
        el('div', { class: 'lobby-join' }, el('h1', { text: v.title }), [...joinBlock(v).children]),
        el('div', { class: 'lobby-people' }, h2, el('div', { class: 'lobby-crowd' }, crowd, empty),
          el('div', { class: 'lobby-go' }, v.started ? el('button', { class: 'btn big', onclick: () => toggleLobby(false) }, '닫기 (I)') : [el('span', { class: 'st-hint', style: { fontSize: '14px' } }, kbd('K'), ' 단축키 보기'), el('button', { class: 'btn primary big', id: 'start-btn', onclick: () => next() }, '시작하기', icon('arrowRight', 20))])));
      lobbyEl._crowd = crowd;
      lobbyEl._empty = empty;
      lobbyEl._h2 = h2;
      layer.appendChild(lobbyEl);
    }
    put(clear(lobbyEl._h2), '함께하는 사람들', el('small', { text: `${people.length}명 입장` }));
    lobbyEl._empty.classList.toggle('hidden', people.length > 0);
    Viz.crowd(lobbyEl._crowd, people.slice(-150), 'crowd', { fit: true });
  }
  function toggleLobby(on) {
    if (!view || !view.started) return;
    lobbyOpen = on === undefined ? !lobbyOpen : on;
    render();
  }

  // ----- Q&A 패널 -----
  let qpanelEl = null;
  function renderQpanel(v) {
    if (!qpanelOpen) {
      if (qpanelEl) qpanelEl.remove();
      qpanelEl = null;
      return;
    }
    if (!qpanelEl) {
      const list = el('div', { class: 'vz' });
      const toggle = el('button', { class: 'btn sm' });
      // 승인 전 질문은 모두가 보는 이 화면에 띄우지 않는다. 몇 개가 기다리는지만 알리고 리모컨에서 승인하게 한다.
      const wait = el('div', { class: 'qpanel-wait hidden' }, el('span'), el('a', { class: 'btn sm soft', href: '/remote?s=' + encodeURIComponent(sid), target: '_blank', rel: 'noopener', text: '리모컨에서 승인하기' }));
      qpanelEl = el('div', { class: 'qpanel' }, el('div', { class: 'qpanel-head' }, el('h2', { text: '청중 질문' }), toggle, el('button', { class: 'icon-btn', 'aria-label': '닫기', onclick: () => toggleQ(false) }, icon('x'))), el('div', { class: 'qpanel-body' }, wait, list));
      qpanelEl._wait = wait;
      qpanelEl._list = list;
      qpanelEl._toggle = toggle;
      toggle.onclick = () => command('qnaClose');
      layer.appendChild(qpanelEl);
    }
    qpanelEl._toggle.textContent = v.qnaOpen ? '질문 받기 닫기' : '질문 다시 받기';
    qpanelEl._toggle.classList.toggle('hidden', v.settings.qna !== 'all');
    qpanelEl._wait.classList.toggle('hidden', !v.pending);
    qpanelEl._wait.firstChild.textContent = `승인을 기다리는 질문 ${v.pending}개`;
    Viz.qna(qpanelEl._list, v.qna || [], 'qpanel', { highlight: v.highlight, onItem: qnaButtons, empty: v.settings.qna === 'all' ? '질문이 올라오면 여기에 나타납니다.' : 'Q&A 슬라이드를 띄우거나, 설정에서 "모든 슬라이드에서 질문 받기"를 켜면 질문을 받을 수 있어요.' });
  }
  function toggleQ(on) {
    qpanelOpen = on === undefined ? !qpanelOpen : on;
    if (view) render();
  }

  // ----- 단축키·빈 화면·시험 응답 -----
  let keysEl = null;
  const KEYS = [['Space · → · PageDown', '다음'], ['← · PageUp', '이전 슬라이드'], ['Enter', '퀴즈 시작 · 정답 공개 · 공감 투표'], ['H', '결과 숨기기/보이기'], ['C', '응답 닫기/열기'], ['I', '참가 안내와 QR'], ['Q', '청중 질문 목록'],
    ['1 ~ 5', '카운트다운 1~5분'], ['8 · 9', '카운트다운 30초 · 10초'], ['0', '카운트다운 취소'], ['T', '시험 응답 보기'], ['B', '빈 화면'], ['F', '전체 화면'], ['↑ · ↓', '주관식 응답 넘겨 보기'], ['K', '이 목록'], ['Esc', '창 닫기']];
  function toggleKeys(on) {
    keysOpen = on === undefined ? !keysOpen : on;
    if (keysEl) keysEl.remove();
    keysEl = null;
    if (!keysOpen) return;
    keysEl = el('div', { class: 'keys-back', onclick: () => toggleKeys(false) }, el('div', { class: 'keys' }, el('h2', { text: '단축키' }), el('div', { class: 'keys-grid' }, KEYS.map(([k, d]) => el('div', { class: 'keys-row' }, el('span', { text: d }), k.split(' · ').map((x) => el('kbd', { text: x })))))));
    layer.appendChild(keysEl);
  }
  let blankEl = null;
  function toggleBlank(on) {
    blank = on === undefined ? !blank : on;
    if (blankEl) blankEl.remove();
    blankEl = blank ? layer.appendChild(el('div', { class: 'blank', title: '아무 키나 누르면 돌아옵니다', onclick: () => toggleBlank(false) })) : null;
  }
  function toggleTest() {
    testMode = !testMode;
    viz.dataset.vkey = '';
    render();
  }

  function render() {
    const v = view;
    renderChrome(v);
    if (lastSlideId !== v.slide.id + v.started) {
      lastSlideId = v.slide.id + v.started;
      testMode = false;
      body.classList.remove('enter');
      void body.offsetWidth;
      body.classList.add('enter');
    }
    renderMeta(v);
    renderViz(v);
    renderClock(v);
    renderTools(v);
    renderReactions(v);
    renderLobby(v);
    if (remoteNote && v.remote === 'paired' && !remoteNote.classList.contains('ok')) {
      remoteNote.classList.add('ok');
      remoteNote.textContent = '휴대폰이 연결됐어요. 이 창은 닫아도 돼요.';
    }
    renderQpanel(v);
  }

  // ----- 조작 -----
  function next() {
    if (!view) return;
    if (view.started && lobbyOpen) return toggleLobby(false);
    if (!view.atEnd) return command('next');
    if (Date.now() - lastEndHint > 4000) {
      lastEndHint = Date.now();
      toast("마지막 슬라이드예요. 마치려면 '발표 마치기'를 누르세요.");
    }
    return undefined;
  }
  let lastEndHint = 0;
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !view) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || document.querySelector('.modal-back:not(.out)')) return; // 닫히는 중인 창은 막지 않는다
    const k = e.key;
    if (blank) {
      e.preventDefault();
      return toggleBlank(false);
    }
    if (k === 'Escape') {
      if (keysOpen) toggleKeys(false);
      else if (qpanelOpen) toggleQ(false);
      else if (lobbyOpen) toggleLobby(false);
      return;
    }
    if (tag === 'button' && (k === ' ' || k === 'Enter')) return; // 누른 버튼이 알아서 처리한다
    const key = k.length === 1 ? k.toLowerCase() : k;
    const kor = { 'ㅗ': 'h', 'ㅊ': 'c', 'ㅑ': 'i', 'ㅂ': 'q', 'ㅏ': 'k', 'ㅠ': 'b', 'ㅅ': 't', 'ㄹ': 'f' }[key] || key; // 한글 자판 상태에서도 동작
    if (kor === ' ' || kor === 'ArrowRight' || kor === 'PageDown') {
      e.preventDefault();
      next();
    } else if (kor === 'ArrowLeft' || kor === 'PageUp') {
      e.preventDefault();
      if (lobbyOpen) toggleLobby(false);
      else command('prev');
    } else if (kor === 'Enter') {
      e.preventDefault();
      if (!view.started) next();
      else command('reveal');
    } else if (kor === 'ArrowUp' || kor === 'ArrowDown') {
      if (viz._spotStep) {
        e.preventDefault();
        viz._spotStep(kor === 'ArrowUp' ? 1 : -1);
      }
    } else if (kor === 'h') command('hide');
    else if (kor === 'c') command('close');
    else if (kor === 'i') toggleLobby();
    else if (kor === 'q') toggleQ();
    else if (kor === 'k') toggleKeys();
    else if (kor === 'b') toggleBlank();
    else if (kor === 't') toggleTest();
    else if (kor === 'f') fullscreen();
    else if (/^[0-9]$/.test(kor)) {
      const sec = { 1: 60, 2: 120, 3: 180, 4: 240, 5: 300, 8: 30, 9: 10 }[kor];
      if (kor === '0') command('timer', { seconds: 0 });
      else if (sec) command('timer', { seconds: sec });
    }
  });
  joinBtn.onclick = () => toggleLobby();
  qbtn.onclick = () => toggleQ();

  // 마우스를 움직이면 조작 도구가 나타나고, 가만히 있으면 숨는다.
  let idleTimer = 0;
  const wake = () => {
    root.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => root.classList.add('idle'), 3500);
  };
  document.addEventListener('mousemove', wake);
  document.addEventListener('mousedown', wake);
  document.addEventListener('keydown', wake);
  wake();
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => view && renderViz(view), 200);
  });

  loop();
})();
