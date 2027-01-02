'use strict';
// 실제 브라우저로 발표자 1명 + 참가자 3명을 띄워 처음부터 끝까지 진행해 본다.
// 참가자 한 명은 WebSocket 없이 HTTPS 폴링만 쓴다(사내 PC 상황).
//   node test/e2e.js                 일곱 부분을 동시에 돌린다. 부분마다 서버와 브라우저를 따로 띄워 서로 기대지 않는다
//   node test/e2e.js quiz survey     고른 부분만: studio(편집·목록·관리) polls(대기실~척도) more(순위~숫자) quiz(퀴즈~종료·결과) survey(설문·나이트)
//                                    together(큰 화면·리모컨·휴대폰을 섞어 쓸 때) phones(신호가 끊기거나 쓰는 중에 넘어간 휴대폰)
//   SHOT_SCALE=2 node test/e2e.js    사람이 볼 선명한 그림.  SHOTS_DIR=폴더 로 저장할 곳을 바꾼다
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');

const SHOTS = process.env.SHOTS_DIR || path.join(__dirname, 'shots');
const SCALE = Number(process.env.SHOT_SCALE) || 1;
const deck = (imageId) => [
  { type: 'choice', question: '오늘 워크숍에서 가장 기대하는 것은?', config: { options: ['새로운 아이디어', '팀과의 대화', '맛있는 점심', '일찍 끝나기'] } },
  { type: 'wordcloud', question: '우리 팀을 한 단어로 표현한다면?', config: { maxWords: 3, multi: true } },
  { type: 'open', question: '내년에 꼭 바꾸고 싶은 한 가지는?', config: { layout: 'bubbles', vote: true, votes: 2 } },
  { type: 'scale', question: '이번 분기를 돌아보면', config: { items: ['목표가 분명했다', '협업이 원활했다', '일정이 적절했다'], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' } },
  { type: 'ranking', question: '다음 분기 우선순위를 정해 주세요', config: { options: ['품질 개선', '신규 기능', '자동화', '문서 정리'] } },
  { type: 'points', question: '교육 예산 100점을 나눠 주세요', config: { options: ['외부 강의', '도서 구입', '컨퍼런스'] } },
  { type: 'grid', question: '과제를 평가해 주세요', config: { items: ['배포 자동화', '문서 정리'], xLabel: '노력', yLabel: '효과', xLow: '적음', xHigh: '많음', yLow: '작음', yHigh: '큼' } },
  { type: 'pin', question: '사무실에서 가장 좋아하는 자리는?', config: { imageId, correct: { x: 0.55, y: 0.1, w: 0.4, h: 0.45 } } },
  { type: 'number', question: '우리 팀의 평균 근속 연수는?', config: { min: 0, max: 20, step: 1, correct: 7, margin: 1, unit: '년' } },
  { type: 'quiz', question: '우리 회사 창립 연도는?', config: { mode: 'select', options: ['1995년', '2001년', '2008년', '2015년'], correct: [1], seconds: 20 } },
  { type: 'quiz', question: '대한민국의 수도는?', config: { mode: 'type', answers: ['서울'], seconds: 20, scoring: 'flat' } },
  { type: 'qna', question: '무엇이든 물어보세요', config: {} },
  { type: 'content', question: '오늘의 정리', config: { layout: 'bullets', body: '결과는 정리해서 공유합니다\n오후 일정은 2시에 시작합니다\n참여해 주셔서 감사합니다' }, notes: '마무리 인사 후 종료' },
];

// 이미지에 핀 꽂기용 그림(사무실 배치도)을 그려 올린다
const uploadPlan = async ({ hostCtx, host }) => {
  const art = await hostCtx.newPage();
  await art.setViewportSize({ width: 800, height: 500 });
  await art.setContent('<body style="margin:0;background:#eef1f7;font:700 22px sans-serif;color:#5a5e7c"><div style="position:absolute;inset:24px;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:16px">' +
    ['회의실', '창가 자리', '라운지', '집중 부스'].map((t, i) => `<div style="background:${['#dfe6ff', '#d8f3e6', '#ffe9d6', '#f3e1ff'][i]};border-radius:18px;display:flex;align-items:center;justify-content:center">${t}</div>`).join('') + '</div></body>');
  const png = await art.screenshot();
  await art.close();
  const imageId = await host.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const r = await fetch('/api/images', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: bin });
    return (await r.json()).id;
  }, png.toString('base64'));
  assert.match(imageId, /^[\w-]{8,}$/);
  return imageId;
};
// 세 사람이 앞 장에 남기는 답. 화면으로 하나하나 답해 보는 일은 polls·more가 맡고, 뒷부분 시험은 이 답을 API로 빠르게 채운다
const ANSWERS = [
  [[0], [0], [1]],
  [['신뢰', '도전', '유쾌'], ['신뢰', '도전'], ['신뢰', '끈기', '속도']],
  ['회의 시간을 절반으로 줄이면 좋겠습니다', '문서화를 더 잘하고 싶어요', '재택 근무일을 유연하게'],
  [[5, 4, 3], [4, 4, 2], [5, 3, 2]],
  [[2, 0, 1, 3], [2, 1, 0, 3], [0, 2, 1, 3]],
  [[50, 30, 20], [20, 80, 0], [100, 0, 0]],
  [[[2, 9], [8, 3]], [[4, 9], [6, 3]], [[3, 6], [7, 3]]],
  [{ x: 0.75, y: 0.3 }, { x: 0.7, y: 0.25 }, { x: 0.2, y: 0.75 }],
  [7, 8, 12],
];
const NAMES = ['행복한 부엉이', '이두리', '박세찌'];

// 마음대로 끊었다 이을 수 있는 휴대폰 회선. cut은 바로 끊기고, mute는 이어져 있는 척하면서 아무것도 전하지 않는다(신호가 약한 곳)
const weakLine = () => {
  const socks = new Set();
  const line = { dead: false };
  line.on = async (ctx) => {
    await ctx.routeWebSocket(/\/ws$/, (ws) => {
      if (line.dead) return ws.close();
      const server = ws.connectToServer();
      const close = () => { ws.close(); server.close(); };
      socks.add(close);
      ws.onMessage((m) => line.dead || server.send(m));
      return server.onMessage((m) => line.dead || ws.send(m));
    });
    await ctx.route('**/api/play/**', (r) => (line.dead ? r.abort('connectionreset') : r.continue()));
  };
  line.mute = () => { line.dead = true; };
  line.cut = () => { line.dead = true; for (const close of socks) close(); socks.clear(); };
  line.up = () => { line.dead = false; };
  return line;
};

