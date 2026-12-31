'use strict';
// 사내 접속 시험: 이 페이지를 사내 PC에서 열어 1초 갱신이 되는지 확인한다.
(function () {
  const { $, el, api } = LP;
  const num = el('div', { style: { fontSize: '4rem', fontWeight: '900', lineHeight: '1', fontVariantNumeric: 'tabular-nums' }, text: '-' });
  const pollState = el('span', { class: 'badge gray', text: '확인 중' });
  const wsState = el('span', { class: 'badge gray', text: '확인 중' });
  const stats = el('p', { class: 'muted small' });
  $('#root').append(el('main', { class: 'hero' },
    el('div', { class: 'brand', style: { fontSize: '1.6rem' } }, el('i'), '라이브폴 접속 시험'),
    el('div', { class: 'card stack center' },
      el('p', { class: 'muted', text: '아래 숫자가 1초마다 바뀌면 이 PC에서 발표 화면을 쓸 수 있습니다.' }), num,
      el('div', { class: 'row', style: { justifyContent: 'center' } }, el('b', { text: 'HTTPS 1초 갱신' }), pollState),
      el('div', { class: 'row', style: { justifyContent: 'center' } }, el('b', { text: 'WebSocket' }), wsState),
      stats,
      el('p', { class: 'muted small', text: 'WebSocket이 "막힘"이어도 발표 화면은 HTTPS 갱신만으로 동작합니다. 참가자 화면도 자동으로 HTTPS 방식으로 바뀝니다.' }))));

  let ok = 0;
  let fail = 0;
  let last = 0;
  async function tick() {
    const t = performance.now();
    try {
      const r = await api('GET', '/api/check', undefined, { auth: false });
      num.textContent = r.n;
      ok++;
      last = Math.round(performance.now() - t);
      pollState.className = 'badge live';
      pollState.textContent = '정상';
    } catch (e) {
      fail++;
      pollState.className = 'badge warn';
      pollState.textContent = '실패';
    }
    stats.textContent = `성공 ${ok}회 · 실패 ${fail}회 · 최근 응답 ${last}ms`;
    setTimeout(tick, 1000);
  }
  tick();

  try {
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    const guard = setTimeout(() => ws.close(), 6000);
    let done = false;
    ws.onopen = () => ws.send('{"t":"ping"}');
    ws.onmessage = () => {
      done = true;
      clearTimeout(guard);
      wsState.className = 'badge live';
      wsState.textContent = '가능';
      ws.close();
    };
    ws.onclose = () => {
      if (done) return;
      wsState.className = 'badge warn';
      wsState.textContent = '막힘';
    };
  } catch (e) {
    wsState.className = 'badge warn';
    wsState.textContent = '막힘';
  }
})();
