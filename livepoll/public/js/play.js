'use strict';
// 참가자 화면. 먼저 WebSocket으로 붙고, 안 되면 HTTPS 폴링으로 바꾼다.
// 화면 하나 = 머리 블록(.p-field) + 할 일 하나(.p-body / .p-copy) + 한 줄짜리 바닥(.pl-foot).
// 답하는 동안 바닥에는 보내기 버튼만 있고, 반응은 기다리는 장면에서만, 질문하기는 머리의 아이콘으로 연다.
(function () {
  const { $, el, put, clear, toast, api, qs, icon, reactionIcon, REACTIONS, TYPES, brand, crown, sheet, fmtNum, fmtCode, rollNumber, roomOf, themeOf, reducedMotion } = LP;
  const m = /^\/j\/(\d{6})$/.exec(location.pathname);
  const code = m ? m[1] : qs('code') || '';
  if (!/^\d{6}$/.test(code)) {
    location.replace('/');
    return;
  }
  const POLL_MS = 2000;
  const root = $('#root');
  root.className = 'phone pl';
  root.dataset.room = 'lobby';
  const field = root.appendChild(el('section', { class: 'p-field' }));
  const offBar = root.appendChild(el('div', { class: 'p-off hidden', role: 'status' }));
  let mainEl = root.appendChild(el('div', { class: 'p-main' }));
  let foot = null; // 지금 화면의 바닥 줄
  // 남은 시간: 질문 화면에서는 머리 블록 안에(스크롤되지 않는다), 장면에서는 머리 줄의 작은 시계로 보인다.
  const timerBar = el('div', { class: 'pl-timer hidden', 'aria-live': 'off' }, el('span', { class: 'tr' }, el('i')), el('span', { class: 'p-clock' }, el('b'), el('span')));
  field.append(timerBar);
  const themeMeta = document.querySelector('meta[name=theme-color]');
  const probe = root.appendChild(el('i', { hidden: '' })); // 색 토큰을 실제 색으로 풀어 보는 자리

  // ----- 기기에 남겨 두는 것: 기기 토큰, 쓰던 답, 오늘 한 일 -----
  const mem = {};
  const store = {
    get(k) {
      try {
        const v = localStorage.getItem(k);
        return v === null ? (k in mem ? mem[k] : null) : JSON.parse(v);
      } catch (e) {
        return k in mem ? mem[k] : null;
      }
    },
    set(k, v) {
      mem[k] = v;
      try {
        if (v === null || v === undefined) localStorage.removeItem(k);
        else localStorage.setItem(k, JSON.stringify(v));
      } catch (e) { /* 저장이 막힌 브라우저에서는 이 탭에서만 기억한다 */ }
    },
  };
  function newToken() {
    const b = new Uint8Array(24);
    crypto.getRandomValues(b);
    return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  // 다시 들어와도 같은 참가자로 인식된다.
  function getToken() {
    try {
      let t = localStorage.getItem('lp_token');
      if (!t) {
        t = newToken();
        localStorage.setItem('lp_token', t);
      }
      return t;
    } catch (e) {
      return mem.token || (mem.token = newToken());
    }
  }
  const token = getToken();
  const tokenHeader = { headers: { 'X-Device-Token': token }, auth: false };
  const K_DRAFT = `lp_d_${code}_`;
  const K_JOUR = `lp_j_${code}`;
  const K_PROF = `lp_p_${code}`;
  // 다른 발표에서 남은 지 하루가 넘은 기록은 지운다.
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!/^lp_[djp]_\d{6}/.test(k) || k.indexOf(code) === 5) continue;
      const v = store.get(k);
      if (!v || !v.t || Date.now() - v.t > 864e5) localStorage.removeItem(k);
    }
  } catch (e) { /* 무시 */ }
  const journal = Object.assign({ a: {}, q: {}, rx: 0, rank: 0, total: 0 }, store.get(K_JOUR));
  const saveJournal = () => store.set(K_JOUR, Object.assign(journal, { t: Date.now() }));

  // ----- 연결 -----
  let mode = qs('net') === 'poll' ? 'poll' : 'ws';
  let ws = null;
  let wsFails = 0;
  let wsEverOpen = false;
  let online = false;
  let stopped = false;
  let state = null;
  let skew = 0;
  let readyAt = 0; // 퀴즈 보기가 열리는 때(이 기기의 시계로). 0이면 준비 중이 아니다
  let pollTimer = null;
  let retryTimer = null;
  let offTimer = null;
  let offShown = false;
  let queued = null; // 연결이 끊긴 동안 누른 보내기. 다시 붙으면 보낸다.
  let lastHeard = Date.now(); // 서버에서 마지막으로 소식이 온 때
  let waiting = null; // 보내고 답을 기다리는 응답 {slideId, value}
  let ackTimer = null;

  function paintOff() {
    const on = offShown && !stopped && !!state;
    offBar.classList.toggle('hidden', !on);
    if (on) put(clear(offBar), el('span', { class: 'dots' }, el('i'), el('i'), el('i')), el('span', { text: queued ? '연결이 끊겼어요. 다시 연결되면 바로 보낼게요.' : '연결이 끊겼어요. 다시 연결하고 있어요.' }));
  }
  function setOnline(v) {
    if (online === v) return;
    online = v;
    clearTimeout(offTimer);
    if (v) {
      if (offShown) {
        offShown = false;
        paintOff();
        if (state && !stopped) toast('다시 연결됐어요');
      }
    } else if (state) {
      offTimer = setTimeout(() => {
        offShown = true;
        paintOff();
      }, 1500);
    }
  }
  function connectWs() {
    if (stopped) return;
    clearTimeout(retryTimer);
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
      lastHeard = Date.now();
      clearTimeout(guard);
      setOnline(true);
      sock.send(JSON.stringify({ t: 'join', code, token }));
    };
    sock.onmessage = (e) => {
      lastHeard = Date.now();
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch (err) {
        return;
      }
      onMsg(msg);
    };
    sock.onclose = () => {
      clearTimeout(guard);
      if (ws !== sock || stopped || mode !== 'ws') return;
      setOnline(false);
      wsFails++;
      // 한 번도 못 붙었으면 WebSocket이 막힌 환경으로 보고 폴링으로 바꾼다.
      if ((!wsEverOpen && wsFails >= 2) || wsFails >= 5) return startPolling();
      retryTimer = setTimeout(connectWs, Math.min(4000, 700 * wsFails));
    };
  }
  // 신호가 약한 곳에서는 소켓이 끊긴 줄도 모르고 열려 있다. 한동안 소식이 없으면 버리고 다시 붙는다.
  function kick() {
    if (stopped || mode !== 'ws') return;
    const old = ws;
    ws = null;
    if (old) {
      old.onclose = null;
      old.onmessage = null;
      try {
        old.close();
      } catch (e) { /* 무시 */ }
    }
    setOnline(false);
    connectWs();
  }
  setInterval(() => {
    if (mode !== 'ws' || !ws || ws.readyState !== 1) return;
    if (Date.now() - lastHeard > 40000) return kick();
    ws.send('{"t":"ping"}');
  }, 15000);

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
      else flushQueued();
    } catch (e) {
      if (e.status === 404 || e.status === 410) return onMsg(Object.assign({ type: 'gone', message: e.message }, e.data));
      setOnline(false);
    }
    if (!stopped) pollTimer = setTimeout(poll, nextPoll());
  }
  // 정해진 때(보기가 열리는 때, 시간이 끝나는 때)가 다음 확인보다 이르면 그때 바로 물어본다.
  function nextPoll() {
    const left = !state ? 0 : readyAt ? readyAt - Date.now() : state.deadline ? state.deadline - (Date.now() + skew) : 0;
    return left > 0 ? Math.min(POLL_MS, left + 120) : POLL_MS;
  }

  function queue(msg) {
    clearTimeout(ackTimer);
    waiting = null;
    queued = { slideId: msg.slideId, value: msg.value };
    if (!offShown) {
      clearTimeout(offTimer);
      offShown = true;
    }
    paintOff();
    refreshSubmit();
  }
  // 끊긴 동안 누른 보내기를, 같은 질문이 아직 열려 있을 때만 다시 보낸다.
  function flushQueued() {
    if (!queued || !state) return;
    const q = queued;
    const sl = state.status === 'live' && state.started ? (state.deck ? state.deck.find((x) => x.id === q.slideId) : state.slide) : null;
    if (!sl || sl.id !== q.slideId || !sl.open) {
      queued = null;
      busy = false;
      toast(sl && sl.id === q.slideId ? '그사이 응답이 마감돼서 보내지 못했어요.' : '그사이 질문이 넘어가서 보내지 못했어요.', true);
      return;
    }
    if (mode === 'ws' && !(ws && ws.readyState === 1)) return;
    queued = null;
    // 끊기기 직전에 이미 닿았으면 다시 보내지 않는다(여러 번 보낼 수 있는 질문에서 두 번 들어가지 않게).
    const same = isDone(sl) && (Array.isArray(sl.mine) && Array.isArray(q.value) && typeof q.value[0] === 'string' ? q.value.every((t) => sl.mine.includes(String(t).trim()))
      : typeof q.value === 'string' && Array.isArray(sl.mine) ? sl.mine.includes(q.value.trim()) : JSON.stringify(sl.mine) === JSON.stringify(q.value));
    if (same) {
      busy = false;
      store.set(K_DRAFT + sl.id, null);
      draft = null;
      editing = false;
      lastKey = null;
      render();
      return;
    }
    busy = true;
    refreshSubmit();
    send({ t: 'answer', slideId: q.slideId, value: q.value });
  }

  async function send(msg) {
    if (mode === 'ws') {
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify(msg));
        if (msg.t === 'answer') {
          // 답이 오지 않으면 끊긴 것으로 보고, 쥐고 있다가 다시 붙어서 보낸다.
          waiting = { slideId: msg.slideId, value: msg.value };
          clearTimeout(ackTimer);
          ackTimer = setTimeout(() => {
            if (!waiting || stopped) return;
            queue({ slideId: waiting.slideId, value: waiting.value });
            kick();
          }, 5000);
        }
      } else if (msg.t === 'answer') queue(msg);
      else if (msg.t !== 'react') onMsg({ type: 'error', for: msg.t, message: '연결이 끊겼어요. 다시 연결되면 한 번 더 눌러 주세요.' });
      return;
    }
    try {
      if (msg.t === 'answer') {
        const r = await api('POST', `/api/play/${code}/answer`, { slideId: msg.slideId, value: msg.value }, tokenHeader);
        onMsg({ type: 'ack', slideId: msg.slideId, mine: r.mine });
      } else if (msg.t === 'profile') onMsg(await api('POST', `/api/play/${code}/profile`, { nickname: msg.nickname, avatar: msg.avatar }, tokenHeader));
      else if (msg.t === 'qna') onMsg(await api('POST', `/api/play/${code}/qna`, { action: msg.action, text: msg.text, id: msg.id }, tokenHeader));
      else if (msg.t === 'vote') onMsg(await api('POST', `/api/play/${code}/vote`, { slideId: msg.slideId, id: msg.id }, tokenHeader));
      else if (msg.t === 'react') await api('POST', `/api/play/${code}/react`, { k: msg.k }, tokenHeader);
    } catch (e) {
      if (msg.t === 'react') return;
      if (!e.status) {
        // 서버에 닿지 못했다: 응답은 쥐고 있다가 다시 보내고, 나머지는 그 자리에서 알린다.
        setOnline(false);
        if (msg.t === 'answer') return queue(msg);
        return onMsg({ type: 'error', for: msg.t, message: '연결이 끊겼어요. 다시 연결되면 한 번 더 눌러 주세요.' });
      }
      onMsg({ type: 'error', for: msg.t, message: e.message });
      if (e.status === 409) poll();
    }
  }

  // ----- 화면 상태 -----
  let draft = null; // 작성 중인 응답
  let editing = false;
  let busy = false;
  let lastKey = null;
  let at = 0; // 청중 속도일 때 내가 보고 있는 슬라이드 (deck.length면 마무리 장면)
  let placed = false; // 청중 속도에서 처음 볼 슬라이드를 정했는지
  let profileDraft = null; // {avatar, name, typed}
  let profileSheet = null;
  let qnaSheet = null;
  let paceSheet = null;
  let qnaListEl = null;
  let qnaSeen = store.get(`lp_q_${code}`) || 0; // 마지막으로 질문 목록을 열어 본 때의 답변 완료 수
  let voteListEl = null;
  let submitBtn = null;
  let submitSpec = null;
  let footErr = null;
  let nameErr = null;
  let qnaErr = null;
  let sceneId = '';
  let starDraft = 0;
  let rating = false;
  let dirty = false; // 이 질문에서 무엇이든 손댔는지
  let profileWait = false; // 이름 바꾸기를 보내고 답을 기다리는 중
  let openQ = ''; // 긴 질문을 펼쳐 둔 슬라이드
  const celebrated = new Set();
  const told = new Set(); // 보내지 않은 답이 있다고 이미 알린 질문
  const opened = new Set(); // 보기가 이미 한 번 등장한 퀴즈

  const cur = () => (state.deck ? state.deck[Math.min(at, state.deck.length - 1)] : state.slide);
  const isDone = (x) => x.mine !== null && x.mine !== undefined;
  const asksAnswer = (x) => x.type !== 'content' && x.type !== 'qna';
  const col = (i) => `var(--c${(i % 8) + 1})`;
  const saveDraft = () => {
    const sl = state && state.status === 'live' && state.started && state.me ? cur() : null;
    if (sl && !editing) store.set(K_DRAFT + sl.id, draft === null ? null : { v: draft, t: Date.now() });
  };
  const loadDraft = (sl) => {
    const d = store.get(K_DRAFT + sl.id);
    return d && d.v !== undefined ? d.v : null;
  };
  const emptyDraft = (d) => d === null || d === undefined || d === '' || (Array.isArray(d) && !d.some((x) => (Array.isArray(x) ? true : x !== '' && x !== 0 && x !== null && x !== undefined)));

  function onMsg(msg) {
    if (msg.type === 'state') {
      const prevSlide = state && state.started && state.status === 'live' && state.me ? cur() : null;
      state = msg;
      if (msg.now) skew = msg.now - Date.now();
      // 같은 카운트다운의 소식이 거듭 와도 숫자가 뒤로 가지 않게 처음 정한 때를 지킨다.
      if (msg.phase !== 'ready') readyAt = 0;
      else if (!readyAt || Math.abs(readyAt - Date.now() - msg.readyMs) > 700) readyAt = Date.now() + msg.readyMs;
      if (state.deck && state.started && !placed) {
        // 청중 속도에서는 발표자 화면을 따라가지 않는다. 처음이면 맨 앞부터, 다시 들어왔으면 아직 답하지 않은 질문부터 본다.
        placed = true;
        const i = state.deck.findIndex((x) => asksAnswer(x) && !isDone(x));
        at = state.deck.some(isDone) ? (i < 0 ? state.deck.length - 1 : i) : 0;
      }
      const nowSlide = state.started && state.status === 'live' && state.me ? cur() : null;
      if (!prevSlide || !nowSlide || prevSlide.id !== nowSlide.id) {
        // 쓰던 글은 기기에 남아 있어서, 같은 질문으로 돌아오면 다시 나타난다. 보내진 것으로 읽히지 않게 말하고, 퀴즈가 시작될 때는 가리지 않는다.
        const wrote = typeof draft === 'string' || (prevSlide && prevSlide.type === 'wordcloud');
        if (prevSlide && nowSlide && wrote && dirty && !editing && !isDone(prevSlide) && !emptyDraft(draft) && nowSlide.type !== 'quiz' && !told.has(prevSlide.id)) {
          told.add(prevSlide.id); // 같은 질문을 두고 거듭 말하지 않는다
          const t = toast('앞 질문의 답은 보내지 않았어요. 그 질문이 다시 열리면 이어서 쓸 수 있어요.', { ms: 4200 });
          t.replaceChild(icon('edit', 18), t.firstChild);
          t.classList.add('plain');
        }
        draft = null;
        editing = false;
        dirty = false;
      }
      if (waiting && (!nowSlide || nowSlide.id !== waiting.slideId) && !(state.deck && state.deck.some((x) => x.id === waiting.slideId))) {
        // 기다리던 질문이 넘어갔다: 더 기다리지 않는다.
        clearTimeout(ackTimer);
        waiting = null;
      }
      busy = !!queued || !!waiting;
      note();
      if (msg.status === 'ended') {
        stopped = true;
        queued = null;
        for (const s of [profileSheet, qnaSheet, paceSheet]) if (s) s.close();
      }
      if (msg.me && profileSheet && profileWait) profileSheet.close();
      profileWait = false;
      render();
      flushQueued();
    } else if (msg.type === 'ack') {
      clearTimeout(ackTimer);
      waiting = null;
      const sl = state && state.started ? (state.deck ? state.deck.find((x) => x.id === msg.slideId) : state.slide) : null;
      store.set(K_DRAFT + msg.slideId, null);
      if (sl && sl.id === msg.slideId) {
        sl.mine = msg.mine;
        editing = false;
        draft = null;
        busy = false;
        note();
        render();
      }
    } else if (msg.type === 'error') {
      if (msg.for === 'answer') {
        clearTimeout(ackTimer);
        waiting = null;
      }
      busy = false;
      profileWait = false;
      if (!showError(msg.for, msg.message)) toast(msg.message, true);
      refreshSubmit();
      for (const b of mainEl.querySelectorAll('.ptile')) {
        b.disabled = false;
        b.classList.remove('picked');
      }
    } else if (msg.type === 'gone') {
      // 끊긴 사이에 발표가 끝났으면, 함께하던 사람에게는 끝난 장면(별점)을 그대로 보여 준다.
      if (msg.ended && state && state.me) return onMsg({ type: 'state', status: 'ended', title: msg.title || state.title, theme: state.theme, me: state.me, rated: 0 });
      stopped = true;
      state = null;
      paintOff();
      if (msg.theme) applyTheme(msg.theme);
      viewGone(msg);
    }
  }
  // 오늘 한 일을 적어 둔다(끝났을 때 돌아보기에 쓴다).
  function note() {
    const s = state;
    if (!s || s.status !== 'live' || !s.started) return;
    let changed = false;
    for (const sl of s.deck || (s.slide ? [s.slide] : [])) {
      if (isDone(sl) && !journal.a[sl.id]) {
        journal.a[sl.id] = 1;
        changed = true;
      }
    }
    if (s.quiz && s.slide) {
      const z = s.quiz;
      const old = journal.q[s.slide.id];
      if (!old || old.g !== z.got || old.r !== z.right) {
        journal.q[s.slide.id] = { r: !!z.right, g: z.got };
        changed = true;
      }
      if (journal.rank !== (z.rank || 0) || journal.total !== z.total) {
        journal.rank = z.rank || 0;
        journal.total = z.total;
        journal.players = z.players;
        changed = true;
      }
    }
    if (changed) saveJournal();
  }
  // 오류는 문제가 생긴 곳 바로 옆에 보인다. 자리가 없을 때만 알림으로 띄운다.
  function showError(what, message) {
    const slot = what === 'profile' ? nameErr : what === 'answer' ? footErr : what === 'qna' ? qnaErr : null;
    if (!slot || !slot.isConnected) return false;
    slot.textContent = message;
    slot.classList.remove('hidden', 'shake');
    void slot.offsetWidth;
    slot.classList.add('shake');
    if (slot._input) {
      slot._input.setAttribute('aria-invalid', 'true');
      slot._input.focus();
    }
    return true;
  }
  function clearError(slot) {
    if (!slot) return;
    slot.classList.add('hidden');
    slot.textContent = '';
    if (slot._input) slot._input.removeAttribute('aria-invalid');
  }
  const errLine = () => el('p', { class: 'error-text foot-err hidden', role: 'alert' });

  // ----- 화면 크기: 키보드가 올라오면 보이는 영역에 맞춘다 -----
  const vv = window.visualViewport;
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const isText = (n) => !!n && (n.tagName === 'TEXTAREA' || (n.tagName === 'INPUT' && /^(text|search|tel|url|email|number|password)$/.test(n.type)));
  let wide = false;
  let wideW = 0;
  let fullH = 0; // 이 방향에서 본 가장 큰 높이
  let typeH = 0; // 글을 쓰던 때의 높이
  function fit() {
    const zoomed = vv && vv.scale > 1.01;
    const h = vv && !zoomed ? vv.height : window.innerHeight;
    const top = vv && !zoomed ? vv.offsetTop : 0;
    root.style.setProperty('--vh', h + 'px');
    root.style.top = top + 'px';
    const typing = isText(document.activeElement);
    // 가로 배치는 화면을 돌렸을 때만. 키보드가 올라와 보이는 높이가 줄어든 세로 화면은 가로가 아니다.
    const iw = window.innerWidth;
    if (!typing || iw !== wideW) wide = iw > window.innerHeight && window.innerHeight < 500 && iw >= 520;
    if (iw !== wideW) fullH = 0;
    wideW = iw;
    fullH = Math.max(fullH, h);
    if (typing) typeH = h;
    const was = root.classList.contains('kb');
    // 보내기를 누르면 초점은 먼저 떠나지만 키보드는 아직 올라와 있다. 그때 배치를 되돌리면 단추가 손끝에서 달아난다.
    const held = was && fullH - typeH > 60 && h < typeH + 40;
    const kb = (!wide && h < 480) || (coarse && (typing || held));
    root.classList.toggle('kb', kb);
    root.classList.toggle('wide', wide);
    root.classList.toggle('typing', typing);
    fitQuestion(h, kb);
    // 몸통의 높이: 2x2 판·그림·보기 줄이 이 안에 맞춰 커지고 작아진다.
    const body = mainEl.querySelector('.p-body');
    if (body) root.style.setProperty('--bh', body.clientHeight + 'px');
    fitTiles();
    for (const ta of root.querySelectorAll('.inwrap.area textarea')) grow(ta);
    fades();
    // 알림은 바닥 줄 위에, 키보드가 올라와 있으면 그 위에 뜬다. 글로 답하는 화면의 바닥은 입력 칸까지이므로 보내기 줄만 잰다.
    const under = Math.max(0, window.innerHeight - h - top);
    const row = foot && foot.isConnected ? (foot.classList.contains('entry') && !kb && foot.querySelector(':scope > .rowx')) || foot : null;
    document.body.style.setProperty('--toast-bottom', under + (row ? Math.max(0, top + h - row.getBoundingClientRect().top) : 0) + 12 + 'px');
    if (kb && !was && typing) setTimeout(() => document.activeElement && document.activeElement.scrollIntoView({ block: 'nearest' }), 60);
  }
  // 긴 질문: 답할 자리를 남기고 접는다. 접힌 질문은 '질문 펼치기'로 모두 읽는다.
  function fitQuestion(h, kb) {
    const q = field.querySelector('.p-q');
    const more = field.querySelector('.q-more');
    if (!q || !more) return;
    q.classList.remove('cut');
    const lh = parseFloat(getComputedStyle(q).lineHeight) || 30;
    const lines = Math.round(q.scrollHeight / lh);
    const room = root.dataset.room === 'quiz' ? .15 : .17;
    const max = wide || field.dataset.full ? 99 : kb ? 2 : Math.max(2, Math.floor((h * room) / lh));
    const long = lines > max;
    const shown = long && openQ === more.dataset.id;
    more.classList.toggle('hidden', !long);
    more.firstChild.textContent = shown ? '질문 접기' : '질문 펼치기';
    more.setAttribute('aria-expanded', shown ? 'true' : 'false');
    if (long && !shown) {
      q.style.setProperty('--lines', String(max));
      q.classList.add('cut');
    }
  }
  // 퀴즈 타일: 가장 긴 낱말이 쪼개지지 않고 모두 한 화면에 들어오는 가장 큰 글자를 고른다(한 문제 안에서는 모두 같은 크기).
  const TILE_STEPS = [[2, 25, 2], [2, 21, 3], [2, 17, 3], [1, 21, 2], [1, 17, 3], [1, 15, 9]];
  const ruler = document.createElement('canvas').getContext('2d');
  function wordWidth(text, px) {
    ruler.font = `700 ${px}px ${getComputedStyle(root).fontFamily}`;
    return Math.max(...String(text).split(/\s+/).map((x) => ruler.measureText(x).width)) * 1.02;
  }
  function fitTiles() {
    const box = mainEl.querySelector('.ptiles');
    const body = box && box.closest('.p-body');
    if (!box || !body.clientHeight) return;
    const texts = [...box.querySelectorAll('.t')];
    for (const [cols, px, max] of texts.length < 3 ? [[2, 44, 1], ...TILE_STEPS] : TILE_STEPS) {
      box.classList.toggle('one', cols === 1);
      box.style.setProperty('--ts', px + 'px');
      const room = texts[0].parentNode.clientWidth - 28 - (getComputedStyle(texts[0].parentNode).flexDirection === 'row' ? 50 : 0);
      if (texts.every((t) => wordWidth(t.textContent, px) <= room && Math.round(t.offsetHeight / (px * 1.22)) <= max) && body.scrollHeight <= body.clientHeight + 1) return;
    }
  }
  // 아래에 더 있으면 끝을 흐려서 알려 준다.
  function fades() {
    for (const b of mainEl.querySelectorAll('.p-body, .p-copy')) b.classList.toggle('more', !b.classList.contains('ready') && b.scrollHeight - b.clientHeight - b.scrollTop > 8);
  }
  document.addEventListener('scroll', (e) => {
    if (e.target.classList && (e.target.classList.contains('p-body') || e.target.classList.contains('p-copy'))) fades();
  }, { capture: true, passive: true });
  if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', () => fit());
  // 여러 줄 칸은 쓰는 만큼 자란다. 글자 수는 칸 아래 줄에 따로 있어서 글과 겹치지 않는다.
  function grow(ta) {
    const cs = getComputedStyle(ta);
    const lh = parseFloat(cs.lineHeight) || 25;
    const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom); // 위아래 여백은 감싼 상자가 갖는다: 길어져 밀려도 글줄이 여백까지 번지지 않는다
    const typing = root.classList.contains('kb');
    const vh = parseFloat(root.style.getPropertyValue('--vh')) || 640;
    const lines = ta.closest('.q-form') ? 3 : typing ? Math.max(2, Math.min(5, Math.floor((vh * .3) / lh))) : Math.max(4, Math.floor((vh * .3) / lh));
    ta.style.height = 'auto';
    ta.style.height = Math.min(lines * lh + pad, Math.max(ta.scrollHeight, parseFloat(cs.minHeight) || 0)) + 'px';
  }
  if (vv) {
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
  }
  window.addEventListener('resize', fit);
  document.addEventListener('focusin', fit);
  document.addEventListener('focusout', () => setTimeout(fit, 0));
  document.addEventListener('touchstart', () => {}, { passive: true }); // iOS에서 :active가 바로 보이게
  fit();

  // ----- 테마: 휴대폰도 큰 화면과 같은 옷을 입는다 -----
  let themeNow = '';
  function applyTheme(t) {
    const cls = 'theme-' + themeOf(t || 'paper');
    if (cls === themeNow) return;
    document.body.classList.remove('theme-paper', 'theme-room', 'theme-night');
    document.body.classList.add(cls);
    themeNow = cls;
  }
  // 바깥 바탕과 브라우저 띠 색을 지금 화면에 맞춘다(색은 토큰에서 읽는다).
  function paintChrome() {
    document.body.style.background = getComputedStyle(root).backgroundColor;
    // 머리 블록 색은 바뀌는 중일 수 있으니, 도착할 색을 따로 풀어서 읽는다.
    probe.style.backgroundColor = (field.classList.contains('scene') && field.style.getPropertyValue('--field')) || 'var(--room)';
    if (themeMeta) themeMeta.content = getComputedStyle(probe).backgroundColor;
  }

  // ----- 머리 줄·타이머 -----
  let qnaBtn = null;
  function qnaLabel() {
    const n = state && state.qna ? state.qna.length : 0;
    return `질문하기${n ? ' · ' + n : ''}`;
  }
  function paintQnaBtn() {
    if (!qnaBtn || !state || !state.qna) return;
    const n = state.qna.length;
    const answered = state.qna.filter((q) => q.mine && q.status === 'answered').length;
    qnaBtn.firstChild.textContent = qnaLabel();
    qnaBtn.setAttribute('aria-label', n ? `질문하기, 올라온 질문 ${n}개` : '질문하기');
    const cnt = qnaBtn.lastChild;
    cnt.dataset.n = n ? String(n) : '';
    cnt.classList.toggle('hidden', !n);
    cnt.classList.toggle('new', answered > qnaSeen);
  }
  function headEl(plain) {
    const s = state;
    if (!s || !s.me || plain) {
      qnaBtn = null;
      return el('header', { class: 'p-head' }, brand(), s && s.title ? el('span', { class: 'p-sess', text: `${s.title} · ${fmtCode(code)}` }) : null);
    }
    const live = s.status === 'live';
    const tools = el('div', { class: 'p-tools' });
    if (live && s.started && s.deck) {
      tools.append(el('button', { class: 'icon-btn pace-map', type: 'button', 'aria-label': '질문 목록 보기', onclick: openPace }, icon('table', 24)));
    }
    qnaBtn = null;
    if (live && s.started && s.qna && (at >= (s.deck ? s.deck.length : Infinity) || cur().type !== 'qna')) {
      // 질문하기는 머리의 아이콘 하나. 글자는 화면 읽기용이고, 개수는 작은 표시로 보인다.
      qnaBtn = el('button', { class: 'icon-btn qna-fab', type: 'button', onclick: openQna }, el('span', { class: 'sr-only' }), icon('chat', 24), el('i', { class: 'cnt hidden', 'aria-hidden': 'true' }));
      tools.append(qnaBtn);
      paintQnaBtn();
    }
    return el('header', { class: 'p-head' },
      el('button', { class: 'pl-me', type: 'button', 'aria-label': live ? `${s.me.name}, 이름과 캐릭터 바꾸기` : s.me.name, onclick: openProfile, disabled: !live }, Avatars.el(s.me.avatar), el('span', { text: s.me.name })),
      tools);
  }
  let timerRaf = 0;
  function renderTimer() {
    cancelAnimationFrame(timerRaf);
    const on = !!(state && state.status === 'live' && state.started && state.deadline && state.timerMs);
    const changed = timerBar.classList.contains('hidden') === on;
    timerBar.classList.toggle('hidden', !on);
    if (changed) fit(); // 머리 블록의 높이가 바뀐다
    if (!on) return;
    const bar = timerBar.firstChild.firstChild;
    const num = timerBar.lastChild.firstChild;
    const unit = timerBar.lastChild.lastChild;
    const tick = () => {
      const left = Math.max(0, state.deadline - (Date.now() + skew));
      const sec = Math.ceil(left / 1000);
      const text = sec >= 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : String(sec);
      if (num.textContent !== text) {
        num.textContent = text;
        unit.textContent = sec >= 60 ? '' : '초';
        timerBar.setAttribute('aria-label', `남은 시간 ${sec}초`);
      }
      bar.style.width = Math.min(100, (left / state.timerMs) * 100) + '%';
      timerBar.classList.toggle('low', left < 5000 && left > 0);
      timerBar.classList.toggle('over', left <= 0);
      if (left > 0) timerRaf = requestAnimationFrame(tick);
    };
    tick();
  }

  // ----- 머리 블록: 질문 또는 장면 -----
  // 한 번 떨어지고 멈추는 납작한 색종이. 캐릭터와 말풍선 자리는 비워 둔다.
  function confetti(cols, n, fall) {
    const box = el('div', { class: 'p-cf' + (fall ? '' : ' still'), 'aria-hidden': 'true' });
    let k = 0;
    for (let i = 0; i < 300 && k < n; i++) {
      const x = Math.random() * 96;
      const y = 18 + Math.random() * 62;
      if (x > 27 && x < 73 && y > 36) continue;
      if (x > 50 && x < 92 && y > 22 && y < 46) continue;
      k++;
      box.append(el('i', { style: { left: x.toFixed(0) + '%', top: y.toFixed(0) + '%', '--c': cols[k % cols.length], '--s': (7 + Math.random() * 6).toFixed(0) + 'px', '--ar': k % 3 === 0 ? '0.4' : '1', '--br': k % 3 === 1 ? '50%' : '3px', '--rot': Math.round(Math.random() * 180) + 'deg', '--d': Math.round(Math.random() * 260) + 'ms' } }));
    }
    return box;
  }
  const CF = {
    sent: ['var(--fill-paper)', 'var(--primary)', 'var(--c1)', 'var(--on-fill)'],
    right: ['var(--good)', 'var(--fill-paper)', 'var(--gold)', 'var(--primary)', 'var(--c1)'],
    final: ['var(--primary)', 'var(--fill-paper)', 'var(--c1)', 'var(--c3)', 'var(--c4)'],
  };
  // o: {id, bg, h, hero, mood, code, bubble, left, conf, n, crown, rank, plain, cls, act, extra}
  function scene(o) {
    const code0 = o.code || (state && state.me ? state.me.avatar : LP.HOST);
    const who = o.mood === undefined ? code0 : Avatars.withMood(code0, o.mood);
    const fresh = sceneId !== o.id;
    sceneId = o.id;
    const party = o.conf && !celebrated.has(o.id);
    if (o.conf) celebrated.add(o.id);
    field.className = 'p-field scene' + (fresh ? '' : ' still') + (o.cls ? ' ' + o.cls : '');
    field.style.setProperty('--field', o.bg || Avatars.bg(who));
    field.style.setProperty('--h', o.h + '%');
    field.style.setProperty('--hf', String(o.h / 100));
    const actor = el('div', { class: 'p-actor' + (o.left ? ' left' : '') + (o.act ? ' ' + o.act : ''), style: { '--hero': String(o.hero) } },
      o.crown ? crown(62) : null, o.face || Avatars.face(who), o.bubble ? el('span', { class: 'p-bubble', text: o.bubble }) : null);
    const head = headEl(o.plain);
    put(clear(field), head, el('div', { class: 'p-scene' + (o.rank ? ' ped' : '') + (o.extra ? ' has-extra' : '') }, el('div', { class: 'floor' }),
      o.conf ? confetti(o.conf, o.n || 12, party && fresh) : null, actor, o.rank ? el('div', { class: 'p-pedestal', text: String(o.rank) }) : null, o.extra || null));
    const tools = head.querySelector('.p-tools');
    if (tools) tools.prepend(timerBar);
    else head.append(timerBar);
    root.classList.add('is-scene');
    return actor;
  }
  function moreBtn(id) {
    // 글을 쓰던 중에 눌러도 키보드가 내려가지 않게 초점을 가져가지 않는다.
    return el('button', { class: 'q-more hidden', type: 'button', data: { id }, onpointerdown: (e) => e.preventDefault(), onmousedown: (e) => e.preventDefault(), onclick: () => {
      openQ = openQ === id ? '' : id;
      fit();
    } }, el('span'), icon('down', 16));
  }
  function questionField(sl, index, total, full) {
    const info = TYPES[sl.type] || { name: '' };
    sceneId = '';
    field.className = 'p-field';
    field.style.removeProperty('--field');
    field.style.removeProperty('--h');
    field.style.removeProperty('--hf');
    if (full) field.dataset.full = '1';
    else delete field.dataset.full;
    const q = sl.question || '';
    put(clear(field), headEl(),
      el('div', { class: 'p-qwrap' },
        el('div', { class: 'p-qtop' }, el('p', { class: 'pl-kicker p-eyebrow', text: `${index + 1} / ${total} · ${info.name}` }), moreBtn(sl.id)),
        q ? el('h1', { class: 'p-q disp' + (q.length > 90 ? ' xl' : q.length > 40 ? ' l' : ''), text: q }) : null),
      timerBar);
    root.classList.remove('is-scene');
  }
  // 몸통과 바닥을 갈아 끼운다. wrap을 주면 그 요소(입장 폼)가 둘을 감싼다.
  function mount(body, footEl, wrap) {
    const w = wrap || el('div', {});
    w.classList.add('p-main');
    // 같은 장면을 다시 그릴 때(결과가 뒤늦게 온 때 등)는 글이 다시 떠오르지 않는다.
    if (field.classList.contains('still')) w.classList.add('still');
    put(w, body, footEl);
    root.replaceChild(w, mainEl);
    mainEl = w;
    foot = footEl || null;
  }
  const copy = (...kids) => el('main', { class: 'p-copy' }, kids);
  const bodyOf = (cls, ...kids) => el('main', { class: 'p-body' + (cls ? ' ' + cls : '') }, kids);
  const heading = (text, live) => el('h1', { class: 'p-h disp', text, 'aria-live': live ? 'polite' : null });
  const para = (text) => el('p', { class: 'p-p', text });

  // ----- 바닥 줄 -----
  let lastRx = 0;
  function reactRow() {
    const s = state;
    if (!s || !s.reactions || !s.reactions.length) return null;
    return el('div', { class: 'rowx' }, s.reactions.filter((k) => REACTIONS[k]).map((k) => el('button', { class: 'rx-btn', type: 'button', 'aria-label': REACTIONS[k].label + ' 보내기', onclick: (e) => {
      const now = Date.now();
      if (now - lastRx < 260) return; // 서버도 0.25초 안에 거듭 누른 것은 버린다
      lastRx = now;
      send({ t: 'react', k });
      journal.rx++;
      saveJournal();
      const b = e.currentTarget;
      b.classList.remove('tap');
      void b.offsetWidth;
      b.classList.add('tap');
      const fly = b.appendChild(el('span', { class: 'rx-fly' }, reactionIcon(k, 28)));
      setTimeout(() => fly.remove(), 700);
    } }, reactionIcon(k, 28))));
  }
  // 기다리는 장면의 바닥: 반응 보내기. 청중 속도에서는 그 아래에 이전·다음이 붙는다.
  function footWait(primary) {
    const row = reactRow();
    const nav = state.deck ? paceRow(primary) : null;
    if (!row && !nav) return null;
    return el('footer', { class: 'pl-foot react' + (nav ? ' pace' : '') }, row ? [nav ? null : el('p', { class: 'cap', text: '큰 화면에 반응 보내기' }), row] : null, nav);
  }
  function submitButton() {
    submitBtn = el('button', { class: 'btn primary lg', type: 'button', onclick: trySubmit });
    return submitBtn;
  }
  // 답하는 동안의 바닥: 보내기 버튼 한 줄.
  function footSubmit() {
    footErr = errLine();
    const btn = submitButton();
    const f = el('footer', { class: 'pl-foot p-foot' + (state.deck ? ' pace' : '') }, footErr, state.deck ? paceRow(btn) : btn);
    refreshSubmit();
    return f;
  }
  // 글로 답하는 질문의 바닥: 입력 칸과 보내기. 키보드가 올라오면 한 줄로 붙어 키보드 바로 위에 놓인다.
  function footEntry(fields, hint) {
    footErr = errLine();
    const btn = submitButton();
    const f = el('footer', { class: 'pl-foot p-foot entry' + (state.deck ? ' pace' : '') }, fields, hint || null, footErr, state.deck ? paceRow(btn) : el('div', { class: 'rowx' }, btn));
    refreshSubmit();
    return f;
  }
  // 청중 속도(설문처럼 각자 넘기는 방식): 이전 + 하나뿐인 주 버튼.
  function paceRow(primary) {
    const last = at >= state.deck.length - 1;
    const end = at >= state.deck.length;
    return el('div', { class: 'rowx nav' },
      el('button', { class: 'btn lg prev', type: 'button', disabled: at <= 0, onclick: () => move(-1) }, '이전'),
      primary || (end ? null : el('button', { class: 'btn primary lg pace-go', type: 'button', onclick: () => move(1) }, last ? '마무리' : '다음')));
  }
  function move(d) {
    goTo(at + d);
  }
  function goTo(i) {
    at = Math.max(0, Math.min(state.deck.length, i));
    draft = null;
    editing = false;
    dirty = false;
    render(true);
  }

  // ----- 입장: 캐릭터와 이름 -----
  function freshProfile() {
    const saved = !state.me && store.get(K_PROF);
    if (state.me) return { avatar: state.me.avatar, name: state.me.name, typed: true };
    if (saved && saved.avatar) return state.names && !saved.typed ? Object.assign(saved, { name: '' }) : saved;
    const avatar = Avatars.random();
    return { avatar, name: state.names ? '' : Avatars.nickname(avatar), typed: false };
  }
  // 얼굴과 이름을 함께 다시 뽑는다. 직접 적은 이름은 건드리지 않는다.
  function reroll(paint) {
    profileDraft.avatar = Avatars.random(profileDraft.avatar);
    // 이름을 기록하는 발표에서는 별명을 지어 주지 않는다: 누가 답했는지 알아야 하는 자리다.
    if (!profileDraft.typed && !state.names) profileDraft.name = Avatars.nickname(profileDraft.avatar);
    if (!state.me) store.set(K_PROF, Object.assign(profileDraft, { t: Date.now() }));
    paint(true);
  }
  function nameField(isEdit, onRoll) {
    const input = el('input', { type: 'text', maxlength: '16', placeholder: '이름을 적어 주세요', value: profileDraft.name, enterkeyhint: 'go', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', id: isEdit ? 'name-edit' : 'name-in' });
    const clearBtn = el('button', { class: 'icon-btn', type: 'button', 'aria-label': '이름 지우기', onclick: () => {
      input.value = '';
      input.dispatchEvent(new Event('input'));
      input.focus();
    } }, icon('x', 20));
    nameErr = el('p', { class: 'error-text hidden', role: 'alert' });
    nameErr._input = input;
    input.addEventListener('input', () => {
      profileDraft.name = input.value;
      profileDraft.typed = !!input.value.trim();
      clearBtn.classList.toggle('hidden', !input.value);
      clearError(nameErr);
      if (!state.me) store.set(K_PROF, Object.assign(profileDraft, { t: Date.now() }));
    });
    clearBtn.classList.toggle('hidden', !input.value);
    const submit = (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) {
        nameErr.classList.remove('hidden');
        nameErr.textContent = state.names ? '이름을 적어 주세요.' : '이름을 적어 주세요. 다시 뽑기를 누르면 이름도 함께 나와요.';
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      if (state.me && name === state.me.name && profileDraft.avatar === state.me.avatar) {
        if (profileSheet) profileSheet.close();
        return;
      }
      profileWait = true;
      send({ t: 'profile', nickname: name, avatar: profileDraft.avatar });
    };
    const label = el('label', { class: 'field' }, el('span', { text: state.names ? '이름 · 큰 화면에도 보여요' : '큰 화면에 보일 이름' }), el('div', { class: 'name-row' }, input, clearBtn));
    return { input, label, submit, sync: () => {
      input.value = profileDraft.name;
      clearBtn.classList.toggle('hidden', !input.value);
      clearError(nameErr);
      if (onRoll) onRoll();
    } };
  }
  function joinNote() {
    return state.names
      ? el('p', { class: 'join-note warn' }, icon('alert', 18), el('span', { text: '이 발표는 이름과 응답이 함께 기록돼요.' }))
      : el('p', { class: 'join-note', text: '이름은 입장 화면과 순위표에만 보여요. 투표와 의견에는 이름이 붙지 않아요.' });
  }
  function viewJoin() {
    if (!profileDraft) profileDraft = freshProfile();
    root.dataset.room = 'lobby';
    const avaBtn = el('button', { class: 'join-ava', type: 'button', 'aria-label': state.names ? '캐릭터 다시 뽑기' : '캐릭터와 이름 다시 뽑기' });
    const rollBtn = el('button', { class: 'chip reroll', type: 'button' }, icon('dice', 18), '다시 뽑기');
    const f = nameField(false);
    const paint = (pop) => {
      const c = Avatars.withMood(profileDraft.avatar, 1);
      // 홀로 선 캐릭터. 시험·도구가 찾는 .ava[data-code]는 그대로 둔다.
      const face = Avatars.face(c, 'ava');
      face.dataset.code = profileDraft.avatar;
      clear(avaBtn).append(face);
      field.style.setProperty('--field', Avatars.bg(profileDraft.avatar));
      f.sync();
      if (pop) {
        avaBtn.classList.remove('pop');
        void avaBtn.offsetWidth;
        avaBtn.classList.add('pop');
        paintChrome();
      }
    };
    const roll = () => reroll(paint);
    // 이름을 쓰던 중에 다시 뽑아도 키보드가 내려갔다 올라오지 않게 초점을 그대로 둔다.
    for (const b of [avaBtn, rollBtn]) b.addEventListener('mousedown', (e) => e.preventDefault());
    avaBtn.onclick = roll;
    rollBtn.onclick = roll;
    scene({ id: 'join', bg: Avatars.bg(profileDraft.avatar), h: 47, hero: 200, face: avaBtn, bubble: '반가워요!', plain: true, cls: 'join', extra: rollBtn });
    paint(false);
    const form = el('form', { class: 'join-form', onsubmit: f.submit, novalidate: '' });
    mount(copy(heading(state.names ? '이름을 알려 주세요' : '이 모습으로 들어갈까요?'), f.label, nameErr, joinNote()),
      el('footer', { class: 'pl-foot p-foot' }, el('button', { class: 'btn primary lg', type: 'submit', text: '입장하기' })), form);
    // 손가락으로 쓰는 기기에서는 키보드가 캐릭터를 가리지 않게 먼저 열지 않는다.
    if (!coarse) setTimeout(() => f.input.isConnected && f.input.select(), 60);
  }
  function openProfile() {
    if (!state || state.status !== 'live' || !state.me || profileSheet) return;
    profileDraft = freshProfile();
    const stageEl = el('div', { class: 'prof-stage' });
    const f = nameField(true);
    const paint = (pop) => {
      stageEl.style.setProperty('--field', Avatars.bg(profileDraft.avatar));
      const face = Avatars.face(Avatars.withMood(profileDraft.avatar, 1), pop ? 'pop' : '');
      put(clear(stageEl), face, el('button', { class: 'chip reroll', type: 'button', onclick: () => reroll(paint) }, icon('dice', 18), '다시 뽑기'));
      f.sync();
    };
    profileDraft.typed = true; // 이미 쓰던 이름은 다시 뽑아도 그대로 둔다
    paint(false);
    const form = el('form', { class: 'join-form', onsubmit: f.submit, novalidate: '' }, stageEl, f.label, nameErr,
      el('button', { class: 'btn primary lg', type: 'submit', text: '바꾸기' }));
    profileSheet = sheet('이름과 캐릭터 바꾸기', form, { parent: root, onClose: () => {
      profileSheet = null;
      profileDraft = null;
      nameErr = null;
    } });
  }

  // ----- 유형별 입력 -----
  function submit(value) {
    if (busy) return;
    busy = true;
    clearError(footErr);
    send({ t: 'answer', slideId: cur().id, value });
    refreshSubmit();
  }
  function trySubmit() {
    if (submitSpec && submitSpec.valid()) submit(submitSpec.value());
  }
  function refreshSubmit() {
    if (!submitBtn || !submitSpec) return;
    submitBtn.disabled = busy || !submitSpec.valid();
    submitBtn.textContent = queued ? '연결되면 보낼게요' : busy ? '보내는 중' : submitSpec.label || '보내기';
  }
  const setSubmit = (spec) => {
    submitSpec = spec;
  };
  // 값이 바뀔 때마다: 기기에 남기고 버튼을 고친다.
  const touch = () => {
    dirty = true;
    saveDraft();
    clearError(footErr);
    refreshSubmit();
  };
  const range = (min, max, step, value, oninput, label) => {
    const r = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value), 'aria-label': label || null });
    const paint = () => r.style.setProperty('--fill', ((Number(r.value) - min) / (max - min || 1)) * 100 + '%');
    r.addEventListener('input', () => {
      oninput(Number(r.value), r);
      paint();
    });
    r._paint = paint;
    paint();
    return r;
  };
  // − + 버튼: 한 번 누르면 한 칸, 누르고 있으면 계속 가고 점점 성큼성큼 간다. fn(몇 칸)
  function stepBtn(text, label, fn, big) {
    let timer = 0;
    let held = 0;
    const stop = () => clearTimeout(timer);
    const again = () => {
      held++;
      fn(held > 30 && big ? Math.max(1, Math.round(big / 50)) : held > 12 && big ? Math.max(1, Math.round(big / 200)) : 1);
      if (b.isConnected) timer = setTimeout(again, 90);
    };
    const b = el('button', { class: 'btn step', type: 'button', 'aria-label': label, text, onclick: () => {
      if (!held) fn(1);
      held = 0;
    }, onpointerdown: (e) => {
      if (e.button) return;
      stop();
      held = 0;
      timer = setTimeout(again, 420);
    }, onpointerup: stop, onpointerleave: stop, onpointercancel: () => {
      stop();
      held = 0;
    }, oncontextmenu: (e) => e.preventDefault() });
    return b;
  }
  // 글 입력 칸 하나와 글자 수. 한 줄 칸은 오른쪽 끝에, 여러 줄 칸은 글 아래 따로 떨어진 줄에 보인다.
  function inwrap(input, max) {
    const cnt = el('span', { class: 'cnt', 'aria-hidden': 'true' });
    const paint = () => {
      cnt.textContent = `${input.value.length} / ${max}자`;
      cnt.classList.toggle('near', input.value.length >= max * .8);
    };
    input.addEventListener('input', () => {
      paint();
      if (input.tagName === 'TEXTAREA') grow(input);
    });
    paint();
    // 상자 어디를 눌러도 글을 쓸 수 있다(여백과 글자 수 줄까지 누르는 자리다)
    return el('div', { class: 'inwrap', onclick: (e) => e.target !== input && input.focus() }, input, cnt);
  }
  // 이미 보낸 것들(여러 번 보낼 수 있는 질문에서)
  function sentChips(list, cap) {
    if (!list || !list.length) return null;
    return el('div', { class: 'sent' }, el('p', { class: 'cap', text: cap }), list.map((t) => el('span', { class: 'chip' }, el('span', { class: 't', text: t }), icon('check', 18))));
  }

  const FORMS = {
    choice(sl) {
      const c = sl.config;
      if (!Array.isArray(draft)) draft = editing && Array.isArray(sl.mine) ? [...sl.mine] : [];
      draft = draft.filter((i) => Number.isInteger(i) && i >= 0 && i < c.options.length);
      const btns = c.options.map((o, i) => el('button', { class: 'opt' + (c.multi ? ' multi' : '') + (draft.includes(i) ? ' on' : ''), type: 'button', role: c.multi ? 'checkbox' : 'radio', 'aria-checked': draft.includes(i) ? 'true' : 'false', style: { '--c': col(i) }, onclick: () => {
        if (c.multi) draft = draft.includes(i) ? draft.filter((x) => x !== i) : [...draft, i];
        else draft = [i];
        btns.forEach((b, k) => {
          b.classList.toggle('on', draft.includes(k));
          b.setAttribute('aria-checked', draft.includes(k) ? 'true' : 'false');
        });
        touch();
      } }, el('span', { class: 'n', text: String(i + 1) }), el('span', { class: 't', text: o }), el('span', { class: 'chk' }, icon('check', 15))));
      setSubmit({ valid: () => draft.length > 0, value: () => draft });
      return { body: bodyOf('', el('div', { class: 'opts' + (btns.length > 5 ? ' many' : ''), style: { '--n': String(btns.length) }, role: c.multi ? 'group' : 'radiogroup', 'aria-label': '보기' }, btns),
        el('p', { class: 'p-hint', text: c.multi ? '여러 개 고를 수 있어요' : '하나만 고를 수 있어요' })), pick: btns };
    },
    quiz(sl) {
      const c = sl.config;
      if (c.mode === 'type') {
        if (typeof draft !== 'string') draft = '';
        const input = el('input', { type: 'text', class: 'word-in', maxlength: '40', placeholder: '답을 적어 주세요', value: draft, enterkeyhint: 'send', autocomplete: 'off', autocapitalize: 'off', 'aria-label': '답', oninput: (e) => {
          draft = e.target.value;
          touch();
        }, onkeydown: (e) => {
          if (e.key !== 'Enter' || e.isComposing) return;
          e.preventDefault();
          trySubmit();
        } });
        setSubmit({ valid: () => !!draft.trim(), value: () => draft });
        const w = inwrap(input, 40);
        w.classList.add('cur');
        if (!coarse) setTimeout(() => input.isConnected && input.focus(), 50);
        return { body: bodyOf('slim'), foot: footEntry(el('div', { class: 'fields' }, w), el('p', { class: 'p-hint', text: '한 번만 보낼 수 있어요. 띄어쓰기와 대소문자는 달라도 괜찮아요.' })) };
      }
      setSubmit(null);
      const enter = !opened.has(sl.id);
      opened.add(sl.id);
      const btns = c.options.map((o, i) => el('button', { class: 'ptile opt', type: 'button', style: { '--c': col(i) }, disabled: busy, onclick: (e) => {
        btns.forEach((b) => (b.disabled = true));
        e.currentTarget.classList.add('picked');
        submit(i);
      } }, el('span', { class: 'n', text: String(i + 1) }), el('span', { class: 't', text: o })));
      footErr = el('p', { class: 'error-text p-tip hidden', role: 'alert' });
      return { body: bodyOf('tiles', el('div', { class: 'ptiles' + (enter ? ' in' : '') }, btns), footErr,
        el('p', { class: 'p-tip', text: c.scoring === 'flat' ? '누르면 바로 보내요. 한 번만 고를 수 있어요.' : '누르면 바로 보내요. 빠를수록 점수가 커요.' })), foot: null, pick: btns };
    },
    wordcloud(sl) {
      const n = sl.config.maxWords;
      const more = sl.config.multi && Array.isArray(sl.mine) && sl.mine.length;
      if (!Array.isArray(draft)) draft = editing && Array.isArray(sl.mine) && !sl.config.multi ? [...sl.mine] : [];
      let curI = 0;
      const chips = el('div', { class: 'sent typed' });
      const inputs = Array.from({ length: n }, (_, i) => el('input', { type: 'text', class: 'word-in', maxlength: '20', value: typeof draft[i] === 'string' ? draft[i] : '', placeholder: n > 1 ? `단어 ${i + 1}` : '단어', enterkeyhint: i === n - 1 ? 'send' : 'next', autocomplete: 'off', autocapitalize: 'off', 'aria-label': n > 1 ? `단어 ${i + 1}` : '단어' }));
      const wraps = inputs.map((x) => inwrap(x, 20));
      const values = () => inputs.map((x) => x.value.trim()).filter(Boolean);
      // 키보드가 올라오면 지금 쓰는 칸만 남고, 나머지는 위에 작은 표로 보인다(누르면 그 칸으로 간다).
      const keep = (e) => e.preventDefault(); // 눌러도 키보드가 내려가지 않게
      const more1 = el('button', { class: 'chip add hidden', type: 'button', onpointerdown: keep, onmousedown: keep, onclick: () => go(inputs.findIndex((x, i) => i !== curI && !x.value.trim())) }, icon('plus', 18), '단어 더 적기');
      const paintMore = () => more1.classList.toggle('hidden', !inputs[curI].value.trim() || !inputs.some((x, i) => i !== curI && !x.value.trim()));
      const paint = () => {
        wraps.forEach((w, i) => w.classList.toggle('cur', i === curI));
        clear(chips);
        const others = inputs.map((x, i) => [x.value.trim(), i]).filter(([t, i]) => t && i !== curI);
        if (n > 1) put(chips, el('p', { class: 'cap', text: `단어 ${curI + 1} / ${n} · 모두 ${n}개까지 함께 보낼 수 있어요` }));
        put(chips, el('div', { class: 'chips' }, others.map(([t, i]) => el('button', { class: 'chip', type: 'button', 'aria-label': `${t} 고치기`, onpointerdown: keep, onmousedown: keep, onclick: () => go(i) }, el('span', { class: 't', text: t }), icon('edit', 18))), n > 1 ? more1 : null));
        paintMore();
      };
      // 가려진 칸에는 커서가 들어가지 않으므로, 먼저 그 칸을 드러낸 뒤 커서를 옮긴다.
      const go = (i) => {
        curI = i;
        paint();
        inputs[i].focus();
      };
      inputs.forEach((x, i) => {
        x.addEventListener('focus', () => {
          if (curI === i) return;
          curI = i;
          paint();
        });
        x.addEventListener('input', () => {
          draft[i] = x.value;
          for (let k = 0; k < n; k++) if (typeof draft[k] !== 'string') draft[k] = '';
          paintMore();
          touch();
        });
        x.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' || e.isComposing) return;
          e.preventDefault();
          if (i < n - 1 && x.value.trim()) go(i + 1);
          else trySubmit();
        });
      });
      paint();
      setSubmit({ valid: () => values().length > 0, value: values });
      return { body: bodyOf('slim', more ? sentChips(sl.mine, `보낸 단어 ${sl.mine.length}개 · 더 보낼 수 있어요`) : null, chips),
        foot: footEntry(el('div', { class: 'fields' }, wraps), el('p', { class: 'p-hint', text: `짧은 단어로 ${n > 1 ? n + '개까지 ' : ''}적어 주세요` })) };
    },
    open(sl) {
      const max = sl.config.maxLen;
      const more = sl.config.multi && Array.isArray(sl.mine) && sl.mine.length;
      if (typeof draft !== 'string') draft = editing && !sl.config.multi && Array.isArray(sl.mine) ? sl.mine[sl.mine.length - 1] || '' : '';
      const ta = el('textarea', { maxlength: String(max), placeholder: '자유롭게 적어 주세요', enterkeyhint: 'enter', 'aria-label': '의견', oninput: (e) => {
        draft = e.target.value;
        touch();
      }, onkeydown: (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) trySubmit();
      } });
      ta.value = draft;
      const w = inwrap(ta, max);
      w.classList.add('cur', 'area');
      setSubmit({ valid: () => !!draft.trim(), value: () => draft });
      return { body: bodyOf('slim', more ? sentChips(sl.mine.map((t) => (t.length > 18 ? t.slice(0, 18) + '…' : t)), `보낸 의견 ${sl.mine.length}개 · 더 보낼 수 있어요`) : null),
        foot: footEntry(el('div', { class: 'fields' }, w), el('p', { class: 'p-hint', text: state.names ? '이름과 함께 기록돼요' : '의견에는 이름이 붙지 않아요' })) };
    },
    scale(sl) {
      const c = sl.config;
      if (!Array.isArray(draft) || draft.length !== c.items.length) draft = editing && Array.isArray(sl.mine) ? [...sl.mine] : c.items.map(() => 0);
      const cols = c.max <= 6 ? c.max : Math.ceil(c.max / 2);
      setSubmit({ valid: () => draft.every((v) => v > 0), value: () => draft });
      const hint = el('p', { class: 'p-hint' });
      const paintHint = () => {
        const left = draft.filter((v) => !(v > 0)).length;
        hint.textContent = left ? (c.items.length > 1 ? `항목 ${left}개가 남았어요` : '점수를 골라 주세요') : '다 골랐어요. 다시 눌러 바꿀 수 있어요';
      };
      const rows = c.items.map((it, i) => {
        const btns = Array.from({ length: c.max }, (_, k) => el('button', { class: draft[i] === k + 1 ? 'on' : '', type: 'button', text: String(k + 1), 'aria-label': `${it} ${k + 1}점`, 'aria-pressed': draft[i] === k + 1 ? 'true' : 'false', onclick: () => {
          draft[i] = k + 1;
          btns.forEach((b, j) => {
            b.classList.toggle('on', j === k);
            b.setAttribute('aria-pressed', j === k ? 'true' : 'false');
          });
          paintHint();
          touch();
        } }));
        return el('div', { class: 'rate', style: { '--c': col(i) } }, el('div', { class: 'rate-head', text: it }),
          el('div', { class: 'rate-btns' + (c.max === 6 ? ' n6' : ''), style: { '--cols': String(cols) } }, btns),
          c.minLabel || c.maxLabel ? el('div', { class: 'rate-ends' }, el('span', { text: c.minLabel ? `1 · ${c.minLabel}` : '' }), el('span', { text: c.maxLabel ? `${c.maxLabel} · ${c.max}` : '' })) : null);
      });
      paintHint();
      return { body: bodyOf(c.items.length === 1 ? 'mid' : '', rows, hint) };
    },
    // 누른 순서대로 위에서부터 쌓이고, 쌓인 줄은 화살표나 손잡이로 자리를 바꾼다. 줄의 DOM 순서는 보기 순서 그대로다.
    ranking(sl) {
      const c = sl.config;
      const n = c.options.length;
      if (!Array.isArray(draft)) draft = editing && Array.isArray(sl.mine) ? [...sl.mine] : [];
      draft = draft.filter((v, k) => Number.isInteger(v) && v >= 0 && v < n && draft.indexOf(v) === k);
      const hint = el('p', { class: 'p-hint' });
      const reset = el('button', { class: 'link-btn', type: 'button', text: '처음부터 다시 고르기', onclick: () => {
        draft = [];
        paint(true);
        touch();
      } });
      const list = el('div', { class: 'rank-list' + (c.options.some((o) => o.length > 14) ? ' long' : ''), style: { '--n': String(n) }, role: 'list' });
      const rows = c.options.map((o, i) => {
        const num = el('span', { class: 'n' });
        const pick = el('button', { class: 'rank-pick', type: 'button', onclick: () => add(i) }, num, el('span', { class: 't', text: o }));
        const up = el('button', { class: 'icon-btn rank-up', type: 'button', 'aria-label': `${o} 위로`, onclick: () => shift(i, -1) }, icon('up', 22));
        const down = el('button', { class: 'icon-btn rank-down', type: 'button', 'aria-label': `${o} 아래로`, onclick: () => shift(i, 1) }, icon('down', 22));
        const grip = el('span', { class: 'icon-btn grip', 'aria-hidden': 'true' }, icon('grip', 22));
        const row = el('div', { class: 'rank-opt', role: 'listitem', data: { i: String(i) } }, pick, el('span', { class: 'mv' }, up, down, grip));
        Object.assign(row, { _num: num, _pick: pick, _up: up, _down: down });
        grip.addEventListener('pointerdown', (e) => startDrag(e, i, row, grip));
        return row;
      });
      const tops = () => rows.map((r) => r.getBoundingClientRect().top);
      const flip = (before, skip) => {
        if (reducedMotion()) return;
        rows.forEach((r, i) => {
          if (r === skip) return;
          const d = before[i] - r.getBoundingClientRect().top;
          if (d) r.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
        });
      };
      const order = () => rows.forEach((r, i) => {
        const pos = draft.indexOf(i);
        r.style.order = String(pos >= 0 ? pos : n + i);
        r.classList.toggle('on', pos >= 0);
        r._num.textContent = pos >= 0 ? String(pos + 1) : '';
        r._pick.setAttribute('aria-label', pos >= 0 ? `${pos + 1}위 ${c.options[i]}` : `${c.options[i]}, ${draft.length + 1}위로 고르기`);
        r._up.disabled = pos <= 0;
        r._down.disabled = pos < 0 || pos >= draft.length - 1;
      });
      function paint(animate, skip) {
        const before = animate ? tops() : null;
        order();
        if (before) flip(before, skip);
        const left = n - draft.length;
        hint.textContent = left ? (draft.length ? `${draft.length + 1}번째로 중요한 것을 눌러 주세요` : '중요한 순서대로 눌러 주세요') : rows[0].querySelector('.grip').offsetParent ? '끌거나 화살표를 눌러 순서를 바꿔 주세요' : '화살표를 눌러 순서를 바꿔 주세요';
        reset.classList.toggle('hidden', !draft.length);
        refreshSubmit();
      }
      function add(i) {
        if (draft.includes(i)) return;
        draft.push(i);
        // 하나만 남으면 마지막 자리는 저절로 정해진다.
        if (draft.length === n - 1) draft.push(c.options.findIndex((_, k) => !draft.includes(k)));
        paint(true);
        touch();
      }
      function shift(i, d) {
        const pos = draft.indexOf(i);
        const to = pos + d;
        if (pos < 0 || to < 0 || to >= draft.length) return;
        [draft[pos], draft[to]] = [draft[to], draft[pos]];
        paint(true);
        touch();
      }
      function startDrag(e, i, row, grip) {
        if (draft.indexOf(i) < 0) return;
        e.preventDefault();
        try {
          grip.setPointerCapture(e.pointerId);
        } catch (err) { /* 무시 */ }
        let y0 = e.clientY;
        row.classList.add('drag');
        const gap = parseFloat(getComputedStyle(list).rowGap) || 10;
        const onMove = (ev) => {
          let dy = ev.clientY - y0;
          for (let guard = 0; guard < n; guard++) {
            const pos = draft.indexOf(i);
            const nb = dy > 0 ? draft[pos + 1] : draft[pos - 1];
            if (nb === undefined) break;
            const stepY = rows[nb].offsetHeight + gap;
            if (Math.abs(dy) < stepY / 2) break;
            const before = tops();
            const to = pos + (dy > 0 ? 1 : -1);
            [draft[pos], draft[to]] = [draft[to], draft[pos]];
            order();
            flip(before, row);
            y0 += dy > 0 ? stepY : -stepY;
            dy = ev.clientY - y0;
          }
          row.style.transform = `translateY(${dy}px) rotate(-1.2deg) scale(1.02)`;
        };
        const onEnd = () => {
          grip.removeEventListener('pointermove', onMove);
          grip.removeEventListener('pointerup', onEnd);
          grip.removeEventListener('pointercancel', onEnd);
          row.classList.remove('drag');
          row.style.transform = '';
          paint(false);
          touch();
        };
        grip.addEventListener('pointermove', onMove);
        grip.addEventListener('pointerup', onEnd);
        grip.addEventListener('pointercancel', onEnd);
      }
      put(list, rows);
      setSubmit({ valid: () => draft.length === n, value: () => draft, label: '이 순서로 보내기' });
      setTimeout(() => paint(false), 0);
      order();
      return { body: bodyOf('', list, hint, reset) };
    },
    points(sl) {
      const c = sl.config;
      if (!Array.isArray(draft) || draft.length !== c.options.length) draft = editing && Array.isArray(sl.mine) ? [...sl.mine] : c.options.map(() => 0);
      const left = el('b');
      const msg = el('span', { class: 'msg', text: '100점을 중요한 만큼 나눠 주세요' });
      const bar = el('i');
      const budget = el('div', { class: 'budget', role: 'status' }, el('div', { class: 'row' }, el('span', { text: '남은 점수' }), left), el('span', { class: 'tr' }, bar), msg);
      const paintLeft = () => {
        const rest = 100 - draft.reduce((a, b) => a + b, 0);
        left.textContent = rest + '점';
        bar.style.width = rest + '%';
        budget.classList.toggle('zero', rest === 0);
        if (rest > 0) msg.textContent = rest === 100 ? '100점을 중요한 만큼 나눠 주세요' : `${rest}점을 더 나눌 수 있어요`;
        else msg.textContent = '100점을 모두 나눴어요';
      };
      const rows = c.options.map((o, i) => {
        const val = el('b', { text: draft[i] + '점' });
        const set = (v) => {
          const others = draft.reduce((a, b, k) => a + (k === i ? 0 : b), 0);
          const ok = Math.max(0, Math.min(Math.round(v), 100 - others)); // 합계가 100을 넘지 않게
          draft[i] = ok;
          val.textContent = ok + '점';
          if (Number(r.value) !== ok) r.value = String(ok);
          r._paint();
          paintLeft();
          budget.classList.toggle('over', ok < v);
          if (ok < v) {
            // 남은 점수가 없으면 조용히 되돌리지 않고 알려 준다.
            msg.textContent = '남은 점수가 없어요. 다른 보기를 줄여 주세요';
            budget.classList.remove('shake');
            void budget.offsetWidth;
            budget.classList.add('shake');
          }
          touch();
        };
        const r = range(0, 100, 5, draft[i], (v) => set(v), `${o} 점수`);
        return el('div', { class: 'pt-row', style: { '--c': col(i) } }, el('div', { class: 'pt-head' }, el('span', { class: 'n', text: String(i + 1) }), el('span', { class: 't', text: o }), val),
          el('div', { class: 'stepper' }, stepBtn('−', `${o} 5점 줄이기`, () => draft[i] > 0 && set(draft[i] - 5)), r, stepBtn('+', `${o} 5점 늘리기`, () => set(draft[i] + 5))));
      });
      setSubmit({ valid: () => draft.reduce((a, b) => a + b, 0) > 0, value: () => draft });
      paintLeft();
      return { body: bodyOf('', budget, rows) };
    },
    // 2x2: 네모 판 하나에 항목마다 점 하나. 판을 누르거나 끌면 지금 고른 항목의 점이 그 자리로 간다.
    grid(sl) {
      const c = sl.config;
      const n = c.items.length;
      const okPoint = (p) => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v) && v >= 1 && v <= 10);
      if (!Array.isArray(draft) || draft.length !== n) draft = editing && Array.isArray(sl.mine) ? sl.mine.map((p) => [...p]) : c.items.map(() => null);
      draft = draft.map((p) => (okPoint(p) ? p : null));
      let active = Math.max(0, draft.findIndex((p) => !p));
      const plot = el('div', { class: 'xy-plot' });
      const pad = el('div', { class: 'xy-pad', 'aria-hidden': 'true' }, el('i', { class: 'mid x' }), el('i', { class: 'mid y' }),
        el('span', { class: 'lab t', text: c.yHigh || '높음' }), el('span', { class: 'lab b', text: c.yLow || '낮음' }), el('span', { class: 'lab l', text: c.xLow || '낮음' }), el('span', { class: 'lab r', text: c.xHigh || '높음' }), plot);
      const dots = c.items.map((it, i) => plot.appendChild(el('span', { class: 'xy-dot hidden', style: { '--c': col(i) }, text: String(i + 1) })));
      // 지금 놓을 항목은 판 바로 위에 늘 보인다: 작은 화면에서는 아래 목록이 접힌 곳에 있다.
      const now = el('div', { class: 'xy-now', role: 'status' }, el('span', { class: 'n' }), el('span', { class: 't' }, el('small'), el('b')));
      const ranges = [];
      const items = c.items.map((it, i) => {
        const pos = el('small');
        const b = el('button', { class: 'xy-item', type: 'button', style: { '--c': col(i) }, onclick: () => {
          active = i;
          place();
        } }, el('span', { class: 'n', text: String(i + 1) }), el('span', { class: 't' }, it, pos));
        b._pos = pos;
        return b;
      });
      const place = () => {
        dots.forEach((d, i) => {
          const p = draft[i];
          d.classList.toggle('hidden', !p);
          d.classList.toggle('cur', i === active);
          if (p) {
            d.style.left = ((p[0] - 1) / 9) * 100 + '%';
            d.style.top = (1 - (p[1] - 1) / 9) * 100 + '%';
          }
          items[i].classList.toggle('on', i === active);
          items[i].classList.toggle('set', !!p);
          items[i].setAttribute('aria-pressed', i === active ? 'true' : 'false');
          items[i]._pos.textContent = p ? `${c.xLabel || '가로'} ${p[0]} · ${c.yLabel || '세로'} ${p[1]}` : '아직 놓지 않았어요';
          if (ranges[i]) {
            ranges[i][0].value = String(p ? p[0] : 5);
            ranges[i][1].value = String(p ? p[1] : 5);
          }
        });
        const left = draft.filter((p) => !p).length;
        now.style.setProperty('--c', col(active));
        now.firstChild.textContent = String(active + 1);
        now.lastChild.lastChild.textContent = c.items[active];
        now.lastChild.firstChild.textContent = !left ? '모두 놓았어요 · 끌어서 고칠 수 있어요' : draft[active] ? '끌어서 자리를 고쳐 주세요' : `판을 눌러 놓아 주세요 · ${n - left + 1} / ${n}`;
        refreshSubmit();
      };
      const fromEvent = (e) => {
        const r = plot.getBoundingClientRect();
        const fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        const fy = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
        return [1 + Math.round(fx * 9), 1 + Math.round((1 - fy) * 9)];
      };
      pad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try {
          pad.setPointerCapture(e.pointerId);
        } catch (err) { /* 무시 */ }
        // 이미 놓인 점 가까이를 잡으면 그 점을 옮긴다.
        const r = plot.getBoundingClientRect();
        let best = -1;
        let bestD = 30;
        draft.forEach((p, i) => {
          if (!p) return;
          const d = Math.hypot(r.left + ((p[0] - 1) / 9) * r.width - e.clientX, r.top + (1 - (p[1] - 1) / 9) * r.height - e.clientY);
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        });
        if (best >= 0) active = best;
        draft[active] = fromEvent(e);
        place();
        touch();
      });
      pad.addEventListener('pointermove', (e) => {
        if (!e.buttons && e.pointerType === 'mouse') return;
        if (!pad.hasPointerCapture || !pad.hasPointerCapture(e.pointerId)) return;
        draft[active] = fromEvent(e);
        place();
        touch();
      });
      pad.addEventListener('pointerup', () => {
        const next = draft.findIndex((p) => !p);
        if (next >= 0) active = next;
        place();
      });
      // 화면을 읽어 주는 도구와 키보드용: 항목마다 가로·세로 조절 막대(보이지 않는다).
      const a11y = el('div', { class: 'sr-only' }, c.items.map((it, i) => {
        const mk = (k, label) => range(1, 10, 1, draft[i] ? draft[i][k] : 5, (v) => {
          if (!draft[i]) draft[i] = [5, 5];
          draft[i][k] = v;
          active = i;
          place();
          touch();
        }, `${it} ${label}`);
        ranges[i] = [mk(0, c.xLabel || '가로축'), mk(1, c.yLabel || '세로축')];
        return ranges[i];
      }));
      setSubmit({ valid: () => draft.every((p) => !!p), value: () => draft });
      place();
      return { body: bodyOf('grid', now,
        el('div', { class: 'xy' }, el('div', { class: 'xy-axis y' }, icon('arrowUp', 16), el('b', { text: c.yLabel || '세로축' })), pad,
          el('div', { class: 'xy-axis x' }, el('b', { text: c.xLabel || '가로축' }), icon('arrowRight', 16))),
        el('div', { class: 'xy-items' }, items), a11y) };
    },
    pin(sl) {
      if (!draft || typeof draft.x !== 'number') draft = editing && sl.mine ? { x: sl.mine.x, y: sl.mine.y } : null;
      const pinEl = el('span', { class: 'pin-me hidden' });
      const box = el('div', { class: 'pin-box' }, el('img', { src: '/img/' + sl.config.imageId, alt: '핀을 꽂을 이미지', draggable: 'false' }), pinEl);
      const hint = el('p', { class: 'p-hint' });
      const place = () => {
        pinEl.classList.toggle('hidden', !draft);
        if (draft) {
          pinEl.style.left = draft.x * 100 + '%';
          pinEl.style.top = draft.y * 100 + '%';
        }
        hint.textContent = draft ? '다시 누르거나 끌어서 옮길 수 있어요' : '이미지에서 원하는 곳을 눌러 주세요';
      };
      const setAt = (e) => {
        const r = box.getBoundingClientRect();
        draft = { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
        place();
        touch();
      };
      box.addEventListener('pointerdown', (e) => {
        try {
          box.setPointerCapture(e.pointerId);
        } catch (err) { /* 무시 */ }
        setAt(e);
      });
      box.addEventListener('pointermove', (e) => e.buttons && setAt(e));
      place();
      setSubmit({ valid: () => !!draft, value: () => draft });
      return { body: bodyOf('mid pin', box, hint) };
    },
    number(sl) {
      const c = sl.config;
      const fix = (v) => Math.round(v * 1e6) / 1e6;
      if (typeof draft !== 'number') draft = editing && typeof sl.mine === 'number' ? sl.mine : fix(c.min + Math.round((c.max - c.min) / c.step / 2) * c.step);
      const count = Math.round((c.max - c.min) / c.step); // 몇 칸짜리 막대인지
      const inRange = `${fmtNum(c.min)}부터 ${fmtNum(c.max)}까지`;
      const say = el('p', { class: 'p-hint', role: 'status' });
      const rest = '숫자를 눌러 적거나, 막대와 − +로 맞춰 주세요';
      say.textContent = rest;
      // 큰 숫자가 곧 입력 칸이다: 범위가 넓으면 막대로는 정확히 맞출 수 없다.
      const input = el('input', { type: 'text', class: 'num-in', inputmode: c.min < 0 ? 'text' : Number.isInteger(c.step) && Number.isInteger(c.min) ? 'numeric' : 'decimal', enterkeyhint: 'done', autocomplete: 'off', maxlength: '14', 'aria-label': `숫자 적기, ${inRange}`, value: fmtNum(draft) });
      const size = () => {
        big.classList.toggle('long', input.value.length > 7);
        ruler.font = `700 100px ${getComputedStyle(root).fontFamily}`;
        input.style.width = Math.max(ruler.measureText(input.value).width, 60) / 100 + .12 + 'em';
      };
      const big = el('label', { class: 'bignum' }, input, c.unit ? el('span', { text: c.unit }) : null);
      const paint = () => {
        if (document.activeElement !== input) input.value = fmtNum(draft);
        size();
        r.value = String(draft);
        r._paint();
      };
      const set = (v) => {
        draft = fix(Math.min(c.max, Math.max(c.min, c.min + Math.round((v - c.min) / c.step) * c.step)));
        say.textContent = rest;
        paint();
        touch();
      };
      const read = () => {
        const t = input.value.replace(/[^\d.\-]/g, '');
        return t && Number.isFinite(Number(t)) ? Number(t) : null;
      };
      input.addEventListener('focus', () => {
        input.value = String(draft);
        size();
        input.select();
        const was = input.value;
        setTimeout(() => document.activeElement === input && input.value === was && input.select(), 50); // 누른 손가락이 떨어지며 선택이 풀리는 브라우저가 있다
      });
      input.addEventListener('input', () => {
        const v = read();
        size();
        if (v !== null && v >= c.min && v <= c.max) {
          draft = fix(Math.min(c.max, c.min + Math.round((v - c.min) / c.step) * c.step));
          say.textContent = rest;
          r.value = String(draft);
          r._paint();
          touch();
        } else say.textContent = `${inRange} 적을 수 있어요`;
      });
      input.addEventListener('blur', () => {
        const v = read();
        if (v !== null) {
          set(v);
          if (draft !== v) say.textContent = v < c.min || v > c.max ? `${inRange}만 돼서 ${fmtNum(draft)}에 맞췄어요` : `${fmtNum(c.step)} 단위라서 ${fmtNum(draft)}에 맞췄어요`;
        } else paint();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation(); // 완료를 누른 것이 곧바로 보내기가 되지 않게
          input.blur();
        }
      });
      const r = range(c.min, c.max, c.step, draft, (v) => set(v), '숫자');
      size();
      setSubmit({ valid: () => true, value: () => draft });
      return { body: bodyOf('mid num', big,
        el('div', { class: 'stepper big' }, stepBtn('−', '줄이기', (k) => set(draft - c.step * k), count), r, stepBtn('+', '늘리기', (k) => set(draft + c.step * k), count)),
        el('div', { class: 'rate-ends wide' }, el('span', { text: fmtNum(c.min) + (c.unit || '') }), el('span', { text: fmtNum(c.max) + (c.unit || '') })), say) };
    },
  };

  // ----- 내가 보낸 답 돌아보기 -----
  function recapOf(sl, action) {
    const c = sl.config;
    const v = sl.mine;
    const link = action ? el('button', { class: 'recap-link', type: 'button', onclick: action.fn, text: action.label }) : null;
    const one = (marker, small, text, color) => el('div', { class: 'recap', style: color ? { '--c': color } : null }, marker, el('div', { class: 'tx' }, el('small', { text: small }), text), link);
    const many = (small, lines) => el('div', { class: 'recap col' }, el('small', { text: small }), el('div', { class: 'lines' }, lines), link);
    const nm = (i) => el('span', { class: 'n', style: { '--c': col(i) }, text: String(i + 1) });
    const line = (marker, text, val) => el('div', { class: 'ln' }, marker, el('span', { class: 't', text }), val ? el('b', { text: val }) : null);
    switch (sl.type) {
      case 'choice':
        if (v.length === 1) return one(nm(v[0]), '내가 고른 답', c.options[v[0]]);
        return many('내가 고른 답', v.map((i) => line(nm(i), c.options[i])));
      case 'quiz':
        if (c.mode === 'type') return one(el('span', { class: 'n plain' }, icon('edit', 18)), '내가 쓴 답', String(v));
        return one(nm(v), '내가 고른 답', c.options[v]);
      case 'wordcloud': return many('내가 보낸 단어', el('div', { class: 'chips' }, v.map((t) => el('span', { class: 'chip', text: t }))));
      case 'open': return many(v.length > 1 ? `내가 쓴 의견 ${v.length}개` : '내가 쓴 의견', v.map((t) => el('p', { class: 'quote', text: t })));
      case 'scale': return many('내가 준 점수', c.items.map((it, i) => line(nm(i), it, `${v[i]}점`)));
      case 'ranking': return many('내가 정한 순서', v.map((i, pos) => line(el('span', { class: 'n rank', text: String(pos + 1) }), c.options[i])));
      case 'points': return many('내가 나눈 점수', c.options.map((o, i) => (v[i] > 0 ? line(nm(i), o, `${v[i]}점`) : null)));
      case 'grid': return many('내가 놓은 자리', c.items.map((it, i) => line(nm(i), it, `${c.xLabel || '가로'} ${v[i][0]} · ${c.yLabel || '세로'} ${v[i][1]}`)));
      case 'pin': return one(el('span', { class: 'n', style: { '--c': 'var(--c3)' } }, icon('check', 18)), '내 응답', '핀을 꽂았어요');
      case 'number': return one(el('span', { class: 'n plain' }, icon('check', 18)), '내가 고른 숫자', fmtNum(v) + (c.unit || ''));
      default: return null;
    }
  }
  const secText = (ms) => (Math.round(ms / 100) / 10).toFixed(1); // 1234ms → '1.2'
  const statsRow = (list) => el('div', { class: 'p-stats' }, list.filter(Boolean).map(([big, small]) => el('div', {}, el('b', { text: big }), small)));
  function resultCard(sl) {
    if (!sl.tally) return null;
    // 차트는 viz.js가 무대와 같은 부품을 휴대폰 글자 크기로 그린다(.vz-solo.vz-compact).
    return el('div', { class: 'result-card' });
  }
  function drawResult(sl) {
    const rc = mainEl.querySelector('.result-card');
    if (!rc || !sl || !sl.tally || !window.Viz) return;
    try {
      Viz.draw(rc, sl, sl.tally, { compact: true });
    } catch (e) { /* 차트를 못 그려도 화면은 멈추지 않는다 */ }
  }

  // ----- 주관식 응답에 공감 투표 -----
  function fillVotes() {
    const sl = state && state.started && state.status === 'live' ? cur() : null;
    if (!voteListEl || !sl || !sl.entries) return;
    const voting = sl.voting === 1;
    const left = sl.votesLeft || 0;
    const head = voteListEl.previousElementSibling;
    if (head && head.classList.contains('vote-left')) {
      head.classList.toggle('hidden', !voting);
      head.lastChild.textContent = left > 0 ? `남은 공감 ${left}개` : '공감을 모두 썼어요';
      head.classList.toggle('done', left === 0);
    }
    clear(voteListEl);
    if (!sl.entries.length) voteListEl.append(el('p', { class: 'p-hint', text: '아직 응답이 없어요' }));
    const top = voting ? 0 : Math.max(0, ...sl.entries.map((e) => e.votes || 0));
    sl.entries.forEach((e) => {
      const canPick = voting && !e.own && (e.voted || left > 0); // 내 응답에는 공감할 수 없다
      const isTop = !voting && top > 0 && e.votes === top;
      voteListEl.append(el('button', { class: 'vote-item' + (e.voted ? ' on' : '') + (isTop ? ' top' : '') + (e.own ? ' own' : ''), type: 'button', disabled: !canPick, 'aria-pressed': e.voted ? 'true' : 'false',
        onclick: () => send({ t: 'vote', slideId: sl.id, id: e.id }) },
        el('span', { class: 'txt' }, isTop ? el('span', { class: 'badge ink', text: '1위' }) : null, e.own ? el('span', { class: 'badge', text: '내 응답' }) : null, el('span', { text: e.text })),
        e.own && voting ? null : el('span', { class: 'heart' }, icon('heart', 20), voting ? null : el('b', { text: String(e.votes || 0) }))));
    });
  }

  // ----- Q&A -----
  function fillQna() {
    if (!qnaListEl || !state || !state.qna) return;
    clear(qnaListEl);
    const open = state.qnaOpen;
    if (!state.qna.length) qnaListEl.append(el('p', { class: 'p-hint', text: open ? '아직 질문이 없어요. 첫 질문을 남겨 보세요' : '아직 질문이 없어요' }));
    for (const q of state.qna) {
      const waiting = q.status === 'pending' || q.status === 'hidden';
      qnaListEl.append(el('div', { class: 'q-item' + (q.status === 'answered' ? ' answered' : '') },
        el('div', { class: 'txt' }, el('span', { text: q.text }),
          q.mine ? el('span', { class: 'badge', text: '내 질문' }) : null,
          q.status === 'pending' ? el('span', { class: 'badge warn', text: '승인 대기' }) : null,
          q.status === 'hidden' ? el('span', { class: 'badge gray', text: '숨겨짐' }) : null,
          q.status === 'answered' ? el('span', { class: 'badge good', text: '답변 완료' }) : null),
        // 내 질문에는 공감할 수 없다: 버튼이 아니라 받은 공감 수로 보인다.
        q.mine ? el('span', { class: 'upv own', 'aria-label': `받은 공감 ${q.votes}개` }, icon('thumb', 18), String(q.votes)) : el('button', { class: 'upv' + (q.voted ? ' on' : ''), type: 'button', disabled: waiting, 'aria-label': `공감 ${q.votes}`, 'aria-pressed': q.voted ? 'true' : 'false', onclick: () => send({ t: 'qna', action: 'vote', id: q.id }) }, icon('thumb', 18), String(q.votes))));
    }
    const scope = qnaListEl.closest('.sheet') || mainEl;
    const formEl = scope.querySelector('.q-form');
    if (formEl) formEl.classList.toggle('hidden', !open);
    const closedEl = scope.querySelector('.q-closed');
    if (closedEl) closedEl.classList.toggle('hidden', !!open);
  }
  // 질문 쓰는 줄: 칸과 보내기 버튼이 한 줄에 있다(키보드 위에서도 그대로).
  function qnaForm() {
    const ta = el('textarea', { maxlength: '150', rows: '1', placeholder: window.innerWidth < 340 ? '질문 적기' : '궁금한 것을 적어 주세요', enterkeyhint: 'send', 'aria-label': '질문' });
    const w = inwrap(ta, 150);
    w.classList.add('cur', 'area');
    qnaErr = el('p', { class: 'error-text hidden', role: 'alert' });
    qnaErr._input = ta;
    const ask = () => {
      const text = ta.value.trim();
      if (!text) {
        qnaErr.textContent = '질문을 적어 주세요.';
        qnaErr.classList.remove('hidden');
        ta.setAttribute('aria-invalid', 'true');
        return ta.focus();
      }
      send({ t: 'qna', action: 'ask', text });
      ta.value = '';
      ta.dispatchEvent(new Event('input'));
    };
    ta.addEventListener('input', () => {
      clearError(qnaErr);
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      ask();
    });
    return el('div', { class: 'q-form' }, qnaErr, el('div', { class: 'rowx' }, w, el('button', { class: 'btn primary', type: 'button', onclick: ask, text: '보내기' })));
  }
  function openQna() {
    if (qnaSheet || !state || !state.qna) return;
    qnaListEl = el('div', { class: 'q-list' });
    qnaSheet = sheet('질문하기', [qnaListEl, el('p', { class: 'q-closed p-hint hidden', text: '지금은 새 질문을 받지 않아요' })], { parent: root, foot: qnaForm(), onClose: () => {
      qnaSheet = null;
      qnaListEl = null;
      qnaErr = null;
      // 질문 슬라이드가 떠 있으면 그 목록을 다시 잇는다.
      const inline = mainEl.querySelector('.q-list');
      if (inline) {
        qnaListEl = inline;
        fillQna();
      }
    } });
    qnaSeen = state.qna.filter((q) => q.mine && q.status === 'answered').length;
    store.set(`lp_q_${code}`, qnaSeen);
    paintQnaBtn();
    fillQna();
  }

  // ----- 청중 속도: 질문 목록 -----
  function openPace() {
    if (paceSheet || !state || !state.deck) return;
    const list = el('div', { class: 'pace-list' }, state.deck.map((x, i) => {
      const done = isDone(x);
      const ask = asksAnswer(x);
      return el('button', { class: 'pace-item' + (i === at ? ' on' : '') + (done ? ' done' : ''), type: 'button', onclick: () => {
        paceSheet.close();
        goTo(i);
      } }, el('span', { class: 'n' }, done ? icon('check', 18) : String(i + 1)), el('span', { class: 't' }, x.question || (TYPES[x.type] || {}).name || '', el('small', { text: !ask ? '읽을거리' : done ? '답했어요' : x.open ? '아직 답하지 않았어요' : '마감됐어요' })));
    }));
    paceSheet = sheet('질문 목록', list, { parent: root, onClose: () => {
      paceSheet = null;
    } });
  }

  // ----- 장면들 -----
  function viewLobby() {
    const s = state;
    root.dataset.room = 'lobby';
    scene({ id: 'lobby', h: 50, hero: 228, mood: 1, bubble: '들어왔어요!' });
    mount(copy(heading(`환영해요, ${s.me.name} 님`), para('곧 시작해요. 앞의 큰 화면에서 내 캐릭터를 찾아보세요.'),
      el('div', { class: 'crowd-s' }, el('span', { class: 'ava-stack lobby-faces' }), el('span', { class: 'lobby-count' })),
      s.names ? el('p', { class: 'join-note warn' }, icon('alert', 18), el('span', { text: '이 발표는 이름과 응답이 함께 기록돼요.' })) : null), footWait());
    paintLobby();
  }
  function paintLobby() {
    const lc = mainEl.querySelector('.lobby-count');
    if (!lc) return;
    const n = state.joined || 1;
    // 먼저 와 있는 사람들의 캐릭터(서버가 준 만큼, 없으면 내 캐릭터 하나)
    const faces = (state.faces && state.faces.length ? state.faces : [state.me.avatar]).slice(0, 5);
    const stack = mainEl.querySelector('.lobby-faces');
    if (stack && stack.dataset.sig !== faces.join()) {
      stack.dataset.sig = faces.join();
      put(clear(stack), faces.map((code) => Avatars.el(code)));
    }
    clear(lc);
    if (n > 1) put(lc, el('b', { text: `${fmtNum(n)}명` }), '이 함께하고 있어요');
    else lc.textContent = '곧 다른 분들도 들어올 거예요';
  }
  function viewEnded() {
    const s = state;
    root.dataset.room = 'end';
    if (!s.me) {
      scene({ id: 'ended', code: LP.HOST, bg: 'var(--scene-closed)', h: 40, hero: 170, mood: 2, bubble: '끝났어요!', plain: true });
      return mount(copy(heading('발표가 끝났어요'), para('함께해 주셔서 고마워요.')), el('footer', { class: 'pl-foot p-foot' }, el('a', { class: 'btn lg', href: '/', text: '다른 발표에 참여하기' })));
    }
    if (!starDraft) starDraft = s.rated || 0;
    scene({ id: 'ended', h: 36, hero: 164, mood: 1, bubble: '고마워요!' });
    const answered = Object.keys(journal.a).length;
    const quizzes = Object.keys(journal.q).length;
    const stars = el('div', { class: 'stars', role: 'radiogroup', 'aria-label': '별점' }, [1, 2, 3, 4, 5].map((n) => el('button', { class: n <= starDraft ? 'on' : '', type: 'button', role: 'radio', 'aria-checked': n === starDraft ? 'true' : 'false', 'aria-label': `별 ${n}개`, onclick: () => {
      starDraft = n;
      [...stars.children].forEach((b, k) => {
        b.classList.toggle('on', k < n);
        b.setAttribute('aria-checked', k + 1 === n ? 'true' : 'false');
      });
      paintSend();
    } }, icon('star', 42))));
    const sendBtn = el('button', { class: 'btn primary lg', type: 'button', onclick: async () => {
      if (!starDraft || rating) return;
      rating = true;
      paintSend();
      try {
        const r = await api('POST', `/api/play/${code}/rate`, { stars: starDraft }, tokenHeader);
        rating = false;
        onMsg(r);
      } catch (e) {
        rating = false;
        paintSend();
        footErr.textContent = e.status ? e.message : '연결이 끊겨서 보내지 못했어요. 다시 눌러 주세요.';
        footErr.classList.remove('hidden');
      }
    } });
    footErr = errLine();
    const away = el('a', { class: 'btn lg', href: '/', text: '다른 발표에 참여하기' });
    const paintSend = () => {
      // 보낸 뒤에는 나가는 길만 남고, 별을 다시 누르면 고쳐 보내기가 돌아온다.
      const same = !!s.rated && starDraft === s.rated;
      sendBtn.disabled = !starDraft || rating;
      sendBtn.textContent = rating ? '보내는 중' : s.rated ? '별점 고쳐 보내기' : '별점 보내기';
      sendBtn.classList.toggle('hidden', same);
      away.classList.toggle('hidden', !same);
      clearError(footErr);
    };
    paintSend();
    mount(copy(heading('발표가 끝났어요'),
      para(s.rated ? '소중한 의견 고마워요. 별점은 다시 눌러 바꿀 수 있어요.' : '오늘 발표는 어땠나요? 별점은 발표자에게만 보여요.'),
      stars,
      answered || quizzes || journal.rx ? statsRow([
        answered ? [`${answered}개`, '답한 질문'] : null,
        quizzes && journal.rank && journal.total ? [`${journal.rank}위`, '퀴즈 순위'] : null,
        quizzes ? [`${fmtNum(journal.total || 0)}점`, '퀴즈 점수'] : null,
        journal.rx ? [`${fmtNum(journal.rx)}번`, '보낸 반응'] : null,
      ].filter(Boolean).slice(0, 3)) : null),
    el('footer', { class: 'pl-foot p-foot' }, footErr, sendBtn, away));
  }
  function viewGone(msg) {
    sceneId = '';
    root.dataset.room = 'end';
    if (msg.ended) {
      // 코드는 맞았고 발표가 끝났을 뿐이다: 잘못 들어온 것처럼 말하지 않는다.
      scene({ id: 'gone', code: LP.HOST, bg: 'var(--scene-closed)', h: 40, hero: 170, mood: 1, bubble: '다음에 봐요!', plain: true });
      mount(copy(heading('이미 끝난 발표예요'), para('참여 코드는 맞지만 발표가 끝나서 더 들어갈 수 없어요.'),
        msg.title ? el('div', { class: 'recap' }, el('span', { class: 'n plain' }, icon('note', 18)), el('div', { class: 'tx' }, el('small', { text: '끝난 발표' }), msg.title)) : null),
      el('footer', { class: 'pl-foot p-foot' }, el('a', { class: 'btn primary lg', href: '/', text: '다른 발표에 참여하기' })));
    } else {
      scene({ id: 'gone', code: LP.HOST, bg: 'var(--scene-closed)', h: 40, hero: 170, mood: 5, bubble: '어라?', plain: true });
      mount(copy(heading('발표를 찾지 못했어요'), para(msg.message || '참여 코드를 다시 확인해 주세요.')),
        el('footer', { class: 'pl-foot p-foot' }, el('a', { class: 'btn primary lg', href: '/', text: '참여 코드 다시 넣기' })));
    }
    timerBar.classList.add('hidden');
    paintChrome();
    fit();
  }
  function viewFinish() {
    const s = state;
    const asks = s.deck.filter(asksAnswer);
    const done = asks.filter(isDone).length;
    const skipped = s.deck.map((x, i) => [x, i]).filter(([x]) => asksAnswer(x) && !isDone(x) && x.open);
    root.dataset.room = 'end';
    scene({ id: 'finish', h: 40, hero: 180, mood: skipped.length ? 1 : 6, bubble: skipped.length ? '거의 다 왔어요' : '다 했어요!', conf: skipped.length ? null : CF.sent, n: 14 });
    mount(copy(heading(skipped.length ? '끝까지 왔어요' : '모두 답했어요!', true),
      para(`질문 ${asks.length}개 중 ${done}개에 답했어요.${skipped.length ? ' 건너뛴 질문은 지금 답할 수 있어요.' : ' 함께해 주셔서 고마워요.'}`),
      skipped.length ? el('div', { class: 'pace-list' }, skipped.map(([x, i]) => el('button', { class: 'pace-item', type: 'button', onclick: () => goTo(i) }, el('span', { class: 'n', text: String(i + 1) }), el('span', { class: 't' }, x.question || '', el('small', { text: '아직 답하지 않았어요' }))))) : null),
    footWait());
  }

  // 퀴즈가 열리기 직전: 질문은 제자리에 먼저 나와 있고, 그 아래에서 큰 화면과 같은 박자로 3 → 2 → 1을 센다.
  let readyTimer = 0;
  function viewReady(sl, index) {
    questionField(sl, index, state.total, true);
    const disc = el('div', { class: 'cd', role: 'timer', 'aria-live': 'off' });
    mount(bodyOf('ready', el('div', { class: 'cd-mid' }, disc, el('p', { class: 'cd-t', text: sl.config.mode === 'type' ? '곧 답 칸이 나타나요' : '곧 보기가 나타나요', 'aria-live': 'polite' })),
      el('div', { class: 'cd-me', 'aria-hidden': 'true' }, Avatars.face(Avatars.withMood(state.me.avatar, 4)))), null);
    clearTimeout(readyTimer);
    const tick = () => {
      if (!disc.isConnected) return;
      const left = readyAt - Date.now();
      const sec = Math.max(1, Math.ceil(left / 1000));
      if (disc.dataset.n !== String(sec)) {
        disc.dataset.n = String(sec);
        put(clear(disc), el('b', { text: String(sec) }));
      }
      if (left > 0) readyTimer = setTimeout(tick, Math.max(16, left - (sec - 1) * 1000 + 8));
    };
    tick();
  }
  // '이에요/예요': 마지막 글자에 받침이 있는지로 고른다(숫자는 읽는 소리로).
  function isWord(text) {
    const ch = String(text).replace(/[\s)\]'"’”.!?]+$/, '').slice(-1);
    const k = ch.charCodeAt(0) - 0xac00;
    return text + ((k >= 0 && k < 11172 ? k % 28 > 0 : /[013678lmnr]/i.test(ch)) ? '이에요' : '예요');
  }
  // 정답이 있는 투표(객관식·핀·숫자)에서 발표자가 정답을 보여 준 뒤
  function viewAnswer(sl, where, card, lastHint) {
    const c = sl.config;
    const v = sl.mine;
    const did = isDone(sl);
    const id = (did ? (sl.right ? 'pright:' : 'pwrong:') : 'pnone:') + sl.id;
    const unit = (n) => fmtNum(n) + (c.unit || '');
    const pin = sl.type === 'pin';
    const list = sl.type === 'choice' ? (c.correct || []).map((i) => c.options[i]) : [];
    const answer = sl.type === 'number' ? unit(c.correct) : pin ? '표시한 곳' : list.join(', ');
    const near = sl.type === 'number' && c.margin ? `${unit(fix6(c.correct - c.margin))}부터 ${unit(fix6(c.correct + c.margin))}까지 정답이에요.` : '';
    const small = !!card || pin;
    const sceneOf = (o) => scene(Object.assign({ id, h: small ? 30 : 40, hero: small ? 128 : 180, cls: small ? 'small' : '' }, o));
    const chip = (cls, ic, text) => el('span', { class: 'chip ' + cls }, icon(ic, 18), el('span', { class: 't', text }));
    const answerRow = () => (list.length > 1
      ? el('div', { class: 'recap col', style: { '--c': 'var(--good-fill)' } }, el('small', { text: `정답 ${list.length}개` }), el('div', { class: 'lines' }, list.map((t) => el('div', { class: 'ln' }, el('span', { class: 'n' }, icon('check', 18)), el('span', { class: 't', text: t })))))
      : el('div', { class: 'recap', style: { '--c': 'var(--good-fill)' } }, el('span', { class: 'n' }, icon('check', 18)), el('div', { class: 'tx' }, el('small', { text: '정답' }), answer, near ? el('small', { text: near }) : null)));
    const map = pin ? el('div', { class: 'pin-box still' }, el('img', { src: '/img/' + c.imageId, alt: '정답 자리가 표시된 이미지', draggable: 'false' }),
      c.correct ? el('span', { class: 'pin-ok', style: { left: c.correct.x * 100 + '%', top: c.correct.y * 100 + '%', width: c.correct.w * 100 + '%', height: c.correct.h * 100 + '%' } }) : null,
      did ? el('span', { class: 'pin-me', style: { left: v.x * 100 + '%', top: v.y * 100 + '%' } }) : null) : null;
    const legend = pin ? el('p', { class: 'p-hint', text: did ? '초록 상자가 정답 자리, 빨간 점이 내가 고른 곳이에요' : '초록 상자가 정답 자리예요' }) : null;
    let kids;
    if (did && sl.right) {
      sceneOf({ bg: 'var(--scene-right)', mood: 6, bubble: '앗싸!', conf: CF.right, n: 16, act: 'jump' });
      kids = [pin ? null : chip('good', 'check', `정답 · ${answer}`), heading('맞혔어요!', true), pin ? null : para(near || '큰 화면에서 결과를 함께 봐요.'), map, legend, card, pin ? null : recapOf(sl)];
    } else if (did) {
      sceneOf({ bg: 'var(--scene-wrong)', mood: 5, bubble: '아깝다!', left: true, act: 'tilt' });
      const mineText = sl.type === 'number' ? unit(v) : sl.type === 'choice' ? v.map((i) => c.options[i]).join(', ') : '';
      kids = [pin ? null : chip('bad', 'x', `내 답 · ${mineText}`), heading('아쉬워요', true), pin ? null : para('큰 화면에서 결과를 함께 봐요.'), map, legend, pin ? null : answerRow(), card, sl.type === 'choice' && v.length > 1 ? recapOf(sl) : null];
    } else {
      sceneOf({ bg: 'var(--scene-closed)', mood: 0, bubble: '정답은요?' });
      const short = !pin && answer.length <= 14;
      kids = [heading(pin ? '정답은 여기예요' : short ? `정답은 ${isWord(answer)}` : '정답이 나왔어요', true), pin ? null : para(short && near ? near : '이번에는 답을 보내지 않았어요.'), map, legend, short || pin ? null : answerRow(), card];
    }
    mount(copy(where(), kids, lastHint), footWait());
    return drawResult(sl);
  }
  const fix6 = (v) => Math.round(v * 1e6) / 1e6;

  function viewSlide(sl) {
    const s = state;
    const index = s.deck ? at : s.index;
    const c = sl.config;
    const answered = isDone(sl);
    const pace = !!s.deck;
    const last = pace && at >= s.deck.length - 1;
    root.dataset.room = roomOf(sl.type);
    submitSpec = null;
    submitBtn = null;
    footErr = null;
    voteListEl = null;
    if (!qnaSheet) qnaListEl = null;
    const lastHint = last ? el('p', { class: 'p-hint', text: asksAnswer(sl) ? '마지막 질문이에요' : '마지막 슬라이드예요' }) : null;
    // 장면에서는 몇 번째 무슨 질문인지 보이지 않게 적어 둔다(화면 읽기와 시험용).
    const where = () => el('p', { class: 'pl-kicker sr-only', text: `${index + 1} / ${s.total} · ${(TYPES[sl.type] || {}).name || ''}` });
    const redo = (label) => ({ label, fn: () => {
      editing = true;
      draft = null;
      render(true);
    } });

    if (sl.type === 'content') {
      if (pace) {
        // 각자 넘겨 보는 설문에서는 내용을 휴대폰에서 읽는다.
        questionField(sl, index, s.total);
        return mount(bodyOf('read', c.big && c.layout === 'number' ? el('p', { class: 'read-big disp', text: c.big }) : null,
          c.body ? el('p', { class: 'read-body', text: c.body }) : null, c.author ? el('p', { class: 'p-hint', text: c.author }) : null, lastHint), footWait());
      }
      scene({ id: 'content:' + sl.id, h: 42, hero: 184, mood: 0, bubble: '저기 봐요!' });
      return mount(copy(where(), heading('큰 화면을 봐 주세요', true), para('다음 질문이 열리면 여기에 바로 나타나요.'),
        sl.question ? el('div', { class: 'recap' }, el('span', { class: 'n plain' }, icon('note', 18)), el('div', { class: 'tx' }, el('small', { text: `지금 화면 · ${index + 1} / ${s.total}` }), sl.question)) : null), footWait());
    }

    if (sl.type === 'qna') {
      questionField(sl, index, s.total);
      qnaListEl = el('div', { class: 'q-list' });
      const form = qnaForm();
      mount(bodyOf('', qnaListEl, el('p', { class: 'q-closed p-hint hidden', text: '지금은 새 질문을 받지 않아요' }), lastHint),
        el('footer', { class: 'pl-foot p-foot ask' + (pace ? ' pace' : '') }, form, pace ? paceRow() : null));
      return fillQna();
    }

    if (sl.type === 'quiz' && sl.phase === 'wait') {
      scene({ id: 'qwait:' + sl.id, h: 42, hero: 184, mood: 4, bubble: '두근두근!' });
      return mount(copy(el('p', { class: 'pl-kicker p-eyebrow', text: `${index + 1} / ${s.total} · ${TYPES.quiz.name}` }), heading('곧 문제가 시작돼요', true),
        para(c.scoring === 'flat' ? '맞히면 1,000점이에요. 문제가 열리면 보기가 여기에 나타나요.' : '빨리 맞힐수록 점수가 커요. 문제가 열리면 보기가 여기에 나타나요.')), footWait());
    }

    if (sl.type === 'quiz' && sl.phase === 'ready') return viewReady(sl, index);
    if (sl.shown) return viewAnswer(sl, where, resultCard(sl), lastHint);

    if (sl.type === 'quiz' && (sl.phase === 'result' || sl.phase === 'board') && s.quiz && sl === s.slide) {
      const z = s.quiz;
      const correctText = c.mode === 'type' ? (c.answers || []).join(', ') : (c.correct || []).map((i) => c.options[i]).join(', ');
      const mineText = answered ? (c.mode === 'type' ? String(sl.mine) : c.options[sl.mine]) : '';
      // 점수가 하나도 없으면 순위를 매기지 않는다(0점 1위는 뜻이 없다).
      const rank = z.rank && z.total > 0 ? z.rank : 0;
      const rankStat = rank ? [`${rank}위`, '지금 순위'] : ['–', '지금 순위'];
      if (sl.phase === 'board') {
        if (z.final) {
          // 서버가 요약을 주면 그것을 쓰고(맞힌 문제 / 평균 시간 / 최고 점수), 없으면 이 기기가 본 것만으로 센다
          const seen = Object.keys(journal.q).length;
          const rights = z.quizzes ? z.rights : Object.values(journal.q).filter((x) => x.r).length;
          const best = z.quizzes ? z.best : Math.max(0, ...Object.values(journal.q).map((x) => x.g || 0));
          scene({ id: 'final:' + sl.id, bg: 'var(--scene-final)', h: 46, hero: 176, mood: 3, crown: rank > 0 && rank <= 3, rank: rank || null, conf: rank > 0 && rank <= 3 ? CF.final : null, n: 18, act: 'jump' });
          return mount(copy(where(), el('p', { class: 'p-eyebrow', text: `퀴즈${z.quizzes ? ` ${fmtNum(z.quizzes)}문제` : ''} · ${fmtNum(z.players)}명 참여` }),
            heading(rank ? `최종 ${rank}위예요${rank <= 3 ? '!' : ''}` : '퀴즈가 끝났어요', true),
            el('div', { class: 'score plain' }, el('span', { text: `${fmtNum(z.total)}점` })),
            statsRow(z.quizzes ? [[`${rights} / ${z.quizzes}`, '맞힌 문제'], rights && z.avgMs ? [`${secText(z.avgMs)}초`, '평균 시간'] : [`${fmtNum(z.players)}명`, '참가자'], best ? [`${fmtNum(best)}점`, '최고 점수'] : null]
              : [[`${fmtNum(z.players)}명`, '참가자'], seen ? [`${rights}개`, '맞힌 문제'] : null, best ? [`${fmtNum(best)}점`, '최고 점수'] : null])), footWait());
        }
        // 말풍선은 순위에 맞춘다: 뒤쪽 순위에 '좋아요!'라고 하지 않는다.
        const third = Math.max(1, Math.round(z.players / 3));
        const [say, mood] = !rank ? ['다음엔 꼭!', 2] : rank === 1 ? ['내가 1등!', 3] : rank <= third ? ['잘하고 있어요', 1] : rank > z.players - third ? ['아직 몰라요!', 2] : ['따라잡아요!', 0];
        scene({ id: 'board:' + sl.id, h: 42, hero: 184, mood, bubble: say });
        return mount(copy(where(), el('p', { class: 'p-eyebrow', text: `순위표 · ${fmtNum(z.players)}명 참여` }),
          heading(rank ? `지금 ${rank}위예요` : '아직 점수가 없어요', true),
          para(rank ? (z.tie ? '점수가 같으면 더 빨리 맞힌 사람이 앞서요.' : '큰 화면에서 순위표를 함께 봐요.') : '다음 문제부터 점수를 모을 수 있어요.'),
          el('div', { class: 'score plain' }, el('span', { text: `${fmtNum(z.total)}점` })),
          statsRow([rankStat, [`+${fmtNum(z.got)}점`, '이번 문제'], [`${fmtNum(z.players)}명`, '참가자']])), footWait());
      }
      if (z.right) {
        const first = !celebrated.has('right:' + sl.id);
        scene({ id: 'right:' + sl.id, bg: 'var(--scene-right)', h: 40, hero: 180, mood: 6, bubble: '앗싸!', conf: CF.right, n: 16, act: 'jump' });
        const num = el('span', { text: first ? '+0점' : `+${fmtNum(z.got)}점` });
        mount(copy(where(), el('span', { class: 'chip good' }, icon('check', 18), el('span', { class: 't', text: `정답 · ${correctText}` })),
          heading('맞혔어요!', true), el('div', { class: 'score' + (first ? ' stamp' : '') }, num),
          statsRow([rankStat, [`${fmtNum(z.total)}점`, '내 점수'], z.ms ? [`${secText(z.ms)}초`, '걸린 시간'] : [`${fmtNum(z.players)}명`, '참가자']])), footWait());
        if (first) setTimeout(() => rollNumber(num, z.got, { from: 0, format: (n) => `+${fmtNum(n)}점` }), 320);
        return undefined;
      }
      scene({ id: 'wrong:' + sl.id, bg: 'var(--scene-wrong)', h: 40, hero: 180, mood: z.answered ? 5 : 4, bubble: z.answered ? '아깝다!' : '앗, 시간!', left: true, act: z.answered ? 'tilt' : '' });
      return mount(copy(where(), z.answered ? el('span', { class: 'chip bad' }, icon('x', 18), el('span', { class: 't', text: `내 답 · ${mineText}` })) : el('span', { class: 'chip ink' }, icon('clock', 18), '시간 초과'),
        heading(z.answered ? '아쉬워요' : '시간이 다 됐어요', true), para('다음 문제에서 만회할 수 있어요.'),
        correctText ? el('div', { class: 'recap', style: { '--c': 'var(--good-fill)' } }, el('span', { class: 'n' }, icon('check', 18)), el('div', { class: 'tx' }, el('small', { text: '정답' }), correctText)) : null,
        statsRow([rankStat, [`${fmtNum(z.total)}점`, '내 점수'], ['+0점', '이번 문제']])), footWait());
    }

    if (sl.type === 'open' && sl.voting) {
      // 공감 투표: 서로의 응답을 보고 마음에 드는 것에 공감을 준다.
      questionField(sl, index, s.total);
      voteListEl = el('div', { class: 'vote-list' });
      mount(bodyOf('', el('p', { class: 'p-hint first', text: sl.voting === 1 ? '마음에 드는 응답을 눌러 공감해 주세요. 다시 누르면 취소돼요' : '투표가 끝났어요. 공감을 많이 받은 순서예요' }),
        el('div', { class: 'vote-left' }, icon('heart', 18), el('span')), voteListEl, lastHint), sl.voting === 1 && !pace ? null : footWait());
      return fillVotes();
    }

    if (sl.open && (!answered || editing)) {
      if (draft === null && !editing && !answered) {
        draft = loadDraft(sl);
        if (!emptyDraft(draft)) dirty = true;
      }
      questionField(sl, index, s.total);
      const f = FORMS[sl.type](sl);
      const footEl = f.foot === undefined ? footSubmit() : f.foot;
      if (pace && !answered) {
        // 건너뛰기는 할 일(보기·입력 칸) 바로 아래에 조용히 둔다.
        const skip = el('button', { class: 'link-btn skip', type: 'button', text: last ? '답하지 않고 마무리 보기' : '이 질문 건너뛰기', onclick: () => move(1) });
        const hint = footEl && footEl.classList.contains('entry') ? footEl.querySelector('.p-hint') : null;
        if (hint) hint.after(skip);
        else f.body.append(skip);
      }
      mount(f.body, footEl);
      pickList = f.pick || null;
      return undefined;
    }

    const multi = sl.open && (sl.type === 'open' || sl.type === 'wordcloud') && c.multi;
    const canEdit = sl.open && sl.type !== 'quiz' && !multi;
    const card = resultCard(sl);
    if (answered && (sl.open || sl.type === 'quiz')) {
      // 보냈어요
      scene({ id: 'sent:' + sl.id, h: card ? 28 : 44, hero: card ? 118 : 196, mood: 3, bubble: '보냈어요!', conf: CF.sent, cls: card ? 'small' : '' });
      const text = sl.type === 'quiz' ? '곧 정답이 공개돼요.'
        : c.vote && sl.voting === 0 ? '응답이 다 모이면 공감 투표가 시작돼요.'
          : card ? '지금까지 모인 결과예요.'
            : pace ? '응답을 저장했어요.' : '결과는 큰 화면에 나와요. 다음 질문이 열리면 바로 알려 드릴게요.';
      mount(copy(where(), heading('잘 받았어요', true), para(text), card,
        recapOf(sl, multi ? redo('하나 더 보내기') : canEdit ? redo('응답 고치기') : null), lastHint), footWait());
      return drawResult(sl);
    }
    if (sl.type === 'quiz') {
      // 시간은 끝났고 정답은 아직: 답을 못 보낸 사람이 보는 장면
      scene({ id: 'late:' + sl.id, bg: 'var(--scene-wrong)', h: 42, hero: 184, mood: 4, bubble: '앗, 시간!', left: true });
      return mount(copy(where(), el('span', { class: 'chip ink' }, icon('clock', 18), '시간 초과'), heading('시간이 다 됐어요', true), para('곧 정답이 공개돼요.')), footWait());
    }
    // 마감
    scene({ id: 'closed:' + sl.id, bg: 'var(--scene-closed)', h: card ? 28 : 42, hero: card ? 118 : 184, mood: 2, bubble: '여기까지!', cls: card ? 'small' : '' });
    mount(copy(where(), el('span', { class: 'chip ink' }, icon('clock', 18), '마감'), heading('응답이 마감됐어요', true),
      para(card ? '모인 결과예요.' : pace ? '다른 질문에 답해 보세요.' : '결과는 큰 화면에서 함께 봐요. 다음 질문이 열리면 바로 알려 드릴게요.'), card,
      answered ? recapOf(sl) : el('div', { class: 'recap' }, el('span', { class: 'n plain' }, icon('clock', 18)), el('div', { class: 'tx' }, el('small', { text: '내 응답' }), dirty && !emptyDraft(draft) ? '쓰던 답을 보내기 전에 마감됐어요' : '이번에는 답을 보내지 못했어요')), lastHint), footWait());
    return drawResult(sl);
  }
  let pickList = null; // 숫자 키로 고를 수 있는 보기 버튼들 (PC)

  // ----- 그리기 -----
  function render(force) {
    const s = state;
    if (!s) return;
    applyTheme(s.theme);
    const live = s.status === 'live';
    const finish = live && s.started && !!s.me && !!s.deck && at >= s.deck.length;
    const sl = live && s.started && s.me && !finish ? cur() : null;
    // 입장 화면에서는 이름을 쓰는 동안 다른 소식이 와도 다시 그리지 않는다.
    const key = live && !s.me ? ['join', s.names ? 1 : 0, s.theme, s.title].join('|') : [s.status, s.started, s.me ? s.me.avatar + s.me.name : 0, sl ? sl.id : '', sl ? sl.phase : '', sl ? sl.open : '', sl && sl.shown ? `s${sl.right}` : '', sl ? JSON.stringify(sl.mine) : '', sl && sl.tally ? 1 : 0, sl ? sl.voting || 0 : 0, editing,
      s.quiz ? `${s.quiz.got}/${s.quiz.rank}/${s.quiz.final}/${s.quiz.total}` : '', at, s.rated || 0, s.qna ? 1 : 0, s.names ? 1 : 0, s.theme, (s.reactions || []).join(''),
      finish && s.deck ? s.deck.map((x) => (isDone(x) ? 1 : 0)).join('') : ''].join('|');
    if (!force && key === lastKey) {
      // 같은 화면이면 바뀌는 부분만 고친다.
      renderTimer();
      if (qnaListEl) fillQna();
      if (voteListEl) fillVotes();
      drawResult(sl);
      paintLobby();
      paintQnaBtn();
      return;
    }
    lastKey = key;
    pickList = null;
    nameErr = profileSheet ? nameErr : null;
    if (!live) viewEnded();
    else if (!s.me) viewJoin();
    else if (!s.started) viewLobby();
    else if (finish) viewFinish();
    else viewSlide(sl);
    renderTimer();
    paintOff();
    paintChrome();
    fit();
  }

  // PC: 숫자 키로 보기를 고르고 Enter로 보낸다.
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || isText(document.activeElement) || root.querySelector('.sheet')) return;
    if (pickList && /^[1-9]$/.test(e.key) && pickList[Number(e.key) - 1]) {
      pickList[Number(e.key) - 1].click();
      e.preventDefault();
    } else if (e.key === 'Enter' && submitBtn && submitBtn.isConnected && !submitBtn.disabled && document.activeElement === document.body) trySubmit();
  });

  // 처음: 연결하는 중
  field.className = 'p-field';
  put(clear(field), headEl(true), timerBar);
  mount(el('main', { class: 'p-copy center' }, LP.loading('연결하고 있어요')), null);
  paintChrome();
  if (mode === 'ws' && 'WebSocket' in window) connectWs();
  else startPolling();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || stopped) return;
    if (mode === 'poll') poll();
    else if (!ws || ws.readyState > 1) connectWs();
  });
  window.addEventListener('online', () => {
    if (stopped) return;
    if (mode === 'poll') poll();
    else kick();
  });
  window.addEventListener('offline', () => {
    if (!stopped && state) setOnline(false);
  });
})();
