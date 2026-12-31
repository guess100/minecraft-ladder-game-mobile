'use strict';
// 슬라이드 유형별 규칙: 설정 정리, 시작 전 검증, 응답 검증, 집계.
const { rid, cleanText, cleanMultiline, bad } = require('./util');

const TYPES = ['content', 'choice', 'wordcloud', 'open', 'scale', 'ranking', 'quiz', 'qna'];
const TYPE_NAMES = {
  content: '내용', choice: '객관식 투표', wordcloud: '워드클라우드', open: '주관식',
  scale: '척도', ranking: '순위 매기기', quiz: '퀴즈', qna: 'Q&A',
};
const MAX_SLIDES = 60;
const MAX_OPTIONS = 10;
const MAX_ITEMS = 8;

const int = (v, lo, hi, d) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const optionList = (arr, max, len) => (Array.isArray(arr) ? arr.slice(0, max).map((o) => cleanText(o, len)) : []);

// 편집 중 저장용: 빈 보기도 그대로 둔다(작성 중일 수 있으므로).
function cleanSlide(raw) {
  if (!raw || typeof raw !== 'object' || !TYPES.includes(raw.type)) throw bad('슬라이드 유형이 올바르지 않습니다.');
  const c = raw.config && typeof raw.config === 'object' ? raw.config : {};
  const s = {
    id: typeof raw.id === 'string' && /^[A-Za-z0-9_-]{6,24}$/.test(raw.id) ? raw.id : rid(6),
    type: raw.type,
    question: cleanText(raw.question, 200),
    config: {},
  };
  switch (raw.type) {
    case 'content':
      s.config = {
        body: cleanMultiline(c.body, 1500),
        imageId: typeof c.imageId === 'string' && /^[A-Za-z0-9_-]{8,32}$/.test(c.imageId) ? c.imageId : null,
      };
      break;
    case 'choice':
      s.config = { options: optionList(c.options, MAX_OPTIONS, 80), multi: !!c.multi };
      break;
    case 'wordcloud':
      s.config = { maxWords: int(c.maxWords, 1, 5, 3) };
      break;
    case 'open':
      s.config = { maxLen: int(c.maxLen, 20, 300, 150) };
      break;
    case 'scale':
      s.config = {
        items: optionList(c.items, MAX_ITEMS, 80),
        max: int(c.max, 3, 10, 5),
        minLabel: cleanText(c.minLabel, 20),
        maxLabel: cleanText(c.maxLabel, 20),
      };
      break;
    case 'ranking':
      s.config = { options: optionList(c.options, MAX_OPTIONS, 80) };
      break;
    case 'quiz': {
      const options = optionList(c.options, 6, 80);
      s.config = { options, correct: int(c.correct, 0, Math.max(0, options.length - 1), 0), seconds: int(c.seconds, 5, 120, 20) };
      break;
    }
    case 'qna':
      s.config = {};
      break;
  }
  return s;
}

function cleanSlides(arr) {
  if (!Array.isArray(arr)) throw bad('슬라이드 목록이 올바르지 않습니다.');
  if (arr.length > MAX_SLIDES) throw bad(`슬라이드는 ${MAX_SLIDES}장까지 만들 수 있습니다.`);
  const seen = new Set();
  return arr.map((r) => {
    const s = cleanSlide(r);
    while (seen.has(s.id)) s.id = rid(6);
    seen.add(s.id);
    return s;
  });
}

// 진행 시작용: 빈 보기를 빼고, 진행할 수 없는 슬라이드가 있으면 이유를 돌려준다.
function prepareForStart(slides) {
  const out = [];
  const problems = [];
  slides.forEach((src, i) => {
    const s = JSON.parse(JSON.stringify(src));
    const label = `${i + 1}번 슬라이드(${TYPE_NAMES[s.type]})`;
    const c = s.config;
    if (!s.question && s.type !== 'content') problems.push(`${label}: 질문을 입력해 주세요.`);
    if (s.type === 'content' && !s.question && !c.body && !c.imageId) problems.push(`${label}: 내용이 비어 있습니다.`);
    if (s.type === 'choice' || s.type === 'ranking') {
      c.options = c.options.filter(Boolean);
      if (c.options.length < 2) problems.push(`${label}: 보기를 2개 이상 입력해 주세요.`);
    }
    if (s.type === 'quiz') {
      const correctText = c.options[c.correct];
      c.options = c.options.filter(Boolean);
      c.correct = c.options.indexOf(correctText);
      if (c.options.length < 2) problems.push(`${label}: 보기를 2개 이상 입력해 주세요.`);
      else if (c.correct < 0) problems.push(`${label}: 정답으로 고른 보기가 비어 있습니다.`);
    }
    if (s.type === 'scale') {
      c.items = c.items.filter(Boolean);
      if (c.items.length < 1) problems.push(`${label}: 평가 항목을 1개 이상 입력해 주세요.`);
    }
    out.push(s);
  });
  if (!out.length) problems.push('슬라이드가 없습니다.');
  return { slides: out, problems };
}

