'use strict';
// 첫 화면(/): QR 없이 온 참가자가 참여 코드를 넣는 곳. 발표자는 옆(좁은 화면에서는 맨 아래)에서 로그인으로 간다.
// 이 쪽은 휴대폰에서 가장 먼저 열리므로 공통 스크립트와 캐릭터만 읽는다.
(function () {
  const { $, el, api, brand, icon } = LP;
  // 붙여 넣은 글에서 코드를 꺼낸다: 띄어쓰기·하이픈·전각 숫자·"코드: 123 456"·참여 주소(/j/123456) 모두 받는다.
  const digitsOf = (text) => {
    const t = String(text).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    const link = /\/j\/(\d{6})(?!\d)/.exec(t);
    return (link ? link[1] : t.replace(/\D/g, '')).slice(0, 6);
  };
  const pretty = (d) => (d.length > 3 ? d.slice(0, 3) + ' ' + d.slice(3) : d);

  const input = el('input', { class: 'code-input', id: 'code', type: 'text', inputmode: 'numeric', pattern: '[0-9 ]*', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', maxlength: '64', placeholder: '000 000', 'aria-label': '참여 코드 여섯 자리', 'aria-describedby': 'code-msg' });
  const msg = el('p', { class: 'error-text', id: 'code-msg', role: 'alert' });
  const btn = el('button', { class: 'btn primary lg', type: 'submit' }, '참여하기', icon('right', 20));
  const say = (text) => {
    msg.textContent = text || '';
    if (text) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  };
  input.addEventListener('input', (e) => {
    // 글자 사이에 커서를 두고 고치는 중이 아니면 "123 456" 모양으로 다듬는다
    const atEnd = input.selectionStart === input.value.length;
    const d = digitsOf(input.value);
    if (atEnd || d.length === 6) input.value = pretty(d);
    say('');
    // 여섯 자리가 다 차면 버튼을 찾지 않아도 바로 들어간다. 지우거나 고치는 중에는 기다린다.
    if (d.length === 6 && d !== last && atEnd && !/^delete/.test(e.inputType || '')) form.requestSubmit ? form.requestSubmit() : btn.click();
    last = d;
  });
  let busy = false;
  let last = '';
  const form = el('form', { class: 'join-box', novalidate: true },
    el('h1', { text: '참여 코드를 넣어 주세요' }),
    el('p', { class: 'sub', text: '큰 화면에 보이는 여섯 자리 숫자예요' }),
    el('div', { class: 'codebox' }, input, btn, msg),
    el('p', { class: 'tip', text: '가입이나 설치 없이 바로 들어가요.' }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const code = digitsOf(input.value);
    input.value = pretty(code);
    if (code.length !== 6) {
      say(code.length ? `여섯 자리를 모두 넣어 주세요. 지금은 ${code.length}자리예요.` : '큰 화면에 보이는 여섯 자리 숫자를 넣어 주세요.');
      input.focus();
      return;
    }
    busy = true;
    btn.setAttribute('aria-disabled', 'true');
    btn.firstChild.textContent = '들어가는 중';
    try {
      await api('GET', '/api/play/' + code, undefined, { auth: false });
      location.href = '/j/' + code;
    } catch (err) {
      busy = false;
      btn.removeAttribute('aria-disabled');
      btn.firstChild.textContent = '참여하기';
      const ended = err.data && err.data.ended;
      say(ended ? `‘${err.data.title}’ 발표는 이미 끝났어요.` : err.status ? err.message : '서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.');
      if (!LP.reducedMotion() && input.animate) input.animate([{ transform: 'none' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }], { duration: 320 });
      input.focus();
      input.select();
    }
  });

  $('#root').append(el('div', { class: 'door door-join' },
    el('main', { class: 'door-r' }, brand(), form,
      el('div', { class: 'crowd', 'aria-hidden': 'true' }, ['5-3-1', '27-5-1', '20-0-3', '17-4-1', '8-0-3'].map((c) => Avatars.face(c)))),
    el('aside', { class: 'door-l host-side', 'aria-label': '발표자' },
      el('div', { class: 'host-box' }, Avatars.face('13-5-1'),
        el('h2', { text: '발표하러 오셨나요?' }),
        el('p', { text: '질문을 만들고, 모두의 답을 큰 화면에 바로 띄워요.' }),
        el('a', { class: 'btn', href: '/app' }, '발표자 로그인', icon('right', 18)),
        el('p', { class: 'door-note' }, '사내 PC에서 잘 되는지 궁금하다면 ', el('a', { href: '/check', text: '접속 시험' }), '을 해 보세요.')))));
  // 손가락 기기에서는 자판이 화면을 가리지 않게 자동으로 초점을 주지 않는다
  if (!window.matchMedia || !window.matchMedia('(pointer: coarse)').matches) input.focus();
})();
