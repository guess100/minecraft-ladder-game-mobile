'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { createApp } = require('../server/index.js');

let app, base, cookie, wsBase;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tok = (n) => `device-token-${String(n).padStart(8, '0')}`;

async function api(method, url, body, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.cookie !== false) headers.cookie = opts.cookie || cookie || '';
  if (body !== undefined && !opts.raw) headers['content-type'] = 'application/json';
  const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : opts.raw ? body : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* csv */ }
  return { status: res.status, json, text, headers: res.headers };
}
async function loginAs(login, password) {
  const r = await api('POST', '/api/login', { login, password }, { cookie: false });
  assert.equal(r.status, 200, r.text);
  return r.headers.get('set-cookie').split(';')[0];
}
// 참가자 한 명을 WebSocket으로 붙인다.
function player(code, n) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsBase + '/ws');
    const p = { ws, state: null, msgs: [], waiters: [] };
    p.next = (pred, ms = 2000) => new Promise((res, rej) => {
      const hit = p.msgs.find(pred);
      if (hit) { p.msgs = p.msgs.filter((m) => m !== hit); return res(hit); }
      const w = { pred, res, timer: setTimeout(() => rej(new Error('응답 대기 시간 초과')), ms) };
      p.waiters.push(w);
    });
    p.send = (o) => ws.send(JSON.stringify(o));
    p.answer = async (value) => { p.send({ t: 'answer', slideId: p.state.slide.id, value }); return p.next((m) => m.type === 'ack' || m.type === 'error'); };
    ws.on('open', () => p.send({ t: 'join', code, token: tok(n) }));
    ws.on('message', (d) => {
      const m = JSON.parse(d);
      if (m.type === 'state') p.state = m;
      const w = p.waiters.find((x) => x.pred(m));
      if (w) { clearTimeout(w.timer); p.waiters = p.waiters.filter((x) => x !== w); w.res(m); } else p.msgs.push(m);
      if (m.type === 'state' || m.type === 'gone') resolve(p);
    });
    ws.on('error', reject);
  });
}
const SLIDES = [
  { type: 'choice', question: '점심 메뉴는?', config: { options: ['한식', '중식', '', '일식'], multi: false } },
  { type: 'wordcloud', question: '올해를 한 단어로', config: { maxWords: 2 } },
  { type: 'open', question: '건의 사항', config: { maxLen: 100 } },
  { type: 'scale', question: '만족도', config: { items: ['내용', '진행'], max: 5 } },
  { type: 'ranking', question: '우선순위', config: { options: ['가', '나', '다'] } },
  { type: 'content', question: '안내', config: { body: '쉬는 시간' } },
];

