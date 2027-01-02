'use strict';
// 디자인 점검용: 모든 시각화를 예시 데이터로 그려 그림으로 저장한다. 칸 하나가 실제 무대의 축소판(16:9)이다.
//   node test/gallery.js [테마 ...]            기본: paper room night
//   GALLERY_SETS=base,extremes,solo           base = 모든 유형, extremes = 극단값(보기 2·10개, 긴 글, 응답 40개, 단어 60개, 응답 0),
//                                             solo = 무대 밖(휴대폰 결과 카드, 리모컨, 결과 보고서)에서 쓰는 작은 그림
//   SHOTS_DIR=폴더  SHOT_SCALE=2  GALLERY_COLS=2  GALLERY_WIDTH=1500
// 결과: gallery-<테마>.png, gallery-<테마>-extremes.png, gallery-solo.png
// 그리기 전에 막대의 길이와 창이 커질 때의 줄 수를 셈으로 확인한다(틀리면 '오류'로 끝난다).
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');
const { createApp } = require('../server/index.js');

const OUT = process.env.SHOTS_DIR || path.join(__dirname, 'shots');
const themes = process.argv.slice(2).length ? process.argv.slice(2) : ['paper', 'room', 'night'];
const sets = (process.env.GALLERY_SETS || 'base,extremes,solo').split(',').map((x) => x.trim()).filter(Boolean);
const COLS = Number(process.env.GALLERY_COLS) || 2;
const WIDTH = Number(process.env.GALLERY_WIDTH) || 1500;
const HTML = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<link rel="stylesheet" href="/fonts/lineseed.css"><link rel="stylesheet" href="/css/tokens.css"><link rel="stylesheet" href="/css/ui.css"><link rel="stylesheet" href="/css/viz.css">
<style>body{margin:0;padding:24px;background:#d8d2c4}.g{display:grid;grid-template-columns:repeat(${COLS},minmax(0,1fr));gap:22px 20px}
.cell{min-width:0}.tag{font-size:12px;color:#575661;margin:0 0 6px 2px}.frame{position:relative;aspect-ratio:16/9;border-radius:10px;overflow:hidden}
.solo{display:grid;grid-template-columns:360px 560px;gap:20px;align-items:start;margin-bottom:26px}
.solo .phonebox{background:var(--paper);border-radius:16px;padding:16px}.solo .phonebox>.result-card,.solo .doc{background:var(--card);border-radius:16px;padding:18px}
.solo .doc{border:1px solid var(--line)}</style></head>
<body><div id="g"></div><script src="/vendor/qrcode.js"></script><script src="/js/common.js"></script><script src="/js/avatars.js"></script><script src="/js/viz.js"></script></body></html>`;
// 핀 슬라이드에 쓸 그림(사무실 배치도처럼 보이는 단순한 SVG)
const PIN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500"><rect width="800" height="500" fill="#f1e9d9"/><g fill="#fffdf8" stroke="#8f826a" stroke-width="4"><rect x="40" y="40" width="300" height="190" rx="14"/><rect x="380" y="40" width="380" height="120" rx="14"/><rect x="40" y="270" width="200" height="190" rx="14"/><rect x="280" y="200" width="480" height="260" rx="14"/></g><g fill="#575661" font-family="sans-serif" font-size="30"><text x="70" y="90">회의실</text><text x="410" y="90">라운지</text><text x="70" y="320">탕비실</text><text x="310" y="250">업무 공간</text></g></svg>`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const app = createApp({ memory: true, quiet: true, env: { ADMIN_USER: 'admin', ADMIN_PASSWORD: 'admin-pass-1234' } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: WIDTH, height: 900 }, deviceScaleFactor: Number(process.env.SHOT_SCALE) || 1 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  page.on('requestfailed', (r) => errs.push('요청 실패: ' + r.url()));
  await page.route('**/__gallery', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: HTML }));
  await page.route('**/img/gallery-pin', (r) => r.fulfill({ contentType: 'image/svg+xml', body: PIN_SVG }));
  const saved = [];

  // 페이지 안에서 한 묶음을 그린다
  const render = (theme, set) => page.evaluate(async ({ theme, set }) => {
    await document.fonts.ready;
    const { el } = LP;
    const host = document.getElementById('g');
    host.className = set === 'solo' ? '' : 'g';
    let seq = 0;
    const S = (type, question, config) => ({ id: type + (++seq), type, question, config });
    const NAMES = ['용감한 수달', '졸린 판다', '신난 병아리', '수줍은 유령', '배고픈 곰', '씩씩한 로봇', '느긋한 구름', '엉뚱한 선인장', '반짝이는 별', '포근한 식빵', '날쌘 여우', '똑똑한 부엉이', '명랑한 개구리', '조용한 생쥐'];
    const ADJ = ['용감한', '졸린', '신난', '수줍은', '배고픈', '씩씩한', '느긋한', '엉뚱한', '반짝이는', '포근한', '날쌘', '똑똑한'];
    const person = (i) => [i < NAMES.length ? NAMES[i] : `${ADJ[i % ADJ.length]} ${Avatars.kindName(`${i % 32}-0-0`)} ${Math.floor(i / 12)}`, `${(i * 5 + 3) % 32}-${i % 8}-${i % 4}`];
    const people = (n) => Array.from({ length: n }, (_, i) => person(i));
    const boardRows = (n, scored) => people(n).map((p, i) => ({ name: p[0], avatar: p[1], score: i < (scored === undefined ? n : scored) ? 2840 - i * 310 + (i % 2) * 40 : 0, rank: i + 1, gain: i < (scored === undefined ? n : scored) ? [942, 0, 890, 0, 610, 400, 0, 300, 0, 120][i % 10] : 0, was: [29, 1, 9, 2, 128, 7, 3, 12, 4, 31][i % 10] })); // was: 직전 순위. 보이는 줄 밖에서 올라온 사람이 섞인다
    const QNA = [['오늘 발표 자료는 나중에 공유되나요?', 14], ['올해 채용 계획이 궁금해요', 9], ['사내 교육 예산을 늘릴 수 있을까요?', 6], ['다음 워크숍은 언제 하나요?', 4], ['재택근무 제도는 내년에 어떻게 바뀌나요?', 3], ['점심 메뉴는 누가 정하나요?', 2], ['회의실 예약 시스템을 바꿀 계획이 있나요?', 2], ['신규 입사자 멘토링은 어떻게 신청하나요?', 1], ['주차 지원이 가능한가요?', 1], ['복지 포인트 사용처를 늘려 주세요', 1], ['분기 목표는 어디에서 볼 수 있나요?', 0], ['다음 타운홀은 언제인가요?', 0]]
      .map(([text, votes], i) => ({ id: 'q' + i, text, votes, status: i === 5 ? 'answered' : 'visible', at: i }));
    const OPEN = ['신규 고객사 온보딩을 2주 만에 끝냈을 때', '팀원이 제 리뷰 덕분에 많이 배웠다고 말해 줬을 때', '장애 없이 연말 트래픽을 넘겼을 때', '후배가 혼자서 배포에 성공한 날', '첫 발표를 떨지 않고 마쳤어요', '오래 미뤄 둔 문서를 드디어 정리했어요', '분기 목표를 한 달 일찍 달성했어요!', '고객에게 고맙다는 메일을 받았을 때', '점심시간에 다 같이 웃었던 날들이 제일 좋았어요'];
    const openTally = (n, long, voted) => ({ n, total: n, voted: voted || undefined, items: Array.from({ length: n }, (_, i) => ({ id: 'o' + i, at: 1000 - i, votes: voted ? Math.max(0, 9 - i) : undefined,
      text: long ? '회의가 너무 많아서 정작 집중해서 일할 시간이 부족했어요. 특히 인수인계 문서가 부족해서 새로 온 사람이 적응하기 어렵습니다. 다음 분기에는 회의 없는 날을 정해서 지켜 보면 좋겠습니다 ' + (i + 1) : OPEN[i % OPEN.length] + (i >= OPEN.length ? ' ' + (i + 1) : '') })) });
    const WORDS = ['신뢰', '도전', '성장', '협업', '재미', '소통', '배움', '변화', '여유', '속도', '끈기', '응원', '솔직', '책임', '열정', '존중', '유연함', '꼼꼼함', '추진력', '호기심', '배려', '집중', '자율', '공유', '칭찬', '웃음', '든든함', '따뜻함', '빠른 실행', '문서화', '피드백', '실험', '용기', '균형', '몰입', '투명함', '정직', '끈끈함', '에너지', '창의', '데이터', '고객', '품질', '단순함', '꾸준함', '리더십', '팀워크', '주도성', '학습', '개선', '안정', '혁신', '친절', '유머', '믿음', '열린 마음', '도움', '성실', '공감', '즐거움'];
    const cloudTally = (n) => ({ n: n * 2, distinct: n, words: WORDS.slice(0, n).map((word, i) => ({ word, count: Math.max(1, Math.round(24 / (i + 1.4))) })) });
    const long10 = ['고객 문의 응답 시간을 절반으로 줄이기', '신규 입사자 교육 자료를 처음부터 다시 정리하기', '배포 과정 자동화', '분기 목표를 팀별로 다시 세우고 공유하기', '회의 수 줄이기', '문서 검색 개선', '야근 없는 금요일 만들기', '사내 위키를 하나로 합치기', '코드 리뷰 대기 시간을 하루 안으로', '분기마다 회고 워크숍 열기'];

    // 무대 축소판 칸. draw(box)가 .mini-viz 안에 그린다.
    const cell = (label, room, question, draw, opt) => {
      const o = opt || {};
      const stage = el('div', { class: 'stage mini', 'data-room': room });
      if (question) stage.append(el('h1', { class: 'mini-q disp' + LP.questionTier(question), text: question }));
      const box = stage.appendChild(el('div', { class: 'mini-viz' + (o.collect ? ' collecting' : '') }));
      const wrap = el('div', { class: 'mini-wrap theme-' + theme }, stage);
      host.append(el('div', { class: 'cell' }, el('div', { class: 'tag', text: label }), el('div', { class: 'frame' }, wrap)));
      LP.fitMini(wrap, true);
      draw(box);
    };
    const slideCell = (label, slide, tally, opt) => cell(label, LP.roomOf(slide.type), Viz.ownsTitle(slide) ? '' : slide.question,
      (box) => Viz.draw(box, slide, tally === undefined ? Viz.sample(slide, 5) : tally, Object.assign({ fit: true, mini: true, join: () => el('div', { style: { width: 'calc(var(--u) * 40)' } }, LP.qrSvg(location.origin + '/j/751259')) }, opt)), opt);

    if (set === 'base') {
      const four = { options: ['새로운 아이디어', '팀과의 대화', '맛있는 점심', '일찍 끝나기'] };
      const choice = S('choice', '오늘 워크숍에서 가장 기대하는 것은?', Object.assign({ layout: 'bars' }, four));
      slideCell('객관식 · 막대 (결과)', choice, { n: 21, counts: [12, 5, 3, 1] });
      slideCell('객관식 · 모으는 중 (24명 중 3명): 수는 보이지 않는다', choice, { n: 3, counts: [2, 0, 1, 0] }, { collect: true, total: 24 });
      slideCell('객관식 · 정답 공개', S('choice', '우리 회사 창립 연도는 언제일까요?', { options: ['1995년에 세웠어요', '2001년에 세웠어요', '2008년에 세웠어요', '2015년에 세웠어요'], layout: 'bars', correct: [1] }), { n: 18, counts: [3, 11, 3, 1], correct: [1] }, { reveal: true });
      slideCell('객관식 · 세로 막대 (짧은 보기)', S('choice', '이번 주 금요일 회식, 갈 수 있나요?', { options: ['가요', '못 가요', '미정'], layout: 'bars' }), { n: 24, counts: [14, 4, 6] });
      slideCell('객관식 · 세로 막대 · 모으는 중', S('choice', '이번 주 금요일 회식, 갈 수 있나요?', { options: ['가요', '못 가요', '미정'], layout: 'bars' }), { n: 3, counts: [2, 0, 1] }, { collect: true, total: 24 });
      slideCell('객관식 · 여러 개 고르기 (도넛을 골라도 막대)', S('choice', '요즘 배우고 싶은 것을 모두 골라 주세요', { options: ['엑셀로 표 만들기', '보고서 쓰기', '발표 잘하기', '외국어로 회의하기'], layout: 'donut', multi: true }), { n: 24, counts: [24, 18, 6, 6] });
      slideCell('객관식 · 보기 7개 · 비율 먼저', S('choice', '다음 분기에 가장 먼저 해야 할 일은 무엇일까요?', { options: long10.slice(0, 7), layout: 'bars', percent: true }));
      slideCell('객관식 · 도넛', S('choice', '점심은 어디서 드세요?', { options: ['구내식당', '근처 식당', '도시락', '건너뛰기'], layout: 'donut' }));
      slideCell('객관식 · 파이', S('choice', '출근은 무엇으로 하세요?', { options: ['지하철', '버스', '자가용', '자전거', '도보'], layout: 'pie' }));
      slideCell('객관식 · 점', S('choice', '오늘 컨디션은 어때요?', { options: ['최고예요', '좋아요', '보통이에요', '피곤해요'], layout: 'dots' }));
      slideCell('워드클라우드', S('wordcloud', '우리 팀을 한 단어로 표현한다면?', { maxWords: 3 }), { n: 19, distinct: 13, words: [['신뢰', 12], ['도전', 8], ['성장', 7], ['협업', 5], ['재미', 4], ['소통', 4], ['배움', 3], ['변화', 3], ['여유', 2], ['응원', 2], ['속도', 1], ['끈기', 1], ['솔직', 1]].map(([word, count]) => ({ word, count })) });
      slideCell('주관식 · 쪽지 벽', S('open', '올해 가장 뿌듯했던 순간은?', { layout: 'grid' }), openTally(9));
      slideCell('주관식 · 공감 투표 중', S('open', '내년에 꼭 바꾸고 싶은 한 가지는?', { layout: 'grid', vote: true }), openTally(6, false, true));
      slideCell('주관식 · 말풍선', S('open', '오늘 배운 것 한 가지', { layout: 'bubbles' }), openTally(8));
      slideCell('주관식 · 하나씩', S('open', '동료에게 한마디', { layout: 'spotlight' }), openTally(5));
      slideCell('척도', S('scale', '지난 분기 협업은 어땠나요?', { items: ['의견을 편하게 말할 수 있었다', '다른 팀의 도움을 쉽게 받았다', '회의는 꼭 필요한 만큼만 했다'], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' }),
        { n: 20, items: [{ avg: 4.2, dist: [0, 1, 3, 7, 9] }, { avg: 3.6, dist: [1, 3, 4, 7, 5] }, { avg: 2.8, dist: [3, 6, 5, 4, 2] }] });
      slideCell('척도 · 거미줄', S('scale', '팀 건강 진단', { items: ['소통', '신뢰', '속도', '품질', '재미'], max: 5, layout: 'spider' }));
      slideCell('순위 매기기', S('ranking', '다음 분기 우선순위를 정해 주세요', { options: ['품질 개선', '신규 기능', '자동화', '문서 정리'] }), { n: 10, order: [2, 0, 1, 3], score: [31, 24, 36, 9], firsts: [3, 1, 6, 0], max: 40 });
      slideCell('순위 매기기 · 점수가 같을 때', S('ranking', '다음 분기 우선순위를 정해 주세요', { options: ['품질 개선', '신규 기능', '자동화', '문서 정리'] }), { n: 10, order: [2, 0, 1, 3], score: [25, 25, 38, 12], firsts: [1, 1, 8, 0], max: 40 });
      slideCell('순위 매기기 · 모으는 중', S('ranking', '다음 분기 우선순위를 정해 주세요', { options: ['품질 개선', '신규 기능', '자동화', '문서 정리'] }), { n: 2, order: [2, 0, 1, 3], score: [5, 5, 8, 2], firsts: [0, 0, 2, 0], max: 8 }, { collect: true, total: 24 });
      slideCell('100점 나누기', S('points', '교육 예산 100점을 나눠 주세요', { options: ['외부 강의', '도서 구입', '컨퍼런스', '사내 스터디'] }));
      slideCell('2x2', S('grid', '과제를 평가해 주세요', { items: ['배포 자동화', '문서 정리', '디자인 개편', '성능 개선'], xLabel: '노력', yLabel: '효과', xLow: '적음', xHigh: '많음', yLow: '작음', yHigh: '큼' }));
      slideCell('이미지에 핀 · 정답 영역', S('pin', '새 회의실은 어디가 좋을까요?', { imageId: 'gallery-pin', correct: { x: 0.36, y: 0.42, w: 0.3, h: 0.36 } }), { n: 14, pins: [[0.2, 0.3], [0.45, 0.6], [0.5, 0.55], [0.55, 0.7], [0.62, 0.5], [0.4, 0.5], [0.7, 0.2], [0.15, 0.75], [0.48, 0.66], [0.58, 0.62], [0.3, 0.2], [0.8, 0.7], [0.52, 0.48], [0.44, 0.72]], correct: { x: 0.36, y: 0.42, w: 0.3, h: 0.36 }, hit: 8 });
      const numSlide = S('number', '우리 팀의 평균 근속 연수는?', { min: 0, max: 20, step: 1, correct: 7, margin: 1, unit: '년' });
      const numTally = { n: 24, exact: true, bins: Array.from({ length: 21 }, (_, i) => ({ from: i, to: i, count: Math.max(0, Math.round(7 - Math.abs(i - 8) * 1.6)) })), mean: 7.6, median: 8 };
      slideCell('숫자 맞히기', numSlide, numTally);
      slideCell('숫자 맞히기 · 정답 공개', Object.assign({}, numSlide, { id: 'numB' }), Object.assign({}, numTally, { correct: 7, margin: 1, hit: 13 }));
      const quiz = S('quiz', '우리 회사 창립 연도는?', { mode: 'select', options: ['1995년', '2001년', '2008년', '2015년'], correct: [1], seconds: 20 });
      cell('퀴즈 · 문제', 'quiz', quiz.question, (box) => Viz.options(box, quiz, { fit: true, mini: true }));
      slideCell('퀴즈 · 정답 공개', Object.assign({}, quiz, { id: 'quizB' }), { n: 18, counts: [3, 11, 3, 1], correct: [1], right: 11 });
      slideCell('퀴즈 · 직접 입력', S('quiz', '대한민국의 수도는?', { mode: 'type', answers: ['서울'], seconds: 20 }), { n: 14, right: 9, answers: [{ text: '서울', count: 9, ok: true }, { text: '부산', count: 3, ok: false }, { text: '세종', count: 2, ok: false }] });
      cell('순위표', 'rank', '지금 순위', (box) => Viz.board(box, boardRows(5), 'b', { fit: true, mini: true }));
      cell('최종 순위 (시상대)', 'rank', '최종 순위', (box) => Viz.board(box, boardRows(7), 'bf', { fit: true, mini: true, final: true }));
      cell('Q&A', 'qna', '무엇이든 물어보세요', (box) => Viz.qna(box, QNA.slice(0, 4), 'q', { fit: true, mini: true, highlight: 'q4' }));
      slideCell('내용 · 제목', S('content', '함께 돌아보고, 다음 분기를 정해요', { layout: 'heading', body: '휴대폰으로 참여해 주세요. 이름 없이 솔직하게 답할 수 있어요.' }), null);
      slideCell('내용 · 목록', S('content', '오늘의 순서', { layout: 'bullets', body: '지난 분기 돌아보기\n다음 분기 우선순위 정하기\n우리 회사 상식 퀴즈' }), null);
      slideCell('내용 · 문단', S('content', '워크숍 안내', { layout: 'paragraph', body: '오늘은 지난 분기를 함께 돌아보고 다음 분기에 집중할 일을 정합니다. 모든 응답은 이름 없이 모이니 편하게 의견을 남겨 주세요.' }), null);
      slideCell('내용 · 인용', S('content', '', { layout: 'quote', body: '빨리 가려면 혼자 가고, 멀리 가려면 함께 가라.', author: '아프리카 속담' }), null);
      slideCell('내용 · 큰 숫자', S('content', '', { layout: 'number', big: '87%', body: '지난 분기 고객 만족도' }), null);
      slideCell('내용 · 이미지', S('content', '사무실 배치', { layout: 'image', imageId: 'gallery-pin', body: '3층 배치도' }), null);
      slideCell('내용 · 참여 안내', S('content', '', { layout: 'join' }), null);
    } else if (set === 'extremes') {
      slideCell('보기 2개', S('choice', '재택 근무를 늘릴까요?', { options: ['늘리면 좋겠어요', '지금이 좋아요'], layout: 'bars' }), { n: 120, counts: [84, 36] });
      slideCell('보기 2개 · 세로', S('choice', '찬성하세요?', { options: ['찬성', '반대'], layout: 'bars' }), { n: 120, counts: [84, 36] });
      slideCell('보기 10개 · 긴 이름', S('choice', '다음 분기에 가장 먼저 해야 할 일은 무엇이라고 생각하시나요? 하나만 골라 주세요', { options: long10, layout: 'bars' }), { n: 120, counts: [31, 4, 22, 9, 17, 2, 14, 0, 12, 9] });
      slideCell('보기 10개 · 응답 0', S('choice', '다음 분기에 가장 먼저 해야 할 일은?', { options: long10, layout: 'bars' }), { n: 0, counts: long10.map(() => 0) });
      slideCell('보기 8개 · 도넛', S('choice', '가장 자주 쓰는 협업 도구는?', { options: ['메신저', '이메일', '화상 회의', '위키', '이슈 트래커', '공유 문서', '전화', '기타'], layout: 'donut' }), { n: 120, counts: [44, 9, 21, 6, 12, 18, 3, 7] });
      slideCell('도넛 · 응답 0', S('choice', '점심은 어디서 드세요?', { options: ['구내식당', '근처 식당', '도시락', '건너뛰기'], layout: 'donut' }), { n: 0, counts: [0, 0, 0, 0] });
      slideCell('점 · 300명 (점 하나가 여러 명, 남는 사람은 작은 점)', S('choice', '오늘 컨디션은 어때요?', { options: ['최고예요', '좋아요', '보통이에요', '피곤해요'], layout: 'dots' }), { n: 300, counts: [181, 72, 46, 1] });
      slideCell('점 · 120명', S('choice', '오늘 컨디션은 어때요?', { options: ['최고예요', '좋아요', '보통이에요', '피곤해요'], layout: 'dots' }), { n: 120, counts: [48, 36, 24, 12] });
      slideCell('단어 60개', S('wordcloud', '우리 팀을 한 단어로 표현한다면?', { maxWords: 3 }), cloudTally(60));
      slideCell('단어 0개', S('wordcloud', '우리 팀을 한 단어로 표현한다면?', { maxWords: 3 }), { n: 0, words: [] });
      slideCell('응답 40개', S('open', '올해 가장 뿌듯했던 순간은?', { layout: 'grid' }), openTally(40));
      slideCell('긴 응답 40개', S('open', '이번 분기에 아쉬웠던 점을 자유롭게 적어 주세요', { layout: 'grid' }), openTally(40, true));
      slideCell('말풍선 40개', S('open', '오늘 배운 것 한 가지', { layout: 'bubbles' }), openTally(40));
      slideCell('응답 0 · 쪽지 벽', S('open', '올해 가장 뿌듯했던 순간은?', { layout: 'grid' }), { n: 0, total: 0, items: [] });
      slideCell('응답 1개', S('open', '올해 가장 뿌듯했던 순간은?', { layout: 'grid' }), openTally(1));
      slideCell('하나씩 · 긴 응답', S('open', '동료에게 한마디', { layout: 'spotlight' }), openTally(3, true));
      slideCell('하나씩 · 응답 0', S('open', '동료에게 한마디', { layout: 'spotlight' }), { n: 0, total: 0, items: [] });
      slideCell('척도 8항목 · 10점', S('scale', '항목별로 평가해 주세요', { items: ['발표 내용이 업무에 도움이 되었다', '진행 속도가 적절했다', '장소가 쾌적했다', '시간 배분이 좋았다', '간식이 맛있었다', '질문할 기회가 충분했다', '다음에도 참여하고 싶다', '동료에게 추천하겠다'], max: 10, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' }));
      slideCell('척도 · 응답 0', S('scale', '지난 분기 협업은 어땠나요?', { items: ['의견을 편하게 말할 수 있었다', '다른 팀의 도움을 쉽게 받았다', '회의는 꼭 필요한 만큼만 했다'], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' }), { n: 0, items: [] });
      slideCell('거미줄 8항목', S('scale', '팀 건강 진단', { items: ['소통이 원활하다', '서로 신뢰한다', '속도', '품질', '재미', '성장', '자율', '보상'], max: 5, layout: 'spider' }));
      slideCell('순위 10개', S('ranking', '우선순위를 정해 주세요', { options: long10 }));
      slideCell('순위 · 응답 0', S('ranking', '다음 분기 우선순위를 정해 주세요', { options: ['품질 개선', '신규 기능', '자동화', '문서 정리'] }), { n: 0, order: [0, 1, 2, 3], score: [0, 0, 0, 0], firsts: [0, 0, 0, 0] });
      slideCell('2x2 · 8항목 · 겹침', S('grid', '과제를 평가해 주세요', { items: ['배포 자동화', '문서 정리', '디자인 개편', '성능 개선', '온보딩', '모니터링', '테스트', '보안 점검'], xLabel: '노력', yLabel: '효과' }), { n: 9, max: 10, items: [{ x: 5, y: 5 }, { x: 5.2, y: 5.1 }, { x: 5, y: 5 }, { x: 8, y: 8 }, { x: 2, y: 9 }, { x: 8.2, y: 8.1 }, { x: 1, y: 1 }, { x: 10, y: 10 }] });
      slideCell('핀 · 그림 없음', S('pin', '어디가 좋을까요?', {}), { n: 0, pins: [] });
      slideCell('핀 120개', S('pin', '새 회의실은 어디가 좋을까요?', { imageId: 'gallery-pin' }), { n: 120, pins: Array.from({ length: 120 }, (_, i) => [0.08 + ((i * 37) % 84) / 100, 0.1 + ((i * 53) % 80) / 100]) });
      slideCell('숫자 · 구간 20개 · 응답 0', S('number', '올해 매출 성장률은?', { min: 0, max: 100, step: 0.5, unit: '%' }), { n: 0, bins: Array.from({ length: 20 }, (_, i) => ({ from: i * 5, to: i * 5 + 5, count: 0 })), exact: false, mean: null, median: null });
      slideCell('숫자 · 구간 20개', S('number', '올해 매출 성장률은?', { min: 0, max: 100, step: 0.5, unit: '%' }));
      slideCell('숫자 · 구간 20개 · 정답 공개 (맞은 답이 섞인 막대)', S('number', '서울에서 대전까지 몇 킬로미터일까요?', { min: 0, max: 200, step: 1, unit: '킬로', correct: 120, margin: 10 }), { n: 24, exact: false, bins: [0, 0, 0, 0, 0, 0, 1, 0, 0, 2, 0, 3, 6, 7, 0, 5, 0, 0, 0, 0].map((count, i) => ({ from: i * 10, to: i * 10 + 10, count })), mean: 123.8, median: 125, correct: 120, margin: 10, hit: 13 });
      slideCell('숫자 · 정답을 아무도 못 맞힘', S('number', '몇 개일까요?', { min: 0, max: 10, step: 1, unit: '개', correct: 9 }), { n: 12, exact: true, bins: [0, 2, 4, 4, 1, 1, 0, 0, 0, 0, 0].map((count, i) => ({ from: i, to: i, count })), mean: 2.6, median: 2.5, correct: 9, margin: 0, hit: 0 });
      const quiz6 = S('quiz', '다음 중 우리 회사 제품이 아닌 것은 무엇일까요?', { mode: 'select', options: ['모바일 결제 서비스', '사내 메신저', '클라우드 저장소', '화상 회의 도구', '전자 서명', '지도 내비게이션 서비스'], correct: [5], seconds: 20 });
      cell('퀴즈 6개 · 긴 보기 · 문제', 'quiz', quiz6.question, (box) => Viz.options(box, quiz6, { fit: true, mini: true }));
      slideCell('퀴즈 6개 · 정답 공개', Object.assign({}, quiz6, { id: 'quiz6b' }), { n: 120, counts: [12, 8, 20, 6, 14, 60], correct: [5], right: 60 });
      const quiz2 = S('quiz', '고래는 포유류다', { mode: 'select', options: ['그렇다', '아니다'], correct: [0], seconds: 10 });
      cell('퀴즈 2개 · 문제', 'quiz', quiz2.question, (box) => Viz.options(box, quiz2, { fit: true, mini: true }));
      slideCell('퀴즈 3개 · 정답 공개', S('quiz', '회의실 이름이 아닌 것은?', { mode: 'select', options: ['한라', '백두', '지리산 둘레길'], correct: [2], seconds: 10 }), { n: 30, counts: [4, 6, 20], correct: [2], right: 20 });
      slideCell('입력 퀴즈 · 답 12개', S('quiz', '우리 회사 창립자의 이름은?', { mode: 'type', answers: ['홍길동'], seconds: 20 }), { n: 40, right: 17, answers: [{ text: '홍길동', count: 17, ok: true }].concat(['김철수', '이영희', '박민수', '최지우', '정하늘', '강바다', '조은별', '윤서준', '장도윤', '임하윤', '한지호'].map((text, i) => ({ text, count: Math.max(1, 6 - i), ok: false }))) });
      slideCell('입력 퀴즈 · 답 0', S('quiz', '대한민국의 수도는?', { mode: 'type', answers: ['서울'], seconds: 20 }), { n: 0, right: 0, answers: [] });
      cell('순위표 10명 · 긴 이름', 'rank', '지금 순위', (box) => Viz.board(box, boardRows(10).map((r, i) => (i === 1 ? Object.assign(r, { name: '아주아주 긴 이름을 가진 참가자 김수한무' }) : r)), 'b10', { fit: true, mini: true }));
      cell('순위표 · 첫 문제 (모두 처음)', 'rank', '지금 순위', (box) => Viz.board(box, boardRows(5).map((r) => Object.assign(r, { gain: r.score, was: undefined })), 'b1', { fit: true, mini: true }));
      cell('시상대 · 한 명만 득점', 'rank', '최종 순위', (box) => Viz.board(box, boardRows(4, 1), 'bf1', { fit: true, mini: true, final: true }));
      cell('시상대 · 아무도 득점 못 함', 'rank', '최종 순위', (box) => Viz.board(box, boardRows(3, 0), 'bf0', { fit: true, mini: true, final: true }));
      cell('순위표 · 점수 없음', 'rank', '지금 순위', (box) => Viz.board(box, [], 'b0', { fit: true, mini: true }));
      cell('순위표 · 아무도 득점 못 함', 'rank', '지금 순위', (box) => Viz.board(box, boardRows(6, 0).map((r) => Object.assign(r, { rank: 1, was: undefined })), 'b00', { fit: true, mini: true }));
      cell('Q&A 12개', 'qna', '무엇이든 물어보세요', (box) => Viz.qna(box, QNA, 'q12', { fit: true, mini: true }));
      cell('Q&A 1개', 'qna', '무엇이든 물어보세요', (box) => Viz.qna(box, QNA.slice(0, 1), 'q1', { fit: true, mini: true }));
      cell('Q&A · 질문 0', 'qna', '무엇이든 물어보세요', (box) => Viz.qna(box, [], 'q0', { fit: true, mini: true }));
      slideCell('내용 · 긴 제목', S('content', '2025년 하반기 전사 워크숍에 오신 여러분을 진심으로 환영합니다', { layout: 'heading', body: '자리에 앉아 주세요' }), null);
      slideCell('내용 · 목록 9줄', S('content', '오늘의 순서', { layout: 'bullets', body: '인사\n지난 분기 돌아보기\n고객 이야기\n쉬는 시간\n다음 분기 목표\n팀별 토론\n발표\n퀴즈\n마무리' }), null);
      slideCell('내용 · 긴 문단', S('content', '안내', { layout: 'paragraph', body: '오늘은 지난 분기를 함께 돌아보고 다음 분기에 집중할 일을 정합니다. 모든 응답은 이름 없이 모이니 편하게 의견을 남겨 주세요. 중간에 쉬는 시간이 한 번 있고, 마지막에는 가벼운 퀴즈로 마무리합니다. 질문은 언제든 휴대폰으로 올릴 수 있어요. 발표 자료와 결과는 행사가 끝난 뒤 메일로 공유합니다. 오늘 나온 의견은 다음 주 리더 회의에서 검토하고, 결정된 내용을 다시 알려 드리겠습니다.' }), null);
    } else {
      // 무대 밖: 왼쪽은 휴대폰 결과 카드 너비(compact), 오른쪽은 결과 보고서 너비
      const pair = (label, slide, tally, opt) => {
        const a = el('div', { class: 'result-card' });
        const b = el('div', { class: 'doc' });
        host.append(el('div', { class: 'tag', text: label }), el('div', { class: 'solo' }, el('div', { class: 'phonebox phone' }, a), b));
        const t = tally === undefined ? Viz.sample(slide, 5) : tally;
        if (opt && opt.board) {
          Viz.board(a, t, 'sb', {});
          Viz.board(b, t, 'sb2', {});
        } else if (opt && opt.qna) {
          Viz.qna(a, t, 'sq', {});
          Viz.qna(b, t, 'sq2', { highlight: 'q1' });
        } else {
          Viz.draw(a, slide, t, { compact: true, reveal: true });
          Viz.draw(b, Object.assign({}, slide, { id: slide.id + 'd' }), t, { reveal: true });
        }
      };
      pair('객관식', S('choice', '', { options: ['새로운 아이디어', '팀과의 대화', '맛있는 점심', '일찍 끝나기'], layout: 'bars' }), { n: 21, counts: [12, 5, 3, 1] });
      pair('객관식 · 정답 · 긴 보기', S('choice', '', { options: long10.slice(0, 5), layout: 'bars', correct: [2] }), { n: 40, counts: [12, 5, 18, 0, 5], correct: [2] });
      pair('도넛', S('choice', '', { options: ['구내식당', '근처 식당', '도시락', '건너뛰기'], layout: 'donut' }));
      pair('점', S('choice', '', { options: ['최고예요', '좋아요', '보통이에요', '피곤해요'], layout: 'dots' }));
      pair('워드클라우드', S('wordcloud', '', { maxWords: 3 }), cloudTally(18));
      pair('주관식', S('open', '', { layout: 'grid' }), openTally(5, false, true));
      pair('척도', S('scale', '', { items: ['의견을 편하게 말할 수 있었다', '다른 팀의 도움을 쉽게 받았다', '회의는 꼭 필요한 만큼만 했다'], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' }));
      pair('거미줄', S('scale', '', { items: ['소통', '신뢰', '속도', '품질', '재미'], max: 5, layout: 'spider' }));
      pair('순위', S('ranking', '', { options: ['품질 개선', '신규 기능', '자동화', '문서 정리'] }));
      pair('100점', S('points', '', { options: ['외부 강의', '도서 구입', '컨퍼런스', '사내 스터디'] }));
      pair('2x2', S('grid', '', { items: ['배포 자동화', '문서 정리', '디자인 개편', '성능 개선'], xLabel: '노력', yLabel: '효과', xLow: '적음', xHigh: '많음', yLow: '작음', yHigh: '큼' }));
      pair('핀', S('pin', '', { imageId: 'gallery-pin' }));
      pair('숫자', S('number', '', { min: 0, max: 20, step: 1, correct: 7, margin: 1, unit: '년' }), { n: 24, exact: true, bins: Array.from({ length: 21 }, (_, i) => ({ from: i, to: i, count: Math.max(0, Math.round(7 - Math.abs(i - 8) * 1.6)) })), mean: 7.6, median: 8, correct: 7, margin: 1, hit: 13 });
      pair('퀴즈', S('quiz', '', { mode: 'select', options: ['1995년', '2001년', '2008년', '2015년'], correct: [1] }), { n: 18, counts: [3, 11, 3, 1], correct: [1], right: 11 });
      pair('입력 퀴즈', S('quiz', '', { mode: 'type', answers: ['서울'] }), { n: 14, right: 9, answers: [{ text: '서울', count: 9, ok: true }, { text: '부산', count: 3, ok: false }, { text: '세종', count: 2, ok: false }] });
      pair('순위표', null, boardRows(6), { board: true });
      pair('Q&A', null, QNA.slice(0, 5), { qna: true });
    }
    await new Promise((r) => setTimeout(r, 900));
  }, { theme, set });

  const shoot = async (theme, set) => {
    await page.goto(base + '/__gallery');
    await render(theme, set);
    const name = set === 'solo' ? 'gallery-solo.png' : `gallery-${theme}${set === 'base' ? '' : '-' + set}.png`;
    await page.screenshot({ path: path.join(OUT, name), fullPage: true });
    saved.push(name);
  };
  // 그림으로는 놓치기 쉬워서 셈으로 확인하는 것: 막대는 모두 한 줄에서 시작해 값에 정비례하고,
  // 창이 커져도(노트북 1280×720 → 전체 화면 1920×1080) 이름이 접힌 줄 수는 그대로다
  const check = async () => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(base + '/__gallery');
    const long = ['고객 문의 응답 시간을 절반으로 줄이기', '신규 입사자 교육 자료를 처음부터 다시 정리하기', '배포 과정 자동화', '분기 목표를 팀별로 다시 세우고 공유하기', '회의 수 줄이기', '문서 검색 개선', '야근 없는 금요일 만들기', '사내 위키를 하나로 합치기', '코드 리뷰 대기 시간을 하루 안으로', '기타'];
    const counts = [31, 4, 22, 9, 17, 2, 14, 0, 12, 1];
    for (const [name, type, n, config] of [['막대 5개', 'choice', 5], ['막대 10개', 'choice', 10], ['점 5개', 'choice', 5, { layout: 'dots' }], ['도넛 5개', 'choice', 5, { layout: 'donut' }], ['순위 5개', 'ranking', 5], ['100점 5개', 'points', 5]]) {
      const look = () => page.evaluate(() => [...document.querySelectorAll('.vz-row')].sort((x, y) => x.style.order - y.style.order).map((r) => {
        const range = document.createRange();
        range.selectNodeContents(r.querySelector('.vz-row-label'));
        const bar = r.querySelector('.vz-row-bar');
        const box = bar && bar.getBoundingClientRect();
        return { name: r.querySelector('.vz-row-label').textContent, lines: new Set([...range.getClientRects()].map((b) => Math.round(b.top))).size, x: box ? box.left : 0, w: box && Number(getComputedStyle(bar).opacity) ? box.width : 0 };
      }));
      await page.evaluate(async ({ type, config, options, counts }) => {
        await document.fonts.ready;
        const { el } = LP;
        const box = el('div', { style: { width: 'calc(var(--u) * 162)', height: 'calc(var(--u) * 60)', display: 'flex' } });
        const g = LP.clear(document.getElementById('g'));
        g.className = '';
        g.append(el('div', { class: 'stage', style: { width: '100vw', height: '100vh', position: 'fixed', inset: '0' } }, box));
        const sum = counts.reduce((a, b) => a + b, 0);
        const order = counts.map((_, i) => i).sort((a, b) => counts[b] - counts[a]);
        const tally = { n: sum, counts, order, score: counts, firsts: counts, max: sum, sums: counts, total: sum, avg: counts };
        window.again = () => Viz.draw(box, { id: 'check', type, question: '', config: Object.assign({ options, layout: 'bars' }, config) }, tally, { fit: true });
        window.again();
        await new Promise((r) => setTimeout(r, 1100));
        window.again(); // 글꼴 조각이 늦게 왔으면 여기서 자리를 잡는다
        await new Promise((r) => setTimeout(r, 300));
      }, { type, config: config || {}, options: long.slice(0, n), counts: counts.slice(0, n) });
      const small = await look();
      const bars = type === 'choice' && config ? [] : small.map((r) => Object.assign(r, { k: counts[long.indexOf(r.name)] }));
      const most = bars.reduce((a, r) => (r.k > a.k ? r : a), { k: 0, w: 0 });
      for (const r of bars) if (Math.abs(r.x - bars[0].x) > 1 || Math.abs(r.w - (r.k ? Math.max(11.6, (most.w * r.k) / most.k) : 0)) > 2.5) errs.push(`${name}: 막대가 값에 비례하지 않는다 (${r.k} → ${r.w.toFixed(1)}px, 가장 긴 막대 ${most.k} → ${most.w.toFixed(1)}px)`);
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.waitForTimeout(700);
      const grown = await look();
      await page.evaluate(() => window.again());
      await page.waitForTimeout(700);
      const redrawn = await look();
      for (const [when, now] of [['창이 커진 뒤', grown], ['다시 그린 뒤', redrawn]]) if (now.map((r) => r.lines).join() !== small.map((r) => r.lines).join()) errs.push(`${name}: ${when} 이름의 줄 수가 달라졌다 (${small.map((r) => r.lines)} → ${now.map((r) => r.lines)})`);
      await page.setViewportSize({ width: 1280, height: 720 });
    }
    await page.setViewportSize({ width: WIDTH, height: 900 });
  };
  await check();
  for (const theme of themes) for (const set of sets) if (set !== 'solo') await shoot(theme, set);
  if (sets.includes('solo')) await shoot('paper', 'solo');
  console.log(errs.length ? '오류:\n' + errs.join('\n') : '그림 저장: ' + saved.join(', '));
  await browser.close();
  await app.close();
  if (errs.length) process.exitCode = 1;
})();
