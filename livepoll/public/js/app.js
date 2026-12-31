'use strict';
// 내 발표 자료 목록, 진행 중인 발표, 지난 결과.
(async function () {
  const { $, el, clear, api, toast, fmtDate, fmtCode, topbar } = LP;
  const user = await LP.requireUser();
  const root = $('#root');
  const page = el('main', { class: 'page' });
  root.append(topbar(user), page);

  async function load() {
    const data = await api('GET', '/api/presentations');
    clear(page);
    const live = data.sessions.filter((s) => s.status === 'live');
    const ended = data.sessions.filter((s) => s.status !== 'live');

    if (live.length) {
      page.append(el('h2', { text: '진행 중인 발표', style: { marginTop: '0' } }), el('div', { class: 'list' }, live.map((s) => el('div', { class: 'item' },
        el('span', { class: 'badge live', text: '진행 중' }),
        el('div', { class: 'grow' }, el('div', { class: 'title', text: s.title }), el('div', { class: 'muted small', text: `코드 ${fmtCode(s.code)} · ${fmtDate(s.startedAt)} 시작 · 참가 ${s.joined}명` })),
        el('a', { class: 'btn primary', href: '/present?s=' + s.id, text: '발표 화면 열기' }),
        el('a', { class: 'btn', href: '/remote?s=' + s.id, text: '리모컨' })))));
    }

    page.append(el('div', { class: 'row', style: { marginTop: live.length ? '26px' : '0' } }, el('h1', { class: 'grow', text: '내 발표 자료' }),
      el('button', { class: 'btn primary', text: '+ 새 발표 자료', onclick: async () => {
        const r = await api('POST', '/api/presentations', { title: '' });
        location.href = '/edit?id=' + r.id;
      } })));
    const list = el('div', { class: 'list', style: { marginTop: '14px' } });
    if (!data.presentations.length) list.append(el('div', { class: 'card center muted', text: '아직 발표 자료가 없습니다. "새 발표 자료"를 눌러 시작하세요.' }));
    for (const p of data.presentations) {
      const runs = data.sessions.filter((s) => s.presentationId === p.id).length;
      list.append(el('div', { class: 'item' },
        el('div', { class: 'grow' }, el('a', { class: 'title', href: '/edit?id=' + p.id, text: p.title, style: { textDecoration: 'none', color: 'inherit' } }),
          el('div', { class: 'muted small', text: `슬라이드 ${p.slideCount}장 · ${fmtDate(p.updatedAt)} 수정 · 진행 ${runs}회` })),
        el('a', { class: 'btn', href: '/edit?id=' + p.id, text: '편집' }),
        el('button', { class: 'btn primary', text: '발표 시작', onclick: () => start(p.id) }),
        el('button', { class: 'btn ghost sm', text: '복제', onclick: async () => { await api('POST', `/api/presentations/${p.id}/duplicate`, {}); load(); } }),
        el('button', { class: 'btn ghost sm danger', text: '삭제', onclick: async () => {
          if (!confirm(`"${p.title}" 자료를 삭제할까요? 지난 진행 결과는 남습니다.`)) return;
          await api('DELETE', '/api/presentations/' + p.id);
          load();
        } })));
    }
    page.append(list);

    page.append(el('h2', { text: '지난 진행 결과' }));
    if (!ended.length) page.append(el('p', { class: 'muted', text: '종료된 진행이 없습니다.' }));
    else {
      page.append(el('div', { class: 'table-scroll' }, el('table', { class: 'simple' },
        el('thead', null, el('tr', null, ['제목', '시작', '종료', '참가', ''].map((h) => el('th', { text: h })))),
        el('tbody', null, ended.map((s) => el('tr', null,
          el('td', { text: s.title }), el('td', { class: 'nowrap', text: fmtDate(s.startedAt) }), el('td', { class: 'nowrap', text: fmtDate(s.endedAt) }), el('td', { text: s.joined + '명' }),
          el('td', { class: 'nowrap' }, el('a', { class: 'btn sm', href: '/results?s=' + s.id, text: '결과 보기' }))))))));
    }

    // 계정
    const oldPw = el('input', { type: 'password', autocomplete: 'current-password', placeholder: '현재 비밀번호' });
    const newPw = el('input', { type: 'password', autocomplete: 'new-password', placeholder: '새 비밀번호 (8자 이상)' });
    page.append(el('h2', { text: '계정' }), el('form', { class: 'card row wrap', onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api('POST', '/api/password', { old: oldPw.value, new: newPw.value });
        toast('비밀번호를 바꿨습니다. 다시 로그인해 주세요.');
        setTimeout(() => (location.href = '/login'), 1200);
      } catch (err) {
        toast(err.message, true);
      }
    } }, el('div', { class: 'grow', style: { minWidth: '180px' } }, oldPw), el('div', { class: 'grow', style: { minWidth: '180px' } }, newPw), el('button', { class: 'btn', type: 'submit', text: '비밀번호 변경' })));
  }

  async function start(id) {
    try {
      const r = await api('POST', `/api/presentations/${id}/sessions`, {});
      location.href = '/present?s=' + r.id;
    } catch (e) {
      toast(e.message, true);
    }
  }
  load().catch((e) => toast(e.message, true));
})();
