'use strict';
(function () {
  const { $, el, api, qs } = LP;
  const isSignup = location.pathname.startsWith('/signup');
  const login = el('input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', required: true });
  const name = el('input', { type: 'text', autocomplete: 'name', maxlength: '30', required: true });
  const pw = el('input', { type: 'password', autocomplete: isSignup ? 'new-password' : 'current-password', required: true });
  const msg = el('p', { class: 'error-text small' });
  const btn = el('button', { class: 'btn primary big block', type: 'submit', text: isSignup ? '가입하기' : '로그인' });
  const form = el('form', { class: 'stack' },
    el('label', { class: 'field' }, '아이디', login),
    isSignup ? el('label', { class: 'field' }, '이름', name) : null,
    el('label', { class: 'field' }, isSignup ? '비밀번호 (8자 이상)' : '비밀번호', pw), msg, btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    msg.textContent = '';
    try {
      if (isSignup) await api('POST', '/api/signup', { invite: qs('invite'), login: login.value, name: name.value, password: pw.value }, { auth: false });
      await api('POST', '/api/login', { login: login.value, password: pw.value }, { auth: false });
      const next = qs('next');
      location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : '/app';
    } catch (err) {
      msg.textContent = err.message;
      btn.disabled = false;
    }
  });
  $('#root').append(el('main', { class: 'hero' },
    el('div', { class: 'brand', style: { fontSize: '1.6rem' } }, el('i'), '라이브폴'),
    el('div', { class: 'card stack' }, el('h1', { text: isSignup ? '발표자 가입' : '발표자 로그인' }),
      isSignup ? el('p', { class: 'muted small', text: '초대 링크로만 가입할 수 있습니다.' }) : null, form),
    el('a', { class: 'muted small', href: '/', text: '참가 코드 입력하러 가기' })));
  login.focus();
})();
