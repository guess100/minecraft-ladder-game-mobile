'use strict';
// 접속 시험(/check): 발표에 쓸 PC에서 열어, 그 자리에서 라이브폴을 쓸 수 있는지 확인한다.
//  1) 화면 갱신(HTTPS): 1초마다 서버에서 새 숫자를 받아 온다. 발표 화면과 리모컨이 쓰는 길이다.
//  2) 실시간 연결(WebSocket): 참가자 휴대폰이 쓰는 빠른 길. 막혀 있어도 자동으로 HTTPS 방식으로 바뀐다.
// 결과를 쉬운 말로 알려 주고, 막혔을 때 무엇을 하면 되는지 적어 준다.
(function () {
  const { $, el, put, clear, api, icon, toast, copyText, topbar } = LP;
  const page = el('main', { class: 'page narrow' });
  // 로그인하지 않은 사람(전산 담당자, 처음 온 발표자)에게는 눌러도 로그인 화면만 나오는 메뉴를 내놓지 않는다: 로고와 로그인 버튼뿐.
  const doorBar = (right) => topbar(null, null, right, { nav: false, door: false, home: '/' });
  let bar = doorBar();
  $('#root').append(bar, page);
  // 로그인한 발표자라면 머리글에 메뉴와 계정을 보여 준다. 서버에 닿지 않아도 시험 화면은 바로 떠야 하므로 기다리지 않는다.
  let user = null;
  api('GET', '/api/me', undefined, { auth: false }).then((r) => {
    user = r.user;
    bar.replaceWith((bar = topbar(user)));
    shown = '';
    verdict();
  }, () => bar.replaceWith((bar = doorBar(el('a', { class: 'btn', href: '/login?next=/check', text: '발표자 로그인' })))));

  const face = el('div', { class: 'chk-face' });
  const badge = el('span', { class: 'badge gray', text: '확인 중' });
  const title = el('h2', { text: '이 PC에서 쓸 수 있는지 확인하고 있어요', 'aria-live': 'polite' });
  const line = el('p', { text: '몇 초만 기다려 주세요.' });
  const num = el('div', { class: 'v', text: '–' });
  const speed = el('div', { class: 'v', text: '–' });
  const stats = el('small', { text: '성공 0회 · 실패 0회' });
  const pollState = el('span', { class: 'badge gray', text: '확인 중' });
  const wsState = el('span', { class: 'badge gray', text: '확인 중' });
  const help = el('div', { class: 'chk-help', 'aria-live': 'polite' });
  const acts = el('div', { class: 'chk-acts' });

  put(page,
    el('div', { class: 'hd' }, el('div', null, el('h1', { text: '접속 시험' }), el('p', { text: '발표에 쓸 PC에서 이 화면을 열어, 그 자리에서 라이브폴을 쓸 수 있는지 확인해요.' }))),
    el('div', { class: 'chk-top' }, face, el('div', null, badge, title, line)),
    el('div', { class: 'stats chk-stats' },
      el('div', { class: 'stat' }, el('div', { class: 'k', text: '서버에서 받은 숫자' }), num, el('small', { text: '1초마다 바뀌면 화면 갱신이 되는 거예요' })),
      el('div', { class: 'stat' }, el('div', { class: 'k', text: '응답 시간' }), speed, stats)),
    el('div', { class: 'chk-list' },
      el('div', { class: 'chk-row' }, el('div', null, el('b', { text: '화면 갱신 (HTTPS)' }), el('span', { class: 'd', text: '큰 화면과 리모컨이 1초마다 새 내용을 받아 오는 길이에요. 이것만 되면 발표할 수 있어요.' })), pollState),
      el('div', { class: 'chk-row' }, el('div', null, el('b', { text: '실시간 연결 (WebSocket)' }), el('span', { class: 'd', text: '참가자 휴대폰이 쓰는 빠른 길이에요. 막혀 있으면 자동으로 HTTPS 방식으로 바뀌어요.' })), wsState)),
    help, acts);

  let ok = 0;
  let fail = 0;
  let last = 0;
  let streak = 0; // 잇달아 실패한 횟수
  let ws = 'wait'; // wait | ok | blocked
  let shown = '';

  const host = location.host;
  const copyBtn = () => el('button', { class: 'btn', type: 'button', onclick: async () => toast((await copyText(location.origin)) ? '주소를 복사했어요' : '복사하지 못했어요. 주소 표시줄에서 직접 복사해 주세요.') }, icon('copy', 18), '주소 복사');
  function verdict() {
    const state = streak >= 2 || (fail && !ok) ? 'down' : ok < 2 || ws === 'wait' ? 'wait' : last > 1500 ? 'slow' : ws === 'blocked' ? 'poll' : 'good';
    if (state === shown) return;
    shown = state;
    const set = (mood, cls, word, head, text) => {
      clear(face).append(Avatars.face(Avatars.withMood(LP.HOST, mood)));
      badge.className = 'badge ' + cls;
      badge.textContent = word;
      title.textContent = head;
      line.textContent = text;
    };
    clear(help);
    clear(acts);
    const go = el('a', { class: 'btn primary', href: '/app', text: user ? '내 발표 자료로 가기' : '로그인하고 시작하기' });
    if (state === 'wait') {
      set(1, 'gray', '확인 중', '이 PC에서 쓸 수 있는지 확인하고 있어요', '몇 초만 기다려 주세요.');
      put(help, el('h3', { text: '무엇을 확인하나요?' }), el('p', { text: '회사 안의 PC는 보안 프로그램 때문에 일부 연결이 막혀 있을 수 있어요. 큰 화면이 쓰는 길과 참가자가 쓰는 길을 하나씩 열어 봐요.' }));
    } else if (state === 'good') {
      set(6, 'good', '준비됐어요', '이 PC에서 발표할 수 있어요', '화면 갱신과 실시간 연결이 모두 잘 돼요.');
      put(help, el('h3', { text: '이제 이렇게 해 보세요' }), el('p', { text: '발표 자료를 열어 ‘발표 시작’을 누르면 돼요. 발표 당일에도 같은 PC와 같은 네트워크를 쓰는 것이 가장 안전해요.' }));
      acts.append(go);
    } else if (state === 'poll') {
      set(3, 'good', '준비됐어요', '이 PC에서 발표할 수 있어요', '실시간 연결은 막혀 있지만 괜찮아요. 큰 화면은 HTTPS 갱신만으로 움직여요.');
      put(help, el('h3', { text: '실시간 연결이 막혀 있으면' }), el('p', { text: '이 네트워크에서 들어오는 참가자 화면은 자동으로 HTTPS 방식으로 바뀌어요. 응답이 1~2초 늦게 보일 수 있지만 모든 기능을 그대로 쓸 수 있어요. 따로 할 일은 없어요.' }));
      acts.append(go);
    } else if (state === 'slow') {
      set(4, 'warn', '느려요', '연결은 되지만 느려요', '응답이 1.5초보다 오래 걸려요. 큰 화면이 조금 늦게 바뀔 수 있어요.');
      put(help, el('h3', { text: '이렇게 해 보세요' }), el('ol', null,
        el('li', { text: '유선 랜이나 더 가까운 와이파이로 바꿔 보세요.' }),
        el('li', { text: '화상 회의나 큰 파일 내려받기를 잠시 멈춰 보세요.' }),
        el('li', { text: '그래도 느리면 전산 담당자에게 이 주소로 가는 길이 느리다고 알려 주세요.' })));
      acts.append(go, copyBtn());
    } else {
      set(5, 'bad', '막혔어요', '이 PC에서 서버에 닿지 않아요', '1초마다 받아야 할 숫자를 받지 못하고 있어요. 이대로는 큰 화면이 움직이지 않아요.');
      put(help, el('h3', { text: '이렇게 해 보세요' }), el('ol', null,
        el('li', { text: '인터넷(사내망)이 연결되어 있는지 확인하고, 이 화면을 새로 고쳐 보세요.' }),
        el('li', null, '휴대폰(LTE)에서 같은 주소 ', el('code', { text: host }), ' 를 열어 보세요. 휴대폰에서는 되고 이 PC에서만 안 되면 회사 보안 프로그램이 막고 있는 거예요.'),
        el('li', { text: '전산 담당자에게 위 주소를 허용해 달라고 요청해 주세요. 아래 버튼으로 주소를 복사할 수 있어요.' })));
      acts.append(copyBtn(), el('button', { class: 'btn quiet', type: 'button', text: '새로 고침', onclick: () => location.reload() }));
    }
  }

  async function tick() {
    const t = performance.now();
    try {
      const r = await api('GET', '/api/check', undefined, { auth: false });
      num.textContent = LP.fmtNum(r.n);
      ok++;
      streak = 0;
      last = Math.round(performance.now() - t);
      speed.textContent = LP.fmtNum(last) + 'ms';
      pollState.className = 'badge good';
      pollState.textContent = '정상';
    } catch (e) {
      fail++;
      streak++;
      pollState.className = 'badge bad';
      pollState.textContent = '실패';
    }
    stats.textContent = `성공 ${ok}회 · 실패 ${fail}회` + (ok ? ` · 최근 응답 ${LP.fmtNum(last)}ms` : '');
    verdict();
    setTimeout(tick, 1000);
  }

  const blocked = () => {
    ws = 'blocked';
    wsState.className = 'badge warn';
    wsState.textContent = '막힘';
    verdict();
  };
  try {
    const sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    const guard = setTimeout(() => sock.close(), 6000);
    let done = false;
    sock.onopen = () => sock.send('{"t":"ping"}');
    sock.onmessage = () => {
      done = true;
      clearTimeout(guard);
      ws = 'ok';
      wsState.className = 'badge good is-ok';
      wsState.textContent = '가능';
      sock.close();
      verdict();
    };
    sock.onclose = () => !done && blocked();
  } catch (e) {
    blocked();
  }
  verdict();
  tick();
})();
