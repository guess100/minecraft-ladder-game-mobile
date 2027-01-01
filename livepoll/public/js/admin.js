'use strict';
// 관리자 화면: 사용자, 초대 링크, 진행 중인 회차, 보존 기간, 금칙어, 사용 기록.
(async function () {
  const { $, el, put, clear, api, toast, fmtDate, fmtCode, topbar, icon, confirmBox, copyText, modal } = LP;
  const user = await LP.requireUser();
  const page = el('main', { class: 'page' });
  $('#root').append(topbar(user), page);
  if (user.role !== 'admin') {
    put(page, el('div', { class: 'card empty' }, el('b', { text: '관리자만 볼 수 있습니다.' }), el('a', { class: 'btn', href: '/app', text: '내 발표 자료로' })));
    return;
  }
  const ACTIONS = {
    login: '로그인', 'login.fail': '로그인 실패', signup: '가입', 'invite.create': '초대 링크 발급', 'password.change': '비밀번호 변경',
    'session.start': '발표 시작', 'session.end': '발표 종료', 'session.end.admin': '관리자가 발표 종료', 'session.autoend': '방치된 발표 자동 종료',
    'session.export': '결과 내보내기', 'session.delete': '결과 삭제', 'presentation.delete': '발표 자료 삭제', 'retention.delete': '보존 기간 지난 결과 삭제',
    'user.update': '사용자 변경', 'settings.update': '설정 변경',
  };

  async function load() {
    const d = await api('GET', '/api/admin/overview');
    clear(page);
    put(page, el('div', { class: 'page-head' }, el('a', { class: 'icon-btn', href: '/app', 'aria-label': '목록으로' }, icon('arrowLeft')), el('h1', { text: '관리' })));

    // 진행 중
    put(page, el('div', { class: 'section-title', style: { marginTop: '8px' } }, '진행 중인 발표', el('span', { class: 'badge gray', text: `${d.live.length}건` })));
    if (!d.live.length) page.append(el('p', { class: 'muted', text: '지금 진행 중인 발표가 없습니다.' }));
    else page.append(el('div', { class: 'list' }, d.live.map((s) => el('div', { class: 'item' }, el('span', { class: 'badge live', text: '진행 중' }),
      el('div', { class: 'grow' }, el('div', { class: 'title', text: s.title }), el('div', { class: 'muted small', text: `${s.owner} · 코드 ${fmtCode(s.code)} · 접속 ${s.participants}명 · ${fmtDate(s.startedAt)} 시작` })),
      el('button', { class: 'btn sm danger', text: '종료시키기', onclick: async () => {
        if (!(await confirmBox('발표를 종료시킬까요?', `"${s.title}" 발표가 바로 끝납니다.`, '종료', true))) return;
        await api('POST', `/api/admin/sessions/${s.id}/end`, {});
        load();
      } })))));

    // 사용자
    put(page, el('div', { class: 'section-title' }, el('span', { class: 'grow' }, '발표자 계정 ', el('span', { class: 'badge gray', text: `${d.users.length}명` })),
      el('button', { class: 'btn primary', id: 'invite-btn', onclick: async () => {
        const r = await api('POST', '/api/admin/invites', {});
        const url = `${location.origin}/signup?invite=${r.token}`;
        const copied = await copyText(url);
        const input = el('input', { type: 'text', readonly: true, value: url, id: 'invite-url', onclick: (e) => e.target.select() });
        modal('초대 링크를 만들었습니다', [el('p', { class: 'muted', text: `${copied ? '주소를 복사했습니다. ' : ''}이 링크로 한 사람만 가입할 수 있고, 7일 뒤에는 쓸 수 없습니다.` }), input], [{ label: '닫기', kind: 'primary', value: true }]);
      } }, icon('link', 17), '초대 링크 만들기')));
    page.append(el('div', { class: 'table-scroll' }, el('table', { class: 'simple' },
      el('thead', null, el('tr', null, ['아이디', '이름', '역할', '가입', '상태', ''].map((h) => el('th', { text: h })))),
      el('tbody', null, d.users.map((u) => el('tr', null,
        el('td', null, el('b', { text: u.login })), el('td', { text: u.name }), el('td', { text: u.role === 'admin' ? '관리자' : '발표자' }), el('td', { class: 'nowrap muted', text: fmtDate(u.createdAt) }),
        el('td', null, u.disabled ? el('span', { class: 'badge gray', text: '사용 중지' }) : el('span', { class: 'badge', text: '사용 중' })),
        el('td', { class: 'nowrap', style: { textAlign: 'right' } }, u.id === user.id ? el('span', { class: 'muted small', text: '나' }) : [
          el('button', { class: 'btn sm', text: u.disabled ? '다시 허용' : '사용 중지', onclick: async () => { await api('PUT', '/api/admin/users/' + u.id, { disabled: !u.disabled }); load(); } }), ' ',
          el('button', { class: 'btn sm', text: u.role === 'admin' ? '발표자로' : '관리자로', onclick: async () => { await api('PUT', '/api/admin/users/' + u.id, { role: u.role === 'admin' ? 'presenter' : 'admin' }); load(); } })])))))));

    // 설정
    const days = el('input', { type: 'number', min: '1', max: '3650', value: String(d.settings.retentionDays) });
    const words = el('textarea', { placeholder: '한 줄에 하나씩' });
    words.value = (d.settings.bannedWords || []).join('\n');
    put(page, el('div', { class: 'section-title' }, '설정'), el('form', { class: 'card settings-form', onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api('PUT', '/api/admin/settings', { retentionDays: Number(days.value), bannedWords: words.value.split('\n').map((w) => w.trim()).filter(Boolean) });
        toast('설정을 저장했습니다.');
        load();
      } catch (err) {
        toast(err.message, true);
      }
    } },
      el('label', { class: 'field' }, '결과 보존 기간 (일)', days, el('small', { text: '종료된 발표의 응답과 결과는 이 기간이 지나면 자동으로 지워집니다.' })),
      el('label', { class: 'field' }, '금칙어', words, el('small', { text: '이 표현이 들어간 응답과 질문은 화면에서 자동으로 가려지고(결과 화면에서는 볼 수 있음), 이름으로는 쓸 수 없습니다. 띄어쓰기는 무시하고 비교합니다.' })),
      el('div', null, el('button', { class: 'btn primary', type: 'submit', text: '설정 저장' }))));

    // 기록
    put(page, el('div', { class: 'section-title' }, '사용 기록', el('span', { class: 'badge gray', text: '최근 200건' })), el('div', { class: 'table-scroll' }, el('table', { class: 'simple' },
      el('thead', null, el('tr', null, ['시각', '누가', '무엇을', '내용'].map((h) => el('th', { text: h })))),
      el('tbody', null, d.audit.map((a) => el('tr', null, el('td', { class: 'nowrap muted', text: fmtDate(a.at) }), el('td', { text: a.login || '–' }), el('td', { text: ACTIONS[a.action] || a.action }), el('td', { class: 'muted', text: a.detail || '' })))))));
  }
  load().catch((e) => toast(e.message, true));
})();
