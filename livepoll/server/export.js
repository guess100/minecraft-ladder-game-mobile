'use strict';
// 결과 내보내기: 엑셀 파일 하나(질문별 집계 + 응답 목록), 또는 CSV(한글이 깨지지 않도록 UTF-8 BOM을 붙인다).
const crypto = require('crypto');
const T = require('./types');
const { workbook, head, title } = require('./xlsx');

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
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

function valueText(slide, value) {
  const c = slide.config;
  switch (slide.type) {
    case 'choice': return value.map((i) => c.options[i]).join(' / ');
    case 'quiz': return c.mode === 'type' ? value.choice : c.options[value.choice];
    case 'wordcloud': return value.join(' / ');
    case 'scale': return value.map((v, i) => `${c.items[i]}=${v}`).join(' / ');
    case 'ranking': return value.map((i, pos) => `${pos + 1}.${c.options[i]}`).join(' / ');
    case 'points': return value.map((v, i) => `${c.options[i]}=${v}`).join(' / ');
    case 'grid': return value.map((p, i) => `${c.items[i]}=(${p[0]}, ${p[1]})`).join(' / ');
    case 'pin': return `x=${value.x}, y=${value.y}`;
    case 'number': return `${value}${c.unit || ''}`;
    default: return '';
  }
}

