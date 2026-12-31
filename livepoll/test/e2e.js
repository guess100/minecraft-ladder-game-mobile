'use strict';
// 실제 브라우저로 발표자 1명 + 참가자 3명을 띄워 처음부터 끝까지 진행해 본다.
// 참가자 한 명은 WebSocket 없이 HTTPS 폴링만 쓴다(사내 PC 상황).
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../server/index.js');

const SHOTS = path.join(__dirname, 'shots');
const SCALE = Number(process.env.SHOT_SCALE) || 1; // 사람이 볼 그림은 SHOT_SCALE=2
const DECK = [
  { type: 'choice', question: '오늘 워크숍에서 가장 기대하는 것은?', config: { options: ['새로운 아이디어', '팀과의 대화', '맛있는 점심', '일찍 끝나는 것'], multi: false } },
  { type: 'wordcloud', question: '우리 팀을 한 단어로 표현한다면?', config: { maxWords: 3 } },
  { type: 'open', question: '내년에 꼭 바꾸고 싶은 한 가지는?', config: { maxLen: 150 } },
  { type: 'scale', question: '이번 분기를 돌아보면', config: { items: ['목표가 분명했다', '협업이 원활했다', '일정이 적절했다'], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' } },
  { type: 'ranking', question: '다음 분기 우선순위를 정해 주세요', config: { options: ['품질 개선', '신규 기능', '자동화', '문서 정리'] } },
  { type: 'quiz', question: '우리 회사 창립 연도는?', config: { options: ['1995년', '2001년', '2008년', '2015년'], correct: 1, seconds: 20 } },
  { type: 'qna', question: '무엇이든 물어보세요', config: {} },
  { type: 'content', question: '참여해 주셔서 감사합니다', config: { body: '결과는 정리해서 공유하겠습니다.\n오후 일정은 2시에 시작합니다.' } },
];

(async () => {
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  const app = createApp({ memory: true, quiet: true, env: { ADMIN_USER: 'admin', ADMIN_PASSWORD: 'admin-pass-1234' } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  const problems = [];
  const watch = (page, name) => {
    page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && problems.push(`${name}: ${m.text()}`));
  };
  const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + '.png') });
  let step = '';
  try {
    // ----- 발표자: 로그인, 자료 만들기 -----
    step = '로그인';
    const hostCtx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: SCALE });
    const host = await hostCtx.newPage();
    watch(host, 'host');
    await host.goto(base + '/app');
    await host.waitForURL(/\/login/);
    await host.fill('input[type=text]', 'admin');
    await host.fill('input[type=password]', 'admin-pass-1234');
    await host.click('button[type=submit]');
    await host.waitForURL(/\/app/);
    await host.waitForSelector('text=내 발표 자료');

    step = '편집';
    await host.click('text=+ 새 발표 자료');
    await host.waitForURL(/\/edit\?id=/);
    const presId = new URL(host.url()).searchParams.get('id');
    await host.fill('header input[type=text]', '분기 워크숍');
    await host.fill('#q-input', '편집 화면에서 쓴 질문');
    const opt = host.locator('.opt-row input');
    await opt.nth(0).fill('첫째');
    await opt.nth(1).fill('둘째');
    await host.click('text=+ 보기 추가');
    await host.locator('.opt-row input').nth(2).fill('셋째');
    await host.waitForFunction(() => document.querySelector('.save-state').textContent === '저장됨');
    let saved = await host.evaluate((id) => fetch('/api/presentations/' + id).then((r) => r.json()), presId);
    assert.equal(saved.title, '분기 워크숍');
    assert.deepEqual(saved.slides[0].config.options, ['첫째', '둘째', '셋째']);
    // 퀴즈 슬라이드 추가 후 정답 지정
    await host.click('.type-menu button:has-text("퀴즈")');
    await host.fill('#q-input', '정답은 둘째');
    await host.locator('.opt-row .mark').nth(1).click();
    await host.waitForFunction(() => document.querySelector('.save-state').textContent === '저장됨');
    saved = await host.evaluate((id) => fetch('/api/presentations/' + id).then((r) => r.json()), presId);
    assert.equal(saved.slides[1].type, 'quiz');
    assert.equal(saved.slides[1].config.correct, 1);
    await shot(host, '01-edit');
    // 시험용 전체 자료로 바꿔 넣는다
    await host.evaluate(([id, slides]) => fetch('/api/presentations/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '분기 워크숍', settings: {}, slides }) }), [presId, DECK]);
    await host.reload();
    await host.waitForSelector('.thumb');
    assert.equal(await host.locator('.thumb').count(), DECK.length);
    for (let i = 0; i < DECK.length; i++) {
      await host.locator('.thumb').nth(i).click();
      await host.waitForTimeout(120);
    }
    await host.locator('.thumb').nth(1).click();
    await host.waitForTimeout(1000);
    await shot(host, '02-edit-wordcloud');

    step = '발표 시작';
    await host.click('text=발표 시작');
    await host.waitForURL(/\/present\?s=/);
    const sid = new URL(host.url()).searchParams.get('s');
    await host.waitForSelector('.overlay:not(.hidden) .code');
    const code = (await host.textContent('.overlay .code')).replace(/\D/g, '');
    assert.match(code, /^\d{6}$/);
    await shot(host, '03-join-overlay');

    // ----- 참가자 3명 -----
    step = '참가';
    const players = [];
    for (const [i, name] of ['김하나', '이두리', '박세찌'].entries()) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: SCALE });
      const p = await ctx.newPage();
      watch(p, 'player' + i);
      if (i === 0) {
        // 첫 화면에서 코드를 직접 입력
        await p.goto(base + '/');
        await p.fill('.code-input', code);
        await p.click('button[type=submit]');
        await p.waitForURL(/\/j\/\d{6}/);
      } else await p.goto(`${base}/j/${code}${i === 2 ? '?net=poll' : ''}`);
      await p.waitForSelector('text=이름을 알려 주세요');
      await p.fill('input[type=text]', name);
      await p.click('text=참가하기');
      await p.waitForSelector('.choice');
      players.push(p);
    }
    await host.waitForFunction(() => /3명/.test(document.querySelector('#ov-count').textContent), null, { timeout: 5000 });
    await host.keyboard.press('Space'); // 안내 닫기
    await host.waitForSelector('.overlay.hidden', { state: 'attached' });
    const [a, b, c] = players;
    const key = async (k) => {
      const before = await host.evaluate(() => window.__lpVersion);
      await host.keyboard.press(k);
      await host.waitForFunction((b) => window.__lpVersion !== b, before, { timeout: 4000 });
    };
    const space = () => key('Space');
    const submit = (p) => p.click('text=제출하기');
    const hostText = () => host.textContent('.p-viz');
    const waitHost = (fn, arg) => host.waitForFunction(fn, arg, { timeout: 4000 });

    step = '객관식';
    await a.locator('.choice').nth(0).click(); await submit(a);
    await b.locator('.choice').nth(0).click(); await submit(b);
    await c.locator('.choice').nth(2).click(); await submit(c);
    await c.waitForSelector('text=제출했습니다');
    await waitHost(() => [...document.querySelectorAll('.v-val')].map((x) => x.firstChild.textContent).join(',') === '2,0,1,0');
    await host.waitForTimeout(800);
    await shot(host, '04-choice-live');
    await shot(c, '05-player-submitted');
    // 고치기
    await c.click('text=응답 고치기');
    await c.locator('.choice').nth(1).click(); await submit(c);
    await waitHost(() => [...document.querySelectorAll('.v-val')].map((x) => x.firstChild.textContent).join(',') === '2,1,0,0');
    await key('h');
    await host.waitForSelector('.hidden-results');
    await key('h');
    await host.waitForSelector('.v-bars');
    await space(); // 결과(마감)
    await a.waitForSelector('text=응답이 마감되었습니다');

    step = '워드클라우드';
    await space();
    for (const [p, words] of [[a, ['신뢰', '도전', '유쾌']], [b, ['신뢰', '도전']], [c, ['신뢰', '끈기', '속도']]]) {
      await p.waitForSelector('input[placeholder="단어 1"]');
      for (const [i, w] of words.entries()) await p.fill(`input[placeholder="단어 ${i + 1}"]`, w);
      await submit(p);
    }
    await waitHost(() => document.querySelectorAll('.v-word').length === 5);
    await host.waitForTimeout(1000);
    await shot(host, '06-wordcloud');
    const sizes = await host.evaluate(() => Object.fromEntries([...document.querySelectorAll('.v-word')].map((w) => [w.textContent, parseFloat(w.style.fontSize)])));
    assert.ok(sizes['신뢰'] > sizes['도전'] && sizes['도전'] > sizes['끈기'], '많이 나온 단어가 더 크다: ' + JSON.stringify(sizes));
    const boxes = await host.evaluate(() => [...document.querySelectorAll('.v-word')].map((w) => { const r = w.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const [x1, y1, x2, y2] = boxes[i]; const [u1, v1, u2, v2] = boxes[j];
      assert.ok(x2 <= u1 || u2 <= x1 || y2 <= v1 || v2 <= y1, '단어가 서로 겹치지 않는다');
    }
    await space();

    step = '주관식';
    await space();
    for (const [p, t] of [[a, '회의 시간을 절반으로 줄이면 좋겠습니다'], [b, '<img src=x onerror=alert(1)> 문서화를 더 잘하고 싶어요'], [c, '재택 근무일을 유연하게']]) {
      await p.waitForSelector('textarea');
      await p.fill('textarea', t);
      await submit(p);
    }
    await waitHost(() => document.querySelectorAll('.v-card').length === 3);
    assert.equal(await host.locator('.v-card img').count(), 0, '응답은 글자로만 표시된다');
    await host.waitForTimeout(600);
    await shot(host, '07-open');
    await space();

    step = '척도';
    await space();
    for (const [p, vals] of [[a, [5, 4, 3]], [b, [4, 4, 2]], [c, [5, 3, 2]]]) {
      await p.waitForSelector('.scale-btns');
      for (const [i, v] of vals.entries()) await p.locator('.scale-btns').nth(i).locator('button').nth(v - 1).click();
      await submit(p);
    }
    await waitHost(() => [...document.querySelectorAll('.v-avg')].map((x) => x.textContent).join(',') === '4.7,3.7,2.3');
    await host.waitForTimeout(800);
    await shot(host, '08-scale');
    await shot(a, '09-player-after-scale');
    await space();

    step = '순위';
    await space();
    for (const p of players) await p.waitForSelector('.rank-item');
    await shot(b, '10-player-ranking');
    await a.locator('.rank-item').nth(2).locator('.mv').nth(0).click(); // 자동화를 위로
    await a.locator('.rank-item').nth(1).locator('.mv').nth(0).click(); // 1위로
    await submit(a);
    await b.locator('.rank-item').nth(2).locator('.mv').nth(0).click();
    await submit(b);
    await submit(c);
    await waitHost(() => /응답 3명/.test(document.querySelector('.p-status').textContent));
    await host.waitForTimeout(800);
    await shot(host, '11-ranking');
    await space();

    step = '퀴즈';
    await space(); // 퀴즈 대기
    await a.waitForSelector('text=곧 시작합니다');
    assert.equal(await a.locator('.quiz-btn').count(), 0);
    await shot(host, '12-quiz-wait');
    await space(); // 시작
    for (const p of players) await p.waitForSelector('.quiz-btn');
    await shot(a, '13-player-quiz');
    await host.waitForSelector('.timer');
    await a.locator('.quiz-btn').nth(1).click();
    await b.waitForTimeout(700);
    await b.locator('.quiz-btn').nth(1).click();
    await c.locator('.quiz-btn').nth(3).click();
    await waitHost(() => /응답 3명/.test(document.querySelector('.p-status').textContent));
    assert.equal(await host.locator('.v-fill').count(), 0, '응답 중에는 분포를 보여 주지 않는다');
    await space(); // 마감
    await space(); // 정답 공개
    await host.waitForSelector('.v-row.correct');
    await host.waitForTimeout(800);
    await shot(host, '14-quiz-result');
    await a.waitForSelector('text=/정답! \\+\\d+점/');
    await c.waitForSelector('text=아쉽네요');
    await shot(a, '15-player-quiz-result');
    await space(); // 순위
    await host.waitForSelector('.v-brow');
    assert.deepEqual(await host.locator('.v-brow div:nth-child(2)').allTextContents(), ['김하나', '이두리', '박세찌']);
    await host.waitForTimeout(900);
    await shot(host, '16-leaderboard');

    step = 'Q&A';
    await space();
    await a.waitForSelector('textarea');
    await a.fill('textarea', '다음 워크숍은 언제 하나요?');
    await a.click('text=질문 올리기');
    await b.waitForSelector('.q-item');
    await b.fill('textarea', '오늘 자료는 공유되나요?');
    await b.click('text=질문 올리기');
    await c.waitForFunction(() => document.querySelectorAll('.q-item').length === 2, null, { timeout: 5000 });
    await c.locator('.q-item:has-text("자료는 공유") .up').click();
    await a.waitForFunction(() => document.querySelectorAll('.q-item').length === 2, null, { timeout: 5000 });
    await a.locator('.q-item:has-text("자료는 공유") .up').click();
    await waitHost(() => { const r = [...document.querySelectorAll('.v-qrow')].sort((x, y) => x.style.order - y.style.order); return r.length === 2 && /자료는 공유/.test(r[0].textContent) && /^2/.test(r[0].textContent); });
    await shot(host, '17-qna');
    await shot(c, '18-player-qna');

    step = '리모컨';
    const remote = await hostCtx.newPage();
    watch(remote, 'remote');
    await remote.setViewportSize({ width: 390, height: 780 });
    await remote.goto(`${base}/remote?s=${sid}`);
    await remote.waitForSelector('.mod-row');
    await shot(remote, '19-remote');
    await remote.click('.remote .nav .btn.primary'); // 질문 받기 종료
    await waitHost(() => /질문 받기 종료/.test(document.querySelector('.p-status').textContent));
    await remote.click('.remote .nav .btn.primary'); // 내용 슬라이드
    await waitHost(() => /감사합니다/.test(document.querySelector('.p-q').textContent));
    await a.waitForSelector('text=큰 화면을 봐 주세요');
    await shot(host, '20-content');
    assert.ok(await host.locator('.p-bar .btn.primary').isDisabled(), '마지막 슬라이드에서는 다음 버튼이 꺼진다');

    step = '종료와 결과';
    host.on('dialog', (d) => d.accept());
    await host.click('text=발표 종료');
    await host.waitForURL(/\/results\?s=/);
    await host.waitForSelector('text=퀴즈 순위');
    await a.waitForSelector('text=발표가 끝났습니다');
    await c.waitForSelector('text=발표가 끝났습니다', { timeout: 6000 });
    await shot(host, '21-results');
    await host.screenshot({ path: path.join(SHOTS, '22-results-full.png'), fullPage: true });
    const csv = await host.evaluate((id) => fetch(`/api/sessions/${id}/export?kind=summary`).then((r) => r.text()), sid);
    assert.match(csv, /새로운 아이디어,2/);
    assert.match(csv, /신뢰,3/);

    step = '관리·접속 시험 화면';
    await host.goto(base + '/admin');
    await host.waitForSelector('text=사용 기록');
    await shot(host, '23-admin');
    await host.goto(base + '/check');
    await host.waitForFunction(() => /성공 [2-9]회/.test(document.body.textContent), null, { timeout: 6000 });
    await host.waitForSelector('text=가능');
    await shot(host, '24-check');
    await host.goto(base + '/app');
    await host.waitForSelector('text=지난 진행 결과');
    await shot(host, '25-app');

    assert.deepEqual(problems, [], '브라우저 콘솔 오류가 없어야 한다');
    console.log('브라우저 시험 통과. 화면 그림: ' + SHOTS);
  } catch (e) {
    console.error(`실패한 단계: ${step}\n${e.stack || e}`);
    let n = 0;
    for (const ctx of browser.contexts()) for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(SHOTS, `fail-${n++}.png`) }).catch(() => {});
    if (problems.length) console.error('브라우저 오류:\n' + problems.join('\n'));
    process.exitCode = 1;
  } finally {
    await browser.close();
    await app.close();
  }
})();
