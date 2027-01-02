'use strict';
// 발표자 로그인(/login)과 가입(/signup?invite=), 비밀번호 다시 정하기(/login?reset=). 왼쪽은 폼 하나, 오른쪽은 참가자가 코드를 넣는 자리.
// 잘못은 그 칸 바로 아래에 적고, 비밀번호 규칙은 틀리기 전에 보여 준다. 가입은 초대 링크로만 된다.
(function () {
  const { $, el, api, qs, brand, icon } = LP;
  const isSignup = location.pathname.startsWith('/signup');
  const invite = qs('invite') || '';
  const reset = !isSignup && qs('reset');
  const offline = '서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.';
  // 로그인한 뒤 돌아갈 곳(?next=). 주소는 누구나 지어 보낼 수 있으므로 이 사이트 안의 쪽으로만 보낸다.
  // 브라우저가 실제로 읽는 방식(new URL)으로 풀어 출처를 견준다. 역슬래시와 제어 문자는 브라우저마다 달리 읽으니 아예 받지 않는다.
  function nextPage() {
    const raw = qs('next') || '';
    if (!raw.startsWith('/') || /[\\\u0000-\u001f\u007f]/.test(raw)) return '/app';
    try {
      const u = new URL(raw, location.origin);
      return u.origin === location.origin && !/^\/(login|signup)/.test(u.pathname) ? u.href : '/app'; // 경로가 //로 시작해도 안전하게 전체 주소로 준다
    } catch (e) {
      return '/app';
    }
  }

  // 이름표 + 입력칸 + 도움말/잘못 한 줄
  function field(label, input, help) {
    const note = el('small', { id: input.id + '-note', text: help || '' });
    input.setAttribute('aria-describedby', note.id);
    const set = (text) => {
      note.textContent = text || help || '';
      note.classList.toggle('err', !!text);
      if (text) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    };
    input.addEventListener('input', () => input.hasAttribute('aria-invalid') && set(''));
    const box = input.type === 'password' ? el('span', { class: 'pw' }, input, eye(input)) : input;
    return { el: el('label', { class: 'field' }, el('span', { text: label }), box, note), input, set };
  }
  function eye(input) {
    const b = el('button', { class: 'icon-btn', type: 'button', 'aria-label': '비밀번호 보기', 'aria-pressed': 'false', onclick: () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      b.setAttribute('aria-pressed', String(show));
      b.setAttribute('aria-label', show ? '비밀번호 가리기' : '비밀번호 보기');
      b.replaceChildren(icon(show ? 'eyeOff' : 'eye', 20));
      input.focus();
    } }, icon('eye', 20));
    return b;
  }

  function loginForm() {
    const id = field('아이디', el('input', { class: 'input lg', id: 'f-id', type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' }));
    const pw = field('비밀번호', el('input', { class: 'input lg', id: 'f-pw', type: 'password', autocomplete: 'current-password' }));
    const err = el('p', { class: 'error-text form-err hidden', role: 'alert' });
    const btn = el('button', { class: 'btn primary lg', type: 'submit', text: '로그인' });
    const form = el('form', { class: 'door-form', novalidate: true },
      el('h1', { text: '발표자 로그인' }), el('p', { text: '발표 자료를 만들고 진행하려면 로그인해 주세요.' }),
      id.el, pw.el, err, btn,
      el('p', { class: 'door-alt', text: '계정이 없거나 비밀번호를 잊었다면 관리자에게 알려 주세요.' }),
      el('details', { class: 'door-more' }, el('summary', { text: '관리자이신가요?' }),
        el('p', null, el('b', { text: '처음 설치했다면 ' }), '서버를 처음 켤 때 관리자 계정이 하나 만들어져요. 아이디와 비밀번호는 서버를 설치한 분이 정했거나, 서버를 처음 켠 화면에 한 번 표시돼요. 그 계정으로 로그인한 다음 ‘관리’에서 다른 발표자를 초대해 주세요.'),
        el('p', null, el('b', { text: '비밀번호를 잊었다면 ' }), '서버를 설치한 분이 서버에서 다시 정할 수 있어요. 방법은 설치 안내서에 있어요.')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (btn.disabled) return;
      err.classList.add('hidden');
      id.set(id.input.value.trim() ? '' : '아이디를 넣어 주세요.');
      pw.set(pw.input.value ? '' : '비밀번호를 넣어 주세요.');
      const bad = [id, pw].find((f) => f.input.hasAttribute('aria-invalid'));
      if (bad) return bad.input.focus();
      btn.disabled = true;
      try {
        await api('POST', '/api/login', { login: id.input.value.trim(), password: pw.input.value }, { auth: false });
        location.href = nextPage();
      } catch (ex) {
        btn.disabled = false;
        if (ex.status === 401 || ex.status === 400) {
          pw.set(ex.message);
          pw.input.focus();
          pw.input.select();
        } else {
          err.textContent = ex.status ? ex.message : offline;
          err.classList.remove('hidden');
        }
      }
      return undefined;
    });
    setTimeout(() => id.input.focus(), 0);
    return form;
  }

  // 초대 링크 없이 가입 주소로 들어온 사람에게: 폼 대신 어떻게 하면 되는지
  const noInvite = (title, text) => el('div', { class: 'door-state' }, Avatars.face('19-3-5'),
    el('h1', { text: title }), el('p', { text }),
    el('a', { class: 'btn primary lg', href: '/login', text: '로그인하러 가기' }));

  // 비밀번호 다시 정하기: 누구의 계정인지 보여 주고 새 비밀번호 하나만 받는다
  const deadReset = () => noInvite('이 링크는 쓸 수 없어요', '이미 썼거나 하루가 지난 링크예요. 관리자에게 새 링크를 부탁해 주세요.');
  function resetPage() {
    const box = el('div', { class: 'door-state' }, LP.loading('링크를 확인하고 있어요'));
    api('GET', '/api/reset?reset=' + encodeURIComponent(reset), undefined, { auth: false }).then(
      (u) => box.replaceWith(resetForm(u)),
      (e) => box.replaceWith(e.status === 403 ? deadReset() : noInvite('링크를 확인하지 못했어요', e.status ? e.message : offline)),
    );
    return box;
  }
  function resetForm(u) {
    const pw = field('새 비밀번호', el('input', { class: 'input lg', id: 'f-pw', type: 'password', autocomplete: 'new-password', maxlength: '100' }), '8자 이상으로 정해 주세요');
    const err = el('p', { class: 'error-text form-err hidden', role: 'alert' });
    const btn = el('button', { class: 'btn primary lg', type: 'submit', text: '이 비밀번호로 로그인' });
    // 숨은 아이디 칸: 브라우저가 새 비밀번호를 어느 계정의 것으로 저장할지 안다
    const form = el('form', { class: 'door-form', novalidate: true },
      el('h1', { text: '새 비밀번호 정하기' }), el('p', null, el('b', { text: u.name }), ` 님의 계정이에요. 아이디는 ${u.login} 이에요.`),
      el('input', { class: 'hidden', type: 'text', autocomplete: 'username', value: u.login, readonly: true, tabindex: '-1', 'aria-hidden': 'true' }),
      pw.el, err, btn,
      el('p', { class: 'door-alt', text: '새로 정하면 로그인해 둔 다른 기기에서는 모두 나가요.' }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (btn.disabled) return;
      err.classList.add('hidden');
      pw.set(pw.input.value.length >= 8 ? '' : pw.input.value ? `8자 이상으로 정해 주세요. 지금은 ${pw.input.value.length}자예요.` : '새 비밀번호를 넣어 주세요.');
      if (pw.input.hasAttribute('aria-invalid')) return pw.input.focus();
      btn.disabled = true;
      try {
        await api('POST', '/api/reset', { reset, password: pw.input.value }, { auth: false });
        await api('POST', '/api/login', { login: u.login, password: pw.input.value }, { auth: false });
        location.href = '/app';
      } catch (ex) {
        btn.disabled = false;
        if (ex.status === 403) form.replaceWith(deadReset());
        else if (ex.status === 400) {
          pw.set(ex.message);
          pw.input.focus();
        } else {
          err.textContent = ex.status ? ex.message : offline;
          err.classList.remove('hidden');
        }
      }
      return undefined;
    });
    setTimeout(() => pw.input.focus(), 0);
    return form;
  }

  const deadInvite = () => noInvite('이 초대 링크는 쓸 수 없어요', '이미 다른 분이 가입했거나 7일이 지난 링크예요. 관리자에게 새 초대 링크를 받아 주세요.');
  // 링크가 살아 있는지 먼저 물어본다: 못 쓰는 링크인데 이름과 비밀번호까지 적게 하지 않는다.
  function signup() {
    if (!invite) return noInvite('초대 링크가 있어야 가입할 수 있어요', '관리자에게 초대 링크를 받아, 그 주소를 그대로 열어 주세요. 이미 계정이 있다면 로그인하면 돼요.');
    const box = el('div', { class: 'door-state' }, LP.loading('초대 링크를 확인하고 있어요'));
    api('GET', '/api/invite?invite=' + encodeURIComponent(invite), undefined, { auth: false }).then(
      (r) => box.replaceWith(signupForm(r.expiresAt)),
      (e) => box.replaceWith(e.status === 403 ? deadInvite() : signupForm()), // 물어보지 못했을 뿐이면 폼을 보여 준다(보낼 때 다시 확인한다)
    );
    return box;
  }

  function signupForm(until) {
    const d = until ? new Date(until) : null;
    const id = field('아이디', el('input', { class: 'input lg', id: 'f-id', type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', maxlength: '30' }), '영문 소문자와 숫자, 점(.) 밑줄(_) 하이픈(-)으로 3~30자');
    const name = field('이름', el('input', { class: 'input lg', id: 'f-name', type: 'text', autocomplete: 'name', maxlength: '30' }), '다른 발표자와 관리자에게 보이는 이름이에요');
    const pw = field('비밀번호', el('input', { class: 'input lg', id: 'f-pw', type: 'password', autocomplete: 'new-password', maxlength: '100' }), '8자 이상으로 정해 주세요');
    const err = el('p', { class: 'error-text form-err hidden', role: 'alert' });
    const btn = el('button', { class: 'btn primary lg', type: 'submit', text: '가입하기' });
    const form = el('form', { class: 'door-form', novalidate: true },
      el('h1', { text: '발표자 가입' }), el('p', { text: d ? `한 사람만 쓸 수 있는 초대예요. ${d.getMonth() + 1}월 ${d.getDate()}일까지 가입해 주세요.` : '초대 링크 하나로 한 사람만 가입할 수 있어요.' }),
      id.el, name.el, pw.el, err, btn,
      el('p', { class: 'door-alt' }, '이미 계정이 있나요? ', el('a', { href: '/login', text: '로그인' })));
    id.input.addEventListener('blur', () => {
      const v = id.input.value.trim();
      if (v && v !== v.toLowerCase()) id.input.value = v.toLowerCase();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (btn.disabled) return;
      err.classList.add('hidden');
      const login = id.input.value.trim().toLowerCase();
      id.input.value = login;
      id.set(!login ? '아이디를 넣어 주세요.' : /^[a-z0-9._-]{3,30}$/.test(login) ? '' : '영문 소문자와 숫자, 점(.) 밑줄(_) 하이픈(-)으로 3~30자로 적어 주세요.');
      name.set(name.input.value.trim() ? '' : '이름을 넣어 주세요.');
      pw.set(pw.input.value.length >= 8 ? '' : pw.input.value ? `8자 이상으로 정해 주세요. 지금은 ${pw.input.value.length}자예요.` : '비밀번호를 넣어 주세요.');
      const bad = [id, name, pw].find((f) => f.input.hasAttribute('aria-invalid'));
      if (bad) return bad.input.focus();
      btn.disabled = true;
      try {
        await api('POST', '/api/signup', { invite, login, name: name.input.value.trim(), password: pw.input.value }, { auth: false });
        await api('POST', '/api/login', { login, password: pw.input.value }, { auth: false });
        location.href = '/app';
      } catch (ex) {
        btn.disabled = false;
        if (ex.status === 403) {
          // 초대 링크가 이미 쓰였거나 기한이 지났다: 폼을 치우고 어떻게 하면 되는지 알려 준다
          form.replaceWith(deadInvite());
        } else if (ex.status === 409 || /아이디/.test(ex.message || '')) {
          id.set(ex.message);
          id.input.focus();
        } else if (/비밀번호/.test(ex.message || '')) {
          pw.set(ex.message);
          pw.input.focus();
        } else {
          err.textContent = ex.status ? ex.message : offline;
          err.classList.remove('hidden');
        }
      }
      return undefined;
    });
    setTimeout(() => id.input.focus(), 0);
    return form;
  }

  // 오른쪽: 참가자가 코드를 넣는 자리
  function joinSide() {
    const digitsOf = (text) => {
      const t = String(text).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
      const link = /\/j\/(\d{6})(?!\d)/.exec(t);
      return (link ? link[1] : t.replace(/\D/g, '')).slice(0, 6);
    };
    const pretty = (d) => (d.length > 3 ? d.slice(0, 3) + ' ' + d.slice(3) : d);
    const input = el('input', { class: 'code-input', type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '64', placeholder: '예: 751 259', 'aria-label': '참여 코드 여섯 자리', 'aria-describedby': 'code-msg' });
    const msg = el('p', { class: 'error-text', id: 'code-msg', role: 'alert' });
    const btn = el('button', { class: 'btn', type: 'submit' }, '참여하기', icon('right', 18));
    const say = (text) => {
      msg.textContent = text || '';
      if (text) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    };
    input.addEventListener('input', () => {
      const d = digitsOf(input.value);
      if (input.selectionStart === input.value.length || d.length === 6) input.value = pretty(d);
      say('');
    });
    const form = el('form', { class: 'join-box', novalidate: true },
      el('h2', { text: '참여하러 오셨나요?' }),
      el('p', { class: 'sub', text: '큰 화면에 보이는 여섯 자리 숫자를 넣어 주세요' }),
      el('div', { class: 'codebox' }, input, btn, msg));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = digitsOf(input.value);
      if (code.length !== 6) {
        say(code.length ? `여섯 자리를 모두 넣어 주세요. 지금은 ${code.length}자리예요.` : '여섯 자리 숫자를 넣어 주세요.');
        return input.focus();
      }
      try {
        await api('GET', '/api/play/' + code, undefined, { auth: false });
        location.href = '/j/' + code;
      } catch (ex) {
        say(ex.status ? ex.message : offline);
        input.focus();
        input.select();
      }
      return undefined;
    });
    return el('aside', { class: 'door-r', 'aria-label': '참가자' }, form,
      el('div', { class: 'crowd', 'aria-hidden': 'true' }, ['5-3-1', '27-5-1', '20-0-3', '17-4-1', '8-0-3'].map((c) => Avatars.face(c))));
  }

  $('#root').append(el('div', { class: 'door' },
    el('main', { class: 'door-l' }, brand('/'), isSignup ? signup() : reset ? resetPage() : loginForm()),
    joinSide()));
})();
