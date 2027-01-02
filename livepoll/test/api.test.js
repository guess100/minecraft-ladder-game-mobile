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
// 참가자 한 명을 WebSocket으로 붙인다. name을 주면 이름과 캐릭터를 정해 입장까지 마친다.
function player(code, n, name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsBase + '/ws');
    const p = { ws, state: null, msgs: [], waiters: [] };
    p.next = (pred, ms = 2500) => new Promise((res, rej) => {
      const hit = p.msgs.find(pred);
      if (hit) { p.msgs = p.msgs.filter((m) => m !== hit); return res(hit); }
      const w = { pred, res, timer: setTimeout(() => { p.waiters = p.waiters.filter((x) => x !== w); rej(new Error('응답 대기 시간 초과')); }, ms) };
      p.waiters.push(w);
    });
    p.send = (o) => ws.send(JSON.stringify(o));
    p.answer = async (value, slideId) => { p.send({ t: 'answer', slideId: slideId || p.state.slide.id, value }); return p.next((m) => m.type === 'ack' || m.type === 'error'); };
    p.profile = async (nickname, avatar = `${n % 32}-${n % 8}-${n % 4}`) => { p.send({ t: 'profile', nickname, avatar }); return p.next((m) => (m.type === 'state' && m.me) || m.type === 'error'); };
    p.slideIs = (type) => p.next((m) => m.type === 'state' && m.slide && m.slide.type === type).catch(() => { assert.equal(p.state.slide && p.state.slide.type, type); });
    let first = true;
    ws.on('open', () => p.send({ t: 'join', code, token: tok(n) }));
    ws.on('message', async (d) => {
      const m = JSON.parse(d);
      if (m.type === 'state') p.state = m;
      const w = p.waiters.find((x) => x.pred(m));
      if (w) { clearTimeout(w.timer); p.waiters = p.waiters.filter((x) => x !== w); w.res(m); } else if (!first) p.msgs.push(m);
      if (first && (m.type === 'state' || m.type === 'gone')) {
        first = false;
        if (name && m.type === 'state' && !m.me) await p.profile(name);
        resolve(p);
      }
    });
    ws.on('error', reject);
  });
}

test.before(async () => {
  app = createApp({ memory: true, quiet: true, quizReadyMs: 0, env: { ADMIN_USER: 'admin', ADMIN_PASSWORD: 'admin-pass-1234' } }); // 준비 3·2·1은 따로 시험한다
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  base = `http://127.0.0.1:${port}`;
  wsBase = `ws://127.0.0.1:${port}`;
  cookie = await loginAs('admin', 'admin-pass-1234');
});
test.after(async () => { await app.close(); });

async function makeSession(slides, settings, begin = true) {
  const c = await api('POST', '/api/presentations', { title: '시험 발표' });
  const id = c.json.id;
  const put = await api('PUT', `/api/presentations/${id}`, { title: '시험 발표', settings: settings || {}, slides });
  assert.equal(put.status, 200, put.text);
  const s = await api('POST', `/api/presentations/${id}/sessions`, {});
  assert.equal(s.status, 200, s.text);
  const out = { presId: id, id: s.json.id, code: s.json.code };
  if (begin) await cmd(out.id, { type: 'next' }); // 대기실에서 첫 슬라이드로
  return out;
}
const view = (id, v, peek, pk) => api('GET', `/api/host/sessions/${id}/view?v=${v || ''}${peek ? '&peek=1' : ''}${pk ? '&pk=' + pk : ''}`);
const cmd = (id, body) => api('POST', `/api/host/sessions/${id}/command`, body);
const next = async (id) => (await cmd(id, { type: 'next' })).json;
const closeAll = (...ps) => ps.forEach((p) => p.ws.close());

test('로그인 없이는 발표자 기능을 쓸 수 없다', async () => {
  assert.equal((await api('GET', '/api/presentations', undefined, { cookie: false })).status, 401);
  assert.equal((await api('POST', '/api/login', { login: 'admin', password: 'wrong' }, { cookie: false })).status, 401);
});

