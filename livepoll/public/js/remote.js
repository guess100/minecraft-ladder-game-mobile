'use strict';
// 휴대폰 리모컨. 한 손 엄지로, 청중을 보면서 쓴다.
// 위에서 아래로: 머리(자료 이름 · 접속 인원 · 더 보기) → 지금 슬라이드 축소판 → 어디쯤인지 → 응답 수 → 메모와 승인할 질문
//   → 이 슬라이드의 한 걸음(정답 공개 · 공감 투표) → 도구 네 칸 → 이전 | 다음. 다음 버튼은 늘 화면 맨 아래 같은 자리에 있다.
// 슬라이드 목록 · 타이머 · 질문 관리 · 결과 자세히 · 더 보기는 아래에서 올라오는 시트(LP.sheet)로 연다.
// 발표 화면의 QR(k=연결 코드)로 열면 로그인 없이 이 기기가 리모컨이 된다. 코드는 한 번만 쓸 수 있고, 연결은 새로 고쳐도 남는다.
(async function () {
  const { $, el, put, clear, api, toast, qs, fmtCode, fmtNum, icon, typeTile, TYPES, sheet } = LP;
  const sid = qs('s');
  if (!sid) {
    location.replace('/app');
    return;
  }
  const SID = encodeURIComponent(sid);
  const root = $('#root');
  root.className = 'rm phone';
  root.dataset.room = 'lobby';
  const face = (mood) => Avatars.face(Avatars.withMood(LP.HOST, mood), 'rm-scene-face');
  // 리모컨을 쓸 수 없는 순간마다 한 장면: 캐릭터 + 무슨 일인지 + 어떻게 하면 되는지 + 버튼은 많아야 하나
  function scene(o) {
    root.classList.add('is-scene');
    put(clear(root), el('div', { class: 'rm-scene', role: o.alert ? 'alert' : 'status' }, face(o.mood === undefined ? 1 : o.mood),
      el('h1', { text: o.title }), o.text ? el('p', { text: o.text }) : null,
      o.steps ? el('ol', { class: 'rm-steps' }, o.steps.map((s) => el('li', { text: s }))) : null, o.action || null));
  }
  // 브라우저의 주소 줄과 화면 밖 여백도 발표의 색을 따른다(나이트에서 위아래만 환하게 남지 않게)
  const themeMeta = document.querySelector('meta[name=theme-color]');
  function paintFrame() {
    const top = root.appendChild(el('div', { class: 'rm-top', hidden: '' })); // 위쪽 묶음의 색은 바뀌는 중일 수 있으니, 도착할 색을 따로 풀어서 읽는다
    const room = root.classList.contains('is-scene') ? '' : getComputedStyle(top).backgroundColor;
    top.remove();
    const paper = getComputedStyle(root).backgroundColor;
    document.body.style.background = paper;
    themeMeta.content = !room || /, 0\)$/.test(room) ? paper : room;
  }
  const loginLink = (label) => el('a', { class: 'btn', href: '/login?next=' + encodeURIComponent('/remote?s=' + SID), text: label || '로그인해서 쓰기' });
  const HOW = ['큰 화면 아래쪽 도구 막대에서 더\u00a0보기를 눌러요', '휴대폰 리모컨 연결을 골라 QR을 띄워요', '이 휴대폰 카메라로 QR을 찍어요'];
  const doneScene = (isRemote) => scene(isRemote ? { mood: 6, title: '발표가 끝났어요', text: '수고하셨어요. 결과는 발표자 PC에서 볼 수 있어요.' }
    : { mood: 6, title: '발표가 끝났어요', text: '수고하셨어요. 참가자 응답은 결과에서 볼 수 있어요.', action: el('a', { class: 'btn primary lg', href: '/results?s=' + SID, text: '결과 보기' }) });

  // ---------- 연결: QR(한 번 쓰는 코드) → 저장해 둔 연결 → 로그인 ----------
  const STORE = 'lp-remote-' + sid;
  const store = {
    get: () => { try { return localStorage.getItem(STORE); } catch (e) { return null; } },
    set: (v) => { try { localStorage.setItem(STORE, v); } catch (e) { /* 저장 못 해도 이 화면에서는 쓸 수 있다 */ } },
    drop: () => { try { localStorage.removeItem(STORE); } catch (e) { /* 무시 */ } },
  };
  let remote = null; // {headers, auth:false} 연결된 리모컨일 때. 로그인해서 쓰면 null.
  const asRemote = (token) => ({ headers: { 'x-remote-token': token }, auth: false });
  let saved = store.get();
  const key = qs('k');
  // 이 리모컨으로 발표가 끝나는 것을 봤다면, 다시 열었을 때도 그렇게 말해 준다(연결하라고 하지 않는다). 'ended:테마'로 적어 두어 색도 그대로다
  if (/^ended/.test(saved || '')) {
    if (!key) {
      document.body.classList.add('theme-' + LP.themeOf(saved.slice(6)));
      doneScene(true);
      paintFrame();
      return;
    }
    saved = null;
  }
  put(root, LP.loading(key ? '리모컨을 연결하는 중이에요' : '발표를 불러오는 중이에요'));
  if (key) {
    try {
      const r = await api('POST', `/api/host/sessions/${SID}/pair`, { key }, { auth: false });
      store.set(r.token);
      remote = asRemote(r.token);
      history.replaceState(null, '', '/remote?s=' + SID); // 쓴 코드는 주소에서 지운다
    } catch (e) {
      if (saved) remote = asRemote(saved); // 이미 연결한 기기에서 같은 QR을 다시 찍었다
      else {
        scene({ mood: 5, alert: true, title: '리모컨을 연결하지 못했어요', text: e.message, steps: e.status === 403 || e.status === 404 ? HOW : null, action: loginLink() });
        return;
      }
    }
  } else if (saved) {
    // 전에 연결한 기기: 연결이 아직 살아 있는지 확인한다. 끊겼을 때만 지운다(전파가 잠깐 나쁜 것은 끊긴 것이 아니다).
    try {
      await api('GET', `/api/host/sessions/${SID}/view?peek=1&pk=x`, undefined, asRemote(saved));
      remote = asRemote(saved);
    } catch (e) {
      if (e.status === 401 || e.status === 404) store.drop();
      else remote = asRemote(saved);
    }
  }
  if (!remote) {
    // 연결한 적이 없는 기기: 로그인했으면 그대로 쓰고, 아니면 연결하는 법을 알려 준다(로그인 창으로 바로 보내지 않는다).
    try {
      await api('GET', '/api/me', undefined, { auth: false });
    } catch (e) {
      scene(saved ? { mood: 5, title: '리모컨 연결이 끊겼어요', text: '발표가 끝났거나, 큰 화면에서 새 QR을 만들어 앞서 한 연결이 끊겼어요. 다시 연결해 주세요.', steps: HOW, action: loginLink() }
        : { mood: 1, title: '리모컨을 연결해 주세요', text: '큰 화면에서 QR을 찍으면 로그인 없이 바로 열려요.', steps: HOW, action: loginLink() });
      return;
    }
  }

  // ---------- 화면 뼈대 ----------
  const POLL = ['choice', 'wordcloud', 'open', 'scale', 'ranking', 'points', 'grid', 'pin', 'number'];
  // 정답을 보여 주는 동안(다시 받으려면 정답을 가린다)과 공감 투표까지 끝난 뒤에는 더 받을 것이 없다: 마감된 것으로 보인다.
  // 투표까지 끝난 뒤에 마감을 풀면 투표를 물리고 응답을 받던 때로 돌아간다
  const inAnswer = (v) => v.started && POLL.includes(v.slide.type) && !v.votable && !!v.slide.config.hasCorrect && !!v.shown;
  const isShut = (v) => (v.voting ? v.voting === 2 : !!v.closed) || inAnswer(v);
  const canTime = (v) => v.started && POLL.includes(v.slide.type) && v.voting !== 2 && !inAnswer(v);
  const TIMES = [[10, '10초'], [30, '30초'], [60, '1분'], [120, '2분'], [300, '5분']];
  const nameOf = (t) => (t.type === 'quiz' && t.config && t.config.mode === 'type' ? '퀴즈 · 직접 입력' : (TYPES[t.type] || TYPES.content).name);
  // 제목이 없는 내용 슬라이드는 거기 적힌 글로 부른다. 내용은 지금 슬라이드의 것만 오므로 목록의 다른 장은 유형 이름으로 부른다
  const wordsOf = (c) => (c.layout === 'join' ? '참여 안내' : (c.layout === 'number' && c.big) || (c.body || '').split('\n')[0].trim());
  const titleOf = (t) => t.question || (t.type === 'content' && t.config && wordsOf(t.config)) || nameOf(t);

  const hTitle = el('b', { class: 'rm-title' });
  const hSub = el('span', { class: 'rm-sub' });
  const hLive = el('span', { class: 'badge live' });
  const btnMore = el('button', { class: 'icon-btn', type: 'button', 'aria-label': '더 보기', 'aria-haspopup': 'dialog' }, icon('more'));
  const alertBar = el('div', { class: 'rm-alert hidden', role: 'status' });
  const stage = el('div', { class: 'stage mini' });
  const miniWrap = el('div', { class: 'mini-wrap', 'aria-hidden': 'true' }, stage);
  const coverTag = el('span', { class: 'rm-covertag hidden' });
  const cover = el('button', { class: 'cover rm-cover', type: 'button', 'aria-label': '지금 결과 자세히 보기' }, miniWrap, coverTag);
  const mTitle = el('b');
  const mSub = el('span');
  const btnList = el('button', { class: 'tool rm-meta', type: 'button', 'aria-haspopup': 'dialog' }, mTitle, el('span', { class: 'rm-where' }, mSub, icon('down', 16)));
  const meterFill = el('i');
  const meterTrack = el('div', { class: 'tr' }, meterFill);
  const meterText = el('span');
  const meter = el('div', { class: 'rm-meter' }, meterTrack, meterText);
  const desk = el('div', { class: 'rm-desk' });
  // 누르는 것은 한 번만 만들고 그 자리에서 고친다: 응답이 들어올 때마다 새로 만들면 누르는 도중에 버튼이 바뀌어 눌림을 놓친다.
  const setIcon = (btn, name, size) => {
    if (btn.dataset.ic === name) return;
    btn.dataset.ic = name;
    btn.replaceChild(icon(name, size || 22), btn.firstChild);
  };
  const makeTool = (fn, o) => {
    const label = el('span');
    const cnt = el('span', { class: 'cnt hidden' });
    const btn = el('button', { class: 'rm-tool', type: 'button', 'aria-haspopup': o && o.sheet ? 'dialog' : null, onclick: fn }, el('span', { class: 'ic' }), label, cnt);
    // st: {ic, label, on, off, toggle, count, hot}
    btn.set = (st) => {
      setIcon(btn, st.ic);
      if (st.label !== undefined && label.textContent !== st.label) label.textContent = st.label;
      btn.classList.toggle('on', !!st.on);
      btn.disabled = !!st.off;
      if (st.toggle) btn.setAttribute('aria-pressed', st.on ? 'true' : 'false');
      cnt.classList.toggle('hidden', !st.count);
      cnt.classList.toggle('hot', !!st.hot);
      if (st.count) cnt.textContent = fmtNum(st.count);
    };
    btn.label = label;
    return btn;
  };
  const stepLabel = el('span');
  const stepBtn = el('button', { class: 'btn block', type: 'button' }, el('span', { class: 'ic' }), stepLabel);
  const step = el('div', { class: 'rm-step hidden' }, stepBtn);
  // 켜고 끄는 일은 누를 때 보이던 글대로 "켜라/꺼라"로 보낸다: 두 번 눌리거나 반응이 늦어 한 번 더 눌러도 제자리로 돌아오지 않는다.
  // 방금 글이 바뀐 줄 모르고 누른 것(큰 화면에서 막 바꿨다)도 흘려보낸다. 어느 슬라이드의 것인지(slide)도 함께 보낸다
  const FLIPS = { hide: (v) => v.hidden, close: (v) => v.closed + '|' + v.voting, reveal: (v) => v.shown + '|' + v.voting };
  const flipped = {}; // 저마다 마지막으로 바뀐 때
  const flip = (kind, want) => () => {
    if (!view || Date.now() - (flipped[kind] || 0) < TWICE_MS) return undefined;
    return command(kind, (v) => ({ on: want(v), slide: v.slide.id }));
  };
  const addTime = (seconds) => command('timer', (v) => ({ seconds, slide: v.slide.id })); // 0이면 끈다
  const tResult = makeTool(flip('hide', (v) => !v.hidden));
  const tClose = makeTool(flip('close', (v) => !isShut(v)));
  const tTimer = makeTool(() => openTimer(), { sheet: true });
  const tQna = makeTool(() => openQna(), { sheet: true });
  const tools = el('div', { class: 'rm-tools' }, tResult, tClose, tTimer, tQna);
  const btnPrev = el('button', { class: 'btn rm-prev', type: 'button', 'aria-label': '이전 슬라이드' }, icon('left', 22), el('small', { text: '이전' }));
  const nextLabel = el('span');
  const nextHint = el('small');
  const btnNext = el('button', { class: 'btn primary', id: 'rm-next', type: 'button' }, nextLabel, nextHint);
  function mount() {
    root.classList.remove('is-scene');
    put(clear(root),
      el('div', { class: 'rm-top' },
        el('header', { class: 'rm-head' }, el('div', { class: 'rm-id' }, hTitle, hSub), hLive, btnMore),
        alertBar, cover, btnList, meter),
      desk, step, tools, el('div', { class: 'rm-nav' }, btnPrev, btnNext));
    LP.fitMini(miniWrap);
  }

  // ---------- 상태 ----------
  let view = null;
  let version = '';
  let pk = 'x';
  let people = [];
  let offline = 0; // 잇달아 실패한 횟수
  let skew = 0; // 서버 시계 - 이 기기 시계
  let ended = false;
  const TWICE_MS = 350; // 이보다 빨리 거듭된 '다음'은 한 번 누른 것으로 본다
  const SKIP_MS = 1500; // 이 안에 이어 누르면 장을 잇달아 넘기는 중이다: 앞서 누른 것이 이제야 바뀌었더라도 막지 않는다
  const RETRY_MS = 700; // 이보다 늦게 다시 눌렀는데 앞서 누른 것의 답이 아직 없으면, 반응이 없어 한 번 더 누른 것이다
  const WAIT_MS = 6000; // 답이 오지 않는 요청은 이만큼만 기다린다
  const open = { peek: null, qna: null, timer: null, slides: null }; // 열려 있는 시트(새 상태가 오면 그 안도 고친다)

  const spot = (v) => `${v.started}|${v.index}|${v.slide.type === 'quiz' ? v.phase : ''}`;
  // 장면이 바뀐 뒤 '다음'을 받지 않는 동안. 발표자는 큰 화면을 보며 누르는데 큰 화면은 길게는 1초 늦게 따라온다: 퀴즈가 나왔거나 정답이
  // 공개됐을 때 한 번 더 누른 것이 못 본 문제를 시작하거나 정답을 지나치지 않게 길게 막는다. 다른 슬라이드는 빨리 넘길 수 있다.
  const CALM = { wait: 1200, open: 900, result: 1200 }; // open: 세는 동안 누르던 손가락이 막 열린 보기를 바로 닫지 않게
  const calmOf = (v) => (v.slide.type === 'quiz' && CALM[v.phase]) || TWICE_MS;
  let sceneAt = 0;
  let calmMs = 0;

  function apply(r) {
    if (r.status !== 'ended') {
      if (version && r.v < version) return; // 먼저 보낸 요청의 답이 늦게 왔다
      if (view && spot(view) !== spot(r)) {
        sceneAt = Date.now();
        calmMs = calmOf(r);
        btnNext.classList.remove('is-calm');
        if (calmMs > TWICE_MS) {
          void btnNext.offsetWidth; // 잇달아 바뀌면 처음부터 다시
          btnNext.style.setProperty('--calm', calmMs + 'ms');
          btnNext.classList.add('is-calm');
        }
      }
    }
    if (view && r.slide && view.slide.id === r.slide.id) for (const k of Object.keys(FLIPS)) if (FLIPS[k](view) !== FLIPS[k](r)) flipped[k] = Date.now();
    view = r;
    version = r.v;
    if (r.readyMs !== undefined) r.readyAt = Date.now() + r.readyMs;
    if (r.pk !== undefined) pk = r.pk;
    if (r.people) people = r.people;
    if (r.now) skew = r.now - Date.now();
    try {
      render();
    } catch (e) { // 그리다가 난 오류가 갱신을 세우거나 "연결이 끊겼어요"로 보이지 않게 한다. 다음 갱신 때 다시 그린다
      version = '';
      deskSig = '';
      if (!logged.has(e.message)) {
        logged.add(e.message);
        console.error(e);
      }
    }
  }
  const logged = new Set();
  const call = (method, url, body) => {
    let t = 0;
    const late = new Promise((_, no) => { t = setTimeout(() => no(new Error('응답이 늦어요')), WAIT_MS); });
    return Promise.race([api(method, url, body, remote || undefined), late]).finally(() => clearTimeout(t));
  };
  function setOffline(n) {
    const was = offline;
    offline = n;
    root.classList.toggle('is-offline', n >= 2);
    if (n >= 2) {
      alertBar.className = 'rm-alert bad';
      put(clear(alertBar), icon('alert', 18), el('span', null, el('b', { text: '연결이 끊겼어요. ' }), '다시 연결하는 중이에요. 화면은 마지막으로 받은 모습이에요.'));
    } else if (was >= 2 && n === 0) {
      alertBar.className = 'rm-alert good';
      put(clear(alertBar), icon('check', 18), el('span', { text: '다시 연결됐어요' }));
      setTimeout(() => { if (!offline) alertBar.classList.add('hidden'); }, 2400);
    }
  }
  async function loop() {
    if (ended) return;
    let r = null;
    try {
      r = await call('GET', `/api/host/sessions/${SID}/view?peek=1&v=${version}&pk=${encodeURIComponent(pk)}`);
      if (offline) setOffline(0);
    } catch (e) {
      if (e.status === 401 || e.status === 404) {
        if (remote) store.drop();
        ended = true;
        closeSheets();
        scene(remote ? { mood: 5, title: '리모컨 연결이 끊겼어요', text: '큰 화면에서 새 QR을 만들면 앞서 연결한 리모컨은 끊겨요. 새 QR을 찍어 다시 연결해 주세요.', steps: HOW, action: loginLink() }
          : { mood: 5, title: '발표를 찾지 못했어요', text: e.message, action: el('a', { class: 'btn', href: '/app', text: '내 발표 자료로 가기' }) });
        return;
      }
      setOffline(offline + 1);
    }
    if (r) apply(r);
    if (ended) return;
    // 준비가 끝나 보기가 열리는 순간에는 기다리지 않고 바로 받는다
    const soon = view && view.phase === 'ready' && view.readyAt ? view.readyAt - Date.now() + 80 : 1000;
    setTimeout(loop, offline ? Math.min(5000, 1000 + offline * 500) : Math.max(60, Math.min(1000, soon)));
  }
  // 조작은 차례로 보낸다: 앞서 누른 것이 가는 동안 누른 것도 말없이 버리지 않는다.
  // 누른 것은 누를 때 보던 장면(seen)의 것이다. 그때 내가 먼저 누른 '다음'(after)이 가는 중이었으면 그것이 데려다준 장면(landed)의 것이다.
  // 큰 화면에서 넘긴 장면으로는 옮겨 타지 않는다: 그럴 때는 서버가 하지 않고(late) 알려 준다.
  // extra는 함께 보낼 값이거나, 그 장면을 받아 값을 정하는 함수. 서버가 했으면 true로 끝난다
  const STEPS = ['next', 'prev', 'reveal'];
  const MOVES = ['next', 'prev', 'goto'];
  let line = Promise.resolve();
  const sending = []; // 가는 중이거나 차례를 기다리는 것 {type, at, landed}
  const lastOf = (test) => sending.filter(test).pop();
  let lostAt = 0; // 못 보낸 것이 있으면 그 뒤에 줄 서 있던 것도 함께 버린다
  function command(type, extra) {
    if (ended || !view || sending.length >= 6) return Promise.resolve(false);
    const now = Date.now();
    // 반응이 없어 한참 뒤에 다시 누른 '다음'은 한 번 누른 것이다: 느린 회선에서 한 장을 건너뛰지 않는다. 바로 이어 누른 것은 잇달아 넘기는 것이다
    const before = (type === 'next' || type === 'prev') && lastOf((j) => j.type === type);
    if (before && now - before.at > RETRY_MS) return Promise.resolve(false);
    const seen = view;
    const mine = lostAt;
    const after = lastOf((j) => MOVES.includes(j.type));
    const job = { type, at: now, landed: null };
    sending.push(job);
    line = line.then(async () => {
      try {
        const v = (after && after.landed) || seen;
        const step = STEPS.includes(type);
        // 내가 먼저 누른 것으로 퀴즈가 나왔으면 이어서 넘기지 않는다(아직 못 본 문제가 시작되지 않게)
        if (ended || mine !== lostAt || (step && spot(v) !== spot(seen) && v.slide.type === 'quiz')) return false;
        const cmd = Object.assign({ type, from: step ? spot(v) : undefined }, typeof extra === 'function' ? extra(v) : extra);
        const r = await call('POST', `/api/host/sessions/${SID}/command?peek=1&pk=${encodeURIComponent(pk)}`, cmd);
        if (!r.late) job.landed = r;
        apply(r);
        LP.passedBy(cmd, r);
        return !r.late;
      } catch (e) {
        lostAt++;
        toast(e.status ? e.message : '연결이 끊겨서 보내지 못했어요. 잠시 뒤에 다시 눌러 주세요.', true);
        return false;
      } finally {
        sending.splice(sending.indexOf(job), 1);
      }
    });
    return line;
  }
  const buzz = () => { try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) { /* 진동이 없는 기기 */ } };
  const closeSheets = () => { for (const k of Object.keys(open)) if (open[k]) open[k].close(); };
  // 시트는 리모컨 뿌리(.phone) 안에 붙인다: 나이트 테마의 어두운 색을 함께 입는다.
  const openSheet = (title, content, o) => sheet(title, content, Object.assign({ parent: root }, o));

  // ---------- 지금 슬라이드 축소판 ----------
  let miniKey = '';
  function drawMini(v) {
    const s = v.slide;
    const room = !v.started ? 'lobby' : s.type === 'quiz' && v.phase === 'board' ? 'rank' : LP.roomOf(s.type);
    stage.dataset.room = room;
    root.dataset.room = room;
    const before = s.type === 'quiz' && ['wait', 'ready', 'open'].includes(v.phase); // 결과가 나오기 전까지는 같은 보기 판이다: 준비가 끝나도 다시 그리지 않는다
    const mode = !v.started ? 'lobby' : s.type === 'quiz' ? 'quiz:' + (before ? 'open' : v.phase) : s.type;
    const k = s.id + '|' + mode;
    if (k !== miniKey) {
      miniKey = k;
      clear(stage);
      stage._q = null;
      stage._box = null;
      if (!v.started) {
        stage._lobby = { code: el('b', { class: 'disp' }), count: el('b'), crowd: el('div', { class: 'ava-stack' }) };
        stage.append(el('div', { class: 'rm-lobby' }, el('span', { text: '참여 코드' }), stage._lobby.code, el('p', null, stage._lobby.count, '명이 모였어요'), stage._lobby.crowd));
      } else {
        const own = Viz.ownsTitle && Viz.ownsTitle(s);
        const shown = s.question || '';
        if (shown && !own && !(s.type === 'quiz' && v.phase === 'board')) stage._q = stage.appendChild(el('h1', { class: 'mini-q disp' + LP.questionTier(shown), text: shown }));
        stage._box = stage.appendChild(el('div', { class: 'mini-viz' }));
      }
    }
    try {
      if (!v.started) {
        stage._lobby.code.textContent = fmtCode(v.code);
        stage._lobby.count.textContent = fmtNum(v.joined);
        put(clear(stage._lobby.crowd), people.slice(-7).map((p) => Avatars.el(p[1])));
      } else if (s.type === 'qna') Viz.qna(stage._box, (v.qna || []).filter((q) => q.status === 'visible' || q.status === 'answered'), s.id + ':mini', { fit: true, mini: true, highlight: v.highlight, closed: !v.qnaOpen });
      else if (s.type === 'quiz' && v.phase === 'board') Viz.board(stage._box, v.board || [], s.id + ':board', { fit: true, mini: true, final: !!v.final });
      else if (before) Viz.options(stage._box, s, { fit: true, mini: true });
      else Viz.draw(stage._box, s, v.tally, { fit: true, mini: true, reveal: !!v.shown, empty: isShut(v) ? '받은 응답이 없어요' : '', join: { url: `${location.origin}/j/${v.code}`, code: v.code } });
    } catch (e) { /* 그림을 못 그려도 조작은 된다 */ }
    // 큰 화면과 다른 점을 축소판 위에 알린다: 리모컨은 숨긴 결과도 미리 본다
    const tag = v.started && POLL.includes(s.type) && v.hidden ? '큰 화면에는 숨긴 결과예요' : '';
    coverTag.classList.toggle('hidden', !tag);
    cover.classList.toggle('has-tag', !!tag);
    coverTag.textContent = tag;
  }

  // ---------- 질문 한 줄(승인 · 답변 완료 · 숨기기) ----------
  // act(이름, 아이콘, 할 일, 종류, 아이콘만?) : 아이콘만 그릴 때는 이름이 aria-label이 된다
  const act = (label, ic, fn, cls, bare) => el('button', { class: 'btn ' + (cls || 'quiet') + (bare ? ' bare' : ''), type: 'button', 'aria-label': bare ? label : null, onclick: fn }, ic ? icon(ic, bare ? 20 : 16) : null, bare ? null : label);
  // 한 줄. o.inline이면 글 오른쪽에 버튼이 붙는다(할 일이 하나뿐인 목록: 단어·응답 가리기, 승인 기다리는 질문)
  const row = (text, o) => el('div', { class: 'mod-row' + (o.off ? ' off' : '') + (o.hl ? ' hl' : '') + (o.inline ? ' inline' : '') },
    el('div', { class: 'txt' }, el('span', { text }), o.meta && o.meta.length ? el('small', null, o.meta) : null), el('div', { class: 'btns' }, o.buttons));
  function qRow(q, v, brief) {
    const c = (action, on) => () => command('qna', { id: q.id, action, on });
    const votes = el('span', { class: 'votes' }, icon('thumb', 14), `공감 ${fmtNum(q.votes)}`);
    // 책상 위의 "승인을 기다리는 질문" 묶음에서는 한 줄로 줄인다: 글 · 승인 · 숨기기
    if (brief) return row(q.text, { inline: true, buttons: [act('승인', 'check', c('approve'), 'mod-ok'), act('숨기기', 'eyeOff', c('hide'), 'quiet', true)] });
    if (q.status === 'pending') return row(q.text, { meta: [el('span', { class: 'badge warn', text: '승인 대기' })], buttons: [act('승인', 'check', c('approve'), 'mod-ok'), act('숨기기', 'eyeOff', c('hide'))] });
    if (q.status === 'hidden') return row(q.text, { off: true, meta: [el('span', { class: 'badge gray', text: '숨김' }), votes], buttons: [act('다시 보이기', 'eye', c('unhide'))] });
    if (q.status === 'answered') return row(q.text, { off: true, meta: [el('span', { class: 'badge good', text: '답변 완료' }), votes], buttons: [act('답변 취소', 'reset', c('unanswer')), act('숨기기', 'eyeOff', c('hide'))] });
    const hl = v.highlight === q.id;
    return row(q.text, { hl, meta: [hl ? el('span', { class: 'badge ink', text: '크게 보는 중' }) : null, votes],
      buttons: [act(hl ? '크게 보기 끄기' : '크게 보기', 'expand', c('highlight', !hl), hl ? 'on' : 'quiet'), act('답변 완료', 'check', c('answer')), act('숨기기', 'eyeOff', c('hide'))] });
  }
  const ORDER = { pending: 0, visible: 1, answered: 2, hidden: 3 };
  const sortQ = (list, hl) => [...list].sort((a, b) => ORDER[a.status] - ORDER[b.status] || (b.id === hl) - (a.id === hl) || b.votes - a.votes || a.at - b.at);
  async function approveAll() {
    for (const q of (view.qna || []).filter((x) => x.status === 'pending')) {
      if (!(await command('qna', { id: q.id, action: 'approve' }))) break;
    }
  }
  // 질문 목록 전체(시트와 Q&A 슬라이드의 책상이 함께 쓴다)
  function qList(v) {
    const list = sortQ(v.qna || [], v.highlight);
    if (!list.length) return [el('p', { class: 'rm-none', text: v.qnaOpen ? '아직 올라온 질문이 없어요. 참가자가 질문하면 여기에 나타나요.' : '올라온 질문이 없어요.' })];
    const pend = list.filter((q) => q.status === 'pending').length;
    return [pend > 1 ? el('button', { class: 'btn block', type: 'button', onclick: approveAll }, icon('check', 18), `기다리는 질문 ${fmtNum(pend)}개 모두 승인`) : null, list.map((q) => qRow(q, v))];
  }

  // ---------- 시트 ----------
  function openSlides() {
    if (open.slides) return;
    const rows = (view.slideTitles || []).map((t, i) => {
      const name = el('span');
      const here = el('span', { class: 'badge ink hidden', text: '지금' });
      const row = el('button', { class: 'menu-item rm-srow', type: 'button', onclick: async () => { s.close(); if (await command('goto', { index: i })) buzz(); } }, el('b', { class: 'n', text: String(i + 1) }), typeTile(t.type, 16), name, here);
      row.set = (v) => {
        const on = v.started && i === v.index;
        row.classList.toggle('on', on);
        if (on) row.setAttribute('aria-current', 'true');
        else row.removeAttribute('aria-current');
        here.classList.toggle('hidden', !on);
        name.textContent = titleOf(on ? v.slide : t);
      };
      return row;
    });
    const s = openSheet('슬라이드', el('div', { class: 'rm-slides' }, rows), { label: '슬라이드 목록', onClose: () => (open.slides = null) });
    s.update = () => rows.forEach((row) => row.set(view)); // 펼쳐 둔 사이 큰 화면에서 넘기면 '지금' 표시가 따라간다
    open.slides = s;
    s.update();
    const cur = s.body.querySelector('.on');
    if (cur) cur.scrollIntoView({ block: 'center' });
  }
  function openTimer() {
    if (open.timer) return;
    const now = el('p', { class: 'rm-timer-now' });
    const grid = el('div', { class: 'rm-times' }, TIMES.map(([sec, label]) => el('button', { class: 'btn', type: 'button', onclick: () => addTime(sec) }, label)));
    const stop = el('button', { class: 'btn quiet block', type: 'button', onclick: async () => { if (await addTime(0)) s.close(); } }, icon('x', 18), '타이머 끄기');
    const s = openSheet('타이머', [now, grid, stop], { onClose: () => (open.timer = null) });
    s.update = () => {
      if (!canTime(view)) return s.close(); // 시트를 연 채 큰 화면에서 퀴즈로 넘겼다: 여기 있는 단추는 아무 일도 하지 않는다
      const left = remain();
      s.el.querySelector('h2').textContent = left > 0 ? '시간 더하기' : '타이머';
      put(clear(now), left > 0 ? [el('b', { text: clock(left) }), ' 남았어요. 누른 만큼 시간이 늘어나요.'] : '시간이 다 되면 응답이 자동으로 마감돼요.');
      stop.classList.toggle('hidden', !(left > 0));
      return undefined;
    };
    open.timer = s;
    s.update();
  }
  function openQna() {
    if (open.qna) return;
    const body = el('div', { class: 'rm-list' });
    const toggle = el('button', { class: 'btn quiet block', type: 'button' });
    const s = openSheet('참가자 질문', body, { foot: toggle, onClose: () => (open.qna = null) });
    let sig = '';
    s.update = () => {
      const v = view;
      const now = JSON.stringify([v.qna, v.highlight, v.qnaOpen]);
      if (now !== sig) {
        sig = now;
        const y = s.body.scrollTop;
        put(clear(body), qList(v));
        s.body.scrollTop = y;
      }
      // 모든 슬라이드에서 질문을 받는 발표는 여기서 질문 받기를 닫거나 연다(Q&A 슬라이드는 '응답 마감' 칸이 그 일을 한다)
      const all = v.settings && v.settings.qna === 'all';
      toggle.parentNode.classList.toggle('hidden', !all);
      if (all) {
        put(clear(toggle), icon(v.qnaOpen ? 'stop' : 'chat', 18), v.qnaOpen ? '질문 그만 받기' : '질문 다시 받기');
        toggle.onclick = () => command('qnaClose', (now) => ({ on: !!now.qnaOpen }));
      }
    };
    open.qna = s;
    s.update();
  }
  function openPeek() {
    if (open.peek || !view || !view.started) return;
    const chart = el('div', { class: 'rm-peek' });
    const list = el('div', { class: 'rm-list' });
    const note = el('p', { class: 'rm-peeknote hidden' });
    const s = openSheet('지금 결과', [note, chart, list], { onClose: () => (open.peek = null) });
    let mode = '';
    let listSig = '';
    s.update = () => {
      const v = view;
      const sl = v.slide;
      s.el.querySelector('h2').textContent = titleOf(sl);
      const isPoll = POLL.includes(sl.type);
      note.classList.toggle('hidden', !(isPoll && v.hidden));
      note.textContent = '큰 화면에는 숨겨 둔 결과예요. 이 휴대폰에서만 보여요.';
      const m = sl.id + '|' + (sl.type === 'quiz' ? v.phase : sl.type);
      if (m !== mode) {
        mode = m;
        clear(chart);
        chart._v = null;
        delete chart.dataset.vkey;
      }
      const t = v.tally || {};
      const sig = JSON.stringify([m, sl.type === 'open' ? t.items : null, sl.type === 'wordcloud' ? [t.words, t.hiddenWords] : null, sl.type === 'qna' ? [v.qna, v.highlight] : null, sl.type === 'quiz' ? [v.answered, !!v.tally] : null]);
      const listFresh = sig !== listSig;
      listSig = sig;
      const y = s.body.scrollTop;
      if (listFresh) clear(list);
      try {
        if (sl.type === 'quiz' && v.phase === 'board') Viz.board(chart, v.board || [], sl.id + ':peek', { mini: true });
        else if (sl.type === 'quiz' && !v.tally) { if (listFresh) put(clear(chart), el('p', { class: 'rm-none', text: v.phase === 'open' ? `${fmtNum(v.answered)}명이 답했어요. 정답을 공개하면 결과가 나와요.` : '문제를 시작하면 응답이 들어와요.' })); }
        else if (sl.type === 'qna') { if (listFresh) put(clear(chart), qList(v)); }
        else if (sl.type === 'content') { if (listFresh) put(clear(chart), el('p', { class: 'rm-none', text: '응답을 받지 않는 슬라이드예요.' })); }
        else if (sl.type === 'open' || !v.tally) clear(chart); // 주관식은 아래 목록이 곧 결과다
        else Viz.draw(chart, sl, v.tally, { compact: true, reveal: !!v.shown, empty: isShut(v) ? '받은 응답이 없어요' : '' });
      } catch (e) { /* 그림은 덤이다 */ }
      // 응답 가리기: 주관식은 글마다, 워드클라우드는 단어마다
      if (listFresh && sl.type === 'open' && v.tally) {
        const items = v.tally.items || [];
        if (!items.length) list.append(el('p', { class: 'rm-none', text: '아직 응답이 없어요.' }));
        for (const it of items) {
          list.append(row(it.text, { inline: true, off: !!it.hidden, meta: [it.hidden ? el('span', { class: 'badge gray', text: '숨김' }) : null, it.votes !== undefined ? el('span', { class: 'votes' }, icon('thumb', 14), `공감 ${fmtNum(it.votes)}`) : null].filter(Boolean),
            buttons: [act(it.hidden ? '다시 보이기' : '숨기기', it.hidden ? 'eye' : 'eyeOff', () => command('hideResponse', { id: it.id, hidden: !it.hidden }))] }));
        }
      }
      if (listFresh && sl.type === 'wordcloud' && v.tally) {
        const words = v.tally.words || [];
        const off = v.tally.hiddenWords || [];
        if (words.length || off.length) list.append(el('h3', { class: 'rm-h', text: '단어 가리기' }));
        for (const w of words) list.append(row(w.word, { inline: true, meta: [el('span', { class: 'votes', text: `${fmtNum(w.count)}번` })], buttons: [act('숨기기', 'eyeOff', () => command('hideWord', { word: w.word, slide: sl.id }))] }));
        for (const w of off) list.append(row(w, { inline: true, off: true, meta: [el('span', { class: 'badge gray', text: '숨김' })], buttons: [act('다시 보이기', 'eye', () => command('hideWord', { word: w, hidden: false, slide: sl.id }))] }));
      }
      if (listFresh) s.body.scrollTop = y;
    };
    open.peek = s;
    s.update();
  }
  // 발표 마치기만 확인을 받는다(되돌릴 수 없다). 버튼은 화면 폭을 다 쓰는 동사 두 개.
  function confirmEnd() {
    const go = el('button', { class: 'btn danger lg', type: 'button', text: '발표 마치기' });
    const stay = el('button', { class: 'btn lg', type: 'button', text: '계속 진행하기' });
    const s = openSheet('발표를 마칠까요?', el('p', { class: 'rm-say', text: '참여 코드는 더 쓸 수 없게 되고, 참가자 화면에는 마침 인사와 별점이 나와요. 되돌릴 수 없어요.' }), { foot: el('div', { class: 'rm-confirm' }, go, stay) });
    stay.onclick = () => s.close();
    go.onclick = async () => { s.close(); await command('end'); };
    stay.focus();
  }
  function openMore() {
    const v = view;
    const item = (ic, label, o) => el(o.href ? 'a' : 'button', { class: 'rm-item' + (o.danger ? ' danger' : ''), type: o.href ? null : 'button', href: o.href, onclick: o.href ? null : () => { s.close(); o.fn(); } }, icon(ic, 22), el('span', { text: label }), o.href ? icon('right', 18) : null);
    const s = openSheet('더 보기', [
      el('div', { class: 'rm-code' }, el('span', { text: '참여 코드' }), el('b', { text: fmtCode(v.code) }), el('span', { text: `${fmtNum(v.participants)}명 접속 중` })),
      el('div', { class: 'rm-items' },
        item('tContent', '슬라이드 목록', { fn: openSlides }),
        remote ? null : item('expand', '이 기기에서 큰 화면 열기', { href: '/present?s=' + SID }),
        remote ? null : item('table', '지금까지의 결과 보기', { href: '/results?s=' + SID }),
        item('stop', '발표 마치기', { danger: true, fn: confirmEnd })),
      el('p', { class: 'hint', text: remote ? 'QR로 연결한 리모컨이에요. 발표가 끝나면 연결도 함께 끝나요.' : '로그인해서 쓰는 리모컨이에요.' }),
    ]);
  }

  // ---------- 남은 시간 ----------
  const remain = () => (view && view.deadline ? Math.max(0, view.deadline - (Date.now() + skew)) : 0);
  const clock = (ms) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const timerText = () => (remain() > 0 ? clock(remain()) : '타이머');
  setInterval(() => {
    if (!view || ended) return;
    if (tTimer.label.textContent !== timerText()) tTimer.label.textContent = timerText();
    tTimer.classList.toggle('on', remain() > 0);
    if (open.timer) open.timer.update();
  }, 250);

  // ---------- 그리기 ----------
  let deskSig = '';
  let theme = '';
  let frameNow = '';

  function fillDesk(v, s, onQna, pending) {
    if (pending.length && !onQna) {
      desk.append(el('section', { class: 'rm-wait' },
        el('div', { class: 'rm-wait-head' }, el('b', { text: `승인을 기다리는 질문 ${fmtNum(pending.length)}개` }), pending.length > 1 ? el('button', { class: 'btn quiet', type: 'button', text: '모두 보기', onclick: openQna }) : null),
        qRow(pending[0], v, true)));
    }
    if (v.started) desk.append(el('section', { class: 'rm-memo' + (v.notes ? '' : ' is-empty') }, el('small', { text: '발표자 메모' }), el('p', { text: v.notes || '이 슬라이드에는 메모가 없어요. 편집 화면에서 적어 두면 여기에 나와요.' })));
    else desk.append(el('section', { class: 'rm-memo' }, el('small', { text: '시작하기 전에' }), el('p', { text: '참가자가 다 들어오면 아래 시작하기를 눌러 주세요. 큰 화면에는 참여 코드와 QR이 나와 있어요.' })));
    if (onQna) desk.append(el('section', { class: 'rm-list' }, qList(v)));
  }

  function render() {
    const v = view;
    if (v.status === 'ended') {
      ended = true;
      if (remote) store.set('ended:' + theme);
      closeSheets();
      doneScene(!!remote); // 마침 화면도 발표의 테마 그대로다
      paintFrame();
      return;
    }
    theme = LP.themeOf(v.settings && v.settings.theme);
    if (!btnNext.isConnected) mount();
    const s = v.slide;
    const isPoll = POLL.includes(s.type);
    const isQuiz = s.type === 'quiz';
    const titles = v.slideTitles || [];
    document.body.className = 'remote-page theme-' + theme;
    document.title = `${v.title} - 리모컨`;

    // 머리
    hTitle.textContent = v.title;
    const where = `참여 코드 ${fmtCode(v.code)}`;
    if (hSub.firstChild === null || hSub.firstChild.data !== where) put(clear(hSub), where, remote ? el('span', { text: ' · 리모컨 연결됨' }) : null);
    hLive.textContent = `${v.started ? '진행 중' : '시작 전'} · ${fmtNum(v.participants)}명`;

    drawMini(v);
    const frame = theme + '|' + root.dataset.room;
    if (frame !== frameNow) {
      frameNow = frame;
      paintFrame();
    }

    // 어디쯤인지
    if (v.started) {
      mTitle.textContent = `${v.index + 1}. ${titleOf(s)}`;
      mSub.textContent = `${isQuiz && v.phase === 'board' ? (v.final ? '퀴즈 최종 순위' : '퀴즈 순위표') : nameOf(s)}${isQuiz && v.phase === 'ready' ? ' · 준비 중' : ''} · 슬라이드 ${v.index + 1} / ${v.total}`;
    } else {
      mTitle.textContent = '참가자를 기다리고 있어요';
      mSub.textContent = `슬라이드 ${fmtNum(v.total)}장`;
    }

    // 응답 수
    const counts = v.started && (isPoll || isQuiz);
    meter.classList.toggle('is-plain', !counts);
    if (counts) {
      const total = Math.max(v.participants, v.answered, 1);
      meterFill.style.width = Math.round((v.answered / total) * 100) + '%';
      put(clear(meterText), `${fmtNum(Math.max(v.participants, v.answered))}명 중 `, el('b', { text: `${fmtNum(v.answered)}명` }), ' 응답', isPoll && v.accepting === false && v.voting !== 1 ? ' · 마감' : '',
        v.voting === 1 ? ` · 공감 투표 ${fmtNum(v.voters || 0)}명` : '');
    } else if (!v.started) put(clear(meterText), el('b', { text: `${fmtNum(v.joined)}명` }), '이 들어와 있어요');
    else if (s.type === 'qna') put(clear(meterText), '질문 ', el('b', { text: `${fmtNum((v.qna || []).filter((q) => q.status === 'visible' || q.status === 'answered').length)}개` }), v.pending ? ` · 승인 대기 ${fmtNum(v.pending)}개` : '', v.closed ? ' · 마감됨' : '');
    else meterText.textContent = '응답을 받지 않는 슬라이드예요';

    // 책상: 승인할 질문 → 발표자 메모 → (Q&A 슬라이드면) 질문 목록. 내용이 달라졌을 때만 다시 짓는다(읽던 자리와 누르던 버튼을 지킨다).
    const onQna = v.started && s.type === 'qna';
    const pending = (v.qna || []).filter((q) => q.status === 'pending');
    const sig = JSON.stringify([v.started, s.id, v.notes, onQna ? v.qna : pending, v.highlight, v.qnaOpen]);
    if (sig !== deskSig) {
      deskSig = sig;
      const where = s.id + (v.started ? '' : ':lobby');
      const y = desk.dataset.slide === where ? desk.scrollTop : 0;
      clear(desk);
      desk.dataset.slide = where;
      fillDesk(v, s, onQna, pending);
      desk.scrollTop = y;
    }

    // 이 슬라이드의 한 걸음: 정답 공개(정답이 있는 투표) · 공감 투표(주관식)
    const voteStep = v.started && !!v.votable;
    const answerStep = v.started && isPoll && !v.votable && !!s.config.hasCorrect;
    step.classList.toggle('hidden', !(voteStep || answerStep));
    if (voteStep) {
      setIcon(stepBtn, 'thumb', 18);
      stepLabel.textContent = v.voting === 1 ? `공감 투표 마감하기 · ${fmtNum(v.voters || 0)}명 참여` : !v.canVote ? '응답이 들어오면 공감 투표를 시작할 수 있어요' : v.voting === 2 ? '공감 투표 다시 열기' : '공감 투표 시작하기';
      stepBtn.classList.toggle('on', v.voting === 1);
    } else if (answerStep) {
      setIcon(stepBtn, 'check', 18);
      stepLabel.textContent = v.shown ? (v.closed ? '정답 가리기' : '정답 가리고 다시 받기') : '정답 공개하기';
      stepBtn.classList.toggle('on', !!v.shown);
    }
    stepBtn.setAttribute('aria-pressed', stepBtn.classList.contains('on') ? 'true' : 'false');
    stepBtn.disabled = voteStep && v.voting !== 1 && !v.canVote; // 고를 의견이 없다

    const shut = isShut(v);
    // 도구 네 칸: 자리는 늘 같고, 켜져 있는 것은 잉크로 채운다
    const canClose = v.started && (isPoll || s.type === 'qna');
    const qOn = !!(v.settings && v.settings.qna === 'all') || s.type === 'qna' || (v.qna || []).length > 0;
    const waiting = (v.qna || []).filter((q) => q.status === 'visible').length;
    const showing = v.started && isPoll && !v.hidden;
    tResult.set({ ic: showing || !isPoll ? 'eye' : 'eyeOff', label: showing ? '결과 보는 중' : '결과 보기', on: showing, off: !v.started || !isPoll, toggle: true });
    tClose.set({ ic: shut ? 'lock' : 'stop', label: v.voting === 1 ? '투표 마감' : shut ? '마감됨' : s.type === 'qna' ? '질문 마감' : '응답 마감', on: canClose && shut, off: !canClose || inAnswer(v), toggle: true });
    tTimer.set({ ic: 'clock', label: timerText(), on: remain() > 0, off: !canTime(v) });
    tQna.set({ ic: 'chat', label: '질문', off: !qOn, count: v.pending || waiting, hot: !!v.pending });

    // 이전 | 다음
    btnPrev.disabled = !v.started || v.index === 0;
    const nextTitle = titles[v.index + 1] ? `${v.index + 2}. ${titleOf(titles[v.index + 1])}` : '';
    let label = '다음';
    let hint = nextTitle;
    btnNext.dataset.act = 'next';
    if (!v.started) {
      label = '시작하기';
      hint = titles[0] ? `1. ${titleOf(titles[0])}` : '';
    } else if (isQuiz && v.phase === 'wait') {
      label = '문제 시작';
      hint = `${fmtNum(s.config.seconds)}초 동안 답을 받아요`;
    } else if (isQuiz && v.phase === 'ready') {
      label = '준비 중';
      hint = s.config.mode === 'type' ? '곧 답을 적을 수 있어요' : '곧 보기가 열려요';
    } else if (isQuiz && v.phase === 'open') {
      label = '정답 공개';
      hint = remain() > 0 ? `${fmtNum(v.answered)}명이 답했어요` : '시간이 끝났어요';
    } else if (v.boardNext) {
      label = v.finalNext ? '최종 순위 보기' : '순위 보기';
      hint = v.finalNext ? '1위는 맨 마지막에 나와요' : '지금까지의 점수를 보여 줘요';
    } else if (v.atEnd) {
      label = '발표 마치기';
      hint = '마지막 슬라이드예요';
      btnNext.dataset.act = 'end';
    }
    btnNext.disabled = v.started && isQuiz && v.phase === 'ready';
    nextLabel.textContent = label;
    nextHint.textContent = hint;
    nextHint.classList.toggle('hidden', !hint);

    for (const k of Object.keys(open)) if (open[k] && open[k].update) open[k].update();
  }

  let nextAt = 0;
  let going = 0; // 가는 중인 '다음'
  btnPrev.onclick = async () => { if (await command('prev')) buzz(); };
  btnNext.onclick = async () => {
    const now = Date.now();
    const skipping = view && view.slide.type !== 'quiz' && now - nextAt < SKIP_MS;
    if ((now - sceneAt < calmMs && !skipping) || now - nextAt < TWICE_MS) return undefined; // 두 번 눌렸거나, 화면이 막 바뀐 줄 모르고 눌렀다
    nextAt = now;
    if (btnNext.dataset.act === 'end') return confirmEnd();
    // 시작하기와 퀴즈의 한 걸음은 되돌릴 수 없으니, 앞서 누른 것이 아직 가는 중이면 더 쌓지 않는다
    if (going && (!view.started || view.slide.type === 'quiz')) return undefined;
    going++;
    const ok = await command('next');
    going--;
    if (ok) buzz();
    return undefined;
  };
  stepBtn.onclick = flip('reveal', (v) => (v.votable ? v.voting !== 1 : !v.shown));
  btnList.onclick = openSlides;
  btnMore.onclick = openMore;
  cover.onclick = openPeek;

  // PC에서 열었을 때: 방향키로도 넘긴다(시트가 열려 있거나 글자를 치는 중이면 하지 않는다). 발표 마치기는 키로 하지 않는다.
  document.addEventListener('keydown', (e) => {
    if (ended || !view || e.repeat || e.altKey || e.ctrlKey || e.metaKey || root.querySelector('.sheet') || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
    if ((e.key === 'ArrowRight' || e.key === 'PageDown') && btnNext.dataset.act !== 'end') {
      e.preventDefault();
      btnNext.click();
    } else if ((e.key === 'ArrowLeft' || e.key === 'PageUp') && !btnPrev.disabled) {
      e.preventDefault();
      btnPrev.click();
    }
  });

  // 발표하는 동안 화면이 꺼지지 않게 한다(지원하는 기기에서만)
  const keepAwake = async () => {
    try {
      if (navigator.wakeLock && document.visibilityState === 'visible') await navigator.wakeLock.request('screen');
    } catch (e) { /* 절전 모드 등: 없어도 된다 */ }
  };
  document.addEventListener('visibilitychange', keepAwake);
  keepAwake();

  await loop();
  // 큰 화면의 질문 목록에서 "새 창에서 승인하기"로 열었다: 바로 질문 목록을 펼친다
  if (qs('open') === 'qna' && view && !ended) openQna();
})();
