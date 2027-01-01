'use strict';
// 첫 화면: 참가 코드 입력
(function () {
  const { $, el, api, brand } = LP;
  const input = el('input', { class: 'code-input', type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '7', placeholder: '000 000', 'aria-label': '참가 코드 6자리' });
  const msg = el('p', { class: 'error-text' });
  const btn = el('button', { class: 'btn primary big block', type: 'submit', text: '참가하기' });
  input.addEventListener('input', () => {
    const d = input.value.replace(/\D/g, '').slice(0, 6);
    input.value = d.length > 3 ? d.slice(0, 3) + ' ' + d.slice(3) : d;
    msg.textContent = '';
  });
  const form = el('form', { class: 'stack' }, input, msg, btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = input.value.replace(/\D/g, '');
    if (code.length !== 6) {
      msg.textContent = '화면에 보이는 숫자 6자리를 입력해 주세요.';
      return;
    }
    btn.disabled = true;
    try {
      await api('GET', '/api/play/' + code, undefined, { auth: false });
      location.href = '/j/' + code;
    } catch (err) {
      msg.textContent = err.message;
      btn.disabled = false;
    }
  });
  $('#root').append(el('main', { class: 'hero' }, brand(),
    el('div', { class: 'hero-faces' }, ['0-0-1', '5-5-0', '18-4-2', '8-2-3', '21-3-1'].map((c) => Avatars.el(c))),
    el('div', { class: 'card stack' }, el('h1', { text: '발표에 참가하기' }), el('p', { class: 'muted', text: '발표 화면에 보이는 코드 6자리를 입력하세요. 가입이나 설치는 필요 없어요.' }), form),
    el('a', { class: 'muted small', href: '/app', text: '발표자 로그인' })));
  input.focus();
})();