test('화면 파일, 글꼴, 보안 헤더', async () => {
  const r = await fetch(base + '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal((await fetch(base + '/j/123456')).status, 200);
  const font = await fetch(base + '/fonts/lineseed.css');
  assert.equal(font.status, 200);
  assert.equal(font.headers.get('cache-control'), 'no-cache', '글꼴 목록은 늘 새로 확인한다(글꼴 파일의 판 번호가 여기 적혀 있다)');
  for (const w of [400, 700]) {
    const slice = await fetch(base + `/fonts/lineseed.${w}.subset.0.woff2`);
    assert.equal(slice.headers.get('content-type'), 'font/woff2');
    assert.match(slice.headers.get('cache-control'), /immutable/);
  }
  assert.equal((await fetch(base + '/fonts/pretendard.css')).status, 404, '예전 글꼴은 더 이상 싣지 않는다');
  assert.equal((await fetch(base + '/css/tokens.css')).status, 200);
  assert.equal((await fetch(base + '/../server/index.js')).status, 404);
  assert.equal((await fetch(base + '/%2e%2e/package.json')).status, 404);
  // 없는 주소: 사람이 들어온 화면 주소에는 안내 화면을, 파일 요청에는 짧은 글을 404로 보낸다
  const lost = await fetch(base + '/no-such-page');
  assert.equal(lost.status, 404);
  assert.match(lost.headers.get('content-type'), /text\/html/);
  assert.match(lost.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(await lost.text(), /<div id="root"><\/div>[\s\S]*\/js\/notfound\.js/);
  const lostFile = await fetch(base + '/css/no-such.css');
  assert.equal(lostFile.status, 404);
  assert.match(lostFile.headers.get('content-type'), /text\/plain/);
  assert.equal((await fetch(base + '/api/no-such', { headers: { cookie } })).status, 404);
  assert.equal((await fetch(base + '/js/notfound.js')).status, 200);
});

test('글자 파일은 압축해서 보내고, 글꼴과 그림은 그대로 보낸다', async () => {
  const zlib = require('node:zlib');
  const http = require('node:http');
  // fetch는 압축을 알아서 풀어 버리므로, 실제로 오간 바이트는 http로 직접 확인한다.
  const raw = (path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
    const req = http.request(base + path, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
  const plain = await raw('/fonts/lineseed.css');
  assert.equal(plain.status, 200);
  assert.equal(plain.headers['content-encoding'], undefined, '요청하지 않으면 압축하지 않는다');
  assert.equal(plain.headers.vary, 'Accept-Encoding');
  assert.equal(Number(plain.headers['content-length']), plain.body.length);
  assert.ok(plain.body.length > 80000);

  const br = await raw('/fonts/lineseed.css', { 'accept-encoding': 'gzip, deflate, br' });
  assert.equal(br.headers['content-encoding'], 'br', 'brotli를 먼저 고른다');
  assert.equal(br.headers.vary, 'Accept-Encoding');
  assert.match(br.headers['cache-control'], /no-cache/, '글꼴 목록은 늘 새로 확인한다');
  assert.equal(Number(br.headers['content-length']), br.body.length);
  assert.ok(br.body.length < plain.body.length / 5, `brotli ${br.body.length}바이트`);
  assert.deepEqual(zlib.brotliDecompressSync(br.body), plain.body);

  const gz = await raw('/fonts/lineseed.css', { 'accept-encoding': 'gzip' });
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.ok(gz.body.length < plain.body.length / 2);
  assert.deepEqual(zlib.gunzipSync(gz.body), plain.body);
  assert.equal((await raw('/fonts/lineseed.css', { 'accept-encoding': 'br;q=0, gzip;q=0.5' })).headers['content-encoding'], 'gzip', 'q=0은 쓰지 않는다');
  assert.equal((await raw('/fonts/lineseed.css', { 'accept-encoding': 'identity' })).headers['content-encoding'], undefined);

  // 표현마다 ETag가 다르고, 같은 표현을 다시 물으면 304
  assert.notEqual(br.headers.etag, plain.headers.etag);
  assert.notEqual(br.headers.etag, gz.headers.etag);
  const again = await raw('/fonts/lineseed.css', { 'accept-encoding': 'br', 'if-none-match': br.headers.etag });
  assert.equal(again.status, 304);
  assert.equal(again.headers.vary, 'Accept-Encoding');
  assert.equal(again.body.length, 0);
  assert.equal((await raw('/fonts/lineseed.css', { 'accept-encoding': 'gzip', 'if-none-match': br.headers.etag })).status, 200, '다른 표현의 ETag로는 304를 주지 않는다');
  const second = await raw('/fonts/lineseed.css', { 'accept-encoding': 'br' });
  assert.deepEqual(second.body, br.body, '한 번 압축한 결과를 다시 쓴다');
  const head = await raw('/fonts/lineseed.css', { 'accept-encoding': 'br' }, 'HEAD');
  assert.equal(head.headers['content-encoding'], 'br');
  assert.equal(head.body.length, 0);

  // css·js·html·svg는 압축, woff2는 그대로
  for (const path of ['/css/ui.css', '/css/tokens.css', '/js/common.js', '/js/avatars.js']) {
    const r = await raw(path, { 'accept-encoding': 'br, gzip' });
    assert.equal(r.status, 200, path);
    assert.equal(r.headers['content-encoding'], 'br', path);
    assert.equal(r.headers.vary, 'Accept-Encoding', path);
    assert.match(r.headers['cache-control'], /no-cache/, path);
  }
  for (const path of ['/', '/j/123456', '/app']) {
    const r = await raw(path, { 'accept-encoding': 'br, gzip' });
    assert.equal(r.status, 200, path);
    assert.equal(r.headers.vary, 'Accept-Encoding', path);
    assert.match(r.headers['content-security-policy'], /default-src 'self'/, path);
    const html = r.headers['content-encoding'] === 'br' ? zlib.brotliDecompressSync(r.body).toString() : r.body.toString();
    assert.match(html, /<!doctype html>/, path);
  }
  const svg = await raw('/favicon.svg', { 'accept-encoding': 'br, gzip' });
  assert.equal(svg.headers.vary, 'Accept-Encoding');
  if (svg.headers['content-encoding']) assert.match(zlib.brotliDecompressSync(svg.body).toString(), /<svg/);
  else assert.match(svg.body.toString(), /<svg/, '아주 작은 파일은 그대로 보낸다');
  const woff = await raw('/fonts/lineseed.400.subset.0.woff2', { 'accept-encoding': 'br, gzip' });
  assert.equal(woff.status, 200);
  assert.equal(woff.headers['content-encoding'], undefined);
  assert.equal(woff.headers.vary, undefined);
  assert.equal(woff.body.subarray(0, 4).toString('latin1'), 'wOF2');
  // API 응답은 손대지 않는다
  assert.equal((await raw('/api/me', { 'accept-encoding': 'br, gzip' })).headers['content-encoding'], undefined);
});

test('대기실: 이름과 캐릭터로 입장, 입장자 목록', async () => {
  const s = await makeSession([{ type: 'choice', question: '좋아하는 계절은?', config: { options: ['봄', '여름'] } }], {}, false);
  let v = (await view(s.id)).json;
  assert.equal(v.started, false);
  assert.equal(v.phase, 'lobby');
  assert.deepEqual(v.people, []);
  const a = await player(s.code, 1);
  assert.equal(a.state.phase, 'lobby');
  assert.equal(a.state.me, null);
  assert.equal(a.state.slide, undefined, '시작 전에는 질문을 보내지 않는다');
  assert.equal((await a.answer([0], 'x')).type, 'error', '입장 전에는 응답할 수 없다');
  assert.equal((await a.profile('용감한 수달', '99-0-0')).type, 'error', '없는 캐릭터는 거절');
  assert.equal((await a.profile('용감한 수달', '5-2-7')).type, 'error', '없는 표정은 거절');
  assert.equal((await a.profile('용감한 수달', '5-8-1')).type, 'error', '없는 배경은 거절');
  const st = await a.profile('용감한 수달', '5-2-1');
  assert.deepEqual(st.me, { name: '용감한 수달', avatar: '5-2-1' });
  const b = await player(s.code, 2);
  assert.equal((await b.profile('용감한 수달')).type, 'error', '같은 이름은 거절');
  await b.profile('졸린 판다', '3-1-0');
  v = (await view(s.id)).json;
  assert.deepEqual(v.people, [['용감한 수달', '5-2-1'], ['졸린 판다', '3-1-0']]);
  assert.equal(v.participants, 2);
  assert.equal(v.joined, 2);
  const again = (await view(s.id, '', false, v.pk)).json;
  assert.equal(again.people, undefined, '이미 받은 목록은 다시 보내지 않는다');
  // 시작
  v = await next(s.id);
  assert.equal(v.started, true);
  assert.equal(v.phase, 'open');
  const sa = await a.next((m) => m.type === 'state' && m.slide);
  assert.equal(sa.slide.question, '좋아하는 계절은?');
  assert.equal(sa.slide.open, true);
  // 같은 기기로 다시 들어오면 이름과 캐릭터가 그대로다
  const a2 = await player(s.code, 1);
  assert.deepEqual(a2.state.me, { name: '용감한 수달', avatar: '5-2-1' });
  await cmd(s.id, { type: 'end' });
  closeAll(a, b, a2);
});

test('투표형: 바로 응답 받기, 실시간 결과, 다음 슬라이드로 바로 이동', async () => {
  const s = await makeSession([
    { type: 'choice', question: '점심 메뉴는?', config: { options: ['한식', '중식', '', '일식'], correct: [3] } },
    { type: 'wordcloud', question: '올해를 한 단어로', config: { maxWords: 2, multi: true } },
    { type: 'open', question: '건의 사항', config: { maxLen: 100, multi: true } },
    { type: 'scale', question: '만족도', config: { items: ['내용', '진행'], max: 5 } },
    { type: 'ranking', question: '우선순위', config: { options: ['가', '나', '다'] } },
    { type: 'content', question: '안내', config: { layout: 'paragraph', body: '쉬는 시간' } },
  ]);
  let v = (await view(s.id)).json;
  assert.equal(v.slide.type, 'choice');
  assert.deepEqual(v.slide.config.options, ['한식', '중식', '일식'], '빈 보기는 시작할 때 빠진다');
  assert.equal(v.slide.config.correct, undefined, '정답은 공개 전까지 내려가지 않는다');
  assert.equal(v.slide.config.hasCorrect, true);
  assert.equal(v.phase, 'open');
  assert.deepEqual(v.tally.counts, [0, 0, 0], '결과는 처음부터 보인다');
  assert.equal((await view(s.id, v.v, false, v.pk)).status, 204, '바뀐 것이 없으면 내용 없는 응답');

  const ps = await Promise.all([1, 2, 3, 4, 5].map((n) => player(s.code, n, `참가자${n}`)));
  assert.equal((await ps[0].answer([0])).type, 'ack');
  await ps[1].answer([0]);
  await ps[2].answer([2]);
  assert.equal((await ps[3].answer([0, 1])).type, 'error', '단일 선택에 두 개는 거절');
  assert.equal((await ps[3].answer([7])).type, 'error');
  await ps[2].answer([1]); // 닫기 전에는 고칠 수 있다
  v = (await view(s.id)).json;
  assert.deepEqual(v.tally.counts, [2, 1, 0]);
  assert.equal(v.answered, 3);
  assert.equal(v.participants, 5);

  // H: 결과 숨김 (리모컨은 계속 볼 수 있다)
  v = (await cmd(s.id, { type: 'hide' })).json;
  assert.equal(v.hidden, true);
  assert.equal(v.tally, null);
  assert.deepEqual((await view(s.id, '', true)).json.tally.counts, [2, 1, 0]);
  v = (await cmd(s.id, { type: 'hide' })).json;
  assert.equal(v.hidden, false);
  // Enter: 정답 공개
  v = (await cmd(s.id, { type: 'reveal' })).json;
  assert.equal(v.shown, true);
  assert.deepEqual(v.slide.config.correct, [2]);
  assert.deepEqual(v.tally.correct, [2]);
  const shown = await ps[0].next((m) => m.type === 'state' && m.slide.config.correct);
  assert.deepEqual(shown.slide.config.correct, [2]);
  assert.deepEqual([shown.slide.shown, shown.slide.right, shown.slide.open], [true, false, false], '정답이 나오면 내 답이 맞았는지 알려 주고 응답을 마감한다');
  assert.equal(v.accepting, false);
  assert.equal((await ps[4].answer([2])).type, 'error', '정답을 본 뒤에는 답할 수 없다');
  assert.equal(ps[4].state.slide.right, null, '답하지 않은 사람은 맞고 틀림이 없다');
  v = (await cmd(s.id, { type: 'reveal' })).json; // 정답 공개를 거두면 다시 받는다
  assert.equal(v.shown, false);
  assert.equal(v.accepting, true);
  // C: 응답 닫기
  v = (await cmd(s.id, { type: 'close' })).json;
  assert.equal(v.closed, true);
  assert.equal(v.phase, 'closed');
  assert.equal((await ps[4].answer([0])).type, 'error');
  v = (await cmd(s.id, { type: 'close' })).json;
  assert.equal(v.closed, false);
  assert.equal((await ps[4].answer([0])).type, 'ack', '다시 열면 응답할 수 있다');

  // 다음 = 바로 다음 슬라이드. 워드클라우드(여러 번 제출)
  v = await next(s.id);
  assert.equal(v.slide.type, 'wordcloud');
  await ps[0].slideIs('wordcloud');
  await ps[0].answer(['도전', '성장', '셋째']);
  const more = await ps[0].answer(['여유']);
  assert.deepEqual(more.mine, ['도전', '성장', '여유'], '여러 번 제출하면 쌓인다');
  await ps[1].answer([' 도전 ']);
  await ps[2].answer(['Growth']);
  v = (await view(s.id)).json;
  assert.deepEqual(v.tally.words[0], { word: '도전', count: 2 });
  assert.equal(v.tally.words.length, 4);
  v = (await cmd(s.id, { type: 'hideWord', word: '성장' })).json;
  assert.ok(!v.tally.words.some((w) => w.word === '성장'));

  // 주관식(여러 번 제출, 숨김, 금칙어 자동 숨김)
  await api('PUT', '/api/admin/settings', { retentionDays: 90, bannedWords: ['바보'] });
  v = await next(s.id);
  assert.equal(v.slide.type, 'open');
  await ps[0].answer('회의를 줄여 주세요');
  await ps[0].answer('간식을 늘려 주세요');
  await ps[1].answer('<script>alert(1)</script>');
  assert.equal((await ps[2].answer('이런 바 보 같은')).type, 'ack', '금칙어는 거절하지 않고 가린다');
  v = (await view(s.id)).json;
  assert.equal(v.tally.items.length, 3);
  assert.equal(v.tally.n, 3);
  const target = v.tally.items.find((i) => i.text.includes('script'));
  v = (await cmd(s.id, { type: 'hideResponse', id: target.id })).json;
  assert.equal(v.tally.items.length, 2);
  const peek = (await view(s.id, '', true)).json;
  assert.equal(peek.tally.items.length, 4, '리모컨에서는 숨긴 응답도 표시와 함께 보인다');
  assert.equal(peek.tally.items.filter((i) => i.hidden).length, 2);
  await api('PUT', '/api/admin/settings', { retentionDays: 90, bannedWords: [] });

  // 척도
  v = await next(s.id);
  assert.equal(v.slide.type, 'scale');
  await ps[0].slideIs('scale');
  await ps[0].answer([5, 3]);
  await ps[1].answer([4, 3]);
  assert.equal((await ps[2].answer([6, 1])).type, 'error');
  v = (await view(s.id)).json;
  assert.equal(v.tally.items[0].avg, 4.5);
  assert.deepEqual(v.tally.items[1].dist, [0, 0, 2, 0, 0]);

  // 순위
  v = await next(s.id);
  assert.equal(v.slide.type, 'ranking');
  await ps[0].slideIs('ranking');
  await ps[0].answer([2, 0, 1]);
  await ps[1].answer([2, 1, 0]);
  assert.equal((await ps[2].answer([0, 0, 1])).type, 'error');
  v = (await view(s.id)).json;
  assert.equal(v.tally.order[0], 2);

  // 내용 슬라이드, 끝
  v = await next(s.id);
  assert.equal(v.slide.type, 'content');
  assert.equal(v.phase, 'show');
  assert.equal(v.atEnd, true);
  v = await next(s.id);
  assert.equal(v.index, 5, '마지막에서는 더 넘어가지 않는다');
  v = (await cmd(s.id, { type: 'prev' })).json;
  assert.equal(v.slide.type, 'ranking');

  // 결과와 내보내기 (이름 기록을 켜지 않았으므로 "참가자 N")
  const res = (await api('GET', `/api/sessions/${s.id}/results`)).json;
  assert.equal(res.slides.length, 6);
  assert.equal(res.slides[2].tally.items.length, 4, '결과 화면에는 숨긴 응답도 나온다');
  const raw = await api('GET', `/api/sessions/${s.id}/export?kind=raw&protect=0`);
  assert.match(raw.headers.get('content-type'), /text\/csv/);
  const bytes = new Uint8Array(await (await fetch(base + `/api/sessions/${s.id}/export?kind=raw`, { headers: { cookie } })).arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], '엑셀용 BOM');
  assert.match(raw.text, /회의를 줄여 주세요/);
  assert.match(raw.text, /참가자 \d,/);
  assert.doesNotMatch(raw.text, /참가자1/, '익명 발표에서는 이름이 응답에 붙지 않는다');
  const sum = await api('GET', `/api/sessions/${s.id}/export?kind=summary`);
  assert.match(sum.text, /한식,3,75/);
  assert.match(sum.text, /일식,0,0,정답/);
  const book = await fetch(base + `/api/sessions/${s.id}/export?kind=xlsx&protect=0`, { headers: { cookie } });
  assert.match(book.headers.get('content-type'), /spreadsheetml\.sheet$/);
  assert.match(decodeURIComponent(book.headers.get('content-disposition')), /-20\d{6}-결과\.xlsx$/);
  const sheets = unzip(Buffer.from(await book.arrayBuffer()));
  assert.match(sheets['xl/workbook.xml'], /질문별 집계.*응답 목록/);
  assert.match(sheets['xl/worksheets/sheet1.xml'], />한식<\/t><\/is><\/c><c r="B\d+" s="0"><v>3<\/v><\/c><c r="C\d+" s="0"><v>75<\/v>/, '숫자는 숫자 칸으로 들어간다');
  assert.match(sheets['xl/worksheets/sheet2.xml'], /회의를 줄여 주세요/);

  v = (await cmd(s.id, { type: 'end' })).json;
  assert.equal(v.status, 'ended');
  assert.equal((await api('GET', `/api/play/${s.code}`, undefined, { cookie: false })).status, 410, '끝난 발표의 코드');
  closeAll(...ps);
});

test('100점 나누기, 2x2, 이미지에 핀, 숫자 맞히기', async () => {
  // 1x1 PNG
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const img = await api('POST', '/api/images', png, { raw: true, headers: { 'content-type': 'image/png' } });
  assert.equal(img.status, 200, img.text);
  assert.equal((await api('POST', '/api/images', Buffer.from('<svg/>'), { raw: true, headers: { 'content-type': 'image/png' } })).status, 400, '내용이 이미지가 아니면 거절');
  assert.equal((await fetch(base + '/img/' + img.json.id)).headers.get('content-type'), 'image/png');
  const s = await makeSession([
    { type: 'points', question: '예산을 나눠 주세요', config: { options: ['교육', '장비', '회식'] } },
    { type: 'grid', question: '과제를 평가해 주세요', config: { items: ['자동화', '문서'], xLabel: '노력', yLabel: '효과' } },
    { type: 'pin', question: '어디가 문제일까요?', config: { imageId: img.json.id, correct: { x: 0.5, y: 0.5, w: 0.3, h: 0.3 } } },
    { type: 'number', question: '직원 수는?', config: { min: 0, max: 200, step: 10, correct: 120, margin: 10, unit: '명' } },
  ]);
  const [a, b] = await Promise.all([1, 2].map((n) => player(s.code, n, `사람${n}`)));
  assert.equal((await a.answer([50, 30, 30])).type, 'error', '100점을 넘으면 거절');
  assert.equal((await a.answer([0, 0, 0])).type, 'error');
  await a.answer([50, 30, 20]);
  await b.answer([10, 80, 0]);
  let v = (await view(s.id)).json;
  assert.deepEqual(v.tally.sums, [60, 110, 20]);
  assert.deepEqual(v.tally.order, [1, 0, 2]);

  v = await next(s.id);
  await a.slideIs('grid');
  assert.equal((await a.answer([[1, 1]])).type, 'error');
  await a.answer([[2, 8], [9, 3]]);
  await b.answer([[4, 10], [7, 3]]);
  v = (await view(s.id)).json;
  assert.deepEqual(v.tally.items, [{ x: 3, y: 9 }, { x: 8, y: 3 }]);

  v = await next(s.id);
  await a.slideIs('pin');
  assert.equal(v.slide.config.correct, undefined);
  assert.equal((await a.answer({ x: 1.5, y: 0 })).type, 'error');
  await a.answer({ x: 0.6, y: 0.61234 });
  await b.answer({ x: 0.1, y: 0.1 });
  v = (await view(s.id)).json;
  assert.deepEqual(v.tally.pins, [[0.6, 0.612], [0.1, 0.1]]);
  assert.equal(v.tally.hit, undefined);
  v = (await cmd(s.id, { type: 'reveal' })).json;
  assert.equal(v.tally.hit, 1);
  assert.deepEqual(v.slide.config.correct, { x: 0.5, y: 0.5, w: 0.3, h: 0.3 });

  v = await next(s.id);
  await a.slideIs('number');
  assert.equal((await a.answer(500)).type, 'error');
  assert.equal((await a.answer(113)).mine, 110, '눈금에 맞춘다');
  await b.answer(40);
  v = (await view(s.id)).json;
  assert.equal(v.tally.mean, 75);
  assert.equal(v.tally.bins.length, 21);
  assert.equal(v.tally.correct, undefined);
  v = (await cmd(s.id, { type: 'reveal' })).json;
  assert.equal(v.tally.correct, 120);
  assert.equal(v.tally.hit, 1);
  const sum = await api('GET', `/api/sessions/${s.id}/export?kind=summary`);
  assert.match(sum.text, /장비,110/);
  assert.match(sum.text, /자동화,3,9/);
  await cmd(s.id, { type: 'end' });
  closeAll(a, b);
});

test('카운트다운이 끝나면 응답이 자동으로 닫힌다', async () => {
  const s = await makeSession([{ type: 'choice', question: '빨리 골라요', config: { options: ['a', 'b'] } }, { type: 'content', question: '끝', config: {} }]);
  const a = await player(s.code, 1, '하나');
  let v = (await cmd(s.id, { type: 'timer', seconds: 30 })).json;
  assert.ok(v.deadline > Date.now() + 25000);
  v = (await cmd(s.id, { type: 'timer', seconds: 10 })).json; // 더하기
  assert.ok(v.deadline > Date.now() + 35000 && v.timerMs > 35000);
  const st = await a.next((m) => m.type === 'state' && m.deadline);
  assert.ok(st.deadline);
  v = (await cmd(s.id, { type: 'timer', seconds: 0 })).json; // 취소
  assert.equal(v.deadline, 0);
  assert.equal(v.closed, false);
  await cmd(s.id, { type: 'timer', seconds: 10 });
  const live = app.mgr.live.get(s.id);
  live.state.deadline = Date.now() + 80;
  live.armTimer();
  await sleep(250);
  v = (await view(s.id)).json;
  assert.equal(v.closed, true);
  assert.equal((await a.answer([0])).type, 'error');
  await cmd(s.id, { type: 'end' });
  closeAll(a);
});

test('WebSocket 없이 HTTPS 폴링만으로 참가, 반응, 종료 후 별점', async () => {
  const s = await makeSession([{ type: 'choice', question: '점심', config: { options: ['한식', '중식', '일식'] } }, { type: 'content', question: '끝', config: {} }], { reactions: ['heart', 'up'] });
  const h = { headers: { 'x-device-token': tok(500) }, cookie: false };
  let r = await api('GET', `/api/play/${s.code}/state`, undefined, h);
  assert.equal(r.status, 200);
  assert.equal(r.json.me, null);
  assert.deepEqual(r.json.reactions, ['heart', 'up']);
  r = await api('POST', `/api/play/${s.code}/profile`, { nickname: '폴링 참가자', avatar: '1-1-1' }, h);
  assert.equal(r.json.me.name, '폴링 참가자');
  assert.equal(r.json.slide.type, 'choice');
  assert.equal((await api('GET', `/api/play/${s.code}/state?v=${r.json.pv}`, undefined, h)).status, 204);
  const a = await api('POST', `/api/play/${s.code}/answer`, { slideId: r.json.slide.id, value: [1] }, h);
  assert.deepEqual(a.json, { ok: true, mine: [1] });
  let v = (await view(s.id)).json;
  assert.deepEqual(v.tally.counts, [0, 1, 0]);
  assert.equal(v.participants, 1, '폴링 참가자도 접속 인원에 잡힌다');
  // 반응
  await api('POST', `/api/play/${s.code}/react`, { k: 'heart' }, h);
  await api('POST', `/api/play/${s.code}/react`, { k: 'heart' }, h); // 너무 빠른 연타는 버린다
  await api('POST', `/api/play/${s.code}/react`, { k: 'cat' }, h); // 꺼 둔 반응
  v = (await view(s.id)).json;
  assert.equal(v.rx.heart, 1);
  assert.equal(v.rx.cat, 0);
  await sleep(300);
  await api('POST', `/api/play/${s.code}/react`, { k: 'up' }, h);
  assert.equal((await view(s.id)).json.rx.up, 1);
  // 닫은 뒤에는 거절
  await cmd(s.id, { type: 'close' });
  r = await api('GET', `/api/play/${s.code}/state?v=${r.json.pv}`, undefined, h);
  assert.equal(r.json.phase, 'closed');
  assert.deepEqual(r.json.slide.mine, [1]);
  assert.equal((await api('POST', `/api/play/${s.code}/answer`, { slideId: r.json.slide.id, value: [0] }, h)).status, 409);
  assert.equal((await api('GET', `/api/play/${s.code}/state`, undefined, { headers: { 'x-device-token': 'short' }, cookie: false })).status, 400);
  // 종료 후: 끝났다는 상태와 별점
  await cmd(s.id, { type: 'end' });
  r = await api('GET', `/api/play/${s.code}/state`, undefined, h);
  assert.equal(r.json.status, 'ended');
  assert.equal(r.json.rated, 0);
  assert.equal((await api('POST', `/api/play/${s.code}/rate`, { stars: 9 }, h)).status, 400);
  r = await api('POST', `/api/play/${s.code}/rate`, { stars: 4 }, h);
  assert.equal(r.json.rated, 4);
  assert.equal((await api('POST', `/api/play/${s.code}/rate`, { stars: 5 }, { headers: { 'x-device-token': tok(999) }, cookie: false })).status, 404, '참가하지 않은 기기는 별점을 줄 수 없다');
  const res = (await api('GET', `/api/sessions/${s.id}/results`)).json;
  assert.deepEqual(res.rating, { count: 1, avg: 4, dist: [0, 0, 0, 1, 0] });
});

test('퀴즈: 정답 비공개, 모두 답하면 자동 공개, 점수, 순위표', async () => {
  const s = await makeSession([
    { type: 'quiz', question: '1+1은?', config: { options: ['1', '2', '3'], correct: [1], seconds: 5 } },
    { type: 'quiz', question: '대한민국의 수도는?', config: { mode: 'type', answers: ['서울', 'Seoul'], seconds: 5, scoring: 'flat' } },
    { type: 'content', question: '끝', config: {} },
  ], { quizBoard: 'each', names: true });
  const [a, b, c] = await Promise.all([[11, '김하나'], [12, '이두리'], [13, '박세찌']].map(([n, nm]) => player(s.code, n, nm)));
  assert.equal(a.state.phase, 'wait');
  assert.equal(a.state.slide.config.correct, undefined, '정답은 내려가지 않는다');
  assert.equal((await a.answer(1)).type, 'error', '시작 전에는 응답 불가');
  let v = (await cmd(s.id, { type: 'reveal' })).json; // Enter = 카운트다운 시작
  assert.equal(v.phase, 'open');
  assert.ok(v.deadline > Date.now());
  assert.equal(v.tally, null, '응답 받는 중에는 분포를 주지 않는다');
  assert.equal(v.slide.config.correct, undefined);
  await a.next((m) => m.type === 'state' && m.phase === 'open');
  assert.equal((await a.answer(1)).type, 'ack');
  await sleep(300);
  assert.equal((await b.answer(1)).type, 'ack');
  assert.equal((await b.answer(0)).type, 'error', '퀴즈는 한 번만');
  assert.equal((await view(s.id)).json.phase, 'open', '아직 한 명이 남았다');
  assert.equal((await c.answer(0)).type, 'ack');
  const sa = await a.next((m) => m.type === 'state' && m.phase === 'result', 3000); // 모두 답해서 자동 공개
  assert.equal(sa.quiz.right, true);
  assert.ok(sa.quiz.got > 500 && sa.quiz.got <= 1000);
  assert.equal(sa.quiz.rank, 1);
  assert.deepEqual(sa.slide.config.correct, [1]);
  v = (await view(s.id)).json;
  assert.equal(v.phase, 'result');
  assert.deepEqual(v.tally.counts, [1, 2, 0]);
  assert.deepEqual(v.tally.correct, [1]);
  v = await next(s.id);
  assert.equal(v.phase, 'board');
  assert.deepEqual(v.board.map((r) => r.name), ['김하나', '이두리', '박세찌']);
  assert.equal(v.board[0].avatar, '11-3-3');
  assert.equal(v.board[2].score, 0);
  assert.equal(v.final, false);

  // 직접 입력 퀴즈(고정 1000점)
  v = await next(s.id);
  assert.equal(v.slide.config.mode, 'type');
  assert.equal(v.slide.config.answers, undefined);
  assert.equal(v.phase, 'wait');
  v = await next(s.id); // 다음 키로도 시작된다
  assert.equal(v.phase, 'open');
  await c.next((m) => m.type === 'state' && m.phase === 'open');
  assert.equal((await c.answer(' seoul! ')).type, 'ack');
  assert.equal((await b.answer('부산')).type, 'ack');
  v = await next(s.id); // 한 명이 남았지만 발표자가 일찍 공개
  assert.equal(v.phase, 'result');
  assert.equal(v.tally.right, 1);
  assert.deepEqual(v.tally.answers.map((x) => [x.text, x.ok]), [['Seoul', true], ['부산', false]]); // 정답은 출제자가 적은 표기로 보인다
  const sc = await c.next((m) => m.type === 'state' && m.phase === 'result' && m.slide.config.mode === 'type');
  assert.equal(sc.quiz.got, 1000);
  v = await next(s.id);
  assert.equal(v.phase, 'board');
  assert.equal(v.final, true, '마지막 퀴즈 뒤의 순위표는 최종 순위다');
  assert.equal(v.board.find((r) => r.name === '박세찌').score, 1000);
  assert.equal(v.board.find((r) => r.name === '박세찌').gain, 1000, '이번 문제에서 얻은 점수');
  assert.equal(v.board.find((r) => r.name === '이두리').gain, 0);
  v = await next(s.id);
  assert.equal(v.slide.type, 'content');
  // 이름 기록을 켠 발표는 내보내기에 이름이 나온다
  const raw = await api('GET', `/api/sessions/${s.id}/export?kind=raw&protect=0`);
  assert.match(raw.text, /김하나,2,O,/);
  await cmd(s.id, { type: 'end' });
  closeAll(a, b, c);
});

test('퀴즈: 점수가 같으면 더 빨리 맞힌 사람이 위', async () => {
  const s = await makeSession([{ type: 'quiz', question: '동점', config: { options: ['a', 'b'], correct: [0], seconds: 20, scoring: 'flat' } }]);
  const slow = await player(s.code, 821, '가나다 느림'); // 이름순으로는 앞이지만 늦게 답한다
  const fast = await player(s.code, 822, '하하하 빠름');
  const wrong = await player(s.code, 823, '오답');
  await cmd(s.id, { type: 'next' }); // 카운트다운 시작
  await fast.next((m) => m.type === 'state' && m.phase === 'open');
  assert.equal((await fast.answer(0)).type, 'ack');
  await sleep(150);
  assert.equal((await slow.answer(0)).type, 'ack');
  assert.equal((await wrong.answer(1)).type, 'ack'); // 모두 답하면 자동 공개
  const me = await slow.next((m) => m.type === 'state' && m.phase === 'result');
  assert.deepEqual([me.quiz.got, me.quiz.total, me.quiz.rank], [1000, 1000, 2]);
  const v = (await cmd(s.id, { type: 'next' })).json;
  assert.equal(v.phase, 'board');
  assert.deepEqual(v.board.map((r) => [r.name, r.score, r.rank]), [['하하하 빠름', 1000, 1], ['가나다 느림', 1000, 2], ['오답', 0, 3]]);
  assert.equal(v.tie, true, '같은 점수의 순위가 시간으로 갈렸다고 화면에 알려 준다');
  assert.equal(me.quiz.tie, true);
  await cmd(s.id, { type: 'end' });
  closeAll(slow, fast, wrong);
});

test('퀴즈: 제한 시간이 지나면 자동 공개, 순위표는 마지막에만', async () => {
  const s = await makeSession([
    { type: 'quiz', question: '하나', config: { options: ['a', 'b'], correct: [0], seconds: 5 } },
    { type: 'quiz', question: '둘', config: { options: ['a', 'b'], correct: [0], seconds: 5 } },
  ], { quizBoard: 'final' });
  const live = app.mgr.live.get(s.id);
  await next(s.id);
  live.state.deadline = Date.now() + 80;
  live.armTimer();
  await sleep(250);
  let v = (await view(s.id)).json;
  assert.equal(v.phase, 'result');
  assert.equal(v.atEnd, false);
  v = await next(s.id);
  assert.equal(v.index, 1, '마지막에만 순위표를 보이는 설정이면 바로 다음 문제로');
  await next(s.id);
  await next(s.id);
  v = await next(s.id);
  assert.equal(v.phase, 'board');
  assert.equal(v.final, true);
  assert.equal(v.atEnd, true);
  await cmd(s.id, { type: 'end' });
});

test('Q&A 슬라이드: 질문, 공감, 승인제, 숨김', async () => {
  const s = await makeSession([{ type: 'qna', question: '질문 받습니다', config: {} }], { qnaModeration: true });
  const [a, b] = await Promise.all([21, 22].map((n) => player(s.code, n, `질문자${n}`)));
  a.send({ t: 'qna', action: 'ask', text: '일정이 어떻게 되나요?' });
  let st = await a.next((m) => m.type === 'state' && m.qna && m.qna.length === 1);
  assert.equal(st.qna[0].status, 'pending');
  let v = (await view(s.id)).json;
  assert.equal(v.qna.length, 0, '승인 전에는 큰 화면에 나오지 않는다');
  assert.equal(v.pending, 1);
  v = (await view(s.id, '', true)).json;
  const qid = v.qna[0].id;
  await cmd(s.id, { type: 'qna', id: qid, action: 'approve' });
  await b.next((m) => m.type === 'state' && m.qna && m.qna.length === 1);
  b.send({ t: 'qna', action: 'vote', id: qid });
  st = await b.next((m) => m.type === 'state' && m.qna && m.qna[0] && m.qna[0].votes === 1);
  assert.equal(st.qna[0].voted, true);
  v = (await cmd(s.id, { type: 'qna', id: qid, action: 'highlight' })).json;
  assert.equal(v.highlight, qid);
  v = (await cmd(s.id, { type: 'qna', id: qid, action: 'answer' })).json;
  assert.equal(v.qna[0].status, 'answered');
  v = (await cmd(s.id, { type: 'qna', id: qid, action: 'hide' })).json;
  assert.equal(v.qna.length, 0);
  v = (await cmd(s.id, { type: 'close' })).json;
  assert.equal(v.qnaOpen, false);
  a.send({ t: 'qna', action: 'ask', text: '늦은 질문' });
  assert.equal((await a.next((m) => m.type === 'error')).for, 'qna');
  await cmd(s.id, { type: 'end' });
  closeAll(a, b);
});

test('Q&A를 모든 슬라이드에서 받기', async () => {
  const s = await makeSession([{ type: 'choice', question: '투표', config: { options: ['a', 'b'] } }, { type: 'content', question: '내용', config: {} }], { qna: 'all' });
  const a = await player(s.code, 31, '질문왕');
  assert.deepEqual(a.state.qna, []);
  assert.equal(a.state.qnaOpen, true);
  a.send({ t: 'qna', action: 'ask', text: '투표 슬라이드에서 질문' });
  await a.next((m) => m.type === 'state' && m.qna.length === 1);
  let v = await next(s.id);
  assert.equal(v.slide.type, 'content');
  assert.equal(v.qna.length, 1, '슬라이드가 바뀌어도 질문은 남는다');
  assert.equal(v.qnaCount, 1);
  v = (await cmd(s.id, { type: 'qnaClose' })).json;
  assert.equal(v.qnaOpen, false);
  a.send({ t: 'qna', action: 'ask', text: '닫힌 뒤' });
  assert.equal((await a.next((m) => m.type === 'error')).for, 'qna');
  const res = (await api('GET', `/api/sessions/${s.id}/results`)).json;
  assert.equal(res.qna.length, 1);
  await cmd(s.id, { type: 'end' });
  closeAll(a);
  // Q&A 슬라이드에서 '질문 마감'을 눌러도 같은 스위치가 꺼진다: 마감됐다고 말하면서 계속 받지 않는다
  const q = await makeSession([{ type: 'qna', question: '무엇이든', config: {} }, { type: 'content', question: '내용', config: {} }], { qna: 'all' });
  const b = await player(q.code, 32, '궁금이');
  assert.equal(b.state.qnaOpen, true);
  v = (await cmd(q.id, { type: 'close', on: true })).json;
  assert.deepEqual([v.closed, v.qnaOpen], [true, false]);
  b.send({ t: 'qna', action: 'ask', text: '마감한 뒤' });
  assert.equal((await b.next((m) => m.type === 'error')).for, 'qna');
  v = await next(q.id);
  assert.equal(v.qnaOpen, false, '다음 슬라이드로 가도 닫힌 채로 있다');
  await cmd(q.id, { type: 'prev' });
  v = (await cmd(q.id, { type: 'qnaClose', on: false })).json;
  assert.deepEqual([v.closed, v.qnaOpen], [false, true], '질문 목록에서 다시 열면 슬라이드의 마감도 풀린다');
  await cmd(q.id, { type: 'end' });
  closeAll(b);
});

test('청중 속도: 참가자가 슬라이드를 오가며 응답', async () => {
  const s = await makeSession([
    { type: 'choice', question: '하나', config: { options: ['a', 'b'] } },
    { type: 'open', question: '둘', config: {} },
    { type: 'quiz', question: '퀴즈', config: { options: ['a', 'b'], correct: [0] } },
  ], { pace: 'audience' });
  const a = await player(s.code, 41, '각자');
  assert.equal(a.state.deck.length, 3);
  assert.equal(a.state.deck[1].open, true, '아직 발표자가 가지 않은 슬라이드도 열려 있다');
  assert.equal(a.state.deck[2].open, false, '퀴즈는 발표자 속도로만 진행한다');
  assert.equal((await a.answer('미리 쓴 의견', a.state.deck[1].id)).type, 'ack');
  assert.equal((await a.answer(0, a.state.deck[2].id)).type, 'error');
  let v = await next(s.id);
  assert.equal(v.slide.type, 'open');
  assert.equal(v.tally.items[0].text, '미리 쓴 의견');
  await cmd(s.id, { type: 'close' });
  assert.equal((await a.answer('닫힌 뒤', a.state.deck[1].id)).type, 'error');
  assert.equal((await a.answer([1], a.state.deck[0].id)).type, 'ack', '지나간 슬라이드에도 응답할 수 있다');
  await cmd(s.id, { type: 'end' });
  closeAll(a);
});

test('참가자 기기에 결과 보이기', async () => {
  const s = await makeSession([{ type: 'choice', question: '하나', config: { options: ['a', 'b'] } }], { deviceResults: true });
  const [a, b] = await Promise.all([51, 52].map((n) => player(s.code, n, `기기${n}`)));
  assert.equal(a.state.slide.tally, undefined, '응답하기 전에는 결과를 주지 않는다');
  await a.answer([0]);
  await b.answer([1]);
  const st = await a.next((m) => m.type === 'state' && m.slide.tally && m.slide.tally.n === 2, 3000);
  assert.deepEqual(st.slide.tally.counts, [1, 1]);
  await cmd(s.id, { type: 'hide' });
  const hid = await a.next((m) => m.type === 'state' && !m.slide.tally);
  assert.equal(hid.slide.tally, undefined, '결과를 숨기면 기기에서도 사라진다');
  await cmd(s.id, { type: 'end' });
  closeAll(a, b);
});

test('결과를 숨긴 채 시작하는 슬라이드', async () => {
  const s = await makeSession([
    { type: 'choice', question: '숨긴 채 시작', config: { options: ['가', '나'], hideStart: true } },
    { type: 'choice', question: '바로 보임', config: { options: ['가', '나'] } },
  ], { deviceResults: true });
  const a = await player(s.code, 801, '숨김하나');
  assert.equal((await a.answer([0])).type, 'ack');
  let v = (await view(s.id)).json;
  assert.equal(v.hidden, true);
  assert.equal(v.tally, null, '숨긴 동안에는 발표 화면에도 집계를 보내지 않는다');
  assert.equal(v.answered, 1);
  assert.equal(a.state.slide.tally, undefined, '참가자 기기에도 보이지 않는다');
  v = (await cmd(s.id, { type: 'hide' })).json; // 발표자가 공개
  assert.equal(v.hidden, false);
  assert.deepEqual(v.tally.counts, [1, 0]);
  // 다른 슬라이드에 다녀와도 다시 숨기지 않는다
  await cmd(s.id, { type: 'next' });
  assert.equal((await view(s.id)).json.hidden, false, '옵션이 없는 슬라이드는 바로 보인다');
  v = (await cmd(s.id, { type: 'prev' })).json;
  assert.equal(v.hidden, false);
  // 응답을 초기화하면 처음 상태(숨김)로 돌아간다
  v = (await cmd(s.id, { type: 'reset' })).json;
  assert.equal(v.hidden, true);
  assert.equal(v.answered, 0);
  a.ws.close();
  await cmd(s.id, { type: 'end' });
});

test('발표 화면: 방금 답한 캐릭터는 집계가 가려져 있을 때만, 퀴즈는 맞힌 사람만 알려 준다', async () => {
  const s = await makeSession([
    { type: 'choice', question: '숨긴 채 시작', config: { options: ['가', '나'], hideStart: true } },
    { type: 'choice', question: '바로 보임', config: { options: ['가', '나'] } },
    { type: 'quiz', question: '1+1은?', config: { options: ['1', '2'], correct: [1], seconds: 5 } },
  ]);
  const ps = await Promise.all([[821, '캐릭터하나'], [822, '캐릭터둘'], [823, '캐릭터셋'], [824, '캐릭터넷']].map(([n, nm]) => player(s.code, n, nm)));
  const face = (n) => `${n % 32}-${n % 8}-${n % 4}`;
  let v = (await view(s.id)).json;
  assert.deepEqual(v.recent, [], '아직 아무도 답하지 않았다');
  assert.equal((await ps[0].answer([0])).type, 'ack');
  await sleep(5);
  assert.equal((await ps[1].answer([1])).type, 'ack');
  v = (await view(s.id)).json;
  assert.equal(v.tally, null);
  assert.deepEqual(v.recent, [], '답한 사람이 셋이 되기 전에는 캐릭터를 보내지 않는다');
  await sleep(5);
  assert.equal((await ps[2].answer([0])).type, 'ack');
  v = (await view(s.id)).json;
  assert.deepEqual(v.recent, [face(821), face(822), face(823)], '답한 순서대로, 가장 최근이 마지막');
  assert.ok(!JSON.stringify(v.recent).includes('캐릭터'), '이름은 넣지 않는다');
  assert.equal((await view(s.id, v.v)).status, 204, '바뀐 것이 없으면 내용 없이 답한다');
  await sleep(5);
  assert.equal((await ps[3].answer([1])).type, 'ack');
  const v2 = await view(s.id, v.v);
  assert.equal(v2.status, 200, '새 응답이 오면 버전이 바뀐다');
  assert.deepEqual(v2.json.recent, [face(822), face(823), face(824)]);
  v = (await cmd(s.id, { type: 'hide' })).json; // 결과 공개
  assert.deepEqual(v.tally.counts, [2, 2]);
  assert.equal(v.recent, undefined, '집계가 보이는 동안에는 누가 답했는지 알리지 않는다');
  // 결과가 바로 보이는 슬라이드: 막대가 자라는 순간과 캐릭터가 이어지지 않게 아예 보내지 않는다
  v = await next(s.id);
  for (const p of ps) await p.slideIs('choice');
  for (const p of ps) assert.equal((await p.answer([0], v.slide.id)).type, 'ack');
  v = (await view(s.id)).json;
  assert.deepEqual(v.tally.counts, [4, 0]);
  assert.equal(v.recent, undefined);
  assert.equal(v.winners, undefined);
  // 퀴즈: 푸는 동안에는 답한 사람의 캐릭터만, 공개하면 맞힌 사람만
  v = await next(s.id);
  assert.equal(v.phase, 'wait');
  assert.equal(v.recent, undefined);
  v = (await cmd(s.id, { type: 'reveal' })).json;
  assert.equal(v.phase, 'open');
  assert.deepEqual(v.recent, []);
  for (const p of ps) await p.next((m) => m.type === 'state' && m.phase === 'open');
  assert.equal((await ps[1].answer(1)).type, 'ack');
  await sleep(40);
  assert.equal((await ps[0].answer(0)).type, 'ack');
  await sleep(40);
  assert.equal((await ps[3].answer(1)).type, 'ack');
  v = (await view(s.id)).json;
  assert.equal(v.tally, null);
  assert.deepEqual(v.recent, [face(822), face(821), face(824)]);
  v = (await cmd(s.id, { type: 'reveal' })).json; // 한 명이 남았지만 공개
  assert.equal(v.phase, 'result');
  assert.equal(v.recent, undefined);
  assert.equal(v.winners.n, 2);
  assert.deepEqual(v.winners.faces, [face(822), face(824)], '빨리 맞힌 순서');
  assert.equal(v.winners.fast.name, '캐릭터둘');
  assert.equal(v.winners.fast.avatar, face(822));
  assert.ok(v.winners.fast.ms >= 0 && v.winners.fast.ms < 5000);
  assert.ok(!JSON.stringify(v.winners).includes('캐릭터하나'), '틀린 사람은 넣지 않는다');
  v = await next(s.id);
  assert.equal(v.phase, 'board');
  assert.equal(v.winners, undefined);
  closeAll(...ps);
  await cmd(s.id, { type: 'end' });
});

test('참가자 화면: 대기실의 다른 캐릭터, 퀴즈에 걸린 시간, 마지막 요약', async () => {
  const s = await makeSession([
    { type: 'quiz', question: '1+1은?', config: { options: ['1', '2'], correct: [1], seconds: 5 } },
    { type: 'quiz', question: '2+2는?', config: { options: ['4', '5'], correct: [0], seconds: 5 } },
  ], { quizBoard: 'each' }, false);
  const face = (n) => `${n % 32}-${n % 8}-${n % 4}`;
  const ps = [];
  for (const [n, nm] of [[831, '대기하나'], [832, '대기둘'], [833, '대기셋']]) ps.push(await player(s.code, n, nm));
  // 대기실: 먼저 온 다른 사람들의 캐릭터만(자기 것과 이름은 빼고) 온다
  const lobby = await ps[0].next((m) => m.type === 'state' && m.phase === 'lobby' && (m.faces || []).length === 2);
  assert.deepEqual(lobby.faces, [face(832), face(833)]);
  assert.ok(!JSON.stringify(lobby.faces).includes('대기'));
  const solo = await player(s.code, 834);
  assert.deepEqual(solo.state.faces, [face(831), face(832), face(833)], '이름을 정하기 전에도 먼저 온 사람이 보인다');
  closeAll(solo);
  await cmd(s.id, { type: 'next' });
  await cmd(s.id, { type: 'reveal' });
  for (const p of ps) await p.next((m) => m.type === 'state' && m.phase === 'open');
  assert.equal(ps[0].state.faces, undefined, '시작한 뒤에는 보내지 않는다');
  await sleep(30);
  assert.equal((await ps[0].answer(1)).type, 'ack');
  assert.equal((await ps[1].answer(0)).type, 'ack');
  assert.equal((await ps[2].answer(1)).type, 'ack'); // 모두 답하면 공개된다
  let st = await ps[0].next((m) => m.type === 'state' && m.quiz && m.phase === 'result');
  assert.equal(st.quiz.right, true);
  assert.ok(st.quiz.ms >= 0 && st.quiz.ms < 5000, '걸린 시간(ms)');
  assert.equal(st.quiz.quizzes, undefined, '요약은 마지막 순위 화면에서만');
  await next(s.id); // 순위표
  await next(s.id); // 둘째 문제
  await cmd(s.id, { type: 'reveal' });
  for (const p of ps) await p.next((m) => m.type === 'state' && m.phase === 'open' && m.index === 1);
  assert.equal((await ps[0].answer(1)).type, 'ack'); // 틀림
  assert.equal((await ps[1].answer(0)).type, 'ack');
  assert.equal((await ps[2].answer(0)).type, 'ack');
  await ps[0].next((m) => m.type === 'state' && m.quiz && m.phase === 'result' && m.index === 1);
  await next(s.id); // 최종 순위
  st = await ps[0].next((m) => m.type === 'state' && m.quiz && m.quiz.final);
  assert.equal(st.quiz.quizzes, 2);
  assert.equal(st.quiz.rights, 1);
  assert.ok(st.quiz.best > 0 && st.quiz.best <= 1000);
  assert.ok(st.quiz.avgMs >= 0 && st.quiz.avgMs < 5000);
  closeAll(...ps);
  await cmd(s.id, { type: 'end' });
});

test('같은 자료로 진행 중인 발표가 있으면 이어서 할지 새로 할지 고른다', async () => {
  const s = await makeSession([{ type: 'choice', question: '이어하기', config: { options: ['가', '나'] } }]);
  const a = await player(s.code, 811, '이어하나');
  await a.answer([1]);
  // 다시 시작을 누르면 새로 만들지 않고 진행 중인 회차를 알려 준다
  const again = await api('POST', `/api/presentations/${s.presId}/sessions`, {});
  assert.equal(again.status, 200);
  assert.equal(again.json.id, undefined);
  assert.deepEqual([again.json.live.id, again.json.live.code, again.json.live.joined], [s.id, s.code, 1]);
  assert.equal((await view(s.id)).json.answered, 1, '진행 중인 회차는 그대로다');
  // 자료에 빠진 것이 있어 새로 시작하지 못하면 진행 중인 회차를 끝내지 않는다
  const good = (await api('GET', `/api/presentations/${s.presId}`)).json;
  const put = (slides) => api('PUT', `/api/presentations/${s.presId}`, { title: good.title, settings: good.settings, slides });
  await put([...good.slides, { type: 'choice', question: '', config: { options: ['', ''] } }]);
  assert.equal((await api('POST', `/api/presentations/${s.presId}/sessions`, { fresh: true })).status, 400);
  assert.equal((await view(s.id)).json.answered, 1, '시작하지 못했으면 앞선 회차는 그대로다');
  await put(good.slides);
  // 새로 시작을 고르면 앞선 회차는 종료되고 새 코드가 나온다
  const fresh = await api('POST', `/api/presentations/${s.presId}/sessions`, { fresh: true });
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.json.id, s.id);
  assert.notEqual(fresh.json.code, s.code);
  assert.equal((await view(s.id)).json.status, 'ended');
  assert.equal((await a.next((m) => m.type === 'state' && m.status === 'ended')).status, 'ended');
  assert.equal((await api('GET', `/api/play/${fresh.json.code}`, undefined, { cookie: false })).status, 200);
  const list = (await api('GET', '/api/presentations')).json.sessions.filter((x) => x.presentationId === s.presId);
  assert.deepEqual(list.map((x) => x.status).sort(), ['ended', 'live']);
  a.ws.close();
  await cmd(fresh.json.id, { type: 'end' });
});

test('주관식 응답에 공감 투표: 모으기 → 투표 → 마감', async () => {
  const s = await makeSession([
    { type: 'open', question: '아이디어를 적어 주세요', config: { vote: true, votes: 2, multi: true } },
    { type: 'open', question: '투표 없는 주관식', config: {} },
  ]);
  const a = await player(s.code, 831, '투표하나');
  const b = await player(s.code, 832, '투표두리');
  const c = await player(s.code, 833, '투표세찌');
  assert.equal(a.state.slide.voting, 0);
  await a.answer('회의 줄이기');
  await a.answer('문서 정리');
  await b.answer('자동화');
  await c.answer('금칙어 없는 응답');
  let v = (await view(s.id)).json;
  assert.equal(v.votable, true);
  assert.equal(v.voting, 0);
  assert.equal(v.tally.items[0].votes, undefined, '투표 전에는 공감 수가 없다');
  const ids = Object.fromEntries(v.tally.items.map((x) => [x.text, x.id]));
  // 투표 전에는 공감을 줄 수 없다
  a.send({ t: 'vote', slideId: a.state.slide.id, id: ids['자동화'] });
  assert.match((await a.next((m) => m.type === 'error')).message, /공감 투표를 받지 않아요/);
  // 발표자가 Enter → 투표 시작. 새 응답은 받지 않는다.
  v = (await cmd(s.id, { type: 'reveal' })).json;
  assert.equal(v.voting, 1);
  const st = await b.next((m) => m.type === 'state' && m.slide.voting === 1);
  assert.equal(st.slide.open, false);
  assert.equal(st.slide.votesLeft, 2);
  assert.deepEqual(st.slide.entries.map((e) => [e.text, e.own, e.voted, e.votes]), [['회의 줄이기', false, false, undefined], ['문서 정리', false, false, undefined], ['자동화', true, false, undefined], ['금칙어 없는 응답', false, false, undefined]]);
  assert.equal((await b.answer('늦은 응답')).type, 'error');
  const vote = async (p, text) => { await sleep(40); p.msgs = []; p.send({ t: 'vote', slideId: p.state.slide.id, id: ids[text] }); return p.next((m) => m.type === 'state' || m.type === 'error'); }; // 쌓여 있던 예전 상태는 버리고 이번 응답만 본다
  let r = await vote(b, '회의 줄이기');
  assert.equal(r.slide.votesLeft, 1);
  assert.equal(r.slide.entries.find((e) => e.text === '회의 줄이기').voted, true);
  r = await vote(b, '문서 정리');
  assert.equal(r.slide.votesLeft, 0);
  r = await vote(b, '자동화');
  assert.match(r.message, /내 응답에는 공감할 수 없어요/, '자기 응답에는 공감할 수 없다');
  r = await vote(b, '금칙어 없는 응답');
  assert.match(r.message, /2개까지/, '정해진 수를 넘으면 거절한다');
  r = await vote(b, '문서 정리'); // 다시 누르면 거둔다
  assert.equal(r.slide.votesLeft, 1);
  await vote(c, '회의 줄이기');
  // 폴링으로 참가한 기기도 투표할 수 있다
  const h = { headers: { 'x-device-token': tok(831) }, cookie: false };
  const pr = await api('POST', `/api/play/${s.code}/vote`, { slideId: a.state.slide.id, id: ids['자동화'] }, h);
  assert.equal(pr.status, 200);
  assert.equal(pr.json.slide.votesLeft, 1);
  v = (await view(s.id)).json;
  assert.equal(v.voters, 3);
  assert.deepEqual(v.tally.items.map((x) => [x.text, x.votes]), [['회의 줄이기', 2], ['자동화', 1], ['문서 정리', 0], ['금칙어 없는 응답', 0]], '공감이 많은 순, 같으면 먼저 온 순');
  // 발표자가 C → 투표 마감. 참가자는 공감 수를 본다.
  v = (await cmd(s.id, { type: 'close' })).json;
  assert.equal(v.voting, 2);
  assert.equal(v.closed, false);
  const done = await c.next((m) => m.type === 'state' && m.slide.voting === 2);
  assert.deepEqual(done.slide.entries.slice(0, 2).map((e) => [e.text, e.votes]), [['회의 줄이기', 2], ['자동화', 1]]);
  assert.match((await vote(c, '자동화')).message, /공감 투표를 받지 않아요/);
  // 투표 설정이 없는 주관식은 Enter를 눌러도 달라지지 않는다
  v = (await cmd(s.id, { type: 'next' })).json;
  assert.equal(v.votable, undefined);
  v = (await cmd(s.id, { type: 'reveal' })).json;
  assert.equal(v.voting, undefined);
  // 내보내기
  await cmd(s.id, { type: 'end' });
  const sum = await api('GET', `/api/sessions/${s.id}/export?kind=summary`);
  assert.match(sum.text, /공감을 많이 받은 응답,공감\r?\n회의 줄이기,2\r?\n자동화,1/);
  const raw = await api('GET', `/api/sessions/${s.id}/export?kind=raw&protect=0`);
  assert.match(raw.text, /회의 줄이기,,공감 2,/);
  const res = (await api('GET', `/api/sessions/${s.id}/results`)).json;
  assert.equal(res.slides[0].tally.items[0].votes, 2);
  closeAll(a, b, c);
});

test('공감 투표: 고를 의견이 있어야 시작하고, 너무 일찍 시작했으면 응답을 다시 받을 수 있다', async () => {
  const s = await makeSession([{ type: 'open', question: '아이디어를 적어 주세요', config: { vote: true, votes: 2 } }]);
  const a = await player(s.code, 841, '하나');
  const b = await player(s.code, 842, '두리');
  const c = await player(s.code, 843, '세찌');
  // 아직 아무도 답하지 않았다: Enter를 눌러도 응답을 막지 않는다
  let v = (await cmd(s.id, { type: 'reveal', on: true })).json;
  assert.deepEqual([v.voting, v.canVote, v.accepting], [0, false, true]);
  await a.answer('회의 줄이기');
  await b.answer('문서 정리');
  v = (await view(s.id)).json;
  assert.equal(v.canVote, true);
  const ids = Object.fromEntries(v.tally.items.map((x) => [x.text, x.id]));
  // 들어온 것을 모두 가렸을 때도 고를 것이 없다
  for (const id of Object.values(ids)) await cmd(s.id, { type: 'hideResponse', id });
  assert.equal((await cmd(s.id, { type: 'reveal', on: true })).json.voting, 0, '보이는 의견이 없으면 시작하지 않는다');
  for (const id of Object.values(ids)) await cmd(s.id, { type: 'hideResponse', id, hidden: false });
  assert.equal((await cmd(s.id, { type: 'reveal', on: true })).json.voting, 1);
  await b.next((m) => m.type === 'state' && m.slide.voting === 1);
  b.send({ t: 'vote', slideId: b.state.slide.id, id: ids['회의 줄이기'] });
  await b.next((m) => m.type === 'state' && m.slide.entries && m.slide.entries.some((e) => e.voted));
  // 투표 중에 늦게 닿은 "다시 받기"는 흘려보낸다
  assert.equal((await cmd(s.id, { type: 'close', on: false })).json.voting, 1);
  v = (await cmd(s.id, { type: 'close', on: true })).json;
  assert.deepEqual([v.voting, v.accepting], [2, false]);
  assert.equal((await cmd(s.id, { type: 'close', on: true })).json.voting, 2, '두 번 눌러도 그대로다');
  // 마감을 풀면 응답을 받던 때로 돌아간다: 들어온 응답도, 받은 공감도 그대로다
  v = (await cmd(s.id, { type: 'close', on: false })).json;
  assert.deepEqual([v.voting, v.accepting, v.closed, v.answered], [0, true, false, 2]);
  assert.equal((await c.next((m) => m.type === 'state' && m.slide.open && m.slide.voting === 0)).slide.mine, null);
  assert.equal((await c.answer('자동화')).type, 'ack', '늦은 사람도 답할 수 있다');
  v = (await cmd(s.id, { type: 'reveal', on: true })).json;
  assert.deepEqual(v.tally.items.map((x) => [x.text, x.votes]), [['회의 줄이기', 1], ['문서 정리', 0], ['자동화', 0]]);
  await cmd(s.id, { type: 'end' });
  closeAll(a, b, c);
});

test('휴대폰 리모컨: QR 연결 코드는 한 번만 쓸 수 있고, 연결된 기기만 조작한다', async () => {
  const s = await makeSession([{ type: 'choice', question: '리모컨', config: { options: ['가', '나'] } }, { type: 'content', question: '끝', config: {} }]);
  const anon = { cookie: false };
  // 로그인도 연결도 안 한 기기는 볼 수 없다
  assert.equal((await api('GET', `/api/host/sessions/${s.id}/view`, undefined, anon)).status, 401);
  assert.equal((await api('POST', `/api/host/sessions/${s.id}/command`, { type: 'next' }, anon)).status, 401);
  assert.equal((await api('POST', `/api/host/sessions/${s.id}/remote-key`, {}, anon)).status, 401);
  assert.equal((await view(s.id)).json.remote, 'none');
  const key = (await api('POST', `/api/host/sessions/${s.id}/remote-key`, {})).json.key;
  assert.equal((await view(s.id)).json.remote, 'waiting');
  // 틀린 코드는 거절
  assert.equal((await api('POST', `/api/host/sessions/${s.id}/pair`, { key: 'wrong-key-000000000000' }, anon)).status, 403);
  const paired = await api('POST', `/api/host/sessions/${s.id}/pair`, { key }, anon);
  assert.equal(paired.status, 200);
  const rt = { cookie: false, headers: { 'x-remote-token': paired.json.token } };
  assert.equal((await view(s.id)).json.remote, 'paired');
  // 같은 코드를 다른 기기가 다시 쓰려 하면 거절
  assert.equal((await api('POST', `/api/host/sessions/${s.id}/pair`, { key }, anon)).status, 403);
  // 연결된 리모컨은 보고 조작할 수 있다
  let v = await api('GET', `/api/host/sessions/${s.id}/view?peek=1`, undefined, rt);
  assert.equal(v.status, 200);
  assert.equal(v.json.index, 0);
  v = await api('POST', `/api/host/sessions/${s.id}/command?peek=1`, { type: 'next' }, rt);
  assert.equal(v.json.index, 1);
  assert.equal((await view(s.id)).json.index, 1, '발표 화면에도 반영된다');
  // 다른 회차는 조작할 수 없다
  const other = await makeSession([{ type: 'content', question: '다른 발표', config: {} }]);
  assert.equal((await api('GET', `/api/host/sessions/${other.id}/view`, undefined, rt)).status, 404);
  // 결과와 내보내기는 리모컨으로 볼 수 없다
  assert.equal((await api('GET', `/api/sessions/${s.id}/results`, undefined, rt)).status, 401);
  // 새 QR을 만들면 앞서 연결한 리모컨은 끊긴다
  await api('POST', `/api/host/sessions/${s.id}/remote-key`, {});
  assert.equal((await api('GET', `/api/host/sessions/${s.id}/view`, undefined, rt)).status, 404);
  // 발표가 끝나면 끝났다는 것만 알려 준다(큰 화면에서 마쳤어도 리모컨이 '연결이 끊겼다'고 하지 않게). 조작과 새 연결은 안 된다
  const key2 = (await api('POST', `/api/host/sessions/${s.id}/remote-key`, {})).json.key;
  const p2 = await api('POST', `/api/host/sessions/${s.id}/pair`, { key: key2 }, anon);
  const rt2 = { cookie: false, headers: { 'x-remote-token': p2.json.token } };
  assert.equal((await cmd(s.id, { type: 'end' })).json.status, 'ended');
  const over = await api('GET', `/api/host/sessions/${s.id}/view`, undefined, rt2);
  assert.equal(over.status, 200);
  assert.deepEqual(Object.keys(over.json).sort(), ['id', 'status', 'title', 'v'], '결과나 참가자는 담지 않는다');
  assert.equal(over.json.status, 'ended');
  assert.equal((await api('GET', `/api/host/sessions/${s.id}/view`, undefined, rt)).status, 404, '앞서 끊긴 리모컨에는 아무것도 알려 주지 않는다');
  assert.equal((await api('POST', `/api/host/sessions/${s.id}/command`, { type: 'next' }, rt2)).status, 404);
  await cmd(other.id, { type: 'end' });
});

test('다른 사람의 자료와 결과는 볼 수 없다', async () => {
  const s = await makeSession([{ type: 'choice', question: '하나', config: { options: ['a', 'b'] } }]);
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

test('시작 전 검증, 템플릿으로 만들기, 복제, 삭제', async () => {
  const c = await api('POST', '/api/presentations', { title: '빈 자료' });
  const bad = await api('POST', `/api/presentations/${c.json.id}/sessions`, {});
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /질문을 입력/);
  const t = await api('POST', '/api/presentations', { title: '템플릿', settings: { theme: 'ocean', qna: 'all' }, slides: [{ type: 'quiz', question: 'q', config: { options: ['a', ''], correct: [1] } }, { type: 'pin', question: '핀', config: {} }, { type: 'number', question: '수', config: { min: 5, max: 1 } }] });
  const got = (await api('GET', `/api/presentations/${t.json.id}`)).json;
  assert.equal(got.settings.theme, 'room', '예전 테마 이름은 새 테마로 읽는다');
  assert.equal(got.settings.qna, 'all');
  assert.equal(got.slides.length, 3);
  const bad2 = await api('POST', `/api/presentations/${t.json.id}/sessions`, {});
  assert.match(bad2.json.error, /보기를 2개 이상/);
  assert.match(bad2.json.error, /이미지를 올려/);
  assert.match(bad2.json.error, /최댓값/);
  const dup = await api('POST', `/api/presentations/${t.json.id}/duplicate`, {});
  assert.equal((await api('GET', `/api/presentations/${dup.json.id}`)).json.title, '템플릿 (복사본)');

  const s = await makeSession([{ type: 'open', question: '의견', config: {} }]);
  const p = await player(s.code, 61, '지움');
  assert.equal((await p.answer('좋아요')).type, 'ack');
  p.ws.close();
  assert.equal((await api('DELETE', `/api/sessions/${s.id}`)).status, 200);
  assert.equal((await api('GET', `/api/sessions/${s.id}/results`)).status, 404);
  assert.equal(app.db.get('SELECT COUNT(*) n FROM responses WHERE session_id=?', s.id).n, 0, '응답도 함께 지워진다');
  assert.equal(app.db.get('SELECT COUNT(*) n FROM participants WHERE session_id=?', s.id).n, 0);
});

test('테마는 종이·컬러 룸·나이트 세 가지이고, 예전 이름으로 저장된 자료와 진행도 그대로 열린다', async () => {
  const { cleanSettings, themeOf, THEMES, AVATAR, LiveSession } = require('../server/live');
  assert.deepEqual(THEMES, ['paper', 'room', 'night']);
  const map = { light: 'paper', cream: 'paper', lavender: 'room', ocean: 'room', dark: 'night', plum: 'night', paper: 'paper', room: 'room', night: 'night' };
  for (const [from, to] of Object.entries(map)) {
    assert.equal(themeOf(from), to);
    assert.equal(cleanSettings({ theme: from }).theme, to, from);
  }
  for (const odd of [undefined, null, '', 'neon', 7, {}]) assert.equal(cleanSettings({ theme: odd }).theme, 'paper');
  assert.equal(cleanSettings(null).theme, 'paper');

  // 새 이름으로 저장
  const slides = [{ type: 'choice', question: '하나', config: { options: ['a', 'b'] } }];
  const c = await api('POST', '/api/presentations', { title: '테마', settings: { theme: 'night' }, slides });
  assert.equal((await api('GET', `/api/presentations/${c.json.id}`)).json.settings.theme, 'night');
  const list = (await api('GET', '/api/presentations')).json;
  assert.equal(list.presentations.find((p) => p.id === c.json.id).theme, 'night');
  // 목록의 표지용 슬라이드: first는 첫 슬라이드, cover는 응답을 받는 첫 슬라이드. 작게 그릴 수 있게 설정이 통째로 온다.
  const d2 = await api('POST', '/api/presentations', { title: '표지', slides: [{ type: 'content', question: '여는 말', config: { layout: 'heading' } }, ...slides] });
  const row = (await api('GET', '/api/presentations')).json.presentations.find((p) => p.id === d2.json.id);
  assert.equal(row.first.type, 'content');
  assert.equal(row.first.config.layout, 'heading');
  assert.equal(row.cover.type, 'choice');
  assert.equal(row.cover.question, '하나');
  assert.deepEqual(row.cover.config.options, ['a', 'b']);
  assert.ok(row.cover.id);
  assert.equal(list.presentations.find((p) => p.id === c.json.id).cover.type, 'choice');
  const only = await api('POST', '/api/presentations', { title: '내용만', slides: [{ type: 'content', question: '안내', config: {} }] });
  const onlyRow = (await api('GET', '/api/presentations')).json.presentations.find((p) => p.id === only.json.id);
  assert.equal(onlyRow.cover.type, 'content', '응답을 받는 슬라이드가 없으면 첫 슬라이드가 표지');
  assert.equal(onlyRow.cover.id, onlyRow.first.id);

  // 예전 이름이 DB에 그대로 남아 있는 자료: 읽을 때 새 이름이 된다
  app.db.run('UPDATE presentations SET settings=? WHERE id=?', JSON.stringify({ theme: 'lavender', qna: 'all' }), c.json.id);
  const old = (await api('GET', `/api/presentations/${c.json.id}`)).json;
  assert.equal(old.settings.theme, 'room');
  assert.equal(old.settings.qna, 'all', '다른 설정은 그대로');
  assert.equal((await api('GET', '/api/presentations')).json.presentations.find((p) => p.id === c.json.id).theme, 'room');

  // 예전 이름으로 시작해 둔 진행: 서버가 다시 읽을 때 발표 화면과 참가자 화면 모두 새 이름을 받는다
  const s = (await api('POST', `/api/presentations/${c.json.id}/sessions`, {})).json;
  assert.equal((await view(s.id)).json.settings.theme, 'room');
  app.db.run('UPDATE sessions SET settings=? WHERE id=?', JSON.stringify({ theme: 'plum' }), s.id);
  const reread = new LiveSession(app.mgr, app.db.get('SELECT * FROM sessions WHERE id=?', s.id));
  assert.equal(reread.hostView(false).settings.theme, 'night');
  assert.equal(reread.stateFor(reread.join(tok(9901))).theme, 'night');
  const a = await player(s.code, 1);
  assert.equal(a.state.theme, 'room');

  // 표정은 0~6 (4 놀람, 5 아쉬움, 6 환호)
  assert.equal(AVATAR.moods, 7);
  for (const m of [0, 3, 4, 5, 6]) assert.deepEqual((await a.profile('표정 ' + m, `27-5-${m}`)).me, { name: '표정 ' + m, avatar: `27-5-${m}` });
  assert.equal((await a.profile('표정 7', '27-5-7')).type, 'error');
  closeAll(a);
  await cmd(s.id, { type: 'end' });
});

test('서버를 다시 띄워도 진행 상태와 응답이 남는다', async () => {
  const os = require('node:os'); const fs = require('node:fs'); const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'livepoll-test-'));
  const env = { ADMIN_USER: 'admin', ADMIN_PASSWORD: 'admin-pass-1234' };
  const T = require('../server/types');
  let a2 = createApp({ dataDir: dir, quiet: true, env });
  const u = a2.db.get('SELECT * FROM users LIMIT 1');
  const slides = T.cleanSlides([{ type: 'choice', question: '하나', config: { options: ['a', 'b', 'c'] } }, { type: 'content', question: '끝', config: {} }]);
  a2.db.run('INSERT INTO presentations(id, owner_id, title, settings, slides, created_at, updated_at) VALUES(?,?,?,?,?,?,?)', 'p1', u.id, '재시작', '{}', JSON.stringify(slides), 1, 1);
  const s = a2.mgr.start(u, a2.db.get("SELECT * FROM presentations WHERE id='p1'"));
  s.command({ type: 'next' });
  const pid = s.join(tok(71));
  s.setProfile(pid, '다시', '2-2-2');
  s.answer(pid, s.slide.id, [2]);
  s.command({ type: 'close' });
  const { id, code } = s;
  await a2.close();
  a2 = createApp({ dataDir: dir, quiet: true, env });
  const again = a2.mgr.byCode.get(code);
  assert.ok(again, '참가 코드가 유지된다');
  assert.equal(again.id, id);
  assert.equal(again.state.started, true);
  assert.equal(again.hostView(false).closed, true);
  assert.deepEqual(again.hostView(false).tally.counts, [0, 0, 1]);
  assert.equal(again.join(tok(71)), pid, '같은 기기는 같은 참가자로 돌아온다');
  assert.deepEqual(again.stateFor(pid).me, { name: '다시', avatar: '2-2-2' });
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
  const slides = require('../server/types').cleanSlides([{ type: 'choice', question: '하나', config: { options: ['a', 'b'] } }]);
  a3.db.run('INSERT INTO presentations(id, owner_id, title, settings, slides, created_at, updated_at) VALUES(?,?,?,?,?,?,?)', 'p1', u.id, '제한', '{}', JSON.stringify(slides), 1, 1);
  const s = a3.mgr.start(u, a3.db.get("SELECT * FROM presentations WHERE id='p1'"));
  const st = (n) => fetch(`${b3}/api/play/${s.code}/state`, { headers: { 'x-device-token': tok(n) } }).then((r) => r.status);
  assert.equal(await st(1), 200);
  assert.equal(await st(2), 200);
  assert.equal(await st(3), 429, '세 번째 새 기기는 거절');
  assert.equal(await st(1), 200, '이미 참가한 기기는 계속 쓸 수 있다');
  await a3.close();
});

// 압축 파일을 풀어 { 이름: 글 }로. 엑셀 내보내기가 제대로 된 파일인지 본다(차례표·길이·검사값까지)
function unzip(buf) {
  const zlib = require('node:zlib');
  const end = buf.lastIndexOf(Buffer.from('504b0506', 'hex'));
  const out = {};
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    assert.equal(buf.readUInt32LE(at), 0x02014b50);
    const [crc, size, full, n] = [buf.readUInt32LE(at + 16), buf.readUInt32LE(at + 20), buf.readUInt32LE(at + 24), buf.readUInt16LE(at + 28)];
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + n);
    const data = zlib.inflateRawSync(buf.subarray(local + 30 + n, local + 30 + n + size));
    assert.deepEqual([data.length, zlib.crc32(data)], [full, crc], name);
    out[name] = data.toString('utf8');
    at += 46 + n;
  }
  return out;
}

