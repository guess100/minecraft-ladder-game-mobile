'use strict';
// 부하 시험: 가상 참가자 N명이 몇 초 안에 몰려서 응답할 때 서버가 버티는지 본다.
//   node test/load.js [참가자 수=500] [폴링 참가자 수=50]
const WebSocket = require('ws');
const { createApp } = require('../server/index.js');

const N = Number(process.argv[2]) || 500;
const POLLERS = Number(process.argv[3]) || 50;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (arr, p) => arr.sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor(arr.length * p))];

(async () => {
  // LOAD_DISK=1 이면 실제 운영처럼 디스크의 SQLite 파일에 저장한다.
  const disk = process.env.LOAD_DISK === '1' ? require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'livepoll-load-')) : null;
  const app = createApp({ memory: !disk, dataDir: disk || undefined, quiet: true, env: { ADMIN_USER: 'admin', ADMIN_PASSWORD: 'admin-pass-1234', JOIN_PER_IP: '100000' } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'admin', password: 'admin-pass-1234' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { cookie, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return r.status === 204 ? null : r.json();
  };
  const pres = await api('POST', '/api/presentations', { title: '부하 시험' });
  await api('PUT', `/api/presentations/${pres.id}`, { title: '부하 시험', settings: {}, slides: [
    { type: 'choice', question: '부하 시험 질문', config: { options: ['가', '나', '다', '라'] } },
    { type: 'wordcloud', question: '단어', config: { maxWords: 3 } },
  ] });
  const ses = await api('POST', `/api/presentations/${pres.id}/sessions`, {});
  const mem0 = process.memoryUsage().rss;

  // 발표 화면 폴링(1초)을 흉내 내며 응답 시간을 잰다.
  const pollTimes = [];
  let stop = false;
  let v = '';
  let last = null;
  (async () => {
    while (!stop) {
      const t = performance.now();
      const r = await api('GET', `/api/host/sessions/${ses.id}/view?v=${v}`);
      pollTimes.push(performance.now() - t);
      if (r) { v = r.v; last = r; }
      await sleep(1000);
    }
  })();

  console.log(`참가자 ${N}명(WebSocket) + ${POLLERS}명(HTTPS 폴링) 접속 중…`);
  const t0 = performance.now();
  const acks = [];
  let errors = 0;
  const clients = await Promise.all(Array.from({ length: N }, (_, i) => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const c = { ws, slideId: null, sentAt: 0, onAck: null };
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', code: ses.code, token: `load-token-${String(i).padStart(8, '0')}` })));
    ws.on('message', (d) => {
      const m = JSON.parse(d);
      if (m.type === 'state') { c.slideId = m.slide.id; c.state = m; resolve(c); }
      if (m.type === 'ack') { acks.push(performance.now() - c.sentAt); if (c.onAck) c.onAck(); }
      if (m.type === 'error') errors++;
    });
    ws.on('error', reject);
  })));
  const pollers = Array.from({ length: POLLERS }, (_, i) => ({ headers: { 'x-device-token': `poll-token-${String(i).padStart(8, '0')}`, 'content-type': 'application/json' } }));
  await Promise.all(pollers.map(async (p) => { p.state = await (await fetch(`${base}/api/play/${ses.code}/state`, { headers: p.headers })).json(); }));
  console.log(`  접속 완료: ${Math.round(performance.now() - t0)}ms`);

  // 3초 안에 모두 응답
  const t1 = performance.now();
  await Promise.all([
    ...clients.map((c, i) => new Promise((res) => {
      setTimeout(() => { c.onAck = res; c.sentAt = performance.now(); c.ws.send(JSON.stringify({ t: 'answer', slideId: c.slideId, value: [i % 4] })); }, Math.random() * 3000);
    })),
    ...pollers.map((p, i) => sleep(Math.random() * 3000).then(() => fetch(`${base}/api/play/${ses.code}/answer`, { method: 'POST', headers: p.headers, body: JSON.stringify({ slideId: p.state.slide.id, value: [i % 4] }) }))),
  ]);
  console.log(`  객관식 응답 ${N + POLLERS}건 접수: ${Math.round(performance.now() - t1)}ms`);
  await sleep(1200);
  const total = last.tally.counts.reduce((a, b) => a + b, 0);

  // 슬라이드 전환이 모두에게 전달되는 시간
  const t2 = performance.now();
  const moved = Promise.all(clients.map((c) => new Promise((res) => {
    const h = (d) => { const m = JSON.parse(d); if (m.type === 'state' && m.slide.type === 'wordcloud') { c.ws.off('message', h); c.slideId = m.slide.id; res(); } };
    c.ws.on('message', h);
  })));
  await api('POST', `/api/host/sessions/${ses.id}/command`, { type: 'next' });
  await api('POST', `/api/host/sessions/${ses.id}/command`, { type: 'next' });
  await moved;
  const pushMs = Math.round(performance.now() - t2);

  // 워드클라우드: 서로 다른 단어가 많이 들어올 때
  const t3 = performance.now();
  acks.length = 0;
  await Promise.all(clients.map((c, i) => new Promise((res) => {
    setTimeout(() => { c.onAck = res; c.sentAt = performance.now(); c.ws.send(JSON.stringify({ t: 'answer', slideId: c.slideId, value: [`단어${i % 60}`, `낱말${i % 17}`, `고유${i}`] })); }, Math.random() * 3000);
  })));
  const wordMs = Math.round(performance.now() - t3);
  await sleep(1200);
  stop = true;
  const words = last.tally;

  const ok = total === N + POLLERS && errors === 0 && words.n === N;
  console.log(`  집계 합계: ${total} / ${N + POLLERS}  (오류 ${errors}건)`);
  console.log(`  슬라이드 전환이 전원에게 도착: ${pushMs}ms`);
  console.log(`  워드클라우드 응답 ${N}건 접수: ${wordMs}ms, 서로 다른 단어 ${words.distinct}개`);
  console.log(`  응답 확인 지연: 중앙값 ${Math.round(pct(acks, 0.5))}ms, 95% ${Math.round(pct(acks, 0.95))}ms, 최대 ${Math.round(pct(acks, 1))}ms`);
  console.log(`  발표 화면 폴링 응답: 중앙값 ${pct(pollTimes, 0.5).toFixed(1)}ms, 최대 ${pct(pollTimes, 1).toFixed(1)}ms (${pollTimes.length}회)`);
  console.log(`  메모리: ${Math.round(mem0 / 1048576)}MB → ${Math.round(process.memoryUsage().rss / 1048576)}MB`);
  console.log(ok ? '부하 시험 통과' : '부하 시험 실패');
  for (const c of clients) c.ws.terminate();
  await app.close();
  if (disk) require('node:fs').rmSync(disk, { recursive: true, force: true });
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
