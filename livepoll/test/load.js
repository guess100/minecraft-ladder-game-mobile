'use strict';
// 부하 시험: 가상 참가자 N명이 몇 초 안에 몰려서 입장하고 응답할 때 서버가 버티는지 본다.
//   node test/load.js [WebSocket 참가자 수=500] [HTTPS 폴링 참가자 수=50]
//   LOAD_DISK=1 이면 실제 운영처럼 디스크의 SQLite 파일에 저장한다.
const WebSocket = require('ws');
const { createApp } = require('../server/index.js');

const N = Number(process.argv[2]) || 500;
const POLLERS = Number(process.argv[3]) || 50;
const ALL = N + POLLERS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (arr, p) => [...arr].sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor(arr.length * p))];
const ms = (t) => Math.round(performance.now() - t);

(async () => {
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
  const command = (type, extra) => api('POST', `/api/host/sessions/${ses.id}/command`, { type, ...extra });
  const pres = await api('POST', '/api/presentations', { title: '부하 시험' });
  await api('PUT', `/api/presentations/${pres.id}`, { title: '부하 시험', settings: { qna: 'all' }, slides: [
    { type: 'choice', question: '부하 시험 질문', config: { options: ['가', '나', '다', '라'] } },
    { type: 'wordcloud', question: '단어', config: { maxWords: 3 } },
    { type: 'quiz', question: '퀴즈', config: { mode: 'select', options: ['하나', '둘', '셋', '넷'], correct: [2], seconds: 30 } },
  ] });
  const ses = await api('POST', `/api/presentations/${pres.id}/sessions`, {});
  const mem0 = process.memoryUsage().rss;

  // 발표 화면의 1초 폴링을 흉내 내며 응답 시간을 잰다.
  const pollTimes = [];
  let stop = false;
  let v = '';
  let pk = '';
  let last = null;
  let people = 0;
  (async () => {
    while (!stop) {
      const t = performance.now();
      const r = await api('GET', `/api/host/sessions/${ses.id}/view?v=${v}&pk=${pk}`);
      pollTimes.push(performance.now() - t);
      if (r) {
        v = r.v;
        pk = r.pk;
        last = r;
        if (r.people) people = r.people.length;
      }
      await sleep(1000);
    }
  })();

  console.log(`참가자 ${N}명(WebSocket) + ${POLLERS}명(HTTPS 폴링)이 3초 안에 입장…`);
  const acks = [];
  let errors = 0;
  const t0 = performance.now();
  // 1) 입장: 접속하고, 이름과 캐릭터를 정한다.
  const clients = await Promise.all(Array.from({ length: N }, (_, i) => sleep(Math.random() * 3000).then(() => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const c = { ws, state: null, sentAt: 0, onAck: null, on: null };
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', code: ses.code, token: `load-token-${String(i).padStart(8, '0')}` })));
    let named = false;
    ws.on('message', (d) => {
      const m = JSON.parse(d);
      if (m.type === 'state') {
        c.state = m;
        if (!m.me && !named) {
          named = true;
          ws.send(JSON.stringify({ t: 'profile', nickname: `참가자${i}`, avatar: `${i % 32}-${i % 8}-${i % 4}` }));
        } else if (m.me) resolve(c);
        if (c.on) c.on(m);
      } else if (m.type === 'ack') {
        acks.push(performance.now() - c.sentAt);
        if (c.onAck) c.onAck();
      } else if (m.type === 'error') {
        errors++;
        if (process.env.LOAD_DEBUG) console.log('  오류:', m.message);
      }
    });
    ws.on('error', reject);
  }))));
  const pollers = Array.from({ length: POLLERS }, (_, i) => ({ headers: { 'x-device-token': `poll-token-${String(i).padStart(8, '0')}`, 'content-type': 'application/json' } }));
  const play = (p, method, path, body) => fetch(`${base}/api/play/${ses.code}${path}`, { method, headers: p.headers, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
  await Promise.all(pollers.map(async (p, i) => {
    await play(p, 'GET', '/state');
    p.state = await play(p, 'POST', '/profile', { nickname: `폴링${i}`, avatar: `${i % 32}-${i % 8}-0` });
  }));
  const joinMs = ms(t0);
  await sleep(1300);
  const lobbyPeople = people;

  // 모두에게 특정 상태가 도착할 때까지 기다린다.
  const untilAll = (pred) => Promise.all(clients.map((c) => new Promise((res) => {
    if (c.state && pred(c.state)) return res();
    c.on = (m) => {
      if (pred(m)) {
        c.on = null;
        res();
      }
    };
    return undefined;
  })));
  const answerAll = (valueOf) => Promise.all(clients.map((c, i) => new Promise((res) => {
    setTimeout(() => {
      c.onAck = res;
      c.sentAt = performance.now();
      c.ws.send(JSON.stringify({ t: 'answer', slideId: c.state.slide.id, value: valueOf(i) }));
    }, Math.random() * 3000);
  })));

  // 2) 시작: 첫 슬라이드가 모두에게 도착하는 시간
  let t = performance.now();
  let moved = untilAll((m) => m.started && m.slide && m.slide.type === 'choice');
  await command('next');
  await moved;
  const startMs = ms(t);

  // 3) 객관식: 3초 안에 모두 응답 + 다섯 명 중 한 명은 반응도 누른다.
  t = performance.now();
  await Promise.all([
    answerAll((i) => [i % 4]),
    ...clients.filter((_, i) => i % 5 === 0).map((c) => sleep(Math.random() * 3000).then(() => c.ws.send(JSON.stringify({ t: 'react', k: 'heart' })))),
    ...pollers.map((p, i) => sleep(Math.random() * 3000).then(() => play(p, 'POST', '/answer', { slideId: p.state.slide ? p.state.slide.id : clients[0].state.slide.id, value: [i % 4] }))),
  ]);
  const choiceMs = ms(t);
  await sleep(1300);
  const total = last.tally.counts.reduce((a, b) => a + b, 0);
  const hearts = last.rx.heart || 0;

  // 4) 워드클라우드: 서로 다른 단어가 많이 들어올 때
  moved = untilAll((m) => m.slide && m.slide.type === 'wordcloud');
  await command('next');
  await moved;
  acks.length = 0;
  t = performance.now();
  await answerAll((i) => [`단어${i % 60}`, `낱말${i % 17}`, `고유${i}`]);
  const wordMs = ms(t);
  await sleep(1300);
  const words = last.tally;

  // 5) 퀴즈: 시작 → 모두 답하면 자동으로 정답 공개 → 순위표
  moved = untilAll((m) => m.slide && m.slide.type === 'quiz' && m.phase === 'wait');
  await command('next');
  await moved;
  moved = untilAll((m) => m.slide && m.slide.type === 'quiz' && m.phase === 'open');
  await command('next');
  await moved;
  t = performance.now();
  const revealed = untilAll((m) => m.slide && m.slide.type === 'quiz' && m.phase === 'result');
  await Promise.all([
    answerAll((i) => i % 4),
    ...pollers.map((p, i) => sleep(Math.random() * 3000).then(() => play(p, 'POST', '/answer', { slideId: clients[0].state.slide.id, value: i % 4 }))),
  ]);
  await revealed; // 마지막 사람이 답하는 순간 자동 공개
  const quizMs = ms(t);
  const board = await command('next');
  const right = clients.filter((c) => c.state.quiz && c.state.quiz.right).length;
  stop = true;

  const expectRight = Array.from({ length: N }, (_, i) => i).filter((i) => i % 4 === 2).length;
  const ok = lobbyPeople === Math.min(300, ALL) && total === ALL && errors === 0 && words.n === N && hearts === Math.ceil(N / 5)
    && board.phase === 'board' && board.board.length === Math.min(10, ALL) && board.board[0].score > 0 && right === expectRight;
  console.log(`  입장 완료(이름·캐릭터 설정 포함): ${joinMs}ms, 대기실에 보이는 캐릭터 ${lobbyPeople}명`);
  console.log(`  시작 신호가 전원에게 도착: ${startMs}ms`);
  console.log(`  객관식 응답 ${ALL}건 접수: ${choiceMs}ms, 집계 합계 ${total} / ${ALL}, 하트 ${hearts}개  (오류 ${errors}건)`);
  console.log(`  워드클라우드 응답 ${N}건 접수: ${wordMs}ms, 서로 다른 단어 ${words.distinct}개`);
  console.log(`  퀴즈: 전원 응답 후 자동 공개까지 ${quizMs}ms, 정답 ${right} / ${N}명, 순위표 ${board.board ? board.board.length : 0}명`);
  console.log(`  응답 확인 지연: 중앙값 ${pct(acks, 0.5).toFixed(1)}ms, 95% ${pct(acks, 0.95).toFixed(1)}ms, 최대 ${pct(acks, 1).toFixed(1)}ms`);
  console.log(`  발표 화면 폴링 응답: 중앙값 ${pct(pollTimes, 0.5).toFixed(1)}ms, 최대 ${pct(pollTimes, 1).toFixed(1)}ms (${pollTimes.length}회)`);
  console.log(`  메모리: ${Math.round(mem0 / 1048576)}MB → ${Math.round(process.memoryUsage().rss / 1048576)}MB`);
  console.log(ok ? '부하 시험 통과' : '부하 시험 실패');
  for (const c of clients) c.ws.terminate();
  await app.close();
  if (disk) require('node:fs').rmSync(disk, { recursive: true, force: true });
  process.exit(ok ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