// 서버를 하나 더 띄워 쓰는 시험의 도우미
async function other(opts, fn) {
  const a = createApp({ memory: true, quiet: true, env: { ADMIN_USER: 'admin', ADMIN_PASSWORD: 'admin-pass-1234' }, ...opts });
  await new Promise((r) => a.server.listen(0, '127.0.0.1', r));
  const keep = { base, wsBase, cookie };
  base = `http://127.0.0.1:${a.server.address().port}`;
  wsBase = base.replace('http', 'ws');
  try {
    cookie = await loginAs('admin', 'admin-pass-1234');
    await fn(a);
  } finally {
    ({ base, wsBase, cookie } = keep);
    await a.close();
  }
}

test('퀴즈: 준비 3·2·1이 끝나야 보기와 타이머가 열리고, 준비 중에 더 누른 것은 흘려보낸다', () => other({ quizReadyMs: 400 }, async () => {
  const s = await makeSession([{ type: 'quiz', question: '준비', config: { options: ['a', 'b'], correct: [1], seconds: 20 } }, { type: 'content', question: '끝', config: {} }]);
  const p = await player(s.code, 901, '준비생');
  let v = (await cmd(s.id, { type: 'next' })).json;
  assert.equal(v.phase, 'ready');
  assert.ok(v.readyMs > 200 && v.readyMs <= 400, '남은 준비 시간을 알려 준다: ' + v.readyMs);
  assert.equal(v.deadline, 0);
  const st = await p.next((m) => m.type === 'state' && m.phase === 'ready');
  assert.ok(st.readyMs > 0 && !st.deadline);
  assert.deepEqual([st.slide.config.options, st.slide.config.optionCount], [[], 2], '보기는 열리기 전에 휴대폰으로 보내지 않는다');
  assert.equal((await p.answer(1)).type, 'error', '준비 중에는 답할 수 없다');
  for (const type of ['next', 'reveal', 'next']) v = (await cmd(s.id, { type })).json; // 스페이스를 여러 번 눌러도
  assert.equal(v.phase, 'ready', '정답이 공개되거나 다음으로 넘어가지 않는다');
  const open = await p.next((m) => m.type === 'state' && m.phase === 'open');
  assert.equal(open.timerMs, 20000);
  assert.deepEqual(open.slide.config.options, ['a', 'b']);
  assert.ok(open.deadline - open.now > 19000, '제한 시간은 보기가 열릴 때부터 센다');
  assert.equal((await p.answer(1)).type, 'ack');
  await p.next((m) => m.type === 'state' && m.phase === 'result');
  // 준비 중에 뒤로 가면 시작이 취소된다
  const s2 = await makeSession([{ type: 'content', question: '앞', config: {} }, { type: 'quiz', question: '취소', config: { options: ['a', 'b'], correct: [1] } }]);
  await cmd(s2.id, { type: 'next' });
  assert.equal((await cmd(s2.id, { type: 'next' })).json.phase, 'ready');
  await cmd(s2.id, { type: 'prev' });
  await sleep(500);
  assert.equal((await cmd(s2.id, { type: 'next' })).json.phase, 'wait');
  closeAll(p);
}));

