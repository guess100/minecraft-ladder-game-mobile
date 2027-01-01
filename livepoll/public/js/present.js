'use strict';
// 큰 화면(/present): 방 전체가 함께 보는 무대. WebSocket 없이 HTTPS 요청만으로 1초마다 최신 상태를 받아 온다.
//  - 받은 상태를 직전과 견줘 바뀐 곳만 고친다. 바뀐 것이 없는 갱신은 화면을 건드리지 않는다(부품마다 서명을 기억한다).
//  - 차트는 Viz가 같은 요소를 고쳐 가며 움직인다. 여기서는 그 둘레(위 줄, 참여 안내, 질문, 타이머, 진행자 자리, 아래 줄)와
//    장면(대기실, 응답 받는 중, 퀴즈, 순위, 마무리)을 맡는다.
//  - 발표자 도구는 무대 그림 밖에 있다. 마우스를 화면 아래쪽으로 가져가야 나타나고, 키를 눌러서는 나타나지 않는다.
//    키 이름과 발표자에게 하는 말은 도구의 풍선말과 단축키 목록에만 있다.
//  - 발표가 끝나도 이 화면은 다른 곳으로 가지 않는다. 마무리 장면이 남고, 결과는 발표자가 도구에서 연다.
(function () {
  const { $, el, put, clear, api, toast, qs, fmtCode, fmtNum, icon, reactionIcon, qrSvg, modal, logo, TYPE_NAMES } = LP;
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

  let view = null;
  let version = '';
  let people = [];
  let pk = '';
  let skew = 0;
  let fails = 0;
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
  const changed = (k, sig) => (memo[k] === sig ? false : ((memo[k] = sig), true));
  const forget = (...keys) => keys.forEach((k) => delete memo[k]);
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
  const conn = el('span', { class: 'st-conn hidden', text: '연결을 확인하고 있어요' });
  const eyebrow = el('div', { class: 'st-eyebrow' }, logo(), deckName, kindDot, kindName, conn);
  const ticketHost = el('span', { text: location.host });
  const ticketCode = el('b');
  const ticketQr = el('div', { class: 'qr' });
  const ticket = el('button', { class: 'st-ticket', type: 'button', 'aria-label': '참여 안내 크게 보기' }, el('div', { class: 'st-ticket-txt' }, ticketHost, ticketCode), ticketQr);
  const question = el('h1', { class: 'st-q disp' });
  const sub = el('p', { class: 'st-sub hidden' });
  const clockWrap = el('div', { class: 'st-clockwrap hidden' });
  const viz = el('div', { class: 'st-viz' });
  const collect = el('aside', { class: 'st-collect is-off', 'aria-live': 'off' });
  const winners = el('div', { class: 'st-winners hidden' });
  const main = el('div', { class: 'st-main' }, viz, collect);
  const posText = el('span', { class: 'st-pos' });
  const dots = el('div', { class: 'st-dots' });
  const qCount = el('span', { class: 'st-qcount hidden' }, icon('chat', 18), el('b'));
  const status = el('div', { class: 'st-status' });
  const foot = el('footer', { class: 'st-foot' }, el('div', { class: 'st-prog' }, posText, dots, qCount), status);
  const slideEl = el('div', { class: 'st-slide hidden' }, eyebrow, ticket, question, sub, clockWrap, main, winners, foot);

  const rxLayer = el('div', { class: 'st-rx', 'aria-hidden': 'true' });
  const layer = el('div', { class: 'st-layer' }); // 대기실 · 마무리 · 참여 안내 · 질문 목록 · 단축키 · 빈 화면
  const tools = el('div', { class: 'st-tools st-chrome', role: 'toolbar', 'aria-label': '발표 도구' });
  const ui = el('div', { class: 'st-ui st-chrome' }); // 메뉴와 대화창(무대 테마를 따라가도록 무대 안에 둔다)
  put(root, slideEl, rxLayer, layer, tools, ui);

  // ===================================================================
  // 서버와 주고받기
  // ===================================================================
  function apply(r) {
    version = r.v;
    window.__lpVersion = r.v;
    if (r.status === 'ended') {
      if (!ended) {
        ended = true;
        renderClosing(r);
      }
      return;
    }
    view = r;
    if (r.now) skew = r.now - Date.now();
    if (r.people) people = r.people;
    if (r.pk) pk = r.pk;
    render();
  }
  async function loop() {
    const started = Date.now();
    let r = null;
    try {
      r = await api('GET', `/api/host/sessions/${sid}/view?v=${version}&pk=${pk}`);
      fails = 0;
      if (!conn.classList.contains('hidden')) conn.classList.add('hidden');
    } catch (e) {
      if (e.status === 404) return lost();
      if (++fails >= 2) conn.classList.remove('hidden');
    }
    if (r) apply(r); // 그리는 중에 난 오류가 통신 오류로 묻히지 않게 따로 부른다
    if (!ended) setTimeout(loop, Math.max(0, INTERVAL - (Date.now() - started)));
    return undefined;
  }
  // 없는 발표: 갈 곳을 알려 주는 화면을 남긴다(저절로 다른 곳으로 가지 않는다).
  function lost() {
    ended = true;
    clear(layer).appendChild(el('div', { class: 'st-lost st-chrome' }, LP.emptyState({ title: '발표를 찾지 못했어요', text: '이미 지워졌거나 주소가 잘못됐어요.', action: el('a', { class: 'btn primary', href: '/app', text: '내 발표 자료로' }) })));
  }

  // 누른 조작은 버리지 않고 차례로 보낸다. 앞선 요청의 답이 온 뒤의 상태를 보고 다음 조작을 정한다.
  const queue = [];
  let busy = false;
  function enqueue(job) {
    if (ended || queue.length >= 6) return;
    queue.push(job);
    pump();
  }
  async function pump() {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const c = queue.shift()();
      if (!c || ended) continue;
      try {
        apply(await api('POST', `/api/host/sessions/${sid}/command?pk=${pk}`, Object.assign({ type: c[0] }, c[1])));
      } catch (e) {
        queue.length = 0;
        toast(e.message, true);
      }
    }
    busy = false;
  }
  const command = (type, extra) => enqueue(() => [type, extra]);

  async function loadTitles() {
    if (!titles) titles = (await api('GET', `/api/host/sessions/${sid}/view?peek=1&pk=${pk}`)).slideTitles || [];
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
    if (changed('ticket', joinBar)) {
      show(ticket, joinBar);
      slideEl.classList.toggle('no-ticket', !joinBar);
    }
    const text = titleOf(v);
    const own = Viz.ownsTitle(v.slide);
    const board = v.slide.type === 'quiz' && v.phase === 'board';
    if (changed('q', text + '|' + own + '|' + board)) {
      question.textContent = text;
      question.className = 'st-q disp' + (board ? '' : LP.questionTier(text)) + (!text || own ? ' hidden' : '');
    }
    // 최종 순위의 작은 머리말
    const seat = board && v.final ? quizSeat(v) : null;
    const subText = board && v.final ? `${seat ? `퀴즈 ${seat.of}문제 · ` : ''}${people_(v.joined)} 참여` : '';
    if (changed('sub', subText)) {
      put(clear(sub), subText, el('br'), '함께해 주셔서 고마워요');
      show(sub, !!subText);
    }
    // 진행 위치
    if (changed('pos', v.index + '/' + v.total)) {
      posText.textContent = `${v.index + 1} / ${v.total}`;
      clear(dots);
      if (v.total <= 30) for (let i = 0; i < v.total; i++) dots.appendChild(el('i', { class: i === v.index ? 'on' : i < v.index ? 'done' : '' }));
    }
    // 모든 슬라이드에서 질문을 받는 발표: 올라온 질문 수를 조용히 알린다
    const qn = v.settings.qna === 'all' && v.slide.type !== 'qna' ? v.qnaCount : 0;
    if (changed('qn', qn)) {
      const grew = qCount._n !== undefined && qn > qCount._n;
      qCount._n = qn;
      qCount.lastChild.textContent = `질문 ${fmtNum(qn)}개`;
      show(qCount, qn > 0);
      if (grew) replay(qCount, 'is-new');
    }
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
    if (!changed('clock', on + '|' + v.deadline + '|' + v.timerMs)) return on;
    cancelAnimationFrame(clockRaf);
    clearTimeout(clockTimer);
    if (!on) {
      // 같은 슬라이드에서 타이머가 끝나면 줄이 접히며 사라진다(퀴즈에서는 그 자리에 "N명이 맞혔어요"가 펼쳐진다)
      if (!clockWrap.classList.contains('hidden') && memo.mainSlide === v.slide.id && !reduced()) {
        clockWrap.classList.add('is-closing');
        clockTimer = setTimeout(() => {
          clockWrap.classList.remove('is-closing');
          show(clockWrap, false);
          forget('main');
          if (view && !ended) renderMain(view); // 넓어진 자리에 차트를 다시 맞춘다
        }, 260);
      } else {
        clockWrap.classList.remove('is-closing');
        show(clockWrap, false);
      }
      return on;
    }
    clockWrap.classList.remove('is-closing');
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
  const SIDE = ['choice', 'ranking', 'points']; // 보기가 미리 보이는 유형: 진행자가 차트 오른쪽에 선다. 나머지는 첫 응답 전까지 가운데에 선다
  const sideType = (s) => SIDE.includes(s.type) && !(s.type === 'choice' && ['donut', 'pie', 'dots'].includes(s.config.layout));
  const gone = new Set(); // 진행자가 이미 자리를 비킨 슬라이드
  function askText(v) {
    const s = v.slide;
    if (v.closed) return '응답이 마감됐어요';
    if (s.type === 'choice' && s.config.multi) return '휴대폰에서 여러 개를 골라 주세요';
    return ASK[s.type] || '휴대폰으로 답해 주세요';
  }
  // 지금 진행자 자리에 무엇을 둘지. null이면 비운다.
  function collectPlan(v, tally) {
    const s = v.slide;
    if (!v.started) return null;
    if (s.type === 'quiz') {
      if (v.phase === 'wait') return { at: 'center', say: '곧 문제가 나와요', n: v.participants, a: '명이', b: '기다리고 있어요', note: '빨리 맞힐수록 점수가 높아요', meter: false };
      if (v.phase === 'open' && s.config.mode === 'type') return { at: 'center', say: '휴대폰에 답을 적어 주세요', n: v.answered, a: '명이', b: '답을 보냈어요', meter: true };
      return null;
    }
    if (!POLL.includes(s.type) || testMode) return null;
    const side = sideType(s);
    const plan = { at: side ? 'side' : 'center', say: askText(v), n: v.answered, a: '명이', b: '답했어요', meter: true };
    if (!tally) return plan; // 결과를 가려 둔 동안에는 끝까지 남아 수만 센다
    if (v.shown || v.voting) return null;
    if (v.answered === 0) {
      gone.delete(s.id);
      return v.closed && side ? null : plan;
    }
    if (!side || v.closed || gone.has(s.id)) return null;
    if (v.answered >= Math.max(1, Math.ceil(v.participants * 0.4))) { // 방의 40%가 답하면 차트에 자리를 내준다
      gone.add(s.id);
      return null;
    }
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
    const sig = [plan.at, plan.say, plan.n, plan.a, plan.b, plan.note || '', plan.meter, of, recent.join(',')].join('|');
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
    collect.classList.remove('is-off');
  }

  // ===================================================================
  // 퀴즈 정답 공개: 맞힌 사람 줄
  // ===================================================================
  let wn = null;
  function renderWinners(v) {
    const w = v.started && v.slide.type === 'quiz' && v.phase === 'result' && v.winners && v.winners.n > 0 ? v.winners : null;
    const sig = w ? JSON.stringify(w) : '';
    if (!changed('winners', sig)) return !!w;
    show(winners, !!w);
    if (!w) return false;
    if (!wn) {
      wn = { row: el('div', { class: 'st-wrow' }), more: el('span', { class: 'st-wmore' }), fast: el('div', { class: 'st-fast' }) };
      put(winners, el('span', { class: 'st-wcap' }, icon('check', 24), '맞힌 사람'), wn.row, wn.more, wn.fast);
    }
    clear(wn.row);
    w.faces.forEach((code, i) => wn.row.appendChild(el('span', { class: 'st-wface', style: { '--i': String(i) } }, Avatars.el(code))));
    setText(wn.more, w.n > w.faces.length ? `+${fmtNum(w.n - w.faces.length)}명` : '');
    clear(wn.fast);
    if (w.fast) put(wn.fast, Avatars.el(w.fast.avatar), el('div', null, el('small', { text: `가장 빨랐어요 · ${(Math.max(0, w.fast.ms) / 1000).toFixed(1)}초` }), el('b', { text: w.fast.name })));
    // 문제 화면에서 막 넘어왔으면 타일이 다 뒤집힌 뒤에 차례로 나타난다
    winners.style.setProperty('--d', memo.mainPhase === 'open' && !reduced() ? '1100ms' : '0ms');
    replay(winners, 'is-in');
    return true;
  }

  // ===================================================================
  // 가운데: 차트
  // ===================================================================
  let layoutV = 0; // 창 크기가 바뀌면 차트를 다시 맞춘다
  let leaveTimer = 0;
  function joinBlock(v) { // 내용 슬라이드의 '참여 안내' 배치
    return el('div', { class: 'st-joinblock' }, el('div', { class: 'qr' }, qrSvg(joinUrl(v.code), { margin: 0 })),
      el('div', { class: 'st-joinblock-txt' }, el('p', { text: '휴대폰 카메라로 QR을 찍어 주세요' }), el('p', null, '또는 ', el('b', { text: location.host }), ' 에서'), el('p', { class: 'lobby-code-inline disp', text: fmtCode(v.code) })));
  }
  function bindHide(node, ask, text, cmd) { // 무대에 뜬 응답·단어를 눌러 가린다(발표자만 아는 조작: 보이는 표시는 없다)
    if (node._bound) return;
    node._bound = true;
    node.style.cursor = 'pointer';
    node.addEventListener('click', async () => (await confirmBox(ask, text(), '가리기')) && cmd());
  }
  function stageQna(box, q) { // Q&A 슬라이드: 질문을 누르면 크게 보인다. 승인·숨김 단추는 질문 목록 패널과 리모컨에만 둔다
    const row = box.parentNode;
    row._q = q;
    if (row._bound) return;
    row._bound = true;
    row.style.cursor = 'pointer';
    row.addEventListener('click', () => command('qna', { id: row._q.id, action: 'highlight' }));
  }
  function renderMain(v) {
    const s = v.slide;
    const quiz = s.type === 'quiz';
    const tally = POLL.includes(s.type) ? (testMode ? Viz.sample(s, v.index + 3) : v.tally) : v.tally;
    const plan = collectPlan(v, tally);
    const clockOn = renderClock(v);
    const winOn = renderWinners(v);
    // 진행자가 비켜난 직후 260ms 동안은 막대를 아직 방 전체 기준으로 둔다(비킨 다음에 막대가 다시 자란다)
    let collecting = !!plan && plan.at === 'side';
    if (!collecting && memo.wasSide === s.id && !leaveTimer && tally && !reduced()) {
      leaveTimer = setTimeout(() => {
        leaveTimer = 0;
        memo.wasSide = '';
        forget('main');
        if (view && !ended) renderMain(view);
      }, 260);
    }
    if (collecting) memo.wasSide = s.id;
    else if (memo.wasSide !== s.id) memo.wasSide = '';
    if (leaveTimer) collecting = true;
    renderCollect(v, plan);

    const phase = quiz ? v.phase : 'poll';
    const veil = quiz && v.phase === 'wait'; // 퀴즈는 시작 전에 보기를 보여 주지 않는다(휴대폰과 같게)
    if (changed('veil', s.id + veil)) main.classList.toggle('is-veiled', veil);
    if (quiz && memo.mainPhase === 'wait' && v.phase === 'open' && memo.mainSlide === s.id && !reduced()) replay(main, 'is-start');
    memo.mainPhase = phase;
    memo.mainSlide = s.id;
    const kind = quiz && v.phase === 'board' && v.final ? 'final' : quiz && s.config.mode !== 'type' && v.phase !== 'board' ? 'tiles' : '';
    if (changed('kind2', kind + '|' + phase)) {
      main.dataset.kind = kind;
      main.dataset.phase = phase;
    }

    const base = [s.id, phase, layoutV, clockOn, winOn, collecting, v.participants * collecting, testMode];
    if (s.type === 'content') {
      if (changed('main', base.concat(v.code).join('|'))) Viz.draw(viz, s, null, { fit: true, join: () => joinBlock(v), bubble: v.index === 0 ? '오늘 진행은 제가 맡을게요!' : '' }); // 발표를 여는 제목 슬라이드에서만 진행 캐릭터가 인사한다
      return;
    }
    if (s.type === 'qna') {
      if (changed('main', base.concat(v.highlight, JSON.stringify(v.qna)).join('|'))) Viz.qna(viz, v.qna, s.id + ':qna', { fit: true, highlight: v.highlight, onItem: stageQna });
      return;
    }
    if (quiz && v.phase === 'board') {
      if (changed('main', base.concat(v.final, JSON.stringify(v.board)).join('|'))) Viz.board(viz, v.board, s.id + ':board', { fit: true, final: v.final });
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
      fit: true, reveal: v.shown, collect: collecting, total: v.participants,
      onItem(card, it) {
        if (!testMode) bindHide(card, '이 응답을 화면에서 가릴까요?', () => it.text, () => command('hideResponse', { id: it.id }));
      },
      onWord(span, word) {
        if (!testMode) bindHide(span, '이 단어를 화면에서 가릴까요?', () => word, () => command('hideWord', { word }));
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
      if (v.phase === 'wait') return { note: here };
      if (v.phase === 'open') return c.mode === 'type' ? { note: '답을 받고 있어요' } : { meter: [v.answered, of, '제출'], faces: v.recent || [] };
      if (v.phase === 'result') {
        const right = (v.tally && v.tally.correct) || [];
        const ans = c.mode !== 'type' && right.length ? ` · 정답은 ${right.map((i) => i + 1).join(', ')}번이에요` : '';
        return { note: `${people_(v.answered)} 제출${ans}` };
      }
      if (v.final) return { note: '' };
      const rows = Math.min((v.board || []).length, viz.querySelectorAll('.vz-brow').length || 5);
      return { note: rows ? `${people_(v.joined)} 중 상위 ${people_(rows)}` : '' };
    }
    if (testMode) return { test: true, note: '' };
    if (v.voting === 1) return { note: `공감 투표를 하고 있어요 · ${people_(v.voters || 0)} 투표` };
    if (v.voting === 2) return { note: `투표가 끝났어요 · ${people_(v.voters || 0)} 투표` };
    if (!v.tally) return { note: v.closed ? '응답이 마감됐어요 · 결과는 곧 함께 봐요' : '결과는 잠시 뒤에 함께 봐요' };
    if (memo.collect && memo.collect !== 'off') return { note: v.closed ? '응답이 마감됐어요' : '응답을 받고 있어요' };
    let label = '응답';
    if (t === 'wordcloud') label = `참여 · 단어 ${fmtNum((v.tally.words || []).reduce((a, w) => a + w.count, 0))}개`;
    else if (t === 'open' && v.tally.total > v.answered) label = `참여 · 응답 ${fmtNum(v.tally.total)}개`;
    return { note: v.closed ? '응답이 마감됐어요' : '', meter: [v.answered, of, label] };
  }
  function renderFoot(v) {
    const p = footPlan(v);
    const sig = JSON.stringify(p);
    if (!changed('foot', sig)) return;
    if (!ft) {
      ft = { test: el('span', { class: 'chip test' }, icon('flask', 18), '예시 응답이에요 · 저장되지 않아요'), note: el('span', { class: 'chip st-note hidden' }), faces: el('span', { class: 'st-faces hidden' }),
        fill: el('i'), of: document.createTextNode(''), n: el('b'), label: document.createTextNode(''), map: new Map() };
      ft.text = el('span', { class: 'chip st-count' }, ft.of, ft.n, ft.label);
      ft.meter = el('div', { class: 'st-meter hidden' }, el('div', { class: 'st-track' }, ft.fill), ft.text);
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
      const [n, of, label] = p.meter;
      ft.fill.style.width = `${of ? Math.min(100, (n / of) * 100) : 0}%`;
      setText(ft.of, v.participants ? `${people_(of)} 중 ` : '');
      setText(ft.n, people_(n));
      setText(ft.label, ' ' + label);
    }
  }

  // ===================================================================
  // 반응: 아래에서 떠올라 흩어지는 그림. 한 번에 화면에 24개까지, 넘치면 "+N"으로 알린다
  // ===================================================================
  let lastRx = null;
  function floatRx(kind, extra) {
    const u = Math.min(window.innerHeight, window.innerWidth * 0.5625) / 100;
    const node = el('span', { class: 'st-rx-one' }, reactionIcon(kind, 48), extra ? el('b', { text: `+${fmtNum(extra)}` }) : null);
    node.style.left = (6 + Math.random() * 86).toFixed(1) + '%';
    rxLayer.appendChild(node);
    const done = () => node.remove();
    if (reduced() || !node.animate) return setTimeout(done, 1600);
    const rise = (46 + Math.random() * 18) * u;
    const sway = (1.2 + Math.random() * 1.2) * u;
    const ph = Math.random() * Math.PI * 2;
    const frames = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const y = -rise * (1 - Math.pow(1 - t, 2));
      const x = sway * Math.sin(ph + t * Math.PI * 2.4);
      frames.push({ transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${t < 0.1 ? 0.5 + t * 5 : 1})`, opacity: t < 0.1 ? t * 10 : t > 0.7 ? Math.max(0, (1 - t) / 0.3) : 1 });
    }
    node.animate(frames, { duration: 2400, delay: Math.random() * Math.min(900, INTERVAL), easing: 'linear', fill: 'both' }).onfinish = done;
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
      el('p', { class: 'l-url' }, '또는 ', el('b', { text: location.host }), ' 에서'), el('p', { class: 'lobby-code disp', text: fmtCode(v.code) }));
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
      const title = el('p', { class: 'l-title' });
      const head = el('div', { class: 'l-head' }, el('div', null, title, el('p', { class: 'st-lock' }, num, el('span', null, '명이', el('b', { text: '모였어요' })))), el('p', { class: 'l-soon' }, el('i'), soon));
      lobbyEl = el('div', { class: 'lobby st-lobby', data: { code: v.code } }, joinPanel(v), el('section', { class: 'l-plaza' }, head, crowd, empty));
      Object.assign(lobbyEl, { _num: num, _soon: soon, _crowd: crowd, _empty: empty, _title: title, _head: head });
      layer.appendChild(lobbyEl);
      forget('lobby');
      warmFonts();
    }
    setText(lobbyEl._title, v.title);
    const sig = pk + '|' + people.length;
    if (!changed('lobby', sig)) return;
    const n = people.length;
    const grew = lobbyEl._num._to !== undefined && n > lobbyEl._num._to;
    setCount(lobbyEl._num, n);
    lobbyEl._num.style.marginLeft = `-${slackOf(lobbyEl._num, fmtNum(n)).toFixed(1)}px`; // 잡아 둔 폭의 남는 만큼 왼쪽으로 당겨, 숫자의 왼쪽 끝이 제목과 한 줄에 선다
    lobbyEl.classList.toggle('is-empty', n === 0);
    // 새로 온 사람을 한 줄로 알린다. 잠시 뒤 평소 문장으로 돌아간다
    clearTimeout(soonTimer);
    const idle = n ? '모두 모이면 시작할게요' : 'QR을 찍고 들어와 주세요';
    if (grew && n) {
      setText(lobbyEl._soon, `${people[n - 1][0]} 님이 들어왔어요`);
      replay(lobbyEl._soon.parentNode, 'is-new');
      soonTimer = setTimeout(() => lobbyEl && setText(lobbyEl._soon, '모두 모이면 시작할게요'), 4000);
    } else setText(lobbyEl._soon, idle);
    Viz.crowd(lobbyEl._crowd, people.slice(-150), 'crowd', { fit: true });
  }
  // 대기실에 있는 동안 두 굵기의 글꼴 조각을 미리 받아 둔다(첫 질문에서 글자가 바뀌어 보이지 않게).
  let warmed = false;
  async function warmFonts() {
    if (warmed || !document.fonts || !document.fonts.load) return;
    warmed = true;
    let text = '0123456789 명이 모였어요 답했어요 맞혔어요 응답을 받고 있어요 휴대폰에서 하나를 골라 주세요 지금 순위 최종 순위 정답 공감 질문 참여 제출 초 분 중 개 점 위 방금 함께해 주셔서 고마워요 ?!.,·+/';
    try {
      text += (await loadTitles()).map((t) => t.question).join(' ');
    } catch (e) { /* 제목을 못 받아도 기본 글자는 받아 둔다 */ }
    try {
      await Promise.all([400, 700].map((w) => document.fonts.load(`${w} 1em "LINE Seed KR"`, text)));
    } catch (e) { /* 글꼴은 덤이다 */ }
    root.classList.add('fonts-ready');
    forget('kind', 'sub', 'lobby'); // 글꼴이 오면 숫자 폭을 다시 잰다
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
  function confettiSky(count, seed) {
    let s = seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const box = el('div', { class: 'st-confetti', 'aria-hidden': 'true' });
    let n = 0;
    for (let i = 0; i < 600 && n < count; i++) {
      const x = rnd() * 100;
      const y = rnd() * 72;
      if (y > 26 || (x > 15 && x < 85 && y > 11) || (x < 24 && y < 12)) continue; // 글과 위 줄이 있는 곳은 비운다
      const kind = n % 3;
      n++;
      box.appendChild(el('i', { style: { left: x.toFixed(1) + '%', top: y.toFixed(1) + '%', '--c': `var(--c${(n % 7) + 1})`, '--s': (1.3 + rnd() * 1.3).toFixed(2), '--ar': kind === 0 ? '.42' : '1', '--br': kind === 1 ? '50%' : '22%', '--rot': Math.round(rnd() * 180) + 'deg', '--dl': (n * 53) % 700 + 'ms' } }));
    }
    return box;
  }
  let closing = null;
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
    toggleBlank(false);
    closeMenu();
    clear(layer);
    document.querySelectorAll('.toast').forEach((t) => t.remove()); // 진행 중에 떠 있던 발표자 알림은 마무리 장면에 남기지 않는다
    lobbyEl = joinEl = qpanelEl = keysEl = null;
    slideEl.classList.add('hidden');
    const crowd = el('div', { class: 'e-crowd' });
    const stats = el('div', { class: 'e-stats' });
    closing = el('div', { class: 'closing' }, reduced() ? null : confettiSky(40, 5),
      el('div', { class: 'st-eyebrow' }, logo(), el('span', { text: info.title }), el('i'), el('span', { text: '마무리' })),
      el('div', { class: 'e-body' }, el('h1', { class: 'disp', text: '함께해 주셔서 고마워요' }), el('p', { class: 'e-sub', text: '오늘 나눈 의견은 발표자가 정리해서 공유해 드려요' }), crowd, stats),
      el('footer', { class: 'st-foot' }, info.total ? el('div', { class: 'st-prog' }, el('span', { text: `${info.total} / ${info.total}` }), info.total <= 30 ? el('div', { class: 'st-dots' }, Array.from({ length: info.total }, (_, i) => el('i', { class: i === info.total - 1 ? 'on' : 'done' }))) : null) : el('span'), el('span', { text: '발표가 끝났어요' })));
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
    wake(true);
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
    const act = (label, action) => el('button', { class: 'btn sm', type: 'button', text: label, onclick: (e) => { e.stopPropagation(); e.currentTarget.blur(); command('qna', { id: q.id, action }); } });
    box.append(act(view.highlight === q.id ? '크게 보기 끄기' : '크게 보기', 'highlight'), act(q.status === 'answered' ? '답변 취소' : '답변 완료', q.status === 'answered' ? 'unanswer' : 'answer'), act('숨기기', 'hide'));
  }
  function renderQpanel(v) {
    if (!qpanelOpen) {
      if (qpanelEl) {
        const old = qpanelEl;
        qpanelEl = null;
        forget('qpanel');
        old.classList.add('is-out');
        old.classList.remove('qpanel');
        setTimeout(() => old.remove(), reduced() ? 0 : 200);
      }
      return;
    }
    if (!qpanelEl) {
      const list = el('div', { class: 'qpanel-list' });
      const toggle = el('button', { class: 'btn sm', type: 'button', onclick: (e) => { e.currentTarget.blur(); command('qnaClose'); } });
      // 승인 전 질문은 모두가 보는 이 화면에 띄우지 않는다. 몇 개가 기다리는지만 알리고 리모컨에서 승인하게 한다.
      const wait = el('div', { class: 'qpanel-wait hidden' }, el('span'), el('a', { class: 'btn sm', href: '/remote?s=' + encodeURIComponent(sid), target: '_blank', rel: 'noopener', text: '리모컨에서 승인하기' }));
      qpanelEl = el('aside', { class: 'qpanel st-chrome', 'aria-label': '질문 목록' }, el('div', { class: 'qpanel-head' }, el('h2', { text: '질문' }), toggle, el('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', onclick: () => toggleQ(false) }, icon('x'))), el('div', { class: 'qpanel-body' }, wait, list));
      Object.assign(qpanelEl, { _wait: wait, _list: list, _toggle: toggle });
      layer.appendChild(qpanelEl);
    }
    if (!changed('qpanel', [v.qnaOpen, v.settings.qna, v.pending, v.highlight, JSON.stringify(v.qna)].join('|'))) return;
    setText(qpanelEl._toggle, v.qnaOpen ? '질문 그만 받기' : '질문 다시 받기');
    show(qpanelEl._toggle, v.settings.qna === 'all');
    show(qpanelEl._wait, v.pending > 0);
    setText(qpanelEl._wait.firstChild, `승인을 기다리는 질문 ${fmtNum(v.pending)}개`);
    Viz.qna(qpanelEl._list, v.qna || [], 'qpanel', { highlight: v.highlight, onItem: qnaButtons, empty: v.settings.qna === 'all' ? '질문이 올라오면 여기에 나타나요' : 'Q&A 슬라이드에서 질문을 받을 수 있어요' });
  }
  function toggleQ(on) {
    if (ended) return;
    qpanelOpen = on === undefined ? !qpanelOpen : on;
    forget('tools');
    if (view) render();
  }

  // ===================================================================
  // 단축키 목록 · 빈 화면 · 예시 응답
  // ===================================================================
  let keysEl = null;
  const KEYS = [['Space · → · PageDown', '다음'], ['← · PageUp', '이전 슬라이드'], ['Enter', '퀴즈 시작 · 정답 공개 · 공감 투표'], ['H', '결과 가리기 · 보기'], ['C', '응답 마감 · 다시 받기'], ['I', '참여 안내와 QR'], ['Q', '질문 목록'],
    ['1 ~ 5', '타이머 1~5분'], ['8 · 9', '타이머 30초 · 10초'], ['0', '타이머 끄기'], ['T', '예시 응답으로 미리 보기'], ['B', '빈 화면'], ['F', '전체 화면'], ['↑ · ↓', '주관식 응답 넘겨 보기'], ['K', '이 목록'], ['Esc', '창 닫기']];
  function toggleKeys(on) {
    keysOpen = on === undefined ? !keysOpen : on;
    if (keysEl) keysEl.remove();
    keysEl = null;
    if (!keysOpen) return;
    keysEl = el('div', { class: 'keys-back st-chrome', onclick: (e) => e.target === keysEl && toggleKeys(false) }, el('div', { class: 'keys', role: 'dialog', 'aria-label': '단축키' },
      el('div', { class: 'keys-head' }, el('h2', { text: '단축키' }), el('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', onclick: () => toggleKeys(false) }, icon('x'))),
      el('div', { class: 'keys-grid' }, KEYS.map(([k, d]) => el('div', { class: 'keys-row' }, el('span', { text: d }), el('span', { class: 'keys-caps' }, k.split(' · ').map((x) => el('kbd', { text: x }))))))));
    layer.appendChild(keysEl);
  }
  let blankEl = null;
  function toggleBlank(on) {
    blank = on === undefined ? !blank : on;
    if (blankEl) blankEl.remove();
    blankEl = blank ? layer.appendChild(el('div', { class: 'blank', onclick: () => toggleBlank(false) })) : null;
  }
  function toggleTest() {
    if (!view || !view.started || ended || !POLL.includes(view.slide.type)) return;
    testMode = !testMode;
    forget('main', 'foot', 'collect', 'tools');
    render();
  }

  // ===================================================================
  // 대화창과 메뉴: 무대 안(.st-ui)에 띄워 테마를 따라가게 한다
  // ===================================================================
  const confirmBox = (title, text, okLabel, danger) => modal(title, el('p', { class: 'muted', text, style: { whiteSpace: 'pre-line' } }),
    [{ label: '취소', kind: 'quiet', value: false, autofocus: !!danger }, { label: okLabel || '확인', kind: danger ? 'danger' : 'primary', value: true, autofocus: !danger }], { confirm: true, parent: ui }).then((x) => !!x);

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
    wake(true);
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
      if (v.phase === 'open') return '정답 공개';
      if (v.boardNext) return '순위 보기';
    }
    return v.atEnd ? '발표 마치기' : '다음';
  }
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}));
  function tool(ic, label, fn, o) {
    const opt = o || {};
    return el('button', { class: 'tool' + (opt.on ? ' on' : '') + (opt.bare ? ' bare' : ''), type: 'button', title: opt.title || label, 'aria-label': opt.bare ? label : null, 'aria-pressed': opt.on === undefined ? null : String(!!opt.on), disabled: opt.disabled, onclick: (e) => { e.currentTarget.blur(); fn(e); } },
      icon(ic, 20), opt.bare ? null : el('span', { text: label }), opt.badge ? el('i', { class: 'tool-badge', text: opt.badge }) : null);
  }
  const sep = () => el('span', { class: 'sep' });
  function renderTools(v) {
    if (ended) {
      if (!changed('tools', 'ended')) return;
      put(clear(tools), el('a', { class: 'st-go', id: 'results-btn', href: '/results?s=' + encodeURIComponent(sid) }, '결과 보기', icon('arrowRight', 20)),
        el('a', { class: 'tool', href: '/app' }, icon('tContent', 20), el('span', { text: '내 발표 자료' })), tool('expand', '전체 화면', fullscreen, { title: '전체 화면 (F)' }));
      return;
    }
    const s = v.slide;
    const isPoll = POLL.includes(s.type);
    const live = v.started;
    const go = nextLabel(v);
    const sig = [live, v.index, v.atEnd, go, s.id, v.hidden, v.closed, v.votable, v.voting, v.shown, !!v.deadline, lobbyOpen, qpanelOpen, testMode, v.qnaCount, v.pending, joinBar].join('|');
    if (memo.tools === sig || menuEl) return; // 메뉴가 열려 있으면 닫힌 뒤에 고친다(누르려던 항목이 사라지지 않게)
    memo.tools = sig;
    const goBtn = el('button', { class: 'st-go', type: 'button', id: live ? 'next-btn' : 'start-btn', title: v.atEnd ? '발표를 마치고 마무리 화면을 보여 줘요' : live ? '다음 (Space 또는 →)' : '시작하기 (Enter)', onclick: (e) => { e.currentTarget.blur(); if (v.atEnd) endSession(); else next(); } }, go, icon(v.atEnd ? 'check' : 'arrowRight', 20));
    const more = (e) => popMenu(e.currentTarget, [
      live && isPoll ? { label: testMode ? '예시 응답 끄기' : '예시 응답으로 미리 보기', icon: 'flask', onclick: toggleTest } : null,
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
      put(tools, goBtn, sep(), tool('expand', '전체 화면', fullscreen, { title: '전체 화면 (F)' }), tool('more', '더 보기', more));
      return;
    }
    put(tools,
      tool('arrowLeft', '이전 슬라이드', () => command('prev'), { bare: true, disabled: v.index === 0, title: '이전 슬라이드 (←)' }),
      goBtn,
      tool('tContent', '슬라이드', slideList, { title: '슬라이드 목록에서 골라 이동' }),
      sep(),
      tool(v.hidden ? 'eye' : 'eyeOff', v.hidden ? '결과 보기' : '결과 가리기', () => command('hide'), { disabled: !isPoll, on: v.hidden, title: (v.hidden ? '결과 보기' : '결과 가리기') + ' (H)' }),
      tool(v.closed ? 'unlock' : 'lock', v.closed ? '다시 받기' : '응답 마감', () => command('close'), { disabled: !(isPoll || s.type === 'qna') || !!v.voting, on: v.closed, title: (v.closed ? '응답 다시 받기' : '응답 마감') + ' (C)' }),
      v.votable ? tool('heart', v.voting === 1 ? '투표 마감' : v.voting === 2 ? '투표 다시 열기' : '공감 투표 시작', () => command('reveal'), { on: v.voting === 1, title: '공감 투표 (Enter)' }) : null,
      s.config.hasCorrect && s.type !== 'quiz' ? tool('check', v.shown ? '정답 가리기' : '정답 공개', () => command('reveal'), { on: v.shown, title: '정답 (Enter)' }) : null,
      tool('timer', '타이머', (e) => popMenu(e.currentTarget, [
        ...[[10, '10초'], [30, '30초'], [60, '1분'], [120, '2분'], [180, '3분'], [300, '5분']].map(([sec, label]) => ({ label: `${label} 더하기`, icon: 'timer', onclick: () => command('timer', { seconds: sec }) })),
        '-',
        { label: '타이머 끄기', icon: 'x', onclick: () => command('timer', { seconds: 0 }) },
      ]), { disabled: !isPoll, on: !!v.deadline && isPoll, title: '타이머 (1~5: 분, 8: 30초, 9: 10초, 0: 끄기)' }),
      sep(),
      tool('qr', '참여 안내', () => toggleLobby(), { on: lobbyOpen, title: '참여 안내 (I)' }),
      tool('chat', '질문', () => toggleQ(), { on: qpanelOpen, title: '질문 목록 (Q)', badge: v.pending ? '!' : v.qnaCount ? String(v.qnaCount) : '' }),
      tool('expand', '전체 화면', fullscreen, { title: '전체 화면 (F)' }),
      tool('more', '더 보기', more));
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
  let remoteNote = null;
  async function pairRemote() {
    let r;
    try {
      r = await api('POST', `/api/host/sessions/${sid}/remote-key`, {});
    } catch (e) {
      return toast(e.message, true);
    }
    const url = `${location.origin}/remote?s=${encodeURIComponent(sid)}&k=${r.key}`;
    remoteNote = el('p', { class: 'remote-note', text: '휴대폰 카메라로 찍으면 바로 리모컨이 열려요' });
    await modal('휴대폰 리모컨 연결', [el('div', { class: 'remote-qr', data: { url } }, qrSvg(url, { margin: 0 })), remoteNote,
      el('p', { class: 'hint', text: '발표자만 찍어 주세요. 한 번 연결하면 이 QR은 더 쓸 수 없어요. 다른 사람이 먼저 찍었다면 창을 닫고 다시 열어 새 QR을 만들어 주세요.' })], [{ label: '닫기', kind: 'primary', value: true }], { parent: ui });
    remoteNote = null;
    return undefined;
  }
  async function resetSlide() {
    if (await confirmBox('이 슬라이드의 응답을 지울까요?', '지금까지 들어온 응답이 모두 지워지고, 처음부터 다시 받아요.', '응답 지우기', true)) command('reset');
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
      Viz.hideTip();
      clearTimeout(leaveTimer);
      leaveTimer = 0;
      forget('main', 'collect', 'foot', 'winners', 'veil');
      memo.wasSide = '';
      memo.mainPhase = '';
    }
    renderChrome(v);
    renderMain(v);
    renderFoot(v);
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
        paintSlide(view, true);
      };
      if (scene.key === 'lobby' || reduced()) swap();
      else {
        slideEl.classList.add('is-out');
        scene.timer = setTimeout(swap, 120);
      }
    }
    renderReactions(v);
    renderLobby(v);
    renderJoin(v);
    renderTools(v);
    if (remoteNote && v.remote === 'paired' && !remoteNote.classList.contains('ok')) {
      remoteNote.classList.add('ok');
      put(clear(remoteNote), icon('check', 20), '휴대폰이 연결됐어요. 이 창은 닫아도 돼요');
    }
    renderQpanel(v);
  }

  // ===================================================================
  // 조작
  // ===================================================================
  let lastEndHint = 0;
  function next() {
    if (!view || ended) return;
    if (view.started && lobbyOpen) {
      toggleLobby(false);
      return;
    }
    enqueue(() => {
      if (!view.atEnd) return ['next'];
      if (Date.now() - lastEndHint > 4000) {
        lastEndHint = Date.now();
        toast('마지막 슬라이드예요. 발표 도구에서 발표를 마칠 수 있어요');
      }
      return null;
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || document.querySelector('.modal-back:not(.out)')) return; // 닫히는 중인 창은 막지 않는다
    const k = e.key;
    if (menuKey(e)) return;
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
      if (keysOpen) toggleKeys(false);
      else if (qpanelOpen) toggleQ(false);
      else if (lobbyOpen) toggleLobby(false);
      return;
    }
    if ((tag === 'button' || tag === 'a') && (k === ' ' || k === 'Enter')) return; // 누른 버튼이 알아서 처리한다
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
  ticket.onclick = () => {
    ticket.blur();
    toggleLobby();
  };

  // 도구는 마우스가 화면 아래 15% 안에서 움직일 때만 나타난다(시작 전 대기실과 마무리 화면에서는 어디서 움직여도 나타난다).
  // 2.5초 동안 움직임이 없으면 마우스 화살표와 함께 사라진다. 키를 눌러서는 나타나지 않는다.
  let idleTimer = 0;
  let toolsTimer = 0;
  let toolsShown = false;
  let movedAt = 0;
  const hideTools = () => {
    // 메뉴가 열려 있거나 도구 위에 마우스가 머무는 동안(길어야 5초)은 남겨 둔다
    if (menuEl || (tools.matches(':hover') && Date.now() - movedAt < 5000)) {
      toolsTimer = setTimeout(hideTools, 800);
      return;
    }
    toolsShown = false;
    root.classList.remove('tools-on');
  };
  function wake(withTools, hold) {
    root.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => !menuEl && root.classList.add('idle'), 2500);
    if (!withTools) return;
    toolsShown = true;
    root.classList.add('tools-on');
    clearTimeout(toolsTimer);
    toolsTimer = setTimeout(hideTools, hold || 2500);
  }
  let lastXY = '';
  const onMove = (e) => {
    const xy = e.clientX + ',' + e.clientY;
    if (xy === lastXY) return; // 화면이 바뀌어 생기는 가짜 움직임은 세지 않는다
    lastXY = xy;
    movedAt = Date.now();
    const free = !view || !view.started || ended;
    wake(free || e.clientY >= window.innerHeight * 0.85 || tools.contains(e.target) || !!menuEl);
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerdown', (e) => wake(tools.contains(e.target)));
  // 보이지 않는 도구는 눌리지 않는다: 숨어 있을 때 누르면 먼저 나타나기만 한다(터치 화면, 움직임 없이 누르는 포인터).
  let armed = true;
  tools.addEventListener('pointerdown', () => {
    armed = toolsShown;
    wake(true);
  }, true);
  tools.addEventListener('click', (e) => {
    if (armed) return;
    armed = true;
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
      if (view && !ended) render();
    }, 200);
  });

  // 휴대폰처럼 좁은 화면으로 열었으면 리모컨을 권한다(이 화면은 큰 화면용이다).
  if (window.innerWidth < 700) {
    const tip = ui.appendChild(el('div', { class: 'phone-tip' }, el('span', { text: '휴대폰에서는 리모컨이 더 편해요' }),
      el('a', { class: 'btn primary sm', href: '/remote?s=' + encodeURIComponent(sid), text: '리모컨 열기' }), el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': '닫기', onclick: () => tip.remove() }, icon('x', 16))));
  }

  wake(true, 6000); // 처음 6초는 도구가 어디 있는지 보여 준다
  loop();
})();