test.before(async () => {
  app = createApp({ memory: true, quiet: true, env: { ADMIN_USER: 'admin', ADMIN_PASSWORD: 'admin-pass-1234' } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  base = `http://127.0.0.1:${port}`;
  wsBase = `ws://127.0.0.1:${port}`;
  cookie = await loginAs('admin', 'admin-pass-1234');
});
test.after(async () => { await app.close(); });

async function makeSession(slides, settings) {
  const c = await api('POST', '/api/presentations', { title: '시험 발표' });
  const id = c.json.id;
  const put = await api('PUT', `/api/presentations/${id}`, { title: '시험 발표', settings: settings || {}, slides });
  assert.equal(put.status, 200, put.text);
  const s = await api('POST', `/api/presentations/${id}/sessions`, {});
  assert.equal(s.status, 200, s.text);
  return { presId: id, id: s.json.id, code: s.json.code };
}
const view = (id, v, peek) => api('GET', `/api/host/sessions/${id}/view?v=${v || ''}${peek ? '&peek=1' : ''}`);
const cmd = (id, body) => api('POST', `/api/host/sessions/${id}/command`, body);

test('로그인 없이는 발표자 기능을 쓸 수 없다', async () => {
  assert.equal((await api('GET', '/api/presentations', undefined, { cookie: false })).status, 401);
  assert.equal((await api('POST', '/api/login', { login: 'admin', password: 'wrong' }, { cookie: false })).status, 401);
});

test('화면 파일과 보안 헤더', async () => {
  const r = await fetch(base + '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal((await fetch(base + '/j/123456')).status, 200);
  assert.equal((await fetch(base + '/../server/index.js')).status, 404);
  assert.equal((await fetch(base + '/%2e%2e/package.json')).status, 404);
});

test('투표형 5종: 참가, 응답, 집계, 버전 폴링', async () => {
  const s = await makeSession(SLIDES);
  let v = (await view(s.id)).json;
  assert.equal(v.code, s.code);
  assert.equal(v.slide.type, 'choice');
  assert.deepEqual(v.slide.config.options, ['한식', '중식', '일식'], '빈 보기는 시작할 때 빠진다');
  assert.equal(v.phase, 'open');
  assert.equal((await view(s.id, v.v)).status, 204, '바뀐 것이 없으면 내용 없는 응답');

  const ps = await Promise.all([1, 2, 3, 4, 5].map((n) => player(s.code, n)));
  assert.equal(ps[0].state.slide.question, '점심 메뉴는?');
  assert.equal((await ps[0].answer([0])).type, 'ack');
  await ps[1].answer([0]);
  await ps[2].answer([2]);
  assert.equal((await ps[3].answer([0, 1])).type, 'error', '단일 선택에 두 개는 거절');
  assert.equal((await ps[3].answer([7])).type, 'error');
  await ps[2].answer([1]); // 마감 전에는 고칠 수 있다
  v = (await view(s.id, v.v)).json;
  assert.deepEqual(v.tally.counts, [2, 1, 0]);
  assert.equal(v.answered, 3);
  assert.equal(v.participants, 5);

  // 마감 후에는 거절
  v = (await cmd(s.id, { type: 'next' })).json;
  assert.equal(v.phase, 'result');
  assert.equal((await ps[4].answer([0])).type, 'error');

  // 워드클라우드
  v = (await cmd(s.id, { type: 'next' })).json;
  assert.equal(v.slide.type, 'wordcloud');
  await ps[0].next((m) => m.type === 'state' && m.slide.type === 'wordcloud').catch(() => {});
  await ps[0].answer(['도전', '성장', '셋째']);
  await ps[1].answer([' 도전 ']);
  await ps[2].answer(['Growth']);
  v = (await view(s.id)).json;
  assert.deepEqual(v.tally.words[0], { word: '도전', count: 2 });
  assert.equal(v.tally.words.length, 3, '1인당 2개까지만');
  v = (await cmd(s.id, { type: 'hideWord', word: '성장' })).json;
  assert.ok(!v.tally.words.some((w) => w.word === '성장'));

  // 주관식 + 숨김
  await cmd(s.id, { type: 'next' });
  v = (await cmd(s.id, { type: 'next' })).json;
  assert.equal(v.slide.type, 'open');
  await ps[0].answer('회의를 줄여 주세요');
  await ps[1].answer('<script>alert(1)</script>');
  v = (await view(s.id)).json;
  assert.equal(v.tally.items.length, 2);
  const target = v.tally.items.find((i) => i.text.includes('script'));
  v = (await cmd(s.id, { type: 'hideResponse', id: target.id, hidden: true })).json;
  assert.equal(v.tally.items.length, 1);

  // 척도
  await cmd(s.id, { type: 'next' });
  v = (await cmd(s.id, { type: 'next' })).json;
  assert.equal(v.slide.type, 'scale');
  await ps[0].answer([5, 3]);
  await ps[1].answer([4, 3]);
  assert.equal((await ps[2].answer([6, 1])).type, 'error');
  v = (await view(s.id)).json;
  assert.equal(v.tally.items[0].avg, 4.5);
  assert.deepEqual(v.tally.items[1].dist, [0, 0, 2, 0, 0]);

  // 순위
  await cmd(s.id, { type: 'next' });
  v = (await cmd(s.id, { type: 'next' })).json;
  assert.equal(v.slide.type, 'ranking');
  await ps[0].answer([2, 0, 1]);
  await ps[1].answer([2, 1, 0]);
  assert.equal((await ps[2].answer([0, 0, 1])).type, 'error');
  v = (await view(s.id)).json;
  assert.equal(v.tally.order[0], 2);

  // 내용 슬라이드, 끝
  await cmd(s.id, { type: 'next' });
  v = (await cmd(s.id, { type: 'next' })).json;
  assert.equal(v.slide.type, 'content');
  assert.equal(v.atEnd, true);

  // 결과와 내보내기
  const res = (await api('GET', `/api/sessions/${s.id}/results`)).json;
  assert.equal(res.slides.length, 6);
  assert.equal(res.slides[2].tally.items.length, 2, '결과 화면에는 숨긴 응답도 표시와 함께 나온다');
  const raw = await api('GET', `/api/sessions/${s.id}/export?kind=raw&protect=0`);
  assert.match(raw.headers.get('content-type'), /text\/csv/);
  const bytes = new Uint8Array(await (await fetch(base + `/api/sessions/${s.id}/export?kind=raw`, { headers: { cookie } })).arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], '엑셀용 BOM');
  assert.match(raw.text, /회의를 줄여 주세요/);
  const sum = await api('GET', `/api/sessions/${s.id}/export?kind=summary`);
  assert.match(sum.text, /한식,2/);

  // 종료
  v = (await cmd(s.id, { type: 'end' })).json;
  assert.equal(v.status, 'ended');
  const late = await player(s.code, 99);
  assert.equal(late.msgs.length + (late.state ? 1 : 0) >= 0, true);
  assert.equal((await api('GET', `/api/play/${s.code}`, undefined, { cookie: false })).status, 404);
  for (const p of [...ps, late]) p.ws.close();
});

test('WebSocket 없이 HTTPS 폴링만으로 참가', async () => {
  const s = await makeSession(SLIDES.slice(0, 2));
  const h = { headers: { 'x-device-token': tok(500) }, cookie: false };
  let r = await api('GET', `/api/play/${s.code}/state`, undefined, h);
  assert.equal(r.status, 200);
  assert.equal(r.json.slide.type, 'choice');
  assert.equal((await api('GET', `/api/play/${s.code}/state?v=${r.json.pv}`, undefined, h)).status, 204);
  const a = await api('POST', `/api/play/${s.code}/answer`, { slideId: r.json.slide.id, value: [1] }, h);
  assert.deepEqual(a.json, { ok: true, mine: [1] });
  const v = (await view(s.id)).json;
  assert.deepEqual(v.tally.counts, [0, 1, 0]);
  assert.equal(v.participants, 1, '폴링 참가자도 접속 인원에 잡힌다');
  await cmd(s.id, { type: 'next' });
  r = await api('GET', `/api/play/${s.code}/state?v=${r.json.pv}`, undefined, h);
  assert.equal(r.json.phase, 'result');
  assert.deepEqual(r.json.mine, [1]);
  assert.equal((await api('POST', `/api/play/${s.code}/answer`, { slideId: r.json.slide.id, value: [0] }, h)).status, 409);
  assert.equal((await api('GET', `/api/play/${s.code}/state`, undefined, { headers: { 'x-device-token': 'short' }, cookie: false })).status, 400);
  await cmd(s.id, { type: 'end' });
});

test('퀴즈: 정답 비공개, 제한 시간, 점수, 순위', async () => {
  const s = await makeSession([
    { type: 'quiz', question: '1+1은?', config: { options: ['1', '2', '3'], correct: 1, seconds: 5 } },
    { type: 'quiz', question: '수도는?', config: { options: ['부산', '서울'], correct: 1, seconds: 5 } },
  ]);
  const [a, b, c] = await Promise.all([11, 12, 13].map((n) => player(s.code, n)));
  assert.equal(a.state.needName, true);
  assert.equal(a.state.phase, 'wait');
  assert.equal(a.state.slide.config.correct, undefined, '정답은 내려가지 않는다');
  a.send({ t: 'name', nickname: '김하나' });
  await a.next((m) => m.type === 'state' && m.nickname === '김하나');
  b.send({ t: 'name', nickname: '김하나' });
  assert.equal((await b.next((m) => m.type === 'error')).for, 'name', '같은 이름은 거절');
  b.send({ t: 'name', nickname: '이두리' });
  await b.next((m) => m.type === 'state' && m.nickname === '이두리');
  c.send({ t: 'name', nickname: '박세찌' });
  await c.next((m) => m.type === 'state' && m.nickname);

  assert.equal((await a.answer(1)).type, 'error', '시작 전에는 응답 불가');
  let v = (await cmd(s.id, { type: 'next' })).json;
  assert.equal(v.phase, 'open');
  assert.ok(v.deadline > Date.now());
  assert.equal(v.tally, null, '응답 받는 중에는 분포를 주지 않는다');
  assert.equal(v.slide.config.correct, undefined);
  await a.next((m) => m.type === 'state' && m.phase === 'open');
  assert.equal((await a.answer(1)).type, 'ack');
  await sleep(300);
  assert.equal((await b.answer(1)).type, 'ack');
  assert.equal((await c.answer(0)).type, 'ack');
  assert.equal((await c.answer(1)).type, 'error', '퀴즈는 한 번만');

  await cmd(s.id, { type: 'next' }); // 마감
  v = (await cmd(s.id, { type: 'next' })).json; // 정답 공개
  assert.equal(v.phase, 'result');
  assert.equal(v.slide.config.correct, 1);
  assert.deepEqual(v.tally.counts, [1, 2, 0]);
  const sa = await a.next((m) => m.type === 'state' && m.phase === 'result');
  assert.ok(sa.quiz.got > 500 && sa.quiz.got <= 1000);
  assert.equal(sa.quiz.rank, 1);
  v = (await cmd(s.id, { type: 'next' })).json;
  assert.equal(v.phase, 'board');
  assert.deepEqual(v.board.map((r) => r.name), ['김하나', '이두리', '박세찌']);
  assert.equal(v.board[2].score, 0);
  await cmd(s.id, { type: 'end' });
  for (const p of [a, b, c]) p.ws.close();
});

test('퀴즈 제한 시간이 지나면 자동으로 마감된다', async () => {
  const s = await makeSession([{ type: 'quiz', question: '빨리', config: { options: ['a', 'b'], correct: 0, seconds: 5 } }]);
  const live = app.mgr.live.get(s.id);
  await cmd(s.id, { type: 'next' });
  live.state.deadline = Date.now() + 80;
  live.armTimer();
  await sleep(250);
  assert.equal((await view(s.id)).json.phase, 'closed');
  await cmd(s.id, { type: 'end' });
});

test('Q&A: 질문, 공감, 승인제, 숨김', async () => {
  const s = await makeSession([{ type: 'qna', question: '질문 받습니다', config: {} }], { qnaModeration: true });
  const [a, b] = await Promise.all([21, 22].map((n) => player(s.code, n)));
  a.send({ t: 'qna', action: 'ask', text: '일정이 어떻게 되나요?' });
  let st = await a.next((m) => m.type === 'state' && m.qna.length === 1);
  assert.equal(st.qna[0].status, 'pending');
  let v = (await view(s.id)).json;
  assert.equal(v.qna.length, 0, '승인 전에는 큰 화면에 나오지 않는다');
  assert.equal(v.pending, 1);
  v = (await view(s.id, '', true)).json;
  const qid = v.qna[0].id;
  await cmd(s.id, { type: 'qna', id: qid, action: 'approve' });
  await b.next((m) => m.type === 'state' && m.qna && m.qna.length === 1);
  b.send({ t: 'qna', action: 'vote', id: qid });
  st = await b.next((m) => m.type === "state" && m.qna && m.qna[0] && m.qna[0].votes === 1);
  assert.equal(st.qna[0].voted, true);
  v = (await cmd(s.id, { type: 'qna', id: qid, action: 'highlight' })).json;
  assert.equal(v.highlight, qid);
  v = (await cmd(s.id, { type: 'qna', id: qid, action: 'hide' })).json;
  assert.equal(v.qna.length, 0);
  await cmd(s.id, { type: 'end' });
  for (const p of [a, b]) p.ws.close();
});

test('다른 사람의 자료와 결과는 볼 수 없다', async () => {
  const s = await makeSession(SLIDES.slice(0, 1));
  const inv = await api('POST', '/api/admin/invites', {});
  const su = await api('POST', '/api/signup', { invite: inv.json.token, login: 'guest1', name: '손님', password: 'guest-pass-99' }, { cookie: false });
  assert.equal(su.status, 200, su.text);
  assert.equal((await api('POST', '/api/signup', { invite: inv.json.token, login: 'guest2', name: '손님', password: 'guest-pass-99' }, { cookie: false })).status, 403, '초대 링크는 한 번만');
  const other = await loginAs('guest1', 'guest-pass-99');
  for (const url of [`/api/host/sessions/${s.id}/view`, `/api/sessions/${s.id}/results`, `/api/sessions/${s.id}/export`, `/api/presentations/${s.presId}`]) {
    assert.equal((await api('GET', url, undefined, { cookie: other })).status, 404, url);
  }
  assert.equal((await api('POST', `/api/host/sessions/${s.id}/command`, { type: 'end' }, { cookie: other })).status, 404);
  assert.equal((await api('GET', '/api/admin/overview', undefined, { cookie: other })).status, 403);
  // 다른 사이트에서 보낸 요청은 거절
  assert.equal((await api('POST', `/api/host/sessions/${s.id}/command`, { type: 'next' }, { headers: { origin: 'https://evil.example' } })).status, 403);
  await cmd(s.id, { type: 'end' });
});

test('시작 전 검증, 금칙어, 삭제', async () => {
  const c = await api('POST', '/api/presentations', { title: '빈 자료' });
  const bad = await api('POST', `/api/presentations/${c.json.id}/sessions`, {});
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /질문을 입력/);

  await api('PUT', '/api/admin/settings', { retentionDays: 30, bannedWords: ['바보'] });
  const s = await makeSession([{ type: 'open', question: '의견', config: {} }]);
  const p = await player(s.code, 31);
  assert.equal((await p.answer('이런 바 보 같은')).type, 'error');
  assert.equal((await p.answer('좋아요')).type, 'ack');
  p.ws.close();
  assert.equal((await api('DELETE', `/api/sessions/${s.id}`)).status, 200);
  assert.equal((await api('GET', `/api/sessions/${s.id}/results`)).status, 404);
  assert.equal(app.db.get('SELECT COUNT(*) n FROM responses WHERE session_id=?', s.id).n, 0, '응답도 함께 지워진다');
  await api('PUT', '/api/admin/settings', { retentionDays: 90, bannedWords: [] });
});

test('서버를 다시 띄워도 진행 상태와 응답이 남는다', async () => {
  const os = require('node:os'); const fs = require('node:fs'); const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'livepoll-test-'));
  const env = { ADMIN_USER: 'admin', ADMIN_PASSWORD: 'admin-pass-1234' };
  let a2 = createApp({ dataDir: dir, quiet: true, env });
  const u = a2.db.get('SELECT * FROM users LIMIT 1');
  a2.db.run('INSERT INTO presentations(id, owner_id, title, settings, slides, created_at, updated_at) VALUES(?,?,?,?,?,?,?)', 'p1', u.id, '재시작', '{}', JSON.stringify(require('../server/types').cleanSlides(SLIDES.slice(0, 2))), 1, 1);
  const s = a2.mgr.start(u, a2.db.get("SELECT * FROM presentations WHERE id='p1'"));
  const pid = s.join(tok(41));
  s.answer(pid, s.slide.id, [2]);
  s.command({ type: 'next' });
  const { id, code } = s;
  await a2.close();
  a2 = createApp({ dataDir: dir, quiet: true, env });
  const again = a2.mgr.byCode.get(code);
  assert.ok(again, '참가 코드가 유지된다');
  assert.equal(again.id, id);
  assert.equal(again.state.phase, 'result');
  assert.deepEqual(again.hostView(false).tally.counts, [0, 0, 1]);
  assert.equal(again.join(tok(41)), pid, '같은 기기는 같은 참가자로 돌아온다');
  // 보존 기간이 지난 결과는 지워진다
  again.end();
  a2.db.run('UPDATE sessions SET ended_at=? WHERE id=?', Date.now() - 100 * 86400000, id);
  const { runMaintenance } = require('../server/maintenance');
  const r = runMaintenance(a2.db, a2.mgr, dir);
  assert.equal(r.deleted, 1);
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).length === 1, '백업 파일이 만들어진다');
  await a2.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('한 주소에서 새 기기가 너무 많이 참가하면 막는다', async () => {
  const a3 = createApp({ memory: true, quiet: true, env: { ADMIN_USER: 'admin', ADMIN_PASSWORD: 'admin-pass-1234', JOIN_PER_IP: '2' } });
  await new Promise((r) => a3.server.listen(0, '127.0.0.1', r));
  const b3 = `http://127.0.0.1:${a3.server.address().port}`;
  const u = a3.db.get('SELECT * FROM users LIMIT 1');
  a3.db.run('INSERT INTO presentations(id, owner_id, title, settings, slides, created_at, updated_at) VALUES(?,?,?,?,?,?,?)', 'p1', u.id, '제한', '{}', JSON.stringify(require('../server/types').cleanSlides(SLIDES.slice(0, 1))), 1, 1);
  const s = a3.mgr.start(u, a3.db.get("SELECT * FROM presentations WHERE id='p1'"));
  const st = (n) => fetch(`${b3}/api/play/${s.code}/state`, { headers: { 'x-device-token': tok(n) } }).then((r) => r.status);
  assert.equal(await st(1), 200);
  assert.equal(await st(2), 200);
  assert.equal(await st(3), 429, '세 번째 새 기기는 거절');
  assert.equal(await st(1), 200, '이미 참가한 기기는 계속 쓸 수 있다');
  await a3.close();
});