test('퀴즈: 하다 만 문제로 돌아오면 이미 답한 사람은 보기와 내 답을 그대로 보고, 모두 답했으면 바로 공개한다', () => other({ quizReadyMs: 300 }, async () => {
  const s = await makeSession([{ type: 'content', question: '앞', config: {} }, { type: 'quiz', question: '되돌아온 문제', config: { options: ['a', 'b', 'c'], correct: [1], seconds: 20 } }, { type: 'content', question: '끝', config: {} }]);
  const [did, not] = await Promise.all([player(s.code, 905, '답한 사람'), player(s.code, 906, '아직인 사람')]);
  const phase = (p, name) => p.next((m) => m.type === 'state' && m.phase === name);
  const clear = () => { for (const p of [did, not]) p.msgs = []; };
  await cmd(s.id, { type: 'next' });
  await cmd(s.id, { type: 'next' });
  await Promise.all([phase(did, 'open'), phase(not, 'open')]);
  assert.equal((await did.answer(2)).type, 'ack');
  // 발표자가 앞 슬라이드에 다녀온다
  await cmd(s.id, { type: 'prev' });
  clear();
  await cmd(s.id, { type: 'next' });
  for (const name of ['wait', 'ready']) {
    const [a, b] = await Promise.all([phase(did, name), phase(not, name)]);
    assert.deepEqual([a.slide.mine, a.slide.config.options], [2, ['a', 'b', 'c']], name + ': 답한 휴대폰은 내 답을 보여 줄 수 있다');
    assert.deepEqual([b.slide.mine, b.slide.config.options, b.slide.config.optionCount], [null, [], 3], name + ': 답하지 않은 휴대폰에는 보기가 먼저 가지 않는다');
    assert.equal(a.slide.config.correct, undefined, '정답은 아직 아무에게도 보내지 않는다');
    if (name === 'wait') await cmd(s.id, { type: 'next' });
  }
  await Promise.all([phase(did, 'open'), phase(not, 'open')]);
  assert.equal((await did.answer(1)).type, 'error', '한 번 낸 답은 다시 열려도 바꿀 수 없다');
  assert.equal((await not.answer(1)).type, 'ack');
  const end = await phase(did, 'result'); // 둘 다 답했으니 20초를 기다리지 않는다
  assert.deepEqual([end.quiz.answered, end.quiz.right, end.slide.mine], [true, false, 2]);
  closeAll(did, not);
  // 모두 답한 문제를 하다 말고 다녀왔으면, 다시 열자마자 정답이 나온다
  const s2 = await makeSession([{ type: 'quiz', question: '모두 답한 문제', config: { options: ['a', 'b'], correct: [0], seconds: 20 } }, { type: 'content', question: '끝', config: {} }]);
  const only = await player(s2.code, 907, '혼자');
  await cmd(s2.id, { type: 'next' });
  await phase(only, 'open');
  await only.answer(0);
  await cmd(s2.id, { type: 'goto', index: 1 }); // 정답이 저절로 공개되기 전에
  await cmd(s2.id, { type: 'prev' });
  only.msgs = [];
  assert.equal((await cmd(s2.id, { type: 'next' })).json.phase, 'ready');
  const back = await phase(only, 'result');
  assert.deepEqual([back.quiz.right, back.slide.mine], [true, 0]);
  closeAll(only);
}));

