'use strict';
// 관리(/admin): 발표자 계정과 초대 링크 · 진행 중인 발표 · 설정(보존 기간, 금칙어) · 사용 기록.
// 한 번에 한 묶음만 보인다(주소의 # 뒤: users | live | settings | log). 가장 중요한 버튼은 묶음마다 하나다.
// 되돌릴 수 없거나 남에게 영향을 주는 일(계정 중지, 역할 바꾸기, 발표 끝내기)은 늘 한 번 더 묻는다.
(async function () {
  const { $, $$, el, put, clear, api, toast, fmtDate, fmtCode, fmtNum, topbar, icon, confirmBox, copyText, modal, menu } = LP;
  const page = el('main', { class: 'page is-loading' }, LP.loading('불러오는 중이에요'));
  let bar = $('#root').appendChild(topbar(null));
  $('#root').append(page);
  const user = await LP.requireUser();
  bar.replaceWith((bar = topbar(user)));

  const done = () => {
    page.classList.remove('is-loading');
    clear(page);
  };
  if (user.role !== 'admin') {
    done();
    put(page, LP.emptyState({ code: '19-3-5', title: '관리자만 볼 수 있어요', text: '계정이나 설정을 바꿔야 하면 관리자에게 부탁해 주세요.', action: el('a', { class: 'btn primary', href: '/app', text: '내 발표 자료로 가기' }) }));
    return;
  }
  const ACTIONS = {
    login: '로그인', 'login.fail': '로그인 실패', signup: '가입', 'invite.create': '초대 링크 만들기', 'password.change': '비밀번호 바꾸기',
    'password.link': '비밀번호 링크 만들기', 'password.reset': '링크로 비밀번호를 다시 정함', 'password.server': '서버에서 비밀번호를 다시 정함',
    'session.start': '발표 시작', 'session.end': '발표 끝', 'session.end.admin': '관리자가 발표를 끝냄', 'session.autoend': '2주 동안 쓰지 않은 발표가 자동으로 끝남',
    'session.export': '결과 내려받기', 'session.delete': '결과 삭제', 'presentation.delete': '발표 자료 삭제', 'retention.delete': '보존 기간이 지난 결과 삭제',
    'user.update': '계정 바꾸기', 'settings.update': '설정 바꾸기',
  };
  const TABS = [['users', '발표자 계정'], ['live', '진행 중'], ['settings', '설정'], ['log', '사용 기록']];
  const tabOf = () => (TABS.some(([id]) => id === location.hash.slice(1)) ? location.hash.slice(1) : 'users');
  const fail = (e) => toast(e.message, true);
  let d = null;
  let logQ = '';
  const KINDS = { xlsx: '엑셀 파일', summary: '질문별 집계 CSV', raw: '응답 목록 CSV' };
  // 기록의 '내용'을 사람이 읽는 말로. 발표와 발표 자료는 제목만 보인다(detail에는 내부 번호가 들어 있다).
  // 계정 바꾸기는 "아이디 {"role":"admin"}" 꼴로 남는다
  function detailText(a) {
    if (/^(session|presentation)\./.test(a.action)) {
      const kind = a.action === 'session.export' && KINDS[String(a.detail || '').split(' ')[1]];
      return (a.title || (a.action.startsWith('session.') ? '지워진 발표' : '지워진 발표 자료')) + (kind ? ' · ' + kind : '');
    }
    const m = a.action === 'user.update' && /^(\S+) (\{.*\})$/.exec(a.detail || '');
    if (!m) return a.detail || '';
    try {
      const j = JSON.parse(m[2]);
      const what = [j.role === 'admin' ? '관리자로 바꿈' : j.role === 'presenter' ? '발표자로 바꿈' : '', j.disabled === true ? '사용 중지' : j.disabled === false ? '다시 쓰게 함' : ''].filter(Boolean).join(', ');
      return m[1] + (what ? ' · ' + what : '');
    } catch (e) {
      return a.detail;
    }
  }

  // 한 사람에게 보낼 링크(초대, 비밀번호): 만들자마자 복사해 두고 주소도 보여 준다
  async function linkDialog(title, url, { name, lead, hint }) {
    const copied = await copyText(url);
    const input = el('input', { class: 'input', type: 'text', readonly: true, value: url, id: 'invite-url', 'aria-label': name, onclick: (e) => e.target.select() });
    const copy = el('button', { class: 'btn', type: 'button', onclick: async () => toast((await copyText(url)) ? '링크를 복사했어요' : '복사하지 못했어요. 주소를 직접 골라 복사해 주세요.') }, icon('copy', 18), '링크 복사');
    modal(title, [
      el('p', { text: (copied ? '링크를 복사해 뒀어요. ' : '') + lead }),
      el('div', { class: 'invite-row' }, input, copy),
      el('p', { class: 'hint', text: hint }),
    ], [{ label: '닫기', value: true }]);
    setTimeout(() => input.select(), 0);
  }
  async function invite(btn) {
    btn.disabled = true;
    try {
      const r = await api('POST', '/api/admin/invites', {});
      await linkDialog('초대 링크를 만들었어요', `${location.origin}/signup?invite=${r.token}`, {
        name: '초대 링크',
        lead: '가입할 분에게 이 주소를 보내 주세요.',
        hint: '이 링크로는 한 사람만 가입할 수 있고, 7일이 지나면 쓸 수 없어요. 가입한 분은 발표자 계정으로 시작해요.',
      });
    } catch (e) {
      fail(e);
    }
    btn.disabled = false;
  }
  async function passwordLink(u) {
    try {
      const r = await api('POST', `/api/admin/users/${u.id}/reset`, {});
      await linkDialog(`${u.name} 님의 비밀번호 링크를 만들었어요`, `${location.origin}/login?reset=${r.token}`, {
        name: '비밀번호 링크',
        lead: `${u.name} 님에게만 이 주소를 보내 주세요. 열면 새 비밀번호를 정할 수 있어요.`,
        hint: '한 번만 쓸 수 있고 하루가 지나면 못 써요. 새로 정하기 전까지는 지금 비밀번호도 쓸 수 있어요.',
      });
    } catch (e) {
      fail(e);
    }
  }
  async function setUser(u, patch, title, text, okLabel, okToast) {
    if (!(await confirmBox(title, text, okLabel, true))) return;
    try {
      await api('PUT', '/api/admin/users/' + u.id, patch);
      await load();
      toast(okToast);
    } catch (e) {
      fail(e);
    }
  }
  const userMenu = (u) => (e) => menu(e.currentTarget, [
    u.disabled ? null : { label: '비밀번호 링크 만들기', icon: 'link', onclick: () => passwordLink(u) },
    u.role === 'admin'
      ? { label: '발표자로 바꾸기', icon: 'user', onclick: () => setUser(u, { role: 'presenter' }, `${u.name} 님을 발표자로 바꿀까요?`, '이 화면(관리)에 들어올 수 없게 돼요. 만든 발표 자료와 결과는 그대로예요.', '발표자로 바꾸기', '발표자로 바꿨어요') }
      : { label: '관리자로 바꾸기', icon: 'sliders', onclick: () => setUser(u, { role: 'admin' }, `${u.name} 님을 관리자로 바꿀까요?`, '계정을 초대·중지하고, 설정과 사용 기록을 볼 수 있게 돼요.', '관리자로 바꾸기', '관리자로 바꿨어요') },
    u.disabled
      ? { label: '다시 쓰게 하기', icon: 'unlock', onclick: () => setUser(u, { disabled: false }, `${u.name} 님이 다시 쓸 수 있게 할까요?`, '바로 로그인할 수 있게 돼요.', '다시 쓰게 하기', '다시 쓸 수 있게 했어요') }
      : { label: '사용 중지', icon: 'lock', danger: true, onclick: () => setUser(u, { disabled: true }, `${u.name} 님의 계정을 중지할까요?`, '지금 바로 로그아웃되고 다시 로그인할 수 없어요. 만든 발표 자료와 결과는 지워지지 않아요.', '사용 중지', '계정을 중지했어요') },
  ].filter(Boolean));

  function usersTab(sec) {
    put(sec, el('div', { class: 'sec-h' },
      el('div', null, el('h2', { text: `발표자 계정 ${fmtNum(d.users.length)}명` }), el('p', { text: '가입은 초대 링크로만 할 수 있어요.' })),
      el('button', { class: 'btn primary', id: 'invite-btn', type: 'button', onclick: (e) => invite(e.currentTarget) }, icon('link', 18), '초대 링크 만들기')),
      el('div', { class: 'rows people' }, d.users.map((u) => el('div', { class: 'rowx' + (u.disabled ? ' off' : '') },
        LP.userAvatar(u),
        el('div', { class: 'who' }, el('b', null, el('i', { text: u.name })), el('span', { text: u.login })),
        el('div', { class: 'col', text: u.role === 'admin' ? '관리자' : '발표자' }),
        el('div', { class: 'col date', text: fmtDate(u.createdAt).slice(0, 10) + ' 가입' }),
        el('div', { class: 'col state' }, u.disabled ? el('span', { class: 'badge bad', text: '사용 중지' }) : el('span', { class: 'badge good is-ok', text: '사용 중' })),
        el('div', { class: 'end' }, u.id === user.id ? el('span', { class: 'me', text: '나' }) : el('button', { class: 'icon-btn', type: 'button', 'aria-label': `${u.name} 계정 더 보기`, 'aria-haspopup': 'menu', onclick: userMenu(u) }, icon('more', 18)))))));
  }
  function liveTab(sec) {
    put(sec, el('div', { class: 'sec-h' }, el('div', null, el('h2', { text: `진행 중인 발표 ${fmtNum(d.live.length)}개` }), el('p', { text: '발표자가 끝내지 않은 발표예요. 2주 동안 아무도 손대지 않으면 자동으로 끝나요.' }))));
    if (!d.live.length) return sec.append(LP.emptyState({ code: '13-4-1', title: '지금 진행 중인 발표가 없어요', text: '누군가 발표를 시작하면 여기에 나타나요.' }));
    return sec.append(el('div', { class: 'rows' }, d.live.map((s) => el('div', { class: 'rowx' },
      el('div', { class: 'who' }, el('b', null, el('i', { text: s.title }), el('span', { class: 'badge live', text: '진행 중' })), el('span', { text: `${s.owner || '알 수 없음'} · 참여 코드 ${fmtCode(s.code)} · 접속 ${fmtNum(s.participants)}명 · ${fmtDate(s.startedAt)} 시작` })),
      el('div', { class: 'end' }, el('button', { class: 'btn sm quiet danger', type: 'button', text: '발표 끝내기', onclick: async () => {
        if (!(await confirmBox('이 발표를 끝낼까요?', `"${s.title}" 발표가 바로 끝나요. 접속한 ${fmtNum(s.participants)}명의 화면도 함께 끝나고, 되돌릴 수 없어요.`, '발표 끝내기', true))) return;
        try {
          await api('POST', `/api/admin/sessions/${s.id}/end`, {});
          await load();
          toast('발표를 끝냈어요');
        } catch (e) {
          await load().catch(() => {}); // 대개는 그사이 끝난 발표다: 까닭만 말하고 진행 중으로 남겨 두지 않는다
          fail(e);
        }
      } }))))));
  }
  // 설정에서 고치던 값. 사용 기록을 보고 와도 이어서 고칠 수 있게 여기에 둔다.
  // from = 고치기 시작할 때의 설정: 이것과 견주어 고친 항목만 보내고, 그사이 다른 창이 금칙어를 바꿨는지 서버가 가려내게 한다
  let draft = null;
  const wordsOf = (text) => text.split('\n').map((w) => w.trim()).filter(Boolean);
  function settingsTab(sec) {
    let from = draft ? draft.from : d.settings;
    const days = el('input', { class: 'input', type: 'number', min: '1', max: '3650', inputmode: 'numeric', value: draft ? draft.days : String(from.retentionDays), 'aria-label': '결과 보존 기간(일)' });
    const words = el('textarea', { class: 'input', rows: '6', placeholder: '한 줄에 하나씩 적어 주세요' });
    words.value = draft ? draft.words : from.bannedWords.join('\n');
    const keep = () => { draft = { from, days: days.value, words: words.value }; };
    const err = el('p', { class: 'error-text hidden', role: 'alert' });
    const say = (text) => {
      err.textContent = text;
      err.classList.toggle('hidden', !text);
    };
    let theirs = null; // 그사이 다른 창에서 저장한 금칙어 목록
    const merge = el('button', { class: 'btn sm hidden', type: 'button', text: '지금 목록 불러오기', onclick: () => {
      // 그쪽에서 바꾼 목록에 여기서 넣고 뺀 것을 얹는다: 어느 쪽 일도 다시 하지 않게
      const was = from.bannedWords;
      const mine = wordsOf(words.value);
      words.value = [...theirs.filter((w) => mine.includes(w) || !was.includes(w)), ...mine.filter((w) => !was.includes(w) && !theirs.includes(w))].join('\n');
      from = { ...from, bannedWords: theirs };
      keep();
      say('');
      merge.classList.add('hidden');
      words.focus();
      toast('지금 목록에 여기서 고친 것을 더했어요. 확인하고 저장해 주세요');
    } });
    const save = el('button', { class: 'btn primary', type: 'submit', text: '저장' });
    // 저장하는 동안 친 글은 저장한 값으로 덮이므로 잠깐 막아 둔다
    const busy = (on) => {
      save.disabled = on;
      days.readOnly = on;
      words.readOnly = on;
    };
    put(sec, el('div', { class: 'sec-h' }, el('div', null, el('h2', { text: '설정' }), el('p', { text: '모든 발표자에게 똑같이 적용돼요.' }))),
      el('form', { class: 'adm-form', novalidate: true, oninput: keep, onsubmit: async (e) => {
        e.preventDefault();
        const n = Number(days.value);
        say('');
        merge.classList.add('hidden');
        days.removeAttribute('aria-invalid');
        if (!Number.isFinite(n) || n < 1 || n > 3650) {
          days.setAttribute('aria-invalid', 'true');
          say('보존 기간은 1일에서 3,650일 사이로 적어 주세요.');
          return days.focus();
        }
        // 손대지 않은 항목은 보내지 않는다: 그사이 다른 창에서 바꾼 값을 이 창의 옛 값으로 되돌리지 않게
        const patch = {};
        const list = wordsOf(words.value);
        if (n !== from.retentionDays) patch.retentionDays = n;
        if (list.join('\n') !== from.bannedWords.join('\n')) Object.assign(patch, { bannedWords: list, wordsWere: from.bannedWords });
        busy(true);
        try {
          // 줄이는 것인지는 이 쪽을 연 때가 아니라 지금 서버에 있는 값과 견준다
          const now = patch.retentionDays ? (await api('GET', '/api/admin/overview')).settings.retentionDays : n;
          if (n < now && !(await confirmBox(`결과를 ${fmtNum(n)}일만 남길까요?`, `지금은 ${fmtNum(now)}일 동안 남겨요. 저장하면 끝난 지 ${fmtNum(n)}일이 넘은 결과가 하루 안에 모두 지워지고, 되돌릴 수 없어요.`, '줄이고 저장', true))) {
            busy(false);
            return days.focus();
          }
          if (Object.keys(patch).length) await api('PUT', '/api/admin/settings', patch);
          d = await api('GET', '/api/admin/overview');
          sum.textContent = sumText();
          draft = null;
          from = d.settings;
          days.value = String(from.retentionDays);
          words.value = from.bannedWords.join('\n');
          toast('설정을 저장했어요');
        } catch (ex) {
          say(ex.message);
          if (ex.data && ex.data.conflict) {
            theirs = ex.data.bannedWords;
            merge.classList.remove('hidden');
          }
        }
        busy(false);
        return undefined;
      } },
        el('div', { class: 'field' }, el('span', { text: '결과 보존 기간' }), el('div', { class: 'unit' }, days, '일'), el('small', { text: '끝난 발표의 응답과 결과는 이 기간이 지나면 자동으로 지워져요.' })),
        el('label', { class: 'field' }, el('span', { text: '금칙어' }), words, el('small', { text: '이 표현이 들어간 응답과 질문은 큰 화면에서 자동으로 가려져요(결과 화면에서는 볼 수 있어요). 참가자 이름으로도 쓸 수 없어요. 띄어쓰기는 무시하고 비교해요.' })),
        err, merge, save));
  }
  function logTab(sec) {
    const body = el('tbody');
    const none = el('div', { class: 'no-match hidden' }, el('b', { text: '찾는 기록이 없어요' }), '다른 낱말로 찾아보거나 찾기 칸을 비워 주세요.');
    const draw = () => {
      const q = logQ.trim().toLowerCase();
      const rows = d.audit.filter((a) => !q || [a.login, ACTIONS[a.action] || a.action, detailText(a)].some((t) => String(t || '').toLowerCase().includes(q)));
      clear(body);
      for (const a of rows) body.append(el('tr', null, el('td', { class: 't', text: fmtDate(a.at) }), el('td', { class: 'w', text: a.login || '–' }), el('td', { class: 'a', text: ACTIONS[a.action] || a.action }), el('td', { class: 'd', text: detailText(a) })));
      none.classList.toggle('hidden', rows.length > 0);
    };
    const glass = icon('search', 18);
    put(sec, el('div', { class: 'sec-h' }, el('div', null, el('h2', { text: '사용 기록' }), el('p', { text: '최근 200건까지 보여요. 누가 언제 무엇을 했는지 남아요.' })),
      el('div', { class: 'search' }, glass, el('input', { class: 'input', type: 'search', placeholder: '아이디나 발표 제목으로 찾기', 'aria-label': '사용 기록 찾기', value: logQ, autocomplete: 'off', oninput: (e) => { logQ = e.target.value; draw(); } }))),
      el('table', { class: 'log' }, el('thead', null, el('tr', null, ['시각', '누가', '무엇을', '내용'].map((h) => el('th', { scope: 'col', text: h })))), body), none);
    draw();
  }

  const sumText = () => `발표자 ${fmtNum(d.users.length)}명 · 진행 중인 발표 ${fmtNum(d.live.length)}개 · 결과 보존 ${fmtNum(d.settings.retentionDays)}일`;
  const sum = el('p');
  function render() {
    sum.textContent = sumText();
    const tab = tabOf();
    $$('.menu').forEach((m) => m.remove());
    done();
    const sec = el('section', { class: 'adm-sec' });
    put(page,
      el('div', { class: 'hd' }, el('div', null, el('h1', { text: '관리' }), sum)),
      el('div', { class: 'seg adm-tabs', role: 'tablist', 'aria-label': '관리 메뉴' }, TABS.map(([id, label]) =>
        el('a', { href: '#' + id, role: 'tab', 'aria-selected': String(id === tab), class: id === tab ? 'on' : '' }, label, id === 'live' && d.live.length ? el('span', { class: 'n', text: String(d.live.length) }) : null))),
      sec);
    ({ users: usersTab, live: liveTab, settings: settingsTab, log: logTab })[tab](sec);
  }
  async function load() {
    d = await api('GET', '/api/admin/overview');
    render();
  }
  window.addEventListener('hashchange', () => d && render());
  load().catch((e) => {
    done();
    put(page, LP.emptyState({ code: '19-3-5', title: '불러오지 못했어요', text: e.message, action: el('button', { class: 'btn', type: 'button', text: '다시 불러오기', onclick: () => location.reload() }) }));
  });
})();
