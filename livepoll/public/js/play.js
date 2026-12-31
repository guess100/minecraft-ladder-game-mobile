'use strict';
// 참가자 화면. 먼저 WebSocket으로 붙고, 안 되면 HTTPS 폴링으로 바꾼다.
(function () {
  const { $, el, put, clear, toast, api, qs, PHASE_NAMES } = LP;
  const m = /^\/j\/(\d{6})$/.exec(location.pathname);
  const code = m ? m[1] : qs('code') || '';
  if (!/^\d{6}$/.test(code)) {
    location.replace('/');
    return;
  }
  const POLL_MS = 2000;
  const QUIZ_COLORS = ['#2f5bea', '#e8743b', '#19a974', '#b14cc9', '#d9a514', '#1aa6b7'];
  const root = $('#root');
  root.className = 'play-wrap';
  const head = root.appendChild(el('div', { class: 'play-head' }));
  const main = root.appendChild(el('div', { class: 'stack grow' }));

  // ----- 기기 토큰: 다시 들어와도 같은 참가자로 인식된다 -----
  let memToken = null;
  function newToken() {
    const b = new Uint8Array(24);
    crypto.getRandomValues(b);
    return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function getToken() {
    try {
      let t = localStorage.getItem('lp_token');
      if (!t) {
        t = newToken();
        localStorage.setItem('lp_token', t);
      }
      return t;
    } catch (e) {
      return memToken || (memToken = newToken());
    }
  }
  const token = getToken();
  const tokenHeader = { headers: { 'X-Device-Token': token }, auth: false };

  // ----- 연결 -----
  let mode = qs('net') === 'poll' ? 'poll' : 'ws';
  let ws = null;
  let wsFails = 0;
  let wsEverOpen = false;
  let online = false;
  let stopped = false;
  let state = null;
  let skew = 0;
  let pollTimer = null;

  function setOnline(v) {
    online = v;
    renderHead();
  }
  function connectWs() {
    if (stopped) return;
    let opened = false;
    try {
      ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    } catch (e) {
      return startPolling();
    }
    const sock = ws;
    const guard = setTimeout(() => {
      if (!opened) sock.close();
    }, 5000);
    sock.onopen = () => {
      opened = true;
      wsEverOpen = true;
      wsFails = 0;
      clearTimeout(guard);
      setOnline(true);
      sock.send(JSON.stringify({ t: 'join', code, token }));
    };
    sock.onmessage = (e) => {
      try {
        onMsg(JSON.parse(e.data));
      } catch (err) { /* 무시 */ }
    };
    sock.onclose = () => {
      clearTimeout(guard);
      if (ws !== sock || stopped || mode !== 'ws') return;
      setOnline(false);
      wsFails++;
      // 한 번도 못 붙었으면 WebSocket이 막힌 환경으로 보고 폴링으로 바꾼다.
      if ((!wsEverOpen && wsFails >= 2) || wsFails >= 5) return startPolling();
      setTimeout(connectWs, Math.min(4000, 700 * wsFails));
    };
  }
  setInterval(() => {
    if (mode === 'ws' && ws && ws.readyState === 1) ws.send('{"t":"ping"}');
  }, 25000);

  function startPolling() {
    if (stopped) return;
    mode = 'poll';
    poll();
  }
  async function poll() {
    clearTimeout(pollTimer);
    if (stopped) return;
    try {
      const s = await api('GET', `/api/play/${code}/state?v=${state ? state.pv : ''}`, undefined, tokenHeader);
      setOnline(true);
      if (s) onMsg(s);
    } catch (e) {
      if (e.status === 404) return onMsg({ type: 'gone', message: e.message });
      setOnline(false);
    }
    pollTimer = setTimeout(poll, POLL_MS);
  }

  async function send(msg) {
    if (mode === 'ws') {
      if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
      else onMsg({ type: 'error', message: '연결 중입니다. 잠시 후 다시 눌러 주세요.' });
      return;
    }
    try {
      if (msg.t === 'answer') {
        const r = await api('POST', `/api/play/${code}/answer`, { slideId: msg.slideId, value: msg.value }, tokenHeader);
        onMsg({ type: 'ack', slideId: msg.slideId, mine: r.mine });
      } else if (msg.t === 'name') onMsg(await api('POST', `/api/play/${code}/name`, { nickname: msg.nickname }, tokenHeader));
      else if (msg.t === 'qna') onMsg(await api('POST', `/api/play/${code}/qna`, { action: msg.action, text: msg.text, id: msg.id }, tokenHeader));
    } catch (e) {
      onMsg({ type: 'error', message: e.message });
      if (e.status === 409) poll();
    }
  }

  // ----- 화면 상태 -----
  let draft = null; // 작성 중인 응답
  let draftFor = null;
  let editing = false;
  let busy = false;
  let lastKey = null;

  function onMsg(msg) {
    if (msg.type === 'state') {
      if (!state || state.slide.id !== msg.slide.id) {
        draft = null;
        editing = false;
      }
      state = msg;
      if (msg.now) skew = msg.now - Date.now();
      busy = false;
      if (msg.status === 'ended') stopped = true;
      render();
    } else if (msg.type === 'ack') {
      if (state && state.slide.id === msg.slideId) {
        state.mine = msg.mine;
        editing = false;
        busy = false;
        render();
      }
    } else if (msg.type === 'error') {
      busy = false;
      toast(msg.message, true);
      render(true);
    } else if (msg.type === 'gone') {
      stopped = true;
      state = null;
      clear(head);
      put(clear(main), notice('?', '발표를 찾을 수 없습니다', msg.message), el('a', { class: 'btn primary big block', href: '/', text: '코드 다시 입력하기' }));
    }
  }

  function renderHead() {
    clear(head);
    if (!state) {
      put(head, el('span', { text: online ? '' : '연결 중…' }));
      return;
    }
    put(head, 
      el('span', { class: 'grow', text: state.title }),
      !online && !stopped ? el('span', { class: 'conn-bad', text: '연결 확인 중' }) : null,
      el('span', { class: 'nowrap', text: `${state.index + 1} / ${state.total}` }));
  }
  const notice = (big, title, text) => el('div', { class: 'notice card' }, el('div', { class: 'big', text: big }), el('h2', { text: title }), text ? el('p', { class: 'muted', text }) : null);

  function mineText(slide, mine) {
    const c = slide.config;
    switch (slide.type) {
      case 'choice': return mine.map((i) => c.options[i]).join(', ');
      case 'quiz': return c.options[mine];
      case 'wordcloud': return mine.join(', ');
      case 'open': return mine;
      case 'scale': return c.items.map((it, i) => `${it}: ${mine[i]}점`).join('\n');
      case 'ranking': return mine.map((i, pos) => `${pos + 1}. ${c.options[i]}`).join('\n');
      default: return '';
    }
  }
  function submit(value) {
    if (busy) return;
    busy = true;
    send({ t: 'answer', slideId: state.slide.id, value });
    render(true);
  }
  const submitBtn = (label, getValue, valid) => el('button', { class: 'btn primary big block', text: busy ? '보내는 중…' : label, disabled: busy || !valid, onclick: () => submit(getValue()) });

  // ----- 유형별 입력 -----
  function formChoice(s) {
    const c = s.slide.config;
    if (!Array.isArray(draft)) draft = Array.isArray(s.mine) ? [...s.mine] : [];
    return [
      c.multi ? el('p', { class: 'muted small', text: '여러 개를 고를 수 있습니다.' }) : null,
      c.options.map((o, i) => el('button', {
        class: 'choice' + (c.multi ? ' multi' : '') + (draft.includes(i) ? ' on' : ''),
        onclick: () => {
          if (c.multi) draft = draft.includes(i) ? draft.filter((x) => x !== i) : [...draft, i];
          else draft = [i];
          render(true);
        },
      }, el('span', { class: 'box' }), el('span', { text: o }))),
      submitBtn('제출하기', () => draft, draft.length > 0),
    ];
  }
  function formQuiz(s) {
    const c = s.slide.config;
    const bar = el('i');
    const tick = () => {
      if (!bar.isConnected) return;
      const left = Math.max(0, s.deadline - (Date.now() + skew));
      bar.style.width = (left / (c.seconds * 1000)) * 100 + '%';
      if (left > 0) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return [
      el('div', { class: 'time-bar' }, bar),
      el('div', { class: 'quiz-grid' }, c.options.map((o, i) => el('button', {
        class: 'quiz-btn', style: { background: QUIZ_COLORS[i % QUIZ_COLORS.length] }, text: o, disabled: busy, onclick: () => submit(i),
      }))),
    ];
  }
  function formWords(s) {
    const n = s.slide.config.maxWords;
    if (!Array.isArray(draft)) draft = Array.isArray(s.mine) ? [...s.mine] : [];
    const inputs = Array.from({ length: n }, (_, i) => el('input', { type: 'text', maxlength: '20', value: draft[i] || '', placeholder: n > 1 ? `단어 ${i + 1}` : '단어', enterkeyhint: 'done', oninput: (e) => { draft[i] = e.target.value; btn.disabled = busy || !values().length; } }));
    const values = () => inputs.map((x) => x.value.trim()).filter(Boolean);
    const btn = submitBtn('제출하기', values, values().length > 0);
    return [el('p', { class: 'muted small', text: `짧은 단어로 ${n}개까지 적어 주세요.` }), inputs, btn];
  }
  function formOpen(s) {
    const max = s.slide.config.maxLen;
    if (typeof draft !== 'string') draft = typeof s.mine === 'string' ? s.mine : '';
    const count = el('span', { class: 'muted small', text: `${draft.length} / ${max}` });
    const ta = el('textarea', { maxlength: String(max), placeholder: '자유롭게 적어 주세요', oninput: (e) => { draft = e.target.value; count.textContent = `${draft.length} / ${max}`; btn.disabled = busy || !draft.trim(); } });
    ta.value = draft;
    const btn = submitBtn('제출하기', () => ta.value, !!draft.trim());
    return [ta, el('div', { class: 'row' }, el('div', { class: 'grow' }), count), btn];
  }
  function formScale(s) {
    const c = s.slide.config;
    if (!Array.isArray(draft)) draft = Array.isArray(s.mine) ? [...s.mine] : c.items.map(() => 0);
    return [
      c.minLabel || c.maxLabel ? el('p', { class: 'muted small', text: `1 = ${c.minLabel || '낮음'},  ${c.max} = ${c.maxLabel || '높음'}` }) : null,
      c.items.map((it, i) => el('div', { class: 'stack', style: { gap: '6px' } }, el('b', { text: it }),
        el('div', { class: 'scale-btns' }, Array.from({ length: c.max }, (_, k) => el('button', { class: draft[i] === k + 1 ? 'on' : '', text: String(k + 1), onclick: () => { draft[i] = k + 1; render(true); } }))))),
      submitBtn('제출하기', () => draft, draft.every((v) => v > 0)),
    ];
  }
  function formRanking(s) {
    const c = s.slide.config;
    if (!Array.isArray(draft)) draft = Array.isArray(s.mine) ? [...s.mine] : c.options.map((_, i) => i);
    const move = (pos, d) => {
      const to = pos + d;
      if (to < 0 || to >= draft.length) return;
      [draft[pos], draft[to]] = [draft[to], draft[pos]];
      render(true);
    };
    return [
      el('p', { class: 'muted small', text: '화살표로 순서를 바꿔 주세요. 위쪽이 높은 순위입니다.' }),
      draft.map((opt, pos) => el('div', { class: 'rank-item' }, el('span', { class: 'n', text: String(pos + 1) }), el('span', { class: 'grow', text: c.options[opt] }),
        el('button', { class: 'mv', text: '▲', 'aria-label': '위로', disabled: pos === 0, onclick: () => move(pos, -1) }),
        el('button', { class: 'mv', text: '▼', 'aria-label': '아래로', disabled: pos === draft.length - 1, onclick: () => move(pos, 1) }))),
      submitBtn('제출하기', () => draft, true),
    ];
  }
  const FORMS = { choice: formChoice, quiz: formQuiz, wordcloud: formWords, open: formOpen, scale: formScale, ranking: formRanking };

  // ----- Q&A -----
  let qnaList = null;
  function viewQna(s) {
    const open = s.phase === 'open';
    const ta = el('textarea', { maxlength: '150', placeholder: '질문을 적어 주세요', style: { minHeight: '70px' } });
    const btn = el('button', { class: 'btn primary block', text: '질문 올리기', onclick: () => {
      const text = ta.value.trim();
      if (!text) return;
      send({ t: 'qna', action: 'ask', text });
      ta.value = '';
    } });
    qnaList = el('div', { class: 'stack', style: { gap: '8px' } });
    fillQna(s);
    return [open ? [ta, btn] : el('p', { class: 'muted', text: '질문 받기가 끝났습니다.' }), qnaList];
  }
  function fillQna(s) {
    if (!qnaList) return;
    clear(qnaList);
    const open = s.phase === 'open';
    if (!s.qna.length) qnaList.append(el('p', { class: 'muted center', text: '아직 질문이 없습니다.' }));
    for (const q of s.qna) {
      const waiting = q.status === 'pending' || q.status === 'hidden';
      qnaList.append(el('div', { class: 'q-item' + (q.status === 'answered' ? ' answered' : '') },
        el('button', { class: 'up' + (q.voted ? ' on' : ''), disabled: !open || waiting, 'aria-label': '공감', onclick: () => send({ t: 'qna', action: 'vote', id: q.id }) }, '▲', el('br'), String(q.votes)),
        el('div', { class: 'txt' }, q.text, ' ',
          q.mine ? el('span', { class: 'badge', text: '내 질문' }) : null,
          q.status === 'pending' ? el('span', { class: 'badge warn', text: '승인 대기' }) : null,
          q.status === 'hidden' ? el('span', { class: 'badge gray', text: '숨겨짐' }) : null,
          q.status === 'answered' ? el('span', { class: 'badge gray', text: '답변 완료' }) : null)));
    }
  }

  function render(force) {
    const s = state;
    if (!s) return;
    renderHead();
    const key = [s.status, s.needName, s.slide.id, s.phase, JSON.stringify(s.mine), editing, s.quiz ? s.quiz.got : ''].join('|');
    if (!force && key === lastKey) {
      if (s.slide.type === 'qna') fillQna(s);
      return;
    }
    lastKey = key;
    qnaList = null;
    clear(main);
    if (s.status === 'ended') {
      put(main, notice('✓', '발표가 끝났습니다', '참여해 주셔서 감사합니다.'));
      return;
    }
    if (s.needName) {
      const input = el('input', { type: 'text', maxlength: '12', placeholder: '이름 또는 별명', enterkeyhint: 'done' });
      const go = () => input.value.trim() && send({ t: 'name', nickname: input.value });
      input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
      put(main, el('div', { class: 'card stack' }, el('h2', { text: '이름을 알려 주세요' }),
        el('p', { class: 'muted small', text: '이름은 화면의 순위표에 표시되고, 응답 결과와 함께 기록됩니다.' }), input,
        el('button', { class: 'btn primary big block', text: '참가하기', onclick: go })));
      return;
    }
    const slide = s.slide;
    const q = el('div', { class: 'play-q', text: slide.question });
    if (slide.type === 'content') {
      put(main, q, slide.config.body ? el('div', { class: 'mine', style: { whiteSpace: 'pre-wrap' }, text: slide.config.body }) : null, notice('👀', '큰 화면을 봐 주세요', ''));
      return;
    }
    if (slide.type === 'qna') {
      put(main, q, viewQna(s));
      return;
    }
    const answered = s.mine !== null && s.mine !== undefined;
    if (s.phase === 'wait') {
      put(main, q, notice('…', PHASE_NAMES.wait, slide.type === 'quiz' ? '시작하면 보기가 나타납니다. 빨리 맞힐수록 점수가 높습니다.' : '발표자가 시작하면 응답할 수 있습니다.'));
      return;
    }
    if (s.phase === 'open' && (!answered || (editing && slide.type !== 'quiz'))) {
      put(main, q, FORMS[slide.type](s));
      return;
    }
    // 제출 이후 또는 마감 이후
    put(main, q);
    if (slide.type === 'quiz' && s.quiz) {
      const right = answered && s.mine === slide.config.correct;
      put(main, notice(right ? '✓' : '✗', right ? `정답! +${s.quiz.got}점` : answered ? '아쉽네요' : '응답하지 못했습니다', `정답: ${slide.config.options[slide.config.correct]}`),
        el('div', { class: 'mine center' }, `내 점수 ${s.quiz.total.toLocaleString()}점`, s.quiz.rank ? ` · ${s.quiz.players}명 중 ${s.quiz.rank}위` : ''));
      main.querySelector('.notice .big').classList.add(right ? 'result-ok' : 'result-no');
      return;
    }
    if (answered) {
      put(main, notice('✓', s.phase === 'open' ? '제출했습니다' : '응답이 마감되었습니다', slide.type === 'quiz' ? '결과를 기다려 주세요.' : '큰 화면에서 결과를 확인하세요.'),
        el('div', { class: 'mine', style: { whiteSpace: 'pre-line' }, text: mineText(slide, s.mine) }));
      if (s.phase === 'open' && slide.type !== 'quiz') put(main, el('button', { class: 'btn block', text: '응답 고치기', onclick: () => { editing = true; draft = null; render(true); } }));
    } else put(main, notice('–', '응답이 마감되었습니다', '다음 질문을 기다려 주세요.'));
  }

  renderHead();
  put(clear(main), notice('…', '연결하는 중입니다', ''));
  if (mode === 'ws' && 'WebSocket' in window) connectWs();
  else startPolling();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && mode === 'poll' && !stopped) poll();
  });
})();