test('정답이 있는 투표형: 핀과 숫자도 공개하면 마감되고 맞고 틀림을 알려 준다', async () => {
  const img = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const im = await api('POST', '/api/images', img, { raw: true, headers: { 'content-type': 'image/png' } });
  const s = await makeSession([
    { type: 'pin', question: '어디?', config: { imageId: im.json.id, correct: { x: 0.5, y: 0.5, w: 0.3, h: 0.3 } } },
    { type: 'number', question: '몇?', config: { min: 0, max: 100, step: 1, correct: 50, margin: 5 } },
    { type: 'choice', question: '모두 고르기', config: { options: ['a', 'b', 'c'], multi: true, correct: [0, 2] } },
  ]);
  const ps = await Promise.all([911, 912].map((n, i) => player(s.code, n, '정답' + i)));
  const round = async (values) => {
    for (const [i, x] of values.entries()) assert.equal((await ps[i].answer(x)).type, 'ack');
    await cmd(s.id, { type: 'reveal' });
    const got = [];
    for (const p of ps) got.push((await p.next((m) => m.type === 'state' && m.slide.shown)).slide.right);
    await next(s.id);
    return got;
  };
  assert.deepEqual(await round([{ x: 0.6, y: 0.6 }, { x: 0.1, y: 0.1 }]), [true, false]);
  for (const p of ps) await p.slideIs('number');
  assert.deepEqual(await round([55, 56]), [true, false]);
  for (const p of ps) await p.slideIs('choice');
  assert.deepEqual(await round([[0, 2], [0]]), [true, false], '여러 개 고르기는 모두 맞아야 정답이다');
  closeAll(...ps);
});

test('투표형의 제한 시간: 처음 띄울 때 카운트다운이 시작되고, 다시 들어가면 시작하지 않는다', async () => {
  const s = await makeSession([{ type: 'choice', question: '30초', config: { options: ['a', 'b'], seconds: 30 } }, { type: 'choice', question: '제한 없음', config: { options: ['a', 'b'] } }]);
  let v = (await view(s.id)).json;
  assert.ok(v.deadline - v.now > 28000 && v.timerMs === 30000);
  v = await next(s.id);
  assert.equal(v.deadline, 0);
  v = (await cmd(s.id, { type: 'prev' })).json;
  assert.equal(v.deadline, 0);
  assert.equal((await cmd(s.id, { type: 'timer', seconds: 'NaN' })).status, 400);
  v = (await cmd(s.id, { type: 'timer', seconds: 1e12 })).json;
  assert.ok(v.timerMs <= 30 * 60 * 1000, '아무리 길어도 30분까지다');
  v = (await cmd(s.id, { type: 'reset' })).json;
  assert.ok(v.deadline - v.now > 28000 && v.timerMs === 30000, '응답을 지우고 다시 받으면 제한 시간도 처음부터');
});

test('끝난 발표의 코드로 들어오면 잘못된 코드가 아니라 끝났다고 알려 준다', async () => {
  const s = await makeSession([{ type: 'content', question: '끝', config: {} }]);
  await cmd(s.id, { type: 'end' });
  const r = await api('GET', `/api/play/${s.code}`, undefined, { cookie: false });
  assert.equal(r.status, 410);
  assert.deepEqual(r.json, { ended: true, title: '시험 발표', theme: 'paper', error: '이미 끝난 발표예요.' });
  assert.equal((await api('GET', `/api/play/${s.code}/state`, undefined, { headers: { 'x-device-token': tok(921) }, cookie: false })).status, 410);
  const ws = new WebSocket(wsBase + '/ws');
  const gone = await new Promise((resolve, reject) => {
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', code: s.code, token: tok(921) })));
    ws.on('message', (d) => resolve(JSON.parse(d)));
    ws.on('error', reject);
  });
  assert.deepEqual([gone.type, gone.ended, gone.title], ['gone', true, '시험 발표']);
  ws.close();
  assert.equal((await api('GET', '/api/play/000000', undefined, { cookie: false })).status, 404);
});

test('두 창에서 같은 자료를 고치면 덮어쓰지 않고 알려 준다', async () => {
  const { json: { id } } = await api('POST', '/api/presentations', { title: '두 창' });
  const mine = (await api('GET', `/api/presentations/${id}`)).json;
  const put = (title, base) => api('PUT', `/api/presentations/${id}`, { title, settings: mine.settings, slides: mine.slides, base });
  const a = await put('첫째 창', mine.updatedAt);
  assert.equal(a.status, 200);
  assert.ok(a.json.updatedAt > mine.updatedAt, '저장할 때마다 판이 오른다');
  const b = await put('둘째 창', mine.updatedAt);
  assert.equal(b.status, 409);
  assert.deepEqual([b.json.conflict, b.json.updatedAt], [true, a.json.updatedAt]);
  assert.equal((await api('GET', `/api/presentations/${id}`)).json.title, '첫째 창');
  assert.equal((await put('둘째 창', a.json.updatedAt)).status, 200);
  assert.equal((await put('그대로 저장', undefined)).status, 200, '판을 보내지 않으면 그대로 저장한다');
  // 편집 화면은 이 자료로 진행 중인 발표가 있는지도 안다
  assert.equal(mine.live, null);
  const { json: run } = await api('POST', `/api/presentations/${id}/sessions`, {});
  assert.equal(run.error, '1번 슬라이드(객관식): 질문을 입력해 주세요.\n1번 슬라이드(객관식): 보기를 2개 이상 입력해 주세요.');
  assert.deepEqual(run.problems.map((x) => [x.slide, x.type]), [[0, '객관식'], [0, '객관식']]);
  await api('PUT', `/api/presentations/${id}`, { title: '진행', settings: {}, slides: [{ type: 'content', question: '안내', config: {} }] });
  const { json: on } = await api('POST', `/api/presentations/${id}/sessions`, {});
  const live = (await api('GET', `/api/presentations/${id}`)).json.live;
  assert.deepEqual([live.id, live.code, live.joined], [on.id, on.code, 0]);
  await cmd(on.id, { type: 'end' });
});

test('초대 링크는 쓰기 전에 확인할 수 있고, 사용 기록에는 발표 제목이 붙는다', async () => {
  const { json: { token } } = await api('POST', '/api/admin/invites', {});
  const ask = (t) => api('GET', '/api/invite?invite=' + encodeURIComponent(t), undefined, { cookie: false });
  assert.equal((await ask(token)).status, 200);
  assert.equal((await ask('no-such-invite')).status, 403);
  assert.equal((await api('POST', '/api/signup', { invite: token, login: 'invited1', name: '초대', password: 'guest-pass-99' }, { cookie: false })).status, 200);
  assert.equal((await ask(token)).status, 403, '한 번 쓴 링크는 쓸 수 없다');
  const s = await makeSession([{ type: 'content', question: '기록', config: {} }]);
  await cmd(s.id, { type: 'end' });
  const live = (await api('GET', '/api/admin/overview')).json.audit;
  assert.equal(live.find((a) => a.action === 'session.end' && a.detail === s.id).title, '시험 발표');
  await api('DELETE', `/api/sessions/${s.id}`);
  const gone = (await api('GET', '/api/admin/overview')).json.audit;
  assert.equal(gone.find((a) => a.action === 'session.delete' && a.detail.startsWith(s.id)).title, '시험 발표');
});

test('읽을 수 없는 주소와 이상한 머리글에도 서버는 꺼지지 않는다', async () => {
  const net = require('node:net');
  const { port } = new URL(base);
  const raw = (lines) => new Promise((resolve) => {
    let got = '';
    const c = net.connect(Number(port), '127.0.0.1', () => c.write(lines.join('\r\n') + '\r\n\r\n'));
    c.on('data', (d) => (got += d));
    c.on('error', () => resolve(got));
    c.on('close', () => resolve(got));
  });
  const up = ['Connection: Upgrade', 'Upgrade: websocket', 'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=='];
  for (const path of ['//', '/%zz', '/ws%', '//ws']) assert.equal(await raw([`GET ${path} HTTP/1.1`, 'Host: x', ...up]), '', `${path}: 연결만 끊는다`);
  for (const path of ['//', '/%zz', '/ws%']) {
    assert.match(await raw([`GET ${path} HTTP/1.1`, 'Host: x', 'Connection: close']), /^HTTP\/1\.1 404/, `${path}: 없는 화면`);
  }
  const odd = await raw(['GET / HTTP/1.1', "Host: a; script-src *", 'Connection: close']);
  assert.doesNotMatch(odd, /script-src \*/, 'Host 머리글로 보안 정책을 덧붙일 수 없다');
  assert.equal((await fetch(base + '/')).status, 200, '서버는 살아 있다');
});

