'use strict';
// 결과 보고서: 발표가 끝난 다음 날 아침에 읽는 쪽.
// 위에서 아래로: 제목과 할 일(내려받기 · 인쇄) → 숫자 띠 → 질문마다 한 줄(질문 · 한 줄 요약 · 실제 차트 · 표) → 퀴즈 최종 순위 → 별점.
// 차트는 무대와 같은 viz.js가 그린다(무대 밖이라 .vz-solo 크기). 진행 중인 발표면 몇 초마다 새로 읽어 그 자리에서 고친다.
(async function () {
  const { $, el, put, clear, api, toast, qs, fmtNum, icon, TYPES, topbar, confirmBox, modal, menu } = LP;
  const sid = qs('s');
  if (!sid) {
    location.replace('/app');
    return;
  }
  // 머리글과 불러오는 중 표시는 서버 답을 기다리지 않고 바로 세운다(느린 사내망에서 빈 쪽이 보이지 않게)
  const page = el('main', { class: 'page report is-loading' }, LP.loading('결과를 불러오는 중이에요'));
  const bar = topbar(null);
  $('#root').append(bar, page);
  const user = await LP.requireUser();
  bar.replaceWith(topbar(user));

  const load = () => api('GET', `/api/sessions/${encodeURIComponent(sid)}/results`);
  // 결과가 없을 때의 쪽. 보고 있는 사이에 다른 창에서 지웠으면 열어 둔 대화창(내려받기)도 쓸 수 없으니 함께 닫는다
  function missing(e) {
    for (const b of document.querySelectorAll('.modal-head .icon-btn')) b.click();
    page.classList.remove('is-loading');
    put(clear(page), LP.emptyState({ code: Avatars.withMood(LP.HOST, 5), title: '결과를 찾지 못했어요', text: e.message, action: el('a', { class: 'btn', href: '/app', text: '내 발표 자료로 가기' }) }));
  }
  let r;
  let presId = null; // 이 결과가 나온 발표 자료(지워졌으면 null)
  try {
    const [res, mine] = await Promise.all([load(), api('GET', '/api/presentations').catch(() => null)]);
    r = res;
    if (mine) {
      const ses = (mine.sessions || []).find((x) => x.id === sid);
      if (ses && (mine.presentations || []).some((p) => p.id === ses.presentationId)) presId = ses.presentationId;
    }
  } catch (e) {
    missing(e);
    return;
  }

  // ---------- 작은 도우미 ----------
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const pad = (n) => String(n).padStart(2, '0');
  const one = (n) => (Math.round(n * 10) / 10).toLocaleString('ko-KR');
  const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`; };
  const clockOf = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const isLive = () => r.status === 'live';
  const typeName = (s) => (s.type === 'quiz' && s.config && s.config.mode === 'type' ? '퀴즈 · 직접 입력' : (TYPES[s.type] || TYPES.content).name);
  const exportUrl = (kind, protect) => `/api/sessions/${encodeURIComponent(sid)}/export?kind=${kind}&protect=${protect ? 1 : 0}`;

  // 가장 앞선 것. 같은 값이 여럿이면 "(공동)"을 붙여 함께 말한다: 하나만 말하면 나머지는 진 것처럼 읽힌다.
  // list = [[이름, 값], …], show = 이름을 몇 개까지 적을지, extra(값, 공동인가)
  function leadOf(label, list, show, extra) {
    const max = Math.max(0, ...list.map((x) => x[1]));
    if (!max) return null;
    const tops = list.filter((x) => x[1] === max);
    const rest = tops.length - show;
    return { label: label + (tops.length > 1 ? ' (공동)' : ''), value: tops.slice(0, show).map((x) => x[0]).join(', ') + (rest > 0 ? ` 외 ${fmtNum(rest)}개` : ''), extra: extra(max, tops.length > 1) };
  }
  // 질문 한 장의 요약 한 줄: {label, value, extra}. 말할 것이 없으면 null.
  function takeOf(s) {
    const t = s.tally;
    const c = s.config || {};
    if (s.type === 'qna') return leadOf('공감이 가장 많은 질문', (s.qna || []).filter((q) => q.status === 'visible' || q.status === 'answered').map((q) => [q.text, q.votes]), 1, (n) => `공감 ${fmtNum(n)}개`);
    if (!t || !t.n) return null;
    switch (s.type) {
      case 'choice': return leadOf('가장 많이 고른 답', t.counts.map((n, i) => [c.options[i], n]), 2, (n) => pct(n, t.n) + '%');
      case 'quiz': return { label: '정답률', value: pct(t.right, t.n) + '%', extra: `${fmtNum(t.n)}명 중 ${fmtNum(t.right)}명이 맞혔어요` };
      case 'wordcloud': return leadOf('가장 많이 나온 말', (t.words || []).filter((x) => !x.hidden).map((x) => [x.word, x.count]), 3, (n) => `${fmtNum(n)}번`);
      case 'open': return t.voted ? leadOf('공감을 가장 많이 받은 글', (t.items || []).filter((x) => !x.hidden).map((x) => [x.text, x.votes || 0]), 1, (n) => `공감 ${fmtNum(n)}개`) : null;
      case 'scale': {
        if (!t.items.length) return null;
        if (t.items.length === 1) return { label: '평균', value: one(t.items[0].avg) + '점', extra: `${c.max}점 만점` };
        return leadOf('가장 높은 항목', t.items.map((x, i) => [c.items[i], x.avg]), 2, (v) => one(v) + '점');
      }
      case 'ranking': return leadOf('1위', t.score.map((n, i) => [c.options[i], n]), 2, (n, tied) => (tied ? `${fmtNum(n)}점` : `${fmtNum(t.firsts[t.order[0]])}명이 1위로 골랐어요`));
      case 'points': return leadOf('가장 많은 점수', t.sums.map((n, i) => [c.options[i], n]), 2, (n) => pct(n, t.total) + '%');
      case 'number': {
        if (t.mean === null || t.mean === undefined) return null;
        const u = c.unit || '';
        const val = Viz.fineOf(c);
        return { label: '평균', value: val(t.mean) + u, extra: t.hit !== undefined ? `정답 ${fmtNum(t.correct)}${u} · ${fmtNum(t.hit)}명이 맞혔어요` : `중앙값 ${val(t.median)}${u}` };
      }
      case 'pin': return t.hit !== undefined ? { label: '정답 영역', value: `${fmtNum(t.hit)}명이 맞혔어요`, extra: pct(t.hit, t.n) + '%' } : null;
      default: return null;
    }
  }
  // 질문 아래 회색 한 줄: 유형 · 몇 명 · 응답률
  function metaOf(s) {
    const name = typeName(s);
    if (s.type === 'qna') {
      const list = s.qna || [];
      const done = list.filter((q) => q.status === 'answered').length;
      const off = list.filter((q) => q.status === 'hidden' || q.status === 'pending').length;
      if (!list.length) return name;
      return [name, `질문 ${fmtNum(list.length)}개`, done ? `답한 질문 ${fmtNum(done)}개` : null, off ? `화면에 내지 않은 질문 ${fmtNum(off)}개` : null].filter(Boolean).join(' · ');
    }
    const t = s.tally || { n: 0 };
    if (!t.n) return name;
    const rate = r.joined ? `응답률 ${pct(Math.min(t.n, r.joined), r.joined)}%` : null;
    if (s.type === 'wordcloud') return [name, `${fmtNum(t.n)}명 참여`, `단어 ${fmtNum(t.distinct || 0)}개`].join(' · ');
    if (s.type === 'open') return [name, `${fmtNum(t.n)}명 응답`, t.total && t.total !== t.n ? `글 ${fmtNum(t.total)}개` : rate].filter(Boolean).join(' · ');
    return [name, `${fmtNum(t.n)}명 응답`, rate].filter(Boolean).join(' · ');
  }
  // 숫자 질문의 표에는 답이 나온 값만 싣는다(0~20 가운데 대부분이 0인 줄이 두 쪽을 채우지 않게)
  function tableOf(d, t) {
    if (d.type !== 'number' || !t || !t.bins) return Viz.table(d, t);
    const bins = t.bins.filter((b) => b.count > 0);
    const box = Viz.table(d, Object.assign({}, t, { bins }));
    if (box && bins.length < t.bins.length) box.append(el('p', { class: 'res-note', text: `답이 나오지 않은 ${t.exact ? '값' : '구간'} ${fmtNum(t.bins.length - bins.length)}개는 뺐어요.` }));
    return box;
  }
  // 표의 숫자 칸은 오른쪽으로 맞춘다
  function tidyTable(box) {
    const isNum = (x) => /^[\d.,~\-–\s]+(%|점|명|위|개|번)?$/.test(x) && /\d/.test(x);
    for (const table of box.querySelectorAll('table')) {
      const rows = [...table.querySelectorAll('tbody tr')];
      let heads = [...table.querySelectorAll('thead th')];
      // 제목도 값도 없는 칸(표시할 것이 없을 때의 '숨김'·'정답' 칸)은 지운다
      for (let i = heads.length - 1; i > 0; i--) {
        if (heads[i].textContent.trim() === '' && rows.every((tr) => !tr.children[i] || tr.children[i].textContent.trim() === '')) {
          heads[i].remove();
          rows.forEach((tr) => tr.children[i] && tr.children[i].remove());
        }
      }
      heads = [...table.querySelectorAll('thead th')];
      heads.forEach((th, i) => {
        const cells = rows.map((tr) => tr.children[i]).filter(Boolean);
        const filled = cells.filter((td) => td.textContent.trim() !== '');
        if (i > 0 && filled.length && filled.every((td) => isNum(td.textContent.trim()))) {
          th.classList.add('num');
          cells.forEach((td) => td.classList.add('num'));
        }
        if (i === 0 && th.textContent === '순위') [th, ...cells].forEach((x) => x.classList.add('no'));
      });
    }
  }

  // ---------- 쪽의 뼈대: 한 번 짓고, 새 자료가 오면 apply()가 그 자리에서 고친다 ----------
  const S = { view: 'all', cards: [], tables: new Set(), allTables: false, timer: 0 };
  // 휴대폰 폭에서는 차트를 좁은 칸용(.vz-compact: 이름 위, 막대 아래)으로 그린다
  const narrow = window.matchMedia('(max-width: 640px)');
  const hasQuiz = () => r.slides.some((s) => s.type === 'quiz');
  const hasQna = () => r.slides.some((s) => s.type === 'qna') || !!r.qna;

  // 링크로 받는 파일은 받지 못해도 이 쪽이 알 수 없다. 결과가 그대로 있는지 먼저 물어보고 받는다(로그인이 풀렸으면 api가 로그인 화면으로 보낸다)
  async function download(url, said) {
    try {
      await load();
    } catch (e) {
      if (e.status === 404) {
        clearTimeout(S.timer);
        missing(e);
      } else toast(e.message, true);
      return;
    }
    const a = document.body.appendChild(el('a', { href: url, download: '' }));
    a.click();
    a.remove();
    toast(said);
  }
  async function openExport() {
    const protect = el('input', { type: 'checkbox', checked: true });
    const csv = (kind, text) => el('a', { href: exportUrl(kind, true), download: '', text, onclick: (e) => {
      e.preventDefault();
      download(e.currentTarget.href, 'CSV 파일을 내려받고 있어요');
    } });
    const raw = csv('raw', '응답 목록 CSV');
    protect.addEventListener('change', () => (raw.href = exportUrl('raw', protect.checked)));
    const sheet = (pic, name, text) => el('li', null, icon(pic, 22), el('div', null, el('b', { text: name }), el('p', { text })));
    const url = await modal('엑셀로 내려받기', [
      el('p', { text: '엑셀 파일 하나에 시트 두 장이 담겨요.' }),
      el('ul', { class: 'rp-sheets' },
        sheet('table', '질문별 집계', '질문마다 보기별 응답 수와 비율이 나와요. 보고서에 옮겨 쓰기 좋아요.'),
        sheet('tContent', '응답 목록', `응답 한 건이 한 줄이에요. ${r.settings.names ? '이름을 기록한 발표라서 참가자 이름이 나와요.' : '익명 발표라서 이름 대신 ‘참가자 1’처럼 나와요. 번호는 들어온 순서와 상관없어요.'}`)),
      // 사람이 적을 때만 뜻이 있는 설정이라 그때만 보인다
      r.joined < 5 ? el('label', { class: 'switch' }, protect, el('span', { class: 'track' }), el('span', { class: 'label' }, '글로 쓴 응답은 빼고 받기',
        el('small', { text: '참가자가 5명보다 적어서 누가 썼는지 짐작될 수 있어요. 응답 목록에서 주관식 · 단어 · 질문 내용을 빼요.' }))) : null,
      el('p', { class: 'rp-csv' }, '다른 프로그램에서 쓸 파일이 필요하면 ', csv('summary', '질문별 집계 CSV'), ' 또는 ', raw, '로 받을 수 있어요.'),
    ], [{ label: '닫기', value: null }, { label: '내려받기', kind: 'primary', autofocus: true, value: () => exportUrl('xlsx', protect.checked) }]);
    if (url) download(url, '엑셀 파일을 내려받고 있어요');
  }
  async function removeAll() {
    if (!(await confirmBox('이 결과를 삭제할까요?', (isLive() ? '진행 중인 발표가 바로 끝나요. ' : '') + '이 발표에서 받은 응답과 결과를 모두 지워요. 되돌릴 수 없어요.', '삭제', true))) return;
    try {
      await api('DELETE', '/api/sessions/' + encodeURIComponent(sid));
      location.href = '/app';
    } catch (e) {
      toast(e.message, true);
    }
  }
  const again = () => LP.startPresentation(presId, (at) => (location.href = `/edit?id=${encodeURIComponent(presId)}&slide=${at + 1}`));

  // 질문 한 장. 차트는 오른쪽 칸(넓은 화면) 또는 아래(좁은 화면·글이 많은 유형)에 선다.
  function makeCard(id, no, wide, kind) {
    const noEl = el('span', { class: 'res-no' }, no);
    const title = el('h2', { class: 'res-q' });
    const meta = el('p', { class: 'res-meta' });
    const take = el('p', { class: 'res-take hidden' });
    const toggle = el('button', { class: 'btn sm quiet res-toggle', type: 'button', 'aria-expanded': 'false' }, icon('table', 16), el('span', { text: '표로 보기' }));
    const tools = el('div', { class: 'res-tools' }, toggle);
    const viz = el('div', { class: 'res-viz' });
    const none = el('p', { class: 'res-none hidden' });
    const more = el('button', { class: 'btn sm quiet res-more hidden', type: 'button' });
    const tableBox = el('div', { class: 'res-table hidden' });
    const node = el('section', { class: 'res-card rp-row' + (wide ? ' wide' : ''), id: 'q-' + id, 'data-kind': kind }, noEl, el('div', { class: 'res-main' }, title, el('div', { class: 'res-line' }, meta, tools), take), el('div', { class: 'res-body' }, viz, none, more), tableBox);
    const card = { id, node, title, meta, take, toggle, tools, viz, none, more, tableBox, kind, table: null, open: false, clamp: false, foldBox: viz };
    card.setTable = (on) => {
      card.open = !!on && !!card.table;
      if (card.open) {
        clear(tableBox);
        const t = card.table();
        if (t) {
          tableBox.append(t);
          tidyTable(tableBox);
          tableBox.classList.toggle('is-long', tableBox.querySelectorAll('tbody tr').length > 12);
        }
      }
      tableBox.classList.toggle('hidden', !card.open);
      toggle.lastChild.textContent = card.open ? '표 접기' : '표로 보기';
      toggle.setAttribute('aria-expanded', card.open ? 'true' : 'false');
      if (card.open) S.tables.add(id);
      else S.tables.delete(id);
    };
    toggle.onclick = () => card.setTable(!card.open);
    more.onclick = () => {
      card.clamp = false;
      card.foldBox.classList.remove('is-clamped');
      more.classList.add('hidden');
    };
    // 긴 목록(주관식 수십 개, 참가자 수십 명)은 처음에 접어 두고 "모두 보기"로 편다. 인쇄할 때는 늘 다 나온다.
    card.fold = (label) => {
      if (card.clamp === false && card.folded) return; // 한 번 편 것은 다시 접지 않는다
      const box = card.foldBox;
      box.classList.add('res-fold');
      requestAnimationFrame(() => {
        const tall = box.scrollHeight > 600; // 조금 넘치는 정도면 접지 않는다
        if (!card.folded) card.clamp = tall;
        card.folded = true;
        box.classList.toggle('is-clamped', card.clamp && tall);
        more.classList.toggle('hidden', !(card.clamp && tall));
        clear(more).append(icon('down', 16), el('span', { text: label }));
      });
    };
    card.setTake = (t) => {
      take.classList.toggle('hidden', !t);
      if (t) put(clear(take), el('span', { class: 'chip sm', text: t.label }), el('b', { text: t.value }), t.extra ? el('span', { text: t.extra }) : null);
    };
    card.setEmpty = (text) => {
      node.classList.toggle('is-empty', !!text);
      none.classList.toggle('hidden', !text);
      viz.classList.toggle('hidden', !!text);
      tools.classList.toggle('hidden', !!text || !card.table);
      if (text) {
        none.textContent = text;
        more.classList.add('hidden');
        if (card.open) card.setTable(false);
      }
    };
    return card;
  }
  const noAnswer = () => (isLive() ? '아직 응답이 없어요' : '응답이 없었어요');

  function slideCard(s, i) {
    const wide = s.type === 'open' || s.type === 'qna';
    const card = makeCard(s.id, String(i + 1), wide, s.type === 'quiz' ? 'quiz' : s.type === 'qna' ? 'qna' : 'poll');
    card.node.dataset.index = i;
    card.node.dataset.type = s.type;
    card.label = `${i + 1}. ${s.question || typeName(s)}`;
    card.update = (d) => {
      card.title.textContent = d.question || typeName(d);
      card.meta.textContent = metaOf(d);
      card.setTake(takeOf(d));
      if (d.type === 'qna') {
        card.table = null;
        const list = d.qna || [];
        card.setEmpty(list.length ? '' : isLive() ? '아직 올라온 질문이 없어요' : '올라온 질문이 없었어요');
        if (list.length) {
          Viz.qna(card.viz, list, d.id + ':report', {});
          card.fold(`질문 ${fmtNum(list.length)}개 모두 보기`);
        }
        return;
      }
      const t = d.tally;
      const n = t ? t.n : 0;
      card.table = () => tableOf(d, t);
      card.setEmpty(n ? '' : noAnswer());
      if (!n) return;
      // 주관식은 보고서에서 늘 쪽지 격자로(하나씩 보기 설정이어도), 숨긴 응답은 표시와 함께 보인다.
      const view = d.type === 'open' ? Object.assign({}, d, { config: Object.assign({}, d.config, { layout: 'grid' }) }) : d;
      // 공감 투표를 켜 두기만 하고 한 표도 받지 않았으면 쪽지마다 '0'을 달지 않는다
      const data = d.type === 'open' && t.voted && !t.items.some((x) => x.votes > 0) ? Object.assign({}, t, { voted: undefined }) : t;
      Viz.draw(card.viz, view, data, { reveal: true, compact: narrow.matches });
      if (d.type === 'open') card.fold(`응답 ${fmtNum(t.total || t.items.length)}개 모두 보기`);
      if (card.open) card.setTable(true);
    };
    return card;
  }
  function qnaCard() {
    const card = makeCard('qna', icon('chat', 22), true, 'qna');
    card.label = '참가자 질문';
    card.update = () => {
      const d = { type: 'qna', qna: r.qna || [] };
      card.title.textContent = '참가자 질문';
      card.meta.textContent = metaOf(d).replace(/^Q&A/, '모든 슬라이드에서 받은 질문');
      card.setTake(takeOf(d));
      card.table = null;
      card.setEmpty(d.qna.length ? '' : isLive() ? '아직 올라온 질문이 없어요' : '올라온 질문이 없었어요');
      if (d.qna.length) {
        Viz.qna(card.viz, d.qna, 'all-qna:report', {});
        card.fold(`질문 ${fmtNum(d.qna.length)}개 모두 보기`);
      }
    };
    return card;
  }
  function boardCard() {
    const card = makeCard('board', icon('trophy', 22), true, 'quiz');
    const podium = el('div', { class: 'res-podium' });
    const list = el('div', { class: 'res-board' });
    card.viz.append(el('div', { class: 'res-final' }, podium, list));
    card.foldBox = list;
    card.label = '퀴즈 최종 순위';
    card.update = () => {
      const board = r.board || [];
      const scored = board.filter((x) => x.score > 0);
      const quizzes = r.slides.filter((s) => s.type === 'quiz').length;
      card.title.textContent = '퀴즈 최종 순위';
      card.meta.textContent = [`퀴즈 ${fmtNum(quizzes)}문제`, `${fmtNum(board.length)}명 참여`, scored.length !== board.length ? `점수를 얻은 사람 ${fmtNum(scored.length)}명` : null].filter(Boolean).join(' · ');
      card.setTake(scored.length ? { label: '1위', value: board[0].name, extra: fmtNum(board[0].score) + '점' } : null);
      card.table = null;
      card.setEmpty(scored.length ? '' : isLive() ? '아직 점수를 얻은 사람이 없어요' : '점수를 얻은 사람이 없었어요');
      if (!scored.length) return;
      // 보고서는 기록이다: 등장 연출 없이 바로 최종 모습으로 그린다.
      Viz.board(podium, board, 'report', { final: true, mini: true });
      Viz.board(list, board, 'report', { mini: true });
      card.fold(`참가자 ${fmtNum(board.length)}명 모두 보기`);
    };
    return card;
  }

  function build() {
    clearTimeout(S.timer);
    page.classList.remove('is-loading');
    clear(page);
    document.title = `${r.title} 결과 - 라이브폴`;
    S.cards = [];
    const live = isLive();

    // 머리: 어디에 있는지 · 제목 · 할 일
    const more = el('button', { class: 'icon-btn', type: 'button', 'aria-label': '더 보기', 'aria-haspopup': 'menu', onclick: (e) => menu(e.currentTarget, [
      presId ? { label: '발표 자료 편집', icon: 'edit', onclick: () => (location.href = '/edit?id=' + encodeURIComponent(presId)) } : null,
      presId ? '-' : null,
      { label: '결과 삭제', icon: 'trash', danger: true, onclick: removeAll },
    ]) }, icon('more'));
    S.run = el('p', { class: 'rp-run' });
    page.append(
      el('nav', { class: 'crumb', 'aria-label': '위치' }, el('a', { href: '/app#runs', text: '지난 결과' }), icon('right', 14),
        presId ? el('a', { href: '/edit?id=' + encodeURIComponent(presId), text: r.title }) : el('span', { text: r.title })),
      el('header', { class: 'rp-head' },
        el('div', { class: 'rp-title' }, el('h1', null, `${r.title} 결과`, live ? el('span', { class: 'badge live', text: '지금 진행 중' }) : null), S.run),
        el('div', { class: 'rp-acts' },
          live ? el('a', { class: 'btn', href: '/present?s=' + encodeURIComponent(sid) }, icon('play', 18), '큰 화면으로')
            : presId ? el('button', { class: 'btn quiet', type: 'button', onclick: again }, icon('play', 18), '다시 발표') : null,
          el('button', { class: 'btn quiet', id: 'print-btn', type: 'button', onclick: () => window.print() }, icon('print', 18), '인쇄 · PDF 저장'),
          el('button', { class: 'btn primary', type: 'button', onclick: openExport }, icon('download', 18), '엑셀로 내려받기'),
          more)));
    if (live) {
      page.append(el('div', { class: 'rp-live', role: 'status' }, icon('clock', 18),
        el('p', null, el('b', { text: '발표가 아직 진행 중이에요. ' }), '응답이 들어오면 이 결과도 따라 바뀌어요. 끝난 뒤에 보면 별점까지 함께 볼 수 있어요.')));
    }

    // 숫자 띠
    const kpi = (label) => {
      const v = el('b', { class: 'v' });
      const h = el('span', { class: 'h' });
      return { node: el('div', { class: 'stat' }, el('span', { class: 'k', text: label }), v, h), v, h };
    };
    S.kpi = { people: kpi('참여'), answers: kpi('응답'), rate: kpi('응답률'), stars: kpi('발표 별점') };
    page.append(el('div', { class: 'stats rp-kpis' }, S.kpi.people.node, S.kpi.answers.node, S.kpi.rate.node, S.kpi.stars.node));

    // 보기 전환 · 이동 · 표
    S.empty = el('div', { class: 'rp-empty hidden' });
    S.seg = el('div', { class: 'seg', role: 'group', 'aria-label': '보기' });
    const views = [['all', '전체'], hasQuiz() ? ['quiz', '퀴즈'] : null, hasQna() ? ['qna', 'Q&A'] : null].filter(Boolean);
    for (const [id, label] of views) S.seg.append(el('button', { type: 'button', 'data-view': id, text: label, onclick: () => setView(id) }));
    S.allBtn = el('button', { class: 'btn sm quiet', type: 'button', onclick: () => setAllTables(!S.allTables) }, icon('table', 16), el('span', { text: allLabel() }));
    // 메뉴를 열어 둔 사이에 발표가 끝나 쪽을 다시 지으면 카드도 새것이 된다: 누를 때 그 질문의 카드를 찾는다
    S.jump = el('button', { class: 'btn sm quiet', type: 'button', 'aria-haspopup': 'menu', onclick: (e) => menu(e.currentTarget, S.cards.map(({ id, label }) => ({ label, onclick: () => jumpTo(S.cards.find((c) => c.id === id)) }))) }, el('span', { text: '질문으로 이동' }), icon('down', 16));
    S.tabs = el('div', { class: 'rp-tabs' }, views.length > 1 ? S.seg : el('h2', { class: 'rp-by', text: '질문별 결과' }), el('span', { class: 'grow' }), S.jump, S.allBtn);
    S.bare = el('h2', { class: 'rp-sub hidden' });
    S.list = el('div', { class: 'rp-list' });
    page.append(S.empty, S.tabs, S.bare, S.list);

    r.slides.forEach((s, i) => {
      if (s.type === 'content') return;
      S.cards.push(slideCard(s, i));
    });
    if (r.qna) S.cards.push(qnaCard());
    if (r.board) S.cards.push(boardCard());
    for (const c of S.cards) S.list.append(c.node);

    // 별점과 맺음말
    S.rating = el('section', { class: 'rp-row rp-rating hidden' });
    S.stars = el('div', { class: 'res-viz' });
    S.foot = el('p', { class: 'rp-foot' });
    page.append(S.rating, S.foot);

    apply();
    for (const c of S.cards) if (S.tables.has(c.id)) c.setTable(true);
    setView(S.view);
    if (live) schedule();
  }

  function apply() {
    const live = isLive();
    const sameDay = r.endedAt && dayOf(r.startedAt) === dayOf(r.endedAt);
    const when = !r.endedAt ? `${dayOf(r.startedAt)} ${clockOf(r.startedAt)}에 시작` : sameDay ? `${dayOf(r.startedAt)} ${clockOf(r.startedAt)}–${clockOf(r.endedAt)}` : `${dayOf(r.startedAt)} ${clockOf(r.startedAt)} – ${dayOf(r.endedAt)} ${clockOf(r.endedAt)}`;
    S.run.textContent = [when, `슬라이드 ${fmtNum(r.slides.length)}장`, live ? `참여 코드 ${LP.fmtCode(r.code)}` : `진행 ${user.name}`].join(' · ');

    // 숫자 띠: 몇 명이, 얼마나, 어느 질문에 가장 많이
    const asked = r.slides.map((s, i) => ({ s, i })).filter((x) => x.s.tally);
    const answers = asked.reduce((a, x) => a + x.s.tally.n, 0);
    const questions = r.slides.reduce((a, s) => a + (s.qna ? s.qna.length : 0), 0) + (r.qna ? r.qna.length : 0);
    const mins = r.endedAt ? Math.max(1, Math.round((r.endedAt - r.startedAt) / 60000)) : null;
    const busiest = asked.reduce((best, x) => (x.s.tally.n > (best ? best.s.tally.n : 0) ? x : best), null);
    // 진행 중에는 아직 답이 하나도 없는 질문(대개 아직 열지 않은 슬라이드)을 평균에서 뺀다
    const counted = live ? asked.filter((x) => x.s.tally.n > 0) : asked;
    const K = S.kpi;
    K.people.v.textContent = `${fmtNum(r.joined)}명`;
    K.people.h.textContent = mins ? `${fmtNum(mins)}분 동안 진행했어요` : `${clockOf(r.startedAt)}에 시작했어요`;
    K.answers.v.textContent = `${fmtNum(answers)}개`;
    K.answers.h.textContent = !asked.length ? '응답을 받는 슬라이드가 없어요' : !answers ? `질문 ${fmtNum(asked.length)}개` : live ? `질문 ${fmtNum(asked.length)}개 중 ${fmtNum(counted.length)}개에 답이 왔어요` : `질문마다 평균 ${one(answers / asked.length)}개`;
    const rate = counted.length && r.joined ? Math.round((counted.reduce((a, x) => a + Math.min(1, x.s.tally.n / r.joined), 0) / counted.length) * 100) : null;
    K.rate.v.textContent = rate === null ? '–' : rate + '%';
    clear(K.rate.h);
    if (busiest && r.joined) put(K.rate.h, '가장 많이 답한 질문 ', el('a', { href: '#q-' + busiest.s.id, text: `${busiest.i + 1}번(${pct(Math.min(busiest.s.tally.n, r.joined), r.joined)}%)`, onclick: (e) => { e.preventDefault(); jumpTo(S.cards.find((c) => c.id === busiest.s.id)); } }));
    else K.rate.h.textContent = !live ? '응답이 없었어요' : r.joined ? '아직 응답이 없어요' : '참가자가 들어오면 계산해요';
    K.stars.v.textContent = r.rating.count ? r.rating.avg.toFixed(1) + '점' : '–';
    K.stars.h.textContent = r.rating.count ? `${fmtNum(r.rating.count)}명이 남겼어요(5점 만점)` : live ? '발표가 끝나면 참가자에게 물어봐요' : '별점을 남긴 사람이 없어요';

    // 아무 응답도 없는 발표
    const nothing = answers === 0 && questions === 0;
    S.empty.classList.toggle('hidden', !nothing);
    if (nothing) {
      put(clear(S.empty), LP.emptyState({
        code: Avatars.withMood(LP.HOST, live ? 1 : 5),
        title: live ? '아직 받은 응답이 없어요' : '받은 응답이 없어요',
        text: live ? (r.joined ? '참가자가 답을 보내면 여기에 차곡차곡 쌓여요.' : `참가자가 참여 코드 ${LP.fmtCode(r.code)}로 들어와 답을 보내면 여기에 쌓여요.`)
          : r.joined ? '참가자는 들어왔지만 아무도 답을 보내지 않은 채 발표가 끝났어요.' : '아무도 들어오지 않은 채 발표가 끝났어요. 같은 자료로 다시 발표할 수 있어요.',
        action: live ? el('a', { class: 'btn', href: '/present?s=' + encodeURIComponent(sid), text: '큰 화면으로 돌아가기' }) : presId ? el('button', { class: 'btn', type: 'button', text: '다시 발표하기', onclick: again }) : null,
      }));
    }
    S.list.classList.toggle('is-bare', nothing);
    S.tabs.classList.toggle('hidden', nothing);
    S.bare.classList.toggle('hidden', !nothing);
    S.bare.textContent = '이 발표에서 준비한 질문';
    S.jump.classList.toggle('hidden', S.cards.length < 6);

    // 질문 카드
    const byId = new Map(r.slides.map((s) => [s.id, s]));
    for (const c of S.cards) c.update(byId.get(c.id));

    // 별점 분포
    const rt = r.rating;
    S.rating.classList.toggle('hidden', !rt.count);
    if (rt.count) {
      put(clear(S.rating), el('span', { class: 'res-no' }, icon('star', 22)),
        el('div', { class: 'res-main' }, el('h2', { class: 'res-q', text: '참가자가 남긴 별점' }), el('p', { class: 'res-meta', text: `발표가 끝난 뒤 ${fmtNum(rt.count)}명이 남겼어요` }),
          el('p', { class: 'res-take' }, el('span', { class: 'chip sm', text: '평균' }), el('b', { text: rt.avg.toFixed(1) + '점' }), el('span', { text: '5점 만점' }))),
        el('div', { class: 'res-body' }, S.stars));
      Viz.stars(S.stars, rt.dist);
    }
    S.foot.textContent = r.settings.names ? '이 발표는 응답에 이름을 함께 기록했어요. 내려받은 응답 목록에 이름이 나와요.' : '이 발표는 익명으로 진행했어요. 투표와 의견에는 이름이 붙지 않아요.';
  }

  function setView(id) {
    S.view = [...S.seg.children].some((b) => b.dataset.view === id) ? id : 'all';
    for (const b of S.seg.children) {
      const on = b.dataset.view === S.view;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    // 인쇄할 때는 보기와 상관없이 모두 나오도록, 감추는 것은 속성으로만 표시한다(results.css의 인쇄 규칙이 되살린다).
    for (const c of S.cards) c.node.toggleAttribute('data-off', S.view !== 'all' && c.kind !== S.view);
    S.rating.toggleAttribute('data-off', S.view !== 'all');
    if (isLive()) apply(); // 감춰 둔 사이에 첫 답이 온 차트는 자리가 없어 그려지지 않았다
  }
  const allLabel = () => (S.allTables ? '표 모두 접기' : '모두 표로 보기');
  function setAllTables(on) {
    S.allTables = !!on;
    for (const c of S.cards) if (c.table && !c.node.classList.contains('is-empty')) c.setTable(S.allTables);
    S.allBtn.lastChild.textContent = allLabel();
  }
  function jumpTo(card) {
    if (!card) return;
    if (card.node.hasAttribute('data-off')) setView('all');
    card.node.scrollIntoView({ behavior: LP.reducedMotion() ? 'auto' : 'smooth', block: 'start' });
    card.node.classList.add('is-target');
    setTimeout(() => card.node.classList.remove('is-target'), 1600);
  }

  // 진행 중인 발표: 조용히 새로 읽어 그 자리에서 고친다(차트는 달라진 곳만 움직인다). 끝나면 쪽을 다시 짓는다.
  let last = JSON.stringify(r);
  function schedule() {
    clearTimeout(S.timer);
    S.timer = setTimeout(async () => {
      if (!document.hidden) {
        try {
          const next = await load();
          const text = JSON.stringify(next);
          if (text !== last) {
            const ended = next.status !== r.status;
            last = text;
            r = next;
            if (ended) build();
            else apply();
          }
        } catch (e) { // 다음 차례에 다시 읽는다. 지워진 결과는 다시 읽어도 없으니 그렇다고 알리고 멈춘다
          if (e.status === 404) {
            missing(e);
            return;
          }
        }
      }
      if (isLive()) schedule();
    }, 6000);
  }

  build();
  // 폭이 휴대폰 크기를 넘나들면 차트를 그 크기에 맞는 모양으로 다시 그린다
  const redraw = () => apply();
  if (narrow.addEventListener) narrow.addEventListener('change', redraw);
  else if (narrow.addListener) narrow.addListener(redraw);
})();
