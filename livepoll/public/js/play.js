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
  const callBar = root.appendChild(el('div', { class: 'p-call hidden', role: 'status' }));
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
  const journal = Object.assign({ a: {}, q: {}, rx: 0 }, store.get(K_JOUR));
  const saveJournal = () => store.set(K_JOUR, Object.assign(journal, { t: Date.now() }));

  // ----- 연결 -----
  // 먼저 WebSocket을 연다. 그 길이 조용하면 HTTPS로 2초마다 물어본다: WebSocket을 막거나, 열어 주고는 삼키는 회사망이 있다.
  // 물어보는 동안에도 WebSocket을 다시 열어 보고, 소식이 오면 그쪽으로 옮긴다.
  const POLL_ONLY = qs('net') === 'poll' || !('WebSocket' in window);
  const FIRST_MS = 1800; // 새로 연 WebSocket의 첫 소식을 이만큼만 기다린다
  const ALIVE_MS = 2000; // 화면을 다시 켰을 때 살아 있는지 물어보고 기다리는 시간
  const REPLY_MS = 3000; // 무언가를 보낸 뒤 대답을 기다리는 시간
  const CALL_MS = 6000; // HTTPS 요청 하나를 기다리는 시간
  let mode = 'ws';
  let ws = null;
  let wsFails = 0;
  let wsHeard = false; // WebSocket으로 소식을 들은 적이 있는지
  let heard = 0; // WebSocket으로 들은 소식의 수. 늘지 않으면 죽은 소켓이다
  let online = false;
  let stopped = false;
  let refused = false; // 들어오지 못해서 그 까닭을 보여 주는 중
  let state = null;
  let skew = 0;
  let readyAt = 0; // 퀴즈 보기가 열리는 때(이 기기의 시계로). 0이면 준비 중이 아니다
  let pollNo = 0;
  let stale = false; // 내가 아는 상태가 어긋나 있다: 바뀐 것이 없다고 해도 다음에는 통째로 받는다
  let polledAt = 0; // HTTPS로 마지막에 소식을 들은 때
  let pollTimer = null;
  let retryTimer = null;
  let firstTimer = null;
  let guardTimer = null;
  let offTimer = null;
  let offShown = false;
  // 보낸 답은 서버가 받았다고 할 때까지 질문마다 쥐고 있는다. 끊기면 다시 붙어서 보내고,
  // 확인이 늦게 와도 그 질문만 정리한다: 그사이 다른 질문에 쓰던 글은 그대로 둔다.
  // 번호(once)는 보내기 한 번마다 하나다: 이미 닿은 것을 또 보내도 서버는 두 번 담지 않고 받았다고만 한다.
  const outbox = new Map(); // 슬라이드 id → {value, once, by: 보낸 길(소켓이나 'http'), 아직 못 보냈으면 null, sent: 길에 올린 적이 있는지, late: 끊겼다가 다시 보낸 것인지}
  const sending = (sl) => !!sl && outbox.has(sl.id);
  const TAG = Math.random().toString(36).slice(2, 8);
  let sentNo = 0;
  const newOnce = () => TAG + ++sentNo;
  const route = () => (mode === 'ws' ? ws : 'http'); // 지금 쓰는 길

  // 이 탭에서 WebSocket이 막혀 있었는지 적어 둔다. 새로고침했을 때 다시 기다리지 않고 HTTPS로 바로 시작한다.
  const blocked = {
    get() {
      try {
        return sessionStorage.getItem('lp_net') === 'poll';
      } catch (e) {
        return false;
      }
    },
    set(v) {
      try {
        if (v) sessionStorage.setItem('lp_net', 'poll');
        else sessionStorage.removeItem('lp_net');
      } catch (e) { /* 저장이 막힌 브라우저에서는 그때마다 잠깐 기다린다 */ }
    },
  };
  // 참가자 요청 하나. 잠들었다 깬 휴대폰은 죽은 연결에 요청을 얹고 한없이 기다리므로, 시간이 지나면 놓는다.
  function call(method, path, body) {
    const stop = new AbortController();
    const t = setTimeout(() => stop.abort(), CALL_MS);
    return api(method, new Request(`/api/play/${code}${path}`, { signal: stop.signal }), body, tokenHeader).finally(() => clearTimeout(t));
  }

  function paintOff() {
    const on = offShown && !stopped && !!state;
    offBar.classList.toggle('hidden', !on);
    if (on) put(clear(offBar), el('span', { class: 'dots' }, el('i'), el('i'), el('i')), el('span', { text: [...outbox.values()].some((o) => !o.by) || (asking && !asking.by) ? '연결이 끊겼어요. 다시 연결되면 바로 보낼게요.' : '연결이 끊겼어요. 다시 연결하고 있어요.' }));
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
  // 누른 보내기가 나가지 못했다: 잠깐 끊긴 것처럼 기다려 보지 않고 바로 알린다.
  function hold() {
    online = false;
    clearTimeout(offTimer);
    offShown = true;
    paintOff();
    refreshSubmit();
  }

  function connectWs() {
    clearTimeout(retryTimer);
    if (stopped || POLL_ONLY || ws) return;
    let sock;
    try {
      sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    } catch (e) {
      return lostWs();
    }
    ws = sock;
    let first = true;
    firstTimer = setTimeout(startPolling, FIRST_MS);
    guardTimer = setTimeout(lostWs, 10000);
    sock.onopen = () => sock.send(JSON.stringify({ t: 'join', code, token }));
    sock.onmessage = (e) => {
      const live = !first;
      heard++;
      if (first) {
        // 열린 것만으로는 모른다: 소식이 와야 쓸 수 있는 길이다.
        first = false;
        clearTimeout(firstTimer);
        clearTimeout(guardTimer);
        clearTimeout(pollTimer);
        pollNo++;
        mode = 'ws';
        wsHeard = true;
        wsFails = 0;
        blocked.set(false);
      }
      setOnline(true);
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch (err) {
        return;
      }
      onMsg(msg, live);
    };
    sock.onclose = lostWs;
  }
  // 지금 소켓을 버린다. 대답을 기다리던 답은 다시 보낼 것으로 돌린다.
  function dropWs() {
    clearTimeout(firstTimer);
    clearTimeout(guardTimer);
    const old = ws;
    ws = null;
    if (!old) return;
    old.onopen = old.onmessage = old.onclose = null;
    try {
      old.close();
    } catch (e) { /* 무시 */ }
    for (const o of outbox.values()) if (o.by === old) o.by = null;
    if (asking && asking.by === old) asking.by = null;
  }
  function lostWs() {
    dropWs();
    if (stopped) return;
    wsFails++;
    if (mode === 'ws') {
      setOnline(false);
      if (!wsHeard || wsFails > 1) startPolling();
    }
    if (!refused) retryTimer = setTimeout(connectWs, !wsHeard || wsFails > 5 ? 30000 : 700 * wsFails);
  }
  function kick() {
    if (stopped) return;
    dropWs();
    if (mode === 'ws') setOnline(false);
    connectWs();
  }
  // 신호가 약한 곳에서는 소켓이 끊긴 줄도 모르고 열려 있다. 말을 걸고 ms 안에 아무 소식이 없으면 버리고 새로 연다.
  function expect(ms) {
    const sock = ws;
    const was = heard;
    setTimeout(() => ws === sock && heard === was && kick(), ms);
  }
  function ping(ms) {
    if (mode !== 'ws' || !ws || ws.readyState !== 1) return;
    ws.send('{"t":"ping"}');
    expect(ms);
  }
  // 꼭 닿아야 하는 것(답, 질문, 이름)은 다른 소식이 오가더라도 그 대답이 오지 않으면 길을 새로 연다. 이어지면 flush가 다시 보낸다
  function expectReply(waiting) {
    const sock = ws;
    setTimeout(() => {
      if (ws !== sock || !waiting()) return;
      kick();
      hold();
    }, REPLY_MS);
  }
  setInterval(() => ping(6000), 10000);
  // 화면을 다시 켰다. 지금 어디인지는 HTTPS로 바로 물어보고, 그동안 소켓이 살아 있는지 확인한다.
  function wake() {
    if (stopped) return;
    if (refused) return retryJoin();
    if (mode === 'poll') {
      poll();
      connectWs();
    } else if (ws && ws.readyState === 1) {
      ping(ALIVE_MS);
      call('GET', `/state?v=${state ? state.pv : ''}`).then((s) => s && !stopped && !(state && s.pv <= state.pv) && onMsg(s), () => {});
    } else if (!ws || ws.readyState > 1) kick();
  }

  function startPolling() {
    if (stopped || mode === 'poll') return;
    mode = 'poll';
    poll();
  }
  async function poll() {
    clearTimeout(pollTimer);
    const no = ++pollNo; // 그사이 새로 물어봤거나 WebSocket으로 옮겼으면 이 대답은 버린다
    let s = null;
    let lost = false;
    try {
      s = await call('GET', `/state?v=${state && !stale ? state.pv : ''}`);
    } catch (e) {
      if (no !== pollNo || stopped) return;
      if (e.status === 404 || e.status === 410) return onMsg(Object.assign({ type: 'gone', message: e.message }, e.data));
      if (!state && e.status && e.status < 500) return onMsg({ type: 'error', for: 'join', message: e.message });
      lost = true;
    }
    if (no !== pollNo || stopped) return;
    if (s) stale = false;
    setOnline(!lost);
    try { // 그리다가 잘못돼도 계속 물어본다. 연결이 끊긴 것으로 말하지 않는다
      if (!lost) {
        if (!wsHeard && !POLL_ONLY) blocked.set(true);
        const live = Date.now() - polledAt < POLL_MS * 2;
        polledAt = Date.now();
        if (s) onMsg(s, live);
        else flush();
      }
    } finally {
      if (!stopped && no === pollNo) pollTimer = setTimeout(poll, nextPoll());
    }
  }
  // 서버가 "그게 아니다"라고 했다(다른 탭에서 이미 답했다, 질문이 닫혔다): 내 상태부터 새로 받는다. 그사이 WebSocket이 이어졌으면 거기서 이미 받았다
  function pollAll() {
    stale = true;
    if (mode === 'poll') poll();
  }
  // 무언가를 보내면 그 전에 떠난 물음의 대답은 낡은 것이 된다: 버리고 다음 차례를 새로 잡는다.
  async function push(path, body) {
    clearTimeout(pollTimer);
    pollNo++;
    try {
      return await call('POST', path, body);
    } finally {
      clearTimeout(pollTimer);
      if (mode === 'poll' && !stopped) pollTimer = setTimeout(poll, nextPoll());
    }
  }
  // 정해진 때(보기가 열리는 때, 시간이 끝나는 때)가 다음 확인보다 이르면 그때 바로 물어본다.
  function nextPoll() {
    const left = !state ? 0 : readyAt ? readyAt - Date.now() : state.deadline ? state.deadline - (Date.now() + skew) : 0;
    return left > 0 ? Math.min(POLL_MS, left + 120) : POLL_MS;
  }

  // ----- 보내기 -----
  const slideOf = (id) => {
    if (!state || state.status !== 'live' || !state.started) return null;
    return state.deck ? state.deck.find((x) => x.id === id) || null : state.slide && state.slide.id === id ? state.slide : null;
  };
  // 대답은 못 들었지만 이미 닿은 답인지 본다. 서버는 글의 공백과 대소문자를 다듬어 돌려준다.
  function arrived(mine, value) {
    if (mine === null || mine === undefined) return false;
    const tidy = (t) => String(t).trim().replace(/\s+/g, ' ').toLowerCase();
    const list = typeof value === 'string' ? [value] : Array.isArray(value) && typeof value[0] === 'string' ? value : null;
    if (!list) return JSON.stringify(mine) === JSON.stringify(value);
    const have = [].concat(mine).map(tidy);
    return list.every((t) => !tidy(t) || have.includes(tidy(t)));
  }
  function post(id) {
    const o = outbox.get(id);
    if (mode === 'ws') {
      if (!ws || ws.readyState !== 1) return hold();
      const sock = ws;
      o.by = sock;
      o.sent = true;
      sock.send(JSON.stringify({ t: 'answer', slideId: id, value: o.value, once: o.once }));
      return expectReply(() => outbox.get(id) === o && o.by === sock);
    }
    o.by = 'http';
    o.sent = true;
    const fail = (e) => {
      if (outbox.get(id) !== o) return;
      if (e && e.status) {
        onMsg({ type: 'error', for: 'answer', slideId: id, status: e.status, message: e.message });
        if (e.status === 409) pollAll();
        return;
      }
      o.by = null; // 서버에 닿지 못했다: 쥐고 있다가 다시 보낸다
      if (mode === 'ws') post(id); // 그사이 WebSocket이 이어졌다
      else hold();
    };
    push('/answer', { slideId: id, value: o.value, once: o.once }).then((r) => (r ? onMsg({ type: 'ack', slideId: id, mine: r.mine }) : fail()), fail);
    return undefined;
  }
  // ----- 질문(Q&A) 보내기 -----
  // 서버가 받았다고 할 때까지 칸의 글을 지우지 않는다. 그사이 연결이 끊겼으면 다시 이어졌을 때 보낸다
  let asking = null; // {text, once, by: 보낸 길, sent, late}
  let askForm = null; // 지금 화면에 있는 질문 칸: {ta, paint(), wipe()}. 기다리는 사이 창을 닫았다 열어도 새 칸이 이어받는다
  let askText = (store.get(K_DRAFT + 'ask') || {}).v || ''; // 쓰던 질문: 장이 넘어가거나 시트를 닫거나 새로 고쳐도 남는다
  const keepAsk = (text) => {
    askText = text;
    store.set(K_DRAFT + 'ask', text ? { v: text, t: Date.now() } : null);
  };
  function postAsk() {
    const a = asking;
    if (mode === 'ws') {
      if (!ws || ws.readyState !== 1) return hold();
      const sock = ws;
      a.by = sock;
      a.sent = true;
      sock.send(JSON.stringify({ t: 'qna', action: 'ask', text: a.text, once: a.once }));
      return expectReply(() => asking === a && a.by === sock);
    }
    a.by = 'http';
    a.sent = true;
    push('/qna', { action: 'ask', text: a.text, once: a.once }).then((s) => {
      if (asking === a) endAsk(true);
      if (s) onMsg(s);
    }, (e) => {
      if (asking !== a) return;
      if (e.status) {
        onMsg({ type: 'error', for: 'qna', once: a.once, status: e.status, message: e.message });
        if (e.status === 409) pollAll();
        return;
      }
      a.by = null;
      if (mode === 'ws') postAsk();
      else hold();
    });
    return undefined;
  }
  function endAsk(sent) {
    const a = asking;
    asking = null;
    if (sent && askText.trim() === a.text) {
      keepAsk('');
      if (askForm) askForm.wipe();
    }
    if (askForm) askForm.paint();
  }
  // 못 보냈거나 대답을 못 들은 것을 다시 보낸다. 이미 닿았는지, 아직 받는지는 서버가 안다.
  function flush() {
    if (profileWait && profileWait.by !== route()) sendProfile(profileWait.msg);
    if (asking && !asking.by) {
      asking.late = true;
      postAsk();
    }
    for (const [id, o] of outbox) {
      if (o.by) continue;
      o.late = true;
      post(id);
    }
    for (const t of tapped.values()) {
      if (t.by === route()) continue;
      t.by = route();
      send(t.msg);
    }
    refreshSubmit();
  }
  function missed(id) {
    const sl = slideOf(id);
    if (!sl) return '그사이 질문이 넘어가서 보내지 못했어요.';
    const i = state.deck ? state.deck.indexOf(sl) : at;
    return i === at ? '그사이 응답이 마감돼서 보내지 못했어요.' : `${i + 1}번 질문은 그사이 마감돼서 답을 보내지 못했어요.`;
  }
  // 답이 서버에 닿았다. 지금 보는 질문일 때만 쓰던 것을 비운다.
  function settle(id) {
    const held = outbox.delete(id);
    store.set(K_DRAFT + id, null);
    store.set(K_DRAFT + id + EDIT, null);
    const sl = here();
    if (!held || !sl || sl.id !== id) return;
    editing = false;
    draft = null;
  }

  // 답 말고 나머지(이름, 공감, 질문, 반응)를 보낸다.
  const LOST = '연결이 끊겼어요. 다시 연결되면 한 번 더 눌러 주세요.';
  async function send(msg) {
    if (mode === 'ws') {
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify(msg));
        if (msg.t !== 'react') expect(REPLY_MS);
      } else if (msg.t !== 'react') onMsg({ type: 'error', for: msg.t, message: LOST });
      return;
    }
    const { t, ...body } = msg;
    try {
      if (t === 'react') return void (await call('POST', '/react', body));
      const s = await push('/' + t, body);
      if (s) onMsg(s);
    } catch (e) {
      if (t === 'react') return;
      if (!e.status) setOnline(false);
      onMsg({ type: 'error', for: t, status: e.status, message: e.status ? e.message : LOST });
      if (e.status === 409) pollAll();
    }
  }

  // ----- 화면 상태 -----
  let draft = null; // 작성 중인 응답
  let editing = false;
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
  let profileWait = null; // 이름과 캐릭터를 보내고 대답을 기다리는 중: {msg, by: 보낸 소켓}
  let profileLeft = null; // 이름을 바꾸다가 퀴즈가 시작돼 창이 닫혔다: 쓰던 이름과 캐릭터
  let tapFrom = 0; // 이때부터 퀴즈 보기를 누를 수 있다: 막 닫힌 창을 누르던 손가락이 답이 되지 않게
  let swapping = false; // 화면을 갈아 끼우는 중: 빠지는 칸에서 나는 blur가 새 질문의 답을 건드리지 않게
  let openQ = ''; // 긴 질문을 펼쳐 둔 슬라이드
  const celebrated = new Set();
  const told = new Set(); // 보내지 않은 답이 있다고 이미 알린 질문
  const opened = new Set(); // 보기가 이미 한 번 등장한 퀴즈
  const HUSH_MS = 3600; // 큰 화면이 시상대를 3위부터 하나씩 올려 1위가 나오기까지(휴대폰이 먼저 말하지 않게 조금 넉넉히)
  let hushTill = 0; // 이때까지는 최종 순위를 말하지 않는다

  const cur = () => (state.deck ? state.deck[Math.min(at, state.deck.length - 1)] : state.slide);
  // 지금 내 앞에 있는 슬라이드. 입장하기 전과 마무리 장면에서는 없다.
  const here = () => (state && state.status === 'live' && state.started && state.me && !(state.deck && at >= state.deck.length) ? cur() : null);
  const onStage = (x) => !!x && !!state.slide && x.id === state.slide.id; // 발표자가 지금 보여 주는 슬라이드인지
  const isDone = (x) => x.mine !== null && x.mine !== undefined;
  const asksAnswer = (x) => x.type !== 'content' && x.type !== 'qna';
  const kindOf = (x) => (x.type === 'content' ? '읽을거리' : (TYPES[x.type] || {}).name || '');
  // 큰 숫자·인용·참여 안내에는 제목이 나오지 않는다. 다른 모양일 때 적어 둔 제목이 휴대폰에만 보이면 안 된다.
  const NO_TITLE = ['number', 'quote', 'join'];
  const titleOf = (x) => (x.type === 'content' && NO_TITLE.includes(x.config.layout) ? '' : x.question || '');
  // 목록에서 부르는 이름: 제목이 없는 읽을거리는 적힌 첫 줄로 부른다
  const nameOf = (x) => {
    const c = x.config;
    const first = (t) => (t || '').split('\n')[0];
    if (x.type !== 'content' || titleOf(x)) return titleOf(x) || kindOf(x);
    if (c.layout === 'join') return '참여 안내';
    return (c.layout === 'number' ? [c.big, first(c.body)].filter(Boolean).join(' · ') : first(c.body || (c.layout === 'quote' ? x.question : ''))) || kindOf(x);
  };
  const col = (i) => `var(--c${(i % 8) + 1})`;
  const byText = (x) => x.type === 'open' || x.type === 'wordcloud'; // 글로 답하는 질문
  // 보낸 답을 고치거나 하나 더 쓰던 글은 따로 둔다(EDIT): 첫 답을 쓰던 것과 섞이지 않게. 고르는 답은 고치기를 누르면 보낸 답에서 다시 시작한다
  const EDIT = '+';
  const saveDraft = () => {
    const sl = here();
    if (!sl || (editing && !byText(sl))) return;
    store.set(K_DRAFT + sl.id + (editing ? EDIT : ''), draft === null ? null : { v: draft, t: Date.now() });
  };
  const loadDraft = (sl, edit) => {
    const d = store.get(K_DRAFT + sl.id + (edit ? EDIT : ''));
    return d && d.v !== undefined ? d.v : null;
  };
  const emptyDraft = (d) => d === null || d === undefined || d === '' || (Array.isArray(d) && !d.some((x) => (Array.isArray(x) ? true : x !== '' && x !== 0 && x !== null && x !== undefined)));

  // 잘된 일도 잘못된 일도 아닌 안내
  function tell(text, name, ms) {
    const t = toast(text, { ms });
    t.replaceChild(icon(name, 18), t.firstChild);
    t.classList.add('plain');
  }
  // 열어 둔 창을 닫는다. 쓰던 질문과 이름은 남아서 다시 열면 그대로 있다
  function closeSheets() {
    if (profileSheet && !profileWait) profileLeft = profileDraft;
    for (const s of [profileSheet, qnaSheet, paceSheet]) if (s) s.close();
  }
  const sheetOpen = () => !!(profileSheet || qnaSheet || paceSheet);
  // 지금 풀어야 하는 퀴즈의 단계(준비 · 보기 열림). 이것이 바뀌는 순간이 창을 닫을 때다
  const quizNow = (x) => (x && x.type === 'quiz' && !isDone(x) && (x.phase === 'ready' || x.phase === 'open') ? x.id + x.phase : '');
  // live: 바로 앞 소식에 이어서 온 소식인지(새로 붙었거나 한참 만에 들은 것이면 false)
  function onMsg(msg, live) {
    if (msg.type === 'state') {
      const prevSlide = here();
      const was = state;
      const delay = was && was.now && msg.now ? Math.max(0, skew - (msg.now - Date.now())) : 0; // 길에서 늦어진 시간
      state = msg;
      refused = false;
      clearInterval(againTimer);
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
      const nowSlide = here();
      // 최종 순위가 막 올라오기 시작했으면(age = 순위표가 나온 지 얼마나 됐나) 큰 화면이 1위를 부를 때까지 기다린다. 그사이 새로 연 휴대폰도 같다
      const hush = msg.quiz && msg.quiz.final ? HUSH_MS - msg.quiz.age - delay : 0;
      if (hush <= 0) hushTill = 0;
      else if (!hushTill) {
        hushTill = Date.now() + hush;
        setTimeout(() => render(), hush + 30);
      }
      if (!prevSlide || !nowSlide || prevSlide.id !== nowSlide.id) {
        // 쓰던 글은 기기에 남아 있어서, 같은 질문으로 돌아오면 다시 나타난다. 보내진 것으로 읽히지 않게 말하고, 퀴즈가 시작될 때는 가리지 않는다.
        const wrote = prevSlide && byText(prevSlide);
        if (prevSlide && nowSlide && wrote && dirty && (editing || !isDone(prevSlide)) && !sending(prevSlide) && !emptyDraft(draft) && prevSlide.type !== 'quiz' && nowSlide.type !== 'quiz' && !told.has(prevSlide.id)) { // 지나간 퀴즈는 다시 열리지 않는다
          told.add(prevSlide.id); // 같은 질문을 두고 거듭 말하지 않는다
          tell('쓰던 답은 보내지 않고 남겨 뒀어요', 'edit', 3600);
        }
        draft = null;
        editing = false;
        dirty = false;
      } else if (isDone(prevSlide) && !isDone(nowSlide) && !sending(nowSlide)) {
        // 발표자가 응답을 지우고 다시 받는다. 보낸 답이 까닭 없이 사라진 것으로 보이지 않게 알린다. 고치던 글은 첫 답을 쓰는 것으로 이어진다
        if (editing) {
          editing = false;
          if (!emptyDraft(draft)) saveDraft();
        }
        store.set(K_DRAFT + nowSlide.id + EDIT, null);
        if (live) tell('발표자가 이 질문을 처음부터 다시 받아요', 'redo', 4200);
      }
      // 퀴즈가 시작됐다: 열어 둔 창이 보기를 가리지 않게 닫는다
      if (sheetOpen() && quizNow(nowSlide) && quizNow(nowSlide) !== quizNow(prevSlide)) {
        closeSheets();
        if (nowSlide.phase === 'open') tapFrom = Date.now() + 400;
      }
      if (msg.status === 'ended') {
        stopped = true;
        dropWs();
        // 끊긴 사이에 발표가 끝났다: 보내겠다고 한 것을 조용히 버리지 않는다. 한 번이라도 길에 올린 것은 닿았을 수도 있다
        const left = [...outbox.values(), asking].filter(Boolean);
        if (left.length) toast(left.every((o) => o.sent) ? `마지막 ${outbox.size ? '답' : '질문'}이 닿았는지는 확인하지 못했어요` : `발표가 끝나서 마지막 ${outbox.size ? '답' : '질문'}은 보내지 못했어요`, { bad: true });
        outbox.clear();
        asking = null;
        for (const s of [profileSheet, qnaSheet, paceSheet]) if (s) s.close();
      }
      // 확인은 못 들었지만 이미 닿아 있는 답
      for (const [id, o] of outbox) if (o.sent && arrived((slideOf(id) || {}).mine, o.value)) settle(id);
      note();
      // 보낸 길로 대답이 왔거나 이름이 그대로 바뀌어 있으면 된 것이다. 보낸 길이 끊겼으면 아래 flush가 다시 보낸다
      if (profileWait && msg.me && (profileWait.by === route() || (msg.me.name === profileWait.msg.nickname && msg.me.avatar === profileWait.msg.avatar))) {
        profileWait = null;
        profileLeft = null;
        if (profileSheet) profileSheet.close();
      }
      render();
      flush();
    } else if (msg.type === 'ack' && msg.for === 'qna') {
      if (asking && asking.once === msg.once) endAsk(true); // 내 질문이 들어 있는 목록은 바로 이어서 온다
    } else if (msg.type === 'ack') {
      settle(msg.slideId);
      const sl = slideOf(msg.slideId);
      if (sl) sl.mine = msg.mine;
      paintOff();
      note();
      render(); // 다른 질문을 보고 있으면 바뀐 것이 없어서 그 화면은 그대로다
      refreshSubmit();
    } else if (msg.type === 'error') {
      if (msg.for === 'join') {
        if (!state) return viewRefused(msg.message);
        dropWs();
        setOnline(false);
        return startPolling();
      }
      let far = false;
      let text = msg.message;
      const shut = msg.status === 409; // 그사이 닫혔거나 넘어갔다: 곧 화면이 바뀌므로 칸 옆이 아니라 알림으로 남긴다
      if (msg.for === 'answer') {
        // 소켓의 대답은 보낸 순서대로 온다: 어느 질문인지 적혀 있지 않으면 가장 먼저 보낸 것이다.
        const id = msg.slideId || ([...outbox].find(([, o]) => o.by === ws) || [])[0];
        const late = shut && (outbox.get(id) || {}).late;
        outbox.delete(id);
        far = !!id && (here() || {}).id !== id;
        // 지금 질문의 오류처럼 보이지 않게 어느 질문인지 말한다. 다른 탭에서 이미 답했으면 마감된 것이 아니니 서버의 말을 그대로 둔다
        const sl = slideOf(id);
        if (shut && (far || late) && !(sl && isDone(sl))) text = missed(id);
        else if (far && sl && state.deck) text = `${state.deck.indexOf(sl) + 1}번 질문: ${text}`;
      }
      if (msg.for === 'profile') profileWait = null;
      if (msg.for === 'qna' && asking && msg.once === asking.once) {
        if (shut && asking.late) text = '그사이 질문 받기가 끝나서 보내지 못했어요.';
        endAsk(false); // 쓴 글은 칸에 그대로 둔다
      }
      if (msg.for === 'vote' || (msg.for === 'qna' && !msg.once)) unlike();
      if (far || shut || !showError(msg.for, text)) toast(text, true);
      paintJoining();
      refreshSubmit();
      if (far) return;
      for (const b of mainEl.querySelectorAll('.ptile')) {
        b.disabled = false;
        b.classList.remove('picked');
      }
    } else if (msg.type === 'gone') {
      // 끊긴 사이에 발표가 끝났으면, 함께하던 사람에게는 끝난 장면(별점)을 그대로 보여 준다.
      if (msg.ended && state && state.me) return onMsg({ type: 'state', status: 'ended', title: msg.title || state.title, theme: state.theme, me: state.me, rated: 0 });
      stopped = true;
      state = null;
      dropWs();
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
    document.body.classList.toggle('kb-up', kb);
    document.body.style.setProperty('--vtop', top + 'px');
    fitQuestion(h, kb);
    // 몸통의 높이: 2x2 판·그림·보기 줄이 이 안에 맞춰 커지고 작아진다.
    const body = mainEl.querySelector('.p-body');
    if (body) root.style.setProperty('--bh', body.clientHeight + 'px');
    // 판 위아래에 놓이는 글(지금 놓을 항목, 두 축의 이름)의 높이. 판이 줄면 축 이름이 줄을 바꿀 수 있어 한 번 더 잰다.
    const now = body && body.querySelector('.xy-now');
    for (let i = 0; now && i < 2; i++) {
      root.style.setProperty('--now', now.offsetHeight + 'px');
      root.style.setProperty('--axes', [...body.querySelectorAll('.xy-axis')].reduce((sum, x) => sum + x.offsetHeight, 0) + 'px');
    }
    const num = body && body.querySelector('.read-num');
    if (num) num.style.fontSize = ([104, 88, 72, 60, 50, 42].find((px) => wordWidth(num.textContent, px) <= body.clientWidth - 32) || 34) + 'px';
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
  // 아래에 더 있으면 끝을 흐려서 알려 준다. 딱 맞게 잘린 목록은 거기서 끝난 것처럼 보이므로, 가려진 보기는 몇 개인지도 말한다(한 번 밀어 보면 사라진다).
  let moved = null; // 손으로 밀어 본 몸통
  const below = el('button', { class: 'p-below hidden', type: 'button', onpointerdown: (e) => e.preventDefault(), onclick: () => {
    const b = mainEl.querySelector('.p-body');
    if (b) b.scrollBy({ top: b.clientHeight * .8, behavior: reducedMotion() ? 'auto' : 'smooth' });
  } }, el('span'), icon('down', 18));
  function fades() {
    let n = 0;
    for (const b of mainEl.querySelectorAll('.p-body, .p-copy')) {
      const more = !b.classList.contains('ready') && b.scrollHeight - b.clientHeight - b.scrollTop > 8;
      b.classList.toggle('more', more);
      if (!more || b === moved) continue;
      const edge = b.getBoundingClientRect().bottom;
      n += Array.from(b.querySelectorAll('.opt, .rank-opt, .pt-row, .rate')).filter((x) => x.getBoundingClientRect().top + x.offsetHeight / 2 > edge).length;
    }
    below.classList.toggle('hidden', !n || root.classList.contains('kb'));
    if (!n) return;
    below.firstChild.textContent = `아래에 ${n}개 더 있어요`;
    if (below.parentNode !== mainEl) mainEl.insertBefore(below, foot && foot.parentNode === mainEl ? foot : null);
  }
  document.addEventListener('scroll', (e) => {
    const c = e.target.classList;
    if (!c || !(c.contains('p-body') || c.contains('p-copy'))) return;
    if (e.target.scrollTop > 12) moved = e.target;
    fades();
  }, { capture: true, passive: true });
  LP.onFonts(() => fit());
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
      return el('header', { class: 'p-head' }, brand(), s && s.title ? el('span', { class: 'p-sess' }, el('span', { class: 't', text: s.title }), el('span', { class: 'c', text: ` · ${fmtCode(code)}` })) : null);
    }
    const live = s.status === 'live';
    const tools = el('div', { class: 'p-tools' });
    if (live && s.started && s.deck) {
      tools.append(el('button', { class: 'icon-btn pace-map', type: 'button', 'aria-label': '질문 목록 보기', onclick: openPace }, icon('table', 24)));
    }
    qnaBtn = null;
    if (live && s.started && s.qna && s.qnaAll && (at >= (s.deck ? s.deck.length : Infinity) || cur().type !== 'qna')) {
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
    // 각자 넘기는 발표에서 시간은 발표자가 보여 주는 질문의 것이다: 다른 질문을 보는 사람에게는 재지 않는다.
    const on = !!(state && state.status === 'live' && state.started && state.deadline && state.timerMs && (!state.deck || onStage(here())));
    const changed = timerBar.classList.contains('hidden') === on;
    timerBar.classList.toggle('hidden', !on);
    if (changed) fit(); // 머리 블록의 높이가 바뀐다
    if (!on) return;
    const bar = timerBar.firstChild.firstChild;
    const num = timerBar.lastChild.firstChild;
    const unit = timerBar.lastChild.lastChild;
    const tick = () => {
      if (!state || !state.deadline) return;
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
    sceneId = '';
    field.className = 'p-field';
    field.style.removeProperty('--field');
    field.style.removeProperty('--h');
    field.style.removeProperty('--hf');
    if (full) field.dataset.full = '1';
    else delete field.dataset.full;
    const q = titleOf(sl);
    // 여러 개를 골라도 되는 것은 질문 위에서 말한다: 보기가 많으면 그 아래에 쓴 말은 화면 밖으로 밀린다
    put(clear(field), headEl(),
      el('div', { class: 'p-qwrap' },
        el('div', { class: 'p-qtop' }, el('p', { class: 'pl-kicker p-eyebrow', text: `${index + 1} / ${total} · ${kindOf(sl)}${sl.type === 'choice' && sl.config.multi ? ' · 여러 개 고를 수 있어요' : ''}` }), moreBtn(sl.id)),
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
    swapping = true;
    root.replaceChild(w, mainEl);
    swapping = false;
    mainEl = w;
    foot = footEl || null;
  }
  const copy = (...kids) => el('main', { class: 'p-copy' }, kids);
  const bodyOf = (cls, ...kids) => el('main', { class: 'p-body' + (cls ? ' ' + cls : '') }, kids);
  const heading = (kids, live) => el('h1', { class: 'p-h disp', 'aria-live': live ? 'polite' : null }, kids);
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
    const back = detour && detour.to === at;
    return el('div', { class: 'rowx nav' },
      el('button', { class: 'btn lg prev', type: 'button', disabled: at <= 0, onclick: () => move(-1) }, '이전'),
      primary || (end ? null : el('button', { class: 'btn primary lg pace-go', type: 'button', onclick: () => (back ? comeBack() : move(1)) }, back ? (detour.at >= state.deck.length ? '마무리로' : '하던 질문으로') : last ? '마무리' : '다음')));
  }
  function move(d) {
    goTo(at + d);
  }
  // 각자 넘기는 발표에서도 퀴즈는 발표자가 연다. 다른 질문을 보던 사람에게 알리고, 다녀온 뒤 하던 자리로 돌려보낸다.
  let detour = null; // {to: 퀴즈, at: 하던 질문, editing, draft}
  function comeBack() {
    const d = detour;
    detour = null;
    goTo(d.at);
    if (!d.editing) return;
    editing = true;
    draft = d.draft;
    render(true);
  }
  function paintCall() {
    const z = state && state.status === 'live' && state.started && state.me && state.deck && state.slide.type === 'quiz' ? state.slide : null;
    const to = z && (z.phase === 'ready' || z.phase === 'open') ? state.deck.findIndex((x) => x.id === z.id) : -1;
    const on = to >= 0 && to !== at && !isDone(state.deck[to]) && !sending(state.deck[to]);
    const key = on ? z.id + z.phase : '';
    if (callBar.dataset.key === key) return;
    callBar.dataset.key = key;
    const was = callBar.classList.contains('hidden');
    callBar.classList.toggle('hidden', !on);
    clear(callBar);
    if (on) {
      const left = z.phase === 'open' && state.deadline ? Math.max(0, state.deadline - (Date.now() + skew)) : 0;
      callBar.classList.toggle('timed', left > 0);
      put(callBar, left ? el('i', { class: 'left', 'aria-hidden': 'true', style: { '--from': Math.min(100, (left / state.timerMs) * 100) + '%', '--ms': left + 'ms' } }) : null,
        el('span', { class: 't', text: z.phase === 'open' ? '지금 퀴즈가 시작됐어요' : '곧 퀴즈가 시작돼요' }),
        el('button', { class: 'chip', type: 'button', onpointerdown: (e) => e.preventDefault(), onclick: () => {
          closeSheets();
          detour = { to, at, editing, draft };
          goTo(to);
        } }, '퀴즈로 가기', icon('right', 18)));
    }
    if (was === on) fit();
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
  function sendProfile(msg) {
    const w = { msg, by: route() };
    profileWait = w;
    paintJoining();
    send(msg);
    if (mode === 'ws') expectReply(() => profileWait === w);
  }
  // 누른 단추는 대답이 올 때까지 그렇다고 말한다.
  function paintJoining() {
    const b = root.querySelector('.join-form button[type=submit]');
    if (!b) return;
    b.disabled = !!profileWait;
    b.textContent = state && state.me ? (profileWait ? '바꾸는 중' : '바꾸기') : profileWait ? '들어가는 중' : '입장하기';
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
      sendProfile({ t: 'profile', nickname: name, avatar: profileDraft.avatar });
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
    profileDraft = profileLeft || freshProfile();
    profileLeft = null;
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
    const sl = here();
    if (!sl || sending(sl)) return;
    clearError(footErr);
    outbox.set(sl.id, { value, once: newOnce(), by: null });
    post(sl.id);
    refreshSubmit();
  }
  function trySubmit() {
    if (submitSpec && submitSpec.valid()) submit(submitSpec.value());
  }
  function refreshSubmit() {
    if (!submitBtn || !submitBtn.isConnected || !submitSpec) return; // 끝난 장면처럼 보내기 단추가 없는 화면
    const o = outbox.get((here() || {}).id);
    lockForm(!!o);
    submitBtn.disabled = !!o || !submitSpec.valid();
    submitBtn.textContent = !o ? submitSpec.label || '보내기' : o.by ? '보내는 중' : '연결되면 보낼게요';
    // 답을 이미 눌렀으면 넘어가는 일이 건너뛰기가 아니다.
    const skip = mainEl.querySelector('.skip');
    if (skip) skip.textContent = o ? skip.dataset.then : skip.dataset.say;
  }
  // 보낸 답을 서버가 받았다고 할 때까지 고르는 것도 쓰는 것도 잠근다: 화면에 보이는 것과 보낸 것이 달라지지 않게. 밀어서 읽는 것과 건너뛰기는 그대로 된다
  function lockForm(on) {
    mainEl.classList.toggle('held', on);
    for (const x of mainEl.querySelectorAll('.p-body > :not(.links), .p-body > .links > *')) if (!x.classList.contains('skip')) x.toggleAttribute('inert', on);
    for (const x of mainEl.querySelectorAll('.entry input, .entry textarea')) x.readOnly = on; // 자판은 내려가지 않게 둔다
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
      if (!b.isConnected) return; // 누르고 있는 사이 질문이 바뀌었다: 새 질문의 답을 건드리지 않는다
      held++;
      fn(held > 30 && big ? Math.max(1, Math.round(big / 50)) : held > 12 && big ? Math.max(1, Math.round(big / 200)) : 1);
      timer = setTimeout(again, 90);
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
        c.multi ? null : el('p', { class: 'p-hint', text: '하나만 고를 수 있어요' })), pick: btns };
    },
    quiz(sl) {
      const c = sl.config;
      if (c.mode === 'type') {
        if (typeof draft !== 'string') draft = '';
        const input = el('input', { type: 'text', class: 'word-in', maxlength: '40', placeholder: '답을 적어 주세요', value: draft, enterkeyhint: 'send', autocomplete: 'off', autocapitalize: 'off', 'aria-label': '답', oninput: (e) => {
          draft = e.target.value;
          touch();
        }, onkeydown: (e) => {
          if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return; // 229: 맥 사파리는 한글을 확정하는 Enter를 이렇게만 알린다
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
      const sent = outbox.get(sl.id);
      const btns = c.options.map((o, i) => el('button', { class: 'ptile opt' + (sent && sent.value === i ? ' picked' : ''), type: 'button', style: { '--c': col(i) }, disabled: !!sent, onclick: (e) => {
        if (Date.now() < tapFrom) return;
        btns.forEach((b) => (b.disabled = true));
        e.currentTarget.classList.add('picked');
        submit(i);
      } }, el('span', { class: 'n', text: String(i + 1) }), el('span', { class: 't', text: o })));
      footErr = el('p', { class: 'error-text p-tip hidden', role: 'alert' });
      return { body: bodyOf('tiles', el('div', { class: 'ptiles' + (enter ? ' in' : '') }, btns), footErr,
        el('p', { class: 'p-tip', text: c.scoring === 'flat' ? '누르면 바로 보내요. 한 번만 고를 수 있어요.' : '누르면 바로 보내요. 빠를수록 점수가 높아요.' })), foot: null, pick: btns };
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
          if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return; // 229: 맥 사파리는 한글을 확정하는 Enter를 이렇게만 알린다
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
          c.minLabel || c.maxLabel ? el('div', { class: 'rate-ends' }, el('span', { text: c.minLabel ? `1\u00a0· ${c.minLabel}` : '' }), el('span', { text: c.maxLabel ? `${c.maxLabel}\u00a0·\u00a0${c.max}` : '' })) : null);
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
      const reset = el('button', { class: 'link-btn', type: 'button', text: state.deck ? '다시 고르기' : '처음부터 다시 고르기', onclick: () => {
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
      // 이름은 모두 한자리에 겹쳐 두고 하나만 보인다: 긴 이름과 짧은 이름을 오가도 판이 오르내리지 않는다.
      let listed = false; // 아래 목록에서 항목을 골랐다: 다음에 누르는 자리는 그 항목의 것이다
      const names = c.items.map((it) => el('b', { text: it }));
      const now = el('div', { class: 'xy-now' + (c.items.some((it) => it.length > 16) ? ' long' : ''), role: 'status' }, el('span', { class: 'n' }), el('span', { class: 't' }, el('small'), el('span', { class: 'names' }, names)));
      const ranges = [];
      const items = c.items.map((it, i) => {
        const pos = el('small');
        const b = el('button', { class: 'xy-item', type: 'button', style: { '--c': col(i) }, onclick: () => {
          active = i;
          listed = true;
          place();
          const box = pad.closest('.p-body');
          if (!wide) box.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' }); // 목록까지 내려와 있으면 놓을 판이 보이게 올린다
        } }, el('span', { class: 'n', text: String(i + 1) }), el('span', { class: 't' }, it, pos));
        b._pos = pos;
        return b;
      });
      // 같은 자리에 놓인 점들은 옆으로 벌려 번호가 모두 보이게 한다. 가장자리에서는 안쪽으로 벌린다.
      const SIDE = 23;
      const side = (i) => {
        const [x, y] = draft[i];
        const same = draft.reduce((list, q, k) => (q && q[0] === x && q[1] === y ? [...list, k] : list), []);
        return same.indexOf(i) - (x > 8 ? same.length - 1 : x < 3 ? 0 : (same.length - 1) / 2);
      };
      const place = () => {
        dots.forEach((d, i) => {
          const p = draft[i];
          d.classList.toggle('hidden', !p);
          d.classList.toggle('cur', i === active);
          names[i].classList.toggle('on', i === active);
          if (p) {
            d.style.left = ((p[0] - 1) / 9) * 100 + '%';
            d.style.top = (1 - (p[1] - 1) / 9) * 100 + '%';
            d.style.setProperty('--side', String(side(i)));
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
        now.lastChild.firstChild.textContent = !left ? '모두 놓았어요 · 끌어서 고칠 수 있어요' : draft[active] ? '끌어서 자리를 고쳐 주세요' : `판을 눌러 놓아 주세요 · ${n - left + 1} / ${n}`;
        refreshSubmit();
      };
      const fromEvent = (e) => {
        const r = plot.getBoundingClientRect();
        const fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        const fy = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
        return [1 + Math.round(fx * 9), 1 + Math.round((1 - fy) * 9)];
      };
      let held = null; // {x, y, i, put}: 이미 놓인 점 i를 눌렀다. 끌면 그 점이 움직이고, 그냥 떼면 put일 때는 놓을 차례인 항목을 놓고 아니면 그 점을 고르기만 한다
      const put1 = (e) => {
        draft[active] = fromEvent(e);
        place();
        touch();
      };
      pad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try {
          pad.setPointerCapture(e.pointerId);
        } catch (err) { /* 무시 */ }
        const r = plot.getBoundingClientRect();
        let best = -1;
        let bestD = 30;
        draft.forEach((p, i) => {
          if (!p) return;
          const d = Math.hypot(r.left + ((p[0] - 1) / 9) * r.width + side(i) * SIDE - e.clientX, r.top + (1 - (p[1] - 1) / 9) * r.height - e.clientY);
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        });
        // 놓을 항목이 남았으면 누르기는 그 항목을 (같은 자리에라도) 놓는 것이다. 다 놓았으면 점을 누르면 고르고, 그 옆을 누르면 그리로 옮긴다.
        const put = listed || !draft[active];
        held = best >= 0 && (put || bestD < 15) ? { x: e.clientX, y: e.clientY, i: best, put } : null;
        if (held) return;
        if (best >= 0) active = best;
        put1(e);
      });
      pad.addEventListener('pointermove', (e) => {
        if (!e.buttons && e.pointerType === 'mouse') return;
        if (!pad.hasPointerCapture || !pad.hasPointerCapture(e.pointerId)) return;
        if (held) {
          if (Math.hypot(e.clientX - held.x, e.clientY - held.y) < 10) return;
          active = held.i;
          held = null;
        }
        put1(e);
      });
      pad.addEventListener('pointercancel', () => (held = null));
      pad.addEventListener('pointerup', (e) => {
        if (held && held.put) put1(e);
        else if (held) active = held.i;
        held = null;
        listed = false;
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
        if (swapping) return;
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
    const nm = (i) => el('span', { class: 'n', style: { '--c': col(i) }, text: String(i + 1) });
    const line = (marker, kids, val) => el('div', { class: 'ln' }, marker, el('span', { class: 't' }, kids), val ? el('b', { text: val }) : null);
    // 고치기는 제목 줄에 둔다: 답이 길어 카드가 접힌 곳까지 내려가도 보인다.
    const opt = (i) => c.options[i] || `${i + 1}번`;
    const many = (small, lines) => el('div', { class: 'recap col' }, el('div', { class: 'hd' }, el('small', { text: small }), link), el('div', { class: 'lines' }, lines));
    // 짧은 답 하나는 한 줄로. 긴 답은 옆의 단추에 눌리지 않게 제목 아래에서 카드 너비를 다 쓴다.
    const one = (marker, small, text) => (text.length > (link ? 12 : 30) ? many(small, line(marker, text))
      : el('div', { class: 'recap' }, marker, el('div', { class: 'tx' }, el('small', { text: small }), text), link));
    switch (sl.type) {
      case 'choice':
        if (v.length === 1) return one(nm(v[0]), '내가 고른 답', opt(v[0]));
        return many('내가 고른 답', v.map((i) => line(nm(i), opt(i))));
      case 'quiz':
        if (c.mode === 'type') return one(el('span', { class: 'n plain' }, icon('edit', 18)), '내가 쓴 답', String(v));
        return one(nm(v), '내가 고른 답', opt(v));
      case 'wordcloud': return many('내가 보낸 단어', el('div', { class: 'chips' }, v.map((t) => el('span', { class: 'chip', text: t }))));
      case 'open': return many(v.length > 1 ? `내가 쓴 의견 ${v.length}개` : '내가 쓴 의견', v.map((t) => el('p', { class: 'quote', text: t })));
      case 'scale': return many('내가 준 점수', c.items.map((it, i) => line(null, it, `${v[i]}점`))); // 문항에는 번호가 없다(큰 화면도 같다)
      case 'ranking': return many('내가 정한 순서', v.map((i, pos) => line(el('span', { class: 'n rank', text: String(pos + 1) }), c.options[i])));
      case 'points': return many('내가 나눈 점수', c.options.map((o, i) => (v[i] > 0 ? line(nm(i), o, `${v[i]}점`) : null)));
      case 'grid': return many('내가 놓은 자리', c.items.map((it, i) => line(nm(i), [it, el('small', { text: `${c.xLabel || '가로'} ${v[i][0]} · ${c.yLabel || '세로'} ${v[i][1]}` })]))); // 축 이름이 길 수 있어 옆이 아니라 아래에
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
      Viz.draw(rc, sl, sl.tally, { compact: true, empty: sl.open ? '' : '받은 응답이 없어요' });
    } catch (e) { /* 차트를 못 그려도 화면은 멈추지 않는다 */ }
  }

  // ----- 주관식 응답에 공감 투표 -----
  // 공감은 누르는 순간 켜지거나 꺼져 보인다: 느린 회선에서 아무 변화가 없어 한 번 더 누르지 않게. 서버가 같은 말을 하면 잊고,
  // 길이 바뀌면 다시 보낸다. 받아들이지 않았거나 한참 대답이 없으면 서버가 아는 대로 돌아간다
  const tapped = new Map(); // 응답이나 질문의 id → {on, msg, by: 보낸 길}
  const liked = (x) => {
    const t = tapped.get(x.id);
    if (!t) return !!x.voted;
    if (t.on === !!x.voted) tapped.delete(x.id);
    return t.on;
  };
  function like(x, msg) {
    const t = { on: !liked(x), by: route() };
    t.msg = Object.assign(msg, { id: x.id, on: t.on });
    tapped.set(x.id, t);
    setTimeout(() => tapped.get(x.id) === t && unlike(x.id), CALL_MS);
    send(t.msg);
    fillVotes();
    fillQna();
  }
  function unlike(id) {
    if (id) tapped.delete(id);
    else tapped.clear();
    fillVotes();
    fillQna();
  }
  // 목록을 새로 그려도 누르고 있던 자리에 초점을 둔다(자판으로 고르는 사람)
  function keepSpot(box, draw) {
    const spot = [...box.querySelectorAll('button')].indexOf(document.activeElement);
    draw();
    const b = spot >= 0 && box.querySelectorAll('button')[spot];
    if (b && !b.disabled) b.focus({ preventScroll: true });
  }
  function fillVotes() {
    const sl = state && state.started && state.status === 'live' ? cur() : null;
    if (voteListEl && sl && sl.entries) keepSpot(voteListEl, () => drawVotes(sl));
  }
  function drawVotes(sl) {
    const voting = sl.voting === 1;
    const on = new Set(sl.entries.filter(liked));
    const left = Math.max(0, (sl.votesLeft || 0) + sl.entries.filter((e) => e.voted).length - on.size);
    const head = voteListEl.previousElementSibling;
    if (head && head.classList.contains('vote-left')) {
      head.classList.toggle('hidden', !voting);
      head.lastChild.textContent = left > 0 ? `남은 공감 ${left}개` : '공감을 모두 썼어요';
      head.classList.toggle('done', left === 0);
    }
    clear(voteListEl);
    if (!sl.entries.length) voteListEl.append(el('p', { class: 'p-hint', text: '보여 드릴 응답이 없어요' }));
    const top = voting ? 0 : Math.max(0, ...sl.entries.map((e) => e.votes || 0));
    sl.entries.forEach((e) => {
      const canPick = voting && !e.own && (on.has(e) || left > 0); // 내 응답에는 공감할 수 없다
      const isTop = !voting && top > 0 && e.votes === top;
      voteListEl.append(el('button', { class: 'vote-item' + (on.has(e) ? ' on' : '') + (isTop ? ' top' : '') + (e.own ? ' own' : ''), type: 'button', disabled: !canPick, 'aria-pressed': on.has(e) ? 'true' : 'false',
        onclick: () => like(e, { t: 'vote', slideId: sl.id }) },
        el('span', { class: 'txt' }, isTop ? el('span', { class: 'badge ink', text: '1위' }) : null, e.own ? el('span', { class: 'badge', text: '내 응답' }) : null, el('span', { text: e.text })),
        e.own && voting ? null : el('span', { class: 'like' }, icon('thumb', 20), voting ? null : el('b', { text: String(e.votes || 0) }))));
    });
  }

  // ----- Q&A -----
  function fillQna() {
    if (qnaListEl && state && state.qna) keepSpot(qnaListEl, drawQna);
  }
  function drawQna() {
    clear(qnaListEl);
    const sl = here();
    const open = !qnaSheet && sl && sl.type === 'qna' ? sl.open : state.qnaOpen; // 슬라이드에서는 그 슬라이드가 받고 있는지, 창에서는 발표가 받고 있는지
    if (!state.qna.length) qnaListEl.append(el('p', { class: 'p-hint', text: open ? '아직 질문이 없어요. 첫 질문을 남겨 보세요' : '아직 질문이 없어요' }));
    for (const q of state.qna) {
      const waiting = q.status === 'pending' || q.status === 'hidden';
      const on = liked(q);
      const votes = q.votes + (on ? 1 : 0) - (q.voted ? 1 : 0);
      qnaListEl.append(el('div', { class: 'q-item' + (q.status === 'answered' ? ' answered' : '') },
        el('div', { class: 'txt' }, el('span', { text: q.text }),
          q.mine ? el('span', { class: 'badge', text: '내 질문' }) : null,
          q.status === 'pending' ? el('span', { class: 'badge warn', text: '승인 대기' }) : null,
          q.status === 'hidden' ? el('span', { class: 'badge gray', text: '숨겨짐' }) : null,
          q.status === 'answered' ? el('span', { class: 'badge good', text: '답변 완료' }) : null),
        // 내 질문에는 공감할 수 없다: 버튼이 아니라 받은 공감 수로 보인다.
        q.mine ? el('span', { class: 'upv own', 'aria-label': `받은 공감 ${q.votes}개` }, icon('thumb', 18), String(q.votes)) : el('button', { class: 'upv' + (on ? ' on' : ''), type: 'button', disabled: waiting, 'aria-label': `공감 ${votes}`, 'aria-pressed': on ? 'true' : 'false', onclick: () => like(q, { t: 'qna', action: 'vote' }) }, icon('thumb', 18), String(votes))));
    }
    const scope = qnaListEl.closest('.sheet') || mainEl;
    const formEl = scope.querySelector('.q-form');
    if (formEl) formEl.classList.toggle('hidden', !open);
    const closedEl = scope.querySelector('.q-closed');
    if (closedEl) closedEl.classList.toggle('hidden', !!open);
    if (askForm) askForm.paint();
  }
  // 질문 쓰는 줄: 칸과 보내기 버튼이 한 줄에 있다(키보드 위에서도 그대로).
  // go: 같은 화면에 있는 '다음' 버튼. 으뜸 버튼은 하나라서, 쓰는 글이 있을 때만 보내기가 으뜸이 된다.
  function qnaForm(go) {
    const ta = el('textarea', { maxlength: '150', rows: '1', placeholder: window.innerWidth < 340 ? '질문 적기' : '궁금한 것을 적어 주세요', enterkeyhint: 'send', 'aria-label': '질문' });
    const w = inwrap(ta, 150);
    w.classList.add('cur', 'area');
    qnaErr = el('p', { class: 'error-text hidden', role: 'alert' });
    qnaErr._input = ta;
    const ask = () => {
      if (asking) return undefined;
      const text = ta.value.trim();
      if (!text) {
        qnaErr.textContent = '질문을 적어 주세요.';
        qnaErr.classList.remove('hidden');
        ta.setAttribute('aria-invalid', 'true');
        return ta.focus();
      }
      clearError(qnaErr);
      asking = { text, once: newOnce(), by: null };
      paint();
      postAsk();
      return undefined;
    };
    const btn = el('button', { class: 'btn primary', type: 'button', onclick: ask, text: '보내기' });
    const form = el('div', { class: 'q-form' }, qnaErr, el('div', { class: 'rowx' }, w, btn));
    const paint = () => {
      ta.readOnly = !!asking;
      btn.disabled = !!asking;
      btn.textContent = asking ? '보내는 중' : '보내기';
      if (!go) return;
      const mine = !!ta.value.trim() && !form.classList.contains('hidden');
      btn.classList.toggle('primary', mine);
      go.classList.toggle('primary', !mine);
    };
    askForm = { ta, paint, wipe() {
      ta.value = '';
      ta.dispatchEvent(new Event('input'));
    } };
    ta.addEventListener('input', () => {
      keepAsk(ta.value);
      clearError(qnaErr);
      paint();
    });
    if (askText) {
      ta.value = askText;
      requestAnimationFrame(() => ta.isConnected && ta.dispatchEvent(new Event('input'))); // 글자 수와 칸의 높이는 화면에 놓인 다음에 맞춘다
    }
    paint();
    ta.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      ask();
    });
    return form;
  }
  function openQna() {
    if (qnaSheet || !state || !state.qna) return;
    qnaListEl = el('div', { class: 'q-list' });
    qnaSheet = sheet('질문하기', [qnaListEl, el('p', { class: 'q-closed p-hint hidden', text: '지금은 새 질문을 받지 않아요' })], { parent: root, foot: qnaForm(), onClose: () => {
      qnaSheet = null;
      qnaListEl = null;
      qnaErr = null;
      askForm = null;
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
      } }, el('span', { class: 'n' }, done ? icon('check', 18) : String(i + 1)), el('span', { class: 't' }, el('span', { class: 'nm', text: nameOf(x) }), el('small', { text: !ask ? kindOf(x) : done ? '답했어요' : sending(x) ? '보내는 중이에요' : x.open ? '아직 답하지 않았어요' : '마감됐어요' })));
    }));
    paceSheet = sheet('질문 목록', list, { parent: root, onClose: () => {
      paceSheet = null;
    } });
  }

  // ----- 장면들 -----
  // 긴 이름이 줄을 넘겨도 "님"이나 한 글자만 다음 줄에 남지 않게 끝의 두 글자와 묶는다(그림글자는 쪼개지 않는다).
  function hello(name) {
    const letters = window.Intl && Intl.Segmenter ? Array.from(new Intl.Segmenter('ko').segment(name), (x) => x.segment) : Array.from(name);
    const tail = letters.slice(-2).join('');
    return ['환영해요, ' + name.slice(0, name.length - tail.length), el('span', { class: 'p-tie', text: tail + ' 님' })];
  }
  function viewLobby() {
    const s = state;
    root.dataset.room = 'lobby';
    scene({ id: 'lobby', h: 50, hero: 228, mood: 1, bubble: '들어왔어요!' });
    mount(copy(heading(hello(s.me.name)), para('곧 시작해요. 앞의 큰 화면에서 내 캐릭터를 찾아보세요.'),
      el('div', { class: 'crowd-s' }, el('span', { class: 'ava-stack lobby-faces' }), el('span', { class: 'lobby-count' })),
      s.names ? el('p', { class: 'join-note warn' }, icon('alert', 18), el('span', { text: '이 발표는 이름과 응답이 함께 기록돼요.' })) : null), footWait());
    paintLobby();
  }
  function paintLobby() {
    const lc = mainEl.querySelector('.lobby-count');
    if (!lc) return;
    const n = state.joined || 1; // 지금 이어져 있는 휴대폰 수. 화면을 꺼 둔 사람은 빠져서, 함께 보이는 얼굴보다 적을 때가 있다
    // 먼저 와 있는 사람들의 캐릭터(서버가 준 만큼, 없으면 내 캐릭터 하나)
    const others = (state.faces || []).slice(0, 5);
    const faces = others.length ? others : [state.me.avatar];
    const stack = mainEl.querySelector('.lobby-faces');
    if (stack && stack.dataset.sig !== faces.join()) {
      stack.dataset.sig = faces.join();
      put(clear(stack), faces.map((code) => Avatars.el(code)));
    }
    clear(lc);
    if (n > Math.max(1, others.length)) put(lc, el('b', { text: `${fmtNum(n)}명` }), '이 함께하고 있어요');
    else lc.textContent = others.length ? '먼저 들어온 분들이에요' : '곧 다른 분들도 들어올 거예요';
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
    const z = s.score || { total: 0, rank: 0 }; // 마지막 점수와 순위는 서버가 알려 준다: 이 기기는 마지막 문제를 못 봤을 수 있다
    const quizzes = Object.keys(journal.q).length || z.total;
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
        const r = await call('POST', '/rate', { stars: starDraft });
        rating = false;
        queueMicrotask(() => onMsg(r)); // 그리다 난 오류를 보내지 못했다고 말하지 않는다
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
        quizzes && z.rank ? [`${z.rank}위`, '퀴즈 순위'] : null,
        quizzes ? [`${fmtNum(z.total)}점`, '퀴즈 점수'] : null,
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
  // 들어오지 못했다(같은 곳에서 한꺼번에 너무 많이 들어온 때 등). 까닭을 그대로 보여 주고, 한 번은 저절로 다시 해 본다.
  let againTimer = null;
  let againLeft = 20; // 저절로 다시 해 보기까지 남은 초. 0이면 이미 써 버렸다
  function viewRefused(message) {
    refused = true;
    pollNo++;
    clearTimeout(pollTimer);
    clearTimeout(retryTimer);
    clearInterval(againTimer);
    root.dataset.room = 'end';
    const hint = el('p', { class: 'p-hint' });
    const say = () => {
      hint.textContent = againLeft > 0 ? `${againLeft}초 뒤에 저절로 한 번 더 해 볼게요` : '계속 안 되면 발표자에게 알려 주세요';
    };
    say();
    scene({ id: 'refused', code: LP.HOST, bg: 'var(--scene-closed)', h: 40, hero: 170, mood: 5, bubble: '앗!', plain: true });
    mount(copy(heading('지금은 들어갈 수 없어요', true), para(message), hint),
      el('footer', { class: 'pl-foot p-foot' }, el('button', { class: 'btn primary lg', type: 'button', text: '다시 시도', onclick: retryJoin })));
    if (againLeft > 0) {
      againTimer = setInterval(() => {
        againLeft--;
        if (againLeft > 0) say();
        else retryJoin();
      }, 1000);
    }
    paintChrome();
    fit();
  }
  function retryJoin() {
    if (!refused) return;
    refused = false;
    clearInterval(againTimer);
    const b = mainEl.querySelector('.btn.primary');
    if (b) {
      b.disabled = true;
      b.textContent = '다시 해 보는 중';
    }
    // 거절은 아주 빨리 오기도 한다: 눌렀는데 아무 일도 없었던 것처럼 보이지 않게 한 박자 둔다.
    setTimeout(() => (mode === 'poll' ? poll() : kick()), 600);
  }
  // 각자 넘기는 발표에서는 내용 슬라이드를 휴대폰에서 읽는다. 큰 화면과 같은 모양으로 그린다.
  const READ_IMAGE = ['heading', 'paragraph', 'bullets', 'image'];
  function viewRead(sl, index, lastHint) {
    const c = sl.config;
    const text = (t, cls) => (t ? el('p', { class: cls || 'read-body', text: t }) : null);
    const img = c.imageId && READ_IMAGE.includes(c.layout) ? el('img', { class: 'read-img', src: '/img/' + c.imageId, alt: '이 슬라이드의 이미지', onload: fit }) : null;
    if (c.layout === 'join' || (c.layout === 'heading' && !img)) {
      // 제목과 참여 안내는 큰 화면에서처럼 진행 캐릭터가 나와서 말한다.
      const join = c.layout === 'join';
      const short = (c.body || '').length < 90; // 글이 짧으면 캐릭터가 더 크게 나온다
      scene({ id: 'read:' + sl.id, code: LP.HOST, h: short ? 50 : 40, hero: short ? 224 : 176, mood: 1, bubble: join ? '같이 해요!' : index ? '' : '시작해 볼까요?' });
      return mount(copy(el('p', { class: 'pl-kicker p-eyebrow', text: `${index + 1} / ${state.total} · ${kindOf(sl)}` }),
        join ? [heading('옆 사람도 함께할 수 있어요'), text('큰 화면의 QR을 찍거나 이 코드를 넣으면 돼요.'), el('div', { class: 'score plain' }, el('span', { text: fmtCode(code) }))]
          : [titleOf(sl) ? heading(titleOf(sl)) : null, text(c.body)], lastHint), footWait());
    }
    questionField(sl, index, state.total);
    const lines = (c.body || '').split('\n').map((x) => x.trim().replace(/^[-•·*]\s*/, '')).filter(Boolean);
    const quote = c.body || sl.question || '';
    return mount(c.layout === 'number' ? bodyOf('read mid', el('b', { class: 'read-num disp', text: c.big || '0' }), text(c.body), lastHint)
      : c.layout === 'quote' ? bodyOf('read mid', el('blockquote', { class: 'read-quote disp' + (quote.length > 90 ? ' xl' : quote.length > 40 ? ' l' : ''), text: quote }), text(c.author && '— ' + c.author, 'read-by'), lastHint)
        : bodyOf('read', img, c.layout !== 'bullets' ? text(c.body, c.layout === 'image' && img ? 'read-cap' : '')
          : el('ul', { class: 'read-list' }, lines.map((x, i) => el('li', { style: { '--c': col(i) } }, el('i', { class: 'n', text: String(i + 1) }), el('span', { text: x })))), lastHint), footWait());
  }

  function viewFinish() {
    const s = state;
    const asks = s.deck.filter(asksAnswer);
    const done = asks.filter(isDone).length;
    const held = asks.filter((x) => !isDone(x) && sending(x)).length; // 눌렀지만 아직 닿지 않은 답
    const skipped = s.deck.map((x, i) => [x, i]).filter(([x]) => asksAnswer(x) && !isDone(x) && !sending(x) && x.open);
    const all = done === asks.length;
    const quizLater = asks.some((x) => x.type === 'quiz' && x.phase === 'wait' && !isDone(x));
    root.dataset.room = 'end';
    scene({ id: 'finish', h: 40, hero: 180, mood: all ? 6 : 1, bubble: all ? '다 했어요!' : skipped.length ? '거의 다 왔어요' : '수고했어요!', conf: all ? CF.sent : null, n: 14 });
    mount(copy(heading(all ? '모두 답했어요!' : '끝까지 왔어요', true),
      para(`질문 ${asks.length}개 중 ${done}개에 답했어요.${held ? ` 보낸 답 ${held}개는 연결되면 바로 들어가요.` : ''}${skipped.length ? ' 건너뛴 질문은 지금 답할 수 있어요.' : all ? ' 함께해 주셔서 고마워요.' : ''}${quizLater ? ' 퀴즈는 시작하면 알려 드릴게요.' : ''}`),
      skipped.length ? el('div', { class: 'pace-list' }, skipped.map(([x, i]) => el('button', { class: 'pace-item', type: 'button', onclick: () => goTo(i) }, el('span', { class: 'n', text: String(i + 1) }), el('span', { class: 't' }, el('span', { class: 'nm', text: nameOf(x) }), el('small', { text: '아직 답하지 않았어요' }))))) : null),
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
    const list = sl.type === 'choice' || sl.type === 'quiz' ? correctOf(c) : [];
    const gain = sl.type === 'quiz' ? (journal.q[sl.id] || {}).g : 0;
    const see = onStage(sl) ? '큰 화면에서 결과를 함께 봐요.' : gain ? `${fmtNum(gain)}점을 얻었어요.` : '';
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
      kids = [pin ? null : chip('good', 'check', `정답 · ${answer}`), heading('맞혔어요!', true), pin || !(near || see) ? null : para(near || see), map, legend, card, pin ? null : recapOf(sl)];
    } else if (did) {
      sceneOf({ bg: 'var(--scene-wrong)', mood: 5, bubble: '아깝다!', left: true, act: 'tilt' });
      const mineText = sl.type === 'number' ? unit(v) : sl.type === 'choice' ? v.map((i) => c.options[i]).join(', ') : sl.type === 'quiz' ? quizText(sl) : '';
      kids = [pin ? null : chip('bad', 'x', `내 답 · ${mineText}`), heading('아쉬워요', true), pin || !see ? null : para(see), map, legend, pin ? null : answerRow(), card, sl.type === 'choice' && v.length > 1 ? recapOf(sl) : null];
    } else {
      sceneOf({ bg: 'var(--scene-closed)', mood: 0, bubble: '정답은요?' });
      const short = !pin && answer.length <= 14;
      kids = [heading(pin ? '정답은 여기예요' : short ? `정답은 ${isWord(answer)}` : '정답이 나왔어요', true), pin ? null : para(short && near ? near : '이번에는 답을 보내지 않았어요.'), map, legend, short || pin ? null : answerRow(), card];
    }
    mount(copy(where(), kids, lastHint), footWait());
    return drawResult(sl);
  }
  const fix6 = (v) => Math.round(v * 1e6) / 1e6;
  // 퀴즈의 정답과 내 답을 글로. 직접 적는 퀴즈의 정답은 여러 표기를 한 줄로 잇는다.
  // 입력형 퀴즈는 맨 앞의 답만 말한다: 뒤의 것은 '2001년'처럼 같은 답을 달리 적은 것이다
  const correctOf = (c) => (c.mode === 'type' ? (c.answers || []).slice(0, 1) : (c.correct || []).map((i) => c.options[i]));
  const quizText = (sl) => (sl.config.mode === 'type' ? String(sl.mine) : sl.config.options[sl.mine]);
  // 지나간 퀴즈를 내가 맞혔는지: 그때 본 결과가 있으면 그것을, 없으면 정답과 견주어 본다(서버와 같은 규칙으로 글을 다듬는다).
  function quizRight(sl) {
    const seen = journal.q[sl.id];
    if (!isDone(sl)) return null;
    if (seen) return seen.r;
    if (sl.config.mode !== 'type') return (sl.config.correct || []).includes(sl.mine);
    const plain = (t) => String(t).normalize('NFKC').toLowerCase().replace(/[\s.,!?'"·\-_/()[\]{}~]/g, '');
    return (sl.config.answers || []).some((t) => plain(t) === plain(sl.mine));
  }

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
    // 질문 창을 열어 둔 채 Q&A 슬라이드가 나왔다: 같은 목록과 칸이 화면에 있으니 창은 접고, 쓰던 글은 거기서 이어 쓴다
    const asks = sl.type === 'qna' && qnaSheet && isText(document.activeElement) && qnaSheet.el.contains(document.activeElement);
    if (sl.type === 'qna' && qnaSheet) qnaSheet.close();
    if (!qnaSheet) {
      qnaListEl = null;
      askForm = null;
    }
    const lastHint = last ? el('p', { class: 'p-hint', text: asksAnswer(sl) ? '마지막 질문이에요' : '마지막 슬라이드예요' }) : null;
    // 장면에서는 몇 번째 무슨 질문인지 보이지 않게 적어 둔다(화면 읽기와 시험용).
    const where = () => el('p', { class: 'pl-kicker sr-only', text: `${index + 1} / ${s.total} · ${(TYPES[sl.type] || {}).name || ''}` });
    const redo = (label) => ({ label, fn: () => {
      editing = true;
      draft = loadDraft(sl, true); // 쓰다가 만 글이 있으면 이어서 쓴다
      if (emptyDraft(draft)) draft = null;
      else dirty = true;
      render(true);
    } });

    if (sl.type === 'content') {
      if (pace) return viewRead(sl, index, lastHint);
      scene({ id: 'content:' + sl.id, h: 42, hero: 184, mood: 0, bubble: '저기 봐요!' });
      const now = nameOf(sl);
      return mount(copy(where(), heading('큰 화면을 봐 주세요', true), para('다음 질문이 열리면 여기에 바로 나타나요.'),
        now === kindOf(sl) ? null : el('div', { class: 'recap' }, el('span', { class: 'n plain' }, icon('note', 18)), el('div', { class: 'tx' }, el('small', { text: `지금 화면 · ${index + 1} / ${s.total}` }), el('span', { class: 'nm', text: now })))), footWait());
    }

    if (sl.type === 'qna') {
      questionField(sl, index, s.total);
      qnaListEl = el('div', { class: 'q-list' });
      const nav = pace ? paceRow() : null;
      const form = qnaForm(nav && nav.lastChild);
      mount(bodyOf('', qnaListEl, el('p', { class: 'q-closed p-hint hidden', text: '지금은 새 질문을 받지 않아요' }), lastHint),
        el('footer', { class: 'pl-foot p-foot ask' + (pace ? ' pace' : '') }, form, nav));
      fillQna();
      if (asks) askForm.ta.focus({ preventScroll: true });
      return undefined;
    }

    if (sl.type === 'quiz' && sl.phase === 'wait' && !answered) {
      // 각자 넘기는 발표에서는 발표자가 이 퀴즈를 보여 주기 전까지 한참일 수 있다: 기다리게 하지 않는다.
      const far = pace && !onStage(sl);
      scene({ id: 'qwait:' + sl.id, h: 42, hero: 184, mood: far ? 0 : 4, bubble: far ? '이따 만나요!' : '두근두근!' });
      return mount(copy(el('p', { class: 'pl-kicker p-eyebrow', text: `${index + 1} / ${s.total} · ${TYPES.quiz.name}` }), heading(far ? '발표자가 시작하면 열려요' : '곧 문제가 시작돼요', true),
        para(far ? (last ? '시작하면 여기에 바로 나타나요.' : '먼저 다음 질문에 답해도 돼요. 시작하면 알려 드릴게요.') : c.scoring === 'flat' ? '맞히면 1,000점이에요. 문제가 열리면 보기가 여기에 나타나요.' : '빨리 맞힐수록 점수가 높아요. 문제가 열리면 보기가 여기에 나타나요.')), footWait());
    }

    if (sl.type === 'quiz' && (sl.phase === 'wait' || sl.phase === 'ready') && answered) {
      // 답한 뒤에 발표자가 문제를 멈추고 다른 슬라이드에 다녀왔다. 답은 서버에 있고, 다시 열려도 처음 답으로 채점한다
      scene({ id: 'sent:' + sl.id, h: 44, hero: 196, mood: 3, bubble: '보냈어요!', conf: CF.sent });
      return mount(copy(where(), heading('내 답은 받아 뒀어요', true),
        para(pace && !onStage(sl) ? '발표자가 정답을 보여 주면 여기에 나와요.' : '문제가 다시 열려도 처음 보낸 답으로 채점해요.'), recapOf(sl), lastHint), footWait());
    }
    if (sl.type === 'quiz' && sl.phase === 'ready') return viewReady(sl, index);
    if (sl.shown) return viewAnswer(sl, where, resultCard(sl), lastHint);
    // 발표자가 이미 지나간 퀴즈: 점수와 순위는 지금 화면의 것이 아니므로 정답만 보여 준다.
    if (sl.type === 'quiz' && sl.phase === 'result' && !(s.quiz && onStage(sl))) return viewAnswer(Object.assign({}, sl, { right: quizRight(sl) }), where, null, lastHint);

    if (sl.type === 'quiz' && (sl.phase === 'result' || sl.phase === 'board') && s.quiz) {
      const z = s.quiz;
      const correctText = correctOf(c).join(', ');
      const mineText = answered ? quizText(sl) : '';
      // 점수가 하나도 없으면 순위를 매기지 않는다(0점 1위는 뜻이 없다).
      const rank = z.rank && z.total > 0 ? z.rank : 0;
      const peopleStat = [`${fmtNum(z.players)}명`, '참가자'];
      // 마지막 문제의 정답 장면에서는 순위를 말하지 않는다: 그것이 곧 최종 순위라서 시상대보다 먼저 알게 된다
      const rankStat = z.last && sl.phase === 'result' ? null : rank ? [`${rank}위`, '지금 순위'] : ['–', '지금 순위'];
      const answerCard = correctText ? el('div', { class: 'recap', style: { '--c': 'var(--good-fill)' } }, el('span', { class: 'n' }, icon('check', 18)), el('div', { class: 'tx' }, el('small', { text: '정답' }), correctText)) : null;
      if (z.late && !z.final) {
        // 정답이 나온 뒤에 들어온 사람: 답할 틈이 없었으니 시간이 다 됐다고 하지 않는다.
        scene({ id: 'hello:' + sl.id, code: LP.HOST, h: 42, hero: 184, mood: 1, bubble: '어서 오세요!' });
        return mount(copy(where(), heading(z.last ? '곧 최종 순위가 나와요' : '다음 문제부터 함께해요', true),
          para(z.last ? '마지막 문제까지 모두 끝났어요. 큰 화면을 함께 봐요.' : sl.phase === 'board' ? '지금은 큰 화면에 순위표가 나와 있어요.' : '이번 문제는 방금 정답이 나왔어요.'), sl.phase === 'board' ? null : answerCard), footWait());
      }
      if (sl.phase === 'board') {
        if (z.final && Date.now() < hushTill) {
          scene({ id: 'hush:' + sl.id, bg: 'var(--scene-final)', h: 46, hero: 176, mood: 4, bubble: '두근두근!', act: 'hop' });
          return mount(copy(where(), heading('큰 화면에서 순위를 발표하고 있어요', true), para('내 순위는 곧 여기에 나와요.')), footWait());
        }
        if (z.final) {
          // 서버가 요약을 주면 그것을 쓰고(맞힌 문제 / 평균 시간 / 최고 점수), 없으면 이 기기가 본 것만으로 센다
          const seen = Object.keys(journal.q).length;
          const rights = z.quizzes ? z.rights : Object.values(journal.q).filter((x) => x.r).length;
          const best = z.quizzes ? z.best : Math.max(0, ...Object.values(journal.q).map((x) => x.g || 0));
          scene({ id: 'final:' + sl.id, bg: 'var(--scene-final)', h: 46, hero: 176, mood: 3, crown: rank > 0 && rank <= 3, rank: rank || null, conf: rank > 0 && rank <= 3 ? CF.final : null, n: 18, act: 'jump' });
          return mount(copy(where(), el('p', { class: 'p-eyebrow', text: `퀴즈${z.quizzes ? ` ${fmtNum(z.quizzes)}문제` : ''} · ${fmtNum(z.players)}명 참여` }),
            heading(rank ? `최종 ${rank}위예요${rank <= 3 ? '!' : ''}` : '퀴즈가 끝났어요', true),
            z.late ? para('큰 화면에서 최종 순위를 함께 봐요.') : el('div', { class: 'score plain' }, el('span', { text: `${fmtNum(z.total)}점` })),
            z.late ? null : statsRow(z.quizzes ? [[`${rights} / ${z.quizzes}`, '맞힌 문제'], rights && z.avgMs ? [`${secText(z.avgMs)}초`, '평균 시간'] : [`${fmtNum(z.players)}명`, '참가자'], best ? [`${fmtNum(best)}점`, '최고 점수'] : null]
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
          statsRow([rankStat, [`+${fmtNum(z.got)}점`, '이번 문제'], peopleStat])), footWait());
      }
      if (z.right) {
        const first = !celebrated.has('right:' + sl.id);
        scene({ id: 'right:' + sl.id, bg: 'var(--scene-right)', h: 40, hero: 180, mood: 6, bubble: '앗싸!', conf: CF.right, n: 16, act: 'jump' });
        const num = el('span', { text: first ? '+0점' : `+${fmtNum(z.got)}점` });
        mount(copy(where(), el('span', { class: 'chip good' }, icon('check', 18), el('span', { class: 't', text: `정답 · ${c.mode === 'type' && mineText ? mineText : correctText}` })),
          heading('맞혔어요!', true), el('div', { class: 'score' + (first ? ' stamp' : '') }, num),
          statsRow([rankStat || peopleStat, [`${fmtNum(z.total)}점`, '내 점수'], z.ms ? [`${secText(z.ms)}초`, '걸린 시간'] : rankStat ? peopleStat : null])), footWait());
        if (first) setTimeout(() => rollNumber(num, z.got, { from: 0, format: (n) => `+${fmtNum(n)}점` }), 320);
        return undefined;
      }
      scene({ id: 'wrong:' + sl.id, bg: 'var(--scene-wrong)', h: 40, hero: 180, mood: z.answered ? 5 : 4, bubble: z.answered ? '아깝다!' : '앗, 시간!', left: true, act: z.answered ? 'tilt' : '' });
      return mount(copy(where(), z.answered ? el('span', { class: 'chip bad' }, icon('x', 18), el('span', { class: 't', text: `내 답 · ${mineText}` })) : el('span', { class: 'chip ink' }, icon('clock', 18), '답하지 못했어요'),
        heading(z.answered ? '아쉬워요' : '답할 시간이 끝났어요', true), para(z.last ? '곧 최종 순위가 나와요.' : '다음 문제에서 만회할 수 있어요.'),
        answerCard,
        statsRow([rankStat || peopleStat, [`${fmtNum(z.total)}점`, '내 점수'], ['+0점', '이번 문제']])), footWait());
    }

    if (sl.type === 'open' && sl.voting) {
      // 공감 투표: 서로의 응답을 보고 마음에 드는 것에 공감을 준다.
      questionField(sl, index, s.total);
      voteListEl = el('div', { class: 'vote-list' });
      mount(bodyOf('', dirty && !emptyDraft(draft) ? el('p', { class: 'p-hint first lost' }, icon('alert', 18), el('span', { text: '쓰던 답을 보내기 전에 투표가 시작됐어요' })) : null,
        el('p', { class: 'p-hint first', text: sl.voting === 1 ? '마음에 드는 응답을 눌러 공감해 주세요. 다시 누르면 취소돼요' : '투표가 끝났어요. 공감을 많이 받은 순서예요' }),
        el('div', { class: 'vote-left' }, icon('thumb', 18), el('span')), voteListEl, lastHint), sl.voting === 1 && !pace ? null : footWait());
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
        const say = last ? '답하지 않고 마무리 보기' : '이 질문 건너뛰기';
        const skip = el('button', { class: 'link-btn skip', type: 'button', text: say, data: { say, then: last ? '그동안 마무리 보기' : '그동안 다음 질문 보기' }, onclick: () => move(1) });
        const hint = footEl && footEl.classList.contains('entry') ? footEl.querySelector('.p-hint') : null;
        const beside = f.body.querySelector(':scope > .link-btn');
        if (hint) hint.after(skip);
        else f.body.append(beside ? el('div', { class: 'links' }, beside, skip) : skip);
      }
      mount(f.body, footEl);
      pickList = f.pick || null;
      refreshSubmit();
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
    const sl = here();
    root.classList.toggle('paced', !!s.deck);
    // 입장 화면에서는 이름을 쓰는 동안 다른 소식이 와도 다시 그리지 않는다. 각자 넘기는 발표에서는 발표자 쪽에서만 바뀐 것(퀴즈 점수)으로
    // 다시 그리지 않는다: 그리면 쓰던 칸이 새것이 되어 자판이 내려간다.
    const key = live && !s.me ? ['join', s.names ? 1 : 0, s.theme, s.title].join('|') : [s.status, s.started, s.me ? s.me.avatar + s.me.name : 0, sl ? sl.id : '', sl ? sl.phase : '', sl ? sl.open : '', sl && sl.shown ? `s${sl.right}` : '', sl ? JSON.stringify(sl.mine) : '', sl && sl.tally ? 1 : 0, sl ? sl.voting || 0 : 0, editing,
      s.quiz && (!s.deck || onStage(sl)) ? `${s.quiz.got}/${s.quiz.rank}/${s.quiz.final}/${s.quiz.total}${Date.now() < hushTill ? 'hush' : ''}` : '', at, s.rated || 0, s.names ? 1 : 0, s.theme, (s.reactions || []).join(''),
      finish ? s.deck.map((x) => (isDone(x) ? 1 : sending(x) ? 2 : 0)).join('') : ''].join('|');
    if (!force && key === lastKey) {
      // 같은 화면이면 바뀌는 부분만 고친다.
      renderTimer();
      paintCall();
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
    paintCall();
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
  // WebSocket이 막혀 있던 탭은 HTTPS로 바로 시작하고, 그사이 길이 열렸는지 함께 확인한다.
  if (POLL_ONLY || blocked.get()) startPolling();
  connectWs();
  setTimeout(() => {
    const p = mainEl.querySelector('.loading p');
    if (p && !state) p.textContent = '연결이 잘 안 되고 있어요. 인터넷 연결을 확인해 주세요.';
  }, 9000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && wake());
  window.addEventListener('pageshow', (e) => e.persisted && wake());
  window.addEventListener('online', () => {
    if (mode === 'ws' && !refused) kick();
    else wake();
  });
  window.addEventListener('offline', () => {
    if (!stopped && state) setOnline(false);
  });
})();