test('대기실: 화면을 먼저 연 사람이 아니라 방금 이름을 정한 사람이 마지막이고, 이름을 바꿔도 자리는 그대로다', async () => {
  const s = await makeSession([{ type: 'content', question: '안내', config: {} }], {}, false);
  const first = await player(s.code, 940); // 화면만 열어 둔 사람
  const second = await player(s.code, 941);
  await second.profile('둘째로 연 사람');
  await first.profile('먼저 연 사람');
  const names = async () => (await view(s.id)).json.people.map((p) => p[0]);
  assert.deepEqual(await names(), ['둘째로 연 사람', '먼저 연 사람'], '큰 화면은 마지막 사람을 "들어왔어요"로 알린다');
  await second.profile('이름을 바꾼 사람');
  assert.deepEqual(await names(), ['이름을 바꾼 사람', '먼저 연 사람']);
  await cmd(s.id, { type: 'end' });
  closeAll(first, second);
});

test('보고 있던 장면이 이미 넘어갔으면 다음·뒤로·정답 공개를 흘려보낸다', async () => {
  const s = await makeSession([
    { type: 'content', question: '하나', config: {} },
    { type: 'quiz', question: '둘', config: { options: ['a', 'b'], correct: [0] } },
    { type: 'content', question: '셋', config: {} },
  ], {}, false);
  // 화면(stage.js, remote.js)의 spot()과 같은 글이다
  const spot = (v) => `${v.started}|${v.index}|${v.slide && v.slide.type === 'quiz' ? v.phase : ''}`;
  const lobby = (await view(s.id)).json;
  let v = (await cmd(s.id, { type: 'next', from: spot(lobby) })).json;
  assert.deepEqual([v.started, v.index], [true, 0]);
  const again = await cmd(s.id, { type: 'next', from: spot(lobby) }); // 답이 늦어 한 번 더 누른 경우
  assert.equal(again.status, 200);
  assert.deepEqual([again.json.index, again.json.v, again.json.late], [0, v.v, true], '넘어가지 않고 지금 장면을 돌려주며, 지나간 장면의 것이라 하지 않았다고 답한다');
  assert.equal(v.late, false, '한 것은 했다고 답한다');
  const one = spot(v);
  v = (await cmd(s.id, { type: 'next', from: one })).json;
  assert.deepEqual([v.index, v.phase], [1, 'wait']);
  const wait = spot(v);
  v = (await cmd(s.id, { type: 'reveal', from: wait })).json;
  assert.equal(v.phase, 'open');
  assert.equal((await cmd(s.id, { type: 'reveal', from: wait })).json.phase, 'open', '시작을 두 번 눌러도 정답까지 공개되지 않는다');
  const open = spot(v);
  v = (await cmd(s.id, { type: 'reveal', from: open })).json;
  assert.equal(v.phase, 'result');
  assert.equal((await cmd(s.id, { type: 'next', from: open })).json.phase, 'result', '정답이 막 공개됐으면 순위로 건너뛰지 않는다');
  assert.equal((await cmd(s.id, { type: 'prev', from: open })).json.index, 1);
  v = (await cmd(s.id, { type: 'next', from: spot(v) })).json;
  assert.equal(v.phase, 'board', '지금 장면에서 누른 것은 그대로 듣는다');
  v = (await cmd(s.id, { type: 'next', from: spot(v) })).json;
  assert.equal(v.index, 2);
  assert.equal((await cmd(s.id, { type: 'prev' })).json.index, 1, 'from을 보내지 않으면 예전처럼 움직인다');
  await cmd(s.id, { type: 'end' });
});

test('PC와 리모컨을 함께 쓸 때: 보던 슬라이드가 아니면 지우기·마감·가리기·타이머가 다른 슬라이드에 닿지 않는다', async () => {
  const s = await makeSession([
    { type: 'wordcloud', question: '하나', config: { maxWords: 1 } },
    { type: 'wordcloud', question: '둘', config: { maxWords: 1 } },
  ]);
  const a = await player(s.code, 61, '가나');
  const first = (await view(s.id)).json.slide.id; // 첫 슬라이드에서 "응답을 지울까요?"를 띄워 두었다
  await next(s.id); // 그사이 리모컨으로 넘겼고
  await a.next((m) => m.type === 'state' && m.slide && m.slide.question === '둘');
  assert.equal((await a.answer(['신뢰'])).type, 'ack'); // 둘째 슬라이드에 응답이 들어왔다
  const before = (await view(s.id, '', true)).json;
  for (const c of [{ type: 'reset' }, { type: 'hide', on: true }, { type: 'close', on: true }, { type: 'timer', seconds: 30 }, { type: 'hideWord', word: '신뢰' }]) {
    const r = await cmd(s.id, { ...c, slide: first });
    assert.equal(r.status, 200, c.type);
    assert.deepEqual([r.json.answered, r.json.hidden, r.json.closed, r.json.deadline, r.json.index, r.json.late], [1, false, false, 0, 1, true], c.type);
  }
  const after = (await view(s.id, '', true)).json;
  assert.deepEqual([after.v, after.tally.words.length], [before.v, 1], '아무것도 바뀌지 않았다');
  const here = after.slide.id;
  assert.equal((await cmd(s.id, { type: 'hide', on: true, slide: here })).json.hidden, true, '보던 슬라이드라면 그대로 듣는다');
  assert.equal((await cmd(s.id, { type: 'reset', slide: here })).json.answered, 0);
  await cmd(s.id, { type: 'end' });
  closeAll(a);
});

test('답이 오는 길에 끊겨 다시 보낸 조작은 두 번 하지 않는다', async () => {
  const s = await makeSession([{ type: 'choice', question: '하나', config: { options: ['a', 'b'] } }, { type: 'content', question: '둘', config: {} }, { type: 'content', question: '셋', config: {} }]);
  const a = await player(s.code, 62, '가나');
  await a.answer([0]);
  assert.equal((await cmd(s.id, { type: 'reset', once: 'x1' })).json.answered, 0);
  await a.answer([1]); // 지운 뒤에 새로 받은 응답
  assert.equal((await cmd(s.id, { type: 'reset', once: 'x1' })).json.answered, 1, '같은 번호의 지우기가 또 와도 새 응답은 남는다');
  const t1 = (await cmd(s.id, { type: 'timer', seconds: 60, once: 'x2' })).json.deadline;
  assert.equal((await cmd(s.id, { type: 'timer', seconds: 60, once: 'x2' })).json.deadline, t1, '시간을 두 번 더하지 않는다');
  assert.ok((await cmd(s.id, { type: 'timer', seconds: 60, once: 'x3' })).json.deadline > t1 + 50000);
  assert.equal((await cmd(s.id, { type: 'next', once: 'x4' })).json.index, 1);
  assert.equal((await cmd(s.id, { type: 'next', once: 'x4' })).json.index, 1);
  const spot = 'true|1|';
  await cmd(s.id, { type: 'next' }); // 못 가고 있던 사이 다른 기기로 넘겼다
  assert.equal((await cmd(s.id, { type: 'goto', index: 0, from: spot, once: 'x5' })).json.index, 2, '목록에서 고른 이동이 뒤늦게 닿아도 도로 끌고 가지 않는다');
  // 같은 번호로 다시 물으면 처음과 같은 답이다: 이미 한 것을 "하지 않았어요"라고 말하거나, 하지 않은 것을 했다고 말하지 않는다
  const last = (await cmd(s.id, { type: 'goto', index: 0 })).json;
  const wipe = { type: 'reset', slide: last.slide.id, once: 'x6' };
  assert.equal((await cmd(s.id, wipe)).json.late, false);
  await cmd(s.id, { type: 'next' });
  assert.equal((await cmd(s.id, wipe)).json.late, false, '지운 뒤에 슬라이드가 넘어갔어도, 지우기는 이미 했다');
  assert.equal((await cmd(s.id, { ...wipe, once: 'x7' })).json.late, true);
  await cmd(s.id, { type: 'goto', index: 0 });
  assert.equal((await cmd(s.id, { ...wipe, once: 'x7' })).json.late, true, '하지 않은 것은 슬라이드가 돌아와도 하지 않는다');
  await cmd(s.id, { type: 'end' });
  closeAll(a);
});

test('대기실에서 누른 결과 가리기는 첫 질문의 결과를 가리지 않는다', async () => {
  const s = await makeSession([{ type: 'choice', question: '하나', config: { options: ['a', 'b'] } }], {}, false);
  assert.equal((await cmd(s.id, { type: 'hide', on: true })).json.hidden, false);
  assert.equal((await next(s.id)).hidden, false);
  assert.equal((await cmd(s.id, { type: 'hide', on: true })).json.hidden, true, '시작한 뒤에는 듣는다');
  await cmd(s.id, { type: 'end' });
});

test('정답을 공개하지 않고 건너뛴 문제는 결과 화면과 내려받은 파일의 점수에도 들지 않는다', async () => {
  const quiz = (question) => ({ type: 'quiz', question, config: { options: ['a', 'b'], correct: [0], seconds: 60 } });
  const s = await makeSession([quiz('하나'), quiz('둘'), quiz('셋')]);
  const a = await player(s.code, 63, '가나');
  const b = await player(s.code, 64, '다라');
  const play = async (question, reveal) => {
    await cmd(s.id, { type: 'reveal' });
    await a.next((m) => m.type === 'state' && m.slide && m.slide.question === question && m.slide.phase === 'open');
    assert.equal((await a.answer(0)).type, 'ack');
    if (reveal) await cmd(s.id, { type: 'reveal' }); // 둘째 사람은 답하지 않았다
  };
  await play('하나', true);
  await cmd(s.id, { type: 'goto', index: 1 });
  await play('둘', false);
  await cmd(s.id, { type: 'goto', index: 2 }); // 답을 받다가 정답 없이 넘겼다
  await play('셋', true);
  await cmd(s.id, { type: 'end' });
  const r = (await api('GET', `/api/sessions/${s.id}/results`)).json;
  assert.deepEqual([r.quizzes, r.slides.length, r.board[0].name], [2, 3, '가나']);
  const rows = (await api('GET', `/api/sessions/${s.id}/export?kind=raw`)).text.replace(/^\ufeff/, '').trim().split('\r\n').slice(1).map((l) => l.split(','));
  const points = rows.map((x) => x[6]);
  assert.deepEqual([points.length, points[1]], [3, ''], '건너뛴 문제의 응답은 남지만 점수는 비어 있다');
  assert.equal(points.reduce((n, x) => n + Number(x), 0), r.board[0].score, '응답 목록의 점수를 더하면 순위의 점수와 같다');
  const sum = (await api('GET', `/api/sessions/${s.id}/export?kind=summary`)).text;
  assert.match(sum, /\r\n,다라,0(\r\n|$)/, '점수가 없는 사람에게는 순위를 적지 않는다');
  closeAll(a, b);
});

test('휴대폰이 다시 보낸 답·질문·공감은 한 번만 담고, 그사이 닫혔어도 이미 받은 것은 받았다고 답한다', async () => {
  const s = await makeSession([
    { type: 'open', question: '의견', config: { multi: true, vote: true, votes: 2 } },
    { type: 'quiz', question: '수도는?', config: { mode: 'select', options: ['서울', '부산'], correct: [0], seconds: 20 } },
    { type: 'wordcloud', question: '단어', config: { maxWords: 5, multi: true } },
    { type: 'content', question: '끝', config: {} },
  ], { qna: 'all' });
  const a = await player(s.code, 64, '다시보냄');
  const b = await player(s.code, 65, '옆사람');
  const say = async (p, value, once, slideId) => { p.send({ t: 'answer', slideId: slideId || p.state.slide.id, value, once }); return p.next((m) => m.type === 'ack' || m.type === 'error'); };
  const first = a.state.slide.id;
  await say(a, '회의가 너무 길어요', 'k1');
  assert.deepEqual((await say(a, '회의가 너무 길어요', 'k1')).mine, ['회의가 너무 길어요'], '같은 번호가 또 와도 하나다');
  assert.equal((await say(a, '회의가 너무 길어요', 'k2')).mine.length, 2, '번호가 다르면 사람이 한 번 더 보낸 것이다');
  // 같은 것을 HTTPS로 다시 보내도 같다(소켓이 끊겨 길을 바꾼 휴대폰)
  const h = { headers: { 'x-device-token': tok(64) }, cookie: false };
  const post = (path, body) => api('POST', `/api/play/${s.code}${path}`, body, h);
  assert.equal((await post('/answer', { slideId: first, value: '회의가 너무 길어요', once: 'k2' })).json.mine.length, 2);

  // 의견에 준 공감: 켜라는 말이 두 번 와도 도로 꺼지지 않는다
  await cmd(s.id, { type: 'reveal', on: true });
  await a.next((m) => m.type === 'state' && m.slide.voting === 1);
  const entry = a.state.slide.entries.find((e) => !e.mine) || a.state.slide.entries[0];
  const heart = async (p, on) => { p.send({ t: 'vote', slideId: first, id: entry.id, on }); await p.next((m) => m.type === 'state'); return p.state.slide.entries.find((e) => e.id === entry.id).voted; };
  await b.next((m) => m.type === 'state' && m.slide.voting === 1);
  assert.deepEqual([await heart(b, true), await heart(b, true), await heart(b, false), await heart(b, false)], [true, true, false, false]);
  assert.deepEqual([await heart(b), await heart(b)], [true, false], '적어 보내지 않은 예전 화면에서는 누를 때마다 뒤집힌다');

  // 질문
  const ask = (text, once) => a.send({ t: 'qna', action: 'ask', text, once });
  ask('휴가는 언제인가요?', 'q1');
  assert.equal((await a.next((m) => m.type === 'ack' && m.for === 'qna')).once, 'q1');
  ask('휴가는 언제인가요?', 'q1');
  await a.next((m) => m.type === 'ack' && m.for === 'qna');
  assert.equal((await post('/qna', { action: 'ask', text: '휴가는 언제인가요?', once: 'q1' })).json.qna.length, 1);
  await cmd(s.id, { type: 'qnaClose', on: true });
  assert.equal((await post('/qna', { action: 'ask', text: '휴가는 언제인가요?', once: 'q1' })).status, 200, '닫히기 전에 받은 질문은 받았다고 답한다');
  assert.equal((await post('/qna', { action: 'ask', text: '늦은 질문', once: 'q2' })).status, 409);
  await cmd(s.id, { type: 'qnaClose', on: false });
  const q = (await view(s.id)).json.qna[0];
  const up = async (on) => { b.send({ t: 'qna', action: 'vote', id: q.id, on }); await b.next((m) => m.type === 'state'); return b.state.qna[0].votes; };
  b.msgs.length = 0;
  assert.deepEqual([await up(true), await up(true), await up(false)], [1, 1, 0]);

  // 퀴즈: 먼저 닿은 답이 있으면 다시 보낸 것은 받았다고 하고, 새로 고른 것은 받지 않는다
  await next(s.id);
  await next(s.id);
  await a.next((m) => m.type === 'state' && m.slide.type === 'quiz' && m.slide.open);
  const quiz = a.state.slide.id;
  a.msgs.length = 0;
  assert.equal((await say(a, 0, 'z1')).mine, 0);
  assert.deepEqual(await say(a, 0, 'z1').then((m) => [m.type, m.mine]), ['ack', 0]);
  const no = await say(a, 1, 'z2');
  assert.deepEqual([no.type, no.for, no.slideId, no.once, no.status], ['error', 'answer', quiz, 'z2', 409], '무엇을 받지 않았는지 적어 보낸다');
  await cmd(s.id, { type: 'reveal' });
  assert.equal((await say(a, 0, 'z1', quiz)).type, 'ack', '정답이 나온 뒤에 다시 와도 받은 것은 받은 것이다');
  await cmd(s.id, { type: 'goto', index: 2 });
  assert.equal((await say(a, 0, 'z1', quiz)).type, 'ack', '다음 슬라이드로 넘어갔어도 같다');
  assert.equal((await say(b, 0, 'z9', quiz)).type, 'error');

  // 워드클라우드: 담지 못한 단어를 잘 받았다고 하지 않는다
  await a.slideIs('wordcloud');
  a.msgs.length = 0;
  let got = [];
  for (let i = 0; got.length < 30; i++) got = (await say(a, Array.from({ length: 5 }, (_, k) => `말${i}${k}`), 'w' + i)).mine;
  const over = await say(a, ['더하기'], 'w99');
  assert.deepEqual([over.type, over.status], ['error', 429]);
  await cmd(s.id, { type: 'end' });
  closeAll(a, b);
});

test('각자 넘기는 발표: 발표자가 어디에 있든 Q&A 슬라이드에서 질문하고, 그 슬라이드를 닫으면 받지 않는다', async () => {
  const s = await makeSession([{ type: 'choice', question: '하나', config: { options: ['a', 'b'] } }, { type: 'qna', question: '무엇이든', config: {} }, { type: 'content', question: '끝', config: {} }], { pace: 'audience', qna: 'slide' });
  const a = await player(s.code, 66, '질문자');
  const ask = async (text) => { a.msgs.length = 0; a.send({ t: 'qna', action: 'ask', text }); return (await a.next((m) => m.type === 'ack' || m.type === 'error')).type; };
  const deck = () => a.state.deck[1].open;
  assert.deepEqual([deck(), a.state.qnaOpen, a.state.qnaAll], [true, true, false], '질문 단추는 모든 슬라이드에서 받을 때만 둔다');
  assert.equal(await ask('발표자는 첫 슬라이드에 있어요'), 'ack');
  let v = (await view(s.id)).json;
  assert.deepEqual([v.index, v.qnaCount], [0, 1], '발표자는 다른 슬라이드에서도 질문이 온 것을 안다');
  await next(s.id);
  v = (await cmd(s.id, { type: 'close', on: true })).json;
  assert.deepEqual([v.closed, v.qnaOpen], [true, false]);
  await next(s.id);
  await a.next((m) => m.type === 'state' && !m.deck[1].open);
  assert.equal(await ask('닫은 뒤'), 'error');
  assert.equal(a.state.qna.length, 1, '받은 질문은 그대로 보인다');
  await cmd(s.id, { type: 'goto', index: 1 });
  await cmd(s.id, { type: 'close', on: false });
  await cmd(s.id, { type: 'goto', index: 0 });
  assert.equal(await ask('다시 연 뒤'), 'ack');
  await cmd(s.id, { type: 'end' });
  closeAll(a);
  // 발표자가 넘기는 발표에서는 Q&A 슬라이드를 띄운 동안만 받는다
  const p = await makeSession([{ type: 'choice', question: '하나', config: { options: ['a', 'b'] } }, { type: 'qna', question: '무엇이든', config: {} }], { qna: 'slide' });
  const b = await player(p.code, 67, '질문자');
  assert.equal(b.state.qna, undefined);
  b.send({ t: 'qna', action: 'ask', text: '아직' });
  assert.equal((await b.next((m) => m.type === 'error')).for, 'qna');
  await next(p.id);
  await b.next((m) => m.type === 'state' && m.slide.type === 'qna');
  assert.deepEqual([b.state.slide.open, b.state.qnaOpen], [true, true]);
  await cmd(p.id, { type: 'end' });
  closeAll(b);
});

