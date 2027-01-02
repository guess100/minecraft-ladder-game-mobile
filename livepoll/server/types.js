'use strict';
// 슬라이드 유형별 규칙: 설정 정리, 시작 전 검증, 응답 검증, 집계.
const { rid, cleanText, cleanMultiline, bad } = require('./util');

const TYPES = ['choice', 'wordcloud', 'open', 'scale', 'ranking', 'points', 'grid', 'pin', 'number', 'quiz', 'qna', 'content'];
const TYPE_NAMES = {
  choice: '객관식', wordcloud: '워드클라우드', open: '주관식', scale: '척도', ranking: '순위 매기기',
  points: '100점 나누기', grid: '2x2 매트릭스', pin: '이미지에 핀 꽂기', number: '숫자 맞히기',
  quiz: '퀴즈', qna: 'Q&A', content: '내용',
};
// 응답을 받아 결과를 보여 주는 유형(퀴즈·Q&A·내용 제외)
const POLL_TYPES = ['choice', 'wordcloud', 'open', 'scale', 'ranking', 'points', 'grid', 'pin', 'number'];
const MAX_SLIDES = 60;
const MAX_OPTIONS = 10;
const MAX_ITEMS = 8;
const MAX_ENTRIES = 10; // 여러 번 제출을 허용할 때 한 사람이 낼 수 있는 주관식 응답 수
const MAX_CLOUD_WORDS = 30;
const GRID_MAX = 10;