// 시험 한 부분에 필요한 것: 메모리 서버, 브라우저, 로그인한 발표자, 자주 쓰는 도우미
async function boot() {
  const { chromium } = require('playwright');
  const { createApp } = require('../server/index.js');
  const app = createApp({ memory: true, quiet: true, quizReadyMs: 1500, env: { ADMIN_USER: 'admin', ADMIN_PASSWORD: 'admin-pass-1234' } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  const t = { step: '준비', app, base, browser, problems: [], players: [] };
  t.watch = (page, name) => {
    page.on('pageerror', (e) => t.problems.push(`${name}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && t.problems.push(`${name}: ${m.text()}`));
  };
  t.shot = async (page, name, wait = 450) => {
    await page.waitForTimeout(wait);
    await page.screenshot({ path: path.join(SHOTS, name + '.png') });
  };
  // 이름을 잘못 쓴 아이콘은 빈 그림이 된다: 화면마다 빈 아이콘이 없는지 본다
  t.iconsOk = async (page, where) => assert.equal(await page.evaluate(() => [...document.querySelectorAll('.ic > svg')].filter((x) => !x.childElementCount).length), 0, where + ': 그림이 빈 아이콘이 없어야 한다');
  t.hostCtx = await browser.newContext({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: SCALE });
  const host = (t.host = await t.hostCtx.newPage());
  t.watch(host, 'host');
  t.hostApi = (method, url, body) => host.evaluate(async ([m, u, b]) => {
    const r = await fetch(u, { method: m, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
    return r.json();
  }, [method, url, body]);
  // 발표자 조작 도우미: 키를 누르고 화면이 갱신될 때까지 기다린다.
  // 발표 화면은 0.35초 안에 거듭된 키를 한 번으로 본다(두 번 눌린 키로 슬라이드를 건너뛰지 않게). 사람처럼 그보다는 띄워 누른다.
  let keyAt = 0;
  t.key = async (k) => {
    const rest = keyAt + 400 - Date.now();
    if (rest > 0) await host.waitForTimeout(rest);
    const before = await host.evaluate(() => window.__lpVersion);
    await host.keyboard.press(k);
    await host.waitForFunction((v) => window.__lpVersion !== v, before, { timeout: 4000 });
    keyAt = Date.now();
  };
  t.waitHost = (fn, arg) => host.waitForFunction(fn, arg, { timeout: 5000 });
  t.submit = (p) => p.click('.pl-foot .btn.primary');
  t.setRange = (p, nth, value) => p.locator('input[type=range]').nth(nth).evaluate((el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  t.slideIs = async (type) => {
    for (const p of t.players) await p.waitForFunction((x) => document.querySelector('.pl-kicker') && document.querySelector('.pl-kicker').textContent.includes(x), type, { timeout: 6000 });
  };
  // 참가자 한 명이 휴대폰으로 들어온다
  t.join = async (code, name, { poll = false, line = null } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: SCALE });
    if (line) await line.on(ctx);
    const p = await ctx.newPage();
    t.watch(p, name);
    await p.goto(`${base}/j/${code}${poll ? '?net=poll' : ''}`);
    await p.waitForSelector('.join-ava');
    await p.fill('.name-row input', name);
    await p.click('.join-form button[type=submit]');
    await p.waitForSelector('text=환영해요');
    return p;
  };
  // 화면 없이 API로만 참가하는 사람들: 사람이 많은 장면을 빠르게 만든다
  t.guests = async (code, n) => {
    const play = (i, path, body) => fetch(`${base}/api/play/${code}${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-device-token': `guest-${code}-${i}-0000000000`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then((r) => r.json());
    for (let i = 0; i < n; i++) { await play(i, '/state'); await play(i, '/profile', { nickname: `참가자 ${i + 1}`, avatar: `${i % 32}-0-0` }); }
    return async (i, value) => play(i, '/answer', { slideId: (await play(i, '/state')).slide.id, value });
  };
  t.signIn = () => t.hostCtx.request.post(base + '/api/login', { data: { login: 'admin', password: 'admin-pass-1234' } }); // 다른 창에서 로그인한 것과 같다
  // 시험용 전체 자료로 발표를 시작해 세 명을 들이고, 앞의 장은 답을 채워 넘긴 뒤 `to`번째 장(0부터)을 띄운다
  t.startAt = async (to) => {
    const DECK = deck(await uploadPlan(t));
    const pres = await t.hostApi('POST', '/api/presentations', { title: '분기 워크숍', settings: { theme: 'paper', qna: 'all', quizBoard: 'each' }, slides: DECK });
    const ses = await t.hostApi('POST', `/api/presentations/${pres.id}/sessions`, {});
    t.players.push(...await Promise.all(NAMES.map((n, i) => t.join(ses.code, n, { poll: i === 2 }))));
    const command = (type, extra) => t.hostApi('POST', `/api/host/sessions/${ses.id}/command`, { type, ...extra });
    await command('next');
    for (let s = 0; s < to; s++) {
      const r = await Promise.all(t.players.map((p, i) => p.evaluate(async ([code, value]) => {
        const headers = { 'x-device-token': localStorage.getItem('lp_token'), 'Content-Type': 'application/json' };
        const { slide } = await (await fetch(`/api/play/${code}/state`, { headers })).json();
        return (await fetch(`/api/play/${code}/answer`, { method: 'POST', headers, body: JSON.stringify({ slideId: slide.id, value }) })).status;
      }, [ses.code, ANSWERS[s][i]])));
      assert.deepEqual(r, [200, 200, 200], `${s + 1}번째 장의 답을 API로 채운다`);
      await command('next');
    }
    // 두 번째 참가자가 미리 올려 둔 질문 하나(Q&A 장에서 공감을 받는다)
    await t.players[1].evaluate((code) => fetch(`/api/play/${code}/qna`, { method: 'POST', headers: { 'x-device-token': localStorage.getItem('lp_token'), 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'ask', text: '오늘 자료는 공유되나요?' }) }), ses.code);
    await host.goto(`${base}/present?s=${ses.id}`);
    await host.waitForFunction(() => window.__lpVersion && !document.querySelector('.lobby'));
    return { sid: ses.id, code: ses.code, DECK };
  };
  await host.goto(base + '/app');
  await host.waitForURL(/\/login/);
  t.login = async () => {
    await host.fill('input[autocomplete=username]', 'admin');
    await host.fill('input[type=password]', 'admin-pass-1234');
    await host.click('button[type=submit]');
    await host.waitForURL(/\/app/);
    await host.waitForSelector('text=내 발표 자료');
  };
  return t;
}

const PARTS = {
  // 로그인, 편집 화면, 목록·템플릿·관리·접속 시험
  async studio(t) {
    const { base, browser, watch, shot, iconsOk, host, hostApi, submit } = t;
    // ================= 발표자: 로그인 =================
    t.step = '로그인';
    await shot(host, '01-login');
    await t.login();
    await iconsOk(host, '홈');
    assert.deepEqual(await host.locator('.topbar-nav a').allTextContents(), ['내 발표 자료', '템플릿', '지난 결과', '관리'], '머리글의 보기 메뉴는 어느 쪽에서나 같다');

    // ================= 편집 화면 =================
    t.step = '편집';
    await host.click('#new-deck');
    await host.waitForURL(/\/edit\?id=/);
    const presId = new URL(host.url()).searchParams.get('id');
    await host.waitForFunction(() => document.activeElement && document.activeElement.id === 'q-input'); // 새 자료를 열면 바로 질문을 칠 수 있다
    await host.keyboard.type('편집 화면에서 쓴 질문');
    assert.equal(await host.textContent('#q-input'), '편집 화면에서 쓴 질문');
    await host.waitForFunction(() => /^1번 슬라이드, 객관식, 편집 화면에서 쓴 질문/.test(document.querySelector('.ed-thumb').getAttribute('aria-label')));
    assert.deepEqual(await host.evaluate(() => {
      const st = getComputedStyle(document.querySelector('.mini-wrap > .stage.mini'));
      return ['--st-h', '--st-label', '--st-body', '--st-small'].filter((k) => /vh/.test(st.getPropertyValue(k)));
    }), [], '작은 슬라이드의 글자 크기에는 창 높이로 정한 하한이 남지 않는다: 남으면 편집 화면이 무대와 다르게 보인다');
    await host.fill('.title-input', '분기 워크숍');
    // 보기는 캔버스의 막대에서 바로 고친다
    await host.locator('.opt-text').nth(0).fill('첫째');
    await host.locator('.opt-text').nth(1).fill('둘째');
    await host.click('text=보기 추가');
    await host.locator('.opt-text').nth(2).fill('셋째');
    assert.equal(await host.locator('.opt-row .mark').count(), 0, '정답을 쓰지 않는 객관식에는 정답 동그라미가 없다');
    await host.click('.switch:has-text("정답이 있는 질문") .track');
    await host.locator('.opt-row .mark').nth(2).click(); // 정답 표시
    await host.click('.seg button:has-text("도넛")');
    await host.click('.seg.times button:has-text("2분")');
    await host.click('.switch:has-text("처음에 결과 가리기") .track');
    const saved = () => host.waitForFunction(() => document.querySelector('.save-state').textContent === '저장됨');
    await saved();
    let got = await hostApi('GET', '/api/presentations/' + presId);
    assert.equal(got.slides[0].config.hideStart, true);
    assert.equal(got.slides[0].config.seconds, 120, '제한 시간이 저장된다');
    assert.equal(got.title, '분기 워크숍');
    assert.deepEqual(got.slides[0].config.options, ['첫째', '둘째', '셋째']);
    assert.deepEqual(got.slides[0].config.correct, [2]);
    assert.equal(got.slides[0].config.layout, 'donut');
    // 복제하면 커서가 질문에 들어가 있어도 Ctrl+Z로 되돌아온다
    await host.click('[aria-label="슬라이드 복제"]');
    assert.equal(await host.locator('.ed-thumb').count(), 2);
    await host.keyboard.press('Control+z');
    assert.equal(await host.locator('.ed-thumb').count(), 1, '복제를 Ctrl+Z로 되돌린다');
    // 두 칸을 쉬지 않고 잇달아 고쳐도 되돌리기 한 번은 한 칸만 되돌린다
    const opts = () => host.locator('.opt-text').allTextContents();
    await host.locator('.opt-text').nth(0).fill('첫째 고침');
    await host.locator('.opt-text').nth(1).fill('둘째 고침');
    await host.keyboard.press('Control+z');
    assert.deepEqual((await opts()).slice(0, 2), ['첫째 고침', '둘째'], '되돌리기 한 번에 두 칸이 함께 바뀌지 않는다');
    await host.keyboard.press('Control+z');
    assert.deepEqual((await opts()).slice(0, 2), ['첫째', '둘째']);
    // 새 퀴즈는 정답을 정해 두지 않고 고르게 한다: 안 고르면 채울 슬라이드로 센다
    await host.click('#add-slide');
    await host.click('.type-card:has-text("퀴즈 · 보기에서 고르기")');
    await host.fill('#q-input', '몇 번일까요?');
    for (let i = 0; i < 4; i++) await host.locator('.opt-text').nth(i).fill(`${i + 1}번`);
    assert.equal(await host.locator('.opt-row .mark.on').count(), 0, '새 퀴즈에는 정답이 정해져 있지 않다');
    await host.waitForFunction(() => /1장/.test(document.querySelector('#todo-btn').textContent));
    await host.locator('.opt-row .mark').nth(1).click();
    await host.waitForFunction(() => document.querySelector('#todo-btn').classList.contains('hidden'));
    await host.click('#del-slide');
    assert.equal(await host.locator('.ed-thumb').count(), 1);
    // 지웠다는 안내의 되돌리기는 지운 슬라이드만 되살린다: 그사이에 고친 글은 그대로다
    await host.locator('.opt-text').nth(0).fill('첫째 다시');
    await host.click('.toast-act');
    assert.equal(await host.locator('.ed-thumb').count(), 2);
    await host.locator('.ed-thumb').nth(0).click();
    assert.equal((await opts())[0], '첫째 다시');
    await host.locator('.ed-thumb').nth(1).click();
    await host.click('#del-slide');
    assert.equal(await host.locator('.ed-thumb').count(), 1);
    // 슬라이드 추가: 퀴즈(직접 입력)
    await host.click('#add-slide');
    await host.click('.type-card:has-text("퀴즈 · 직접 입력")');
    await host.fill('#q-input', '수도는?');
    await host.press('#q-input', 'Enter'); // 질문을 마치면 답을 적는 칸으로 간다
    await host.keyboard.type('서울');
    await saved();
    got = await hostApi('GET', '/api/presentations/' + presId);
    assert.equal(got.slides[1].type, 'quiz');
    assert.equal(got.slides[1].config.mode, 'type');
    assert.deepEqual(got.slides[1].config.answers, ['서울']);
    // 유형 바꾸기: 퀴즈 → 순위 매기기
    await host.click('.type-pick');
    await host.click('.type-card:has-text("순위 매기기")');
    await saved();
    got = await hostApi('GET', '/api/presentations/' + presId);
    assert.equal(got.slides[1].type, 'ranking');
    // 다른 창에서 먼저 저장했으면 덮지 않고 어느 쪽을 남길지 묻는다
    await hostApi('PUT', '/api/presentations/' + presId, { title: '다른 창의 제목', settings: got.settings, slides: got.slides });
    await host.fill('.title-input', '이 창의 제목');
    await host.waitForSelector('.ed-note.is-warn');
    assert.equal((await hostApi('GET', '/api/presentations/' + presId)).title, '다른 창의 제목', '고르기 전에는 저장하지 않는다');
    await host.click('.ed-note button:has-text("내 것으로 덮어쓰기")');
    await saved();
    assert.equal((await hostApi('GET', '/api/presentations/' + presId)).title, '이 창의 제목');
    // 편집하는 사이에 로그인이 풀려도 창을 떠나지 않고, 다시 로그인하면 쓰던 글을 저장한다
    await t.hostCtx.clearCookies();
    await host.fill('.title-input', '로그인이 풀린 뒤에 쓴 제목');
    await host.waitForSelector('.ed-note.is-warn:has-text("로그인이 풀렸어요")');
    assert.equal(await host.inputValue('.title-input'), '로그인이 풀린 뒤에 쓴 제목');
    await t.signIn();
    await host.evaluate(() => window.dispatchEvent(new Event('focus'))); // 새 창에서 로그인하고 돌아왔다
    await saved();
    assert.equal((await hostApi('GET', '/api/presentations/' + presId)).title, '로그인이 풀린 뒤에 쓴 제목');
    assert.equal(await host.locator('.ed-note').count(), 0);
    await host.fill('.title-input', '이 창의 제목');
    await saved();
    // 설정: 테마, 모든 슬라이드에서 질문 받기
    await host.click('#settings-btn');
    await host.click('.swatch:has-text("컬러 룸")');
    await host.click('.switch:has-text("모든 슬라이드에서 질문 받기") .track');
    await shot(host, '02-settings');
    await host.click('.modal-foot .btn.primary');
    await saved();
    got = await hostApi('GET', '/api/presentations/' + presId);
    assert.equal(got.settings.theme, 'room');
    assert.equal(got.settings.qna, 'all');
    await shot(host, '03-edit');
    await iconsOk(host, '편집');

    // 시험용 전체 자료로 바꿔 넣는다 (이미지에 핀 꽂기용 그림도 올린다)
    const DECK = deck(await uploadPlan(t));
    await hostApi('PUT', '/api/presentations/' + presId, { title: '분기 워크숍', settings: { theme: 'paper', qna: 'all', quizBoard: 'each' }, slides: DECK });
    await host.reload();
    await host.waitForSelector('.ed-thumb');
    assert.equal(await host.locator('.ed-thumb').count(), DECK.length);
    for (let i = 0; i < DECK.length; i++) {
      await host.locator('.ed-thumb').nth(i).click(); // 유형마다 미리보기와 속성 패널을 그려 본다
      await host.waitForTimeout(90);
    }
    await host.locator('.ed-thumb').nth(1).click();
    await shot(host, '04-edit-wordcloud', 1300);
    await host.locator('.ed-thumb').nth(7).click();
    await shot(host, '05-edit-pin', 700);
    await host.locator('.ed-thumb').nth(9).click();
    await shot(host, '06-edit-quiz', 700);

    // 목록과 지난 진행이 채워진 홈: 두 자료를 한 번씩 진행해 둔다(참가자는 API로만 들어온다)
    t.step = '지난 진행 채우기';
    const event = await hostApi('POST', '/api/presentations', { title: '행사 만족도 조사', settings: { theme: 'night' }, slides: [
      { type: 'choice', question: '오늘 행사는 어땠나요?', config: { options: ['아주 좋았다', '좋았다', '보통', '아쉬웠다'], layout: 'donut' } },
      { type: 'open', question: '한마디 남겨 주세요', config: {} },
    ] });
    for (const [id, picks] of [[presId, [0, 0, 1]], [event.id, [0, 1]]]) {
      const ses = await hostApi('POST', `/api/presentations/${id}/sessions`, {});
      const headers = (i) => ({ 'x-device-token': `studio-seed-${id.slice(0, 6)}-${i}-0000000000`, 'Content-Type': 'application/json' });
      const play = (i, path, body) => fetch(`${base}/api/play/${ses.code}${path}`, { method: body ? 'POST' : 'GET', headers: headers(i), body: body && JSON.stringify(body) }).then((r) => r.json());
      for (const i of picks.keys()) { await play(i, '/state'); await play(i, '/profile', { nickname: NAMES[i], avatar: `${i * 5}-${i}-${i}` }); }
      await hostApi('POST', `/api/host/sessions/${ses.id}/command`, { type: 'next' });
      for (const [i, v] of picks.entries()) await play(i, '/answer', { slideId: (await play(i, '/state')).slide.id, value: [v] });
      await hostApi('POST', `/api/host/sessions/${ses.id}/command`, { type: 'end' });
    }

    // ================= 목록, 템플릿, 관리, 접속 시험 =================
    t.step = '목록·템플릿';
    await host.goto(base + '/app');
    await host.waitForSelector('.deck-title');
    await shot(host, '47-app');
    await host.click('text=템플릿으로 시작');
    await host.waitForSelector('.tpl');
    await shot(host, '48-templates');
    // 템플릿은 먼저 어떤 슬라이드가 들었는지 보여 주고, 시작하기로 해야 자료가 만들어진다
    const decksBefore = (await hostApi('GET', '/api/presentations')).presentations.length;
    await host.click('.tpl:has-text("교육 이해도 퀴즈")');
    await host.waitForSelector('.modal .tp-slide');
    assert.equal(await host.locator('.modal .tp-slide').count(), 5, '미리 보기에 슬라이드가 모두 나온다');
    assert.equal((await hostApi('GET', '/api/presentations')).presentations.length, decksBefore, '미리 보기만으로는 자료가 생기지 않는다');
    await shot(host, '48b-template-preview', 400);
    await host.click('.modal .btn.primary');
    await host.waitForURL(/\/edit\?id=/);
    await host.waitForSelector('.ed-thumb');
    assert.equal(await host.locator('.ed-thumb').count(), 5);
    await shot(host, '49-edit-template', 700);

    t.step = '관리';
    await host.goto(base + '/admin');
    await host.waitForSelector('text=사용 기록');
    await host.click('#invite-btn');
    await host.waitForSelector('#invite-url');
    const invite = await host.inputValue('#invite-url');
    assert.match(invite, /\/signup\?invite=/);
    await host.click('.modal-foot .btn');
    await shot(host, '50-admin');
    await iconsOk(host, '관리');
    await host.goto(base + '/admin#log');
    await host.waitForSelector('.log td.d');
    const logged = await host.locator('.log tr:has(td.a:text-is("발표 시작")) td.d').allTextContents();
    assert.ok(logged.length && logged.every((x) => ['분기 워크숍', '행사 만족도 조사'].includes(x)), '기록에는 내부 번호가 아니라 발표 제목이 나온다: ' + logged.join(', '));
    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
    const guest = await guestCtx.newPage();
    watch(guest, 'guest');
    await guest.goto(invite);
    await guest.fill('input[autocomplete=username]', 'guest1');
    await guest.fill('input[autocomplete=name]', '새 발표자');
    await guest.fill('input[type=password]', 'guest-pass-99');
    await guest.click('button[type=submit]');
    await guest.waitForURL(/\/app/);
    await guest.waitForSelector('text=새 발표 자료 만들기');
    assert.equal(await guest.locator('.deck-title').count(), 0, '다른 사람의 자료는 보이지 않는다');
    // 비밀번호를 잊은 사람은 관리자가 만든 링크로 한 번만 다시 정한다
    await host.goto(base + '/admin');
    await host.getByRole('button', { name: '새 발표자 계정 더 보기' }).click();
    await host.getByText('비밀번호 링크 만들기').click();
    await host.waitForSelector('#invite-url');
    const reset = await host.inputValue('#invite-url');
    assert.match(reset, /\/login\?reset=/);
    await host.click('.modal-foot .btn');
    await guestCtx.clearCookies();
    await guest.goto(reset);
    await guest.fill('input[type=password]', 'guest-pass-new');
    await guest.click('button[type=submit]');
    await guest.waitForURL(/\/app/);
    await guest.goto(reset);
    await guest.waitForSelector('text=이 링크는 쓸 수 없어요');
    await guestCtx.close();

    t.step = '접속 시험';
    await host.goto(base + '/check');
    await host.waitForFunction(() => /성공 [2-9]회/.test(document.body.textContent), null, { timeout: 6000 });
    await host.waitForSelector('text=가능');
    await shot(host, '51-check');
    await iconsOk(host, '접속 시험');
    // 계정 메뉴도 어느 쪽에서나 같다
    await host.click('.user-chip');
    assert.deepEqual(await host.locator('.menu .menu-item').allTextContents(), ['관리', '내 발표 자료', '비밀번호 바꾸기', '접속 시험', '로그아웃']);
    await host.keyboard.press('Escape');

    // ================= 다른 창과 섞어 쓸 때 =================
    t.step = '편집: 다른 창과 섞어 쓰기';
    const ask = (question, options = ['가', '나']) => ({ type: 'choice', question, config: { options } });
    const make = async (title, slides) => (await hostApi('POST', '/api/presentations', { title, settings: { theme: 'paper' }, slides })).id;
    const read = (id) => hostApi('GET', '/api/presentations/' + id);
    const elsewhere = async (id, patch) => hostApi('PUT', '/api/presentations/' + id, { ...(await read(id)), base: undefined, ...patch }); // 다른 창에서 저장했다
    const begin = (id) => hostApi('POST', `/api/presentations/${id}/sessions`, {});
    const finish = (ses) => hostApi('POST', `/api/host/sessions/${ses.id}/command`, { type: 'end' });
    const comeBack = () => host.evaluate(() => window.dispatchEvent(new Event('focus'))); // 다른 창에 다녀왔다
    const later = (ms) => host.evaluate((n) => { const real = Date.now.bind(Date); Date.now = () => real() + n; }, ms); // 이 창의 시계만 앞으로 돌린다
    const edit = async (id) => { await host.goto(`${base}/edit?id=${id}`); await host.waitForSelector('.ed-thumb'); };
    const note = (words) => host.waitForSelector(`.ed-note:has-text("${words}")`, { timeout: 5000 });
    const inDialog = (label) => host.click(`.modal-foot .btn:has-text("${label}")`);
    const fastPage = async (url, sign) => { // 기다리는 대신 시계를 돌려 보는 쪽
      const p = await t.hostCtx.newPage();
      watch(p, url);
      await p.clock.install();
      await p.goto(base + url);
      await p.waitForSelector(sign);
      return p;
    };
    // 로그인이 풀린 사이 다른 창이 먼저 고쳤다: 다시 로그인하면 로그인 안내가 아니라 어느 쪽을 남길지 묻는다
    const talkId = await make('섞어 쓰는 자료', [ask('첫째'), ask('둘째')]);
    const talk = await begin(talkId);
    await edit(talkId);
    await elsewhere(talkId, { title: '다른 창의 제목' });
    await t.hostCtx.clearCookies();
    await host.fill('.title-input', '이 창의 제목');
    await note('로그인이 풀렸어요');
    await t.signIn();
    await comeBack();
    await note('다른 창에서 이 자료를 고쳤어요');
    // 그대로 발표로 돌아가려면 저장하지 못한 글을 두고 가도 되는지 한 번 묻는다
    await host.click('#start-btn:has-text("발표 이어 하기")');
    await host.waitForSelector('.modal:has-text("저장하지 못한 내용이 사라져요")');
    await inDialog('취소');
    assert.equal(await host.inputValue('.title-input'), '이 창의 제목', '취소하면 글이 그대로 있다');
    await host.click('#start-btn');
    await inDialog('그대로 발표로 가기');
    await host.waitForURL(/\/present\?s=/);
    // 편집하는 사이에 발표가 끝나면, 다음에 저장할 때 '지금 진행 중'이 사라진다
    await edit(talkId);
    await note('지금 진행 중');
    await finish(talk);
    await host.fill('.title-input', '섞어 쓰는 자료');
    await host.waitForSelector('#start-btn:has-text("발표 시작")', { timeout: 5000 });
    assert.equal(await host.locator('.ed-note').count(), 0);

    // 이미지를 올리는 동안: 저장됨이라고 하지 않고, 시작하거나 나가지 않고, 하던 일을 끊지 않는다
    const pngOf = async (name) => ({ name, mimeType: 'image/png', buffer: await host.screenshot({ clip: { x: 0, y: 0, width: 320, height: 180 } }) });
    const pics = [await pngOf('하나.png'), await pngOf('둘.png')];
    const upId = await make('이미지를 가져올 자료', [ask('첫째'), ask('둘째')]);
    await edit(upId);
    let gate;
    let letIn;
    await host.route('**/api/images', async (r) => { await gate; await r.continue(); });
    const bring = async () => { // 이미지 두 장을 가져온다. letIn()을 부를 때까지는 올리는 중이다
      gate = new Promise((r) => { letIn = r; });
      await host.click('#add-slide');
      await host.locator('.is-import input').setInputFiles(pics);
      await host.waitForSelector('.save-state:has-text("올리는 중…")');
    };
    const count = (n) => host.waitForFunction((k) => document.querySelectorAll('.ed-thumb').length === k, n, { timeout: 5000 });
    await bring();
    await host.click('#start-btn');
    await host.waitForSelector('.toast:has-text("이미지를 올리는 중이에요")');
    await host.locator('.topbar a[href="/app"]:visible').first().click();
    assert.match(host.url(), /\/edit\?id=/);
    await host.click('#q-input');
    await host.keyboard.press('End');
    await host.keyboard.type(' 질문을 적는 사이에');
    letIn();
    await count(4);
    await host.keyboard.type(' 이미지가 올라와요');
    await saved();
    got = await read(upId);
    assert.equal(got.slides[0].question, '첫째 질문을 적는 사이에 이미지가 올라와요', '치던 글이 끊기지 않는다');
    assert.ok(got.slides[3].config.imageId);
    // 유형을 고르는 사이에 이미지가 다 올라와도, 고른 유형은 고르기 시작한 슬라이드에 들어간다
    await host.locator('.ed-thumb').nth(1).click();
    await bring();
    await host.click('.type-pick');
    letIn();
    await count(6);
    await host.click('.type-card:has-text("순위 매기기")');
    await saved();
    assert.deepEqual((await read(upId)).slides.map((s) => s.type), ['choice', 'ranking', 'content', 'content', 'content', 'content']);
    await host.keyboard.press('Control+z');
    await host.keyboard.press('Control+z');
    assert.equal(await host.locator('.ed-thumb').count(), 4, '여러 장 가져오기는 되돌리기 한 번이다');
    await saved();
    await host.unroute('**/api/images');
    // 응답이 오지 않는 업로드는 1분 뒤에 그만둔다: 시작도 나가기도 못 하게 붙잡아 두지 않는다
    const stuck = await fastPage('/edit?id=' + upId, '.ed-thumb');
    await stuck.route('**/api/images', () => {});
    await stuck.click('#add-slide');
    await Promise.all([stuck.waitForRequest('**/api/images'), stuck.locator('.is-import input').setInputFiles(pics)]);
    await stuck.clock.fastForward(61000);
    await stuck.waitForSelector('.toast:has-text("너무 오래 걸려서 멈췄어요")', { timeout: 4000 });
    await stuck.waitForSelector('.save-state:has-text("저장됨")', { timeout: 4000 });
    await stuck.close();

    // 대화창을 열어 둔 사이 다른 창이 고쳤으면, 그 판을 말없이 불러오지도 덮지도 않는다
    await later(4000);
    await host.click('#settings-btn');
    await elsewhere(upId, { settings: { theme: 'night', names: true } });
    await comeBack();
    await host.waitForTimeout(400);
    await host.click('.modal .switch:has-text("승인한 질문만") .track');
    await inDialog('저장');
    await note('다른 창에서 이 자료를 고쳤어요');
    got = await read(upId);
    assert.deepEqual([got.settings.theme, got.settings.names], ['night', true], '다른 창의 설정이 남아 있다');
    await host.click('.ed-note button:has-text("새로 불러오기")');
    await saved();

    // 열어 둔 자료를 목록에서 지웠다: 새 자료로 저장하거나 목록으로 나간다
    await hostApi('DELETE', '/api/presentations/' + upId);
    await host.fill('.title-input', '지운 뒤에 고친 자료');
    await note('이 발표 자료는 지워졌어요');
    await host.click('.ed-note button:has-text("목록으로")');
    await host.waitForSelector('.modal:has-text("저장하지 못한 내용이 사라져요")');
    await shot(host, '52-edit-gone');
    await inDialog('취소');
    await host.click('.ed-note button:has-text("새 자료로 저장")');
    await host.waitForSelector('.ed-note', { state: 'detached' });
    await saved();
    const newId = new URL(host.url()).searchParams.get('id');
    assert.notEqual(newId, upId);
    got = await read(newId);
    assert.deepEqual([got.title, got.settings.theme, got.slides.length], ['지운 뒤에 고친 자료', 'night', 4]);
    assert.equal((await t.hostCtx.request.get(`${base}/img/${got.slides[3].config.imageId}`)).status(), 200, '그림도 함께 남는다');

    // 숫자 칸에 커서를 둔 채 Ctrl+S, 유형을 바꿔 글을 치고 한 번 되돌린 뒤 원래 유형으로
    const smallId = await make('작은 자료', [{ type: 'number', question: '몇 명인가요?', config: { min: 0, max: 20 } }, ask('과일', ['사과', '배'])]);
    await edit(smallId);
    await host.click('.ed-insp [aria-label="최댓값"]');
    await host.keyboard.press('Control+a');
    await host.keyboard.type('45');
    await Promise.all([host.waitForResponse((r) => r.request().method() === 'PUT', { timeout: 4000 }), host.keyboard.press('Control+s')]);
    assert.equal((await read(smallId)).slides[0].config.max, 45);
    await host.locator('.ed-thumb').nth(1).click();
    await host.click('.type-pick');
    await host.click('.type-card:has-text("주관식")');
    await host.fill('#q-input', '좋아하는 과일');
    await host.keyboard.press('Control+z');
    await host.click('.type-pick');
    await host.click('.type-card:has-text("객관식")');
    await saved();
    assert.deepEqual((await read(smallId)).slides[1].config.options, ['사과', '배'], '유형을 되돌리면 보기도 돌아온다');

    t.step = '목록: 다른 창과 섞어 쓰기';
    const resId = await make('결과를 볼 자료', [ask('첫째'), { type: 'wordcloud', question: '한 단어로', config: {} }, { type: 'quiz', question: '하나는?', config: { mode: 'select', options: ['가', '나'], correct: [0], seconds: 20 } }, ask('넷째'), ask('다섯째'), ask('여섯째')]);
    for (let i = 0; i < 7; i++) await finish(await begin(talkId));
    await host.goto(base + '/app#runs');
    await host.fill('.search input', '섞어');
    await host.evaluate((id) => { location.hash = '#runs=' + id; }, event.id);
    await host.waitForSelector('.filter-chip');
    assert.equal(await host.locator('.run').count(), 1, '다른 자료의 결과는 앞에서 찾던 말로 거르지 않는다');
    // 찾는 말이 있어도 다녀온 사이에 끝난 발표를 새로 읽는다
    const shown = await begin(newId);
    await host.goto(base + '/app');
    await host.fill('.search input', '자료');
    await host.waitForSelector('.deck.is-live');
    await finish(shown);
    await later(6000);
    await host.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await host.waitForSelector('.deck.is-live', { state: 'detached', timeout: 4000 });
    assert.equal(await host.evaluate(() => document.activeElement.value), '자료', '찾기 칸에 두었던 커서도 그대로다');
    // 자료가 여섯 개로 줄면 찾기 칸이 필요 없지만, 찾는 말이 남아 있으면 지울 수 있게 그대로 둔다
    await host.click('[aria-label="작은 자료 더 보기"]');
    await host.click('.menu-item:has-text("삭제")');
    await inDialog('삭제');
    await host.waitForSelector('[aria-label="작은 자료 더 보기"]', { state: 'detached' });
    assert.match(await host.textContent('.hd p'), /발표 자료 6개/);
    assert.equal(await host.inputValue('.search input'), '자료');
    // 미리 보기를 연 채 뒤로 가면 대화창도 닫힌다
    await host.click('text=템플릿으로 시작');
    await host.click('.tpl:has-text("교육 이해도 퀴즈")');
    await host.waitForSelector('.modal .tp-slide');
    await host.goBack();
    await host.waitForSelector('.modal', { state: 'detached', timeout: 3000 });

    t.step = '결과: 다른 창과 섞어 쓰기';
    const first = await begin(resId);
    const sendOne = await t.guests(first.code, 3);
    const goNext = () => hostApi('POST', `/api/host/sessions/${first.id}/command`, { type: 'next' });
    await goNext();
    await sendOne(0, [0]);
    await goNext();
    const res = await fastPage('/results?s=' + first.id, '.rp-live');
    await res.click('[data-view=quiz]');
    for (let i = 0; i < 3; i++) await sendOne(i, ['도전', '협업']);
    await res.clock.fastForward(6100);
    await res.waitForFunction(() => /3명 참여/.test(document.querySelector('[data-type=wordcloud] .res-meta').textContent));
    await res.click('[data-view=all]');
    await res.waitForFunction(() => document.querySelectorAll('[data-type=wordcloud] .vz-word').length === 2, null, { timeout: 4000 }); // 감춰 둔 사이에 첫 답이 온 그림
    await res.click('.btn:has-text("모두 표로 보기")');
    await res.click('.btn:has-text("질문으로 이동")');
    await finish(first);
    await res.clock.fastForward(6100);
    await res.waitForSelector('.rp-live', { state: 'detached' });
    assert.equal(await res.locator('.btn:has-text("표 모두 접기")').count(), 1, '표가 열려 있으면 단추는 접기라고 말한다');
    await res.click('.menu-item:has-text("6. 여섯째")');
    await res.waitForFunction(() => window.scrollY > 0, null, { timeout: 3000 }); // 열어 둔 메뉴는 새로 지은 쪽에서도 쓸 수 있다
    // 지운 결과: 내려받는다고 말하지 않고, 진행 중이라고도 하지 않는다
    await hostApi('DELETE', '/api/sessions/' + first.id);
    await res.click('.btn:has-text("엑셀로 내려받기")');
    await res.click('.modal-foot .btn:has-text("내려받기")');
    await res.waitForSelector('text=결과를 찾지 못했어요', { timeout: 4000 });
    assert.equal(await res.locator('.toast').count(), 0);
    await res.close();
    const second = await begin(resId);
    const res2 = await fastPage('/results?s=' + second.id, '.rp-live');
    await hostApi('DELETE', '/api/sessions/' + second.id);
    await res2.clock.fastForward(6100);
    await res2.waitForSelector('text=결과를 찾지 못했어요', { timeout: 4000 });
    await res2.close();

    t.step = '관리: 다른 창과 섞어 쓰기';
    const rules = async () => Object.values((await hostApi('GET', '/api/admin/overview')).settings);
    const saveRules = async (words) => { await host.click('.adm-form button[type=submit]'); await host.waitForSelector(words); };
    await host.goto(base + '/admin#settings');
    await host.waitForSelector('.adm-form');
    await hostApi('PUT', '/api/admin/settings', { retentionDays: 90, bannedWords: ['바보'] }); // 다른 창에서 금칙어를 넣었다
    await host.fill('.adm-form input', '400');
    await saveRules('.toast:has-text("설정을 저장했어요")');
    assert.deepEqual(await rules(), [400, ['바보']], '기간만 고치면 그사이 들어온 금칙어가 남는다');
    await hostApi('PUT', '/api/admin/settings', { retentionDays: 400, bannedWords: ['바보', '멍청이'] });
    await host.fill('.adm-form textarea', '바보\n얼간이');
    await host.click('.adm-tabs a:has-text("사용 기록")');
    await host.click('.adm-tabs a:has-text("설정")');
    assert.equal(await host.inputValue('.adm-form textarea'), '바보\n얼간이', '다른 묶음을 보고 와도 치던 것이 남는다');
    await saveRules('.adm-form .error-text:has-text("다른 창에서 금칙어를 고쳤어요")');
    assert.deepEqual(await rules(), [400, ['바보', '멍청이']]);
    await host.click('.adm-form .btn:has-text("지금 목록 불러오기")');
    assert.equal(await host.inputValue('.adm-form textarea'), '바보\n멍청이\n얼간이', '지금 목록에 여기서 고친 것을 더한다');
    await saveRules('.toast:has-text("설정을 저장했어요")');
    assert.deepEqual(await rules(), [400, ['바보', '멍청이', '얼간이']]);
    const third = await begin(resId);
    await host.goto(base + '/admin');
    await host.click('.adm-tabs a:has-text("진행 중")');
    await host.waitForSelector('.rowx');
    await finish(third);
    await host.click('.btn:has-text("발표 끝내기")');
    await inDialog('발표 끝내기');
    await host.waitForSelector('text=지금 진행 중인 발표가 없어요', { timeout: 4000 }); // 이미 끝난 발표는 까닭을 말하고 목록에서 뺀다

    t.step = '브라우저의 뒤로 가기';
    // 사람이 쓰는 브라우저는 뒤로 가면 떠나던 쪽을 그대로 되살린다. 시험용 브라우저는 늘 새로 읽으므로, 되살리게 켠 브라우저를 따로 띄운다
    const keeper = await require('playwright').chromium.launch({ channel: 'chromium', ignoreDefaultArgs: ['--disable-back-forward-cache'] });
    try {
      const ctx = await keeper.newContext();
      await ctx.request.post(base + '/api/login', { data: { login: 'admin', password: 'admin-pass-1234' } });
      const p = await ctx.newPage();
      watch(p, '뒤로 가기');
      const leaveAndBack = async (button, url, sign) => {
        await p.evaluate(() => window.addEventListener('pageshow', (e) => { window.__kept = e.persisted; }));
        await p.click(button);
        await p.waitForURL(url);
        await p.waitForSelector(sign);
        await p.goBack({ waitUntil: 'commit' }); // 되살린 쪽에는 load가 다시 오지 않는다
        await p.waitForFunction(() => window.__kept === true, null, { timeout: 4000 });
      };
      await p.goto(base + '/app');
      await p.waitForSelector('.deck-title');
      await leaveAndBack('#new-deck', /\/edit\?id=/, '.ed-thumb');
      await p.click('#new-deck');
      await p.waitForURL(/\/edit\?id=/, { timeout: 4000 }); // 새 발표 자료를 또 만들 수 있다
      await p.goto(`${base}/edit?id=${resId}`);
      await p.waitForSelector('.ed-thumb');
      await leaveAndBack('#start-btn', /\/present\?s=/, '.lobby');
      await p.click('#start-btn:has-text("발표 이어 하기")', { timeout: 4000 }); // 단추가 꺼진 채로 남지 않는다
      await p.waitForURL(/\/present\?s=/, { timeout: 4000 });
    } finally {
      await keeper.close();
    }
  },
  // 대기실, 객관식, 워드클라우드, 주관식과 공감 투표, 척도
  async polls(t) {
    const { base, browser, watch, shot, iconsOk, host, hostApi, key, waitHost, submit, slideIs, players } = t;
    await t.login();
    // ================= 발표 시작: 대기실 =================
    t.step = '대기실';
    const made = await hostApi('POST', '/api/presentations', { title: '분기 워크숍', settings: { theme: 'paper', qna: 'all', quizBoard: 'each' }, slides: deck(await uploadPlan(t)) });
    const DECK = deck('-');
    await host.goto(`${base}/edit?id=${made.id}`);
    await host.waitForSelector('.ed-thumb');
    await host.click('#start-btn');
    await host.waitForURL(/\/present\?s=/);
    const sid = new URL(host.url()).searchParams.get('s');
    await host.waitForSelector('.lobby-code');
    const code = (await host.textContent('.lobby-code')).replace(/\D/g, '');
    assert.match(code, /^\d{6}$/);
    await shot(host, '07-lobby-empty');

    const names = ['', '이두리', '박세찌'];
    for (let i = 0; i < 3; i++) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: SCALE });
      const p = await ctx.newPage();
      watch(p, 'player' + i);
      if (i === 0) {
        // 첫 화면에서 코드를 직접 입력
        await p.goto(base + '/');
        await shot(p, '08-index');
        await p.fill('.code-input', code); // 여섯 자리를 채우면 누르지 않아도 들어간다
        await p.waitForURL(/\/j\/\d{6}/);
      } else await p.goto(`${base}/j/${code}${i === 2 ? '?net=poll' : ''}`);
      await p.waitForSelector('.join-ava');
      if (i === 0) {
        const before = await p.getAttribute('.join-ava .ava', 'data-code');
        const firstName = await p.inputValue('.name-row input');
        assert.ok(firstName.length >= 3, '들어오자마자 캐릭터에 맞는 이름이 채워져 있다');
        await p.click('.join-ava'); // 다른 캐릭터로
        await p.waitForFunction((b) => document.querySelector('.join-ava .ava').dataset.code !== b, before); // 누르면 반드시 다른 캐릭터가 나온다
        names[0] = await p.inputValue('.name-row input');
        assert.ok(names[0].length >= 3, '추천 별명이 채워진다');
        assert.equal(await p.locator('.btn.primary:visible').count(), 1, '입장 화면의 으뜸 버튼은 하나뿐이다');
        await shot(p, '09-join');
      } else await p.fill('.name-row input', names[i]);
      await p.click('.join-form button[type=submit]');
      await p.waitForSelector('text=환영해요');
      players.push(p);
    }
    const [a, b, c] = players;
    await shot(a, '10-player-lobby');
    await host.waitForFunction(() => document.querySelectorAll('.lobby .l-person').length === 3, null, { timeout: 5000 });
    assert.deepEqual((await host.locator('.lobby .l-person .l-name').allTextContents()).sort(), [...names].sort());
    await shot(host, '11-lobby', 800);
    // 기다리는 동안 보낸 반응은 대기실 위로 떠오른다
    await a.locator('.rx-btn').nth(0).click();
    await host.waitForSelector('.st-rx span', { state: 'attached', timeout: 4000 });
    assert.ok(await host.evaluate(() => Number(getComputedStyle(document.querySelector('.st-rx')).zIndex) > Number(getComputedStyle(document.querySelector('.lobby')).zIndex)), '반응이 대기실에 가려지지 않는다');
    // 같은 이름은 쓸 수 없다
    const dupCtx = await browser.newContext({ viewport: { width: 390, height: 800 } });
    const dup = await dupCtx.newPage();
    await dup.goto(`${base}/j/${code}`);
    await dup.waitForSelector('.join-ava');
    await dup.fill('.name-row input', '이두리');
    await dup.click('.join-form button[type=submit]');
    await dup.waitForSelector('.join-form .error-text:not(.hidden)');
    await dupCtx.close();

    // ================= 객관식 =================
    t.step = '객관식';
    await host.click('#start-btn');
    await host.waitForSelector('.lobby', { state: 'detached' });
    await slideIs('객관식');
    // 무대와 휴대폰이 같은 테마·같은 방(슬라이드 유형)을 입는다
    assert.ok(await host.evaluate(() => document.body.classList.contains('theme-paper') && document.querySelector('.stage').dataset.room === 'poll'));
    assert.ok(await a.evaluate(() => document.body.classList.contains('theme-paper') && document.querySelector('.phone').dataset.room === 'poll'));
    // 응답 받는 중: 보기는 먼저 보이고, 진행 캐릭터가 몇 명이 답했는지 센다. 발표자용 도구는 화면에 없다
    await host.waitForSelector('.st-collect:not(.is-off)');
    assert.equal(await host.locator('.st-viz .vz-row').count(), 4, '첫 응답 전에도 보기가 보인다');
    assert.equal(await host.textContent('.st-collect .st-hero b'), '0');
    assert.ok(await host.evaluate(() => {
      const right = Math.max(...[...document.querySelectorAll('.st-viz .vz-row-label')].map((x) => x.getBoundingClientRect().right));
      return document.querySelector('.st-main').dataset.collect === 'side' && right < document.querySelector('.st-bubble').getBoundingClientRect().left;
    }), '보기를 읽는 동안 진행 캐릭터는 보기 오른쪽에 선다');
    assert.equal(await host.locator('.stage kbd').count(), 0, '청중이 보는 화면에 키 이름이 없다');
    assert.equal(await a.locator('.pl-foot .btn').count(), 1, '답하는 동안 아래에는 보내기 하나만 있다');
    assert.equal(await a.locator('.rx-btn').count(), 0, '답하는 동안에는 반응 버튼이 없다');
    await shot(a, '12-player-choice');
    await shot(host, '12b-collecting');
    await a.locator('.opt').nth(0).click(); await submit(a);
    await host.waitForFunction(() => document.querySelector('.st-collect .st-hero b').textContent === '1'); // 1/3 = 40% 미만이라 아직 세는 중
    assert.ok(await host.evaluate(() => !document.querySelector('.st-collect').classList.contains('is-off')));
    await b.locator('.opt').nth(0).click(); await submit(b);
    await c.locator('.opt').nth(2).click(); await submit(c);
    await c.waitForSelector('text=잘 받았어요');
    await waitHost(() => [...document.querySelectorAll('.st-viz .vz-row-val .vz-n')].map((x) => x.textContent).join(',') === '2,0,1,0');
    await host.waitForSelector('.st-collect.is-off', { state: 'attached' }); // 충분히 모이면 진행 캐릭터가 물러나고 결과가 무대를 채운다
    // 막대 옆에는 수와 비율이 함께 선다(0명인 줄에는 비율이 없다): 답이 몰려온 뒤에도, 하나만 바뀐 뒤에도, 가렸다가 보인 뒤에도
    const shares = (want) => waitHost((w) => [...document.querySelectorAll('.st-viz .vz-row')].map((x) => `${x.querySelector('.vz-row-val').textContent} ${x.querySelector('.vz-row-sub').textContent}`.trim()).join(', ') === w, want);
    await shares('2명 67%, 0명, 1명 33%, 0명');
    assert.equal(await host.locator('.st-viz .vz-row.is-zero').count(), 2, '아무도 고르지 않은 보기에는 막대가 없다');
    assert.match((await host.textContent('.st-meter')).replace(/\s+/g, ' '), /3명 중 3명 ?응답/, '아랫줄은 몇 명이 답했는지 센다');
    // 보기 i의 색은 휴대폰과 무대에서 같다
    const barColors = await host.evaluate(() => [...document.querySelectorAll('.st-viz .vz-row-bar')].map((x) => getComputedStyle(x).backgroundColor));
    assert.equal(new Set(barColors).size, 4, '보기마다 색이 다르다: ' + barColors);
    // 반응
    await a.locator('.rx-btn').nth(0).click();
    await b.locator('.rx-btn').nth(1).click();
    await host.waitForSelector('.st-rx span', { state: 'attached', timeout: 4000 });
    await host.mouse.move(400, 760);
    await host.waitForFunction(() => document.querySelector('.st').classList.contains('tools-on')); // 발표자 도구는 마우스를 아래로 가져갈 때만 나온다
    await iconsOk(host, '발표 화면');
    await iconsOk(a, '참가자 화면');
    await shot(host, '13-choice', 500);
    await shot(c, '14-player-submitted');
    // 고치기
    await c.click('text=응답 고치기');
    await c.locator('.opt').nth(1).click(); await submit(c);
    await shares('2명 67%, 1명 33%, 0명, 0명');
    // H: 결과 숨김, C: 응답 닫기, 타이머
    await key('h');
    await host.waitForSelector('.st-hero');
    await waitHost(() => document.querySelectorAll('.st-viz .vz-row').length === 4 && !document.querySelector('.st-viz .vz-row:not(.is-zero)')); // 가린 동안에는 보기만 남고 수는 보이지 않는다
    assert.equal(await host.textContent('.st-collect .st-hero b'), '3', '가린 동안에도 몇 명이 답했는지는 센다');
    await key('h');
    await shares('2명 67%, 1명 33%, 0명, 0명');
    await host.waitForSelector('.st-collect.is-off', { state: 'attached' });
    await key('c');
    await a.waitForSelector('text=응답이 마감됐어요');
    await key('c');
    await a.waitForSelector('text=잘 받았어요');
    await key('9'); // 10초 카운트다운
    await host.waitForSelector('.st-clock');
    await a.waitForFunction(() => !document.querySelector('.pl-timer').classList.contains('hidden'));
    await key('0');
    await host.waitForSelector('.st-clockwrap.hidden', { state: 'attached' });
    // 모든 슬라이드에서 질문 받기: 참가자가 질문을 올리고 발표자가 Q로 본다
    await b.click('.qna-fab');
    await b.fill('.sheet textarea', '오늘 자료는 공유되나요?');
    await b.click('.sheet .q-form .btn');
    await b.waitForSelector('.sheet .q-item');
    await shot(b, '15-player-qna-sheet');
    await b.click('.sheet .icon-btn');
    await host.keyboard.press('q');
    await host.waitForSelector('.qpanel .vz-qrow');
    await shot(host, '16-qpanel');
    await host.keyboard.press('Escape');
    await host.waitForSelector('.qpanel', { state: 'detached' });
    // 단축키 목록, 시험 응답, 빈 화면
    await host.keyboard.press('k');
    await host.waitForSelector('.keys');
    await shot(host, '17-keys');
    await host.keyboard.press('Escape');
    await host.keyboard.press('t');
    await host.waitForSelector('.chip.test');
    await host.keyboard.press('t');
    await host.waitForSelector('.chip.test', { state: 'detached' });
    await host.keyboard.press('b');
    await host.waitForSelector('.blank');
    await host.keyboard.press('b');
    await host.waitForSelector('.blank', { state: 'detached' });
    // 키를 눌러도, 마우스가 화면 위쪽에서 움직여도 발표자 도구는 청중 화면에 나오지 않는다
    await host.mouse.move(700, 300);
    await host.waitForFunction(() => !document.querySelector('.st').classList.contains('tools-on'), null, { timeout: 9000 });
    await key('h');
    await key('h');
    await host.mouse.move(720, 320);
    await host.waitForSelector('.st.tools-peek .st-handle'); // 대신 작은 손잡이가 도구가 있는 곳을 알려 준다
    assert.ok(await host.evaluate(() => !document.querySelector('.st').classList.contains('tools-on')), '키 입력과 위쪽 마우스 움직임은 도구 모음을 부르지 않는다');

    // 슬라이드 목록에서 골라 이동했다가 돌아온다
    await host.mouse.move(300, 780);
    await host.click('.tool:has-text("슬라이드")');
    await host.waitForSelector('.menu-item.on');
    assert.equal(await host.locator('.menu-item').count(), DECK.length);
    await shot(host, '17b-slide-list');
    await host.click('.menu-item:has-text("5. 다음 분기 우선순위")');
    await slideIs('순위 매기기');
    await host.click('.tool:has-text("슬라이드")');
    await host.click('.menu-item:has-text("1. 오늘 워크숍")');
    await slideIs('객관식');
    await a.waitForSelector('text=잘 받았어요'); // 돌아와도 내 응답은 그대로

    // 연결이 끊긴 동안 누른 다음 키는 잃지 않고, 이어지면 한 번만 넘어간다
    await t.hostCtx.route('**/api/**', (r) => r.abort());
    await host.waitForTimeout(400);
    await host.keyboard.press('ArrowRight');
    await host.waitForSelector('.st-slide .st-conn:not(.hidden)');
    assert.equal(await host.locator('.toast').count(), 0, '끊긴 것을 오류 문구로 알리지 않는다');
    await t.hostCtx.unroute('**/api/**');
    await slideIs('워드클라우드');
    await host.waitForSelector('.st-slide .st-conn.hidden', { state: 'attached' });
    // 차트를 그리다가 오류가 나도 갱신은 이어지고, 그릴 수 있게 되면 스스로 다시 그린다
    await host.evaluate(() => { const draw = Viz.draw; Viz.draw = () => { Viz.draw = draw; throw new Error('시험용 오류'); }; });
    await key('ArrowLeft');
    await slideIs('객관식');
    await host.waitForSelector('.st-viz .vz-row');
    assert.equal(t.problems.filter((x) => /시험용 오류/.test(x)).length, 1, '그리다가 난 오류는 기록에 남는다');
    t.problems.splice(0, t.problems.length, ...t.problems.filter((x) => !/시험용 오류/.test(x)));

    // ================= 워드클라우드 (여러 번 보내기) =================
    t.step = '워드클라우드';
    await key('Space');
    await slideIs('워드클라우드');
    for (const [p, words] of [[a, ['신뢰', '도전', '유쾌']], [b, ['신뢰', '도전']], [c, ['신뢰', '끈기', '속도']]]) {
      for (const [i, w] of words.entries()) await p.locator('.word-in').nth(i).fill(w);
      await submit(p);
    }
    await a.click('text=하나 더 보내기');
    await a.locator('.word-in').nth(0).fill('성장');
    await submit(a);
    await waitHost(() => document.querySelectorAll('.vz-word').length === 6);
    await shot(host, '18-wordcloud', 1300);
    const sizes = await host.evaluate(() => Object.fromEntries([...document.querySelectorAll('.vz-word')].map((w) => [w.textContent, parseFloat(w.style.fontSize)])));
    assert.ok(sizes['신뢰'] > sizes['도전'] && sizes['도전'] > sizes['끈기'], '많이 나온 단어가 더 크다: ' + JSON.stringify(sizes));
    const boxes = await host.evaluate(() => [...document.querySelectorAll('.vz-word')].map((w) => { const r = w.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const [x1, y1, x2, y2] = boxes[i]; const [u1, v1, u2, v2] = boxes[j];
      assert.ok(x2 <= u1 || u2 <= x1 || y2 <= v1 || v2 <= y1, '단어가 서로 겹치지 않는다');
    }
    // 결과를 가렸다 다시 보여도 단어는 있던 자리에 있던 색으로 선다
    const spots = () => host.evaluate(() => [...document.querySelectorAll('.vz-word')].map((w) => { const r = w.getBoundingClientRect(); return [w.textContent, Math.round(r.left), Math.round(r.top), getComputedStyle(w).color].join(' '); }).sort());
    const before = await spots();
    await key('h');
    await waitHost(() => !document.querySelector('.vz-word'));
    await key('h');
    await waitHost(() => document.querySelectorAll('.vz-word').length === 6);
    await host.waitForTimeout(1200);
    assert.deepEqual(await spots(), before);

    // ================= 주관식 =================
    t.step = '주관식';
    await key('Space');
    await slideIs('주관식');
    await host.keyboard.press('Enter'); // 아직 아무도 답하지 않았다: 고를 의견이 없으면 공감 투표를 시작하지 않는다(응답만 막힌다)
    await host.waitForSelector('.toast:has-text("응답이 들어오면 공감 투표를 시작할 수 있어요")');
    for (const [p, t] of [[a, '회의 시간을 절반으로 줄이면 좋겠습니다'], [b, '<img src=x onerror=alert(1)> 문서화를 더 잘하고 싶어요'], [c, '재택 근무일을 유연하게']]) {
      await p.fill('textarea', t);
      await submit(p);
    }
    await waitHost(() => document.querySelectorAll('.vz-card').length === 3);
    assert.equal(await host.locator('.vz-card img').count(), 0, '응답은 글자로만 표시된다');
    await shot(host, '19-open', 1400);
    const cardFont = () => host.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.st-viz .vz-card > span')).fontSize) / (innerWidth / 177.78));
    const fontOpen = await cardFont();
    assert.ok(fontOpen > 5, `응답이 셋뿐이면 글자가 크다 (${fontOpen.toFixed(1)}u)`);
    // 아랫줄의 글은 도구 모음 밑으로 들어가지 않는다: 창이 좁고 도구가 가장 많은 이 슬라이드에서 잰다
    const laneOk = async (when) => {
      const was = host.viewportSize();
      await host.setViewportSize({ width: 1280, height: 720 });
      await host.waitForTimeout(450);
      const gap = await host.evaluate(() => {
        const box = (n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect(); };
        const bar = document.querySelector('.st-tools').getBoundingClientRect();
        return [bar.left - box(document.querySelector('.st-prog')).right, box(document.querySelector('.st-status')).left - bar.right];
      });
      assert.ok(Math.min(...gap) >= 8, `${when}: 도구 모음과 떨어져 있다 ${gap.map(Math.round)}`);
      await host.setViewportSize(was);
      await host.waitForTimeout(450);
    };
    await laneOk('응답을 모을 때');
    // 공감 투표: Enter로 시작 → 서로의 응답에 공감 → Enter로 마감
    await a.waitForSelector('text=공감 투표가 시작돼요');
    await key('Enter');
    for (const p of players) await p.waitForSelector('.vote-item');
    assert.equal(await a.locator('.vote-item').count(), 3);
    await a.locator('.vote-item:has-text("재택 근무일")').click();
    await a.waitForSelector('.vote-item.on');
    await a.locator('.vote-item:has-text("문서화")').click();
    await a.waitForFunction(() => document.querySelectorAll('.vote-item.on').length === 2);
    assert.match(await a.textContent('.vote-left'), /모두 썼어요/);
    assert.ok(await a.locator('.vote-item:not(.on)').first().isDisabled(), '공감을 다 쓰면 더 고를 수 없다');
    await b.locator('.vote-item:has-text("재택 근무일")').click();
    assert.ok(await c.locator('.vote-item:has-text("재택 근무일")').isDisabled(), '내 응답에는 공감할 수 없다');
    await c.locator('.vote-item:has-text("회의 시간")').click(); // 폴링으로 참가한 기기
    await c.waitForSelector('.vote-item.on');
    await shot(a, '19b-player-voting');
    await waitHost(() => {
      const cards = [...document.querySelectorAll('.vz-card')].sort((x, y) => x.style.order - y.style.order);
      return cards.length === 3 && /재택/.test(cards[0].textContent) && cards[0].querySelector('.vz-cvotes').lastChild.textContent === '2';
    });
    await host.waitForSelector('.chip:has-text("3명 투표")');
    await laneOk('투표 중');
    await shot(host, '19c-open-voting', 700);
    assert.ok(Math.abs(await cardFont() - fontOpen) < 0.1, '공감 투표를 시작해도 응답 글자가 작아지지 않는다');
    await key('Enter'); // 투표 마감
    await a.waitForSelector('text=투표가 끝났어요');
    await a.waitForSelector('.vote-item.top');
    assert.match(await a.textContent('.vote-item.top'), /재택 근무일/);
    await shot(a, '19d-player-vote-result');
    // 너무 일찍 시작한 투표: 마감을 풀면 응답을 받던 때로 돌아가고, 받은 공감은 남는다
    await waitHost(() => /다시 받기/.test(document.querySelector('.st-tools').textContent));
    await host.waitForTimeout(700); // 방금 바뀐 단추를 모르고 누른 것은 흘려보낸다
    await key('c');
    await a.waitForSelector('text=응답 고치기');
    assert.equal(await a.locator('.vote-item').count(), 0);
    await host.waitForTimeout(700);
    await key('Enter');
    await a.waitForFunction(() => document.querySelectorAll('.vote-item.on').length === 2);
    await host.waitForTimeout(700);
    await key('Enter');
    await a.waitForSelector('text=투표가 끝났어요');

    // ================= 척도 =================
    t.step = '척도';
    await key('Space');
    await slideIs('척도');
    await host.waitForSelector('.st-main.has-side .st-viz'); // 답을 기다리는 동안에도 문항이 보이고, 진행 캐릭터는 오른쪽에 선다
    for (const [p, vals] of [[a, [5, 4, 3]], [b, [4, 4, 2]], [c, [5, 3, 2]]]) {
      for (const [i, v] of vals.entries()) await p.locator('.rate').nth(i).locator('.rate-btns button').nth(v - 1).click();
      await submit(p);
    }
    await waitHost(() => [...document.querySelectorAll('.vz-avg')].map((x) => x.textContent).join(',') === '4.7,3.7,2.3');
    await shot(host, '20-scale', 900);
    await shot(a, '21-player-scale-done');

    // ================= 여러 쪽이 된 쪽지 벽 =================
    // 길고 짧은 답 19개. 둘째 쪽을 보는 동안 다섯 개가 하나씩 더 와도 쪽지는 칸 안에 있고, 보던 쪽지와 쪽 번호는 제자리다
    t.step = '쪽지 벽';
    const wallDeck = await t.hostApi('POST', '/api/presentations', { title: '쪽지 벽', settings: { theme: 'paper' }, slides: [...['grid', 'bubbles'].map((layout) => ({ type: 'open', question: '회사에 바라는 점을 적어 주세요', config: { layout } })),
      { type: 'quiz', question: '우리나라에서 가장 높은 산은?', config: { mode: 'type', answers: ['한라산'], seconds: 60 } }] });
    const wallRun = await t.hostApi('POST', `/api/presentations/${wallDeck.id}/sessions`, {});
    const wallGuest = await t.guests(wallRun.code, 24);
    const note = (i) => `${i + 1}번 ` + ['신규 고객에게 보여 줄 짧은 소개 영상이 있으면 좋겠습니다. 지금은 종이 자료뿐이라 첫인상을 남기기 어려워요.', '칭찬 게시판', '회의는 30분 안에 끝내면 좋겠어요'][i % 3];
    const answerAs = (i) => wallGuest(i, note(i));
    const wallNow = () => host.evaluate(() => {
      const box = document.querySelector('.st-viz').getBoundingClientRect();
      const cards = [...document.querySelectorAll('.st-viz .vz-card')];
      const next = document.querySelector('.vz-page:last-child').getBoundingClientRect();
      return {
        out: cards.filter((c) => { const b = c.getBoundingClientRect(); return b.top < box.top - 1 || b.bottom > box.bottom + 1 || b.left < box.left - 1 || b.right > box.right + 1; }).length,
        fresh: cards.filter((c) => c.classList.contains('is-new')).length,
        notes: cards.sort((x, y) => x.style.order - y.style.order).map((c) => c.firstChild.textContent.match(/^\d+/)[0]).join(' '),
        pager: [next.left, next.top].map(Math.round).join(),
        page: document.querySelector('.vz-pages b').textContent,
        focused: !!document.activeElement.closest('.vz-page'),
      };
    });
    await host.goto(`${t.base}/present?s=${wallRun.id}`);
    for (const layout of ['grid', 'bubbles']) {
      await t.hostApi('POST', `/api/host/sessions/${wallRun.id}/command`, { type: 'next' });
      await waitHost((cls) => document.querySelector('.st-viz .vz-open.' + cls), 'is-' + layout);
      for (let i = 0; i < 19; i++) await answerAs(i);
      await waitHost(() => /모두 19개/.test((document.querySelector('.vz-open-more') || {}).textContent));
      await host.waitForTimeout(700);
      const first = await wallNow();
      assert.equal(first.out, 0, layout + ': 첫 쪽의 쪽지가 칸 안에 있다');
      await host.click('.vz-page:last-child');
      await waitHost(() => /^2 /.test(document.querySelector('.vz-pages b').textContent));
      await host.waitForTimeout(400);
      const second = await wallNow();
      assert.ok(!second.focused, '마우스로 누른 쪽 단추에는 초점이 남지 않는다');
      for (let i = 19; i < 24; i++) {
        await answerAs(i);
        await waitHost((n) => document.querySelector('.vz-open-more').textContent.includes(`모두 ${n}개`), i + 1);
        assert.deepEqual(await wallNow(), { ...second, out: 0, fresh: 0, pager: first.pager }, `${layout}: 둘째 쪽을 보는 동안 ${i + 1}번째 답이 와도 벽이 그대로다`);
      }
      await shot(host, layout === 'grid' ? '19e-open-wall' : '19f-open-wall-bubbles', 300);
      for (let i = 0; i < 8; i++) await host.keyboard.press('ArrowDown'); // 마지막 쪽까지: 아래로 갈수록 먼저 온 답이다
      await host.waitForTimeout(400);
      const last = await wallNow();
      assert.ok(last.out === 0 && last.pager === first.pager && / 1$/.test(' ' + last.notes), `${layout}: 마지막 쪽에서도 쪽 번호가 제자리다: ${JSON.stringify(last)}`);
    }

    // ================= 직접 입력 퀴즈: 줄로 세우지 못한 답도 모두 센다 =================
    t.step = '직접 입력 퀴즈의 나머지';
    const wallCmd = (type) => t.hostApi('POST', `/api/host/sessions/${wallRun.id}/command`, { type });
    await wallCmd('next');
    await wallCmd('reveal');
    await waitHost(() => document.querySelector('.st-main').dataset.phase === 'open');
    for (let i = 0; i < 16; i++) await wallGuest(i, i < 2 ? '한라산' : `${['설악', '지리', '백두', '북한', '태백', '덕유', '소백', '관악', '오대', '치악', '계룡', '가야', '무등', '팔공'][i - 2]}산`);
    await wallCmd('reveal');
    await host.waitForSelector('.vz-rows-note');
    assert.equal(await host.textContent('.vz-rows-note'), '그 밖의 답 8가지 · 8명', '16명: 정답 2명, 한 명씩 여섯 줄, 나머지 8명');
    await shot(host, '19g-typed-rest', 900);
  },
  // 순위, 100점, 2x2, 핀, 숫자
  async more(t) {
    const { shot, host, key, waitHost, submit, setRange, slideIs, players } = t;
    await t.login();
    t.step = '앞 장 채우기';
    await t.startAt(4);
    const [a, b, c] = players;

    // ================= 순위 =================
    t.step = '순위';
    await slideIs('순위 매기기');
    for (const [p, order] of [[a, [2, 0, 1, 3]], [b, [2, 1, 0, 3]], [c, [0, 2, 1, 3]]]) {
      for (const i of order) await p.locator('.rank-opt').nth(i).click();
      if (p === b) await shot(b, '22-player-ranking');
      await submit(p);
    }
    await waitHost(() => { const r = [...document.querySelectorAll('.vz-row')].sort((x, y) => x.style.order - y.style.order); return r.length === 4 && /자동화/.test(r[0].textContent) && /문서 정리/.test(r[3].textContent) && r.map((x) => x.querySelector('.vz-row-n').textContent).join(',') === '1,2,3,4'; }); // 번호표는 순위다(두 사람만 답했을 때는 둘이 함께 2위였다)
    await shot(host, '23-ranking', 900);

    // ================= 100점 나누기 =================
    t.step = '100점';
    await key('Space');
    await slideIs('100점 나누기');
    for (const [p, pts] of [[a, [50, 30, 20]], [b, [20, 80, 0]], [c, [100, 0, 0]]]) {
      for (const [i, v] of pts.entries()) await setRange(p, i, v);
      if (p === a) {
        await setRange(a, 2, 90); // 합계가 100을 넘지 않게 잘린다
        assert.equal(await a.locator('input[type=range]').nth(2).inputValue(), '20');
        await shot(a, '24-player-points');
      }
      await submit(p);
    }
    await waitHost(() => [...document.querySelectorAll('.vz-row')].sort((x, y) => x.style.order - y.style.order).map((r) => r.querySelector('.vz-row-val').textContent).join(',') === '57%,37%,7%');
    await shot(host, '25-points', 900);

    // ================= 2x2 =================
    t.step = '2x2';
    await key('Space');
    await slideIs('2x2');
    await host.waitForSelector('.st-main.has-side .st-viz');
    for (const [p, v] of [[a, [2, 9, 8, 3]], [b, [4, 9, 6, 3]], [c, [3, 6, 7, 3]]]) {
      for (const [i, x] of v.entries()) await setRange(p, i, x);
      await submit(p);
    }
    await waitHost(() => [...document.querySelectorAll('.st-viz .vz-grid-dot:not(.is-off)')].map((x) => (x.getAttribute('aria-label') || '').split(': ')[1]).join(' | ') === '노력 3.0, 효과 8.0 | 노력 7.0, 효과 3.0');
    assert.equal(await host.locator('.st-viz .vz-grid-chip:not(.is-off)').count(), 2, '이름표가 원판 옆에 붙는다');
    await shot(host, '26-grid', 900);

    // ================= 이미지에 핀 =================
    t.step = '핀';
    await key('Space');
    await slideIs('이미지에 핀');
    await host.waitForSelector('.st-main.has-side .st-viz');
    for (const [p, pos] of [[a, [0.75, 0.3]], [b, [0.7, 0.25]], [c, [0.2, 0.75]]]) {
      const box = await p.locator('.pin-box').boundingBox();
      await p.mouse.click(box.x + box.width * pos[0], box.y + box.height * pos[1]);
      if (p === a) await shot(a, '27-player-pin');
      await submit(p);
    }
    await waitHost(() => document.querySelectorAll('.vz-pin-layer i').length === 3);
    await key('Enter'); // 정답 영역 공개
    await host.waitForSelector('.vz-pin-area:not(.hidden)');
    assert.match(await host.textContent('.vz-pin-note'), /2명이 맞혔어요/);
    await shot(host, '28-pin', 600);
    for (const p of [a, b]) await p.waitForSelector('text=맞혔어요'); // 정답이 공개되면 휴대폰에도 결과가 온다
    await c.waitForSelector('text=아쉬워요');
    assert.equal(await c.locator('.pin-ok').count(), 1, '휴대폰에도 정답 자리가 표시된다');

    // ================= 숫자 맞히기 =================
    t.step = '숫자';
    await key('Space');
    await slideIs('숫자 맞히기');
    for (const [p, v] of [[a, 7], [b, 8], [c, 12]]) {
      await setRange(p, 0, v);
      if (p === a) await shot(a, '29-player-number');
      await submit(p);
    }
    await waitHost(() => /9년/.test(document.querySelector('.vz-num-stats').textContent));
    await key('Enter');
    await host.waitForSelector('.vz-stat.ok');
    assert.match(await host.textContent('.vz-stat.ok'), /2명이 맞혔어요/);
    await shot(host, '30-number', 900);
    for (const p of [a, b]) await p.waitForSelector('text=맞혔어요');
    await c.waitForSelector('text=아쉬워요');

    // ================= 도넛과 파이: 긴 이름과 정답 표시 =================
    t.step = '도넛과 파이';
    const days = ['월요일 오전에 간단히 모이기', '수요일 점심을 함께 먹으면서', '금요일 오후에 한 주를 마치며', '격주로 번갈아 정하기', '필요할 때만', '온라인으로'];
    const ringDeck = await t.hostApi('POST', '/api/presentations', { title: '도넛과 파이', settings: { theme: 'paper' }, slides: ['donut', 'pie'].map((layout) => ({ type: 'choice', question: '어느 요일에 모이면 좋을까요?', config: { options: days, layout, correct: [1] } })) });
    const ringRun = await t.hostApi('POST', `/api/presentations/${ringDeck.id}/sessions`, {});
    const ringGuest = await t.guests(ringRun.code, 12);
    await host.goto(`${t.base}/present?s=${ringRun.id}`);
    await host.waitForSelector('.lobby');
    // 이름이 값에, 줄이 고리에 닿지 않는가
    const ringOk = () => host.evaluate(() => {
      const box = document.querySelector('.st-viz').getBoundingClientRect();
      const ring = document.querySelector('.st-viz .vz-donut-chart').getBoundingClientRect();
      const bad = [];
      for (const [i, row] of [...document.querySelectorAll('.st-viz .vz-legend-row')].entries()) {
        const text = document.createRange();
        text.selectNodeContents(row.querySelector('.vz-legend-label'));
        const name = Math.max(...[...text.getClientRects()].map((r) => r.right));
        const value = row.querySelector('.vz-row-val').getBoundingClientRect();
        const badge = row.querySelector('.vz-badge');
        const end = Math.max(...[...row.children].filter((x) => x.getBoundingClientRect().width).map((x) => x.getBoundingClientRect().right), badge ? badge.getBoundingClientRect().right : 0);
        if (name > value.left) bad.push(`${i + 1}번 이름이 값에 ${Math.round(name - value.left)}px 겹친다`);
        if (end > ring.left && row.getBoundingClientRect().left < ring.left) bad.push(`${i + 1}번 줄이 고리에 ${Math.round(end - ring.left)}px 겹친다`);
      }
      if (ring.right > box.right + 1 || ring.bottom > box.bottom + 1 || ring.top < box.top - 1) bad.push('고리가 칸을 벗어난다');
      return bad;
    });
    for (const layout of ['donut', 'pie']) {
      await key('Space');
      await host.waitForSelector('.st-viz .vz-donut-chart' + (layout === 'pie' ? '.is-pie' : ':not(.is-pie)'), { state: 'attached' });
      for (let i = 0; i < 12; i++) await ringGuest(i, [[0, 0, 0, 1, 1, 2, 3, 4, 0, 5, 0, 0][i]]);
      await waitHost(() => !document.querySelector('.st-main.has-side') && [...document.querySelectorAll('.st-viz .vz-legend-row .vz-row-val')].map((x) => x.textContent).join() === '6명,2명,1명,1명,1명,1명');
      await host.waitForTimeout(900);
      assert.deepEqual(await ringOk(), [], layout + ': 정답 공개 전');
      await key('Enter'); // 정답 공개
      await host.waitForSelector('.st-viz .vz-badge');
      await host.waitForTimeout(700);
      assert.deepEqual(await ringOk(), [], layout + ': 정답 공개 후');
      if (layout === 'pie') await shot(host, '30b-pie-answer', 200);
      await host.setViewportSize({ width: 1024, height: 768 }); // 4:3 프로젝터
      await host.waitForTimeout(700);
      assert.deepEqual(await ringOk(), [], layout + ': 4:3 화면');
      await host.setViewportSize({ width: 1440, height: 810 });
    }

    // ================= 가장 빽빽한 화면: 보기 10개 + 세 줄 질문 + 타이머, 그리고 시상대의 4위 =================
    t.step = '가장 빽빽한 화면';
    const many = ['고객에게 먼저 묻고 빠르게 고치기', '반복되는 일을 자동으로 바꾸기', '새로 온 동료가 빨리 자리 잡게 돕기', '회의를 줄이고 글로 남기기', '자리를 바꿔 앉아 보기', '점심시간 산책 모임 만들기', '보고서 양식을 하나로 맞추기', '칭찬을 나누는 시간 갖기', '신규 입사자 안내 영상 만들기', '부서끼리 서로의 일을 소개하는 날'];
    const longQ = '다음 분기에 우리 팀이 가장 먼저 힘을 모아야 할 일은 무엇이라고 생각하시나요? 지난 분기에 나온 이야기와 올해 목표를 함께 떠올리며 골라 주세요';
    const fullDeck = await t.hostApi('POST', '/api/presentations', { title: '빽빽한 화면', settings: { theme: 'paper', quizBoard: 'final', qna: 'all' }, slides: [
      { type: 'choice', question: '찬성하시나요?', config: { options: ['네', '아니요'] } },
      { type: 'choice', question: longQ, config: { options: many } },
      { type: 'scale', question: longQ, config: { items: many.slice(0, 8), max: 5 } },
      { type: 'quiz', question: '첫 제품은?', config: { mode: 'select', options: ['한빛', '새벽'], correct: [0], seconds: 30 } },
    ] });
    const fullRun = await t.hostApi('POST', `/api/presentations/${fullDeck.id}/sessions`, {});
    const fullGuest = await t.guests(fullRun.code, 12);
    const order = (type, more) => t.hostApi('POST', `/api/host/sessions/${fullRun.id}/command`, { type, ...more });
    await host.goto(`${t.base}/present?s=${fullRun.id}`);
    await host.waitForSelector('.lobby');
    // 가장 낮은 글이 아랫줄에 닿지 않고, 가장 작은 글도 본문 크기(3.2u)보다 작지 않다
    const roomy = async (when) => {
      await host.waitForTimeout(900);
      const [gap, size] = await host.evaluate(() => {
        const u = Math.min(innerHeight, innerWidth * .5625) / 100;
        const wrap = document.querySelector('.st-viz > *');
        const leaves = [...wrap.querySelectorAll('*')].filter((n) => !n.childElementCount && n.textContent.trim() && n.getBoundingClientRect().width && getComputedStyle(n).visibility === 'visible');
        const names = [...wrap.querySelectorAll('.vz-row-label, .vz-slabel')];
        return [(document.querySelector('.st-prog').getBoundingClientRect().top - Math.max(...leaves.map((n) => n.getBoundingClientRect().bottom))) / u, Math.min(...names.map((n) => parseFloat(getComputedStyle(n).fontSize))) * (Number(wrap.style.zoom) || 1) / u];
      });
      assert.ok(gap > 0 && size > 3.15, `${when}: 아랫줄까지 ${gap.toFixed(1)}u, 글자 ${size.toFixed(2)}u`);
    };
    await order('goto', { index: 0 });
    await order('timer', { seconds: 300 });
    await host.waitForSelector('.st-clockwrap:not(.hidden):not(.is-slim)');
    for (const [index, what, value] of [[1, '보기 10개', (i) => [i % 10]], [2, '문항 8개', (i) => many.slice(0, 8).map((_, k) => 1 + ((i + k) % 5))]]) {
      await order('goto', { index });
      await order('timer', { seconds: 300 }); // 타이머가 얇아지는 바로 그때 차트가 칸을 재도 다 자란 칸에 맞춘다
      await host.waitForSelector('.st-clockwrap.is-slim:not(.hidden)');
      await host.waitForSelector(index === 1 ? '.st-viz .vz-rows.is-wait' : '.st-viz .vz-scale.is-wait');
      await roomy(what + ', 기다리는 동안');
      for (let i = 0; i < 12; i++) await fullGuest(i, value(i));
      await waitHost(() => document.querySelector('.st-viz > .vz-rows:not(.is-wait), .st-viz > .vz-scale:not(.is-wait)'));
      await roomy(what + ', 결과');
      if (index === 1) await shot(host, '30d-ten-rows-timer', 300);
    }
    await order('goto', { index: 3 });
    await order('reveal');
    await host.waitForSelector('.st-viz .vz-tile');
    for (let i = 0; i < 12; i++) await fullGuest(i, 0);
    await waitHost(() => /12명이 (답|맞)/.test(document.querySelector('.st-slide').textContent));
    await host.waitForTimeout(700);
    await order('next');
    await host.waitForSelector('.vz-runner', { timeout: 8000 });
    // 도구 모음이 떠 있는 동안 그 밑에 걸리는 4위·5위는 비켜 있다가, 도구가 사라지면 돌아온다
    const runners = () => host.evaluate(() => {
      const bar = document.querySelector('.st-tools').getBoundingClientRect();
      const on = [...document.querySelectorAll('.vz-runner')].filter((n) => getComputedStyle(n).visibility === 'visible').map((n) => n.getBoundingClientRect());
      return [on.length, document.querySelector('.st.tools-on') ? on.filter((r) => r.left < bar.right && r.right > bar.left && r.bottom > bar.top).length : 0];
    });
    await host.mouse.move(700, 790);
    await host.waitForSelector('.st.tools-on');
    await host.waitForTimeout(400);
    assert.deepEqual(await runners(), [1, 0], '도구에 걸리는 4위만 비킨다');
    await host.mouse.move(700, 60);
    await host.waitForFunction(() => !document.querySelector('.st.tools-on'), null, { timeout: 9000 });
    assert.deepEqual(await runners(), [2, 0]);
    // 시상대에 서 있는 사이에 이름을 바꾸면 그 이름만 바뀐다: 시상식이 처음부터 다시 시작되지 않는다
    await host.evaluate(() => { document.querySelector('.vz-podium').dataset.same = '1'; });
    for (const [seat, nickname] of [['.p1', '전략기획실 김민수 대리'], ['.p2', '품질보증팀 한지우 책임연구원']]) {
      const i = Number((await host.textContent(`.vz-podium-seat${seat} .vz-podium-name`)).replace(/\D/g, '')) - 1;
      await fetch(`${t.base}/api/play/${fullRun.code}/profile`, { method: 'POST', headers: { 'x-device-token': `guest-${fullRun.code}-${i}-0000000000`, 'Content-Type': 'application/json' }, body: JSON.stringify({ nickname, avatar: '5-1-0' }) });
      await host.waitForSelector(`.vz-podium[data-same] ${seat} .vz-podium-name:has-text("${nickname}")`);
    }
    // 질문 목록을 열어 좁아진 4:3 화면: 4위·5위가 쪽수와 질문 수를 덮지 않고, 긴 이름도 두 줄 안에 다 보인다
    await host.setViewportSize({ width: 1024, height: 768 });
    await host.keyboard.press('q');
    await host.waitForSelector('.qpanel');
    await host.waitForTimeout(900);
    const clash = await host.evaluate(() => {
      const ink = (n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect(); };
      const foot = document.querySelector('.st-prog').getBoundingClientRect();
      const over = [...document.querySelectorAll('.vz-runner')].filter((n) => ink(n).left < foot.right && ink(n).bottom > foot.top && ink(n).top < foot.bottom);
      const cut = [...document.querySelectorAll('.vz-podium-name')].filter((n) => ink(n).height > n.getBoundingClientRect().height * 1.25);
      return [...over, ...cut].map((n) => n.textContent);
    });
    assert.deepEqual(clash, []);
    await host.keyboard.press('q');
    await host.setViewportSize({ width: 1440, height: 810 });
    await host.goto(`${t.base}/present?s=${ringRun.id}`);
    await host.waitForSelector('.st-viz .vz-donut-chart');

    // ================= 발표 중에 로그인이 풀릴 때 =================
    t.step = '발표 중에 로그인이 풀릴 때';
    await key('ArrowLeft'); // 도넛으로
    await waitHost(() => /6명/.test((document.querySelector('.st-viz .vz-legend-row .vz-row-val') || {}).textContent));
    await host.waitForTimeout(700);
    const picture = () => host.evaluate(() => [location.pathname, document.querySelector('.st-q').textContent, document.querySelector('.st-viz').textContent].join(' | '));
    const kept = await picture();
    await t.hostCtx.clearCookies();
    await host.waitForSelector('.st-conn:not(.hidden):has-text("로그인이 풀렸어요")');
    await host.keyboard.press('Space'); // 그동안 누른 키로 화면이 바뀌거나 비지 않는다
    await host.waitForTimeout(1200);
    assert.equal(await picture(), kept, '청중이 보던 그림은 그대로 남는다');
    await shot(host, '30c-signed-out', 0);
    await t.signIn();
    await host.waitForFunction(() => document.querySelector('.st-conn').classList.contains('hidden'), null, { timeout: 8000 });
    assert.equal(await picture(), kept, '다시 로그인하면 보던 자리에서 이어진다');
    await key('Space');
    await host.waitForSelector('.st-viz .vz-donut-chart');
  },
  // 퀴즈, 순위표와 시상대, Q&A, 리모컨, 종료와 결과
  async quiz(t) {
    const { base, browser, watch, shot, iconsOk, host, hostCtx, key, waitHost, submit, slideIs, players } = t;
    await t.login();
    t.step = '앞 장 채우기';
    const { sid, DECK } = await t.startAt(9);
    const [a, b, c] = players;
    const names = NAMES;

    // ================= 퀴즈: 보기에서 고르기 =================
    t.step = '퀴즈';
    await a.waitForSelector('text=곧 문제가 시작돼요');
    assert.equal(await a.locator('.opt').count(), 0, '시작 전에는 보기가 안 보인다');
    await shot(host, '31-quiz-wait');
    await key('Enter'); // 카운트다운 시작
    await host.waitForSelector('.st-ready:not(.hidden) .rd-disc'); // 큰 화면은 그동안 3 · 2 · 1을 크게 센다
    assert.equal(await host.locator('.st-viz .vz-tile:visible').count(), 0, '세는 동안에는 큰 화면에도 보기가 없다');
    await host.keyboard.press('Space'); // 세는 동안 누른 다음 키는 흘려보낸다: 아래에서 보기가 열리고 답을 받는다
    await a.waitForSelector('text=곧 보기가 나타나요'); // 문제를 읽는 동안에는 보기 자리에 초 세기만 보인다
    assert.equal(await a.locator('.opt').count(), 0);
    await host.waitForSelector('.st-clock');
    for (const p of players) await p.waitForSelector('.opt');
    await shot(a, '32-player-quiz');
    assert.ok(await host.evaluate(() => document.querySelectorAll('.st-viz .vz-tile').length === 4 && [...document.querySelectorAll('.st-viz .vz-tile .vz-n')].every((x) => !x.textContent.trim() || x.textContent === '0') && !document.querySelector('.st-viz .vz-tile.is-ok, .st-viz .vz-tile.is-dim')), '응답 중에는 분포와 정답을 보여 주지 않는다');
    await a.locator('.opt').nth(1).click();
    // 답을 받다 말고 앞 슬라이드에 다녀와도 이미 답한 휴대폰은 내 답을 쥐고 기다린다. 새로 고쳐도 같다
    await a.waitForSelector('text=잘 받았어요');
    await key('ArrowLeft');
    await slideIs('숫자 맞히기');
    await key('ArrowRight');
    await a.waitForSelector('text=내 답은 받아 뒀어요');
    for (const p of [b, c]) await p.waitForSelector('text=곧 문제가 시작돼요');
    await a.reload();
    await a.waitForSelector('text=내 답은 받아 뒀어요');
    await host.waitForTimeout(1000); // 문제가 막 나온 순간의 다음 키는 흘려보낸다
    await key('Space'); // 다시 3 · 2 · 1
    for (const p of [b, c]) await p.waitForSelector('text=곧 보기가 나타나요');
    assert.equal(await a.locator('text=내 답은 받아 뒀어요').count(), 1, '이미 답한 휴대폰은 다시 세지 않는다');
    for (const p of [b, c]) await p.waitForSelector('.opt');
    await b.waitForTimeout(2200); // 처음 열렸을 때 답한 a보다 늦게
    await b.locator('.opt').nth(1).click();
    const tileType = () => host.evaluate(() => [...new Set([...document.querySelectorAll('.st-viz .vz-tile-t')].map((x) => getComputedStyle(x).fontSize + ' ' + getComputedStyle(x).fontWeight))].join(' | '));
    const typeOpen = await tileType();
    assert.doesNotMatch(typeOpen, /\|/, '한 문제의 보기는 모두 같은 글자 크기다');
    await shot(host, '33-quiz-open');
    await c.locator('.opt').nth(3).click(); // 모두 답하면 자동으로 정답 공개
    await host.waitForSelector('.vz-tile.is-ok', { timeout: 6000 });
    await waitHost(() => document.querySelector('.vz-tile.is-ok .vz-n').textContent === '2'); // 정답 타일에 맞힌 사람 수가 굴러 올라온다
    await a.waitForSelector('text=맞혔어요');
    await a.waitForFunction(() => /^\+[\d,]+점$/.test(document.querySelector('.score').textContent) && document.querySelector('.score').textContent !== '+0점');
    await c.waitForSelector('text=아쉬워요');
    await shot(host, '34-quiz-result', 1800);
    assert.equal(await tileType(), typeOpen, '정답을 공개해도 보기 글자의 크기와 굵기가 그대로다');
    await shot(a, '35-player-quiz-right', 700);
    await key('Space'); // 순위표
    await host.waitForSelector('.vz-brow');
    const order1 = await host.locator('.vz-bname').allTextContents();
    assert.deepEqual(order1, [names[0], '이두리', '박세찌']);
    assert.equal(await host.locator('.vz-brow .vz-bava').count(), 3, '순위표에 캐릭터가 보인다');
    await shot(host, '36-leaderboard', 2800); // 점수가 다 구르고 1위 줄이 금색이 될 때까지
    await a.waitForSelector('text=지금 1위');

    // ================= 퀴즈: 직접 입력 =================
    t.step = '입력 퀴즈';
    await key('Space');
    await a.waitForSelector('text=곧 문제가 시작돼요');
    await host.waitForTimeout(1000); // 문제가 막 나온 순간(0.9초)의 다음 키는 흘려보낸다: 못 본 문제가 시작되지 않게
    await key('Space'); // 다음 키로도 시작된다
    for (const p of players) await p.waitForSelector('.word-in');
    await c.fill('.word-in', ' 서울! '); await submit(c);
    await b.fill('.word-in', '부산'); await submit(b);
    await a.fill('.word-in', '서울'); await submit(a);
    await host.waitForSelector('.vz-row.is-ok', { timeout: 6000 });
    await shot(host, '37-quiz-typed', 1800);
    await key('Space'); // 최종 순위
    await host.waitForSelector('.vz-podium');
    await a.waitForSelector('text=순위를 발표하고 있어요'); // 큰 화면이 1위를 올리기 전에 휴대폰이 먼저 말하지 않는다
    assert.equal(await host.textContent('.vz-podium-seat.p1 .vz-podium-name'), names[0]);
    await shot(host, '38-podium', 4600); // 블록이 솟고 캐릭터가 올라서고 왕관이 내려올 때까지
    await a.waitForSelector('text=최종 1위');
    await shot(a, '39-player-final', 600);

    // ================= Q&A 슬라이드 =================
    t.step = 'Q&A';
    await key('Space');
    await slideIs('Q&A');
    await a.fill('textarea', '다음 워크숍은 언제 하나요?');
    await a.click('.q-form .btn');
    await c.waitForFunction(() => document.querySelectorAll('.q-item').length === 2, null, { timeout: 6000 });
    await c.locator('.q-item:has-text("자료는 공유") .upv').click();
    await a.waitForFunction(() => document.querySelectorAll('.q-item').length === 2, null, { timeout: 6000 });
    await a.locator('.q-item:has-text("자료는 공유") .upv').click();
    await waitHost(() => { const r = [...document.querySelectorAll('.st-viz .vz-qrow')].sort((x, y) => x.style.order - y.style.order); return r.length === 2 && /자료는 공유/.test(r[0].textContent) && r[0].querySelector('.vz-votes b').textContent === '2'; });
    await shot(host, '40-qna', 600);
    await shot(c, '41-player-qna');
    assert.equal(await a.locator('.q-item:has-text("다음 워크숍") button.upv').count(), 0, '내가 쓴 질문에는 공감 단추가 없다');

    // ================= 리모컨으로 넘기기 =================
    t.step = '리모컨';
    const remote = await hostCtx.newPage();
    watch(remote, 'remote');
    await remote.setViewportSize({ width: 390, height: 800 });
    await remote.goto(`${base}/remote?s=${sid}`);
    await remote.waitForSelector('.mod-row');
    await shot(remote, '42-remote');
    await iconsOk(remote, '리모컨');
    await remote.click('.tool:has-text("슬라이드")');
    assert.equal(await remote.locator('.menu-item').count(), DECK.length);
    await remote.keyboard.press('Escape');
    await remote.mouse.click(5, 5); // 메뉴 닫기
    // 참여 안내나 빈 화면으로 덮어 둔 채 리모컨으로 넘겨도 새 장면은 가려지지 않는다
    await host.keyboard.press('i');
    await host.waitForSelector('.st-joinover');
    await remote.click('#rm-next');
    await waitHost(() => /오늘의 정리/.test(document.querySelector('.st-q').textContent));
    await host.waitForSelector('.st-joinover', { state: 'detached', timeout: 2000 });
    await host.keyboard.press('b');
    await host.waitForSelector('.blank');
    await remote.click('.rm-prev');
    await waitHost(() => !/오늘의 정리/.test(document.querySelector('.st-q').textContent));
    assert.equal(await host.locator('.blank').count(), 0, '빈 화면은 장면이 바뀌면 걷힌다');
    await host.waitForTimeout(500);
    await remote.click('#rm-next');
    await waitHost(() => /오늘의 정리/.test(document.querySelector('.st-q').textContent));
    await remote.waitForSelector('text=마무리 인사 후 종료'); // 발표자 메모
    await a.waitForSelector('text=큰 화면을 봐 주세요');
    await shot(host, '43-content', 600);
    assert.match(await host.textContent('#next-btn'), /발표 마치기/, '마지막 슬라이드에서는 다음 버튼이 발표 마치기로 바뀐다');
    await host.keyboard.press('Space'); // 키로는 끝나지 않는다: 발표 마치기가 있는 도구 모음이 열릴 뿐이다
    await host.waitForSelector('.st.tools-on #next-btn');
    assert.equal(await host.locator('.toast').count(), 0, '더 넘길 것이 없을 때 차트를 가리는 안내를 띄우지 않는다');
    assert.equal(await host.evaluate(() => location.pathname), '/present');
    // 참가 안내 다시 띄우기
    await host.keyboard.press('i');
    await host.waitForSelector('.lobby .lobby-code');
    await host.keyboard.press('i');
    await host.waitForSelector('.lobby', { state: 'detached' });
    await remote.close();

    // ================= 종료, 별점, 결과 =================
    t.step = '종료와 결과';
    // 참가자가 새로 고쳐도 이름을 다시 묻지 않고 같은 자리로 돌아온다
    await b.reload();
    await b.waitForSelector('text=큰 화면을 봐 주세요');
    assert.equal((await b.textContent('.pl-me')).trim(), '이두리');
    await host.mouse.move(300, 780);
    await host.click('#next-btn'); // 발표 마치기
    await host.click('.modal .btn.danger');
    await host.waitForSelector('.closing'); // 발표가 끝나도 큰 화면은 마무리 장면에 남는다
    for (const p of players) await p.waitForSelector('text=발표가 끝났어요', { timeout: 8000 });
    await a.locator('.stars button').nth(4).click();
    await a.click('.pl-foot .btn.primary'); // 별점 보내기
    await a.waitForSelector('text=소중한 의견 고마워요');
    await c.locator('.stars button').nth(3).click(); // 폴링으로 참가한 기기도 별점을 남길 수 있다
    await c.click('.pl-foot .btn.primary');
    await c.waitForSelector('text=소중한 의견 고마워요');
    await shot(a, '44-player-ended');
    const lateCtx = await browser.newContext({ viewport: { width: 390, height: 800 } });
    const late = await lateCtx.newPage();
    watch(late, 'late');
    await late.goto(a.url().split('?')[0]);
    await late.waitForSelector('text=이미 끝난 발표예요'); // 끝난 뒤에 링크를 연 사람에게는 없는 발표라고 하지 않는다
    await lateCtx.close();
    await shot(host, '44b-closing');
    assert.equal(await host.evaluate(() => location.pathname), '/present', '큰 화면은 스스로 다른 쪽으로 넘어가지 않는다');
    assert.equal(await host.evaluate(() => document.querySelector('.stage').dataset.room), 'end');
    assert.equal(await host.locator('.closing .lobby-code').count(), 0, '마무리 장면에는 참여 코드가 없다');
    await host.reload(); // 새로 고쳐도 마무리 장면 그대로
    await host.waitForSelector('.closing');
    await host.mouse.move(300, 780);
    assert.match(await host.textContent('#results-btn'), /결과 보기/);
    await host.click('#results-btn'); // 결과는 발표자가 도구에서 연다
    await host.waitForURL(/\/results\?s=/);
    await host.waitForSelector('.res-card');
    assert.match(await host.textContent('.stats'), /4\.5/);
    assert.equal(await host.locator('.res-card').count(), 13, '내용 슬라이드를 뺀 12장 + 퀴즈 순위');
    assert.equal(await host.locator('#print-btn').count(), 1);
    await host.locator('.res-card').first().locator('text=표로 보기').click();
    await host.waitForSelector('.res-card table');
    await shot(host, '45-results');
    await iconsOk(host, '결과');
    assert.ok(await host.evaluate(() => document.querySelector('.topbar-nav a.on').textContent === '지난 결과'));
    await host.screenshot({ path: path.join(SHOTS, '46-results-full.png'), fullPage: true });
    const csv = await host.evaluate((id) => fetch(`/api/sessions/${id}/export?kind=summary`).then((r) => r.text()), sid);
    assert.match(csv, /새로운 아이디어,2/);
    assert.match(csv, /신뢰,3/);
    assert.match(csv, /참가자 평점,4\.5 \/ 5 \(2명\)/);
    const raw = await host.evaluate((id) => fetch(`/api/sessions/${id}/export?kind=raw&protect=0`).then((r) => r.text()), sid);
    assert.doesNotMatch(raw, /이두리/, '익명 발표의 응답 목록에는 이름이 없다');
    await host.click('.rp-acts .btn.primary');
    const [file] = await Promise.all([host.waitForEvent('download'), host.click('.modal .btn.primary')]);
    assert.equal(fs.readFileSync(await file.path()).subarray(0, 2).toString(), 'PK', '엑셀 파일(.xlsx)을 내려받는다');
  },
  // 청중 속도(설문), 나이트 테마, 이름 기록, 질문 승인, 리모컨 연결
  async survey(t) {
    const { base, browser, watch, shot, host, hostCtx, hostApi, key, submit } = t;
    await t.login();

    // ================= 두 번째 발표: 청중 속도(설문), 다크 테마, 이름 기록, 질문 승인 =================
    t.step = '설문 모드';
    const made = await hostApi('POST', '/api/presentations', {
      title: '행사 만족도 조사',
      // 테마는 일부러 옛 이름(dark)으로 보낸다: 예전에 저장한 자료도 나이트를 입어야 한다
      settings: { theme: 'dark', pace: 'audience', deviceResults: true, names: true, qna: 'all', qnaModeration: true, reactions: ['heart', 'up'] },
      slides: [
        { type: 'choice', question: '오늘 행사는 어땠나요?', config: { options: ['아주 좋았다', '좋았다', '보통', '아쉬웠다'], layout: 'donut', hideStart: true } },
        { type: 'scale', question: '항목별로 평가해 주세요', config: { items: ['내용', '진행', '장소', '시간', '간식'], max: 5, layout: 'spider' } },
        { type: 'open', question: '한마디 남겨 주세요', config: { layout: 'spotlight' } },
        { type: 'content', question: '고맙습니다', config: { layout: 'heading', body: '결과는 메일로 공유하겠습니다' } },
      ],
    });
    await host.goto(base + '/app');
    await host.waitForSelector('.deck-title');
    assert.equal(await host.locator('.btn.primary:visible').count(), 1, '홈에서 으뜸 버튼은 하나뿐이다');
    await host.click('.deck:has-text("행사 만족도 조사") .deck-start');
    await host.waitForURL(/\/present\?s=/);
    const sid2 = new URL(host.url()).searchParams.get('s');
    await host.waitForSelector('.lobby-code');
    const code2 = (await host.textContent('.lobby-code')).replace(/\D/g, '');
    assert.ok(await host.evaluate(() => document.body.classList.contains('theme-night')));
    // 진행 중인 자료의 버튼은 바로 그 발표로 돌아간다
    const again = await hostCtx.newPage();
    await again.goto(base + '/app');
    await again.waitForSelector('text=지금 진행 중');
    await again.click('.deck:has-text("행사 만족도 조사") .deck-start');
    await again.waitForURL(/\/present\?s=/);
    assert.equal(new URL(again.url()).searchParams.get('s'), sid2, '발표 이어 하기는 같은 회차로 돌아간다');
    // '새로 시작'은 지금 발표가 끝난다는 것만 한 번 묻는다. 취소하면 진행 중인 발표는 그대로다
    await again.goto(base + '/app');
    await again.waitForSelector('text=지금 진행 중');
    await again.click('.deck:has-text("행사 만족도 조사") .deck-more');
    await again.click('.menu-item:has-text("새로 시작")');
    await again.waitForSelector('text=진행 중인 발표를 끝내고 새로 시작할까요?');
    assert.deepEqual(await again.locator('.modal-foot .btn').allTextContents(), ['취소', '새로 시작']);
    assert.equal(await again.textContent('.modal .btn.primary'), '새로 시작');
    await shot(again, '52-restart-dialog');
    await again.click('.modal .btn:has-text("취소")');
    await again.waitForSelector('.modal', { state: 'detached' });
    const party = (await hostApi('GET', '/api/presentations')).presentations.find((x) => x.title === '행사 만족도 조사');
    assert.equal((await hostApi('GET', '/api/presentations/' + party.id)).live.id, sid2, '취소하면 진행 중인 발표가 끝나지 않는다');
    // 편집 화면의 '고친 내용으로 새로 시작'도 같은 물음이고, 누르면 정말 새 회차가 열린다
    const redo = await hostApi('POST', '/api/presentations', { title: '다시 시작할 자료', settings: {}, slides: [{ type: 'open', question: '어땠나요?', config: {} }] });
    const first = await hostApi('POST', `/api/presentations/${redo.id}/sessions`, {});
    await again.goto(`${base}/edit?id=${redo.id}`);
    await again.click('.ed-note button:has-text("고친 내용으로 새로 시작")');
    await again.waitForSelector('text=진행 중인 발표를 끝내고 새로 시작할까요?');
    await again.click('.modal .btn.primary');
    await again.waitForURL(/\/present\?s=/);
    const second = new URL(again.url()).searchParams.get('s');
    assert.notEqual(second, first.id, '새로 시작하면 새 회차가 열린다');
    await hostApi('DELETE', `/api/presentations/${redo.id}`);
    await again.close();

    const crew = [];
    for (const nm of ['김하나', '최두나']) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: SCALE });
      const p = await ctx.newPage();
      watch(p, 'crew-' + nm);
      await p.goto(`${base}/j/${code2}`);
      await p.waitForSelector('.join-ava');
      assert.ok(await p.evaluate(() => document.body.classList.contains('theme-night')), '휴대폰도 무대의 테마를 입는다');
      assert.match(await p.textContent('.join-note'), /이름과 응답이 함께 기록돼요/);
      await p.fill('.name-row input', nm);
      await p.click('.join-form button[type=submit]');
      await p.waitForSelector('text=환영해요');
      crew.push(p);
    }
    const [k1, k2] = crew;
    await shot(host, '53-dark-lobby', 700);
    await host.click('#start-btn');
    await host.waitForSelector('.lobby', { state: 'detached' });
    await k1.waitForSelector('.opt');
    // 결과를 숨긴 채 시작한 슬라이드
    await k1.locator('.opt').nth(0).click(); await submit(k1);
    await k1.waitForSelector('text=잘 받았어요');
    assert.equal(await k1.locator('.result-card').count(), 0, '결과가 숨겨져 있을 때는 휴대폰에도 안 보인다');
    assert.equal(await k1.locator('.rx-btn').count(), 2, '고른 반응만 보인다');
    await host.waitForFunction(() => document.querySelector('.st-hero b') && document.querySelector('.st-hero b').textContent === '1');
    await shot(host, '54-dark-hidden');
    await key('h'); // 결과 보이기
    await host.waitForSelector('.vz-donut');
    await host.waitForFunction(() => [...document.querySelectorAll('.st-viz .vz-row')].map((x) => `${x.querySelector('.vz-row-val').textContent} ${x.querySelector('.vz-row-sub').textContent}`.trim()).join(', ') === '1명 100%, 0명, 0명, 0명', null, { timeout: 5000 }); // 숨긴 채 시작했어도 수와 비율이 함께 나온다
    await k1.waitForSelector('.result-card .vz-donut, .result-card .vz-rows');
    await shot(k1, '55-player-device-results', 700);
    // 각자 속도로 넘어간다: k1은 다음 질문으로, k2는 아직 첫 질문
    await k1.click('.pace-go');
    await k1.waitForFunction(() => document.querySelector('.pl-kicker').textContent.includes('척도'));
    for (let i = 0; i < 5; i++) await k1.locator('.rate').nth(i).locator('.rate-btns button').nth([4, 3, 3, 2, 4][i]).click();
    await submit(k1);
    await k1.click('.pace-go');
    await k1.waitForFunction(() => document.querySelector('.pl-kicker').textContent.includes('주관식'));
    await k1.fill('textarea', '점심이 정말 맛있었어요');
    await submit(k1);
    await k1.click('.pace-go');
    await k1.waitForSelector('text=마지막 슬라이드예요');
    assert.match(await k2.textContent('.pl-kicker'), /객관식/, '다른 참가자는 자기 속도 그대로');
    await k2.locator('.opt').nth(1).click(); await submit(k2);
    await k2.click('.pace-go');
    for (let i = 0; i < 5; i++) await k2.locator('.rate').nth(i).locator('.rate-btns button').nth([3, 4, 2, 3, 1][i]).click();
    await submit(k2);
    await shot(k2, '56-player-pace', 1500); // 평균 숫자가 다 구른 뒤
    // 느린 회선: 앞 질문의 확인이 늦게 와도, 그사이 넘어간 질문에서 고르던 것은 그대로다
    const slowCtx = await browser.newContext({ viewport: { width: 390, height: 800 } });
    const k3 = await slowCtx.newPage();
    watch(k3, 'crew-slow');
    let lag = 0;
    let confirmed = false;
    await k3.routeWebSocket(/\/ws$/, (ws) => {
      const server = ws.connectToServer();
      server.onMessage((m) => setTimeout(() => {
        ws.send(m);
        confirmed = confirmed || /"type":"ack"/.test(m);
      }, lag));
    });
    await k3.goto(`${base}/j/${code2}`);
    await k3.waitForSelector('.join-ava');
    await k3.fill('.name-row input', '느린회선');
    await k3.click('.join-form button[type=submit]');
    await k3.waitForSelector('.opt');
    lag = 1200;
    await k3.locator('.opt').nth(0).click(); await submit(k3);
    await k3.click('.skip');
    await k3.waitForFunction(() => document.querySelector('.pl-kicker').textContent.includes('척도'));
    await k3.locator('.rate').nth(0).locator('.rate-btns button').nth(3).click();
    assert.equal(confirmed, false, '아직 앞 질문의 확인을 기다리는 중이다');
    for (let i = 0; i < 40 && !confirmed; i++) await k3.waitForTimeout(100);
    await k3.waitForTimeout(150);
    for (let i = 1; i < 5; i++) await k3.locator('.rate').nth(i).locator('.rate-btns button').nth(2).click();
    assert.equal(await k3.locator('.rate-btns button.on').count(), 5, '늦게 온 확인이 지금 질문에서 고른 것을 지우지 않는다');
    await k3.waitForFunction(() => !document.querySelector('.pl-foot .btn.primary').disabled, null, { timeout: 3000 });
    await submit(k3);
    await k3.waitForSelector('text=잘 받았어요');
    await k3.click('.pace-map');
    assert.equal(await k3.locator('.pace-item:has-text("답했어요")').count(), 2, '두 답이 모두 닿았다');
    await slowCtx.close();
    // WebSocket을 열어 주고는 아무것도 전하지 않는 회사망: 기다리다 HTTPS로 옮겨 입장 화면을 보여 준다
    const muteCtx = await browser.newContext({ viewport: { width: 390, height: 800 } });
    const mute = await muteCtx.newPage();
    watch(mute, 'mute-socket');
    await mute.routeWebSocket(/\/ws$/, () => {});
    await mute.goto(`${base}/j/${code2}`);
    await mute.waitForSelector('.join-ava', { timeout: 6000 });
    await muteCtx.close();
    // 질문은 승인해야 보인다. 연결이 끊긴 사이에 보낸 질문은 칸에 남아 있다가, 다시 이어지면 한 번만 닿는다
    const k2Ctx = k2.context();
    await k2.click('.qna-fab');
    await k2.fill('.sheet textarea', '다음 행사는 언제인가요?');
    await k2.reload(); // 쓰던 질문은 새로 고쳐도 남는다
    await k2.click('.qna-fab');
    assert.equal(await k2.inputValue('.sheet textarea'), '다음 행사는 언제인가요?');
    await k2Ctx.setOffline(true);
    await k2.click('.sheet .q-form .btn');
    await k2.waitForSelector('.sheet .q-form .btn:has-text("보내는 중")');
    await k2.waitForTimeout(1500);
    assert.equal(await k2.inputValue('.sheet textarea'), '다음 행사는 언제인가요?');
    await k2Ctx.setOffline(false);
    await k2.waitForSelector('.sheet .q-item .badge.warn', { timeout: 15000 }); // 승인 대기
    assert.equal(await k2.inputValue('.sheet textarea'), '');
    assert.equal(await k2.locator('.sheet .q-item').count(), 1);
    await k2.click('.sheet .icon-btn');
    await host.keyboard.press('q');
    await host.waitForSelector('.qpanel-wait:not(.hidden)'); // 모두가 보는 화면에는 개수만 나온다
    assert.equal(await host.locator('.qpanel .vz-qrow').count(), 0, '승인 전 질문은 큰 화면에 나오지 않는다');
    assert.equal(await host.locator('.qpanel-wait :text("새 창에서 승인하기")').count(), 1, 'PC만으로도 승인하러 갈 수 있다');
    assert.ok(await host.evaluate(() => document.querySelector('.st-ticket').getBoundingClientRect().right <= document.querySelector('.qpanel').getBoundingClientRect().left), '질문 목록은 슬라이드를 덮지 않는다');
    assert.equal(await k1.evaluate(() => (document.querySelector('.qna-fab') || {}).textContent), '질문하기', '승인 전에는 다른 참가자에게 보이지 않는다');
    await shot(host, '56b-dark-qpanel-pending');
    // 로그인하지 않은 휴대폰을 QR로 리모컨에 연결한다(연결 코드는 한 번만 쓸 수 있다)
    await host.mouse.move(300, 780);
    await host.click('.tool:has-text("더 보기")');
    await host.click('.menu-item:has-text("휴대폰 리모컨 연결")');
    await host.waitForSelector('.remote-qr');
    const pairUrl = await host.getAttribute('.remote-qr', 'data-url');
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: SCALE });
    const rm2 = await phoneCtx.newPage();
    watch(rm2, 'remote2');
    await rm2.goto(pairUrl);
    await rm2.waitForSelector('text=리모컨 연결됨');
    assert.doesNotMatch(rm2.url(), /k=/, '쓴 연결 코드는 주소에서 지운다');
    await host.waitForSelector('.modal-body.is-ok'); // 연결됐다고 알리고
    await shot(host, '56d-remote-pair', 200);
    await host.waitForSelector('.modal-body', { state: 'detached' }); // 스스로 닫힌다: 마우스로 닫으러 가지 않아도 된다
    const thiefCtx = await browser.newContext({ viewport: { width: 390, height: 800 } });
    const thief = await thiefCtx.newPage();
    await thief.goto(pairUrl);
    await thief.waitForSelector('text=리모컨을 연결하지 못했어요');
    await thiefCtx.close();
    // 연결된 뒤에 이 창을 다시 열어 본 것만으로 쓰던 리모컨이 끊기지 않는다: 먼저 묻는다
    await host.mouse.move(320, 780);
    await host.click('.tool:has-text("더 보기")');
    await host.click('.menu-item:has-text("휴대폰 리모컨 연결")');
    await host.waitForSelector('.modal-body:has-text("다른 휴대폰을 연결할까요?"), .modal:has-text("다른 휴대폰을 연결할까요?")');
    await shot(host, '56e-remote-again', 200);
    await host.click('.modal-foot .btn:has-text("취소")');
    await rm2.waitForTimeout(1500);
    await rm2.waitForSelector('text=리모컨 연결됨');
    assert.equal(await rm2.locator('.btn.primary:visible').count(), 1, '리모컨의 으뜸 버튼은 다음 하나뿐이다');
    await rm2.click('.mod-row .mod-ok'); // 리모컨에서 승인
    await host.waitForSelector('.qpanel .vz-qrow');
    await k1.waitForFunction(() => /질문하기 · 1/.test(document.querySelector('.qna-fab').textContent));
    await shot(rm2, '56c-remote-moderation');
    await rm2.reload(); // 새로 고쳐도 연결이 유지된다
    await rm2.waitForSelector('text=리모컨 연결됨');
    await phoneCtx.close();
    await host.keyboard.press('Escape');
    // 발표자 화면에서 넘겨 보기: 거미줄, 하나씩 보기(응답 숨기기)
    await key('Space');
    await host.waitForSelector('.vz-spider');
    await shot(host, '57-dark-spider', 900);
    await key('Space');
    await host.waitForSelector('.vz-spot-text');
    await shot(host, '58-dark-spotlight', 500);
    await host.click('.vz-spot-text');
    await host.click('.modal .btn.primary'); // 숨기기
    await host.waitForFunction(() => /응답이 들어오면/.test(document.querySelector('.vz-spot-text').textContent));
    await key('Space');
    await shot(host, '59-dark-heading', 500);
    await host.mouse.move(300, 780);
    await host.click('#next-btn');
    await host.click('.modal .btn.danger');
    await host.waitForSelector('.closing');
    await shot(host, '59b-dark-closing', 900);
    assert.equal(await host.evaluate(() => location.pathname), '/present');
    await host.click('#results-btn');
    await host.waitForURL(/\/results\?s=/);
    await host.waitForSelector('.res-card');
    const raw2 = await host.evaluate((id) => fetch(`/api/sessions/${id}/export?kind=raw&protect=0`).then((r) => r.text()), sid2);
    assert.match(raw2, /김하나/, '이름 기록을 켠 발표는 응답 목록에 이름이 나온다');
    assert.match(raw2, /점심이 정말 맛있었어요/);
    for (const p of crew) await p.context().close();

    // ================= 각자 넘기는 발표: 하다 만 퀴즈와 답하지 않은 척도 =================
    t.step = '각자 넘기는 발표의 퀴즈';
    const mixed = await hostApi('POST', '/api/presentations', { title: '퀴즈가 든 설문', settings: { theme: 'paper', pace: 'audience' }, slides: [
      { type: 'quiz', question: '가장 오래된 부서는?', config: { mode: 'select', options: ['개발', '영업', '디자인'], correct: [1], seconds: 30 } },
      { type: 'scale', question: '오늘 교육은 어땠나요?', config: { items: ['내용', '진행', '장소'], max: 5 } },
    ] });
    const mixedRun = await hostApi('POST', `/api/presentations/${mixed.id}/sessions`, {});
    const order = (type, extra) => hostApi('POST', `/api/host/sessions/${mixedRun.id}/command`, { type, ...extra });
    const [m1, m2] = await Promise.all([t.join(mixedRun.code, '정하늘'), t.join(mixedRun.code, '오바다', { poll: true })]);
    await order('next');
    for (const p of [m1, m2]) await p.waitForSelector('text=곧 문제가 시작돼요');
    await order('next');
    for (const p of [m1, m2]) await p.waitForSelector('.opt');
    await m1.locator('.opt').nth(1).click();
    await m1.waitForSelector('text=잘 받았어요');
    await order('goto', { index: 1 }); // 발표자가 다른 슬라이드에 다녀온다
    await order('goto', { index: 0 });
    await m1.waitForSelector('text=내 답은 받아 뒀어요');
    await m2.waitForSelector('text=곧 문제가 시작돼요');
    await m1.reload(); // 다시 들어오면 아직 답하지 않은 질문부터 본다. 앞으로 돌아가도 내 답은 그대로다
    await m1.waitForSelector('.rate');
    await m1.click('.pl-foot .btn:has-text("이전")');
    await m1.waitForSelector('text=내 답은 받아 뒀어요');
    await order('next');
    await m2.waitForSelector('.opt');
    await m2.locator('.opt').nth(0).click(); // 둘 다 답했다: 정답이 저절로 공개된다
    await m1.waitForSelector('text=맞혔어요');
    await m2.waitForSelector('text=아쉬워요');

    t.step = '답하지 않은 척도에서 끝난 발표';
    await order('goto', { index: 1 });
    for (const p of [m1, m2]) {
      if (await p.locator('.rate').count()) continue;
      await p.click('.pace-go');
      await p.waitForSelector('.rate');
    }
    await m1.locator('.rate').nth(0).locator('.rate-btns button').nth(3).click(); // 한 사람은 하나만 고르고, 한 사람은 손대지 않았다
    await order('end');
    for (const p of [m1, m2]) {
      await p.waitForSelector('text=발표가 끝났어요', { timeout: 8000 });
      await p.locator('.stars button').nth(3).click();
      await p.click('.pl-foot .btn.primary');
      await p.waitForSelector('text=소중한 의견 고마워요');
      assert.equal(await p.locator('.error-text:visible, .toast.bad:visible').count(), 0, '별점을 보내는데 답하지 않은 척도의 안내가 나오지 않는다');
      await p.context().close();
    }
  },

  // 큰 화면·리모컨·휴대폰을 섞어 쓸 때: 한 기기에서 무언가 열어 둔 사이 다른 기기로 넘기면, 열어 둔 것이 새 장면을 가리거나 엉뚱한 슬라이드에 닿지 않아야 한다
  async together(t) {
    const { base, host, hostCtx, hostApi, watch } = t;
    await t.login();
    const vote = (question, more) => ({ type: 'choice', question, config: { options: ['가', '나'], ...more } });
    const pres = await hostApi('POST', '/api/presentations', { title: '섞어 쓰기', settings: { theme: 'paper', qna: 'all' }, slides: [
      vote('하나'), vote('둘'), { type: 'quiz', question: '셋', config: { mode: 'select', options: ['가', '나', '다'], correct: [0], seconds: 30 } }, vote('넷'), vote('다섯'),
      vote('여섯', { correct: [0], hideStart: true }), { type: 'open', question: '일곱', config: { vote: true, votes: 1, hideStart: true } },
    ] });
    const run = await hostApi('POST', `/api/presentations/${pres.id}/sessions`, {});
    const order = (type, extra) => hostApi('POST', `/api/host/sessions/${run.id}/command`, { type, ...extra });
    const now = () => hostApi('GET', `/api/host/sessions/${run.id}/view?peek=1`);
    const answer = await t.guests(run.code, 3);
    await order('next');
    for (let i = 0; i < 3; i++) await answer(i, [0]);
    await order('next');
    for (let i = 0; i < 3; i++) await answer(i, [1]);
    await order('prev');
    await host.goto(`${base}/present?s=${run.id}`);
    await host.waitForSelector('.st-q:has-text("하나")');
    const rm = await hostCtx.newPage();
    watch(rm, 'remote');
    await rm.setViewportSize({ width: 390, height: 800 });
    await rm.goto(`${base}/remote?s=${run.id}`);
    await rm.waitForSelector('.rm-meta:has-text("하나")');
    const go = async (title) => { // 리모컨으로 넘긴다. 막 바뀐 장면에서는 누름을 흘려보내므로 사람처럼 잠깐 뒤에 누른다
      await rm.waitForTimeout(500);
      await rm.click('#rm-next');
      await rm.waitForSelector(`.rm-meta:has-text("${title}")`);
      await host.waitForSelector(`.st-q:has-text("${title}")`);
    };
    const more = async () => {
      await host.mouse.move(700, 800);
      await host.mouse.move(720, 790);
      await host.click('.st-tools .tool[title="더 보기"]');
    };

    t.step = '확인 창을 띄운 사이 리모컨으로 넘기기';
    await more();
    await host.click('.st-menu >> text=이 슬라이드 응답 지우기');
    await host.waitForSelector('.modal.confirm');
    await go('둘');
    await host.waitForSelector('.modal-back', { state: 'detached' });
    assert.equal((await now()).answered, 3, '새 슬라이드의 응답이 그대로다');
    assert.equal((await order('prev')).answered, 3, '앞 슬라이드의 응답도 그대로다');
    await host.waitForSelector('.st-q:has-text("하나")');

    t.step = '메뉴를 펼친 사이 리모컨으로 넘기기';
    await rm.waitForSelector('.rm-meta:has-text("하나")');
    await more();
    await host.waitForSelector('.st-menu');
    await go('둘');
    assert.equal(await host.locator('.st-menu').count(), 0, '메뉴가 새 질문을 가리지 않는다');

    t.step = '시트를 펼친 사이 큰 화면에서 넘기기';
    await rm.click('.rm-meta');
    await rm.waitForSelector('.rm-srow.on:has-text("둘")');
    await order('prev');
    await rm.waitForSelector('.rm-srow.on:has-text("하나")'); // '지금' 표시가 따라온다
    assert.equal(await rm.locator('.rm-srow .badge:visible').count(), 1);
    await rm.keyboard.press('Escape');
    await rm.click('.rm-tool:has-text("타이머")');
    await rm.waitForSelector('.rm-times');
    await order('goto', { index: 2 });
    await rm.waitForSelector('.sheet', { state: 'detached' }); // 퀴즈에는 타이머를 더할 수 없다: 눌러도 소용없는 시트를 남기지 않는다

    t.step = '크게 띄운 질문 위로 퀴즈를 시작하기';
    await fetch(`${base}/api/play/${run.code}/qna`, { method: 'POST', headers: { 'x-device-token': `guest-${run.code}-0-0000000000`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'ask', text: '점심은 몇 시인가요?' }) });
    const q = (await now()).qna[0].id;
    await order('qna', { id: q, action: 'highlight', on: true });
    await host.waitForSelector('.st-spot');
    await rm.waitForFunction(() => /문제 시작/.test(document.querySelector('#rm-next').textContent));
    await rm.waitForTimeout(1300);
    await rm.click('#rm-next');
    await host.waitForSelector('.st-spot', { state: 'detached' });
    assert.notEqual((await now()).phase, 'wait');

    t.step = '보기가 막 열린 줄 모르고 한 번 더 누른 Enter';
    await host.waitForSelector('.st-main[data-phase=open]');
    await host.keyboard.press('Enter');
    await host.waitForTimeout(500);
    assert.equal((await now()).phase, 'open', '아무도 답하기 전에 정답이 나오지 않는다');
    await host.waitForTimeout(600);
    await host.keyboard.press('Enter');
    await host.waitForSelector('.st-main[data-phase=result]');

    t.step = '느린 회선에서 리모컨을 이어 누르기';
    await order('goto', { index: 3 });
    await rm.waitForSelector('.rm-meta:has-text("넷")');
    await rm.waitForTimeout(500);
    await rm.route('**/command?*', async (r) => {
      await new Promise((ok) => setTimeout(ok, 400));
      await r.continue();
    });
    await rm.click('#rm-next');
    await rm.click('.rm-tool >> nth=0'); // 앞의 것이 가는 동안 누른 '결과 가리기'도 버려지지 않는다
    await rm.waitForSelector('.rm-tool:has-text("결과 보기")');
    const v = await now();
    assert.deepEqual([v.index, v.hidden], [4, true]);
    await rm.unroute('**/command?*');

    t.step = '켜고 끄는 단추를 두 번 누르기';
    await host.waitForSelector('.st-q:has-text("다섯")');
    await host.waitForSelector('text=결과는 잠시 뒤에 함께 봐요'); // 리모컨에서 가린 것이 큰 화면에 닿았다
    await host.waitForTimeout(400);
    await host.keyboard.press('h');
    await host.keyboard.press('h');
    await rm.waitForSelector('.rm-tool:has-text("결과 보는 중")');
    await host.waitForTimeout(400);
    assert.equal((await now()).hidden, false, '큰 화면: 두 번 눌려도 한 번만 바뀐다');
    await rm.dblclick('.rm-tool >> nth=0');
    await rm.waitForTimeout(600);
    assert.equal((await now()).hidden, true, '리모컨: 두 번 눌려도 한 번만 바뀐다');

    t.step = '가려 둔 결과: 정답을 공개하거나 공감 투표를 시작하면 함께 보인다';
    await order('goto', { index: 5 });
    await host.waitForSelector('.st-q:has-text("여섯")');
    for (let i = 0; i < 3; i++) await answer(i, [0]);
    await host.waitForSelector('.st-bubble:has-text("하나를 골라 주세요")');
    await host.keyboard.press('t'); // 예시 응답을 켜 둔 채
    await host.waitForSelector('text=예시 응답 · 저장되지 않아요');
    await rm.waitForSelector('.rm-meta:has-text("여섯")');
    await rm.click('.rm-step .btn');
    await host.waitForSelector('.vz-badge:visible');
    assert.equal(await host.locator('text=예시 응답 · 저장되지 않아요').count(), 0, '진짜 정답을 보여 줄 때는 지어낸 응답이 남지 않는다');
    await order('goto', { index: 6 });
    await host.waitForSelector('.st-q:has-text("일곱")');
    for (let i = 0; i < 3; i++) await answer(i, `의견 ${i + 1}`);
    await rm.waitForSelector('.rm-step .btn:has-text("투표 시작")');
    await rm.waitForTimeout(500);
    await rm.route('**/view?*', async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue().catch(() => {}); }); // 리모컨은 아직 모른다
    await rm.waitForTimeout(1100);
    await host.keyboard.press('Enter');
    await host.waitForSelector('text=공감 투표 중 ·');
    assert.equal(await host.locator('.vz-note:visible, .vz-card:visible, .vz-open :text("의견 1")').first().isVisible(), true, '고르고 있는 의견이 큰 화면에도 보인다');
    await rm.click('.rm-step .btn');
    await rm.waitForTimeout(400);
    assert.equal((await now()).voting, 1, '둘이 함께 시작해도 투표가 바로 끝나지 않는다');
    await rm.unroute('**/view?*');

    t.step = '덮개 위로 크게 띄운 질문, 번갈아 열리는 참여 안내와 질문 목록';
    await host.keyboard.press('i');
    await host.waitForSelector('.st-joinover');
    await order('qna', { id: q, action: 'highlight', on: true });
    await host.waitForSelector('.st-spot');
    await host.waitForSelector('.st-joinover', { state: 'hidden' });
    await host.keyboard.press('i');
    await host.waitForSelector('.st-joinover');
    await host.keyboard.press('q');
    await host.waitForSelector('.qpanel');
    await host.waitForSelector('.st-joinover', { state: 'hidden' });
    await host.keyboard.press('q');
    await host.keyboard.press('k');
    await host.waitForSelector('.keys');
    await host.keyboard.press('ArrowLeft');
    await host.waitForSelector('.keys', { state: 'detached' });
    await host.waitForTimeout(400);
    assert.equal((await now()).index, 6, '단축키 목록만 닫히고 슬라이드는 그대로다');

    t.step = '창을 띄워 둔 사이 리모컨에서 마치기';
    await order('goto', { index: 4 });
    await host.waitForSelector('.st-q:has-text("다섯")');
    await host.keyboard.press('q');
    await more();
    await host.click('.st-menu >> text=이 슬라이드 응답 지우기');
    await host.waitForSelector('.modal.confirm');
    await order('end');
    await host.waitForSelector('.closing');
    await host.waitForSelector('.modal-back', { state: 'detached' });
    assert.equal(await host.locator('.qpanel, .st-menu, .st-spot').count(), 0, '마무리 장면 위에 아무것도 남지 않는다');
    await rm.waitForSelector('text=발표가 끝났어요');

    // 누른 것은 누를 때 보던 장면의 것이다: 회선이 끊긴 사이에 누른 것이 나중에 엉뚱한 슬라이드에 닿지 않는다
    t.step = '큰 화면의 회선이 끊긴 사이에 누르기';
    const two = await hostApi('POST', '/api/presentations', { title: '끊김', settings: { theme: 'paper' }, slides: [vote('첫째', { correct: [0] }), vote('둘째', { correct: [1] }), vote('셋째', { correct: [0] }), vote('넷째')] });
    const run2 = await hostApi('POST', `/api/presentations/${two.id}/sessions`, {});
    const tell = async (type, extra) => (await hostCtx.request.post(`${base}/api/host/sessions/${run2.id}/command`, { data: { type, ...extra } })).json(); // 큰 화면의 회선과 상관없이 간다
    await tell('next');
    await host.goto(`${base}/present?s=${run2.id}`);
    await host.waitForSelector('.st-q:has-text("첫째")');
    await host.waitForTimeout(1100);
    const cut = () => host.route('**/api/host/**', (r) => r.abort());
    const back = () => host.unroute('**/api/host/**');
    await cut();
    await host.keyboard.press('Enter'); // 정답 보기
    await host.waitForTimeout(600);
    await tell('next'); // 그사이 리모컨으로 넘겼다
    await back();
    await host.waitForSelector('.toast:has-text("그사이 슬라이드가 넘어가서")', { timeout: 8000 });
    await host.waitForSelector('.st-q:has-text("둘째")');
    const peek = async () => (await hostCtx.request.get(`${base}/api/host/sessions/${run2.id}/view?peek=1`)).json();
    assert.deepEqual([(await peek()).index, (await peek()).shown], [1, false], '새 슬라이드의 정답이 나오지 않는다');

    t.step = '끊긴 동안 "다음"을 거듭 누르기';
    await host.waitForTimeout(1100);
    await cut();
    for (let i = 0; i < 3; i++) {
      await host.keyboard.press('ArrowRight');
      await host.waitForTimeout(900);
    }
    await back();
    await host.waitForSelector('.st-q:has-text("셋째")', { timeout: 8000 });
    await host.waitForTimeout(1500);
    assert.equal((await peek()).index, 2, '답이 없어 거듭 누른 것은 한 번이다');
  },

  // 휴대폰: 신호가 끊겼다 이어지거나, 쓰는 중에 발표가 넘어갈 때
  async phones(t) {
    const { hostApi, submit, shot } = t;
    await t.login();
    const talk = async (slides, settings) => {
      const pres = await hostApi('POST', '/api/presentations', { title: '휴대폰', settings, slides });
      const run = await hostApi('POST', `/api/presentations/${pres.id}/sessions`, {});
      const order = (type, extra) => hostApi('POST', `/api/host/sessions/${run.id}/command`, { type, ...extra });
      return { code: run.code, order, go: (index) => order('goto', { index }), now: () => hostApi('GET', `/api/host/sessions/${run.id}/view?peek=1`) };
    };
    const quiz = (question) => ({ type: 'quiz', question, config: { mode: 'select', options: ['서울', '부산'], correct: [0], seconds: 30 } });
    const on = (p, text) => p.waitForSelector(`.p-q:has-text("${text}")`);
    const gone = (p) => p.waitForSelector('.sheet', { state: 'detached', timeout: 4000 });
    const said = (p, text) => p.waitForSelector(`.toast:has-text("${text}")`, { timeout: 9000 });
    // 그 자리를 누르면 정말 그것이 눌리는지: 위를 덮은 것이 없어야 한다
    const onTop = (p, sel) => p.locator(sel).first().evaluate((n) => { const r = n.getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!e && (e === n || n.contains(e)); });

    const a = await talk([
      { type: 'number', question: '몇 년 다녔나요?', config: { min: 0, max: 30 } },
      { type: 'scale', question: '오늘 어땠나요?', config: { items: ['전체'], max: 5 } },
      { type: 'choice', question: '점심은?', config: { options: ['한식', '중식', '일식'] } },
      { type: 'open', question: '의견을 적어 주세요', config: { multi: true, vote: true, votes: 1 } },
      quiz('수도는?'), { type: 'choice', question: '다음 모임은?', config: { options: ['월요일', '금요일'] } },
    ], { qna: 'all' });
    const line = weakLine();
    const [me, you] = await Promise.all([t.join(a.code, '나폰', { line }), t.join(a.code, '너폰')]);

    t.step = '숫자 칸에 커서를 둔 채 질문이 바뀐다';
    await a.order('next');
    await on(me, '몇 년');
    await me.click('.entry input, .p-body input');
    await me.keyboard.type('12');
    await a.order('next');
    await on(me, '오늘 어땠나요?');
    await me.locator('.rate-btns button').nth(3).click(); // 앞 질문에 적던 숫자가 새 질문의 답 자리에 끼어들면 여기서 오류가 난다
    await submit(me);
    await me.waitForSelector('text=잘 받았어요');
    assert.equal((await a.now()).tally.items[0].avg, 4);
    await a.order('next');
    await on(me, '점심은?');
    await me.locator('.opt').nth(1).click();

    t.step = '보낸 답이 닿지 않은 동안';
    line.mute();
    await submit(me);
    await me.waitForSelector('.pl-foot .btn.primary:has-text("연결되면 보낼게요")', { timeout: 6000 });
    const box = await me.locator('.opt').nth(2).boundingBox();
    await me.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    assert.match(await me.locator('.opt.on').innerText(), /중식/, '보내는 중에는 고른 것이 바뀌지 않는다: 화면과 보낸 답이 같아야 한다');
    await shot(me, '60-phone-held', 700);
    line.up();
    await me.waitForSelector('text=잘 받았어요', { timeout: 15000 });
    assert.deepEqual((await a.now()).tally.counts, [0, 1, 0]);

    t.step = '하나 더 쓰던 의견은 넘어갔다 돌아와도 남는다';
    await a.order('next');
    await on(me, '의견을');
    await me.fill('textarea', '회의가 너무 길어요');
    line.cut();
    await submit(me);
    await me.waitForSelector('.p-off:not(.hidden)');
    line.up();
    await me.waitForSelector('text=잘 받았어요', { timeout: 15000 });
    assert.equal((await a.now()).answered, 1);
    assert.equal((await a.now()).tally.items.length, 1, '다시 보낸 의견은 한 번만 담긴다');
    await me.click('text=하나 더 보내기');
    await me.fill('textarea', '월요일 회의를 없애 주세요');
    await a.go(2);
    await said(me, '쓰던 답은 보내지 않고 남겨 뒀어요');
    await a.go(3);
    await me.click('text=하나 더 보내기');
    assert.equal(await me.inputValue('textarea'), '월요일 회의를 없애 주세요');

    t.step = '공감은 누르는 순간 켜진다';
    await you.fill('textarea', '재택을 늘려 주세요');
    await submit(you);
    await you.waitForSelector('text=잘 받았어요');
    await a.order('reveal', { on: true });
    const item = me.locator('.vote-item:has-text("재택을")');
    await item.waitFor();
    line.mute();
    await item.click();
    assert.equal(await item.getAttribute('aria-pressed'), 'true', '대답을 기다리지 않는다');
    assert.match(await me.locator('.vote-left').innerText(), /모두 썼어요/);
    line.cut();
    line.up();
    for (let i = 0; i < 40 && (await a.now()).tally.items.find((x) => x.text.includes('재택')).votes !== 1; i++) await me.waitForTimeout(200);
    assert.equal((await a.now()).tally.items.find((x) => x.text.includes('재택')).votes, 1, '끊겨서 닿지 못한 공감은 이어지면 다시 보낸다');
    assert.equal(await item.getAttribute('aria-pressed'), 'true');

    t.step = '창을 열어 둔 채 퀴즈가 시작된다';
    await me.click('.qna-fab');
    await me.fill('.sheet textarea', '휴가 제도가 궁금해요');
    await you.click('.pl-me');
    await you.fill('#name-edit', '새이름');
    await a.go(4);
    await me.waitForFunction(() => document.querySelector('.pl-kicker').textContent.includes('퀴즈'));
    assert.equal(await me.locator('.sheet').count(), 1, '퀴즈가 시작되기 전에는 쓰던 창을 닫지 않는다');
    await a.order('next');
    await Promise.all([gone(me), gone(you)]);
    await me.waitForSelector('.ptile');
    assert.ok(await onTop(me, '.ptile') && await onTop(you, '.ptile'), '보기를 가리는 창이 없다');
    await me.waitForTimeout(450);
    await me.locator('.ptile').first().click();
    await me.waitForSelector('text=잘 받았어요');
    await me.click('.qna-fab');
    assert.equal(await me.inputValue('.sheet textarea'), '휴가 제도가 궁금해요', '쓰던 질문은 그대로 있다');
    await me.click('.sheet .q-form .btn');
    await me.waitForSelector('.sheet .q-item');
    await me.click('.sheet .icon-btn');
    await you.click('.pl-me');
    assert.equal(await you.inputValue('#name-edit'), '새이름', '쓰던 이름도 그대로 있다');

    t.step = '이름을 바꾸는 중에 신호가 끊긴다';
    await gone(me);
    await me.click('.pl-me');
    await me.fill('#name-edit', '바꾼이름');
    line.mute();
    await me.click('.sheet button[type=submit]');
    await me.waitForSelector('.p-off:not(.hidden)', { timeout: 6000 });
    assert.ok(await onTop(me, '.p-off'), '끊겼다는 말은 열어 둔 창 위에 보인다');
    line.up();
    await me.waitForSelector('.pl-me:has-text("바꾼이름")', { timeout: 15000 });
    await gone(me);

    t.step = '끊긴 사이에 발표가 끝난다';
    await a.go(5);
    await on(me, '다음 모임은?');
    await me.locator('.opt').nth(1).click();
    line.cut();
    await submit(me);
    await me.waitForSelector('.p-off:not(.hidden)');
    await a.order('end');
    line.up();
    await said(me, '발표가 끝나서 마지막 답은 보내지 못했어요');
    await me.waitForSelector('text=발표가 끝났어요');

    // ----- 각자 넘기는 발표 -----
    t.step = '각자 넘기는 발표: 쓰는 동안 발표자 쪽에서만 일이 벌어진다';
    const b = await talk([{ type: 'open', question: '바라는 점은?', config: {} }, { type: 'qna', question: '무엇이든', config: {} }, quiz('수도는?'), quiz('둘째 퀴즈'), { type: 'choice', question: '마지막', config: { options: ['가', '나'] } }], { pace: 'audience', qna: 'slide', deviceResults: true });
    const guest = await t.guests(b.code, 2);
    const p = await t.join(b.code, '각자');
    await b.order('next');
    await on(p, '바라는 점은?');
    assert.equal(await p.locator('.qna-fab').count(), 0, '질문 단추는 모든 슬라이드에서 질문을 받을 때만 있다');
    await p.click('textarea');
    await p.keyboard.type('조용한 ');
    const kept = async (text) => assert.deepEqual(await p.evaluate(() => [document.activeElement.tagName, document.activeElement.value]), ['TEXTAREA', text], '커서와 글이 그대로다');
    await b.go(2);
    await b.order('next');
    await p.waitForSelector('.p-call:not(.hidden):has-text("지금 퀴즈가 시작됐어요")', { timeout: 6000 });
    await guest(0, 0);
    await p.keyboard.type('자리');
    await kept('조용한 자리');
    for (const step of ['정답', '순위표', '떠남']) {
      await b.order('next');
      await p.waitForTimeout(250);
      await kept('조용한 자리').catch((e) => { throw new Error(step + ': ' + e.message); });
    }
    assert.equal((await b.now()).index, 3);
    await p.click('.skip');
    await on(p, '무엇이든');

    t.step = '각자 넘기는 발표: 발표자가 다른 곳에 있어도 질문한다';
    await p.fill('textarea', '재택은 며칠인가요?');
    await p.click('.q-form .btn');
    await p.waitForSelector('.q-item:has-text("재택은 며칠인가요?")');
    assert.equal((await b.now()).qnaCount, 1);

    t.step = '각자 넘기는 발표: 창을 열어 둔 채 퀴즈가 시작된다';
    await p.click('.pl-me');
    await p.waitForSelector('#name-edit');
    await b.order('next');
    await p.waitForSelector('.p-call:not(.hidden) .chip');
    await p.waitForTimeout(400);
    assert.ok(await onTop(p, '.p-call .chip'), '퀴즈를 부르는 줄은 열어 둔 창 위에 보이고 눌린다');
    await shot(p, '61-phone-call-over-sheet');
    await p.click('.p-call .chip');
    await gone(p);
    await on(p, '둘째 퀴즈');
    await p.click('.skip');
    await on(p, '마지막');
    assert.deepEqual(await p.locator('.pl-foot .btn.primary').evaluate((n) => [n.textContent, n.disabled]), ['보내기', true], '고르기 전에도 단추의 글자는 있다');
    await b.order('end');
  },
};