test('가려 둔 결과는 정답을 공개하거나 공감 투표를 시작하면 다시 보인다', async () => {
  const s = await makeSession([
    { type: 'choice', question: '고르기', config: { options: ['a', 'b'], correct: [0], hasCorrect: true } },
    { type: 'open', question: '의견', config: { vote: true } },
  ]);
  const a = await player(s.code, 68, '답한이');
  await a.answer([1]);
  for (const act of [{ type: 'hide', on: true }, { type: 'hide', on: true }]) assert.equal((await cmd(s.id, act)).json.hidden, true, '두 기기에서 함께 눌러도 한 번이다');
  let v = (await cmd(s.id, { type: 'reveal', on: true })).json;
  assert.deepEqual([v.shown, v.hidden, v.tally.counts], [true, false, [0, 1]]);
  v = (await cmd(s.id, { type: 'reveal', on: true })).json;
  assert.equal(v.shown, true, '정답 공개를 두 기기에서 함께 눌러도 도로 가려지지 않는다');
  await next(s.id);
  await a.next((m) => m.type === 'state' && m.slide && m.slide.question === '의견');
  await a.answer('회의를 줄여요');
  await cmd(s.id, { type: 'hide', on: true });
  v = (await cmd(s.id, { type: 'reveal', on: true })).json;
  assert.deepEqual([v.voting, v.hidden], [1, false], '휴대폰에서 고르는 의견을 큰 화면에서도 읽을 수 있다');
  v = (await cmd(s.id, { type: 'reveal', on: true })).json;
  assert.equal(v.voting, 1, '막 시작한 투표가 바로 끝나지 않는다');
  await cmd(s.id, { type: 'end' });
  closeAll(a);
  // 각자 넘기는 발표: 가린 채 시작하는 슬라이드는 발표자가 아직 가지 않았어도 휴대폰에 결과가 새지 않는다
  const q = await makeSession([{ type: 'choice', question: '하나', config: { options: ['a', 'b'] } }, { type: 'choice', question: '둘', config: { options: ['a', 'b'], hideStart: true } }], { pace: 'audience', deviceResults: true });
  const b = await player(q.code, 69, '앞서감');
  await b.answer([0], b.state.deck[0].id);
  await b.answer([0], b.state.deck[1].id);
  const now = (await api('GET', `/api/play/${q.code}/state`, undefined, { headers: { 'x-device-token': tok(69) }, cookie: false })).json;
  assert.deepEqual([!!now.deck[0].tally, !!now.deck[1].tally], [true, false]);
  await cmd(q.id, { type: 'end' });
  closeAll(b);
});

test('크게 띄운 질문은 퀴즈가 시작되거나 정답·순위가 나오면 내려간다', async () => {
  const s = await makeSession([{ type: 'quiz', question: '하나', config: { options: ['a', 'b'], correct: [0] } }, { type: 'choice', question: '둘', config: { options: ['a', 'b'], correct: [0], hasCorrect: true } }], { qna: 'all', quizBoard: 'each' });
  const a = await player(s.code, 63, '가나');
  a.send({ t: 'qna', action: 'ask', text: '점심은 몇 시인가요?' });
  await a.next((m) => m.type === 'state' && m.qna && m.qna.length === 1);
  const id = (await view(s.id)).json.qna[0].id;
  const big = async () => assert.equal((await cmd(s.id, { type: 'qna', id, action: 'highlight', on: true })).json.highlight, id);
  for (const phase of ['open', 'result', 'board']) {
    await big();
    await big(); // 두 기기에서 함께 눌러도 꺼지지 않는다
    const v = await next(s.id);
    assert.deepEqual([v.phase, v.highlight], [phase, null], phase);
  }
  await next(s.id);
  await big();
  const v = (await cmd(s.id, { type: 'reveal', on: true })).json;
  assert.deepEqual([v.shown, v.highlight], [true, null], '정답이 크게 띄운 질문 뒤에서 나오지 않는다');
  await big();
  assert.equal((await cmd(s.id, { type: 'qna', id, action: 'highlight', on: false })).json.highlight, null);
  await cmd(s.id, { type: 'end' });
  closeAll(a);
});

test('퀴즈: 순위표의 오르내림은 보이는 몇 줄이 아니라 모든 사람을 놓고 매기고, 지난 문제로 돌아오면 그 문제의 점수를 보여 준다', async () => {
  const quiz = (question) => ({ type: 'quiz', question, config: { options: ['a', 'b'], correct: [0], seconds: 20, scoring: 'flat' } });
  const s = await makeSession([quiz('하나'), quiz('둘'), quiz('셋')]);
  const names = Array.from({ length: 12 }, (_, i) => `사람${String(i + 1).padStart(2, '0')}`);
  const ps = await Promise.all(names.map((n, i) => player(s.code, 840 + i, n)));
  const live = app.mgr.live.get(s.id);
  const pidOf = new Map([...live.participants.values()].map((p) => [p.nickname, p.id]));
  // right에 적힌 사람이 그 순서대로 빨리 맞히고 나머지는 틀린다. 순위표까지 넘긴 화면을 돌려준다
  const play = async (index, right) => {
    await cmd(s.id, { type: 'reveal' });
    await Promise.all(ps.map((p) => p.next((m) => m.type === 'state' && m.phase === 'open' && m.index === index)));
    const acks = await Promise.all(ps.map((p, i) => p.answer(right.includes(i) ? 0 : 1)));
    assert.ok(acks.every((a) => a.type === 'ack'));
    await ps[0].next((m) => m.type === 'state' && m.phase === 'result' && m.index === index);
    right.forEach((who, k) => (live.bucket(live.slide.id).get(pidOf.get(names[who])).value.ms = 1000 + k * 100)); // 걸린 시간을 정해 둔다
    live.boardCache = null;
    return next(s.id);
  };
  let v = await play(0, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(v.phase, 'board');
  assert.ok(v.board.every((r) => r.was === undefined), '첫 문제에서는 오르내림이 없다');
  await next(s.id); // 둘째 문제
  v = await play(1, [8, 7, 6]); // 9위였던 사람(8)과 8위(7), 7위(6)만 맞힌다
  // 7과 6은 걸린 시간의 합이 같아서(1700+1100, 1600+1200) 공동 1위, 8은 한 문제를 가장 빨리 맞혀서 1000점 가운데 첫째와 같다(1000ms)
  assert.deepEqual(v.board.slice(0, 5).map((r) => [r.name, r.rank, r.was, r.gain]), [
    ['사람07', 1, 7, 1000], ['사람08', 1, 8, 1000], ['사람01', 3, 1, 0], ['사람09', 3, 9, 1000], ['사람02', 5, 2, 0],
  ]);
  v = (await cmd(s.id, { type: 'prev' })).json; // 첫 문제로 돌아왔다
  assert.deepEqual([v.index, v.phase], [0, 'result']);
  v = await next(s.id);
  assert.equal(v.phase, 'board');
  const row = (name) => v.board.find((r) => r.name === name);
  assert.deepEqual([row('사람01').gain, row('사람09').gain], [1000, 0], '화면에 뜬 문제에서 얻은 점수다');
  assert.equal(row('사람01').was, undefined, '지난 문제의 순위표에서는 오르내림을 말하지 않는다');
  const me = ps[8].state;
  assert.equal(me.quiz.got, 0, '휴대폰의 "이번 문제"와 같다');
  await cmd(s.id, { type: 'end' });
  closeAll(...ps);
});

test('퀴즈: 하다 말고 건너뛴 문제는 요약에도 세지 않고, 끝난 뒤의 순위는 서버가 알려 준다', async () => {
  const quiz = (question) => ({ type: 'quiz', question, config: { options: ['a', 'b'], correct: [0], seconds: 20, scoring: 'flat' } });
  const s = await makeSession([quiz('하나'), quiz('둘'), quiz('셋')]);
  const [a, b, c] = await Promise.all([[871, '가나'], [872, '다라'], [873, '마바']].map(([n, name]) => player(s.code, n, name)));
  const open = async (index) => {
    await cmd(s.id, { type: 'reveal' });
    await a.next((m) => m.type === 'state' && m.phase === 'open' && m.index === index);
  };
  await open(0);
  assert.equal((await a.answer(0)).type, 'ack'); // 혼자 맞혔다
  await next(s.id); // 정답 공개
  await cmd(s.id, { type: 'goto', index: 1 });
  await open(1);
  assert.equal((await a.answer(0)).type, 'ack'); // 이 문제도 맞혔지만 정답을 공개하지 않고 건너뛴다
  await cmd(s.id, { type: 'goto', index: 2 });
  b.ws.close(); // 마지막 문제 때 자리를 비웠다
  await open(2);
  assert.equal((await c.answer(0)).type, 'ack');
  await next(s.id);
  let v = (await view(s.id)).json;
  assert.equal(v.phase, 'result');
  v = await next(s.id);
  assert.deepEqual([v.final, v.quizzes], [true, 2], '점수에 들어간 문제만 센다');
  const st = await a.next((m) => m.type === 'state' && m.quiz && m.quiz.final);
  assert.deepEqual([st.quiz.quizzes, st.quiz.rights, st.quiz.best, st.quiz.total], [2, 1, 1000, 1000]);
  assert.ok(st.quiz.age >= 0 && st.quiz.age < 2000, '순위표가 막 나왔다: 큰 화면이 1위를 부를 때까지 휴대폰이 기다린다');
  await cmd(s.id, { type: 'end' });
  const done = await a.next((m) => m.type === 'state' && m.status === 'ended');
  assert.deepEqual([done.score.total, done.score.players, done.score.rank > 0], [1000, 3, true]);
  const back = await player(s.code, 872, '다라'); // 끝난 뒤에 다시 연 휴대폰
  assert.deepEqual(back.state.score, { total: 0, rank: 0, players: 3 }, '점수가 없으면 순위도 없다');
  closeAll(a, b, c, back);
});

test('목록에서 지금 슬라이드를 다시 골라도 받던 답과 남은 시간은 그대로다', async () => {
  const s = await makeSession([
    { type: 'choice', question: '하나', config: { options: ['a', 'b'], seconds: 60 } },
    { type: 'quiz', question: '둘', config: { options: ['a', 'b'], correct: [0], seconds: 20 } },
  ]);
  const go = async (index) => (await cmd(s.id, { type: 'goto', index })).json;
  let v = (await view(s.id)).json;
  const until = v.deadline;
  assert.ok(until > Date.now());
  assert.equal((await go(0)).deadline, until, '제한 시간이 있는 투표');
  await next(s.id);
  v = await next(s.id);
  assert.equal(v.phase, 'open');
  const again = await go(1);
  assert.deepEqual([again.phase, again.deadline], ['open', v.deadline], '답을 받고 있는 퀴즈');
  await next(s.id);
  v = await next(s.id);
  assert.equal(v.phase, 'board');
  assert.equal((await go(1)).phase, 'result', '순위표에서는 정답 장면으로 돌아간다');
  assert.equal((await cmd(s.id, { type: 'goto', index: 9 })).status, 400);
  await cmd(s.id, { type: 'end' });
  const fresh = await makeSession([{ type: 'choice', question: '하나', config: { options: ['a', 'b'] } }], {}, false);
  assert.equal((await cmd(fresh.id, { type: 'goto', index: 0 })).json.started, true, '대기실에서는 첫 슬라이드를 골라 시작한다');
  await cmd(fresh.id, { type: 'end' });
});

test('퀴즈: 마지막 문제인지, 정답이 나온 뒤에 들어온 사람인지 휴대폰이 안다', async () => {
  const quiz = (question) => ({ type: 'quiz', question, config: { options: ['a', 'b'], correct: [0], seconds: 60 } });
  const s = await makeSession([quiz('하나'), quiz('둘')], {}, false);
  const a = await player(s.code, 950, '일찍 온 사람');
  const early = await player(s.code, 951, '답하지 않은 사람');
  const open = async () => { for (let i = 0; i < 5 && (await view(s.id)).json.phase !== 'open'; i++) await next(s.id); };
  await open();
  await a.next((m) => m.type === 'state' && m.phase === 'open');
  await a.answer(0);
  await cmd(s.id, { type: 'reveal' });
  const ra = await a.next((m) => m.type === 'state' && m.phase === 'result');
  assert.deepEqual([ra.quiz.last, ra.quiz.late], [false, false]);
  const re = await early.next((m) => m.type === 'state' && m.phase === 'result');
  assert.deepEqual([re.quiz.answered, re.quiz.late], [false, false], '보고도 답하지 않은 사람은 시간 초과다');
  await sleep(5);
  const late = await player(s.code, 952, '늦게 온 사람');
  assert.deepEqual([late.state.phase, late.state.quiz.answered, late.state.quiz.late], ['result', false, true]);
  await open();
  const q2 = await late.next((m) => m.type === 'state' && m.phase === 'open');
  await late.answer(0, q2.slide.id);
  await cmd(s.id, { type: 'reveal' });
  const rl = await late.next((m) => m.type === 'state' && m.phase === 'result' && m.slide.id === q2.slide.id);
  assert.deepEqual([rl.quiz.last, rl.quiz.late, rl.quiz.right], [true, false, true]);
  await cmd(s.id, { type: 'end' });
  closeAll(a, early, late);
});

test('더 받을 것이 없는 장면에서는 카운트다운을 시작하지 않는다', async () => {
  const s = await makeSession([
    { type: 'open', question: '의견', config: { vote: true, votes: 1 } },
    { type: 'choice', question: '정답 있는 투표', config: { options: ['a', 'b'], correct: [0] } },
  ]);
  const p = await player(s.code, 955, '한 사람');
  await p.answer('좋아요');
  assert.equal((await cmd(s.id, { type: 'reveal' })).json.voting, 1);
  assert.ok((await cmd(s.id, { type: 'timer', seconds: 30 })).json.deadline > 0, '공감 투표를 받는 동안에는 셀 수 있다');
  assert.equal((await cmd(s.id, { type: 'reveal' })).json.voting, 2);
  assert.equal((await cmd(s.id, { type: 'timer', seconds: 30 })).json.deadline, 0, '공감 투표를 마감한 뒤');
  await cmd(s.id, { type: 'goto', index: 1 });
  assert.ok((await cmd(s.id, { type: 'timer', seconds: 30 })).json.deadline > 0);
  assert.equal((await cmd(s.id, { type: 'timer', seconds: 0 })).json.deadline, 0);
  assert.deepEqual((await cmd(s.id, { type: 'reveal' })).json.tally.correct, [0], '정답을 공개했다');
  assert.equal((await cmd(s.id, { type: 'timer', seconds: 30 })).json.deadline, 0, '정답을 공개한 뒤');
  await cmd(s.id, { type: 'end' });
  closeAll(p);
});

test('잊힌 진행만 끝낸다: 전날 열어 둔 발표는 한창일 때 끝나지 않는다', () => other({}, async (a) => {
  const fs = require('node:fs');
  const { runMaintenance } = require('../server/maintenance');
  const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'livepoll-test-')); // 백업이 놓이는 곳
  const s = await makeSession([{ type: 'content', question: '안내', config: {} }], {}, false);
  const live = a.mgr.byCode.get(s.code);
  const day = 86400000;
  live.startedAt -= 3 * day; // 사흘 전에 열어 두었고
  live.lastActive -= 3 * day;
  runMaintenance(a.db, a.mgr, dir);
  assert.equal(live.status, 'live');
  await cmd(s.id, { type: 'next' });
  assert.ok(Date.now() - live.lastActive < 5000, '조작하면 마지막 움직임이 바뀐다');
  live.lastActive = Date.now() - 15 * day; // 2주 넘게 아무 일이 없었으면 잊힌 것이다
  runMaintenance(a.db, a.mgr, dir);
  assert.equal(live.status, 'ended');
  fs.rmSync(dir, { recursive: true, force: true });
}));

test('참가 코드: 같은 틀린 코드는 몇 명이 눌러도 한 번만 세고, 하나씩 찍어 보면 막힌다', () => other({}, async () => {
  const s = await makeSession([{ type: 'content', question: '안내', config: {} }]);
  const ask = (c) => api('GET', `/api/play/${c}`, undefined, { cookie: false }).then((r) => r.status);
  const wrong = (n) => String((Number(s.code) + 1 + n) % 1000000).padStart(6, '0');
  for (let i = 0; i < 150; i++) assert.equal(await ask(wrong(0)), 404); // 지난주 코드를 사무실의 150명이 누른다
  assert.equal(await ask('12345'), 404, '여섯 자리가 아니면 세지 않는다');
  assert.equal(await ask(s.code), 200, '오늘 코드는 열린다');
  const seen = [];
  for (let i = 1; i <= 101; i++) seen.push(await ask(wrong(i)));
  assert.equal(seen.filter((x) => x === 404).length, 99, '서로 다른 코드 100개까지');
  assert.deepEqual(seen.slice(-2), [429, 429]);
  assert.equal(await ask(s.code), 429, '찍어 보던 곳에서는 맞는 코드인지도 알려 주지 않는다');
}));

test('같은 창이 다시 보낸 저장은 충돌로 보지 않는다', async () => {
  const { json: { id } } = await api('POST', '/api/presentations', { title: '끊긴 저장' });
  const mine = (await api('GET', `/api/presentations/${id}`)).json;
  const put = (title, base, win) => api('PUT', `/api/presentations/${id}`, { title, settings: mine.settings, slides: mine.slides, base, win });
  const a = await put('저장은 됐는데 답을 못 받았다', mine.updatedAt, 'win-a');
  assert.equal(a.status, 200);
  const b = await put('그래서 다시 보냈다', mine.updatedAt, 'win-a');
  assert.equal(b.status, 200, b.text);
  assert.equal((await put('다른 창', a.json.updatedAt, 'win-b')).status, 409);
  assert.equal((await put('다른 창이 새로 읽고 저장', b.json.updatedAt, 'win-b')).status, 200);
  assert.equal((await put('처음 창의 옛 판', b.json.updatedAt, 'win-a')).status, 409, '그사이 다른 창이 고쳤으면 알려 준다');
  assert.equal((await put('이름 없는 창', mine.updatedAt, '')).status, 409);
});

