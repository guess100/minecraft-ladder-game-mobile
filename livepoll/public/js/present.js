'use strict';
// 큰 화면(/present): 방 전체가 함께 보는 무대. WebSocket 없이 HTTPS 요청만으로 1초마다 최신 상태를 받아 온다.
//  - 받은 상태를 직전과 견줘 바뀐 곳만 고친다. 바뀐 것이 없는 갱신은 화면을 건드리지 않는다(부품마다 서명을 기억한다).
//  - 차트는 Viz가 같은 요소를 고쳐 가며 움직인다. 여기서는 그 둘레(위 줄, 참여 안내, 질문, 타이머, 진행자 자리, 아래 줄)와
//    장면(대기실, 응답 받는 중, 퀴즈, 순위, 마무리)을 맡는다.
//  - 발표자 도구는 무대 그림 밖에 있다. 마우스를 움직이면 아래에 작은 손잡이가, 아래쪽으로 가져가면 도구 모음이 나타난다. 키를 눌러서는 나타나지 않는다.
//  - 통신이 끊겨도, 그리다가 오류가 나도 갱신은 멈추지 않는다. 끊긴 동안 누른 조작은 맨 앞에 두었다가 이어지면 다시 보낸다.
//    키 이름과 발표자에게 하는 말은 도구의 풍선말과 단축키 목록에만 있다.
//  - 발표가 끝나도 이 화면은 다른 곳으로 가지 않는다. 마무리 장면이 남고, 결과는 발표자가 도구에서 연다.
(function () {
  const { $, el, put, clear, api, qs, fmtCode, fmtNum, icon, reactionIcon, qrSvg, modal, logo, TYPE_NAMES } = LP;
  const sid = qs('s');
  if (!sid) {
    location.replace('/app');
    return;
  }
  const INTERVAL = Math.min(5000, Math.max(300, Number(qs('interval')) || 1000));
  const joinUrl = (code) => `${location.origin}/j/${code}`;
  const POLL = ['choice', 'wordcloud', 'open', 'scale', 'ranking', 'points', 'grid', 'pin', 'number'];
  const HOST = LP.HOST;
  const reduced = () => LP.reducedMotion();
  const people_ = (n) => `${fmtNum(n)}명`;
  const toast = (msg, bad) => LP.toast(msg, bad).parentNode.classList.add('st-chrome'); // 발표자 도구와 같은 색과 글자 크기를 입힌다

  let view = null;
  let version = '';
  let people = [];
  let pk = '';
  let skew = 0;
  let ended = false;
  let lobbyOpen = false; // 참여 안내를 일부러 띄운 상태
  let qpanelOpen = false;
  let keysOpen = false;
  let blank = false;
  let testMode = false;
  let titles = null; // 슬라이드 제목 목록(한 번만 받아 온다)
  // 슬라이드 오른쪽 위의 참여 안내(주소·코드·QR)를 보일지. 기본은 보임. 발표자가 끄면 이 기기에 기억해 둔다.
  let joinBar = true;
  try {
    joinBar = localStorage.getItem('lp-joinbar') !== '0';
  } catch (e) { /* 기본값 사용 */ }

  // 부품마다 마지막으로 그린 내용의 서명. 같으면 손대지 않는다.
  const memo = Object.create(null);
  let touched = null; // part() 안에서 새로 적은 서명들
  const changed = (k, sig) => {
    if (memo[k] === sig) return false;
    memo[k] = sig;
    if (touched) touched.push(k);
    return true;
  };
  const forget = (...keys) => keys.forEach((k) => delete memo[k]);
  // 한 부분을 그리다가 오류가 나도 나머지는 그리고 갱신도 이어 간다. 그 부분의 서명을 지워 다음 갱신 때 다시 그린다(기록은 같은 오류에 한 번).
  const logged = new Set();
  function part(fn) {
    const outer = touched;
    touched = [];
    try {
      return fn();
    } catch (e) {
      forget(...touched);
      version = ''; // 못 그린 부분이 있다: 바뀐 것이 없어도 다음 갱신 때 다시 받아 그린다(장면이 바뀐 뒤 늦게 난 오류도 마찬가지)
      const key = String((e && e.message) || e);
      if (!logged.has(key)) {
        logged.add(key);
        console.error(e);
      }
      return undefined;
    } finally {
      touched = outer;
    }
  }
  const setText = (node, text) => {
    if (node.textContent !== text) node.textContent = text;
  };
  const show = (node, on) => node.classList.toggle('hidden', !on);
  const replay = (node, cls) => {
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
  };
  // 숫자 상자(자리 수 × 0.67em)에서 글자가 실제로 차지하지 않는 폭(px). 왼쪽 가장자리를 다른 글과 맞출 때 쓴다.
  let ruler = null;
  function slackOf(node, text) {
    const cs = getComputedStyle(node);
    ruler = ruler || document.createElement('canvas').getContext('2d');
    ruler.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const size = parseFloat(cs.fontSize) || 0;
    const digits = text.replace(/[^0-9]/g, '').length;
    const box = (digits * 0.67 + (text.length - digits) * 0.3) * size;
    return Math.max(0, box - ruler.measureText(text).width - (parseFloat(cs.letterSpacing) || 0) * text.length);
  }
  // 살아 있는 큰 숫자: 자리 수만큼 폭을 잡아 두고(옆 글자가 움직이지 않게) 값이 바뀌면 굴린다. 처음에는 굴리지 않고 바로 쓴다.
  function setCount(node, to, jump) {
    const text = fmtNum(to);
    const digits = text.replace(/[^0-9]/g, '').length;
    node.style.minWidth = `${(digits * 0.67 + (text.length - digits) * 0.3).toFixed(2)}em`;
    if (node._to === to) return;
    const first = node._to === undefined || jump;
    node._to = to;
    if (first) {
      cancelAnimationFrame(node._roll || 0);
      node._num = to;
      node.textContent = text;
    } else LP.rollNumber(node, to);
  }

  // ===================================================================
  // 뼈대
  // ===================================================================
  const root = $('#root');
  root.className = 'stage st';
  root.dataset.room = 'lobby';

  // --- 슬라이드(청중이 보는 그림) ---
  const deckName = el('span', { class: 'st-deck' });
  const kindDot = el('i');
  const kindName = el('span', { class: 'st-kind' });
  // 연결 상태: 슬라이드에서는 위 줄에, 대기실에서는 제목 옆에 같은 말을 띄운다
  const connNode = () => el('span', { class: 'st-conn hidden' }, el('i'), el('span'), el('a', { class: 'hidden', href: '/login?next=%2Fapp', target: '_blank', rel: 'noopener', text: '새 창에서 로그인' }));
  const conn = connNode();
  const lobbyConn = connNode();
  const eyebrow = el('div', { class: 'st-eyebrow' }, logo(), deckName, kindDot, kindName, conn);
  // 주소는 낱말(점으로 나뉜 마디) 안에서 끊기지 않는다: 마디마다 묶어 두고, 자리가 모자랄 때만 점 뒤에서 줄을 바꾼다
  const hostName = (cls) => el('span', { class: 'st-url' + (cls ? ' ' + cls : '') }, location.host.split('.').flatMap((w, i, all) => [el('span', { text: w + (i < all.length - 1 ? '.' : '') }), document.createElement('wbr')]));
  const hostOne = location.host.length <= 32; // 포트까지 붙어도 이만큼은 한 줄이다
  const ticketHost = hostName(hostOne ? 'is-one' : '');
  const hostWide = Math.min(20, Math.max(10.8, hostOne ? location.host.length * 0.48 : 0, ...location.host.split('.').map((w) => (w.length + 1) * 0.55))); // 표의 글 폭(글자 크기의 배수): 가장 긴 마디가 한 줄에 들어가게
  const ticketCode = el('b');
  const ticketQr = el('div', { class: 'qr' });
  const ticket = el('button', { class: 'st-ticket', type: 'button', 'aria-label': '참여 안내 크게 보기' }, el('div', { class: 'st-ticket-txt' }, ticketHost, ticketCode), ticketQr);
  const question = el('h1', { class: 'st-q disp' });
  const sub = el('p', { class: 'st-sub hidden' });
  const clockWrap = el('div', { class: 'st-clockwrap hidden' });
  const viz = el('div', { class: 'st-viz' });
  const collect = el('aside', { class: 'st-collect is-off', 'aria-live': 'off' });
  const winners = el('div', { class: 'st-winners hidden' });
  const ready = el('div', { class: 'st-ready hidden', 'aria-live': 'off' });
  const main = el('div', { class: 'st-main' }, viz, collect, ready);
  const posText = el('span', { class: 'st-pos' });
  const dots = el('div', { class: 'st-dots' });
  const qCount = el('span', { class: 'st-qcount hidden' }, icon('chat', 18), el('b'));
  const status = el('div', { class: 'st-status' });
  const foot = el('footer', { class: 'st-foot' }, el('div', { class: 'st-prog' }, posText, dots, qCount), status);
  const slideEl = el('div', { class: 'st-slide hidden' }, eyebrow, ticket, question, sub, clockWrap, main, winners, foot);

  slideEl.style.setProperty('--tk', hostWide.toFixed(1));

  const rxLayer = el('div', { class: 'st-rx', 'aria-hidden': 'true' });
  const layer = el('div', { class: 'st-layer' }); // 대기실 · 마무리 · 참여 안내 · 질문 목록 · 단축키 · 빈 화면
  const tools = el('div', { class: 'st-tools st-chrome', role: 'toolbar', 'aria-label': '발표 도구' });
  const handle = el('button', { class: 'st-handle st-chrome', type: 'button', 'aria-label': '발표 도구 열기' }, icon('up', 18), el('span', { text: '도구' }));
  const ui = el('div', { class: 'st-ui st-chrome' }); // 메뉴와 대화창(무대 테마를 따라가도록 무대 안에 둔다)
  put(root, slideEl, rxLayer, layer, handle, tools, ui);

  // ===================================================================
  // 서버와 주고받기
  // ===================================================================
  const isOffline = (e) => !e.status || (e.status >= 502 && e.status <= 504);
  const WAIT_MS = 6000; // 답이 오지 않는 요청은 이만큼만 기다린다(막힌 연결 하나가 갱신을 통째로 세우지 않게)
  function call(method, url, body) {
    let t = 0;
    const late = new Promise((_, no) => { t = setTimeout(() => no(Object.assign(new Error('응답이 늦어요'), { offline: true })), WAIT_MS); });
    return Promise.race([api(method, url, body), late]).finally(() => clearTimeout(t));
  }
  const TWICE_MS = 350; // 이보다 빨리 거듭된 '다음'은 한 번 누른 것으로 본다(두 번 눌린 키, 화면이 막 바뀐 줄 모르고 누른 키)
  const SKIP_MS = 1500; // 이 안에 이어 누르면 장을 잇달아 넘기는 중이다: 느린 회선에서 앞서 누른 것이 이제야 바뀌었더라도 막지 않는다
  const QUIZ_MS = 900; // 퀴즈는 한 걸음도 되돌릴 수 없다: 문제가 막 나왔거나, 보기가 막 열렸거나, 정답이 막 공개된 줄 모르고 누른 키를 더 오래 흘려보낸다
  const spot = (v) => `${v.started}|${v.index}|${v.slide.type === 'quiz' ? v.phase : ''}`; // 지금 어느 장면인가(슬라이드와 퀴즈 단계)
  let sceneAt = 0; // 마지막으로 장면이 바뀐 때
  let calmMs = 0; // 그 장면에서 '다음'을 받지 않는 동안

  // 무대를 잠깐 덮어 둔 것(참여 안내, 빈 화면, 단축키)은 장면이 바뀌면 걷는다: 휴대폰 리모컨으로 넘겨도 새 질문이 가려지지 않는다.
  // 열어 둔 메뉴와 확인 창도 누가 넘겼으면 걷는다. 다만 세던 시간이 다 되어 저절로 바뀐 것(byItself)이면 누르려던 것이 사라지지 않게 둔다
  let dialog = null; // 열려 있는 창을 닫는 함수
  function uncover(byItself) {
    lobbyOpen = false;
    if (keysOpen) toggleKeys(false);
    if (blank) toggleBlank(false);
    if (byItself) return;
    closeMenu();
    if (dialog) dialog(null);
  }
  const byItself = (a, b) => a.index === b.index && b.slide.type === 'quiz' && ((a.phase === 'ready' && b.phase === 'open') || (a.phase === 'open' && b.phase === 'result'));

  function apply(r) {
    if (r.status === 'ended') {
      if (!ended) {
        ended = true;
        renderClosing(r);
      }
      return;
    }
    if (version && r.v < version) return; // 먼저 보낸 요청의 답이 늦게 왔다: 지나간 장면으로 돌아가지 않는다
    version = r.v;
    window.__lpVersion = r.v;
    const was = view;
    view = r;
    if (was && was.slide.id === r.slide.id) for (const k of Object.keys(FLIPS)) if (FLIPS[k](was) !== FLIPS[k](r)) flipped[k] = Date.now();
    if (was && spot(was) !== spot(r)) {
      sceneAt = Date.now();
      calmMs = r.slide.type === 'quiz' && r.phase !== 'board' ? QUIZ_MS : TWICE_MS;
      uncover(byItself(was, r));
    } else if (was && r.highlight && r.highlight !== was.highlight) uncover(true); // 리모컨으로 크게 띄운 질문이 참여 안내에 가려지지 않게
    if (testMode && realOnly(r)) {
      testMode = false;
      forget('main', 'foot', 'collect', 'tools');
    }
    const first = !was;
    if (r.now) skew = r.now - Date.now();
    if (r.people) people = r.people;
    if (r.pk) pk = r.pk;
    if (first && !r.started) wake('full', 6000); // 시작 전에는 도구가 어디 있는지 보여 준다. 발표 중에 새로 고쳤을 때는 마우스를 움직일 때까지 숨어 있다
    render();
    booted = true;
    if (first && r.started) loadTitles().then(() => { forget('kind', 'sub'); render(); }).catch(() => {}); // 대기실을 거치지 않고 열렸다(새로 고침): 몇 번째 문제인지 세려면 제목 목록이 있어야 한다
  }
  // 받은 상태를 그린다. 그리다가 난 오류가 통신 오류로 묻히거나 갱신을 세우지 않게 여기서 받아 낸다
  let booted = false;
  const take = (r) => part(() => apply(r));

  // 갱신. 보통은 INTERVAL마다, 남은 시간이 끝나는 순간처럼 바뀔 때를 아는 경우에는 그때 바로 한 번 더 받는다.
  let loopTimer = 0;
  let loopAt = 0;
  let loading = false;
  let wantAt = 0;
  function plan() {
    if (loading || ended) return;
    clearTimeout(loopTimer);
    const at = wantAt ? Math.min(loopAt, wantAt) : loopAt;
    loopTimer = setTimeout(loop, Math.max(0, at - Date.now()));
  }
  function pollIn(ms) {
    const at = Date.now() + ms;
    wantAt = wantAt ? Math.min(wantAt, at) : at;
    plan();
  }
  async function loop() {
    loading = true;
    wantAt = 0;
    loopAt = Date.now() + INTERVAL;
    let r = null;
    let up = false;
    try {
      r = await call('GET', `/api/host/sessions/${sid}/view?v=${version}&pk=${pk}`);
      up = true;
    } catch (e) {
      if (e.status === 404) return lost();
      if (e.status === 401) signedOut();
      else missed();
    }
    if (r) take(r);
    if (up) {
      linked();
      flush();
    }
    loading = false;
    plan();
    return undefined;
  }
  window.addEventListener('online', () => pollIn(0));
  // 가려져 있던 창의 타이머는 브라우저가 늦춘다: 다시 보이면 1초를 기다리지 않고 바로 지금 장면을 받는다.
  // 발표하는 동안 PC와 프로젝터가 절전으로 꺼지지 않게도 한다(지원하는 브라우저에서만)
  const keepAwake = async () => {
    try {
      if (navigator.wakeLock) await navigator.wakeLock.request('screen');
    } catch (e) { /* 절전 모드 등: 없어도 된다 */ }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    pollIn(0);
    keepAwake();
  });
  keepAwake();

  // --- 연결 알림: 두 번 이어 실패하거나 누른 조작이 못 갔을 때부터. 5초가 넘으면 끊겼다고 말한다 ---
  let fails = 0;
  let downAt = 0;
  function sayConn(text, login) {
    for (const node of [conn, lobbyConn]) {
      setText(node.children[1], text);
      show(node.lastChild, !!login);
      show(node, !!text);
    }
  }
  // 발표하는 사이에 로그인이 풀렸다(비밀번호를 바꿨거나 계정이 막혔다): 모두가 보는 화면을 로그인 화면으로 바꾸지 않는다.
  // 장면은 그대로 두고 알리기만 한다. 다른 창에서 로그인하면 다음 갱신부터 저절로 이어진다.
  LP.onLogout = () => !!view;
  function signedOut() {
    if (!downAt) downAt = Date.now();
    sayConn('로그인이 풀렸어요', true);
  }
  function missed(now) {
    fails++;
    if (!downAt) downAt = Date.now();
    if (fails >= 2 || now) sayConn(Date.now() - downAt >= 5000 ? '연결이 끊겼어요 · 이어지면 바로 따라가요' : '연결을 확인하고 있어요');
    expire();
  }
  function linked() {
    if (!downAt) return;
    fails = 0;
    downAt = 0;
    sayConn('');
  }
  // 없는 발표: 갈 곳을 알려 주는 화면을 남긴다(저절로 다른 곳으로 가지 않는다).
  function lost() {
    ended = true;
    clear(layer).appendChild(el('div', { class: 'st-lost st-chrome' }, LP.emptyState({ title: '발표를 찾지 못했어요', text: '이미 지워졌거나 주소가 잘못됐어요.', action: el('a', { class: 'btn primary', href: '/app', text: '내 발표 자료로' }) })));
  }

  // --- 조작: 차례로 보낸다. 앞선 요청의 답이 온 뒤의 상태를 보고 다음 조작을 정한다 ---
  // 연결이 끊겨 못 간 조작은 맨 앞에 그대로 두었다가, 다음 갱신이 성공하면 다시 보낸다(15초까지).
  const KEEP_MS = 15000;
  // 답만 못 받았을 뿐 서버에는 닿은 조작일 수도 있다: 조작마다 번호(once)를 붙여, 서버가 같은 번호를 두 번 하지 않게 한다(두 번 넘어가거나 두 번 지우지 않는다)
  // 누른 것은 누를 때 보던 장면(seen)의 것이다. 그때 내가 먼저 누른 '다음'(after)이 가는 중이었으면 그것이 데려다준 장면(landed)의 것이다.
  // 다른 기기가 넘긴 장면으로는 옮겨 타지 않는다: 본 적 없는 질문의 정답이 나오거나 한 장을 건너뛰지 않게. 그럴 때는 서버가 하지 않고(late) 알려 준다
  const queue = []; // {kind, at, seen, after, make(장면, 옮겨졌나) → [type, extra] | null, cmd, base(가리키는 장면), landed}
  const MOVES = ['next', 'prev', 'goto'];
  const RETRY_MS = 700;
  const TAG = Math.random().toString(36).slice(2, 10);
  let sent = 0;
  let busy = false;
  let stalled = false;
  const adds = (kind) => /^(next|prev|timer)/.test(kind); // 누른 만큼 쌓이는 것. 켜고 끄는 것은 거듭 눌러도 한 번과 같다
  const lastOf = (test) => queue.filter(test).pop();
  function enqueue(make, kind) {
    if (ended || !view || queue.length >= 6) return;
    const now = Date.now();
    // 바로 이어 누른 '다음'은 잇달아 넘기는 것이다. 반응이 없어 한참 뒤에 다시 누른 것은 한 번 누른 것이다: 이어졌을 때 여러 장을 건너뛰지 않는다
    const before = adds(kind) && lastOf((j) => j.kind === kind);
    if (before && (stalled || now - before.at > RETRY_MS)) return;
    queue.push({ make, kind, at: now, seen: view, after: lastOf((j) => MOVES.includes(j.kind)) });
    pump();
  }
  async function pump() {
    if (busy || stalled) return;
    busy = true;
    while (queue.length && !ended) {
      const job = queue[0];
      if (!job.cmd) {
        job.base = (job.after && job.after.landed) || job.seen;
        const c = job.make(job.base, spot(job.base) !== spot(job.seen));
        if (!c) {
          queue.shift();
          continue;
        }
        job.cmd = Object.assign({ type: c[0], once: TAG + ++sent }, c[1]);
      }
      let r = null;
      try {
        r = await call('POST', `/api/host/sessions/${sid}/command?pk=${pk}`, job.cmd);
      } catch (e) {
        if (isOffline(e)) {
          if (job.cmd.type === 'goto') job.cmd.from = spot(job.base); // 못 가고 있던 사이 리모컨으로 넘겼으면, 이어진 뒤에 도로 끌고 가지 않는다
          queue.splice(0, queue.length, ...queue.filter((j, i) => !adds(j.kind) || queue.findIndex((x) => x.kind === j.kind) === i)); // 끊긴 줄 모르고 잇달아 누른 것도 하나만 남긴다
          stalled = true;
          missed(true);
          break;
        }
        queue.length = 0;
        toast(e.message, true);
        break;
      }
      if (queue[0] === job) queue.shift();
      if (!r) continue;
      if (!r.late) job.landed = r;
      take(r);
      LP.passedBy(job.cmd, r);
    }
    busy = false;
  }
  function expire() {
    const n = queue.length;
    while (queue.length && Date.now() - queue[0].at > KEEP_MS) queue.shift();
    if (queue.length < n) toast('연결이 끊긴 동안 누른 것은 넘어가지 못했어요. 이어지면 다시 눌러 주세요', true);
  }
  function flush() {
    if (!stalled) return;
    expire();
    stalled = false;
    pump();
  }
  const command = (type, extra) => enqueue(() => [type, extra], type);
  // 다음 · 이전 · 정답 보기는 가리키는 장면(from)을 함께 보낸다. 그새 장면이 바뀐 서버는 아무것도 하지 않는다:
  // 답을 못 받아 다시 보냈거나, 리모컨과 함께 눌렸거나, 시간이 다 되어 정답이 막 나온 때에도 한 번 누른 것은 한 걸음이다.
  // 내가 먼저 누른 것에 이어 넘기다가 퀴즈가 나왔으면 버린다(아직 못 본 문제가 시작되지 않게).
  function step(kind, make) {
    enqueue((v, moved) => {
      if (moved && v.slide.type === 'quiz') return null;
      const c = make ? make(v) : [kind];
      return c && [c[0], Object.assign({ from: spot(v) }, c[1])];
    }, kind);
  }
  const prev = () => step('prev');
  // 켜고 끄는 조작은 누를 때 보이던 모습을 뒤집어 "켜라" 또는 "꺼라"로 보낸다: 두 번 눌리거나 반응이 늦어 한 번 더 눌러도 제자리로 돌아오지 않는다.
  // 방금 바뀐 줄 모르고 누른 것(리모컨으로 막 바꿨다)도 흘려보낸다. 어느 슬라이드의 것인지(slide)도 함께 보낸다
  const FLIPS = { hide: (v) => v.hidden, close: (v) => v.closed + '|' + v.voting, reveal: (v) => v.shown + '|' + v.voting };
  const flipped = {}; // 저마다 마지막으로 바뀐 때
  function flip(kind, make, send) {
    if (!view || Date.now() - (flipped[kind] || 0) < TWICE_MS) return;
    (send || enqueue)(make, kind);
  }
  const hasAnswer = (v) => !!v.slide.config.hasCorrect && v.slide.type !== 'quiz' && !v.votable;
  const answerShown = (v) => hasAnswer(v) && v.shown; // 정답을 보여 주는 동안에는 답을 받지 않는다
  const toggleHide = () => flip('hide', (v) => (v.started && POLL.includes(v.slide.type) ? ['hide', { on: !v.hidden, slide: v.slide.id }] : null));
  const voteOver = (v) => v.voting === 2; // 공감 투표까지 끝난 주관식: 응답도 투표도 더 받지 않는다. 마감을 풀면("다시 받기") 응답을 받던 때로 돌아간다
  const isShut = (v) => (v.voting ? voteOver(v) : v.closed);
  const toggleClose = () => flip('close', (v) => (answerShown(v) ? null : ['close', { on: !isShut(v), slide: v.slide.id }]));
  const noVote = (v) => v.votable && v.voting !== 1 && !v.canVote; // 고를 의견이 없다
  const reveal = () => {
    if (view && noVote(view)) return toast('응답이 들어오면 공감 투표를 시작할 수 있어요', true);
    return flip('reveal', (v) => ['reveal', Object.assign({ slide: v.slide.id }, hasAnswer(v) ? { on: !v.shown } : v.votable ? { on: v.voting !== 1 } : null)], (make, kind) => step(kind, make));
  };
  const setTimer = (seconds) => enqueue((v) => (answerShown(v) || (seconds && voteOver(v)) ? null : ['timer', { seconds, slide: v.slide.id }]), 'timer' + seconds);

  async function loadTitles() {
    if (!titles) titles = (await call('GET', `/api/host/sessions/${sid}/view?peek=1&pk=${pk}`)).slideTitles || [];
    return titles;
  }

  // ===================================================================
  // 위 줄 · 참여 안내 · 질문
  // ===================================================================
  function quizSeat(v) {
    if (!titles) return null;
    const list = titles.map((t, i) => (t.type === 'quiz' ? i : -1)).filter((i) => i >= 0);
    const at = list.indexOf(v.index);
    return at < 0 ? null : { at: at + 1, of: list.length };
  }
  function kindOf(v) {
    const s = v.slide;
    if (s.type === 'content') return '';
    if (s.type === 'quiz') {
      const seat = quizSeat(v);
      if (v.phase === 'board' && v.final) return '퀴즈 결과';
      return seat && seat.of > 1 ? `퀴즈 · ${seat.of}문제 중 ${seat.at}번째` : '퀴즈';
    }
    return TYPE_NAMES[s.type] || '';
  }
  const TIE = '점수가 같으면 빨리 맞힌 사람이 앞이에요';
  function titleOf(v) {
    if (v.slide.type === 'quiz' && v.phase === 'board') return v.final ? '최종 순위' : '지금 순위';
    return v.slide.question || '';
  }
  function renderChrome(v) {
    if (changed('title', v.title)) deckName.textContent = v.title;
    const kind = kindOf(v);
    if (changed('kind', kind)) {
      kindName.textContent = kind;
      show(kindDot, !!kind);
    }
    if (changed('code', v.code)) {
      ticketCode.textContent = fmtCode(v.code);
      put(clear(ticketQr), qrSvg(joinUrl(v.code), { margin: 0 }));
    }
    const corner = joinBar && !(v.slide.type === 'content' && v.slide.config.layout === 'join'); // 참여 안내 슬라이드에는 더 큰 것이 가운데에 있다
    if (changed('ticket', corner)) {
      show(ticket, corner);
      slideEl.classList.toggle('no-ticket', !corner);
    }
    const text = titleOf(v);
    const own = Viz.ownsTitle(v.slide);
    const board = v.slide.type === 'quiz' && v.phase === 'board';
    if (changed('q', text + '|' + own + '|' + board)) {
      question.textContent = text;
      question.className = 'st-q disp' + (board ? '' : LP.questionTier(text)) + (!text || own ? ' hidden' : '');
    }
    // 최종 순위의 작은 머리말
    const subText = board && v.final ? `${v.quizzes ? `퀴즈 ${v.quizzes}문제 · ` : ''}${people_(v.joined)} 참여` : '';
    if (changed('sub', subText + v.tie)) {
      put(clear(sub), subText, el('br'), v.tie ? TIE : '함께해 주셔서 고마워요');
      show(sub, !!subText);
    }
    // 진행 위치
    const qn = v.settings.qna === 'all' && v.slide.type !== 'qna' ? v.qnaCount : 0;
    if (changed('pos', v.index + '/' + v.total + '/' + (qn > 0))) {
      posText.textContent = `${v.index + 1} / ${v.total}`;
      drawProgress(dots, v.index, v.total, qn > 0 ? 0 : 12);
    }
    // 모든 슬라이드에서 질문을 받는 발표: 올라온 질문 수를 조용히 알린다
    if (changed('qn', qn)) {
      const grew = qCount._n !== undefined && qn > qCount._n;
      qCount._n = qn;
      qCount.lastChild.textContent = `질문 ${fmtNum(qn)}개`;
      show(qCount, qn > 0);
      if (grew) replay(qCount, 'is-new');
    }
  }
  // 슬라이드가 적으면 한 장에 점 하나, 많으면 짧은 띠 하나로(아랫줄 가운데는 발표 도구가 쓰는 자리라 비워 둔다)
  function drawProgress(box, index, total, max) {
    clear(box);
    const bar = total > max;
    box.classList.toggle('is-bar', bar);
    if (bar) box.appendChild(el('i', { style: { width: `${((index + 1) / total) * 100}%` } }));
    else for (let i = 0; i < total; i++) box.appendChild(el('i', { class: i === index ? 'on' : i < index ? 'done' : '' }));
  }
  function applyTheme(v, room) {
    const cls = 'present theme-' + LP.themeOf(v.settings.theme);
    if (document.body.className !== cls) document.body.className = cls;
    if (root.dataset.room !== room) root.dataset.room = room;
  }
  function roomOf(v) {
    if (!v.started) return 'lobby';
    if (v.slide.type === 'quiz' && v.phase === 'board') return 'rank';
    return LP.roomOf(v.slide.type);
  }

  // ===================================================================
  // 타이머 줄: 남은 시간만큼 찬 띠와, 그 끝을 타고 가는 숫자 원판
  // ===================================================================
  let clockRaf = 0;
  let clockTimer = 0;
  let clock = null;
  const durText = (ms) => {
    const s = Math.round(ms / 1000);
    return s < 60 ? `${s}초` : s % 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s / 60}분`;
  };
  function renderClock(v) {
    const on = !!(v.started && v.deadline && v.timerMs);
    const board = v.phase === 'board';
    if (!changed('clock', on + '|' + v.deadline + '|' + v.timerMs + '|' + board)) return on;
    cancelAnimationFrame(clockRaf);
    clearTimeout(clockTimer);
    if (!on) {
      // 같은 슬라이드에서 타이머가 끝나면 줄이 접히며 사라진다(퀴즈에서는 그 자리에 "N명이 맞혔어요"가 펼쳐진다).
      // 순위표로 곧장 넘어갔으면 접지 않고 치운다: 순위표는 높이에 맞춰 줄 수를 정하므로 처음부터 제 높이를 받아야 한다
      if (!clockWrap.classList.contains('hidden') && memo.mainSlide === v.slide.id && !board && !reduced()) {
        clockWrap.classList.add('is-closing');
        clockTimer = setTimeout(() => {
          clockWrap.classList.remove('is-closing');
          show(clockWrap, false);
          forget('main');
          part(() => view && !ended && renderMain(view)); // 넓어진 자리에 차트를 다시 맞춘다
          part(() => view && !ended && renderFoot(view)); // 순위표의 줄 수가 달라졌으면 아랫줄의 '상위 N명'도 함께
        }, 260);
      } else {
        clockWrap.classList.remove('is-closing');
        show(clockWrap, false);
      }
      return on;
    }
    clockWrap.classList.remove('is-closing');
    clockWrap.classList.toggle('is-slim', v.slide.type !== 'quiz' && (v.slide.config.options || v.slide.config.items || []).length > 7);
    show(clockWrap, true);
    if (!clock) {
      clock = { fill: el('i'), num: el('b'), end: el('span', { class: 't-end' }) };
      clock.disc = el('div', { class: 'st-clock', 'aria-live': 'off' }, clock.num);
      put(clockWrap, el('div', { class: 't-rail' }, el('div', { class: 't-track' }, clock.fill), clock.disc), clock.end);
    }
    clock.end.textContent = durText(v.timerMs);
    const deadline = v.deadline;
    const total = v.timerMs;
    let lastSec = -1;
    const tick = () => {
      if (!view || view.deadline !== deadline || ended) return;
      const left = Math.max(0, deadline - (Date.now() + skew));
      const p = Math.min(1, left / total);
      clockWrap.style.setProperty('--p', p.toFixed(4));
      const sec = Math.ceil(left / 1000);
      if (sec !== lastSec) {
        lastSec = sec;
        const text = sec >= 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : String(sec);
        clock.num.textContent = text;
        clock.disc.classList.toggle('is-long', text.length > 2);
        clock.disc.classList.toggle('is-over', left <= 0);
        if (sec <= 5 && sec > 0 && !reduced()) replay(clock.disc, 'is-beat'); // 마지막 5초는 1초마다 한 번 뛴다
      }
      if (left > 0) clockRaf = requestAnimationFrame(tick);
      else pollIn(150); // 시간이 다 됐다: 1초를 기다리지 않고 바로 다음 장면을 받는다
    };
    tick();
    return on;
  }

  // ===================================================================
  // 진행자 자리: 응답을 기다리는 동안 진행자 캐릭터가 말하고, 몇 명이 답했는지 센다
  // ===================================================================
  const ASK = {
    choice: '휴대폰에서 하나를 골라 주세요', wordcloud: '떠오르는 단어를 보내 주세요', open: '휴대폰으로 생각을 보내 주세요', scale: '휴대폰에서 점수를 매겨 주세요',
    ranking: '휴대폰에서 순위를 매겨 주세요', points: '휴대폰에서 점수를 나눠 주세요', grid: '휴대폰에서 자리를 골라 주세요', pin: '휴대폰에서 그림을 눌러 주세요', number: '휴대폰에 숫자를 적어 주세요',
  };
  // 답이 오기 전에도 읽을 것이 있는 유형(보기·문항·그림·좌표): 그것을 먼저 보여 주고 진행자는 오른쪽에 선다. 나머지는 첫 응답 전까지 가운데에 선다
  const SIDE = ['choice', 'ranking', 'points', 'scale', 'pin', 'grid'];
  const BOXED = ['scale', 'pin', 'grid']; // 그 가운데 차트가 진행자 자리를 스스로 비우지 않는 유형: 상자의 폭을 줄여 준다
  const sideType = (s) => SIDE.includes(s.type);
  const gone = new Set(); // 진행자가 이미 자리를 비킨 슬라이드
  const firstAt = new Map(); // 슬라이드 → 첫 답을 본 때(0 = 아직 답이 없다)
  const CHART_MS = 6000;
  let chartTimer = 0;
  function askText(v) {
    const s = v.slide;
    if (v.voting === 1) return '휴대폰에서 마음에 드는 의견에 공감해 주세요';
    if (v.voting === 2) return '공감 투표가 끝났어요';
    if (v.closed || answerShown(v)) return '응답이 마감됐어요';
    if (s.type === 'choice' && s.config.multi) return '휴대폰에서 여러 개를 골라 주세요';
    return ASK[s.type] || '휴대폰으로 답해 주세요';
  }
  // 지금 진행자 자리에 무엇을 둘지. null이면 비운다.
  function collectPlan(v, tally) {
    const s = v.slide;
    if (!v.started) return null;
    if (s.type === 'quiz') {
      if (v.phase === 'wait') return { at: 'center', say: '곧 시작할게요', n: v.participants, a: '명이', b: '기다리고 있어요', note: s.config.scoring === 'flat' ? '맞히면 모두 같은 점수를 받아요' : '빨리 맞힐수록 점수가 높아요', meter: false };
      if (v.phase === 'open' && s.config.mode === 'type') return { at: 'center', say: '휴대폰에 답을 적어 주세요', n: v.answered, a: '명이', b: '답을 보냈어요', meter: true };
      return null;
    }
    if (!POLL.includes(s.type) || testMode) return null;
    const side = sideType(s);
    const plan = { at: side ? 'side' : 'center', say: askText(v), n: v.answered, a: '명이', b: '답했어요', meter: true };
    if (!v.answered) {
      gone.delete(s.id);
      firstAt.set(s.id, 0);
    } else if (!booted) gone.add(s.id); // 발표 중에 새로 고쳤다: 이미 답이 있으니 바로 차트다
    else if (!firstAt.get(s.id)) firstAt.set(s.id, Date.now());
    if (!tally) {
      if (v.answered) gone.add(s.id); // 가린 결과를 보이게 하면 바로 차트다
      return (v.closed || answerShown(v)) && !v.answered && side ? null : plan; // 결과를 가려 둔 동안에는 끝까지 남아 수만 센다
    }
    if (v.shown || v.voting) return null;
    if (!v.answered) return v.closed && side ? null : plan;
    if (!side || v.closed || gone.has(s.id)) return null;
    // 차트에 자리를 내주는 때: 세 명이 답했거나, 방의 40%가 답했거나, 첫 답이 오고 6초가 지났다
    const left = firstAt.get(s.id) + CHART_MS - Date.now();
    if (v.answered >= 3 || v.answered >= v.participants * 0.4 || left <= 0) {
      gone.add(s.id);
      return null;
    }
    clearTimeout(chartTimer);
    chartTimer = setTimeout(() => part(() => view && !ended && scene.key === sceneKey(view) && paintSlide(view)), left + 20);
    return plan;
  }
  let cp = null; // 진행자 자리의 요소들
  function buildCollect() {
    const num = el('b', { class: 'numbox' }); // 숫자가 이 묶음의 첫 <b>다(.st-hero b)
    const lineA = document.createTextNode('');
    const lineB = el('b');
    cp = {
      bubble: el('div', { class: 'st-bubble' }),
      host: Avatars.face(HOST, 'st-host'),
      num, lineA, lineB,
      hero: el('p', { class: 'st-hero st-lock' }, num, el('span', null, lineA, lineB)),
      fill: el('i'),
      faces: el('span', { class: 'st-faces' }),
      text: el('span'),
      map: new Map(),
    };
    cp.track = el('div', { class: 'st-track big' }, cp.fill);
    cp.arrivals = el('p', { class: 'st-arrivals' }, cp.faces, cp.text);
    put(collect, cp.bubble, cp.host, cp.hero, cp.track, cp.arrivals);
  }
  // 방금 답한 사람들의 원판: 같은 캐릭터는 그대로 두고, 새로 온 것만 튀어 들어온다
  function syncFaces(box, map, codes, popNew) {
    const want = new Set(codes);
    for (const [code, node] of map) {
      if (!want.has(code)) {
        node.remove();
        map.delete(code);
      }
    }
    codes.forEach((code, i) => {
      let node = map.get(code);
      if (!node) {
        node = Avatars.el(code);
        if (popNew && !reduced()) {
          node.classList.add('is-pop');
          node.addEventListener('animationend', () => node.classList.remove('is-pop'), { once: true });
        }
        map.set(code, node);
      }
      if (box.children[i] !== node) box.insertBefore(node, box.children[i] || null); // 이미 제자리면 건드리지 않는다
    });
  }
  function renderCollect(v, plan) {
    if (!plan) {
      if (changed('collect', 'off')) {
        collect.classList.add('is-off');
        main.dataset.collect = '';
      }
      return;
    }
    if (!cp) buildCollect();
    const recent = v.recent || [];
    const of = Math.max(v.participants, plan.n);
    const sig = [plan.at, plan.say, plan.n, plan.a, plan.b, plan.note || '', plan.meter, of, recent.join(','), layoutV].join('|');
    const fresh = memo.collect === 'off' || memo.collect === undefined;
    if (!changed('collect', sig)) return;
    if (collect.dataset.at !== plan.at) collect.dataset.at = plan.at;
    if (main.dataset.collect !== plan.at) main.dataset.collect = plan.at;
    setText(cp.bubble, plan.say);
    setText(cp.lineA, plan.a);
    setText(cp.lineB, plan.b);
    const grew = cp.num._to !== undefined && plan.n > cp.num._to;
    setCount(cp.num, plan.n, fresh);
    if (grew && !reduced()) replay(cp.host, 'is-hop'); // 답이 올 때마다 진행자가 한 번 뛴다
    show(cp.track, plan.meter);
    cp.fill.style.width = `${of ? Math.min(100, (plan.n / of) * 100) : 0}%`;
    syncFaces(cp.faces, cp.map, plan.meter ? recent : [], !fresh);
    const tail = plan.note ? plan.note : !plan.meter ? '' : v.participants ? `${people_(of)} 중 ${people_(plan.n)}` : '';
    setText(cp.text, recent.length && plan.meter ? `방금 답했어요 · ${tail}` : tail);
    show(cp.arrivals, !!(tail || recent.length));
    if (cp.arrivals.offsetWidth > collect.clientWidth) setText(cp.text, tail); // 자리가 좁으면 얼굴과 수만 남긴다
    collect.classList.remove('is-tight');
    collect.classList.toggle('is-tight', cp.hero.offsetWidth > collect.clientWidth); // 세 자리 수가 칸을 넘으면 숫자를 한 단계 줄인다
    collect.classList.toggle('is-low', main.clientHeight < parseFloat(getComputedStyle(posText).fontSize) * 21);
    collect.classList.remove('is-off');
  }

  // ===================================================================
  // 퀴즈 준비: 3 → 2 → 1. 남은 시간은 서버가 준 readyMs에서 센다
  // ===================================================================
  let rd = null;
  let readyEnd = 0;
  let readyTimer = 0;
  function renderReady(v) {
    const on = v.started && v.slide.type === 'quiz' && v.phase === 'ready';
    if (on) { // 갱신이 올 때마다 남은 시간을 맞추되, 잔떨림은 무시한다
      const end = Date.now() + (v.readyMs || 0);
      if (!readyEnd || Math.abs(end - readyEnd) > 250) readyEnd = end;
    }
    if (!changed('ready', on ? v.slide.id : '')) return;
    clearTimeout(readyTimer);
    show(ready, on);
    if (!on) {
      readyEnd = 0;
      return;
    }
    if (!rd) {
      rd = { num: el('b'), say: el('p') };
      rd.disc = el('div', { class: 'rd-disc' }, rd.num);
      put(ready, el('div', { class: 'rd-row' }, Avatars.face(Avatars.withMood(HOST, 3), 'rd-host'), rd.disc), rd.say);
    }
    setText(rd.say, v.slide.config.mode === 'type' ? '곧 답을 적을 수 있어요' : '곧 보기가 열려요');
    let last = 0;
    const tick = () => {
      if (!view || view.phase !== 'ready' || ended) return;
      const left = readyEnd - Date.now();
      const n = Math.max(1, Math.ceil((left - 40) / 1000));
      if (n !== last) {
        last = n;
        setText(rd.num, String(n));
        if (!reduced()) replay(rd.disc, 'is-beat');
      }
      if (left > 40) readyTimer = setTimeout(tick, Math.max(30, left - (n - 1) * 1000 - 40 + 5));
      else {
        pollIn(60); // 준비가 끝나는 순간에 바로 보기를 받아 온다
        readyTimer = setTimeout(tick, 250);
      }
    };
    tick();
  }

  // ===================================================================
  // 퀴즈 정답 공개: 맞힌 사람 줄
  // ===================================================================
  let wn = null;
  function renderWinners(v) {
    const w = v.started && v.slide.type === 'quiz' && v.phase === 'result' && v.winners && v.winners.n > 0 ? v.winners : null;
    const sig = w ? JSON.stringify(w) : '';
    const fresh = changed('winners', sig);
    if (fresh) show(winners, !!w);
    if (!w) return false;
    if (fresh) fillWinners(w);
    if (changed('winfit', sig + '|' + layoutV)) fitWinners(w); // 창 크기가 바뀌었거나 질문 목록이 열렸을 때도 다시 맞춘다(연출은 되풀이하지 않는다)
    if (fresh) {
      // 문제 화면에서 막 넘어왔으면 타일이 다 뒤집힌 뒤에 차례로 나타난다
      winners.style.setProperty('--d', memo.mainPhase === 'open' && !reduced() ? '1100ms' : '0ms');
      replay(winners, 'is-in');
    }
    return true;
  }
  function fillWinners(w) {
    if (!wn) {
      wn = { row: el('div', { class: 'st-wrow' }), more: el('span', { class: 'st-wmore' }), fast: el('div', { class: 'st-fast' }) };
      put(winners, el('span', { class: 'st-wcap' }, icon('check', 24), '맞힌 사람'), wn.row, wn.more, wn.fast);
    }
    clear(wn.row);
    w.faces.forEach((code, i) => wn.row.appendChild(el('span', { class: 'st-wface', style: { '--i': String(i) } }, Avatars.el(code))));
    clear(wn.fast);
    if (w.fast) put(wn.fast, Avatars.el(w.fast.avatar), el('div', null, el('small', { text: `가장 빨랐어요 · ${(Math.max(0, w.fast.ms) / 1000).toFixed(1)}초` }), el('b', { text: w.fast.name })));
  }
  // 얼굴은 한 줄에 들어가는 만큼만 세우고 나머지는 '+N명'에 더한다: 가장 빨랐던 사람의 이름이 길수록 얼굴 자리가 줄어든다.
  // 얼굴은 작은 데서 커지며 나타나므로 지금 보이는 크기가 아니라 놓인 자리(offset)로 잰다
  function fitWinners(w) {
    const faces = [...wn.row.children];
    let n = faces.length;
    const say = () => setText(wn.more, w.n > n ? `+${fmtNum(w.n - n)}명` : '');
    for (const f of faces.filter((x) => x.classList.contains('hidden'))) {
      f.style.animation = 'none'; // 접어 두었던 얼굴을 다시 세운다: 처음의 연출을 되풀이하지 않는다
      show(f, true);
    }
    say();
    while (n > 1 && faces[n - 1].offsetLeft + faces[n - 1].offsetWidth - faces[0].offsetLeft > wn.row.clientWidth + 1) {
      show(faces[--n], false);
      say();
    }
  }

  // ===================================================================
  // 가운데: 차트
  // ===================================================================
  let layoutV = 0; // 창 크기가 바뀌면 차트를 다시 맞춘다
  let leaveTimer = 0;
  function bindHide(node, ask, text, cmd) { // 무대에 뜬 응답·단어를 눌러 가린다(발표자만 아는 조작: 보이는 표시는 없다)
    if (node._bound) return;
    node._bound = true;
    node.style.cursor = 'pointer';
    node.addEventListener('click', async () => {
      const slide = view.slide.id;
      if (await confirmBox(ask, text(), '가리기')) cmd(slide);
    });
  }
  function stageQna(box, q) { // Q&A 슬라이드: 질문을 누르면 크게 보인다. 승인·숨김 단추는 질문 목록 패널과 리모컨에만 둔다
    const row = box.parentNode;
    row._q = q;
    if (row._bound) return;
    row._bound = true;
    row.style.cursor = 'pointer';
    row.addEventListener('click', () => command('qna', { id: row._q.id, action: 'highlight', on: view.highlight !== row._q.id }));
  }
  // 차트에서 기다리는 그림으로 돌아갈 때(결과 가리기, 응답 지우기): 막대가 번호판으로 줄어드는 동안에는 새로 서는 진행자와 겹친다.
  // 그래서 보던 그림을 그대로 떼어 먼저 지우고, 기다리는 그림은 그다음에 나타나게 한다
  function liftChart(at) {
    const ghost = viz.cloneNode(false);
    Object.assign(ghost.style, { position: 'absolute', margin: '0', pointerEvents: 'none', left: viz.offsetLeft + 'px', top: viz.offsetTop + 'px', width: viz.offsetWidth + 'px', height: viz.offsetHeight + 'px' });
    ghost.append(...viz.childNodes);
    viz._v = null;
    main.append(ghost);
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 130, easing: 'ease-in', fill: 'forwards' }).onfinish = () => ghost.remove();
    const late = { duration: 260, delay: 120, easing: 'ease-out', fill: 'backwards' };
    viz.animate([{ opacity: 0 }, { opacity: at === 'side' ? 1 : 0 }], late);
    collect.animate([{ opacity: 0 }, { opacity: 1 }], late);
  }
  function renderMain(v) {
    const s = v.slide;
    const quiz = s.type === 'quiz';
    const tally = testMode && POLL.includes(s.type) ? Viz.sample(Object.assign({}, s, { config: Object.assign({}, s.config, { correct: null }) }), v.index + 3) : v.tally; // 예시 응답이 정답을 귀띔하지 않게 한다
    const plan = collectPlan(v, tally);
    if (memo.full === s.id && plan && !reduced()) liftChart(plan.at);
    memo.full = tally && !plan && !quiz ? s.id : '';
    const clockOn = renderClock(v);
    const winOn = renderWinners(v);
    // 진행자가 비켜난 직후 260ms 동안은 막대를 아직 방 전체 기준으로 둔다(비킨 다음에 막대가 다시 자란다)
    let collecting = !!plan && plan.at === 'side';
    if (!collecting && memo.wasSide === s.id && !leaveTimer && tally && !reduced()) {
      leaveTimer = setTimeout(() => {
        leaveTimer = 0;
        memo.wasSide = '';
        forget('main');
        part(() => view && !ended && renderMain(view));
      }, 260);
    }
    renderReady(v);
    if (collecting) memo.wasSide = s.id;
    else if (memo.wasSide !== s.id) memo.wasSide = '';
    if (leaveTimer) collecting = true;
    renderCollect(v, plan);
    if (changed('type', s.type)) main.dataset.type = s.type;
    const boxed = collecting && BOXED.includes(s.type);
    if (changed('side', boxed)) main.classList.toggle('has-side', boxed);

    const phase = quiz ? v.phase : 'poll';
    const veil = quiz && (v.phase === 'wait' || v.phase === 'ready'); // 퀴즈는 시작 전에 보기를 보여 주지 않는다(휴대폰과 같게)
    if (changed('veil', s.id + veil)) main.classList.toggle('is-veiled', veil);
    if (quiz && (memo.mainPhase === 'wait' || memo.mainPhase === 'ready') && v.phase === 'open' && memo.mainSlide === s.id && !reduced()) replay(main, 'is-start');
    memo.mainPhase = phase;
    memo.mainSlide = s.id;
    const kind = quiz && v.phase === 'board' && v.final ? 'final' : quiz && s.config.mode !== 'type' && v.phase !== 'board' ? 'tiles' : '';
    if (changed('kind2', kind + '|' + phase)) {
      main.dataset.kind = kind;
      main.dataset.phase = phase;
    }

    const base = [s.id, phase, layoutV, clockOn, winOn, collecting, v.participants * collecting, testMode];
    if (s.type === 'content') {
      if (changed('main', base.concat(v.code).join('|'))) Viz.draw(viz, s, null, { fit: true, join: { url: joinUrl(v.code), code: v.code }, bubble: v.index === 0 ? '오늘 진행은 제가 맡을게요!' : '' }); // 발표를 여는 제목 슬라이드에서만 진행 캐릭터가 인사한다
      return;
    }
    if (s.type === 'qna') {
      if (changed('main', base.concat(v.highlight, v.qnaOpen, JSON.stringify(v.qna)).join('|'))) Viz.qna(viz, v.qna, s.id + ':qna', { fit: true, highlight: v.highlight, onItem: stageQna, closed: !v.qnaOpen });
      return;
    }
    if (quiz && v.phase === 'board') {
      if (changed('main', base.concat(v.final, v.tie, JSON.stringify(v.board)).join('|'))) {
        viz.style.setProperty('--prog-w', foot.firstChild.offsetWidth + 'px');
        Viz.board(viz, v.board, s.id + ':board', { fit: true, final: v.final, tie: v.tie });
        clearLane();
      }
      return;
    }
    if (!changed('main', base.concat(v.shown, JSON.stringify(tally)).join('|'))) return;
    if (quiz) {
      if (v.phase === 'result' && v.tally) Viz.draw(viz, s, v.tally, { fit: true });
      else Viz.options(viz, s, { fit: true });
      return;
    }
    if (!tally) {
      Viz.options(viz, s, { fit: true, collect: collecting, total: v.participants });
      return;
    }
    Viz.draw(viz, s, tally, {
      fit: true, reveal: v.shown, collect: collecting, total: v.participants, empty: v.voting ? '보여 드릴 응답이 없어요' : '', // 투표 중에는 새 응답을 받지 않는다: 들어온 것을 모두 가렸을 때
      onItem(card, it) {
        if (!testMode) bindHide(card, '이 응답을 화면에서 가릴까요?', () => it.text, () => command('hideResponse', { id: it.id }));
      },
      onWord(span, word) {
        if (!testMode) bindHide(span, '이 단어를 화면에서 가릴까요?', () => word, (slide) => command('hideWord', { word, slide }));
      },
    });
  }

  // ===================================================================
  // 아래 줄: 지금 상태 한 문장, 또는 응답 수 띠
  // ===================================================================
  let ft = null;
  function footPlan(v) {
    const s = v.slide;
    const t = s.type;
    const c = s.config;
    const of = Math.max(v.participants, v.answered);
    const here = v.participants ? `${people_(v.participants)}이 함께하고 있어요` : '';
    if (t === 'content') return { note: here };
    if (t === 'qna') {
      const n = (v.qna || []).length;
      return { note: v.qnaOpen ? `질문 ${fmtNum(n)}개 · 휴대폰에서 질문하고 공감을 눌러 주세요` : `질문 ${fmtNum(n)}개 · 질문은 여기까지 받을게요` };
    }
    if (t === 'quiz') {
      if (v.phase === 'wait' || v.phase === 'ready') return { note: here };
      if (v.phase === 'open') return c.mode === 'type' ? { note: '답을 받고 있어요' } : { meter: [v.answered, of, '응답'], faces: v.recent || [] };
      if (v.phase === 'result') {
        const right = (v.tally && v.tally.correct) || [];
        const ans = c.mode !== 'type' && right.length ? ` · 정답은 ${right.map((i) => i + 1).join(', ')}번이에요` : '';
        return { note: `${people_(v.answered)}이 답했어요${ans}` };
      }
      if (v.final) return { note: '' };
      const scored = (v.board || []).some((r) => r.score > 0); // 아무도 점수를 얻지 못했으면 줄이 없다
      const rows = scored ? Math.min(v.board.length, viz.querySelectorAll('.vz-brow').length || 5) : 0;
      const top = !v.joined ? '' : rows && v.joined > rows ? `${people_(v.joined)} 중 상위 ${people_(rows)}` : `${people_(v.joined)} 참여`;
      return { note: [top, v.tie ? TIE : ''].filter(Boolean).join(' · ') };
    }
    if (testMode) return { test: true, note: '' };
    if (v.voting === 1) return { note: `공감 투표 중 · ${people_(v.voters || 0)} 투표` };
    if (v.voting === 2) return { note: `투표가 끝났어요 · ${people_(v.voters || 0)} 투표` };
    const hosted = memo.collect && memo.collect !== 'off'; // 진행자가 서 있다: 마감된 것은 그 말풍선이 말한다
    if (!v.tally) return { note: !v.closed && !answerShown(v) ? '결과는 잠시 뒤에 함께 봐요' : hosted ? '결과는 곧 함께 봐요' : '응답이 마감됐어요' };
    if (hosted) return { note: v.closed ? '응답이 마감됐어요' : '응답을 받고 있어요' };
    // 한 사람이 여럿 보낼 수 있는 유형은 그 수를 덧붙인다. 단어는 서로 다른 것만 센다(구름에 보이는 수와 같게)
    let more = '';
    if (t === 'wordcloud') more = `· 단어 ${fmtNum(v.tally.distinct === undefined ? (v.tally.words || []).length : v.tally.distinct)}개`;
    else if (t === 'open' && v.tally.total > v.answered && !viz.querySelector('.vz-open-more')) more = `· 모두 ${fmtNum(v.tally.total)}개`; // 쪽이 나뉘면 쪽 번호 줄이 그 수를 말한다
    return { note: '', meter: [v.answered, of, v.closed || answerShown(v), more] };
  }
  function renderFoot(v) {
    const p = footPlan(v);
    const sig = JSON.stringify(p);
    if (!changed('foot', sig)) return;
    if (!ft) {
      ft = { test: el('span', { class: 'chip test' }, icon('flask', 18), '예시 응답 · 저장되지 않아요'), note: el('span', { class: 'chip st-note hidden' }), faces: el('span', { class: 'st-faces hidden' }),
        fill: el('i'), of: document.createTextNode(''), n: el('b'), shut: el('span', { text: '· 마감' }), more: el('span', { class: 'st-more' }), map: new Map() };
      ft.text = el('span', { class: 'chip st-count' }, ft.of, ft.n, el('span', { class: 'st-word', text: '응답' }), ft.shut, ft.more);
      ft.meter = el('div', { class: 'st-meter hidden' }, ft.text, el('div', { class: 'st-track' }, ft.fill));
      put(status, ft.note, ft.faces, ft.meter);
    }
    if (p.test) status.prepend(ft.test); // 예시 응답을 보는 동안에만 화면에 둔다
    else ft.test.remove();
    setText(ft.note, p.note || '');
    show(ft.note, !!p.note);
    const faces = p.faces || [];
    syncFaces(ft.faces, ft.map, faces, true);
    show(ft.faces, faces.length > 0);
    show(ft.meter, !!p.meter);
    if (p.meter) {
      const [n, of, shut, more] = p.meter;
      ft.fill.style.width = `${of ? Math.min(100, (n / of) * 100) : 0}%`;
      setText(ft.of, v.participants ? `${people_(of)} 중 ` : '');
      setText(ft.n, people_(n));
      show(ft.shut, !!shut);
      setText(ft.more, more);
      show(ft.more, !!more);
    }
    fitFoot();
  }
  // 사람이 많아 줄이 길어지면 덜 중요한 말부터 뺀다: 단어 수, 그다음 '응답'. 도구 모음 밑으로 들어가지 않는다
  function fitFoot() {
    if (!ft || ft.meter.classList.contains('hidden')) return;
    const room = parseFloat(getComputedStyle(status).maxWidth) || Infinity;
    const line = document.createRange();
    line.selectNodeContents(ft.text);
    for (const n of [0, 1, 2]) {
      ft.meter.dataset.tight = n;
      if (line.getBoundingClientRect().width <= room) return;
    }
  }

  // ===================================================================
  // 반응: 오른쪽 여백(8u)에서만 떠오른다. 글자와 숫자 위로는 지나가지 않는다. 한 번에 24개까지, 넘치면 "+N"으로 알린다
  // ===================================================================
  let lastRx = null;
  let rxFree = 0; // 다음 그림이 떠날 수 있는 때: 한 줄로 오르므로 겹치지 않게 조금씩 띄운다
  function floatRx(kind, extra) {
    const u = Math.min(window.innerHeight, window.innerWidth * 0.5625) / 100;
    const node = el('span', { class: 'st-rx-one' }, reactionIcon(kind, 48), extra ? el('b', { text: `+${fmtNum(extra)}` }) : null);
    node.style.setProperty('--x', (0.5 + Math.random() * 2).toFixed(2));
    rxLayer.appendChild(node);
    const done = () => node.remove();
    if (reduced() || !node.animate) return setTimeout(done, 1600);
    const rise = (44 + Math.random() * 22) * u;
    const sway = (0.3 + Math.random() * 0.3) * u;
    const ph = Math.random() * Math.PI * 2;
    const wait = Math.max(0, rxFree - Date.now());
    rxFree = Date.now() + wait + 150 + Math.random() * 90;
    const frames = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const y = -rise * (1 - Math.pow(1 - t, 2));
      const x = sway * Math.sin(ph + t * Math.PI * 2.4);
      frames.push({ transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${t < 0.1 ? 0.5 + t * 5 : 1})`, opacity: t < 0.1 ? t * 10 : t > 0.7 ? Math.max(0, (1 - t) / 0.3) : 1 });
    }
    node.animate(frames, { duration: 2800, delay: wait, easing: 'linear', fill: 'both' }).onfinish = done;
    return undefined;
  }
  function renderReactions(v) {
    const prev = lastRx;
    lastRx = Object.assign({}, v.rx);
    if (!prev) return;
    for (const k of Object.keys(v.rx)) {
      const n = v.rx[k] - (prev[k] || 0);
      if (n <= 0) continue;
      const room = Math.max(0, 24 - rxLayer.childElementCount);
      const shown = Math.min(n, 8, room);
      for (let i = 0; i < shown; i++) floatRx(k, i === 0 && n > shown ? n - shown : 0);
    }
  }

  // ===================================================================
  // 대기실: 왼쪽은 들어오는 길(QR과 참여 코드), 오른쪽은 모인 사람들의 광장
  // ===================================================================
  function joinPanel(v) {
    return el('section', { class: 'l-join' }, el('div', { class: 'l-brand' }, logo(), el('span', { text: '라이브폴' })),
      el('p', { class: 'l-how', text: '휴대폰 카메라로 QR을 찍어 주세요' }), el('div', { class: 'qr' }, qrSvg(joinUrl(v.code), { margin: 0 })),
      el('p', { class: 'l-url' }, el('span', { text: '또는 이 주소에서 코드를 넣어 주세요' }), hostName('big')), el('p', { class: 'lobby-code disp', text: fmtCode(v.code) }));
  }
  // 주소를 한 줄에 맞춘다: 넘치면 작은 글자 크기까지 줄이고, 그래도 넘치면 점 뒤에서 줄을 바꾼다
  function fitHost(box) {
    for (const node of box.querySelectorAll('.st-url.big')) {
      node.style.fontSize = '';
      node.classList.remove('is-two');
      const room = node.parentNode.clientWidth;
      const size = parseFloat(getComputedStyle(node).fontSize);
      const w = node.scrollWidth;
      if (!room || w <= room) continue;
      const floor = parseFloat(getComputedStyle(eyebrow).fontSize); // 위 줄 글자(--st-small)보다 작아지지 않는다
      const fit = (size * room) / w * 0.985;
      node.style.fontSize = Math.max(floor, fit).toFixed(2) + 'px';
      if (fit < floor) node.classList.add('is-two');
    }
  }

  // --- 모인 사람들: 사람 수와 칸 크기로 줄 수를 정해 캐릭터를 되도록 크게 그린다 ---
  // 이름을 함께 쓸 수 있는 동안은 모두 이름표를 달고, 그보다 많으면 원판만 모으고 방금 온 세 사람을 위에 크게 보여 준다.
  const STEPS = [1, 2, 3, 4, 6, 8, 10, 12, 15, 18, 21, 24, 27, 30, 36, 40, 50, 60, 80, 100, 120, 150, 200, 300]; // 한 명 올 때마다 줄이 바뀌지 않게 계단으로 잰다
  const stepOf = (n) => STEPS.find((x) => x >= n) || n;
  const NAME = { label: [4.3, 30], body: [3.2, 20], small: [2.4, 15] }; // 글자 크기(u)와 캐릭터의 가장 큰 크기(u)
  function namedGrid(n, W, H, kind, lines, word) {
    const [fs, cap] = NAME[kind];
    const nameH = fs * 1.25 * lines + 1;
    let best = null;
    for (let cols = 1; cols <= Math.min(n, 12); cols++) {
      const rows = Math.ceil(n / cols);
      const cw = W / cols;
      if (cw < Math.max(fs * 4.6, word)) continue; // 이름 네 글자, 그리고 영어 이름의 한 낱말은 한 줄에 들어가야 한다
      const ava = Math.min(cap, cw * 0.82, H / rows - nameH - 2.4);
      if (!best || ava > best.ava + 0.2 || (rows < best.rows && ava > best.ava * 0.92)) best = { cols, rows, ava, kind, lines }; // 크기가 비슷하면 줄이 적은 쪽
    }
    return best;
  }
  function discGrid(n, W, H) {
    for (let ava = 11; ava >= 5; ava -= 0.5) {
      const cols = Math.floor((W + 0.9) / (ava + 1.1));
      const rows = Math.floor((H + 0.9) / (ava + 1.1));
      if (cols * rows >= n || ava === 5) return { cols, ava, room: cols * rows };
    }
    return null;
  }
  let ruler2 = null;
  function longest(list, px) { // 이름 한 줄의 가장 넓은 폭(px)
    ruler2 = ruler2 || document.createElement('canvas').getContext('2d');
    ruler2.font = `400 ${px}px "LINE Seed KR", sans-serif`;
    return list.reduce((w, p) => Math.max(w, ruler2.measureText(p[0]).width), 0);
  }
  function renderCrowd(box, list, total) {
    const st = box._crowd || (box._crowd = { map: new Map(), top: box.appendChild(el('div', { class: 'l-top' })), grid: box.appendChild(el('div', { class: 'l-grid' })), more: el('span', { class: 'l-more' }), last: null, fresh: true });
    const u = Math.min(window.innerHeight, window.innerWidth * 0.5625) / 100;
    const W = box.clientWidth / u;
    const H = box.clientHeight / u;
    if (!(W > 0 && H > 0)) return;
    const n = list.length;
    const s = stepOf(n);
    const kind = n <= 6 ? 'label' : n <= 12 ? 'body' : 'small';
    const wide = longest(list, NAME[kind][0]); // u 단위
    const word = Math.min(W / 5, longest(list.flatMap((p) => (p[0].match(/[A-Za-z]{5,}/g) || []).map((w) => [w])), NAME[kind][0]) + 1.6);
    const fitNames = (min) => {
      const one = namedGrid(s, W, H, kind, 1, min);
      return one && wide > W / one.cols - 1.6 ? namedGrid(s, W, H, kind, 2, min) : one; // 긴 이름이 있으면 두 줄 자리를 잡는다
    };
    let plan = fitNames(word);
    if (!plan || plan.ava < 9) plan = fitNames(0); // 영어 이름 한 낱말을 지키려다 캐릭터가 작아지면 그쪽을 접는다
    const named = !!plan && plan.ava >= 7 && total <= 60;
    const lift = named ? 0 : Math.min(3, n);
    let grid = list;
    let hidden = total - n; // 서버가 준 목록(300명)보다 많이 왔을 때
    if (!named) {
      const d = discGrid(Math.max(0, stepOf(total - lift)), W, H - 19);
      plan = { cols: d.cols, ava: d.ava, kind: 'none', lines: 0 };
      const all = list.slice(0, n - lift);
      const keep = all.length + hidden <= d.room ? all.length : d.room - 2; // 넘치면 마지막 두 칸은 "+N명"
      hidden += Math.max(0, all.length - keep);
      grid = all.slice(Math.max(0, all.length - keep));
    }
    // 이미 있던 캐릭터는 옛 자리에서 새 자리로 미끄러진다
    const before = new Map();
    if (!st.fresh && !reduced()) for (const [id, node] of st.map) before.set(id, node.firstChild.getBoundingClientRect());
    box.dataset.names = plan.kind;
    box.style.setProperty('--cols', String(plan.cols));
    box.style.setProperty('--ava', plan.ava.toFixed(2));
    box.style.setProperty('--lines', String(plan.lines || 1));
    st.grid.classList.toggle('is-center', n <= 12);
    const newest = n ? list[n - 1][0] : null;
    const seen = new Set();
    const seat = (p, home, i) => {
      const [name, code] = p;
      seen.add(name);
      let node = st.map.get(name);
      if (!node) {
        node = el('div', { class: 'l-person' }, Avatars.el(code), el('span', { class: 'l-name', text: name }));
        st.map.set(name, node);
        if (!st.fresh && !reduced()) {
          node.classList.add('is-arrive');
          node.addEventListener('animationend', () => node.classList.remove('is-arrive'), { once: true });
        }
      } else if (node.firstChild.dataset.code !== String(code)) node.replaceChild(Avatars.el(code), node.firstChild);
      if (home.children[i] !== node) home.insertBefore(node, home.children[i] || null);
      node.classList.toggle('is-new', name === newest);
    };
    st.more.remove();
    grid.forEach((p, i) => seat(p, st.grid, i));
    list.slice(n - lift).forEach((p, i) => seat(p, st.top, i));
    for (const [id, node] of st.map) {
      if (seen.has(id)) continue;
      node.remove();
      st.map.delete(id);
    }
    if (hidden > 0) {
      setText(st.more, `+${fmtNum(hidden)}명`);
      st.grid.appendChild(st.more);
    }
    for (const [id, a] of before) {
      const node = st.map.get(id);
      if (!node || !node.animate) continue;
      const b = node.firstChild.getBoundingClientRect();
      const dx = a.left + a.width / 2 - b.left - b.width / 2;
      const dy = a.top + a.height / 2 - b.top - b.height / 2;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(a.width - b.width) < 1) continue;
      node.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${(a.width / b.width || 1).toFixed(3)})` }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    }
    st.fresh = false;
    trimNames(st.map, [plan.kind, plan.cols, W.toFixed(0), fontV].join('|'));
  }
  // 자리를 넘는 이름은 글을 줄여서 쓴다: 브라우저가 잘라 붙이는 말줄임표는 글의 폭에 들지 않아 둘째 줄이 가운데에서 밀려난다
  function trimNames(map, room) {
    const long = [];
    for (const [name, node] of map) {
      const tag = node.lastChild;
      const sig = room + node.classList.contains('is-new');
      if (tag._sig === sig) continue;
      tag._sig = sig;
      setText(tag, name);
      long.push([tag, name]);
    }
    const over = (t) => t.scrollHeight - t.clientHeight > parseFloat(getComputedStyle(t).lineHeight) * 0.5; // 획이 줄 높이를 조금 넘는 것(파이어폭스)은 넘친 것이 아니다
    for (const [tag, name] of long.filter(([t]) => over(t))) {
      let n = name.length;
      do setText(tag, name.slice(0, --n).trimEnd() + '…');
      while (n > 3 && over(tag));
    }
  }
  let lobbyEl = null;
  let soonTimer = 0;
  function renderLobby(v) {
    if (v.started) {
      if (lobbyEl) {
        const gone_ = lobbyEl;
        lobbyEl = null;
        forget('lobby');
        clearTimeout(soonTimer);
        gone_.classList.add('is-out');
        gone_.classList.remove('lobby'); // 떠나는 동안에도 '대기실이 닫혔다'로 읽히게
        setTimeout(() => gone_.remove(), reduced() ? 0 : 260);
      }
      return;
    }
    if (!lobbyEl || lobbyEl.dataset.code !== v.code) {
      if (lobbyEl) lobbyEl.remove();
      const num = el('b', { class: 'numbox' }); // 숫자가 이 묶음의 첫 <b>다(.st-hero b)
      const soon = el('span');
      const crowd = el('div', { class: 'l-crowd' });
      const empty = el('div', { class: 'l-empty' }, el('div', { class: 'st-bubble', text: '어서 오세요!' }), Avatars.face(HOST, 'st-host'), el('p', { text: '들어오는 분들이 여기에 나타나요' }));
      const title = el('span');
      const head = el('div', { class: 'l-head' }, el('div', null, el('p', { class: 'l-title' }, title, lobbyConn), el('p', { class: 'st-lock' }, num, el('span', null, '명이', el('b', { text: '모였어요' })))), el('p', { class: 'l-soon' }, el('i'), soon));
      lobbyEl = el('div', { class: 'lobby st-lobby', data: { code: v.code } }, joinPanel(v), el('section', { class: 'l-plaza' }, head, crowd, empty));
      Object.assign(lobbyEl, { _num: num, _soon: soon, _crowd: crowd, _empty: empty, _title: title, _head: head });
      layer.appendChild(lobbyEl);
      fitHost(lobbyEl);
      forget('lobby');
      warmFonts();
    }
    setText(lobbyEl._title, v.title);
    const n = v.joined;
    if (!changed('lobby', pk + '|' + n)) return;
    const grew = lobbyEl._num._to !== undefined && n > lobbyEl._num._to;
    setCount(lobbyEl._num, n);
    lobbyEl._num.style.marginLeft = `-${slackOf(lobbyEl._num, fmtNum(n)).toFixed(1)}px`; // 잡아 둔 폭의 남는 만큼 왼쪽으로 당겨, 숫자의 왼쪽 끝이 제목과 한 줄에 선다
    lobbyEl.classList.toggle('is-empty', n === 0);
    // 새로 온 사람을 한 줄로 알린다. 잠시 뒤 평소 문장으로 돌아간다
    clearTimeout(soonTimer);
    const idle = n ? '모두 모이면 시작할게요' : 'QR을 찍고 들어와 주세요';
    if (grew && people.length) {
      setText(lobbyEl._soon, `${people[people.length - 1][0]} 님이 들어왔어요`);
      replay(lobbyEl._soon.parentNode, 'is-new');
      soonTimer = setTimeout(() => lobbyEl && setText(lobbyEl._soon, '모두 모이면 시작할게요'), 4000);
    } else setText(lobbyEl._soon, idle);
    renderCrowd(lobbyEl._crowd, people, n);
  }
  // 글꼴이 늦게 오면 글의 폭을 재서 놓은 것들(맞힌 사람 줄, 대기실의 이름)을 다시 잰다
  let fontV = 0;
  LP.onFonts(() => {
    fontV++;
    forget('winfit', 'lobby');
    if (view && !ended) render();
  });
  // 대기실에 있는 동안 두 굵기의 글꼴 조각을 미리 받아 둔다(첫 질문에서 글자가 바뀌어 보이지 않게).
  let warmed = false;
  async function warmFonts() {
    if (warmed || !document.fonts || !document.fonts.load) return;
    warmed = true;
    let text = '0123456789 명이 모였어요 답했어요 맞혔어요 응답을 받고 있어요 휴대폰에서 하나를 골라 주세요 지금 순위 최종 순위 정답 공감 질문 단어 모두 마감 초 분 중 개 점 위 방금 함께해 주셔서 고마워요 ?!.,·+/';
    try {
      text += (await loadTitles()).map((t) => t.question).join(' ');
    } catch (e) { /* 제목을 못 받아도 기본 글자는 받아 둔다 */ }
    try {
      await Promise.all([400, 700].map((w) => document.fonts.load(`${w} 1em "LINE Seed KR"`, text)));
    } catch (e) { /* 글꼴은 덤이다 */ }
    root.classList.add('fonts-ready');
    forget('kind', 'sub', 'lobby'); // 글꼴이 오면 숫자와 이름의 폭을 다시 잰다
    if (lobbyEl) fitHost(lobbyEl);
    if (view && !ended) render();
  }

  // 진행 중에 다시 띄우는 참여 안내: 대기실의 왼쪽 면이 화면 높이만큼 덮인다
  let joinEl = null;
  function renderJoin(v) {
    const on = v.started && lobbyOpen;
    if (!on) {
      if (joinEl) {
        const old = joinEl;
        joinEl = null;
        old.classList.add('is-out');
        old.classList.remove('lobby');
        setTimeout(() => old.remove(), reduced() ? 0 : 200);
      }
      return;
    }
    if (joinEl && joinEl.dataset.code === v.code) return;
    if (joinEl) joinEl.remove();
    joinEl = el('div', { class: 'lobby st-joinover', data: { code: v.code }, onclick: (e) => e.target === joinEl && toggleLobby(false) }, joinPanel(v));
    layer.appendChild(joinEl);
    fitHost(joinEl);
  }
  function toggleLobby(on) {
    if (!view || !view.started || ended) return;
    lobbyOpen = on === undefined ? !lobbyOpen : on;
    forget('tools');
    render();
  }

  // ===================================================================
  // 마무리 장면: 발표가 끝나면 이 화면이 남는다
  // ===================================================================
  // 빈 하늘에만 날린다: 위 줄(자료 이름)이 끝나는 곳의 오른쪽 위와, 큰 인사말의 양옆. 글 위로는 떨어지지도, 놓이지도 않는다
  function confettiSky(count, seed) {
    let s = seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const box = el('div', { class: 'st-confetti', 'aria-hidden': 'true' });
    for (let i = 0; i < count; i++) {
      const spotAt = i % 3; // 0 = 왼쪽, 1 = 오른쪽, 2 = 위 줄 오른쪽의 하늘
      const x = spotAt === 0 ? 2 + rnd() * 11 : spotAt === 1 ? 87 + rnd() * 11 : 58 + rnd() * 40;
      const y = spotAt === 2 ? 2 + rnd() * 11 : 15 + rnd() * 36;
      const kind = i % 4;
      box.appendChild(el('i', { style: { left: x.toFixed(1) + '%', top: y.toFixed(1) + '%', '--c': `var(--c${(i % 7) + 1})`, '--s': (1.3 + rnd() * 1.3).toFixed(2), '--ar': kind === 0 ? '.42' : '1', '--br': kind === 1 ? '50%' : '22%', '--rot': Math.round(rnd() * 180) + 'deg', '--dl': (i * 53) % 700 + 'ms' } }));
    }
    return box;
  }
  let closing = null;
  function endDots(total) {
    const box = el('div', { class: 'st-dots' });
    drawProgress(box, total - 1, total, 12);
    return box;
  }
  async function renderClosing(r) {
    const last = view;
    const store = 'lp-end-' + sid;
    let info = null;
    try {
      info = JSON.parse(sessionStorage.getItem(store) || 'null');
    } catch (e) { /* 없으면 새로 만든다 */ }
    if (last) {
      // 무대가 알고 있던 것으로 먼저 그린다: 순위표가 있었으면 상위 참가자, 아니면 가장 늦게까지 함께한 사람들
      const board = last.board && last.board.length ? last.board.filter((b) => b.score > 0).map((b) => b.avatar) : [];
      info = { title: last.title, theme: last.settings.theme, joined: last.joined, faces: (board.length ? board : people.slice(-6).reverse().map((p) => p[1])).slice(0, 6), ranked: board.length > 0, index: last.index, total: last.total };
    }
    info = info || { title: r.title || '', theme: 'paper', faces: [] };
    cancelAnimationFrame(clockRaf);
    clearTimeout(leaveTimer);
    document.title = `${info.title} - 라이브폴`;
    document.body.className = 'present theme-' + LP.themeOf(info.theme);
    root.dataset.room = 'end';
    root.classList.remove('idle');
    lobbyOpen = qpanelOpen = keysOpen = false;
    root.classList.remove('with-q', 'in-lobby');
    clearTimeout(readyTimer);
    clearTimeout(chartTimer);
    toggleBlank(false);
    closeMenu();
    if (dialog) dialog(null);
    clear(layer);
    document.querySelectorAll('.toast').forEach((t) => t.remove()); // 진행 중에 떠 있던 발표자 알림은 마무리 장면에 남기지 않는다
    lobbyEl = joinEl = qpanelEl = keysEl = spotEl = null;
    slideEl.classList.add('hidden');
    const crowd = el('div', { class: 'e-crowd' });
    const stats = el('div', { class: 'e-stats' });
    closing = el('div', { class: 'closing' }, reduced() ? null : confettiSky(40, 5),
      el('div', { class: 'st-eyebrow' }, logo(), el('span', { text: info.title }), el('i'), el('span', { text: '마무리' })),
      el('div', { class: 'e-body' }, el('h1', { class: 'disp', text: '함께해 주셔서 고마워요' }), el('p', { class: 'e-sub', text: '오늘 나눈 의견은 발표자가 정리해서 공유해 드려요' }), crowd, stats),
      el('footer', { class: 'st-foot' }, info.total ? el('div', { class: 'st-prog' }, el('span', { text: `${info.total} / ${info.total}` }), endDots(info.total)) : el('span'), el('span', { text: '발표가 끝났어요' })));
    const paint = () => {
      // 가운데에 진행자, 그 둘레에 함께한 사람들. 순위가 있었으면 1위가 가장 크다
      const size = info.ranked ? [21, 17, 16, 15, 15, 15] : [17, 17, 16, 16, 15, 15];
      const seat = [3, 1, 5, 2, 0, 6];
      const row = new Array(7).fill(null);
      row[4] = Avatars.face(HOST, 'is-host');
      row[4].style.setProperty('--a', '18');
      (info.faces || []).slice(0, 6).forEach((code, i) => {
        const f = Avatars.face(i === 0 && info.ranked ? Avatars.withMood(code, 6) : code);
        f.style.setProperty('--a', String(size[i]));
        row[seat[i]] = f;
      });
      put(clear(crowd), row.filter(Boolean).map((f, i) => {
        f.style.setProperty('--i', String(i));
        return f;
      }));
      const st = [];
      if (info.joined !== undefined) st.push([people_(info.joined), '참여']);
      if (info.answers !== undefined) st.push([`${fmtNum(info.answers)}개`, '응답']);
      if (info.questions) st.push([`${fmtNum(info.questions)}개`, '질문']);
      put(clear(stats), st.map(([big, label]) => el('div', null, el('b', { text: big }), label)));
    };
    layer.appendChild(closing);
    forget('tools');
    renderTools(null);
    wake('full', 6000);
    // 숫자와 함께 설 사람들은 결과에서 받아 채운다(새로 고쳐도 같은 장면이 나오게 이 탭에 기억해 둔다)
    try {
      const res = await api('GET', `/api/sessions/${sid}/results`);
      info.title = res.title;
      info.theme = res.settings.theme;
      info.joined = res.joined;
      info.total = res.slides.length;
      info.answers = res.slides.reduce((a, s) => a + ((s.tally && s.tally.n) || 0), 0);
      info.questions = (res.qna || []).length + res.slides.reduce((a, s) => a + ((s.qna || []).length), 0);
      const top = (res.board || []).filter((b) => b.score > 0).slice(0, 6).map((b) => b.avatar); // 퀴즈가 있었으면 점수가 높은 순서로 선다
      if (top.length) {
        info.faces = top;
        info.ranked = true;
      }
      document.body.className = 'present theme-' + LP.themeOf(info.theme);
      sessionStorage.setItem(store, JSON.stringify(info));
    } catch (e) { /* 숫자 없이도 인사는 남는다 */ }
    paint();
  }

  // ===================================================================
  // 질문 목록 패널 (발표자가 Q로 여는 옆 면)
  // ===================================================================
  let qpanelEl = null;
  function qnaButtons(box, q) {
    const act = (label, action, on) => el('button', { class: 'btn sm', type: 'button', text: label, onclick: (e) => { e.stopPropagation(); e.currentTarget.blur(); command('qna', { id: q.id, action, on }); } });
    const big = view.highlight === q.id;
    box.append(act(big ? '크게 보기 끄기' : '크게 보기', 'highlight', !big), act(q.status === 'answered' ? '답변 취소' : '답변 완료', q.status === 'answered' ? 'unanswer' : 'answer'), act('숨기기', 'hide'));
  }
  // 승인은 모두가 보는 이 화면이 아니라 따로 뜨는 작은 창(리모컨)에서 한다. 노트북 화면으로 옮겨 놓고 쓰면 된다
  function openModeration(e) {
    e.currentTarget.blur();
    const win = window.open(`/remote?s=${encodeURIComponent(sid)}&open=qna`, 'lp-remote-' + sid, 'popup,width=440,height=820');
    if (win) {
      e.preventDefault();
      win.focus();
    } // 창이 막혀 있으면 링크가 새 탭으로 연다
  }
  function renderQpanel(v) {
    if (root.classList.contains('with-q') !== qpanelOpen) {
      root.classList.toggle('with-q', qpanelOpen); // 슬라이드가 남은 폭으로 줄어든다
      layoutV++;
      forget('main');
      syncLane();
      if (v.started && !scene.timer) part(() => renderMain(v));
    }
    if (!qpanelOpen) {
      if (qpanelEl) {
        const old = qpanelEl;
        qpanelEl = null;
        forget('qpanel');
        old.classList.add('is-out');
        old.classList.remove('qpanel');
        old.classList.add('qpanel-gone');
        setTimeout(() => old.remove(), reduced() ? 0 : 200);
      }
      return;
    }
    if (!qpanelEl) {
      const list = el('div', { class: 'qpanel-list' });
      const toggle = el('button', { class: 'btn sm', type: 'button', onclick: (e) => { e.currentTarget.blur(); command('qnaClose', { on: !!view.qnaOpen }); } });
      // 승인 전 질문은 모두가 보는 이 화면에 띄우지 않는다. 몇 개가 기다리는지만 알린다.
      const wait = el('div', { class: 'qpanel-wait hidden' }, el('span'), el('a', { class: 'btn sm', href: `/remote?s=${encodeURIComponent(sid)}&open=qna`, target: '_blank', rel: 'noopener', onclick: openModeration }, '새 창에서 승인하기'));
      qpanelEl = el('aside', { class: 'qpanel st-chrome', 'aria-label': '질문 목록' }, el('div', { class: 'qpanel-head' }, el('h2', { text: '질문' }), toggle, el('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', onclick: () => toggleQ(false) }, icon('x'))), el('div', { class: 'qpanel-body' }, wait, list));
      Object.assign(qpanelEl, { _wait: wait, _list: list, _toggle: toggle });
      layer.appendChild(qpanelEl);
    }
    if (!changed('qpanel', [v.qnaOpen, v.settings.qna, v.pending, v.highlight, JSON.stringify(v.qna)].join('|'))) return;
    setText(qpanelEl._toggle, v.qnaOpen ? '질문 그만 받기' : '질문 다시 받기');
    show(qpanelEl._toggle, v.settings.qna === 'all');
    show(qpanelEl._wait, v.pending > 0);
    setText(qpanelEl._wait.firstChild, `승인을 기다리는 질문 ${fmtNum(v.pending)}개`);
    Viz.qna(qpanelEl._list, v.qna || [], 'qpanel', { highlight: v.highlight, onItem: qnaButtons, closed: !v.qnaOpen && v.settings.qna === 'all' && !v.pending, empty: v.pending > 0 ? '승인한 질문이 여기에 나타나요' : v.settings.qna === 'all' ? '질문이 올라오면 여기에 나타나요' : 'Q&A 슬라이드에서 질문을 받을 수 있어요' });
  }
  function toggleQ(on) {
    if (ended || !view || !view.started) return;
    qpanelOpen = on === undefined ? !qpanelOpen || lobbyOpen : on; // 참여 안내에 가려져 있었으면 닫는 대신 앞으로 꺼낸다
    if (qpanelOpen) lobbyOpen = false;
    forget('tools');
    if (view) render();
  }

  // Q&A가 아닌 슬라이드에서 '크게 보기'를 고른 질문: 슬라이드 위에 한 장의 카드로 띄운다
  let spotEl = null;
  const unspot = () => view.highlight && command('qna', { id: view.highlight, action: 'highlight', on: false });
  function renderSpot(v) {
    const q = v.started && v.slide.type !== 'qna' && v.highlight ? (v.qna || []).find((x) => x.id === v.highlight) : null;
    if (!changed('spot', q ? q.id + '|' + q.votes : '')) return;
    if (spotEl) spotEl.remove();
    spotEl = null;
    if (!q) return;
    const tier = q.text.length <= 36 ? '' : q.text.length <= 80 ? ' m' : ' l';
    spotEl = layer.appendChild(el('div', { class: 'st-spot', onclick: unspot },
      el('div', { class: 'st-spotcard' }, Avatars.face(HOST, 'st-spothost'), el('p', { class: 'st-spotcap', text: q.votes ? `지금 답하는 질문 · 공감 ${fmtNum(q.votes)}` : '지금 답하는 질문' }), el('p', { class: 'st-spotq disp' + tier, text: q.text }))));
  }

  // ===================================================================
  // 단축키 목록 · 빈 화면 · 예시 응답
  // ===================================================================
  let keysEl = null;
  const KEYS = [['Space · → · PageDown', '다음'], ['← · PageUp', '이전 슬라이드'], ['Enter', '퀴즈 시작 · 정답 보기 · 공감 투표'], ['H', '결과 가리기 · 보기'], ['C', '응답 마감 · 다시 받기'], ['I', '참여 안내와 QR'], ['Q', '질문 목록'],
    ['1 ~ 5', '타이머 1~5분'], ['8 · 9', '타이머 30초 · 10초'], ['0', '타이머 끄기'], ['T', '예시 응답으로 미리 보기'], ['B', '빈 화면'], ['F', '전체 화면'], ['↑ · ↓', '주관식 응답 넘겨 보기'], ['K', '이 목록'], ['Esc', '크게 보기 · 창 닫기']];
  function toggleKeys(on) {
    keysOpen = on === undefined ? !keysOpen : on;
    if (keysEl) keysEl.remove();
    keysEl = null;
    if (!keysOpen) return;
    keysEl = el('div', { class: 'keys-back st-chrome', onclick: (e) => e.target === keysEl && toggleKeys(false) }, el('div', { class: 'keys', role: 'dialog', 'aria-label': '단축키' },
      el('div', { class: 'keys-head' }, el('h2', { text: '단축키' }), el('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', onclick: () => toggleKeys(false) }, icon('x'))),
      el('div', { class: 'keys-grid' }, KEYS.filter(([k]) => k !== 'F' || goFull).map(([k, d]) => el('div', { class: 'keys-row' }, el('span', { text: d }), el('span', { class: 'keys-caps' }, k.split(' · ').map((x) => el('kbd', { text: x }))))))));
    layer.appendChild(keysEl);
  }
  let blankEl = null;
  function toggleBlank(on) {
    blank = on === undefined ? !blank : on;
    if (blankEl) blankEl.remove();
    blankEl = blank ? layer.appendChild(el('div', { class: 'blank', onclick: () => toggleBlank(false) })) : null;
  }
  const realOnly = (v) => v.answered > 0 && (!!v.voting || answerShown(v)); // 진짜 응답에 투표하거나 채점한 장면에서는 지어낸 응답을 보여 주지 않는다(답이 없을 때의 연습은 그대로 둔다)
  function toggleTest() {
    if (!view || !view.started || ended || !POLL.includes(view.slide.type) || realOnly(view)) return;
    testMode = !testMode;
    forget('main', 'foot', 'collect', 'tools');
    render();
  }

  // ===================================================================
  // 대화창과 메뉴: 무대 안(.st-ui)에 띄워 테마를 따라가게 한다
  // ===================================================================
  async function stageModal(title, content, buttons, o) {
    let mine = null;
    const pick = await modal(title, content, buttons, Object.assign({ parent: ui }, o, { onOpen: (close) => {
      dialog = mine = close;
      if (o && o.onOpen) o.onOpen(close);
    } }));
    if (dialog === mine) dialog = null;
    return pick;
  }
  const confirmBox = async (title, text, okLabel, danger) => !!(await stageModal(title, el('p', { class: 'muted', text, style: { whiteSpace: 'pre-line' } }),
    [{ label: '취소', kind: 'quiet', value: false, autofocus: !!danger }, { label: okLabel || '확인', kind: danger ? 'danger' : 'primary', value: true, autofocus: !danger }], { confirm: true }));

  // 도구 위쪽에 뜨는 메뉴. items: [{label, icon, lead(요소), on, danger, onclick}] ('-'는 구분선)
  let menuEl = null;
  function closeMenu() {
    if (!menuEl) return;
    menuEl._off();
    menuEl.remove();
    menuEl = null;
    if (view && !ended) renderTools(view); // 메뉴가 열려 있는 동안 미뤄 둔 도구 갱신
  }
  function popMenu(anchor, items, cls) {
    const again = menuEl && menuEl._anchor === anchor;
    closeMenu();
    if (again) return; // 같은 단추를 다시 누르면 닫힌다
    const m = el('div', { class: 'menu st-menu' + (cls ? ' ' + cls : ''), role: 'menu' }, items.filter(Boolean).map((it) => (it === '-' ? el('div', { class: 'menu-sep', role: 'separator' }) :
      el('button', { class: 'menu-item' + (it.danger ? ' danger' : '') + (it.on ? ' on' : ''), type: 'button', role: 'menuitem', 'aria-current': it.on ? 'true' : null, onclick: () => { closeMenu(); it.onclick(); } }, it.lead || (it.icon ? icon(it.icon, 18) : null), el('span', { text: it.label })))));
    ui.appendChild(m);
    const a = anchor.getBoundingClientRect();
    const bar = tools.getBoundingClientRect();
    m.style.maxHeight = Math.max(160, bar.top - 24) + 'px';
    m.style.bottom = window.innerHeight - bar.top + 8 + 'px';
    m.style.left = Math.max(8, Math.min(window.innerWidth - m.offsetWidth - 8, a.left + a.width / 2 - m.offsetWidth / 2)) + 'px';
    const cur = m.querySelector('.on');
    if (cur) cur.scrollIntoView({ block: 'center' });
    const off = (e) => {
      if (!m.contains(e.target) && !anchor.contains(e.target)) closeMenu();
    };
    document.addEventListener('mousedown', off, true);
    m._off = () => document.removeEventListener('mousedown', off, true);
    m._anchor = anchor;
    menuEl = m;
    wake('full');
  }
  function menuKey(e) { // 메뉴가 열려 있을 때의 키. true면 여기서 끝난다
    if (!menuEl) return false;
    const list = [...menuEl.querySelectorAll('.menu-item')];
    const at = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      (list[(at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length] || list[0]).focus();
      return true;
    }
    if ((e.key === 'Enter' || e.key === ' ') && at >= 0) return true; // 고른 항목이 알아서 처리한다
    closeMenu();
    return e.key === 'Escape';
  }

  // ===================================================================
  // 발표 도구
  // ===================================================================
  function nextLabel(v) {
    if (!v.started) return '시작하기';
    if (v.slide.type === 'quiz') {
      if (v.phase === 'wait') return '퀴즈 시작';
      if (v.phase === 'ready') return '준비 중';
      if (v.phase === 'open') return '정답 공개';
      if (v.boardNext) return v.finalNext ? '최종 순위' : '순위 보기';
    }
    return v.atEnd ? '발표 마치기' : '다음';
  }
  // 전체 화면. 사파리의 옛 이름까지 찾아보고, 아예 없는 브라우저(아이폰)에서는 단추도 두지 않는다
  const page = document.documentElement;
  const goFull = page.requestFullscreen || page.webkitRequestFullscreen;
  const quitFull = document.exitFullscreen || document.webkitExitFullscreen;
  function fullscreen() {
    if (!goFull) return;
    const on = document.fullscreenElement || document.webkitFullscreenElement;
    Promise.resolve(on ? quitFull.call(document) : goFull.call(page)).catch(() => {});
  }
  const fullTool = (o) => (goFull ? tool('expand', '전체 화면', fullscreen, Object.assign({ title: '전체 화면 (F)' }, o)) : null);
  function tool(ic, label, fn, o) { // minor: 좁은 화면에서 이름을 접고 그림만 남긴다
    const opt = o || {};
    return el('button', { class: 'tool' + (opt.on ? ' on' : '') + (opt.bare ? ' bare' : '') + (opt.minor ? ' minor' : ''), type: 'button', title: opt.title || label, 'aria-label': opt.bare ? label : null, 'aria-pressed': opt.on === undefined ? null : String(!!opt.on), disabled: opt.disabled, onclick: (e) => { e.currentTarget.blur(); fn(e); } },
      icon(ic, 22), opt.bare ? null : el('span', { text: label }), opt.badge ? el('i', { class: 'tool-badge', text: opt.badge }) : null);
  }
  const sep = () => el('span', { class: 'sep' });
  function renderTools(v) {
    if (ended) {
      if (!changed('tools', 'ended')) return;
      put(clear(tools), el('a', { class: 'st-go', id: 'results-btn', href: '/results?s=' + encodeURIComponent(sid) }, '결과 보기', icon('arrowRight', 20)),
        el('a', { class: 'tool', href: '/app' }, icon('tContent', 20), el('span', { text: '내 발표 자료' })), fullTool({ minor: true }));
      return;
    }
    const s = v.slide;
    const isPoll = POLL.includes(s.type);
    const live = v.started;
    const go = nextLabel(v);
    const over = answerShown(v);
    const shut = isShut(v);
    const sig = [live, v.index, v.atEnd, go, s.id, v.hidden, v.closed, v.votable, v.voting, v.canVote, v.shown, !!v.deadline, lobbyOpen, qpanelOpen, testMode, v.qnaCount, v.pending, joinBar].join('|');
    if (memo.tools === sig || menuEl) return; // 메뉴가 열려 있으면 닫힌 뒤에 고친다(누르려던 항목이 사라지지 않게)
    memo.tools = sig;
    const goBtn = el('button', { class: 'st-go', type: 'button', id: live ? 'next-btn' : 'start-btn', title: v.atEnd ? '발표를 마치고 마무리 화면을 보여 줘요' : live ? '다음 (Space 또는 →)' : '시작하기 (Enter)', disabled: live && v.phase === 'ready' && s.type === 'quiz', onclick: (e) => { e.currentTarget.blur(); if (v.atEnd) endSession(); else next(); } }, go, icon(v.atEnd ? 'check' : 'arrowRight', 20));
    const more = (e) => popMenu(e.currentTarget, [
      live && isPoll && !realOnly(v) ? { label: testMode ? '예시 응답 끄기' : '예시 응답으로 미리 보기', icon: 'flask', onclick: toggleTest } : null,
      live && isPoll ? { label: '이 슬라이드 응답 지우기', icon: 'reset', onclick: resetSlide } : null,
      { label: '빈 화면', icon: 'blank', onclick: () => toggleBlank() },
      live ? { label: joinBar ? '슬라이드의 참여 안내 숨기기' : '슬라이드의 참여 안내 보이기', icon: 'qr', onclick: () => {
        joinBar = !joinBar;
        try {
          localStorage.setItem('lp-joinbar', joinBar ? '1' : '0');
        } catch (e) { /* 저장하지 못해도 이번 화면에는 적용된다 */ }
        forget('tools');
        render();
      } } : null,
      { label: '단축키 보기', icon: 'keyboard', onclick: () => toggleKeys() },
      { label: '휴대폰 리모컨 연결', icon: 'phone', onclick: pairRemote },
      '-',
      { label: '발표 마치기', icon: 'x', danger: true, onclick: endSession },
    ]);
    clear(tools);
    if (!live) {
      put(tools, goBtn, sep(), fullTool(), tool('more', '더 보기', more));
      return;
    }
    put(tools,
      tool('arrowLeft', '이전 슬라이드', prev, { bare: true, disabled: v.index === 0, title: '이전 슬라이드 (←)' }),
      goBtn,
      tool('tContent', '슬라이드', slideList, { title: '슬라이드 목록에서 골라 이동', minor: true }),
      sep(),
      tool(v.hidden ? 'eye' : 'eyeOff', v.hidden ? '결과 보기' : '결과 가리기', toggleHide, { disabled: !isPoll, on: v.hidden, title: (v.hidden ? '결과 보기' : '결과 가리기') + ' (H)' }),
      tool(shut && !over ? 'unlock' : 'lock', over ? '마감됨' : shut ? '다시 받기' : '응답 마감', toggleClose, { disabled: !(isPoll || s.type === 'qna') || v.voting === 1 || over, on: shut || over, title: over ? '정답을 보여 주는 동안에는 응답을 받지 않아요' : (voteOver(v) ? '투표를 물리고 응답 다시 받기' : shut ? '응답 다시 받기' : '응답 마감') + ' (C)' }),
      v.votable ? tool('thumb', v.voting === 1 ? '투표 마감' : v.voting === 2 ? '투표 다시 열기' : '공감 투표 시작', reveal, { on: v.voting === 1, disabled: noVote(v), title: noVote(v) ? '응답이 들어오면 시작할 수 있어요' : '공감 투표 (Enter)' }) : null,
      s.config.hasCorrect && s.type !== 'quiz' ? tool('check', v.shown ? '정답 가리기' : '정답 보기', reveal, { on: v.shown, title: v.shown ? '정답을 가리고 응답을 다시 받아요 (Enter)' : '정답을 보여 주고 응답을 마감해요 (Enter)' }) : null,
      tool('timer', '타이머', (e) => popMenu(e.currentTarget, [
        ...[[10, '10초'], [30, '30초'], [60, '1분'], [120, '2분'], [180, '3분'], [300, '5분']].map(([sec, label]) => ({ label: `${label} 더하기`, icon: 'timer', onclick: () => setTimer(sec) })),
        '-',
        { label: '타이머 끄기', icon: 'x', onclick: () => setTimer(0) },
      ]), { disabled: !isPoll || over || voteOver(v), on: !!v.deadline && isPoll, title: '타이머 (1~5: 분, 8: 30초, 9: 10초, 0: 끄기)' }),
      sep(),
      tool('qr', '참여 안내', () => toggleLobby(), { on: lobbyOpen, title: '참여 안내 (I)' }),
      tool('chat', '질문', () => toggleQ(), { on: qpanelOpen, title: '질문 목록 (Q)', badge: v.pending ? '!' : v.qnaCount ? String(v.qnaCount) : '' }),
      fullTool({ minor: true }),
      tool('more', '더 보기', more, { minor: true }));
    syncLane();
  }
  // 아랫줄의 왼쪽·오른쪽 묶음이 도구 모음 밑으로 들어가지 않게, 도구가 차지하는 폭을 슬라이드에 알린다
  function syncLane() {
    slideEl.style.setProperty('--tools-w', tools.offsetWidth + 'px');
    fitFoot();
    clearLane();
  }
  // 슬라이드 목록에서 골라 바로 이동한다.
  async function slideList(e) {
    const anchor = e.currentTarget;
    try {
      await loadTitles();
    } catch (err) {
      return toast(err.message, true);
    }
    return popMenu(anchor, titles.map((t, i) => ({ label: `${i + 1}. ${t.question || TYPE_NAMES[t.type]}`, lead: LP.typeTile(t.type, 16), on: i === view.index, onclick: () => command('goto', { index: i }) })), 'st-slides');
  }
  // 휴대폰 리모컨 연결: 한 번만 쓸 수 있는 QR을 만들어 보여 준다. 찍은 휴대폰은 로그인 없이 리모컨이 된다.
  // 찍히면 창이 그렇게 말하고 스스로 닫힌다. 리모컨으로 벌써 넘겼으면 기다리지 않고 바로 비켜 준다(uncover)
  let pair = null; // 열려 있는 연결 창: {box, note, close, mine, done}
  function watchPair(v) {
    if (!pair) return;
    if (v.remote !== 'paired') pair.mine = true; // 새 QR이 나간 뒤의 모습을 봤다: 이제부터의 '연결됨'은 이 창의 것이다
    else if (!pair.mine) version = ''; // 앞서 연결한 휴대폰의 기록이 아직 남아 보인다: 다음 갱신 때 통째로 다시 받는다
    else if (!pair.done) {
      pair.done = true;
      pair.box.classList.add('is-ok');
      setText(pair.note, '휴대폰이 연결됐어요');
      setTimeout(pair.close, 1500);
    }
  }
  async function pairRemote() {
    // 새 QR을 만드는 순간 앞서 연결한 휴대폰은 끊긴다: 쓰고 있던 리모컨이 창을 열어 본 것만으로 끊기지 않게 먼저 묻는다
    if (view.remote === 'paired' && !(await confirmBox('다른 휴대폰을 연결할까요?', '지금 리모컨으로 쓰는 휴대폰이 있어요. 새 QR을 만들면 그 휴대폰은 바로 끊겨요.', '새 QR 만들기'))) return undefined;
    let r;
    try {
      r = await api('POST', `/api/host/sessions/${sid}/remote-key`, {});
    } catch (e) {
      return toast(e.message, true);
    }
    const url = `${location.origin}/remote?s=${encodeURIComponent(sid)}&k=${r.key}`;
    const note = el('p', { class: 'remote-note', text: '휴대폰 카메라로 찍으면 바로 리모컨이 열려요' });
    const me = { note, mine: view.remote !== 'paired' };
    if (!me.mine) {
      version = '';
      pollIn(0);
    }
    await stageModal('휴대폰 리모컨 연결', [
      el('div', { class: 'remote-qr', data: { url } }, qrSvg(url, { margin: 0 }), el('div', { class: 'remote-ok' }, Avatars.face(Avatars.withMood(HOST, 6)), icon('check', 28))), note,
      el('p', { class: 'hint', text: '발표자만 찍어 주세요. 한 번 연결하면 이 QR은 더 쓸 수 없어요. 다른 사람이 먼저 찍었다면 창을 닫고 다시 열어 새 QR을 만들어 주세요.' }),
    ], [{ label: '닫기', kind: 'primary', value: true }], { onOpen: (close) => { pair = Object.assign(me, { close, box: note.parentNode }); } });
    if (pair === me) pair = null;
    return undefined;
  }
  async function resetSlide() {
    const slide = view.slide.id; // 창을 열 때 보던 슬라이드의 것이다: 그새 리모컨으로 넘어갔으면 아무것도 지우지 않는다
    if (await confirmBox('이 슬라이드의 응답을 지울까요?', '지금까지 들어온 응답이 모두 지워지고, 처음부터 다시 받아요.', '응답 지우기', true)) command('reset', { slide });
  }
  async function endSession() {
    if (ended) return;
    if (await confirmBox('발표를 마칠까요?', '참여 코드는 더 쓸 수 없게 돼요. 큰 화면에는 마무리 인사가 남아요.', '발표 마치기', true)) command('end');
  }

  // ===================================================================
  // 그리기
  // ===================================================================
  const scene = { key: null, timer: 0 };
  const sceneKey = (v) => (!v.started ? 'lobby' : v.slide.id + (v.slide.type === 'quiz' && v.phase === 'board' ? ':board' : ''));
  function paintSlide(v, entering) {
    applyTheme(v, roomOf(v));
    show(slideEl, v.started);
    if (!v.started) return;
    if (entering) {
      testMode = false;
      part(() => Viz.hideTip());
      clearTimeout(leaveTimer);
      clearTimeout(chartTimer);
      leaveTimer = 0;
      forget('main', 'collect', 'foot', 'winners', 'veil');
      memo.wasSide = '';
      memo.mainPhase = '';
    }
    part(() => renderChrome(v));
    part(() => renderMain(v));
    part(() => renderFoot(v));
    if (entering && !reduced()) replay(slideEl, 'is-in');
  }
  function render() {
    const v = view;
    if (!v || ended) return;
    if (changed('doc', v.title)) document.title = `${v.title} - 라이브폴`;
    const key = sceneKey(v);
    if (scene.key === null || key === scene.key) {
      if (!scene.timer) {
        const first = scene.key === null;
        scene.key = key;
        paintSlide(v, first);
      }
    } else if (!scene.timer) {
      // 장면이 바뀐다: 나가는 그림이 120ms 동안 흐려진 뒤 새 그림이 올라온다
      const swap = () => {
        scene.timer = 0;
        if (!view || ended) return;
        scene.key = sceneKey(view);
        slideEl.classList.remove('is-out');
        part(() => paintSlide(view, true));
      };
      if (scene.key === 'lobby' || reduced()) swap();
      else {
        slideEl.classList.add('is-out');
        scene.timer = setTimeout(swap, 120);
      }
    }
    part(() => renderReactions(v));
    part(() => renderLobby(v));
    part(() => renderJoin(v));
    part(() => renderTools(v));
    if (v.started && root.classList.contains('in-lobby')) { // 발표가 시작되면 대기실에서 보이던 도구는 물러난다
      clearTimeout(toolsTimer);
      toolsTimer = setTimeout(hideTools, 900);
      toolsShown = false; // 그 사이 위쪽에서 마우스를 움직이면 손잡이로 바뀐다
    }
    root.classList.toggle('in-lobby', !v.started);
    watchPair(v);
    part(() => renderQpanel(v));
    part(() => renderSpot(v));
  }

  // ===================================================================
  // 조작
  // ===================================================================
  // 무대를 덮어 둔 것(단축키, 참여 안내)이 있으면 그것부터 걷는다: 가려진 채로 장면이 넘어가지 않는다
  function lift() {
    if (keysOpen) toggleKeys(false);
    else if (view.started && lobbyOpen) toggleLobby(false);
    else return false;
    return true;
  }
  let nextAt = 0;
  function next() {
    if (!view || ended || lift()) return;
    const now = Date.now();
    const skipping = view.slide.type !== 'quiz' && now - nextAt < SKIP_MS;
    if (now - nextAt < TWICE_MS || (now - sceneAt < calmMs && !skipping)) return;
    nextAt = now;
    // 시작하기와 퀴즈의 한 걸음은 되돌릴 수 없으니, 앞서 누른 것이 아직 가는 중이면 더 쌓지 않는다
    const careful = !view.started || view.slide.type === 'quiz';
    if (careful && queue.some((j) => j.kind === 'next')) return;
    step('next', (v) => {
      if (!v.atEnd) return ['next'];
      wake('full', 5000); // 더 넘길 것이 없다: '발표 마치기'가 있는 도구 모음을 연다
      return null;
    });
  }
  const lastKey = {};
  const once = (k) => { // 시간을 더하는 키가 두 번 튀면 두 배가 된다: 바로 이어진 두 번째는 흘려보낸다
    const now = Date.now();
    const twice = now - (lastKey[k] || 0) < 250;
    lastKey[k] = now;
    return !twice;
  };
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || document.querySelector('.modal-back:not(.out)')) return; // 닫히는 중인 창은 막지 않는다
    const k = e.key;
    if (menuKey(e)) return;
    if (e.repeat && k !== 'ArrowUp' && k !== 'ArrowDown') { // 누르고 있는 키는 한 번만 센다
      if (k === ' ' || k.startsWith('Page') || k.startsWith('Arrow')) e.preventDefault();
      return;
    }
    if (blank) {
      e.preventDefault();
      toggleBlank(false);
      return;
    }
    const key = k.length === 1 ? k.toLowerCase() : k;
    const kor = { 'ㅗ': 'h', 'ㅊ': 'c', 'ㅑ': 'i', 'ㅂ': 'q', 'ㅏ': 'k', 'ㅠ': 'b', 'ㅅ': 't', 'ㄹ': 'f' }[key] || key; // 한글 자판 상태에서도 동작
    if (ended) {
      if (kor === 'f') fullscreen();
      return;
    }
    if (!view) return;
    if (k === 'Escape') {
      if (lift()) return;
      if (qpanelOpen) toggleQ(false);
      else unspot();
      return;
    }
    if ((tag === 'button' || tag === 'a') && (k === ' ' || k === 'Enter')) return; // 누른 버튼이 알아서 처리한다
    if (kor === ' ' || kor === 'ArrowRight' || kor === 'PageDown') {
      e.preventDefault();
      next();
    } else if (kor === 'ArrowLeft' || kor === 'PageUp') {
      e.preventDefault();
      if (!lift()) prev();
    } else if (kor === 'Enter') {
      e.preventDefault();
      if (!view.started) next();
      else if (lift()) return;
      else if (view.slide.type === 'quiz' && Date.now() - sceneAt < calmMs) return; // 퀴즈의 한 걸음은 되돌릴 수 없다: 보기가 막 열린 줄 모르고 한 번 더 누른 것은 흘려보낸다('다음'과 같다)
      else reveal();
    } else if (kor === 'ArrowUp' || kor === 'ArrowDown') {
      if (viz._spotStep) {
        e.preventDefault();
        viz._spotStep(kor === 'ArrowDown' ? 1 : -1); // 새 응답이 앞에 온다: 아래로 갈수록 먼저 온 것
      }
    } else if (kor === 'h') toggleHide();
    else if (kor === 'c') toggleClose();
    else if (kor === 'i') toggleLobby();
    else if (kor === 'q') toggleQ();
    else if (kor === 'k') toggleKeys();
    else if (kor === 'b') toggleBlank();
    else if (kor === 't') toggleTest();
    else if (kor === 'f') fullscreen();
    else if (/^[0-9]$/.test(kor)) {
      const sec = { 1: 60, 2: 120, 3: 180, 4: 240, 5: 300, 8: 30, 9: 10 }[kor];
      if (kor === '0') setTimer(0);
      else if (sec && once(kor)) setTimer(sec);
    }
  });
  ticket.onclick = () => {
    ticket.blur();
    toggleLobby();
  };

  // 도구: 마우스를 움직이면 아래 가운데에 작은 손잡이("도구")가 나타나고, 화면 아래 20%로 내려오거나 손잡이를 누르면 도구 모음이 열린다.
  // 시작 전 대기실과 마무리 화면에서는 어디서 움직여도 바로 열린다. 2.5초 동안 움직임이 없으면 마우스 화살표와 함께 사라진다.
  // 키를 눌러서는 나타나지 않는다.
  let idleTimer = 0;
  let toolsTimer = 0;
  let toolsShown = false;
  let movedAt = 0;
  let openedAt = 0; // 손잡이가 보이던 자리에서 도구 모음이 열린 때
  const hideTools = () => {
    // 메뉴가 열려 있거나 도구 위에 마우스가 머무는 동안(길어야 5초)은 남겨 둔다
    if (menuEl || ((tools.matches(':hover') || handle.matches(':hover')) && Date.now() - movedAt < 5000)) {
      toolsTimer = setTimeout(hideTools, 800);
      return;
    }
    toolsShown = false;
    root.classList.remove('tools-on', 'tools-peek');
    clearLane();
  };
  // 4위와 5위는 아랫줄 오른쪽에 선다. 도구 모음이 떠 있는 동안 그 밑에 걸리는 사람은 잠시 비운다: 이름이 반쯤 잘려 보이지 않게
  function clearLane() {
    const mid = window.innerWidth / 2;
    for (const n of viz.querySelectorAll('.vz-runner')) {
      const r = n.getBoundingClientRect();
      n.classList.toggle('is-under', toolsShown && r.bottom > tools.offsetTop && r.left < mid + tools.offsetWidth / 2 + 8 && r.right > mid - tools.offsetWidth / 2 - 8);
    }
  }
  function wake(how, hold) { // how: 'full' 도구 모음, 'peek' 손잡이, 없으면 마우스 화살표만
    root.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => !menuEl && root.classList.add('idle'), 2500);
    if (!how || (how === 'peek' && toolsShown)) return; // 열려 있던 도구는 제 시간이 다 될 때까지 둔다
    if (how === 'full' && !toolsShown) openedAt = root.classList.contains('tools-peek') ? Date.now() : 0;
    toolsShown = how === 'full';
    root.classList.toggle('tools-on', toolsShown);
    root.classList.toggle('tools-peek', !toolsShown);
    clearLane();
    clearTimeout(toolsTimer);
    toolsTimer = setTimeout(hideTools, hold || 2500);
  }
  const wakeAt = (e) => {
    const free = !view || !view.started || ended;
    wake(free || e.clientY >= window.innerHeight * 0.8 || tools.contains(e.target) || menuEl ? 'full' : 'peek');
  };
  let lastXY = '';
  document.addEventListener('pointermove', (e) => {
    const xy = e.clientX + ',' + e.clientY;
    if (xy === lastXY) return; // 화면이 바뀌어 생기는 가짜 움직임은 세지 않는다
    lastXY = xy;
    movedAt = Date.now();
    wakeAt(e);
  });
  handle.onclick = () => {
    handle.blur();
    wake('full', 5000);
  };
  // 보이지 않는 도구는 눌리지 않는다: 숨어 있을 때 누르면 먼저 나타나기만 한다(터치 화면, 움직임 없이 누르는 포인터).
  // 손잡이를 누르러 내려오는 사이에 도구 모음이 열리면 그 누름은 손잡이를 누른 것이다: 그 자리에 놓인 도구가 눌리지 않게 한다.
  let armed = true;
  const onHandle = (e) => {
    const b = handle.getBoundingClientRect();
    return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
  };
  document.addEventListener('pointerdown', (e) => {
    armed = toolsShown && !(Date.now() - openedAt < 700 && onHandle(e));
    if (!handle.contains(e.target)) wakeAt(e);
  }, true);
  tools.addEventListener('click', (e) => {
    if (armed || e.detail === 0) return; // detail 0 = 키보드로 누른 것
    e.preventDefault();
    e.stopPropagation();
  }, true);

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      layoutV++;
      closeMenu();
      forget('lobby');
      for (const box of [lobbyEl, joinEl]) if (box) fitHost(box);
      syncLane();
      if (view && !ended) render();
    }, 200);
  });

  // 휴대폰처럼 좁은 화면으로 열었으면 리모컨을 권한다(이 화면은 큰 화면용이다).
  if (window.innerWidth < 700) {
    const tip = ui.appendChild(el('div', { class: 'phone-tip' }, el('span', { text: '휴대폰에서는 리모컨이 더 편해요' }),
      el('a', { class: 'btn primary sm', href: '/remote?s=' + encodeURIComponent(sid), text: '리모컨 열기' }), el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': '닫기', onclick: () => tip.remove() }, icon('x', 16))));
  }

  loop();
})();
