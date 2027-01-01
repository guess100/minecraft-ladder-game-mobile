'use strict';
// 디자인 점검용: 모든 시각화 유형을 예시 데이터로 그려 그림으로 저장한다.
//   node test/gallery.js [테마 ...]   (기본: light dark)
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');
const { createApp } = require('../server/index.js');

const OUT = process.env.SHOTS_DIR || path.join(__dirname, 'shots');
const themes = process.argv.slice(2).length ? process.argv.slice(2) : ['light', 'dark'];
const HTML = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><link rel="stylesheet" href="/css/ui.css"><link rel="stylesheet" href="/css/viz.css">
<style>body{margin:0;padding:24px;background:#d9dbe6}.g{display:grid;grid-template-columns:repeat(2,1fr);gap:20px}
.cell{background:var(--stage-bg);color:var(--stage-ink);border-radius:18px;padding:28px 34px;display:flex;flex-direction:column;gap:14px;height:470px;font-size:22px}
.cell h3{font-size:1.25em;font-weight:800;margin:0}.cell .box{flex:1;min-height:0}.tag{font-size:12px;color:var(--stage-ink2);font-weight:700}</style></head>
<body><div class="g" id="g"></div><script src="/js/common.js"></script><script src="/js/avatars.js"></script><script src="/js/viz.js"></script></body></html>`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const app = createApp({ memory: true, quiet: true, env: { ADMIN_USER: 'admin', ADMIN_PASSWORD: 'admin-pass-1234' } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, deviceScaleFactor: Number(process.env.SHOT_SCALE) || 1 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await page.route('**/__gallery', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: HTML }));
  for (const theme of themes) {
    await page.goto(base + '/__gallery');
    await page.evaluate(async (theme) => {
      await document.fonts.ready;
      const { el } = LP;
      const g = document.getElementById('g');
      const S = (type, question, config) => ({ id: type + Math.random().toString(36).slice(2, 6), type, question, config });
      const decks = [
        ['객관식 · 세로 막대', S('choice', '오늘 워크숍에서 가장 기대하는 것은?', { options: ['새로운 아이디어', '팀과의 대화', '맛있는 점심', '일찍 끝나기'], layout: 'bars' })],
        ['객관식 · 정답 공개', S('choice', '우리 회사 창립 연도는?', { options: ['1995년', '2001년', '2008년', '2015년'], layout: 'bars', correct: [1] }), { reveal: true }],
        ['객관식 · 가로 막대(긴 보기)', S('choice', '다음 분기에 가장 먼저 해야 할 일은 무엇일까요?', { options: ['고객 문의 응답 시간 줄이기', '신규 입사자 교육 자료 정리', '배포 과정 자동화', '분기 목표 다시 세우기', '회의 수 줄이기', '문서 검색 개선', '야근 없는 금요일'], layout: 'bars', percent: true })],
        ['객관식 · 도넛', S('choice', '점심은 어디서?', { options: ['구내식당', '근처 식당', '도시락', '건너뛰기'], layout: 'donut' })],
        ['객관식 · 파이', S('choice', '출근 수단은?', { options: ['지하철', '버스', '자가용', '자전거', '도보'], layout: 'pie' })],
        ['객관식 · 점', S('choice', '오늘 컨디션은?', { options: ['최고', '좋음', '보통', '피곤'], layout: 'dots' })],
        ['워드클라우드', S('wordcloud', '우리 팀을 한 단어로 표현한다면?', { maxWords: 3 })],
        ['주관식 · 격자', S('open', '내년에 꼭 바꾸고 싶은 한 가지는?', { layout: 'grid' })],
        ['주관식 · 말풍선', S('open', '오늘 배운 것 한 가지', { layout: 'bubbles' })],
        ['주관식 · 하나씩', S('open', '동료에게 한마디', { layout: 'spotlight' })],
        ['척도', S('scale', '이번 분기를 돌아보면', { items: ['목표가 분명했다', '협업이 원활했다', '일정이 적절했다'], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' })],
        ['척도 · 거미줄', S('scale', '팀 건강 진단', { items: ['소통', '신뢰', '속도', '품질', '재미'], max: 5, layout: 'spider' })],
        ['순위 매기기', S('ranking', '다음 분기 우선순위', { options: ['품질 개선', '신규 기능', '자동화', '문서 정리'] })],
        ['100점 나누기', S('points', '교육 예산을 어떻게 나눌까요?', { options: ['외부 강의', '도서 구입', '컨퍼런스', '사내 스터디'] })],
        ['2x2 매트릭스', S('grid', '과제를 평가해 주세요', { items: ['배포 자동화', '문서 정리', '디자인 개편', '성능 개선'], xLabel: '노력', yLabel: '효과', xLow: '적음', xHigh: '많음', yLow: '작음', yHigh: '큼' })],
        ['숫자 맞히기 · 정답 공개', S('number', '우리 팀의 평균 근속 연수는?', { min: 0, max: 20, step: 1, correct: 7, margin: 1, unit: '년' }), { numReveal: true }],
        ['퀴즈 · 직접 입력', S('quiz', '대한민국의 수도는?', { mode: 'type', answers: ['서울'], seconds: 20 })],
        ['보기 목록(퀴즈 시작 전)', S('quiz', '다음 중 포유류는?', { mode: 'select', options: ['고래', '상어', '펭귄', '개구리'], correct: [0] }), { options: true }],
        ['순위표', null, { board: true }],
        ['최종 순위(시상대)', null, { board: true, final: true }],
        ['Q&A', null, { qna: true }],
        ['대기실 캐릭터', null, { crowd: true }],
        ['내용 · 제목', S('content', '2부를 시작합니다', { layout: 'heading', body: '자리에 앉아 주세요' })],
        ['내용 · 목록', S('content', '오늘의 순서', { layout: 'bullets', body: '분기 돌아보기\n다음 분기 목표 정하기\n자유 토론\n마무리' })],
        ['내용 · 인용', S('content', '', { layout: 'quote', body: '빨리 가려면 혼자 가고, 멀리 가려면 함께 가라.', author: '아프리카 속담' })],
        ['내용 · 큰 숫자', S('content', '', { layout: 'number', big: '87%', body: '지난 분기 고객 만족도' })],
      ];
      const names = ['용감한 수달', '졸린 판다', '신난 병아리', '수줍은 유령', '배고픈 곰', '씩씩한 로봇', '느긋한 구름', '엉뚱한 선인장', '반짝이는 별', '포근한 식빵', '날쌘 여우', '똑똑한 부엉이', '명랑한 개구리', '조용한 생쥐'];
      const ppl = names.map((n, i) => [n, `${(i * 5 + 3) % 32}-${i % 8}-${i % 4}`]);
      for (const [label, slide, opt] of decks) {
        const box = el('div', { class: 'box' });
        const o = opt || {};
        g.append(el('div', { class: 'cell theme-' + theme }, el('div', { class: 'tag', text: label }), slide && slide.question ? el('h3', { text: slide.question }) : null, box));
        if (o.board) Viz.board(box, ppl.slice(0, o.final ? 7 : 6).map((p, i) => ({ name: p[0], avatar: p[1], score: 2840 - i * 310, rank: i + 1, gain: i % 3 === 2 ? 0 : 900 - i * 90 })), 'b', { fit: true, final: o.final });
        else if (o.qna) Viz.qna(box, [{ id: 'a', text: '오늘 발표 자료는 나중에 공유되나요?', votes: 12, status: 'visible', at: 1 }, { id: 'b', text: '다음 워크숍은 언제 하나요?', votes: 7, status: 'visible', at: 2 }, { id: 'c', text: '재택 근무 정책이 바뀌나요?', votes: 3, status: 'answered', at: 3 }], 'q', { fit: true, highlight: 'a' });
        else if (o.crowd) Viz.crowd(box, ppl, 'c');
        else if (o.options) Viz.options(box, slide, { fit: true });
        else {
          let t = Viz.sample(slide, 5);
          if (o.reveal) t.correct = slide.config.correct;
          if (o.numReveal) { t.correct = 7; t.margin = 1; t.hit = 9; t.exact = true; t.bins = Array.from({ length: 21 }, (_, i) => ({ from: i, to: i, count: Math.max(0, Math.round(8 - Math.abs(i - 8) * 1.7)) })); t.mean = 7.6; t.median = 8; }
          if (slide.type === 'quiz') t = Object.assign(t, { correct: slide.config.correct });
          Viz.draw(box, slide, slide.type === 'content' ? null : t, { fit: true, reveal: !!o.reveal });
        }
      }
      await new Promise((r) => setTimeout(r, 1400));
    }, theme);
    await page.screenshot({ path: path.join(OUT, `gallery-${theme}.png`), fullPage: true });
  }
  console.log(errs.length ? '오류:\n' + errs.join('\n') : '그림 저장: ' + themes.map((t) => `gallery-${t}.png`).join(', '));
  await browser.close();
  await app.close();
})();