test('저장한 답에도 이 자료로 진행 중인 발표가 실린다: 편집하는 사이에 끝난 발표가 계속 진행 중으로 보이지 않게', async () => {
  const s = await makeSession([{ type: 'content', question: '안내', config: {} }]);
  const mine = (await api('GET', `/api/presentations/${s.presId}`)).json;
  const save = async () => (await api('PUT', `/api/presentations/${s.presId}`, { title: mine.title, settings: mine.settings, slides: mine.slides })).json.live;
  assert.equal(mine.live.id, s.id);
  assert.deepEqual(await save(), mine.live, '불러올 때와 같은 모양으로 온다');
  await cmd(s.id, { type: 'end' });
  assert.equal(await save(), null);
});

test('지운 자료의 그림은 하루 더 남는다: 열어 둔 편집 창이 새 자료로 다시 저장할 수 있게', () => other({}, async (a) => {
  const fs = require('node:fs');
  const { runMaintenance } = require('../server/maintenance');
  const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'livepoll-test-')); // 백업이 놓이는 곳
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const { json: { id: imageId } } = await api('POST', '/api/images', png, { raw: true, headers: { 'content-type': 'image/png' } });
  const cleanUp = async (days) => { // 그림에 마지막으로 손댄 지 days일이 지난 뒤의 정리
    a.db.run('UPDATE images SET created_at = created_at - ?', days * 86400000);
    runMaintenance(a.db, a.mgr, dir);
    return (await fetch(`${base}/img/${imageId}`)).status;
  };
  const make = async () => (await api('POST', '/api/presentations', { title: '그림 자료', slides: [{ type: 'content', question: '그림', config: { layout: 'image', imageId } }] })).json.id;
  const first = await make();
  assert.equal(await cleanUp(30), 200, '쓰고 있는 그림은 오래되어도 남는다');
  await api('DELETE', `/api/presentations/${first}`);
  assert.equal(await cleanUp(0), 200, '방금 지운 자료의 그림');
  const second = await make();
  assert.equal(await cleanUp(30), 200, '새 자료로 다시 저장했다');
  await api('DELETE', `/api/presentations/${second}`);
  assert.equal(await cleanUp(2), 404, '아무도 다시 쓰지 않으면 치운다');
  fs.rmSync(dir, { recursive: true, force: true });
}));

test('관리 설정: 보내지 않은 항목은 그대로 두고, 그사이 다른 창에서 고친 금칙어는 덮지 않고 알려 준다', () => other({}, async () => {
  const put = (body) => api('PUT', '/api/admin/settings', body);
  const now = async () => Object.values((await api('GET', '/api/admin/overview')).json.settings);
  assert.equal((await put({ retentionDays: 90, bannedWords: ['바보'] })).status, 200);
  assert.equal((await put({ retentionDays: 400 })).status, 200);
  assert.deepEqual(await now(), [400, ['바보']], '기간만 고치면 금칙어는 그대로다');
  assert.equal((await put({ bannedWords: [' 바보 ', '멍청이', ''], wordsWere: ['바보'] })).status, 200);
  assert.deepEqual(await now(), [400, ['바보', '멍청이']], '금칙어만 고치면 기간은 그대로다');
  const late = await put({ retentionDays: 30, bannedWords: ['바보', '얼간이'], wordsWere: ['바보'] }); // 옛 목록을 보고 고친 창
  assert.equal(late.status, 409);
  assert.deepEqual([late.json.conflict, late.json.bannedWords], [true, ['바보', '멍청이']], '지금 목록을 함께 알려 준다');
  assert.deepEqual(await now(), [400, ['바보', '멍청이']], '알려 줄 때는 아무것도 저장하지 않는다');
  assert.equal((await put({ bannedWords: ['바보', '멍청이'], wordsWere: ['바보'] })).status, 200, '두 창이 똑같이 고쳤으면 물을 것이 없다');
  assert.equal((await put({ bannedWords: ['바보', '멍청이', '얼간이'], wordsWere: late.json.bannedWords })).status, 200);
  assert.equal((await put({ retentionDays: 0 })).status, 400);
  assert.equal((await put({ retentionDays: 90, bannedWords: [] })).status, 200, '둘 다 보내는 방식도 그대로 쓸 수 있다');
  assert.deepEqual(await now(), [90, []]);
}));

test('그림 글자: 이어 붙인 그림은 흩어지지 않고, 길이를 잘라도 반쪽이 남지 않는다', async () => {
  const { cleanText, cleanMultiline } = require('../server/util');
  const family = '👨\u200d👩\u200d👧';
  assert.equal(cleanText(`우리 ${family} 집`, 30), `우리 ${family} 집`);
  assert.equal(cleanText('👩🏽\u200d🚀 🤷\u200d♀️ ❤️\u200d🔥', 40), '👩🏽\u200d🚀 🤷\u200d♀️ ❤️\u200d🔥');
  assert.equal(cleanText('김\u200d철수', 16), '김 철수', '글자 사이에 숨은 이음표는 지운다(똑같아 보이는 이름, 금칙어 피하기)');
  assert.equal(cleanText('a\u200d', 16), 'a');
  assert.equal(cleanText('가' + '🎉'.repeat(8), 16), '가' + '🎉'.repeat(7));
  assert.equal(cleanText('abcdefghijklm👩\u200d💻', 16), 'abcdefghijklm👩');
  assert.equal(cleanMultiline(`첫 줄\n${family}`, 200), `첫 줄\n${family}`);
  const s = await makeSession([{ type: 'content', question: '안내', config: {} }], {}, false);
  const p = await player(s.code, 960);
  assert.equal((await p.profile(family)).me.name, family);
  await cmd(s.id, { type: 'end' });
  closeAll(p);
});

test('입력형 퀴즈는 답의 가짓수를 알려 주고 결과 파일에는 모두 담는다. 순위형의 같은 점수는 같은 순위다', async () => {
  const s = await makeSession([
    { type: 'quiz', question: '수도는?', config: { mode: 'type', answers: ['서울'], seconds: 60 } },
    { type: 'ranking', question: '순서', config: { options: ['가', '나', '다', '라'] } },
  ]);
  const ps = [];
  for (let i = 0; i < 15; i++) ps.push(await player(s.code, 970 + i, '답한 사람 ' + (i + 1)));
  await cmd(s.id, { type: 'reveal' });
  for (const [i, p] of ps.entries()) assert.equal((await p.answer(i ? '오답' + String.fromCharCode(0xac00 + i * 28) : '서울')).type, 'ack');
  await cmd(s.id, { type: 'reveal' });
  const v = (await view(s.id)).json;
  assert.deepEqual([v.tally.answers.length, v.tally.distinct, v.tally.right], [12, 15, 1], '큰 화면에는 열두 가지까지, 모두 몇 가지인지도');
  await cmd(s.id, { type: 'goto', index: 1 });
  await ps[0].slideIs('ranking');
  await ps[1].slideIs('ranking');
  await ps[0].answer([0, 1, 2, 3]); // 가 4 · 나 3 · 다 2 · 라 1
  await ps[1].answer([1, 0, 2, 3]); // 나 4 · 가 3 · 다 2 · 라 1
  await cmd(s.id, { type: 'end' });
  const res = (await api('GET', `/api/sessions/${s.id}/results`)).json;
  assert.equal(res.slides[0].tally.answers.length, 15, '결과 화면에는 모두');
  const csv = (await api('GET', `/api/sessions/${s.id}/export?kind=summary`)).text;
  assert.equal(csv.split('\n').filter((l) => l.includes('오답')).length, 14);
  const ranks = csv.split('\n').filter((l) => /^"?\d+"?,"?[가나다라]"?,/.test(l)).map((l) => l.replace(/"/g, '').split(',').slice(0, 3).join(' '));
  assert.deepEqual(ranks, ['1 가 7', '1 나 7', '3 다 4', '4 라 2'], csv);
  closeAll(...ps);
});

test('서버가 다시 켜질 때 열려 있던 문제는, 먼저 다시 붙은 몇 사람만 보고 닫지 않는다', async () => {
  const os = require('node:os'); const fs = require('node:fs'); const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'livepoll-test-'));
  const env = { ADMIN_USER: 'admin', ADMIN_PASSWORD: 'admin-pass-1234' };
  let a = createApp({ dataDir: dir, quiet: true, quizReadyMs: 0, env });
  const u = a.db.get('SELECT * FROM users LIMIT 1');
  const slides = require('../server/types').cleanSlides([1, 2].map((n) => ({ type: 'quiz', question: '문제 ' + n, config: { options: ['a', 'b'], correct: [0], seconds: 60 } })));
  a.db.run('INSERT INTO presentations(id, owner_id, title, settings, slides, created_at, updated_at) VALUES(?,?,?,?,?,?,?)', 'p1', u.id, '재시작', '{}', JSON.stringify(slides), 1, 1);
  let s = a.mgr.start(u, a.db.get("SELECT * FROM presentations WHERE id='p1'"));
  const pids = [1, 2, 3].map((n) => { const pid = s.join(tok(980 + n)); s.setProfile(pid, '사람' + n, '1-1-1'); return pid; });
  s.command({ type: 'next' });
  s.command({ type: 'reveal' });
  const { code } = s;
  await a.close();
  a = createApp({ dataDir: dir, quiet: true, quizReadyMs: 0, env });
  s = a.mgr.byCode.get(code);
  assert.equal(s.state.phase, 'open');
  s.touchPoll(pids[0]); // 한 사람만 먼저 돌아와 답했다
  s.answer(pids[0], s.slide.id, 0);
  await sleep(900);
  assert.equal(s.state.phase, 'open', '나머지가 돌아올 때까지 기다린다');
  s.command({ type: 'reveal' });
  while (s.state.index === 0 || s.state.phase !== 'open') s.command({ type: 'next' });
  s.touchPoll(pids[0]);
  s.answer(pids[0], s.slide.id, 0);
  await sleep(900);
  assert.equal(s.state.phase, 'result', '다음 문제부터는 모두 답하면 바로 공개한다');
  await a.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('익명 발표의 응답 목록으로는 누가 답했는지 되짚을 수 없다', async () => {
  const s = await makeSession([
    { type: 'open', question: '회사에 바라는 점은?', config: {} },
    { type: 'number', question: '몇 층?', config: { min: 1, max: 20, step: 1, correct: 7, margin: 0 } },
    { type: 'quiz', question: '문제', config: { options: ['a', 'b'], correct: [0], seconds: 60 } },
  ]);
  const ps = [];
  for (let i = 0; i < 9; i++) ps.push(await player(s.code, 990 + i, '들어온 사람 ' + (i + 1)));
  for (const [i, p] of ps.entries()) assert.equal((await p.answer('의견 ' + (i + 1))).type, 'ack');
  await next(s.id);
  for (const [i, p] of ps.entries()) { await p.slideIs('number'); await p.answer(i < 4 ? 7 : 8); }
  await next(s.id);
  await cmd(s.id, { type: 'reveal' });
  for (const [i, p] of ps.entries()) { await p.slideIs('quiz'); await p.answer(i % 3 ? 0 : 1); }
  if ((await view(s.id)).json.phase === 'open') await cmd(s.id, { type: 'reveal' }); // 점수는 정답을 공개한 문제에만 있다
  await cmd(s.id, { type: 'end' });
  const get = async () => (await api('GET', `/api/sessions/${s.id}/export?kind=raw`)).text.replace(/^\ufeff/, '').trim().split('\r\n').slice(1).map((l) => l.split(','));
  const rows = await get();
  const [open, num, quiz] = [0, 1, 2].map((k) => rows.slice(k * 9, k * 9 + 9));
  assert.equal(rows.length, 27);
  assert.doesNotMatch(rows.flat().join(), /들어온 사람/, '이름은 어디에도 없다');
  assert.deepEqual(open.map((r) => r[3]), Array.from({ length: 9 }, (_, i) => `참가자 ${i + 1}`), '낸 순서가 아니라 번호 순서');
  assert.notDeepEqual(open.map((r) => r[4]), Array.from({ length: 9 }, (_, i) => `의견 ${i + 1}`), '번호는 들어온 순서가 아니다');
  assert.ok(quiz.every((r) => /^퀴즈 참가자 \d$/.test(r[3]) && r[6] !== ''), '점수가 있는 줄은 다른 번호를 써서, 이름이 있는 순위표와 맞춰 볼 수 없다');
  assert.ok(rows.every((r) => /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(r[8])), '시각은 분까지만');
  assert.deepEqual(await get(), rows, '다시 내려받아도 같은 번호');
  // 정답을 정해 둔 질문은 퀴즈가 아니어도 맞았는지 나온다. 정답이 없는 질문은 비워 둔다
  assert.deepEqual([open, num].map((l) => l.filter((r) => r[5] === 'O').length), [0, 4]);
  assert.equal(num.filter((r) => r[5] === 'X').length, 5);
  closeAll(...ps);
});

test('쓰는 동안에는 로그인이 풀리지 않는다: 하루에 한 번 기한이 다시 14일로 늘어난다', async () => {
  app.auth.createUser('steady', '꾸준이', 'steady-pass-1', 'presenter');
  const mine = await loginAs('steady', 'steady-pass-1');
  const day = 86400000;
  const row = () => app.db.get("SELECT s.token_hash, s.expires_at FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE u.login='steady'");
  const left = (ms) => app.db.run('UPDATE auth_sessions SET expires_at=? WHERE token_hash=?', Date.now() + ms, row().token_hash);
  const ask = () => api('GET', '/api/presentations', undefined, { cookie: mine });
  assert.equal((await ask()).headers.get('set-cookie'), null, '막 로그인했으면 그대로 둔다');
  left(2 * day);
  const r = await ask();
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), new RegExp('^' + mine + ';.*HttpOnly.*Max-Age=1209600'), '같은 로그인의 기한만 늘린다');
  assert.ok(row().expires_at > Date.now() + 13.9 * day);
  assert.equal((await ask()).headers.get('set-cookie'), null);
  left(2 * day);
  const out = await api('POST', '/api/logout', {}, { cookie: mine });
  assert.match(out.headers.get('set-cookie'), /^lp_sid=;.*Max-Age=0/, '나가기는 그대로 나가기다');
  assert.equal((await ask()).status, 401);
  const again = await loginAs('steady', 'steady-pass-1');
  left(-1);
  assert.equal((await api('GET', '/api/presentations', undefined, { cookie: again })).status, 401, '14일 동안 쓰지 않았으면 풀린다');
});

test('비밀번호를 잊은 사람은 관리자가 만든 링크로 한 번만 다시 정하고, 관리자는 서버에서 다시 정한다', async () => {
  const os = require('node:os'); const fs = require('node:fs'); const path = require('node:path');
  const { spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'livepoll-test-'));
  try {
    await other({ memory: false, dataDir: dir }, async (a) => {
      const id = a.auth.createUser('forgetful', '깜박이', 'first-pass-1', 'presenter');
      const theirs = await loginAs('forgetful', 'first-pass-1');
      const make = (opts) => api('POST', `/api/admin/users/${id}/reset`, {}, opts);
      const ask = (t) => api('GET', '/api/reset?reset=' + encodeURIComponent(t), undefined, { cookie: false });
      const use = (reset, password) => api('POST', '/api/reset', { reset, password }, { cookie: false });
      assert.equal((await make({ cookie: theirs })).status, 403, '발표자는 만들 수 없다');
      assert.equal((await make({ cookie: false })).status, 401);
      const me = a.db.get("SELECT id FROM users WHERE login='admin'").id;
      assert.equal((await api('POST', `/api/admin/users/${me}/reset`, {})).status, 400, '관리자 자신의 것은 계정 메뉴에서 바꾼다');

      const first = (await make()).json.token;
      const token = (await make()).json.token;
      assert.equal((await ask(first)).status, 403, '새로 만들면 앞의 링크는 못 쓴다');
      assert.deepEqual({ ...(await ask(token)).json, expiresAt: 0 }, { login: 'forgetful', name: '깜박이', expiresAt: 0 });
      assert.equal((await api('GET', '/api/me', undefined, { cookie: theirs })).status, 200, '링크를 만든 것만으로는 아무것도 바뀌지 않는다');
      assert.equal((await use(token, 'short')).status, 400);
      for (let i = 0; i < 5; i++) await api('POST', '/api/login', { login: 'forgetful', password: 'wrong' }, { cookie: false });
      assert.equal((await use(token, 'second-pass-2')).status, 200);
      assert.equal((await use(token, 'third-pass-3')).status, 403, '한 번 쓴 링크는 쓸 수 없다');
      assert.equal((await api('GET', '/api/me', undefined, { cookie: theirs })).status, 401, '다른 기기에서는 모두 나간다');
      await loginAs('forgetful', 'second-pass-2'); // 여러 번 틀린 뒤라도 바로 들어온다
      assert.equal((await api('POST', '/api/login', { login: 'forgetful', password: 'first-pass-1' }, { cookie: false })).status, 401);

      const old = (await make()).json.token;
      a.db.run('UPDATE resets SET expires_at=?', Date.now() - 1);
      assert.equal((await ask(old)).status, 403, '하루가 지난 링크는 쓸 수 없다');
      const last = (await make()).json.token;
      await api('PUT', `/api/admin/users/${id}`, { disabled: true });
      assert.equal((await use(last, 'fourth-pass-4')).status, 403, '사용을 중지한 계정은 링크로도 살아나지 않는다');
      assert.equal((await make()).status, 400);
      const log = (await api('GET', '/api/admin/overview')).json.audit.map((x) => x.action);
      assert.ok(log.includes('password.link') && log.includes('password.reset'), '누가 만들고 썼는지 기록에 남는다');

      // 서버가 켜져 있는 채로 관리자 비밀번호를 새로 정한다
      const run = (...args) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '../server/reset-password.js'), ...args], { env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' });
      assert.equal(run().status, 1);
      assert.match(run('nobody').stderr, /관리자 아이디: admin/);
      const out = run('admin');
      assert.equal(out.status, 0, out.stderr);
      const made = /새 비밀번호: (\S+)/.exec(out.stdout)[1];
      assert.equal((await api('GET', '/api/me')).status, 401);
      assert.equal((await api('POST', '/api/login', { login: 'admin', password: 'admin-pass-1234' }, { cookie: false })).status, 401);
      cookie = await loginAs('admin', made);
      assert.equal((await api('GET', '/api/admin/overview')).status, 200);
    });
    fs.rmSync(path.join(dir, 'livepoll.db'));
    const none = spawnSync(process.execPath, [path.join(__dirname, '../server/reset-password.js'), 'admin'], { env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' });
    assert.match(none.stderr, /저장 파일이 없어요/);
    assert.equal(fs.existsSync(path.join(dir, 'livepoll.db')), false, '빈 저장 파일을 새로 만들지 않는다');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
