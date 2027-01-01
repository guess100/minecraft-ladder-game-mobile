'use strict';
// 진행 결과 보기와 내보내기.
(async function () {
  const { $, el, put, api, toast, qs, fmtDate, icon, typeTile, TYPES, topbar, confirmBox } = LP;
  const sid = qs('s');
  if (!sid) {
    location.replace('/app');
    return;
  }
  const user = await LP.requireUser();
  const page = el('main', { class: 'page' });
  $('#root').append(topbar(user), page);
  let r;
  try {
    r = await api('GET', `/api/sessions/${sid}/results`);
  } catch (e) {
    put(page, el('div', { class: 'card empty' }, el('b', { text: e.message }), el('a', { class: 'btn', href: '/app', text: '목록으로' })));
    return;
  }
  document.title = `${r.title} 결과 - 라이브폴`;
  const protect = el('input', { type: 'checkbox', checked: true });
  const exportUrl = (kind) => `/api/sessions/${sid}/export?kind=${kind}&protect=${protect.checked ? 1 : 0}`;
  const rawLink = el('a', { class: 'btn', href: exportUrl('raw') }, icon('download', 17), '응답 목록 (CSV)');
  protect.addEventListener('change', () => (rawLink.href = exportUrl('raw')));
  const answered = r.slides.reduce((a, s) => a + (s.tally ? s.tally.n : 0), 0);
  const mins = r.endedAt ? Math.max(1, Math.round((r.endedAt - r.startedAt) / 60000)) : null;
  const stars = (n) => el('span', { class: 'stars-row' }, [1, 2, 3, 4, 5].map((k) => el('span', { class: k <= Math.round(n) ? '' : 'off' }, icon('star', 18))));
  const stat = (k, v, unit) => el('div', { class: 'stat' }, el('div', { class: 'k', text: k }), el('div', { class: 'v' }, v, unit ? el('small', { text: unit }) : null));

  put(page,
    el('div', { class: 'page-head' }, el('a', { class: 'icon-btn', href: '/app', 'aria-label': '목록으로' }, icon('arrowLeft')), el('h1', { text: r.title }),
      r.status === 'live' ? el('span', { class: 'badge live', text: '진행 중' }) : el('span', { class: 'badge gray', text: '종료' })),
    el('p', { class: 'muted', style: { marginTop: '-12px' }, text: `${fmtDate(r.startedAt)} 시작${r.endedAt ? ' · ' + fmtDate(r.endedAt) + ' 종료' : ''}` }),
    el('div', { class: 'stats', style: { marginTop: '18px' } },
      stat('참가자', String(r.joined), '명'), stat('받은 응답', String(answered), '건'),
      mins ? stat('진행 시간', String(mins), '분') : null,
      r.rating.count ? el('div', { class: 'stat' }, el('div', { class: 'k', text: `참가자 평점 (${r.rating.count}명)` }), el('div', { class: 'v' }, String(r.rating.avg), el('small', null, ' / 5 '), stars(r.rating.avg))) : null),
    el('div', { class: 'card stack', style: { marginTop: '16px' } },
      el('div', { class: 'row wrap' }, rawLink, el('a', { class: 'btn', href: exportUrl('summary') }, icon('download', 17), '집계 (CSV)'),
        el('button', { class: 'btn', id: 'print-btn', onclick: () => window.print() }, icon('note', 17), '인쇄 · PDF로 저장'),
        r.status === 'live' ? el('a', { class: 'btn primary', href: '/present?s=' + sid }, icon('play', 16), '발표 화면으로') : null,
        el('div', { class: 'grow' }),
        el('button', { class: 'btn danger', onclick: async () => {
          if (!(await confirmBox('이 결과를 삭제할까요?', '이 진행의 응답과 결과를 모두 지웁니다. 되돌릴 수 없습니다.', '삭제', true))) return;
          try {
            await api('DELETE', '/api/sessions/' + sid);
            location.href = '/app';
          } catch (e) {
            toast(e.message, true);
          }
        } }, icon('trash', 16), '결과 삭제')),
      el('label', { class: 'switch' }, protect, el('span', { class: 'track' }), el('span', { class: 'label' }, '참가자가 5명 미만이면 글로 쓴 응답 빼기', el('small', { text: '응답 목록을 내려받을 때 주관식·단어·질문 내용을 뺍니다. 누가 썼는지 짐작되는 것을 막습니다.' }))),
      el('p', { class: 'hint', text: r.settings.names ? '이 발표는 응답에 이름을 기록했습니다. 내려받은 파일에 이름이 나옵니다.' : '이 발표는 익명입니다. 내려받은 파일에는 이름 대신 "참가자 1"처럼 나옵니다.' })));

  const TALL = ['wordcloud', 'pin', 'grid', 'number'];
  const card = (i, s, body, note) => {
    const el2 = el('div', { class: 'res-card' }, el('div', { class: 'res-head' }, typeTile(s.type), el('h2', { text: s.question || TYPES[s.type].name }), note ? el('span', { class: 'badge gray', text: note }) : null), body);
    el2.dataset.index = i;
    return el2;
  };
  r.slides.forEach((s, i) => {
    if (s.type === 'content') return;
    const box = el('div', { class: 'res-viz theme-light' + (TALL.includes(s.type) || (s.type === 'scale' && s.config.layout === 'spider') || (s.type === 'choice' && ['donut', 'pie', 'dots'].includes(s.config.layout)) ? ' tall' : s.type === 'choice' ? ' mid' : '') });
    const tableBox = el('div', { class: 'hidden' });
    const body = el('div', { class: 'stack' }, box, tableBox);
    if (s.type === 'qna') {
      page.append(card(i, s, body, `질문 ${s.qna.length}개`));
      Viz.qna(box, s.qna, s.id, {});
      return;
    }
    const toggle = el('button', { class: 'btn sm ghost', text: '표로 보기', onclick: () => {
      const show = tableBox.classList.contains('hidden');
      if (show && !tableBox.firstChild) {
        const t = Viz.table(s, s.tally);
        if (t) tableBox.append(t);
      }
      tableBox.classList.toggle('hidden', !show);
      toggle.textContent = show ? '표 접기' : '표로 보기';
    } });
    const c = card(i, s, body, `응답 ${s.tally.n}명`);
    c.firstChild.append(toggle);
    page.append(c);
    // 주관식은 결과 화면에서 격자로, 숨긴 응답도 표시와 함께 보인다.
    const view = s.type === 'open' ? Object.assign({}, s, { config: Object.assign({}, s.config, { layout: 'grid' }) }) : s;
    Viz.draw(box, view, s.tally, { reveal: true });
  });
  if (r.qna) {
    const box = el('div', { class: 'res-viz theme-light' });
    page.append(card(-1, { type: 'qna', question: '청중 질문' }, box, `질문 ${r.qna.length}개`));
    Viz.qna(box, r.qna, 'all-qna', {});
  }
  if (r.board) {
    const box = el('div', { class: 'res-viz theme-light' });
    page.append(card(-2, { type: 'quiz', question: '퀴즈 순위' }, box, `${r.board.length}명`));
    Viz.board(box, r.board, 'board', {});
  }
})();