async function runPart(name) {
  const t = await boot();
  try {
    await PARTS[name](t);
    assert.deepEqual(t.problems, [], '브라우저 콘솔 오류가 없어야 한다');
  } catch (e) {
    console.error(`[${name}] 실패한 단계: ${t.step}\n${e.stack || e}`);
    if (t.problems.length) console.error('브라우저 오류:\n' + t.problems.join('\n'));
    let n = 0;
    for (const ctx of t.browser.contexts()) for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(SHOTS, `fail-${name}-${n++}.png`) }).catch(() => {});
    process.exitCode = 1;
  } finally {
    await t.browser.close();
    await t.app.close();
  }
}

(async () => {
  const names = process.argv.slice(2).filter(Boolean);
  for (const n of names) if (!PARTS[n]) { console.error(`모르는 부분: ${n} (있는 것: ${Object.keys(PARTS).join(', ')})`); process.exit(2); }
  const t0 = Date.now();
  fs.mkdirSync(SHOTS, { recursive: true });
  if (process.env.E2E_CHILD) return runPart(names[0]);
  const todo = names.length ? names : Object.keys(PARTS);
  if (!names.length) for (const f of fs.readdirSync(SHOTS)) if (/^(\d\d[a-z]?-|fail-).*\.png$/.test(f)) fs.rmSync(path.join(SHOTS, f)); // 전체를 돌릴 때만 지난 그림을 치운다
  const { spawn } = require('node:child_process');
  const bad = [];
  await Promise.all(todo.map((n) => new Promise((done) => {
    const at = Date.now();
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', __filename, n], { env: { ...process.env, E2E_CHILD: '1', SHOTS_DIR: SHOTS }, stdio: 'inherit' });
    child.on('exit', (code) => {
      if (code) bad.push(n);
      console.log(`${code ? '실패' : '통과'}: ${n} (${Math.round((Date.now() - at) / 1000)}초)`);
      done();
    });
  })));
  if (bad.length) {
    console.error(`브라우저 시험 실패: ${bad.join(', ')}`);
    process.exitCode = 1;
  } else console.log(`브라우저 시험 통과 (${Math.round((Date.now() - t0) / 1000)}초). 화면 그림: ${SHOTS}`);
})();
