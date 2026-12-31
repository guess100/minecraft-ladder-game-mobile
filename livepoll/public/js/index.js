'use strict';
(function () {
  const { $, el, api } = LP;
  const input = el('input', { class: 'code-input', type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '7', placeholder: '000000', 'aria-label': '참가 코드 6자리' });
  const msg = el('p', { class: 'error-text small' });
  const btn = el('button', { class: 'btn primary big block', type: 'submit', text: '참가하기' });
  const form = el('form', { class: 'stack' }, el('label', { class: 'field' }, '참가 코드', input), msg, btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = input.value.replace(/\D/g, '');
    if (code.length !== 6) { msg.textContent = '화면에 보이는 숫자 6자리를 입력해 주세요.'; return; }
    btn.disabled = true;
    try {
      await api('GET', '/api/play/' + code, undefined, { auth: false });
      location.href = '/j/' + code;
    } catch (err) {
      msg.textContent = err.message;
      btn.disabled = false;
    }
  });
  $('#root').append(el('main', { class: 'hero' },
    el('div', { class: 'brand', style: { fontSize: '1.6rem' } }, el('i'), '라이브폴'),
    el('div', { class: 'card stack' }, el('h1', { text: '발표에 참가하기' }), el('p', { class: 'muted', text: '발표 화면에 보이는 코드를 입력하세요. 가입이나 설치는 필요 없습니다.' }), form),
    el('a', { class: 'muted small', href: '/app', text: '발표자 로그인' })));
  input.focus();
})();