// 참가자에게 내려보내는 설정. 퀴즈 정답은 공개 단계에서만 포함한다.
function publicConfig(slide, reveal) {
  const c = slide.config;
  switch (slide.type) {
    case 'quiz':
      return reveal ? { options: c.options, seconds: c.seconds, correct: c.correct } : { options: c.options, seconds: c.seconds };
    case 'content':
      return { body: c.body, imageId: c.imageId };
    default:
      return c;
  }
}

const normWord = (w) => cleanText(w, 20).toLowerCase();

// 응답 값 검증. 통과하면 저장할 값을 돌려준다.
function checkAnswer(slide, value, isBanned) {
  const c = slide.config;
  const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
  switch (slide.type) {
    case 'choice': {
      if (!Array.isArray(value)) throw bad('응답 형식이 올바르지 않습니다.');
      const v = [...new Set(value)];
      if (!v.length || v.length > c.options.length || !v.every((n) => isInt(n, 0, c.options.length - 1))) throw bad('보기를 선택해 주세요.');
      if (!c.multi && v.length !== 1) throw bad('하나만 선택할 수 있습니다.');
      return v.sort((a, b) => a - b);
    }
    case 'quiz':
      if (!isInt(value, 0, c.options.length - 1)) throw bad('보기를 선택해 주세요.');
      return value;
    case 'wordcloud': {
      if (!Array.isArray(value)) throw bad('응답 형식이 올바르지 않습니다.');
      const v = [...new Set(value.slice(0, 10).map(normWord).filter(Boolean))].slice(0, c.maxWords);
      if (!v.length) throw bad('단어를 입력해 주세요.');
      if (v.some(isBanned)) throw bad('사용할 수 없는 표현이 들어 있습니다.');
      return v;
    }
    case 'open': {
      const v = cleanMultiline(value, c.maxLen).replace(/\n+/g, ' ');
      if (!v) throw bad('내용을 입력해 주세요.');
      if (isBanned(v)) throw bad('사용할 수 없는 표현이 들어 있습니다.');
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
    default:
      throw bad('응답을 받지 않는 슬라이드입니다.');
  }
}

const QUIZ_BASE = 500;
function quizScore(slide, value) {
  if (!value || value.choice !== slide.config.correct) return 0;
  const limit = slide.config.seconds * 1000;
  const used = Math.min(limit, Math.max(0, Number(value.ms) || 0));
  return Math.round(QUIZ_BASE + QUIZ_BASE * (1 - used / limit));
}

// 집계. list = [{id, pid, value, hidden, at}], opts.hiddenWords = Set
function tally(slide, list, opts = {}) {
  const c = slide.config;
  const n = list.length;
  switch (slide.type) {
    case 'choice': {
      const counts = c.options.map(() => 0);
      for (const r of list) for (const i of r.value) if (i < counts.length) counts[i]++;
      return { n, counts };
    }
    case 'quiz': {
      const counts = c.options.map(() => 0);
      let right = 0;
      for (const r of list) {
        if (r.value.choice < counts.length) counts[r.value.choice]++;
        if (r.value.choice === c.correct) right++;
      }
      return { n, counts, correct: c.correct, right };
    }
    case 'wordcloud': {
      const hidden = opts.hiddenWords || new Set();
      const m = new Map();
      for (const r of list) for (const w of r.value) if (!hidden.has(w)) m.set(w, (m.get(w) || 0) + 1);
      const words = [...m].map(([word, count]) => ({ word, count })).sort((a, b) => b.count - a.count || a.word.localeCompare(b.word));
      return { n, words: words.slice(0, opts.maxWords || 70), distinct: words.length, hiddenWords: opts.forHost ? [...hidden] : undefined };
    }
    case 'open': {
      const shown = list.filter((r) => opts.includeHidden || !r.hidden).sort((a, b) => b.at - a.at);
      return { n, items: shown.slice(0, opts.maxItems || 120).map((r) => ({ id: r.id, text: r.value, hidden: r.hidden ? true : undefined })) };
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
        return { avg: n ? Math.round((sum / n) * 100) / 100 : 0, dist };
      });
      return { n, items };
    }
    case 'ranking': {
      const k = c.options.length;
      const score = c.options.map(() => 0);
      const firsts = c.options.map(() => 0);
      for (const r of list) {
        r.value.forEach((opt, pos) => {
          score[opt] += k - pos;
        });
        firsts[r.value[0]]++;
      }
      const order = c.options.map((_, i) => i).sort((a, b) => score[b] - score[a] || a - b);
      return { n, order, score, firsts, max: k * Math.max(1, n) };
    }
    default:
      return { n: 0 };
  }
}

module.exports = { TYPES, TYPE_NAMES, MAX_SLIDES, cleanSlide, cleanSlides, prepareForStart, publicConfig, checkAnswer, tally, quizScore, normWord };
