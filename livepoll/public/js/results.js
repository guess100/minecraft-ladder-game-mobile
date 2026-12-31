'use strict';
// 진행 결과 보기와 내보내기.
(async function () {
  const { $, el, api, toast, qs, fmtDate, TYPE_NAMES, topbar } = LP;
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
    page.append(el('p', { class: 'error-text', text: e.message }), el('a', { class: 'btn', href: '/app', text: '목록으로' }));
    return;
  }
  document.title = `${r.title} 결과 - 라이브폴`;
  const protect = el('input', { type: 'checkbox', checked: true });
  const exportUrl = (kind) => `/api/sessions/${sid}/export?kind=${kind}&protect=${protect.checked ? 1 : 0}`;
  const rawLink = el('a', { class: 'btn', text: '응답 목록 내려받기 (CSV)', href: exportUrl('raw') });
  protect.addEventListener('change', () => (rawLink.href = exportUrl('raw')));

  page.append(
    el('div', { class: 'row wrap' },
      el('h1', { class: 'grow', text: r.title }),
      r.status === 'live' ? el('span', { class: 'badge live', text: '진행 중' }) : el('span', { class: 'badge gray', text: '종료' })),
    el('p', { class: 'muted', text: `${fmtDate(r.startedAt)} 시작${r.endedAt ? ' · ' + fmtDate(r.endedAt) + ' 종료' : ''} · 참가 기기 ${r.joined}대` }),
    el('div', { class: 'card stack', style: { marginTop: '14px' } },
      el('div', { class: 'row wrap' }, rawLink, el('a', { class: 'btn', text: '집계 내려받기 (CSV)', href: exportUrl('summary') }),
        r.status === 'live' ? el('a', { class: 'btn primary', href: '/present?s=' + sid, text: '발표 화면으로' }) : null,
        el('div', { class: 'grow' }),
        el('button', { class: 'btn danger', text: '이 결과 삭제', onclick: async () => {
          if (!confirm('이 진행의 응답과 결과를 모두 삭제할까요? 되돌릴 수 없습니다.')) return;
          try {
            await api('DELETE', '/api/sessions/' + sid);
            location.href = '/app';
          } catch (e) {
            toast(e.message, true);
          }
        } })),
      el('label', { class: 'check' }, protect, el('span', { text: '참가자가 5명 미만이면 주관식·단어·질문 내용을 응답 목록에서 빼기 (누가 썼는지 짐작되는 것을 막습니다)' }))));

  r.slides.forEach((s, i) => {
    const box = el('div', { style: { fontSize: '16px' } });
    if (s.type === 'wordcloud') box.style.height = '300px';
    const card = el('div', { class: 'card stack', style: { marginTop: '14px' } },
      el('div', { class: 'row wrap' }, el('span', { class: 'badge', text: `${i + 1}. ${TYPE_NAMES[s.type]}` }),
        s.tally ? el('span', { class: 'muted small', text: `응답 ${s.tally.n}명` }) : null,
        s.qna ? el('span', { class: 'muted small', text: `질문 ${s.qna.length}개` }) : null),
      s.question ? el('h2', { text: s.question, style: { margin: '0' } }) : null, box);
    page.append(card);
    if (s.type === 'qna') Viz.qna(box, s.qna, s.id, { onItem(extra, q) {
      if (q.status === 'hidden') extra.append(el('span', { class: 'badge gray', text: '숨김' }));
      if (q.status === 'pending') extra.append(el('span', { class: 'badge warn', text: '승인 안 됨' }));
      if (q.status === 'answered') extra.append(el('span', { class: 'badge gray', text: '답변 완료' }));
    } });
    else Viz.draw(box, s, s.tally);
  });
  if (r.board) {
    const box = el('div', { style: { fontSize: '16px' } });
    page.append(el('div', { class: 'card stack', style: { marginTop: '14px' } }, el('h2', { text: '퀴즈 순위', style: { margin: '0' } }), box));
    Viz.board(box, r.board, 'board');
  }
})();