const int = (v, lo, hi, d) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const num = (v, lo, hi, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const pick = (v, list) => (list.includes(v) ? v : list[0]);
const optionList = (arr, max, len) => (Array.isArray(arr) ? arr.slice(0, max).map((o) => cleanText(o, len)) : []);
const imageId = (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{8,32}$/.test(v) ? v : null);
const indexList = (arr, n) => (Array.isArray(arr) ? [...new Set(arr.filter((i) => Number.isInteger(i) && i >= 0 && i < n))].sort((a, b) => a - b) : []);

// 편집 중 저장용: 빈 보기도 그대로 둔다(작성 중일 수 있으므로).
function cleanSlide(raw) {
  if (!raw || typeof raw !== 'object' || !TYPES.includes(raw.type)) throw bad('슬라이드 유형이 맞지 않아요.');
  const c = raw.config && typeof raw.config === 'object' ? raw.config : {};
  const s = {
    id: typeof raw.id === 'string' && /^[A-Za-z0-9_-]{6,24}$/.test(raw.id) ? raw.id : rid(6),
    type: raw.type,
    question: cleanText(raw.question, 200),
    notes: cleanMultiline(raw.notes, 1000),
    config: {},
  };
  switch (raw.type) {
    case 'content':
      s.config = {
        layout: pick(c.layout, ['heading', 'paragraph', 'bullets', 'image', 'quote', 'number', 'join']),
        body: cleanMultiline(c.body, 1500), imageId: imageId(c.imageId),
        big: cleanText(c.big, 14), author: cleanText(c.author, 40),
      };
      break;
    case 'choice': {
      const options = optionList(c.options, MAX_OPTIONS, 80);
      // 예전 형식(correct가 숫자 하나)도 받아 준다.
      s.config = { options, multi: !!c.multi, correct: indexList(Array.isArray(c.correct) ? c.correct : [], options.length), layout: pick(c.layout, ['bars', 'donut', 'pie', 'dots']), percent: !!c.percent };
      break;
    }
    case 'wordcloud':
      s.config = { maxWords: int(c.maxWords, 1, 5, 3), multi: !!c.multi };
      break;
    case 'open':
      // vote: 응답을 모은 뒤 참가자들이 서로의 응답에 공감 투표를 한다. votes: 한 사람이 줄 수 있는 공감 수
      s.config = { maxLen: int(c.maxLen, 20, 300, 150), multi: !!c.multi, layout: pick(c.layout, ['grid', 'bubbles', 'spotlight']), vote: !!c.vote, votes: int(c.votes, 1, 10, 3) };
      break;
    case 'scale':
      s.config = { items: optionList(c.items, MAX_ITEMS, 80), max: int(c.max, 3, 10, 5), minLabel: cleanText(c.minLabel, 20), maxLabel: cleanText(c.maxLabel, 20), layout: pick(c.layout, ['bars', 'spider']) };
      break;
    case 'ranking':
    case 'points':
      s.config = { options: optionList(c.options, MAX_OPTIONS, 80) };
      break;
    case 'grid':
      s.config = {
        items: optionList(c.items, MAX_ITEMS, 60),
        xLabel: cleanText(c.xLabel, 30), yLabel: cleanText(c.yLabel, 30),
        xLow: cleanText(c.xLow, 16), xHigh: cleanText(c.xHigh, 16), yLow: cleanText(c.yLow, 16), yHigh: cleanText(c.yHigh, 16),
      };
      break;
    case 'pin': {
      let area = null;
      const a = c.correct;
      if (a && typeof a === 'object') {
        const x = num(a.x, 0, 1, 0), y = num(a.y, 0, 1, 0);
        const w = num(a.w, 0, 1 - x, 0), h = num(a.h, 0, 1 - y, 0);
        if (w >= 0.02 && h >= 0.02) area = { x, y, w, h };
      }
      s.config = { imageId: imageId(c.imageId), correct: area };
      break;
    }
    case 'number': {
      const min = num(c.min, -1e9, 1e9, 0);
      const max = num(c.max, -1e9, 1e9, 100);
      const step = num(c.step, 0.01, 1e9, 1);
      const correct = c.correct === null || c.correct === undefined || c.correct === '' ? null : num(c.correct, -1e9, 1e9, null);
      s.config = { min, max, step, correct, margin: num(c.margin, 0, 1e9, 0), unit: cleanText(c.unit, 8) };
      break;
    }
    case 'quiz': {
      const options = optionList(c.options, 6, 80);
      const correct = indexList(Array.isArray(c.correct) ? c.correct : Number.isInteger(c.correct) ? [c.correct] : [], options.length);
      s.config = {
        mode: pick(c.mode, ['select', 'type']), options, correct,
        answers: optionList(c.answers, 10, 40),
        seconds: int(c.seconds, 5, 120, 20), scoring: pick(c.scoring, ['speed', 'flat']),
      };
      break;
    }
    case 'qna':
      s.config = {};
      break;
  }
  if (POLL_TYPES.includes(s.type)) {
    s.config.hideStart = !!c.hideStart; // 발표자가 보이기 전까지 결과를 숨긴 채 시작
    s.config.seconds = Number(c.seconds) > 0 ? int(c.seconds, 10, 1800, 0) : 0; // 제한 시간(초). 0 = 없음. 슬라이드를 처음 띄울 때 카운트다운이 시작된다
  }
  return s;
}

function cleanSlides(arr) {
  if (!Array.isArray(arr)) throw bad('슬라이드 목록이 맞지 않아요.');
  if (arr.length > MAX_SLIDES) throw bad(`슬라이드는 ${MAX_SLIDES}장까지 만들 수 있어요.`);
  const seen = new Set();
  return arr.map((r) => {
    const s = cleanSlide(r);
    while (seen.has(s.id)) s.id = rid(6);
    seen.add(s.id);
    return s;
  });
}

// 빈 보기를 빼면서 정답 번호를 다시 맞춘다.
function compact(options, correct) {
  const map = [];
  const out = [];
  options.forEach((o, i) => {
    if (o) {
      map[i] = out.length;
      out.push(o);
    }
  });
  return { options: out, correct: correct.filter((i) => map[i] !== undefined).map((i) => map[i]) };
}

// 진행 시작용: 빈 보기를 빼고, 진행할 수 없는 슬라이드가 있으면 이유를 돌려준다.
function prepareForStart(slides) {
  const out = [];
  const problems = []; // 사람이 읽는 문장
  const where = []; // 같은 차례로 { slide: 몇 번째 장(0부터), type, text }: 화면이 그 슬라이드로 데려다준다
  slides.forEach((src, i) => {
    const s = JSON.parse(JSON.stringify(src));
    const label = `${i + 1}번 슬라이드(${TYPE_NAMES[s.type]})`;
    const c = s.config;
    const need = (ok, msg) => {
      if (ok) return;
      problems.push(`${label}: ${msg}`);
      where.push({ slide: i, type: TYPE_NAMES[s.type], text: msg });
    };
    if (s.type !== 'content') need(!!s.question, '질문을 입력해 주세요.');
    switch (s.type) {
      case 'content':
        need(c.layout === 'join' || !!(s.question || c.body || c.imageId || c.big), '내용이 비어 있어요.');
        break;
      case 'choice': {
        const r = compact(c.options, c.correct);
        c.options = r.options;
        c.correct = r.correct;
        need(c.options.length >= 2, '보기를 2개 이상 입력해 주세요.');
        if (c.layout !== 'bars' && c.layout !== 'dots' && c.options.length > 6) c.layout = 'bars'; // 조각이 많으면 막대가 읽기 쉽다
        break;
      }
      case 'ranking':
      case 'points':
        c.options = c.options.filter(Boolean);
        need(c.options.length >= 2, '보기를 2개 이상 입력해 주세요.');
        break;
      case 'scale':
        c.items = c.items.filter(Boolean);
        need(c.items.length >= 1, '평가 항목을 1개 이상 입력해 주세요.');
        if (c.layout === 'spider' && c.items.length < 3) c.layout = 'bars';
        break;
      case 'grid':
        c.items = c.items.filter(Boolean);
        need(c.items.length >= 1, '항목을 1개 이상 입력해 주세요.');
        break;
      case 'pin':
        need(!!c.imageId, '이미지를 올려 주세요.');
        break;
      case 'number':
        need(c.max > c.min, '최댓값은 최솟값보다 커야 해요.');
        need((c.max - c.min) / c.step <= 10000, '눈금 간격이 너무 작아요.');
        if (c.correct !== null) need(c.correct >= c.min && c.correct <= c.max, '정답이 범위 밖에 있어요.');
        break;
      case 'quiz':
        if (c.mode === 'select') {
          const r = compact(c.options, c.correct);
          c.options = r.options;
          c.correct = r.correct;
          c.answers = [];
          need(c.options.length >= 2, '보기를 2개 이상 입력해 주세요.');
          need(c.correct.length >= 1, '정답을 골라 주세요.');
        } else {
          c.options = [];
          c.correct = [];
          c.answers = c.answers.filter(Boolean);
          need(c.answers.length >= 1, '정답으로 인정할 답을 1개 이상 입력해 주세요.');
        }
        break;
    }
    out.push(s);
  });
  if (!out.length) problems.push('슬라이드가 없어요.');
  return { slides: out, problems, where };
}

const hasCorrect = (slide) => {
  const c = slide.config;
  if (slide.type === 'choice') return c.correct.length > 0;
  if (slide.type === 'pin') return !!c.correct;
  if (slide.type === 'number') return c.correct !== null;
  return slide.type === 'quiz';
};

// 화면으로 내려보내는 설정. 정답은 공개한 뒤에만 포함한다(발표 화면도 큰 화면이므로 같다).
function publicConfig(slide, reveal) {
  const c = slide.config;
  const out = { ...c };
  if (hasCorrect(slide)) out.hasCorrect = true;
  if (!reveal) {
    if (slide.type === 'choice' || slide.type === 'quiz') delete out.correct;
    if (slide.type === 'quiz') delete out.answers;
    if (slide.type === 'pin') delete out.correct;
    if (slide.type === 'number') {
      delete out.correct;
      delete out.margin;
    }
  }
  return out;
}

const normWord = (w) => cleanText(w, 20).toLowerCase();
// 직접 입력 퀴즈의 답 비교: 대소문자, 띄어쓰기, 문장 부호를 무시한다.
const normAnswer = (s) => cleanText(String(s), 60).normalize('NFKC').toLowerCase().replace(/[\s.,!?'"·\-_/()[\]{}~]/g, '');
const snap = (v, c) => {
  const k = Math.round((v - c.min) / c.step);
  return Math.min(c.max, Math.max(c.min, Math.round((c.min + k * c.step) * 1e6) / 1e6));
};

// 응답 값 검증. 통과하면 저장할 값을 돌려준다.
function checkAnswer(slide, value) {
  const c = slide.config;
  const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
  switch (slide.type) {
    case 'choice': {
      if (!Array.isArray(value)) throw bad('응답 형식이 맞지 않아요.');
      const v = [...new Set(value)];
      if (!v.length || v.length > c.options.length || !v.every((n) => isInt(n, 0, c.options.length - 1))) throw bad('보기를 선택해 주세요.');
      if (!c.multi && v.length !== 1) throw bad('하나만 고를 수 있어요.');
      return v.sort((a, b) => a - b);
    }
    case 'quiz':
      if (c.mode === 'type') {
        const t = cleanText(value, 40);
        if (!t) throw bad('답을 입력해 주세요.');
        return t;
      }
      if (!isInt(value, 0, c.options.length - 1)) throw bad('보기를 선택해 주세요.');
      return value;
    case 'wordcloud': {
      if (!Array.isArray(value)) throw bad('응답 형식이 맞지 않아요.');
      const v = [...new Set(value.slice(0, 10).map(normWord).filter(Boolean))].slice(0, c.maxWords);
      if (!v.length) throw bad('단어를 입력해 주세요.');
      return v;
    }
    case 'open': {
      const v = cleanMultiline(value, c.maxLen).replace(/\n+/g, ' ');
      if (!v) throw bad('내용을 입력해 주세요.');
      return v;
    }
    case 'scale':
      if (!Array.isArray(value) || value.length !== c.items.length || !value.every((n) => isInt(n, 1, c.max))) throw bad('모든 항목에 점수를 매겨 주세요.');
      return value;
    case 'ranking': {
      const n = c.options.length;
      if (!Array.isArray(value) || value.length !== n || new Set(value).size !== n || !value.every((x) => isInt(x, 0, n - 1))) throw bad('모든 보기의 순서를 정해 주세요.');
      return value;
    }
    case 'points': {
      if (!Array.isArray(value) || value.length !== c.options.length || !value.every((n) => isInt(n, 0, 100))) throw bad('응답 형식이 맞지 않아요.');
      const sum = value.reduce((a, b) => a + b, 0);
      if (sum < 1) throw bad('점수를 나눠 주세요.');
      if (sum > 100) throw bad('합계는 100점을 넘을 수 없어요.');
      return value;
    }
    case 'grid':
      if (!Array.isArray(value) || value.length !== c.items.length || !value.every((p) => Array.isArray(p) && p.length === 2 && isInt(p[0], 1, GRID_MAX) && isInt(p[1], 1, GRID_MAX))) throw bad('모든 항목의 위치를 정해 주세요.');
      return value.map((p) => [p[0], p[1]]);
    case 'pin': {
      const x = Number(value && value.x), y = Number(value && value.y);
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw bad('이미지에서 위치를 골라 주세요.');
      return { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
    }
    case 'number': {
      const v = Number(value);
      if (!Number.isFinite(v) || v < c.min || v > c.max) throw bad('범위 안의 숫자를 골라 주세요.');
      return snap(v, c);
    }
    default:
      throw bad('응답을 받지 않는 슬라이드예요.');
  }
}

// 퀴즈 채점
function quizRight(slide, value) {
  const c = slide.config;
  if (!value) return false;
  if (c.mode === 'type') {
    const a = normAnswer(value.choice);
    return !!a && c.answers.some((x) => normAnswer(x) === a);
  }
  return c.correct.includes(value.choice);
}
// 정답이 있는 투표형(객관식·핀·숫자)의 내 답이 맞았는지. 정답을 공개한 뒤 그 참가자에게만 알려 준다
function pollRight(slide, value) {
  const c = slide.config;
  if (value === null || value === undefined || !hasCorrect(slide)) return null;
  if (slide.type === 'choice') return c.multi ? value.length === c.correct.length && value.every((i) => c.correct.includes(i)) : c.correct.includes(value[0]);
  if (slide.type === 'pin') return inArea(c.correct, value);
  if (slide.type === 'number') return Math.abs(value - c.correct) <= c.margin + 1e-9;
  return null;
}
function quizScore(slide, value) {
  if (!quizRight(slide, value)) return 0;
  if (slide.config.scoring === 'flat') return 1000;
  const limit = slide.config.seconds * 1000;
  const used = Math.min(limit, Math.max(0, Number(value.ms) || 0));
  return Math.round(1000 - 500 * (used / limit)); // 빨리 맞힐수록 1000점에 가깝고, 끝에 맞혀도 500점
}

const inArea = (a, v) => v.x >= a.x && v.x <= a.x + a.w && v.y >= a.y && v.y <= a.y + a.h;
const median = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round2 = (n) => Math.round(n * 100) / 100;

// 집계. list = [{id, pid, value, at}], opts = {reveal, forHost, includeHidden, hiddenWords:Set, isBanned, maxItems, maxWords, maxAnswers}
function tally(slide, list, opts = {}) {
  const c = slide.config;
  const n = list.length;
  const banned = opts.isBanned || (() => false);
  switch (slide.type) {
    case 'choice': {
      const counts = c.options.map(() => 0);
      for (const r of list) for (const i of r.value) if (i < counts.length) counts[i]++;
      return { n, counts, correct: opts.reveal && c.correct.length ? c.correct : undefined };
    }
    case 'quiz': {
      let right = 0;
      for (const r of list) if (quizRight(slide, r.value)) right++;
      if (c.mode === 'type') {
        const m = new Map();
        for (const r of list) {
          const key = normAnswer(r.value.choice);
          const ok = quizRight(slide, r.value);
          const e = m.get(key) || { text: ok ? c.answers.find((x) => normAnswer(x) === key) : cleanText(String(r.value.choice), 40), count: 0, ok };
          e.count++;
          m.set(key, e);
        }
        const answers = [...m.values()].filter((a) => a.ok || !banned(a.text)).sort((a, b) => b.ok - a.ok || b.count - a.count);
        return { n, right, answers: answers.slice(0, opts.maxAnswers || 12), distinct: answers.length, accepted: c.answers };
      }
      const counts = c.options.map(() => 0);
      for (const r of list) if (r.value.choice < counts.length) counts[r.value.choice]++;
      return { n, counts, correct: c.correct, right };
    }
    case 'wordcloud': {
      const hidden = opts.hiddenWords || new Set();
      const m = new Map();
      for (const r of list) for (const w of r.value) if (opts.includeHidden || (!hidden.has(w) && !banned(w))) m.set(w, (m.get(w) || 0) + 1);
      const words = [...m].map(([word, count]) => ({ word, count, hidden: opts.includeHidden && (hidden.has(word) || banned(word)) ? true : undefined }))
        .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word));
      return { n, words: words.slice(0, opts.maxWords || 70), distinct: words.length, hiddenWords: opts.forHost ? [...hidden] : undefined };
    }
    case 'open': {
      const items = [];
      const voted = !!opts.voted; // 공감 투표를 시작했으면 공감이 많은 순으로 보여 준다
      for (const r of list) for (const e of r.value) if (opts.includeHidden || !e.h) items.push({ id: e.i, text: e.t, at: e.a || r.at, hidden: e.h ? true : undefined, votes: voted ? (e.v || []).length : undefined });
      items.sort(voted ? (a, b) => b.votes - a.votes || a.at - b.at : (a, b) => b.at - a.at);
      return { n, total: items.length, items: items.slice(0, opts.maxItems || 150), voted: voted || undefined };
    }
    case 'scale': {
      const items = c.items.map((_, i) => {
        const dist = Array.from({ length: c.max }, () => 0);
        let sum = 0;
        for (const r of list) {
          const v = r.value[i];
          if (v >= 1 && v <= c.max) {
            dist[v - 1]++;
            sum += v;
          }
        }
        return { avg: n ? round2(sum / n) : 0, dist };
      });
      return { n, items };
    }
    case 'ranking': {
      const k = c.options.length;
      const score = c.options.map(() => 0);
      const firsts = c.options.map(() => 0);
      for (const r of list) {
        r.value.forEach((opt, pos) => { score[opt] += k - pos; });
        firsts[r.value[0]]++;
      }
      const order = c.options.map((_, i) => i).sort((a, b) => score[b] - score[a] || a - b);
      return { n, order, score, firsts, max: k * Math.max(1, n) };
    }
    case 'points': {
      const sums = c.options.map(() => 0);
      for (const r of list) r.value.forEach((p, i) => { if (i < sums.length) sums[i] += p; });
      const total = sums.reduce((a, b) => a + b, 0);
      const order = c.options.map((_, i) => i).sort((a, b) => sums[b] - sums[a] || a - b);
      return { n, sums, total, order, avg: sums.map((s) => (n ? round2(s / n) : 0)) };
    }
    case 'grid': {
      const items = c.items.map((_, i) => {
        let sx = 0, sy = 0;
        for (const r of list) {
          sx += r.value[i][0];
          sy += r.value[i][1];
        }
        return { x: n ? round2(sx / n) : 0, y: n ? round2(sy / n) : 0 };
      });
      return { n, items, max: GRID_MAX };
    }
    case 'pin': {
      const pins = list.slice(-1500).map((r) => [r.value.x, r.value.y]);
      const out = { n, pins };
      if (opts.reveal && c.correct) {
        const a = c.correct;
        out.correct = a;
        out.hit = list.filter((r) => inArea(a, r.value)).length;
      }
      return out;
    }
    case 'number': {
      const vals = list.map((r) => r.value);
      const steps = Math.round((c.max - c.min) / c.step) + 1;
      const exact = steps <= 21; // 눈금이 적으면 값마다 막대 하나, 많으면 구간으로 묶는다
      let bins;
      if (exact) {
        bins = Array.from({ length: steps }, (_, i) => ({ from: snap(c.min + i * c.step, c), to: snap(c.min + i * c.step, c), count: 0 }));
        for (const v of vals) bins[Math.min(steps - 1, Math.max(0, Math.round((v - c.min) / c.step)))].count++;
      } else {
        const binCount = 20;
        const width = (c.max - c.min) / binCount;
        bins = Array.from({ length: binCount }, (_, i) => ({ from: round2(c.min + i * width), to: round2(c.min + (i + 1) * width), count: 0 }));
        for (const v of vals) bins[Math.min(binCount - 1, Math.max(0, Math.floor((v - c.min) / width)))].count++;
      }
      const out = { n, bins, exact, mean: n ? round2(vals.reduce((a, b) => a + b, 0) / n) : null, median: median(vals) };
      if (opts.reveal && c.correct !== null) {
        out.correct = c.correct;
        out.margin = c.margin;
        out.hit = vals.filter((v) => Math.abs(v - c.correct) <= c.margin + 1e-9).length;
      }
      return out;
    }
    default:
      return { n: 0 };
  }
}

module.exports = {
  TYPES, TYPE_NAMES, POLL_TYPES, MAX_SLIDES, MAX_ENTRIES, MAX_CLOUD_WORDS, GRID_MAX,
  cleanSlide, cleanSlides, prepareForStart, publicConfig, hasCorrect, checkAnswer, tally, quizScore, quizRight, pollRight, normWord, normAnswer,
};