// 이름 대신 쓸 번호. 들어온 순서로 매기면 대기실에 서 있던 순서와 같아져 누구인지 드러나므로 뒤섞는다.
// 해시로 섞어서 언제 다시 내려받아도 같은 사람은 같은 번호다. salt가 다르면 번호끼리 이어지지 않는다.
function numbers(s, salt) {
  const key = (pid) => crypto.createHash('sha256').update(`${s.id}:${salt}:${pid}`).digest('hex');
  const order = [...s.participants.keys()].map((pid) => [key(pid), pid]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return new Map(order.map(([, pid], i) => [pid, i + 1]));
}

// 응답 한 건이 한 줄. protect=true면 참가자가 5명 미만일 때 글로 쓴 응답을 뺀다.
// 이름은 "응답에 이름 기록" 설정을 켠 발표에서만 붙는다. 그 밖에는 "참가자 N"으로 나오고, 누구인지 되짚을 수 없어야 한다:
// - 퀴즈 줄에는 다른 번호를 쓴다(점수를 더하면 이름이 있는 순위표와 맞춰 볼 수 있기 때문).
// - 한 질문 안의 줄은 낸 순서가 아니라 번호 순서이고, 시각은 분까지만 적는다(방금 답한 얼굴이 큰 화면에 나왔다).
function rawRows(s, protect) {
  const small = protect && s.participants.size < SMALL_GROUP;
  const named = s.settings.names;
  const no = named ? null : numbers(s, 'answer');
  const quizNo = named ? null : numbers(s, 'quiz');
  const nameOf = (pid) => (s.participants.get(pid) || {}).nickname || '이름 없음';
  const who = (pid, quiz) => (!s.participants.has(pid) ? '' : named ? nameOf(pid) : quiz ? `퀴즈 참가자 ${quizNo.get(pid)}` : `참가자 ${no.get(pid)}`);
  const when = (t) => (named ? stamp(t) : stamp(t).slice(0, 16));
  const inOrder = (quiz) => (named ? (a, b) => a.at - b.at : (a, b) => ((quiz ? quizNo : no).get(a.pid) || 0) - ((quiz ? quizNo : no).get(b.pid) || 0));
  const rows = [head(['슬라이드', '유형', '질문', '참가자', '응답', '정답 여부', '점수', '숨김', '응답 시각'])];
  const qnaRows = (label, question) => {
    for (const q of [...s.questions.values()].sort((a, b) => a.at - b.at)) {
      rows.push([label, 'Q&A', question, who(q.pid), small ? '(인원이 적어 제외)' : q.text, '', `공감 ${q.votes.size}`, q.status === 'hidden' ? '숨김' : q.status === 'answered' ? '답변 완료' : q.status === 'pending' ? '승인 안 됨' : '', when(q.at)]);
    }
  };
  let qnaDone = false;
  s.slides.forEach((slide, i) => {
    const isQuiz = slide.type === 'quiz';
    const list = [...s.bucket(slide.id).values()].sort(inOrder(isQuiz));
    const hiddenWords = new Set(s.state.hiddenWords[slide.id] || []);
    for (const r of list) {
      const base = [i + 1, T.TYPE_NAMES[slide.type], slide.question, who(r.pid, isQuiz)];
      if (slide.type === 'open') {
        for (const e of r.value) rows.push([...base, small ? '(인원이 적어 제외)' : e.t, '', slide.config.vote ? `공감 ${(e.v || []).length}` : '', e.h ? '숨김' : '', when(e.a || r.at)]);
        continue;
      }
      const free = slide.type === 'wordcloud' || (isQuiz && slide.config.mode === 'type');
      const right = isQuiz ? T.quizRight(slide, r.value) : T.pollRight(slide, r.value); // 정답이 없는 질문이면 null
      rows.push([
        ...base, small && free ? '(인원이 적어 제외)' : valueText(slide, r.value),
        right === null ? '' : right ? 'O' : 'X',
        isQuiz && s.state.revealed.includes(slide.id) ? T.quizScore(slide, r.value) : '', // 정답을 공개하지 않고 건너뛴 문제는 점수에 들지 않는다: 이 칸을 더하면 퀴즈 순위의 점수와 같다
        slide.type === 'wordcloud' && r.value.some((w) => hiddenWords.has(w)) ? '일부 단어 숨김' : '', when(r.at),
      ]);
    }
    if (slide.type === 'qna' && !qnaDone) {
      qnaDone = true;
      qnaRows(i + 1, slide.question);
    }
  });
  if (!qnaDone && s.questions.size) qnaRows('', '참가자 질문');
  return rows;
}

// 문항별 집계.
function summaryRows(s) {
  const res = s.results();
  const rows = [['진행', s.title], ['시작', stamp(s.startedAt)], ['종료', stamp(s.endedAt)], ['참가자 수', res.joined]];
  if (res.rating.count) rows.push(['참가자 평점', `${res.rating.avg} / 5 (${res.rating.count}명)`]);
  rows.push([]);
  const qnaBlock = (list) => {
    rows.push(head(['질문', '공감', '상태']));
    for (const q of list) rows.push([q.text, q.votes, { visible: '', answered: '답변 완료', hidden: '숨김', pending: '승인 안 됨' }[q.status]]);
    rows.push([]);
  };
  s.slides.forEach((slide, i) => {
    if (slide.type === 'content') return;
    rows.push(title([`${i + 1}. ${slide.question}`, T.TYPE_NAMES[slide.type]]));
    const c = slide.config;
    if (slide.type === 'qna') return qnaBlock(s.qnaList(null, true));
    const t = s.tallyFor(slide, { forHost: true, forExport: true, includeHidden: true });
    rows.push(['응답자 수', t.n]);
    switch (slide.type) {
      case 'choice':
        rows.push(head(['보기', '응답 수', '비율(%)', c.correct.length ? '정답' : '']));
        c.options.forEach((o, k) => rows.push([o, t.counts[k], pct(t.counts[k], t.n), c.correct.includes(k) ? '정답' : '']));
        break;
      case 'quiz':
        rows.push(['정답자 수', t.right]);
        if (c.mode === 'type') {
          rows.push(head(['입력한 답', '응답 수', '정답']));
          for (const a of t.answers) rows.push([a.text, a.count, a.ok ? '정답' : '']);
        } else {
          rows.push(head(['보기', '응답 수', '비율(%)', '정답']));
          c.options.forEach((o, k) => rows.push([o, t.counts[k], pct(t.counts[k], t.n), c.correct.includes(k) ? '정답' : '']));
        }
        break;
      case 'wordcloud':
        rows.push(head(['단어', '횟수', '숨김']));
        for (const w of t.words) rows.push([w.word, w.count, w.hidden ? '숨김' : '']);
        break;
      case 'scale':
        rows.push(head(['항목', '평균', ...Array.from({ length: c.max }, (_, k) => `${k + 1}점`)]));
        c.items.forEach((it, k) => rows.push([it, t.items[k].avg, ...t.items[k].dist]));
        break;
      case 'ranking':
        rows.push(head(['순위', '보기', '점수', '1위로 고른 수']));
        t.order.forEach((opt) => rows.push([1 + t.score.filter((x) => x > t.score[opt]).length, c.options[opt], t.score[opt], t.firsts[opt]])); // 점수가 같으면 같은 순위
        break;
      case 'points':
        rows.push(head(['보기', '받은 점수 합', '비율(%)', '1인 평균']));
        t.order.forEach((opt) => rows.push([c.options[opt], t.sums[opt], pct(t.sums[opt], t.total), t.avg[opt]]));
        break;
      case 'grid':
        rows.push(head(['항목', `${c.xLabel || '가로축'} 평균`, `${c.yLabel || '세로축'} 평균`]));
        c.items.forEach((it, k) => rows.push([it, t.items[k].x, t.items[k].y]));
        break;
      case 'pin':
        if (c.correct) rows.push(['정답 영역 안에 꽂은 수', t.hit]);
        rows.push(['핀의 위치는 "응답 목록"에 있어요.']);
        break;
      case 'number':
        rows.push(['평균', t.mean], ['중앙값', t.median]);
        if (c.correct !== null) rows.push(['정답', c.correct], ['허용 오차', c.margin], ['맞힌 수', t.hit]);
        rows.push(head([t.exact ? '값' : '구간', '응답 수']));
        for (const b of t.bins) rows.push([t.exact ? b.from : `${b.from}~${b.to}`, b.count]);
        break;
      case 'open':
        rows.push(['응답 수', t.total]);
        if (slide.config.vote) {
          rows.push(head(['공감을 많이 받은 응답', '공감']));
          for (const it of t.items.filter((x) => x.votes > 0).slice(0, 10)) rows.push([it.text, it.votes]);
        }
        rows.push(['응답 내용은 "응답 목록"에 있어요.']);
        break;
    }
    rows.push([]);
  });
  if (res.qna) {
    rows.push(title(['참가자 질문']));
    qnaBlock(res.qna);
  }
  if (res.board) {
    rows.push(title(['퀴즈 순위']), head(['순위', '이름', '점수']));
    for (const r of res.board) rows.push([r.score > 0 ? r.rank : '', r.name, r.score]); // 점수가 없는 사람에게는 순위가 없다(큰 화면, 휴대폰과 같게)
  }
  return rows;
}

const rawCsv = (s, protect) => toCsv(rawRows(s, protect));
const summaryCsv = (s) => toCsv(summaryRows(s));
// 시트 둘: 보고서에 옮겨 쓰기 좋은 집계가 앞, 한 줄에 응답 하나인 목록이 뒤(첫 줄 고정, 거르기 단추)
const resultXlsx = (s, protect) => workbook([
  { name: '질문별 집계', rows: summaryRows(s), widths: [44] },
  { name: '응답 목록', rows: rawRows(s, protect), widths: [10, 14, 36, 16, 50, 11, 11, 15, 20], filter: true },
]);

module.exports = { rawCsv, summaryCsv, resultXlsx };
