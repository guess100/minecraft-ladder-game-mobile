'use strict';
// 결과 내보내기: 엑셀에서 한글이 깨지지 않도록 UTF-8 BOM을 붙인 CSV.
const T = require('./types');

const SMALL_GROUP = 5;

function cell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  // 엑셀이 수식으로 해석하지 않도록 막는다.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
const toCsv = (rows) => '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
const stamp = (t) => {
  if (!t) return '';
  const d = new Date(t + 9 * 3600000); // 한국 시간
  return d.toISOString().replace('T', ' ').slice(0, 19);
};

function valueText(slide, value) {
  const c = slide.config;
  switch (slide.type) {
    case 'choice': return value.map((i) => c.options[i]).join(' / ');
    case 'quiz': return c.options[value.choice];
    case 'wordcloud': return value.join(' / ');
    case 'open': return value;
    case 'scale': return value.map((v, i) => `${c.items[i]}=${v}`).join(' / ');
    case 'ranking': return value.map((i, pos) => `${pos + 1}.${c.options[i]}`).join(' / ');
    default: return '';
  }
}

// 응답 한 건이 한 줄. protect=true면 참가자가 5명 미만일 때 주관식 내용을 뺀다.
function rawCsv(s, protect) {
  const small = protect && s.participants.size < SMALL_GROUP;
  const rows = [['슬라이드', '유형', '질문', '참가자', '응답', '정답 여부', '점수', '숨김', '제출 시각']];
  s.slides.forEach((slide, i) => {
    const list = [...s.bucket(slide.id).values()].sort((a, b) => a.at - b.at);
    for (const r of list) {
      const p = s.participants.get(r.pid);
      const who = p ? p.nickname || `참가자 ${p.seq}` : '';
      const freeText = slide.type === 'open' || slide.type === 'wordcloud';
      const isQuiz = slide.type === 'quiz';
      rows.push([
        i + 1, T.TYPE_NAMES[slide.type], slide.question, who,
        small && freeText ? '(인원이 적어 제외)' : valueText(slide, r.value),
        isQuiz ? (r.value.choice === slide.config.correct ? 'O' : 'X') : '',
        isQuiz ? T.quizScore(slide, r.value) : '',
        r.hidden ? '숨김' : '', stamp(r.at),
      ]);
    }
    if (slide.type === 'qna') {
      for (const q of [...s.questions.values()].sort((a, b) => a.at - b.at)) {
        const p = s.participants.get(q.pid);
        rows.push([i + 1, 'Q&A', slide.question, p ? p.nickname || `참가자 ${p.seq}` : '', small ? '(인원이 적어 제외)' : q.text, '', `공감 ${q.votes.size}`, q.status === 'hidden' ? '숨김' : q.status === 'answered' ? '답변 완료' : '', stamp(q.at)]);
      }
    }
  });
  return toCsv(rows);
}

// 문항별 집계.
function summaryCsv(s) {
  const rows = [['진행', s.title], ['시작', stamp(s.startedAt)], ['종료', stamp(s.endedAt)], ['참가 기기 수', s.participants.size], []];
  s.slides.forEach((slide, i) => {
    if (slide.type === 'content') return;
    rows.push([`${i + 1}. ${slide.question}`, T.TYPE_NAMES[slide.type]]);
    const c = slide.config;
    if (slide.type === 'qna') {
      rows.push(['질문', '공감', '상태']);
      for (const q of s.qnaList(null, true)) rows.push([q.text, q.votes, q.status]);
      rows.push([]);
      return;
    }
    const t = s.tallyFor(slide, true, true);
    rows.push(['응답 수', t.n]);
    if (slide.type === 'choice' || slide.type === 'quiz') {
      rows.push(['보기', '응답 수', '비율(%)', slide.type === 'quiz' ? '정답' : '']);
      c.options.forEach((o, k) => rows.push([o, t.counts[k], t.n ? Math.round((t.counts[k] / t.n) * 1000) / 10 : 0, slide.type === 'quiz' && k === c.correct ? '정답' : '']));
    } else if (slide.type === 'wordcloud') {
      rows.push(['단어', '횟수']);
      for (const w of t.words) rows.push([w.word, w.count]);
    } else if (slide.type === 'scale') {
      rows.push(['항목', '평균', ...Array.from({ length: c.max }, (_, k) => `${k + 1}점`)]);
      c.items.forEach((it, k) => rows.push([it, t.items[k].avg, ...t.items[k].dist]));
    } else if (slide.type === 'ranking') {
      rows.push(['순위', '보기', '점수', '1위로 고른 수']);
      t.order.forEach((opt, pos) => rows.push([pos + 1, c.options[opt], t.score[opt], t.firsts[opt]]));
    } else if (slide.type === 'open') {
      rows.push(['응답은 "응답 목록" 파일에 있습니다.']);
    }
    rows.push([]);
  });
  if (s.slides.some((x) => x.type === 'quiz')) {
    rows.push(['퀴즈 순위'], ['순위', '이름', '점수']);
    for (const r of s.leaderboard().rows) rows.push([r.rank, r.name, r.score]);
  }
  return toCsv(rows);
}

module.exports = { rawCsv, summaryCsv };
