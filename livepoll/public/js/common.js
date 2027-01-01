'use strict';
// 모든 화면이 함께 쓰는 도우미. 사용자 입력은 항상 textContent로만 넣는다.
(function (g) {
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'style') Object.assign(e.style, v);
        else if (k === 'data') Object.assign(e.dataset, v);
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else if (k === 'value') e.value = v;
        else if (k === 'checked' || k === 'disabled' || k === 'selected') e[k] = !!v;
        else e.setAttribute(k, v === true ? '' : v);
      }
    }
    put(e, kids);
    return e;
  }
  // 배열·null이 섞여 있어도 안전하게 자식으로 붙인다.
  function put(parent, ...kids) {
    for (const kid of kids.flat(Infinity)) {
      if (kid === null || kid === undefined || kid === false) continue;
      parent.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return parent;
  }
  const clear = (node) => {
    while (node.firstChild) node.removeChild(node.firstChild);
    return node;
  };

  async function api(method, url, body, opts) {
    const o = opts || {};
    const headers = Object.assign({}, o.headers);
    let payload;
    if (o.raw) payload = body;
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin', cache: 'no-store' });
    if (res.status === 204) return null;
    let data = null;
    try {
      data = await res.json();
    } catch (e) { /* 내용 없음 */ }
    if (!res.ok) {
      if (res.status === 401 && o.auth !== false && !location.pathname.startsWith('/login')) {
        location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search);
        return new Promise(() => {});
      }
      const err = new Error((data && data.error) || '요청을 처리하지 못했습니다.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  // ---------- 아이콘 (직접 그린 선 아이콘, 24x24) ----------
  const ICONS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    left: '<path d="M15 6l-6 6 6 6"/>',
    right: '<path d="M9 6l6 6-6 6"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    up: '<path d="M6 15l6-6 6 6"/>',
    arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    play: '<path d="M8 5.2v13.6a.6.6 0 00.9.5l11-6.8a.6.6 0 000-1L8.9 4.7a.6.6 0 00-.9.5z" fill="currentColor" stroke="none"/>',
    trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A2.5 2.5 0 017.5 4H15"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M3.5 3.5l17 17M10.2 6A9 9 0 0112 5.8c6 0 9.5 6.2 9.5 6.2a17 17 0 01-3 3.7M6.6 7.7A16 16 0 002.5 12S6 18.2 12 18.2a9 9 0 003.8-.8M9.9 9.9a3 3 0 004.2 4.2"/>',
    lock: '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8 11V8a4 4 0 018 0v3"/>',
    unlock: '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8 11V8a4 4 0 017.6-1.7"/>',
    timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 2M9.5 2.8h5"/>',
    qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5zM20 14v.01M14 20v.01"/>',
    expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14h8"/>',
    users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.5c0-3.2 2.7-5.5 6-5.5s6 2.3 6 5.5M16 5.6a3.2 3.2 0 010 5.8M17.5 14.2c2 .6 3.5 2.4 3.5 5.3"/>',
    user: '<circle cx="12" cy="8.5" r="3.6"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/>',
    chat: '<path d="M4.5 5h15a1 1 0 011 1v9.5a1 1 0 01-1 1H10l-4.5 3.5v-3.5h-1a1 1 0 01-1-1V6a1 1 0 011-1z"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 114 2c-.9.6-1.6 1.1-1.6 2.3M12 16.9h.01"/>',
    sliders: '<path d="M4 7h8.5M17.5 7H20M4 17h2.5M11.5 17H20"/><circle cx="15" cy="7" r="2.3"/><circle cx="9" cy="17" r="2.3"/>',
    more: '<path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="3"/>',
    download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14"/>',
    image: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 16l5-5 4 4 2.5-2.5 5.5 5"/><circle cx="9" cy="9.5" r="1.4"/>',
    grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="2.6"/>',
    logout: '<path d="M14 4h4a1 1 0 011 1v14a1 1 0 01-1 1h-4M10 8l-4 4 4 4M6 12h10"/>',
    reset: '<path d="M4.5 12a7.5 7.5 0 0112.9-5.2L19.5 9M19.5 4.5V9H15"/><path d="M19.5 12a7.5 7.5 0 01-12.9 5.2L4.5 15M4.5 19.5V15H9"/>',
    star: '<path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" fill="currentColor"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18h2"/>',
    dice: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8.5 8.5h.01M15.5 15.5h.01M12 12h.01M15.5 8.5h.01M8.5 15.5h.01" stroke-width="2.6"/>',
    sparkle: '<path d="M12 3.5l1.8 5.2 5.2 1.8-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8zM18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
    palette: '<path d="M12 3.5a8.5 8.5 0 100 17c1.4 0 2-.8 2-1.8 0-1.6-1.2-1.7-1.2-3 0-1 .8-1.7 1.9-1.7H17a3.5 3.5 0 003.5-3.5c0-3.9-3.8-7-8.5-7z"/><path d="M7.5 12h.01M9.5 8h.01M14 7h.01" stroke-width="2.6"/>',
    note: '<path d="M6 3.5h12a1 1 0 011 1v15a1 1 0 01-1 1H6a1 1 0 01-1-1v-15a1 1 0 011-1zM8.5 8.5h7M8.5 12h7M8.5 15.5h4"/>',
    pencil: '<path d="M4 20l1-4.5L16.3 4.2a1.5 1.5 0 012.1 0l1.4 1.4a1.5 1.5 0 010 2.1L8.5 19zM14.5 6l3.5 3.5"/>',
    link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.700-5.700l-1 1M14 10a4 4 0 00-5.700 0l-3 3a4 4 0 005.700 5.700l1-1"/>',
    blank: '<rect x="3.5" y="5" width="17" height="12" rx="2"/><path d="M8.5 20.500h7M12 17v3.500"/>',
    flask: '<path d="M9.5 3.5h5M10.5 3.5v6L5 18.500a1.500 1.500 0 001.300 2.200h11.400a1.500 1.500 0 001.300-2.200L13.500 9.500v-6M7.500 15h9"/>',
    heart: '<path d="M12 20.300S3.500 15 3.500 9.200A4.700 4.700 0 0112 6.800a4.700 4.700 0 018.500 2.400C20.500 15 12 20.300 12 20.300z"/>',
    trophy: '<path d="M7.500 4h9v5a4.500 4.500 0 01-9 0zM7.500 6H4.500a3 3 0 003.500 4M16.500 6h3a3 3 0 01-3.500 4M12 13.500v4M8.500 20.500h7M10 17.500h4"/>',
    // 질문 유형
    tChoice: '<path d="M5 20V11M10 20V4M15 20v-7M20 20v-4" stroke-width="3"/>',
    tWordcloud: '<path d="M7 18.500a4.500 4.500 0 01-.500-9A6 6 0 0118 8.500a4.800 4.800 0 01-.500 9.600z"/><path d="M9 14h6M10.500 11h3"/>',
    tOpen: '<path d="M4.500 5h15a1 1 0 011 1v9.500a1 1 0 01-1 1H10l-4.500 3.500v-3.500h-1a1 1 0 01-1-1V6a1 1 0 011-1zM8 9.500h8M8 12.500h5"/>',
    tScale: '<path d="M4 8h16M4 16h16"/><circle cx="15" cy="8" r="2.600" fill="currentColor"/><circle cx="8" cy="16" r="2.600" fill="currentColor"/>',
    tRanking: '<path d="M10 6.500h10M10 12h10M10 17.500h10M4 5.500l1.500-1v4M4 11h2.500L4 14h2.500M4 16.500h2.500l-1.300 1.500c1.800 0 1.800 2.500-1.200 2"/>',
    tPoints: '<circle cx="12" cy="12" r="8.500"/><path d="M9 9.500l1.500-1v7M13.500 10.500c0-2.600 3.500-2.600 3.500 0v3c0 2.600-3.500 2.600-3.500 0z" stroke-width="1.700"/>',
    tGrid: '<rect x="4" y="4" width="16" height="16" rx="2.500"/><path d="M12 4v16M4 12h16"/><circle cx="15.800" cy="8.200" r="1.300" fill="currentColor"/><circle cx="8" cy="15" r="1.300" fill="currentColor"/>',
    tPin: '<path d="M12 21s6.500-5.600 6.500-10.700a6.500 6.500 0 10-13 0C5.500 15.400 12 21 12 21z"/><circle cx="12" cy="10.200" r="2.400"/>',
    tNumber: '<path d="M9 4l-2 16M17 4l-2 16M4.500 9h16M3.500 15h16"/>',
    tQuiz: '<path d="M7.500 4h9v5a4.500 4.500 0 01-9 0zM7.500 6H4.500a3 3 0 003.500 4M16.500 6h3a3 3 0 01-3.500 4M12 13.500v4M8.500 20.500h7M10 17.500h4"/>',
    tQna: '<path d="M3.500 5h11a1 1 0 011 1v6.500a1 1 0 01-1 1H8l-3.500 2.800V13.500h-1a1 1 0 01-1-1V6a1 1 0 011-1zM18 9.500h2.500a1 1 0 011 1V17a1 1 0 01-1 1h-1v2.500L16.500 18H12"/>',
    tContent: '<path d="M5 6h14M5 11h14M5 16h9"/>',
  };
  function icon(name, size) {
    const span = document.createElement('span');
    span.className = 'ic';
    const s = size || 20;
    // 아이콘 그림은 위 상수로만 만들어지므로 innerHTML을 써도 안전하다.
    span.innerHTML = `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
    return span;
  }

  // ---------- 반응 아이콘 (색이 있는 그림) ----------
  const REACTIONS = {
    heart: { label: '좋아요', svg: '<path d="M16 27.500S4.500 20.300 4.500 12.200A6.400 6.400 0 0116 8.600a6.400 6.400 0 0111.500 3.600C27.500 20.300 16 27.500 16 27.500z" fill="#ff5c7a"/><path d="M9.500 9.800c-1.600.700-2.500 2.200-2.400 4" fill="none" stroke="#fff" stroke-width="1.800" stroke-linecap="round" opacity=".7"/>' },
    up: { label: '찬성', svg: '<rect x="4" y="14" width="6" height="13" rx="2" fill="#f0a020"/><path d="M10 15l5-10c2 0 3.400 1.400 3.400 3.400V13h6.200c1.700 0 2.900 1.500 2.600 3.200l-1.500 8.400c-.300 1.400-1.500 2.400-2.900 2.400H10z" fill="#ffc83d"/>' },
    down: { label: '반대', svg: '<g transform="rotate(180 16 16)"><rect x="4" y="14" width="6" height="13" rx="2" fill="#f0a020"/><path d="M10 15l5-10c2 0 3.400 1.400 3.400 3.400V13h6.200c1.700 0 2.900 1.500 2.600 3.200l-1.500 8.400c-.300 1.400-1.500 2.400-2.900 2.400H10z" fill="#ffc83d"/></g>' },
    question: { label: '궁금해요', svg: '<circle cx="16" cy="16" r="12.500" fill="#4d8df7"/><path d="M12.300 12.600a3.800 3.800 0 116 3.100c-1.400 1-2.300 1.700-2.300 3.400" fill="none" stroke="#fff" stroke-width="2.800" stroke-linecap="round"/><circle cx="16" cy="23" r="1.700" fill="#fff"/>' },
    cat: { label: '야옹', svg: '<path d="M5 13L6 3.500 13.500 9zM27 13L26 3.500 18.500 9z" fill="#f5a65b"/><ellipse cx="16" cy="17.500" rx="12" ry="10.500" fill="#f5a65b"/><circle cx="11.500" cy="16" r="1.700" fill="#2b2d3a"/><circle cx="20.500" cy="16" r="1.700" fill="#2b2d3a"/><path d="M14.900 19.200h2.200l-1.100 1.300z" fill="#e8637a"/><path d="M13 21.500q1.500 2 3 .200q1.500 1.800 3-.200" fill="none" stroke="#2b2d3a" stroke-width="1.300" stroke-linecap="round"/>' },
  };
  function reactionIcon(kind, size) {
    const span = document.createElement('span');
    span.className = 'rx-ic';
    const s = size || 28;
    span.innerHTML = `<svg viewBox="0 0 32 32" width="${s}" height="${s}" aria-hidden="true">${(REACTIONS[kind] || REACTIONS.heart).svg}</svg>`;
    return span;
  }

  // ---------- 알림·대화창 ----------
  let toastWrap;
  function toast(msg, bad) {
    if (!toastWrap) toastWrap = document.body.appendChild(el('div', { class: 'toast-wrap', role: 'status', 'aria-live': 'polite' }));
    const t = toastWrap.appendChild(el('div', { class: 'toast' + (bad ? ' bad' : '') }, icon(bad ? 'x' : 'check', 18), el('span', { text: msg })));
    setTimeout(() => {
      t.classList.add('out');
      setTimeout(() => t.remove(), 250);
    }, bad ? 5000 : 2600);
  }
  // 작은 대화창. content는 요소(들), buttons는 [{label, kind, value, autofocus}].
  function modal(title, content, buttons, opts) {
    return new Promise((resolve) => {
      const o = opts || {};
      const close = (v) => {
        document.removeEventListener('keydown', onKey, true);
        // 사라지는 동안 안쪽 버튼이 키 입력을 가로채지 않게 초점을 풀어 둔다.
        if (back.contains(document.activeElement)) document.activeElement.blur();
        back.style.pointerEvents = 'none';
        back.classList.add('out');
        setTimeout(() => back.remove(), 160);
        resolve(v);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close(null);
        }
      };
      const box = el('div', { class: 'modal' + (o.wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        el('div', { class: 'modal-head' }, el('h2', { text: title }), el('button', { class: 'icon-btn', 'aria-label': '닫기', onclick: () => close(null) }, icon('x'))),
        el('div', { class: 'modal-body' }, content),
        buttons && buttons.length ? el('div', { class: 'modal-foot' }, buttons.map((b) => el('button', { class: 'btn ' + (b.kind || ''), text: b.label, 'data-autofocus': b.autofocus, onclick: () => close(typeof b.value === 'function' ? b.value() : b.value) }))) : null);
      const back = el('div', { class: 'modal-back', onmousedown: (e) => e.target === back && close(null) }, box);
      document.body.appendChild(back);
      document.addEventListener('keydown', onKey, true);
      const focus = box.querySelector('[data-autofocus]') || box.querySelector('input, textarea, select, .btn.primary');
      if (focus) focus.focus();
      if (o.onOpen) o.onOpen(close);
    });
  }
  const confirmBox = (title, text, okLabel, danger) => modal(title, el('p', { class: 'muted', text, style: { whiteSpace: 'pre-line' } }),
    [{ label: '취소', value: false }, { label: okLabel || '확인', kind: danger ? 'danger solid' : 'primary', value: true, autofocus: true }]).then((v) => !!v);

  // 발표 시작. 같은 자료로 진행 중인 발표가 있으면 이어서 할지 새로 시작할지 묻는다.
  // 시작할 수 없는 자료면 이유를 보여 주고, onFix가 있으면 "편집하러 가기"를 함께 보인다.
  async function startPresentation(id, onFix, fresh) {
    let r;
    try {
      r = await api('POST', `/api/presentations/${id}/sessions`, fresh ? { fresh: true } : {});
    } catch (e) {
      const go = await modal('아직 발표를 시작할 수 없어요', el('p', { class: 'error-text', text: e.message, style: { whiteSpace: 'pre-line' } }), [{ label: onFix ? '편집하러 가기' : '확인', kind: 'primary', value: true }]);
      if (go && onFix) onFix();
      return false;
    }
    if (r.live) {
      const pick = await modal('진행 중인 발표가 있어요', el('p', { class: 'muted', text: `이 자료로 ${fmtAgo(r.live.startedAt)} 시작한 발표가 아직 끝나지 않았습니다. (코드 ${fmtCode(r.live.code)} · 참가 ${r.live.joined}명)\n이어서 진행하면 지금까지 받은 응답이 그대로 남아 있고, 새로 시작하면 그 발표는 종료되고 새 코드가 만들어집니다.`, style: { whiteSpace: 'pre-line' } }),
        [{ label: '새로 시작', value: 'fresh' }, { label: '이어서 진행', kind: 'primary', value: 'resume', autofocus: true }]);
      if (pick === 'resume') location.href = '/present?s=' + r.live.id;
      else if (pick === 'fresh') return startPresentation(id, onFix, true);
      return pick === 'resume';
    }
    location.href = '/present?s=' + r.id;
    return true;
  }

  // 버튼 옆에 뜨는 작은 메뉴. items: [{label, icon, danger, onclick}]
  function menu(anchor, items) {
    $$('.menu').forEach((m) => m.remove());
    const r = anchor.getBoundingClientRect();
    const m = el('div', { class: 'menu', role: 'menu' }, items.filter(Boolean).map((it) => el('button', { class: 'menu-item' + (it.danger ? ' danger' : '') + (it.on ? ' on' : ''), role: 'menuitem', 'aria-current': it.on ? 'true' : null, onclick: () => { m.remove(); it.onclick(); } }, it.icon ? icon(it.icon, 18) : null, el('span', { text: it.label }))));
    document.body.appendChild(m);
    const w = m.offsetWidth;
    m.style.top = Math.max(8, Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 6)) + 'px';
    const cur = m.querySelector('.on');
    if (cur) cur.scrollIntoView({ block: 'center' });
    m.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
    const off = (e) => {
      if (!m.contains(e.target)) {
        m.remove();
        document.removeEventListener('mousedown', off, true);
      }
    };
    setTimeout(() => document.addEventListener('mousedown', off, true), 0);
  }

  const qs = (k) => new URLSearchParams(location.search).get(k);
  const pad = (n) => String(n).padStart(2, '0');
  function fmtDate(t) {
    if (!t) return '';
    const d = new Date(t);
    return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function fmtAgo(t) {
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return '방금 전';
    if (s < 3600) return `${Math.floor(s / 60)}분 전`;
    if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
    if (s < 86400 * 7) return `${Math.floor(s / 86400)}일 전`;
    return fmtDate(t).slice(0, 10);
  }
  const fmtCode = (c) => String(c).replace(/^(\d{3})(\d{3})$/, '$1 $2');
  const fmtNum = (n) => (Number.isInteger(n) ? n.toLocaleString() : (Math.round(n * 100) / 100).toLocaleString());
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      return false;
    }
  }

  // ---------- 유형·테마 정보 ----------
  const TYPES = {
    choice: { name: '객관식', help: '보기 중에서 고르기', icon: 'tChoice', tone: 'blue', group: 'popular' },
    wordcloud: { name: '워드클라우드', help: '단어를 모아 구름으로', icon: 'tWordcloud', tone: 'pink', group: 'popular' },
    open: { name: '주관식', help: '자유롭게 적기', icon: 'tOpen', tone: 'mint', group: 'popular' },
    scale: { name: '척도', help: '항목별로 점수 매기기', icon: 'tScale', tone: 'violet', group: 'popular' },
    ranking: { name: '순위 매기기', help: '보기의 순서 정하기', icon: 'tRanking', tone: 'amber', group: 'popular' },
    qna: { name: 'Q&A', help: '질문 받고 공감 모으기', icon: 'tQna', tone: 'sky', group: 'popular' },
    quiz: { name: '퀴즈', help: '정답 맞히기, 점수 경쟁', icon: 'tQuiz', tone: 'amber', group: 'quiz' },
    points: { name: '100점 나누기', help: '보기에 점수를 나눠 주기', icon: 'tPoints', tone: 'mint', group: 'more' },
    grid: { name: '2x2 매트릭스', help: '두 가지 기준으로 위치 정하기', icon: 'tGrid', tone: 'violet', group: 'more' },
    pin: { name: '이미지에 핀 꽂기', help: '이미지에서 위치 고르기', icon: 'tPin', tone: 'pink', group: 'more' },
    number: { name: '숫자 맞히기', help: '숫자를 골라 분포 보기', icon: 'tNumber', tone: 'blue', group: 'more' },
    content: { name: '내용', help: '제목·글·이미지 보여 주기', icon: 'tContent', tone: 'gray', group: 'content' },
  };
  const TYPE_NAMES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [k, v.name]));
  const THEMES = [
    { id: 'light', name: '화이트' }, { id: 'cream', name: '크림' }, { id: 'lavender', name: '라벤더' },
    { id: 'dark', name: '다크' }, { id: 'ocean', name: '오션' }, { id: 'plum', name: '플럼' },
  ];
  const typeTile = (type, size) => el('span', { class: `type-tile tone-${(TYPES[type] || TYPES.content).tone}` }, icon((TYPES[type] || TYPES.content).icon, size || 20));

  // QR 코드를 SVG로 그린다(외부 서비스 호출 없음).
  // 슬라이드 축소판: 질문 글과 유형별 작은 그림. 목록·편집 화면에서 어떤 슬라이드인지 한눈에 알아보게 한다.
  function mini(slide, fallbackTitle) {
    const NS = 'http://www.w3.org/2000/svg';
    const S = 'var(--series, var(--brand))';
    const sv = document.createElementNS(NS, 'svg');
    sv.setAttribute('viewBox', '0 0 100 44');
    sv.setAttribute('preserveAspectRatio', 'xMidYMax meet');
    sv.setAttribute('aria-hidden', 'true');
    const add = (tag, attrs) => {
      const n = sv.appendChild(document.createElementNS(NS, tag));
      for (const k in attrs) n.setAttribute(k, attrs[k]);
      return n;
    };
    const rect = (x, y, w, h, fill, r, op) => add('rect', { x, y, width: w, height: h, rx: r === undefined ? 1.5 : r, fill: fill || 'currentColor', opacity: op === undefined ? (fill ? 1 : 0.14) : op });
    const dot = (x, y, r, fill, op) => add('circle', { cx: x, cy: y, r, fill: fill || 'currentColor', opacity: op === undefined ? (fill ? 1 : 0.14) : op });
    const c = slide.config || {};
    const t = slide.type;
    const layout = c.layout;
    if (t === 'choice' && (layout === 'donut' || layout === 'pie')) {
      const ring = (from, to, color, op) => {
        const R = 15, L = 2 * Math.PI * R;
        add('circle', { cx: 30, cy: 22, r: R, fill: 'none', stroke: color, 'stroke-width': layout === 'pie' ? 15 : 8, 'stroke-dasharray': `${(to - from) * L} ${L}`, 'stroke-dashoffset': -from * L, transform: 'rotate(-90 30 22)', opacity: op });
      };
      ring(0, 0.5, S, 1); ring(0.52, 0.8, S, 0.55); ring(0.82, 0.99, S, 0.28);
      [12, 20, 28].forEach((y, i) => { dot(60, y + 2, 2.2, S, [1, 0.55, 0.28][i]); rect(66, y, [26, 20, 14][i], 4); });
    } else if (t === 'choice' && layout === 'dots') {
      [[22, 3], [44, 5], [66, 2], [88, 4]].forEach(([x, n]) => { for (let i = 0; i < n; i++) for (let k = 0; k < 2; k++) dot(x - 8 + k * 6 - 3, 38 - i * 6, 2.3, S); });
      rect(4, 42, 92, 0.8, null, 0);
    } else if (['choice', 'number'].includes(t)) {
      const hs = t === 'number' ? [6, 14, 26, 36, 24, 12, 5] : [18, 36, 12, 26];
      const w = t === 'number' ? 9 : 14;
      const gap = (100 - hs.length * w) / (hs.length + 1);
      hs.forEach((h, i) => rect(gap + i * (w + gap), 42 - h, w, h, S, 2));
      rect(4, 42, 92, 0.8, null, 0);
    } else if (t === 'quiz') {
      if (c.mode === 'type') { rect(14, 12, 72, 16, null, 5); rect(22, 18, 30, 4, S, 2); dot(78, 20, 3, S); }
      else [[6, 6], [52, 6], [6, 26], [52, 26]].forEach(([x, y], i) => { rect(x, y, 42, 15, null, 4, i === 1 ? 0.3 : 0.12); dot(x + 8, y + 7.5, 3, i === 1 ? S : 'currentColor', i === 1 ? 1 : 0.3); rect(x + 15, y + 5.5, 18, 4, 'currentColor', 2, 0.28); });
    } else if (t === 'wordcloud') {
      rect(30, 14, 40, 13, S, 4); rect(8, 8, 22, 6, S, 3, 0.55); rect(72, 9, 20, 6, 'currentColor', 3, 0.3); rect(10, 30, 18, 6, 'currentColor', 3, 0.3);
      rect(36, 31, 26, 7, S, 3, 0.7); rect(70, 28, 22, 6, S, 3, 0.4); rect(40, 4, 18, 5, 'currentColor', 2.5, 0.2);
    } else if (t === 'open') {
      if (layout === 'spotlight') { rect(16, 8, 68, 26, null, 5); rect(26, 15, 48, 4, 'currentColor', 2, 0.3); rect(32, 23, 36, 4, 'currentColor', 2, 0.3); }
      else [[4, 4, 28], [36, 4, 28], [68, 4, 28], [4, 25, 28], [36, 25, 28]].forEach(([x, y, w]) => { rect(x, y, w, 17, null, 4); rect(x + 4, y + 5, w - 10, 2.6, 'currentColor', 1.3, 0.3); rect(x + 4, y + 10, w - 16, 2.6, 'currentColor', 1.3, 0.3); });
    } else if (t === 'scale') {
      if (layout === 'spider') { add('polygon', { points: '50,3 78,17 68,41 32,41 22,17', fill: 'none', stroke: 'currentColor', 'stroke-opacity': 0.2, 'stroke-width': 1 }); add('polygon', { points: '50,10 70,19 60,35 38,33 30,19', fill: S, 'fill-opacity': 0.25, stroke: S, 'stroke-width': 1.6, 'stroke-linejoin': 'round' }); }
      else [[9, 74], [22, 52], [35, 64]].forEach(([y, x]) => { rect(4, y - 2, 22, 4); rect(32, y - 0.4, 64, 0.8, null, 0, 0.25); dot(x, y, 3.2, S); });
    } else if (t === 'ranking' || t === 'points') {
      [[6, 62], [17, 46], [28, 30], [39, 16]].forEach(([y, w], i) => { if (t === 'ranking') dot(8, y + 2.5, 3.4, 'currentColor', 0.16); else rect(4, y, 14, 5); rect(t === 'ranking' ? 16 : 24, y, w, 5, S, 2, 1 - i * 0.18); });
    } else if (t === 'grid') {
      rect(28, 2, 44, 40, null, 4); rect(49.6, 2, 0.8, 40, 'currentColor', 0, 0.2); rect(28, 21.6, 44, 0.8, 'currentColor', 0, 0.2);
      dot(40, 12, 3.4, S); dot(60, 30, 3.4, S); dot(58, 10, 3.4, S, 0.5);
    } else if (t === 'pin') {
      rect(22, 2, 56, 40, null, 5); rect(28, 8, 20, 12, 'currentColor', 3, 0.12); rect(52, 8, 20, 12, 'currentColor', 3, 0.12); rect(28, 24, 44, 12, 'currentColor', 3, 0.12);
      dot(60, 14, 3, S); dot(56, 18, 3, S); dot(38, 30, 3, S);
    } else if (t === 'qna') {
      [6, 24].forEach((y, i) => { rect(6, y, 88, 14, null, 4); rect(10, y + 3, 9, 8, i ? 'currentColor' : S, 2.5, i ? 0.25 : 1); rect(24, y + 5, i ? 40 : 56, 3.4, 'currentColor', 1.7, 0.3); });
    } else if (layout === 'bullets') {
      [8, 20, 32].forEach((y, i) => { dot(10, y + 2, 2.2, S); rect(17, y, [60, 48, 54][i], 4); });
    } else if (layout === 'image') {
      rect(16, 2, 68, 40, null, 5); dot(34, 14, 4.5, S, 0.6); add('path', { d: 'M20 38 L40 22 L52 31 L64 20 L80 34 L80 38 Z', fill: S, opacity: 0.35 });
    } else if (layout === 'quote') {
      rect(8, 6, 6, 12, S, 2); rect(17, 6, 6, 12, S, 2); rect(30, 8, 58, 4); rect(30, 17, 44, 4); rect(30, 30, 24, 3, 'currentColor', 1.5, 0.3);
    } else if (layout === 'number') {
      rect(20, 6, 60, 20, S, 6); rect(30, 32, 40, 4);
    } else if (layout === 'join') {
      rect(8, 4, 34, 34, null, 4); [[13, 9], [29, 9], [13, 25]].forEach(([x, y]) => rect(x, y, 8, 8, 'currentColor', 1.5, 0.45)); rect(27, 23, 4, 4, 'currentColor', 1, 0.45); rect(33, 29, 4, 4, 'currentColor', 1, 0.45);
      rect(50, 10, 40, 9, S, 3); rect(50, 26, 28, 4);
    } else {
      rect(20, 10, 60, 6); rect(28, 24, 44, 4);
    }
    const q = slide.question || (t === 'content' ? c.body || '' : '') || fallbackTitle || '';
    return el('div', { class: 'mini' }, q ? el('div', { class: 'mini-q', text: q }) : null, el('div', { class: 'mini-body' }, sv));
  }

  function qrSvg(text) {
    const qr = g.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 2} ${r + 2}h1v1h-1z`;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${n + 4} ${n + 4}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    const bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('width', '100%');
    bg.setAttribute('height', '100%');
    bg.setAttribute('fill', '#fff');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', '#16182d');
    svg.append(bg, p);
    return svg;
  }

  const brand = (href) => el(href ? 'a' : 'span', { class: 'brand', href }, el('span', { class: 'brand-mark' }, el('i'), el('i'), el('i')), '라이브폴');
  // 발표자용 화면 머리글
  function topbar(user, center, right) {
    return el('header', { class: 'topbar' }, brand('/app'),
      el('div', { class: 'topbar-center' }, center || null),
      el('div', { class: 'topbar-right' }, right || null,
        user ? el('button', { class: 'user-chip', 'aria-label': '계정 메뉴', onclick: (e) => menu(e.currentTarget, [
          user.role === 'admin' ? { label: '관리', icon: 'sliders', onclick: () => (location.href = '/admin') } : null,
          { label: '내 발표 자료', icon: 'tContent', onclick: () => (location.href = '/app') },
          { label: '로그아웃', icon: 'logout', onclick: async () => { await api('POST', '/api/logout', {}); location.href = '/login'; } },
        ]) }, el('span', { class: 'user-dot', text: (user.name || '?').slice(0, 1) }), el('span', { class: 'user-name', text: user.name }), icon('down', 16)) : null));
  }
  async function requireUser() {
    const r = await api('GET', '/api/me');
    return r.user;
  }

  g.LP = { $, $$, el, put, clear, api, icon, reactionIcon, REACTIONS, toast, modal, confirmBox, menu, qs, fmtDate, fmtAgo, fmtCode, fmtNum, copyText, TYPES, TYPE_NAMES, THEMES, typeTile, mini, qrSvg, brand, topbar, requireUser, startPresentation };
})(window);
