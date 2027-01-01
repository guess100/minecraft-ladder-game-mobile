'use strict';
// 내 발표 자료 목록, 진행 중인 발표, 지난 결과.
(async function () {
  const { $, el, put, clear, api, toast, fmtDate, fmtAgo, fmtCode, topbar, icon, modal, confirmBox, menu, typeTile, TYPES } = LP;
  const user = await LP.requireUser();
  const root = $('#root');
  const page = el('main', { class: 'page' });
  root.append(topbar(user), page);

  // 카드에 보이는 작은 미리보기: 첫 슬라이드의 질문과 유형별 그림
  const thumb = (p) => (p.first ? LP.mini(p.first, p.title) : el('div', { class: 'mini' }));

  async function create(body) {
    try {
      const r = await api('POST', '/api/presentations', body || { title: '' });
      location.href = '/edit?id=' + r.id;
    } catch (e) {
      toast(e.message, true);
    }
  }
  function pickTemplate() {
    const grid = el('div', { class: 'tpl-grid' }, window.LP_TEMPLATES.map((t) => el('button', { class: 'tpl', onclick: () => create({ title: t.name, settings: t.settings, slides: t.slides }) },
      el('div', { class: 'tiles' }, t.slides.map((s) => typeTile(s.type, 15))), el('b', { text: t.name }), el('p', { text: t.desc }), el('span', { class: 'tiny muted', text: `슬라이드 ${t.slides.length}장` }))));
    modal('템플릿으로 시작하기', [el('p', { class: 'muted', text: '고르면 같은 내용의 새 발표 자료가 만들어집니다. 질문과 보기는 자유롭게 고칠 수 있어요.' }), grid], [], { wide: true });
  }
  async function start(id) {
    try {
      const r = await api('POST', `/api/presentations/${id}/sessions`, {});
      location.href = '/present?s=' + r.id;
    } catch (e) {
      modal('아직 발표를 시작할 수 없어요', el('p', { class: 'error-text', text: e.message }), [{ label: '편집하러 가기', kind: 'primary', value: true }]).then((go) => go && (location.href = '/edit?id=' + id));
    }
  }

  async function load() {
    const data = await api('GET', '/api/presentations');
    clear(page);
    const live = data.sessions.filter((s) => s.status === 'live');
    const ended = data.sessions.filter((s) => s.status !== 'live');

    if (live.length) {
      put(page, el('div', { class: 'section-title', style: { marginTop: '0' } }, '지금 진행 중'), el('div', { class: 'list' }, live.map((s) => el('div', { class: 'item' },
        el('span', { class: 'badge live', text: '진행 중' }),
        el('div', { class: 'grow' }, el('div', { class: 'title', text: s.title }), el('div', { class: 'muted small', text: `코드 ${fmtCode(s.code)} · ${fmtAgo(s.startedAt)} 시작 · 참가 ${s.joined}명` })),
        el('a', { class: 'btn primary', href: '/present?s=' + s.id }, icon('play', 16), '발표 화면 열기'),
        el('a', { class: 'btn', href: '/remote?s=' + s.id }, icon('phone', 16), '리모컨')))),
      el('div', { style: { height: '28px' } }));
    }

    put(page, el('div', { class: 'page-head' }, el('h1', { text: '내 발표 자료' }),
      el('button', { class: 'btn', onclick: pickTemplate }, icon('sparkle', 18), '템플릿으로 시작'),
      el('button', { class: 'btn primary', id: 'new-deck', onclick: () => create() }, icon('plus', 18), '새 발표 자료')));

    const grid = el('div', { class: 'deck-grid' });
    grid.append(el('button', { class: 'deck new', onclick: () => create() }, el('span', { class: 'plus' }, icon('plus', 26)), '새 발표 자료 만들기'));
    for (const p of data.presentations) {
      const runs = data.sessions.filter((s) => s.presentationId === p.id).length;
      grid.append(el('div', { class: 'deck' },
        el('a', { class: 'deck-thumb theme-' + (p.theme || 'light'), href: '/edit?id=' + p.id, style: { background: 'var(--stage-bg)', color: 'var(--stage-ink)' }, 'aria-label': p.title + ' 편집' }, thumb(p)),
        el('div', { class: 'deck-body' }, el('a', { class: 'deck-title', href: '/edit?id=' + p.id, text: p.title }),
          el('div', { class: 'muted tiny', text: `슬라이드 ${p.slideCount}장 · ${fmtAgo(p.updatedAt)} 수정${runs ? ` · 진행 ${runs}회` : ''}` })),
        el('div', { class: 'deck-actions' },
          el('button', { class: 'btn primary sm grow', onclick: () => start(p.id) }, icon('play', 14), '발표 시작'),
          el('a', { class: 'btn sm', href: '/edit?id=' + p.id, text: '편집' }),
          el('button', { class: 'icon-btn sm', 'aria-label': '더 보기', onclick: (e) => menu(e.currentTarget, [
            { label: '복제', icon: 'copy', onclick: async () => { await api('POST', `/api/presentations/${p.id}/duplicate`, {}); load(); } },
            { label: '삭제', icon: 'trash', danger: true, onclick: async () => {
              if (!(await confirmBox('발표 자료를 삭제할까요?', `"${p.title}" 자료를 삭제합니다. 지난 진행 결과는 남습니다.`, '삭제', true))) return;
              await api('DELETE', '/api/presentations/' + p.id);
              load();
            } },
          ]) }, icon('more', 18)))));
    }
    page.append(grid);

    page.append(el('div', { class: 'section-title' }, '지난 진행 결과'));
    if (!ended.length) page.append(el('div', { class: 'card empty' }, Avatars.el('13-4-1'), el('b', { text: '아직 끝난 발표가 없어요' }), el('span', { text: '발표를 마치면 결과가 여기에 쌓입니다.' })));
    else {
      page.append(el('div', { class: 'table-scroll' }, el('table', { class: 'simple' },
        el('thead', null, el('tr', null, ['제목', '진행한 날', '참가', ''].map((h) => el('th', { text: h })))),
        el('tbody', null, ended.map((s) => el('tr', null,
          el('td', null, el('b', { text: s.title })), el('td', { class: 'nowrap muted', text: fmtDate(s.startedAt) }), el('td', { text: s.joined + '명' }),
          el('td', { class: 'nowrap', style: { textAlign: 'right' } }, el('a', { class: 'btn sm', href: '/results?s=' + s.id, text: '결과 보기' }))))))));
    }

    // 계정
    const oldPw = el('input', { type: 'password', autocomplete: 'current-password', placeholder: '현재 비밀번호' });
    const newPw = el('input', { type: 'password', autocomplete: 'new-password', placeholder: '새 비밀번호 (8자 이상)' });
    page.append(el('div', { class: 'section-title' }, '계정'), el('form', { class: 'card row wrap', onsubmit: async (e) => {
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
  load().catch((e) => toast(e.message, true));
})();
