'use strict';
// 모든 화면이 함께 쓰는 도우미. 사용자 입력은 항상 textContent로만 넣는다.
// 모양은 css/ui.css, 색·크기 토큰은 css/tokens.css에 있다.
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
        else if (k === 'style') {
          // --c 같은 사용자 정의 속성은 setProperty로만 들어간다
          for (const [p, val] of Object.entries(v)) {
            if (p.startsWith('--')) e.style.setProperty(p, val);
            else e.style[p] = val;
          }
        } else if (k === 'data') Object.assign(e.dataset, v);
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
  // 글꼴은 쓰는 글자만큼 조각으로 온다: onFonts(fn)은 새 조각이 도착할 때마다 fn을 부른다(글의 폭을 재서 정한 것을 다시 맞추려고).
  // 다 받았다는 신호(loadingdone)를 보내지 않는 사파리 계열이 있어, 받기 시작하면 ready 약속도 함께 기다리고 먼저 오는 쪽을 쓴다.
  const fontFns = [];
  let fontsComing = false;
  function onFonts(fn) {
    const f = document.fonts;
    if (!f || !f.addEventListener) return;
    fontFns.push(fn);
    if (fontFns.length > 1) return;
    const come = () => {
      if (!fontsComing) return;
      fontsComing = false;
      fontFns.forEach((x) => x());
    };
    const wait = () => {
      fontsComing = true;
      f.ready.then(come);
    };
    f.addEventListener('loading', wait);
    f.addEventListener('loadingdone', () => {
      fontsComing = true;
      come();
    });
    wait();
  }
  const clear = (node) => {
    while (node.firstChild) node.removeChild(node.firstChild);
    return node;
  };
  const reducedMotion = () => !!(g.matchMedia && g.matchMedia('(prefers-reduced-motion: reduce)').matches);

  async function api(method, url, body, opts) {
    const o = opts || {};
    const headers = Object.assign({}, o.headers);
    let payload;
    if (o.raw) payload = body;
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin', cache: 'no-store' });
    } catch (e) {
      // 브라우저가 주는 영어 문구("Failed to fetch")는 화면에 내보내지 않는다. 연결 문제는 err.offline으로 가려낸다(err.status는 없다)
      throw Object.assign(new Error('서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.'), { offline: true });
    }
    if (res.status === 204) return null;
    let data = null;
    try {
      data = await res.json();
    } catch (e) { /* 내용 없음 */ }
    if (!res.ok) {
      // 로그인이 풀렸다. 떠나면 잃을 것이 있는 화면(편집)은 LP.onLogout으로 제 나름대로 알린다
      if (res.status === 401 && o.auth !== false && !location.pathname.startsWith('/login') && !(window.LP && window.LP.onLogout && window.LP.onLogout())) {
        location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search + location.hash);
        return new Promise(() => {});
      }
      const err = new Error((data && data.error) || '요청을 처리하지 못했어요. 잠시 뒤에 다시 해 주세요.');
      err.status = res.status;
      err.data = data || {}; // 서버가 덧붙인 내용: { conflict }, { ended, title }, { problems: [{slide, text}] }
      throw err;
    }
    return data;
  }

  // ---------- 아이콘 (직접 그린 선 아이콘, 24 격자, 선 굵기 2, 둥근 끝) ----------
  const ICONS = {
    // 시안(잉크 라인)에서 새로 그린 것
    check: '<path d="M5 12.5l4.6 4.6L19 7.6"/>',
    play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    more: '<circle cx="5.5" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="18.5" cy="12" r="1.2" fill="currentColor"/>',
    left: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
    back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
    right: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
    down: '<path d="M6 9.5l6 6 6-6"/>',
    up: '<path d="M6 14.5l6-6 6 6"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5v-2a2 2 0 00-2-2h-7a2 2 0 00-2 2v7a2 2 0 002 2h2"/>',
    trash: '<path d="M4.5 7h15M9.5 7V5a1 1 0 011-1h3a1 1 0 011 1v2M6.5 7l.8 11.2a2 2 0 002 1.8h5.4a2 2 0 002-1.8L17.5 7"/>',
    eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    eyeOff: '<path d="M4 4l16 16M9.9 5.8A9.6 9.6 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 01-3 3.7M6.3 7.7A15.6 15.6 0 002.5 12s3.5 6.5 9.5 6.5a9.4 9.4 0 003.6-.7"/><path d="M9.8 10a2.8 2.8 0 004.2 3.7"/>',
    chat: '<path d="M4 6.5A2.5 2.5 0 016.5 4h11A2.5 2.5 0 0120 6.5v7a2.5 2.5 0 01-2.5 2.5H11l-4.5 4v-4A2.5 2.5 0 014 13.5z"/>',
    dice: '<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="9" cy="9" r="1.1" fill="currentColor"/><circle cx="15" cy="15" r="1.1" fill="currentColor"/><circle cx="15" cy="9" r="1.1" fill="currentColor"/><circle cx="9" cy="15" r="1.1" fill="currentColor"/>',
    x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    edit: '<path d="M4.5 19.5l1-4L16 5a2.1 2.1 0 013 3L8.5 18.5z"/>',
    tpl: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><path d="M16.5 13.5v6M13.5 16.5h6"/>',
    cloudOk: '<path d="M7 18.5a4.5 4.5 0 01-.6-8.960A6 6 0 0118 10.5a4 4 0 01-.5 8z"/><path d="M9.5 13.5l2 2 3.5-3.5"/>',
    grip: '<circle cx="9" cy="7" r="1.2" fill="currentColor"/><circle cx="15" cy="7" r="1.2" fill="currentColor"/><circle cx="9" cy="12" r="1.2" fill="currentColor"/><circle cx="15" cy="12" r="1.2" fill="currentColor"/><circle cx="9" cy="17" r="1.2" fill="currentColor"/><circle cx="15" cy="17" r="1.2" fill="currentColor"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4L18 18M6 18l1.6-1.6M16.4 7.6L18 6"/>',
    clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2.5"/>',
    table: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M4 10h16M4 14.5h16M10 10v9"/>',
    download: '<path d="M12 4.5v10M7.5 10.5l4.5 4.5 4.5-4.5M5 19h14"/>',
    print: '<path d="M7.5 8V4.5h9V8M7.5 16.5H6A2 2 0 014 14.5V10a2 2 0 012-2h12a2 2 0 012 2v4.5a2 2 0 01-2 2h-1.5"/><rect x="7.5" y="13.5" width="9" height="6" rx="1"/>',
    link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
    thumb: '<path d="M8.5 10.5l3-5.8a1.8 1.8 0 013.3 1.2l-.6 3.3h4a1.9 1.9 0 011.9 2.3l-1 5.4a2.1 2.1 0 01-2.1 1.7H8.5zM4 10.5h4.5v8.1H4z"/>',
    arrowUp: '<path d="M12 19V5.5M6.5 11L12 5.5l5.5 5.5"/>',
    arrowDown: '<path d="M12 5v13.5M6.5 13l5.5 5.5 5.5-5.5"/>',
    phone: '<rect x="7" y="3.5" width="10" height="17" rx="2.5"/><path d="M11 17.5h2"/>',
    // 그 밖의 아이콘
    arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    undo: '<path d="M8.5 5.5L4 10l4.5 4.5"/><path d="M4.5 10H14a5 5 0 010 10h-3.5"/>',
    redo: '<path d="M15.5 5.5L20 10l-4.5 4.5"/><path d="M19.5 10H10a5 5 0 000 10h3.5"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    lock: '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8 11V8a4 4 0 018 0v3"/>',
    unlock: '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8 11V8a4 4 0 017.6-1.7"/>',
    timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 2M9.5 2.8h5"/>',
    qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5zM20 14v.01M14 20v.01"/>',
    expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14h8"/>',
    users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.5c0-3.2 2.7-5.5 6-5.5s6 2.3 6 5.5M16 5.6a3.2 3.2 0 010 5.8M17.5 14.2c2 .6 3.5 2.4 3.5 5.3"/>',
    user: '<circle cx="12" cy="8.5" r="3.6"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 114 2c-.9.6-1.6 1.1-1.6 2.3M12 16.9h.01"/>',
    sliders: '<path d="M4 7h8.5M17.5 7H20M4 17h2.5M11.5 17H20"/><circle cx="15" cy="7" r="2.3"/><circle cx="9" cy="17" r="2.3"/>',
    image: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 16l5-5 4 4 2.5-2.5 5.5 5"/><circle cx="9" cy="9.5" r="1.4"/>',
    logout: '<path d="M14 4h4a1 1 0 011 1v14a1 1 0 01-1 1h-4M10 8l-4 4 4 4M6 12h10"/>',
    reset: '<path d="M4.5 12a7.5 7.5 0 0112.9-5.2L19.5 9M19.5 4.5V9H15"/><path d="M19.5 12a7.5 7.5 0 01-12.9 5.2L4.5 15M4.5 19.5V15H9"/>',
    star: '<path d="M12 2.8l2.7 5.9 6.4.7-4.8 4.3 1.4 6.3L12 16.8 6.3 20l1.4-6.3L2.9 9.4l6.4-.7z" fill="currentColor"/>',
    sparkle: '<path d="M12 3.5l1.8 5.2 5.2 1.8-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8zM18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
    palette: '<path d="M12 3.5a8.5 8.5 0 100 17c1.4 0 2-.8 2-1.8 0-1.6-1.2-1.7-1.2-3 0-1 .8-1.7 1.9-1.7H17a3.5 3.5 0 003.5-3.5c0-3.9-3.8-7-8.5-7z"/><path d="M7.5 12h.01M9.5 8h.01M14 7h.01" stroke-width="2.6"/>',
    note: '<path d="M6 3.5h12a1 1 0 011 1v15a1 1 0 01-1 1H6a1 1 0 01-1-1v-15a1 1 0 011-1zM8.5 8.5h7M8.5 12h7M8.5 15.5h4"/>',
    blank: '<rect x="3.5" y="5" width="17" height="12" rx="2"/><path d="M8.5 20.5h7M12 17v3.5"/>',
    flask: '<path d="M9.5 3.5h5M10.5 3.5v6L5 18.5a1.5 1.5 0 001.3 2.2h11.4a1.5 1.5 0 001.3-2.2L13.5 9.5v-6M7.5 15h9"/>',
    heart: '<path d="M12 20.3S3.5 15 3.5 9.2A4.7 4.7 0 0112 6.8a4.7 4.7 0 018.5 2.4C20.5 15 12 20.3 12 20.3z"/>',
    trophy: '<path d="M7.5 4h9v5a4.5 4.5 0 01-9 0zM7.5 6H4.5a3 3 0 003.5 4M16.5 6h3a3 3 0 01-3.5 4M12 13.5v4M8.5 20.5h7M10 17.5h4"/>',
    alert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.8v5M12 16.2v.1"/>',
    // 질문 유형
    tChoice: '<path d="M5 20V11M10 20V4M15 20v-7M20 20v-4" stroke-width="3"/>',
    tWordcloud: '<path d="M7 18.5a4.5 4.5 0 01-.5-9A6 6 0 0118 8.5a4.8 4.8 0 01-.5 9.6z"/><path d="M9 14h6M10.5 11h3"/>',
    tOpen: '<path d="M4.5 5h15a1 1 0 011 1v9.5a1 1 0 01-1 1H10l-4.5 3.5v-3.5h-1a1 1 0 01-1-1V6a1 1 0 011-1zM8 9.5h8M8 12.5h5"/>',
    tScale: '<path d="M4 8h16M4 16h16"/><circle cx="15" cy="8" r="2.6" fill="currentColor"/><circle cx="8" cy="16" r="2.6" fill="currentColor"/>',
    tRanking: '<path d="M10 6.5h10M10 12h10M10 17.5h10M4 5.5l1.5-1v4M4 11h2.5L4 14h2.5M4 16.5h2.5l-1.3 1.5c1.8 0 1.8 2.5-1.2 2"/>',
    tPoints: '<circle cx="12" cy="12" r="8.5"/><path d="M9 9.5l1.5-1v7M13.5 10.5c0-2.6 3.5-2.6 3.5 0v3c0 2.6-3.5 2.6-3.5 0z" stroke-width="1.7"/>',
    tGrid: '<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M12 4v16M4 12h16"/><circle cx="15.8" cy="8.2" r="1.3" fill="currentColor"/><circle cx="8" cy="15" r="1.3" fill="currentColor"/>',
    tPin: '<path d="M12 21s6.5-5.6 6.5-10.7a6.5 6.5 0 10-13 0C5.5 15.4 12 21 12 21z"/><circle cx="12" cy="10.2" r="2.4"/>',
    tNumber: '<path d="M9 4l-2 16M17 4l-2 16M4.5 9h16M3.5 15h16"/>',
    tQuiz: '<path d="M7.5 4h9v5a4.5 4.5 0 01-9 0zM7.5 6H4.5a3 3 0 003.5 4M16.5 6h3a3 3 0 01-3.5 4M12 13.5v4M8.5 20.5h7M10 17.5h4"/>',
    tQna: '<path d="M3.5 5h11a1 1 0 011 1v6.5a1 1 0 01-1 1H8l-3.5 2.8V13.5h-1a1 1 0 01-1-1V6a1 1 0 011-1zM18 9.5h2.5a1 1 0 011 1V17a1 1 0 01-1 1h-1v2.5L16.5 18H12"/>',
    tContent: '<path d="M5 6h14M5 11h14M5 16h9"/>',
  };
  const SVG_HEAD = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  function icon(name, size) {
    const span = document.createElement('span');
    span.className = 'ic';
    const s = size || 20;
    // 아이콘 그림은 위 상수로만 만들어지므로 innerHTML을 써도 안전하다.
    span.innerHTML = `<svg viewBox="0 0 24 24" width="${s}" height="${s}" ${SVG_HEAD}>${ICONS[name] || ''}</svg>`;
    return span;
  }
  // 상수로만 된 SVG 문자열을 요소로 바꾼다.
  function svgEl(markup, size) {
    const t = document.createElement('span');
    t.innerHTML = markup;
    const s = t.firstChild;
    if (size) {
      s.setAttribute('width', size);
      s.setAttribute('height', size);
    }
    s.setAttribute('aria-hidden', 'true');
    return s;
  }

  // ---------- 로고: 말풍선 모양의 캐릭터 얼굴 ----------
  const LOGO = '<svg class="logo" viewBox="0 0 40 40"><path d="M20 3.5c9.4 0 16.5 6.3 16.5 15S29.4 33.5 20 33.5c-1.9 0-3.7-.26-5.4-.75L6.8 36.6l1.7-7.3C5.4 26.6 3.5 22.8 3.5 18.5c0-8.7 7.1-15 16.5-15z" fill="#ff8a3d" stroke="#2b2d3a" stroke-width="2.4" stroke-linejoin="round"/><ellipse cx="10.5" cy="22" rx="2.6" ry="1.7" fill="#ff5f7a" opacity=".6"/><ellipse cx="29.5" cy="22" rx="2.6" ry="1.7" fill="#ff5f7a" opacity=".6"/><circle cx="14.5" cy="16.8" r="2.5" fill="#2b2d3a"/><circle cx="25.5" cy="16.8" r="2.5" fill="#2b2d3a"/><circle cx="13.7" cy="15.9" r=".85" fill="#fff"/><circle cx="24.7" cy="15.9" r=".85" fill="#fff"/><path d="M15.8 23q4.2 3.8 8.4 0" fill="none" stroke="#2b2d3a" stroke-width="2.4" stroke-linecap="round"/></svg>';
  const logo = (size) => svgEl(LOGO, size);
  // 왕관(시상대 1위, 최종 순위 1~3위). viewBox 44×32
  const CROWN = '<svg class="crown" viewBox="0 0 44 32"><path d="M6 27L3 9l10.5 7.5L22 3l8.5 13.5L41 9l-3 18z" fill="#ffcf3f" stroke="#2b2d3a" stroke-width="2.2" stroke-linejoin="round"/><circle cx="22" cy="20" r="2.6" fill="#ff6f5e" stroke="#2b2d3a" stroke-width="1.6"/></svg>';
  const crown = (size) => {
    const s = svgEl(CROWN);
    if (size) {
      s.setAttribute('width', size);
      s.setAttribute('height', Math.round((size * 32) / 44));
    }
    return s;
  };
  // 진행자 캐릭터(반짝이는 별). 질문을 건네고, 기다리고, 빈 화면을 지킨다.
  const HOST = '20-0-3';

  // ---------- 반응 그림 (잉크 선이 있는 다섯 가지) ----------
  // 서버와 저장된 설정이 쓰는 이름(heart·up·down·question·cat)은 그대로 두고 그림과 뜻만 새로 정했다.
  const REACTIONS = {
    heart: { label: '하트', glyph: 'heart', svg: '<path d="M12 20.3s-8-4.7-8-10.4A4.4 4.4 0 0112 7.4a4.4 4.4 0 018 2.5c0 5.7-8 10.4-8 10.4z" fill="#ff6f5e" stroke="#2b2d3a" stroke-width="1.6" stroke-linejoin="round"/>' },
    up: { label: '최고예요', glyph: 'thumb', svg: '<path d="M8 10.5l3.2-6.2a1.9 1.9 0 013.5 1.3l-.6 3.4h4.3a2 2 0 012 2.4l-1.1 5.8a2.2 2.2 0 01-2.2 1.8H8z" fill="#ffd84d" stroke="#2b2d3a" stroke-width="1.6" stroke-linejoin="round"/><rect x="3.5" y="10.5" width="4.5" height="8.5" rx="1.3" fill="#fffdf8" stroke="#2b2d3a" stroke-width="1.6"/>' },
    down: { label: '웃겨요', glyph: 'laugh', svg: '<circle cx="12" cy="12" r="9" fill="#ffd84d" stroke="#2b2d3a" stroke-width="1.6"/><path d="M7.2 10.2q1.5-2 3 0M13.8 10.2q1.5-2 3 0" fill="none" stroke="#2b2d3a" stroke-width="1.6" stroke-linecap="round"/><path d="M7.6 13.2h8.8a4.4 4.4 0 01-8.8 0z" fill="#2b2d3a"/>' },
    question: { label: '놀라워요', glyph: 'wow', svg: '<circle cx="12" cy="12" r="9" fill="#58c9e8" stroke="#2b2d3a" stroke-width="1.6"/><circle cx="8.8" cy="9.8" r="1.3" fill="#2b2d3a"/><circle cx="15.2" cy="9.8" r="1.3" fill="#2b2d3a"/><ellipse cx="12" cy="15" rx="2.2" ry="2.8" fill="#2b2d3a"/>' },
    cat: { label: '박수', glyph: 'clap', svg: '<path d="M9 20.5c-3 0-5-2.2-5-5V9.8a1.5 1.5 0 013 0V8a1.5 1.5 0 013 0V7a1.5 1.5 0 013 0v1.5a1.5 1.5 0 013 0v6c0 3.5-2 6-5.5 6z" fill="#b79cff" stroke="#2b2d3a" stroke-width="1.6" stroke-linejoin="round"/><path d="M17.5 4l.8-1.8M19.8 6l1.7-.9M20.3 9h1.9" stroke="#2b2d3a" stroke-width="1.6" stroke-linecap="round" fill="none"/>' },
  };
  const REACTION_ALIAS = { thumb: 'up', laugh: 'down', wow: 'question', clap: 'cat' };
  function reactionIcon(kind, size) {
    const span = document.createElement('span');
    span.className = 'rx-ic';
    const s = size || 28;
    const r = REACTIONS[kind] || REACTIONS[REACTION_ALIAS[kind]] || REACTIONS.heart;
    span.innerHTML = `<svg viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true">${r.svg}</svg>`;
    return span;
  }

  // ---------- 알림: 한 번에 하나 ----------
  let toastWrap;
  let toastTimer = 0;
  // toast(msg)  ·  toast(msg, true)(잘못 알림)  ·  toast(msg, {bad, ms, action: {label, onclick}})
  // action을 주면 알림 끝에 버튼 하나가 붙고(지운 것 되돌리기) 6초 동안 떠 있는다.
  function toast(msg, opt) {
    const o = opt && typeof opt === 'object' ? opt : { bad: !!opt };
    const bad = !!o.bad;
    if (!toastWrap || !toastWrap.isConnected) toastWrap = document.body.appendChild(el('div', { class: 'toast-wrap', role: 'status', 'aria-live': 'polite' }));
    clearTimeout(toastTimer);
    clear(toastWrap);
    const t = toastWrap.appendChild(el('div', { class: 'toast' + (bad ? ' bad' : '') + (o.action ? ' has-act' : '') }, icon(bad ? 'alert' : 'check', 18), el('span', { text: msg }),
      o.action ? el('button', { class: 'toast-act', type: 'button', text: o.action.label, onclick: () => { t.remove(); o.action.onclick(); } }) : null));
    toastTimer = setTimeout(() => {
      t.classList.add('out');
      setTimeout(() => t.remove(), 200);
    }, o.ms || (o.action ? 6000 : bad ? 4000 : 2400));
    return t;
  }

  // 발표 조작 하나(cmd)가 서버에 닿기 전에 다른 기기에서 슬라이드가 넘어갔다: 서버는 하지 않았다(r.late). 한 것으로 알지 않게 말해 준다. r은 돌려받은 지금 장면.
  // 같은 슬라이드에서 장면만 바뀐 것(시간이 다 되어 정답이 막 나왔다)은 말하지 않는다: 누른 사람이 바란 일이 이미 일어났다
  function passedBy(cmd, r) {
    if (!r.late || !cmd.slide || !r.slide || r.slide.id === cmd.slide) return;
    toast(cmd.type === 'reset' ? '그사이 슬라이드가 넘어가서 응답은 지우지 않았어요' : '그사이 슬라이드가 넘어가서 누른 것은 하지 않았어요', { bad: true });
  }

  // ---------- 떠 있는 층(대화창·시트) 공통: 맨 위 층만 키를 받고, Tab은 그 안에서만 돌고, 닫으면 초점이 열기 전 자리로 돌아간다 ----------
  const FOCUSABLE = 'a[href], button, input:not([type=hidden]), textarea, select, [tabindex], [contenteditable]';
  const layers = [];
  function openLayer(box, close) {
    // 발표 화면에서는 Space·Enter가 곧 진행 단축키라서, 닫은 뒤 도구 버튼으로 초점을 되돌리지 않는다
    const before = location.pathname === '/present' ? null : document.activeElement;
    const me = {};
    const onKey = (e) => {
      if (layers[layers.length - 1] !== me) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        close(null);
      } else if (e.key === 'Tab') {
        const list = $$(FOCUSABLE, box).filter((n) => !n.disabled && n.tabIndex >= 0 && n.getClientRects().length);
        const at = list.indexOf(document.activeElement);
        if (list.length && !(e.shiftKey ? at <= 0 : at < 0 || at === list.length - 1)) return;
        e.preventDefault();
        if (list.length) list[e.shiftKey ? list.length - 1 : 0].focus();
      }
    };
    layers.push(me);
    document.addEventListener('keydown', onKey, true);
    box.tabIndex = -1;
    return () => {
      layers.splice(layers.indexOf(me), 1);
      document.removeEventListener('keydown', onKey, true);
      // 사라지는 동안 안쪽 버튼이 키 입력을 가로채지 않게 초점을 풀어 둔다
      if (box.contains(document.activeElement)) document.activeElement.blur();
      if (before && before.isConnected && before !== document.body && typeof before.focus === 'function') before.focus({ preventScroll: true });
    };
  }

  // ---------- 대화창 ----------
  // content는 요소(들), buttons는 [{label, kind, value, autofocus}]. 닫히면 고른 버튼의 value(그냥 닫으면 null)로 끝나는 Promise.
  // kind: 'primary'(하나만) · 'danger' · 'quiet' · ''. 중요한 버튼이 있으면 나머지는 조용한 버튼으로 그린다.
  // opts: {wide, confirm, onOpen(close), parent}
  function modal(title, content, buttons, opts) {
    return new Promise((resolve) => {
      const o = opts || {};
      let leave;
      let closed = false;
      const close = (v) => {
        if (closed) return;
        closed = true;
        leave();
        back.style.pointerEvents = 'none';
        back.classList.add('out');
        setTimeout(() => back.remove(), 160);
        resolve(v);
      };
      const list = (buttons || []).filter(Boolean);
      const strong = list.some((b) => /\b(primary|danger)\b/.test(b.kind || ''));
      const kindOf = (b) => (b.kind ? b.kind : strong ? 'quiet' : '');
      const box = el('div', { class: 'modal' + (o.wide ? ' wide' : '') + (o.confirm ? ' confirm' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        el('div', { class: 'modal-head' }, el('h2', { text: title }), el('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', onclick: () => close(null) }, icon('x'))),
        el('div', { class: 'modal-body' }, content),
        list.length ? el('div', { class: 'modal-foot' }, list.map((b) => el('button', { class: 'btn ' + kindOf(b), type: 'button', text: b.label, 'data-autofocus': b.autofocus, onclick: () => close(typeof b.value === 'function' ? b.value() : b.value) }))) : null);
      const back = el('div', { class: 'modal-back scrim', onmousedown: (e) => e.target === back && close(null) }, box);
      leave = openLayer(box, close);
      (o.parent || document.body).appendChild(back);
      (box.querySelector('[data-autofocus]') || box.querySelector('input, textarea, select, .btn.primary') || box).focus();
      if (o.onOpen) o.onOpen(close);
    });
  }
  // 확인 대화창: 한 문장 + 결과 한 줄. 지우는 일은 .btn.danger로 그리고, 그때 처음 초점은 취소에 둔다.
  const confirmBox = (title, text, okLabel, danger) => modal(title, el('p', { class: 'muted', text, style: { whiteSpace: 'pre-line' } }),
    [{ label: '취소', kind: 'quiet', value: false, autofocus: !!danger }, { label: okLabel || '확인', kind: danger ? 'danger' : 'primary', value: true, autofocus: !danger }], { confirm: true }).then((v) => !!v);

  // ---------- 아래에서 올라오는 시트 (휴대폰 Q&A, 이름 바꾸기, 리모컨 도구) ----------
  // sheet(title, content, opts) → { back, el, body, close(value), done(Promise) }
  // opts: {foot(요소), onClose(value), parent, label}. 바깥을 누르거나, 80px 넘게 끌어내리거나, Esc를 누르면 닫힌다.
  function sheet(title, content, opts) {
    const o = opts || {};
    let leave;
    let finish;
    let closed = false;
    const done = new Promise((r) => { finish = r; });
    const close = (v) => {
      if (closed) return;
      closed = true;
      leave();
      back.style.pointerEvents = 'none';
      back.classList.add('out');
      box.style.transform = '';
      box.classList.add('out');
      setTimeout(() => back.remove(), reducedMotion() ? 0 : 260);
      if (o.onClose) o.onClose(v === undefined ? null : v);
      finish(v === undefined ? null : v);
    };
    const body = el('div', { class: 'sheet-body' }, content);
    const head = el('div', { class: 'sheet-head' }, el('h2', { text: title }), el('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', onclick: () => close(null) }, icon('x')));
    const box = el('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': o.label || title }, head, body, o.foot ? el('div', { class: 'sheet-foot' }, o.foot) : null);
    const back = el('div', { class: 'sheet-back scrim', onmousedown: (e) => e.target === back && close(null) }, box);
    // 머리 부분을 잡고 끌어내리기
    let startY = null;
    let dy = 0;
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      startY = e.clientY;
      dy = 0;
      box.style.transition = 'none';
      head.setPointerCapture(e.pointerId);
    });
    head.addEventListener('pointermove', (e) => {
      if (startY === null) return;
      dy = Math.max(0, e.clientY - startY);
      box.style.transform = `translateY(${dy}px)`;
    });
    const drop = () => {
      if (startY === null) return;
      startY = null;
      box.style.transition = '';
      if (dy > 80) close(null);
      else box.style.transform = '';
    };
    head.addEventListener('pointerup', drop);
    head.addEventListener('pointercancel', drop);
    leave = openLayer(box, close);
    (o.parent || document.body).appendChild(back);
    box.focus({ preventScroll: true }); // 글 칸이 아니라 시트 자체에 둔다: 열자마자 자판이 올라오지 않는다
    return { back, el: box, body, close, done };
  }

  // 시작하기 전에 고칠 곳을 줄마다 보여 준다. 줄을 누르면 onFix(슬라이드 차례)를 부른다: 편집 화면이 그 슬라이드를 연다.
  // list: [{slide(차례), type(유형 이름), text(무엇이 빠졌는지)}]
  async function askFix(list, onFix) {
    let close;
    const at = await modal('조금만 더 채우면 시작할 수 있어요', el('ul', { class: 'fix-list' }, list.map((x, i) => el('li', null, el('button', { class: 'fix-row', type: 'button', 'data-autofocus': i === 0, onclick: () => close(x.slide) },
      el('b', { class: 'fix-no num', text: String(x.slide + 1) }), el('span', null, el('small', { text: x.type }), x.text), icon('right', 18))))), [], { onOpen: (c) => (close = c) });
    if (typeof at === 'number') onFix(at);
  }
  // 발표 시작. 같은 자료로 진행 중인 발표가 있으면 이어서 할지 새로 시작할지 묻는다.
  // mode 'again': '새로 시작'을 눌러서 온 사람이다. 이어 할지는 묻지 않고, 지금 발표가 끝난다는 것만 한 번 확인한다.
  // mode 'fresh': 묻는 일이 끝났다. 진행 중인 발표를 끝내고 시작한다.
  async function startPresentation(id, onFix, mode) {
    let r;
    try {
      r = await api('POST', `/api/presentations/${id}/sessions`, mode === 'fresh' ? { fresh: true } : {});
    } catch (e) {
      const list = (e.data && e.data.problems) || [];
      if (!list.length || !onFix) {
        await modal('아직 발표를 시작할 수 없어요', el('p', { class: 'error-text', text: e.message }), [{ label: '확인', kind: 'primary', value: null, autofocus: true }], { confirm: true });
        return false;
      }
      await askFix(list, onFix);
      return false;
    }
    if (r.live && mode === 'again') {
      const yes = await confirmBox('진행 중인 발표를 끝내고 새로 시작할까요?', `참여 코드 ${fmtCode(r.live.code)} · ${r.live.joined}명 참여\n지금 발표는 여기서 끝나고 새 참여 코드가 만들어져요. 지금까지 받은 응답은 지난 결과에 남아요.`, '새로 시작');
      return yes ? startPresentation(id, onFix, 'fresh') : false;
    }
    if (r.live) {
      const pick = await modal('진행 중인 발표가 있어요', [
        el('p', { text: `이 자료로 ${fmtAgo(r.live.startedAt)} 시작한 발표가 아직 끝나지 않았어요.` }),
        el('p', { class: 'muted', text: `참여 코드 ${fmtCode(r.live.code)} · ${r.live.joined}명 참여\n이어 하면 지금까지 받은 응답이 그대로 남아요. 새로 시작하면 그 발표는 끝나고 새 참여 코드가 만들어져요.`, style: { whiteSpace: 'pre-line' } }),
      ], [{ label: '새로 시작', value: 'fresh' }, { label: '발표 이어 하기', kind: 'primary', value: 'resume', autofocus: true }], { confirm: true });
      if (pick === 'resume') location.href = '/present?s=' + r.live.id;
      else if (pick === 'fresh') return startPresentation(id, onFix, 'fresh');
      return pick === 'resume';
    }
    location.href = '/present?s=' + r.id;
    return true;
  }

  // 버튼 옆에 뜨는 작은 메뉴. items: [{label, icon, danger, on, onclick}] (null은 건너뛰고, '-'는 구분선)
  let opened = null; // 지금 열려 있는 메뉴 {anchor, shut}
  function menu(anchor, items) {
    const again = !!opened && opened.anchor === anchor;
    if (opened) opened.shut();
    if (again) return null; // 같은 단추를 한 번 더 누르면 닫기만 한다
    const r = anchor.getBoundingClientRect();
    const shut = () => {
      opened = null;
      m.remove();
      document.removeEventListener('mousedown', off, true);
      document.removeEventListener('keydown', onKey, true);
    };
    const m = el('div', { class: 'menu', role: 'menu' }, items.filter(Boolean).map((it) => (it === '-' ? el('div', { class: 'menu-sep', role: 'separator' }) :
      el('button', { class: 'menu-item' + (it.danger ? ' danger' : '') + (it.on ? ' on' : ''), type: 'button', role: 'menuitem', 'aria-current': it.on ? 'true' : null, onclick: () => { shut(); it.onclick(); } }, it.icon ? icon(it.icon, 18) : null, el('span', { text: it.label })))));
    document.body.appendChild(m);
    const w = m.offsetWidth;
    m.style.top = Math.max(8, Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 6)) + 'px';
    const cur = m.querySelector('.on');
    if (cur) cur.scrollIntoView({ block: 'center' });
    m.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
    const off = (e) => {
      if (!m.contains(e.target) && !anchor.contains(e.target)) shut(); // 연 단추를 다시 누른 것은 menu()가 닫는다
    };
    const onKey = (e) => {
      if (!m.isConnected) return shut();
      const list = $$('.menu-item', m);
      const at = list.indexOf(document.activeElement);
      if (e.key === 'Escape') {
        e.stopPropagation();
        shut();
        if (anchor.isConnected && anchor.focus) anchor.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const next = list[(at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length] || list[0];
        if (next) next.focus();
      }
      return undefined;
    };
    opened = { anchor, shut };
    document.addEventListener('mousedown', off, true);
    document.addEventListener('keydown', onKey, true);
    return m;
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
  // 숫자에는 늘 천 단위 구분 쉼표를 넣는다.
  const fmtNum = (n) => (Number.isInteger(n) ? n.toLocaleString('ko-KR') : (Math.round(n * 100) / 100).toLocaleString('ko-KR'));
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      return false;
    }
  }

  // ---------- 살아 있는 숫자 ----------
  // LINE Seed는 숫자 폭이 제각각이고 tabular-nums가 없다. 그래서 바뀌는 숫자는 폭을 미리 잡은 상자(.numbox)에 넣고,
  // 구르는 동안에만 숫자마다 같은 폭의 칸(.dg)을 준다. 옆 글자는 움직이지 않는다.
  const digitsOf = (text) => String(text).replace(/[^0-9]/g, '').length;
  function numBox(value, digits, cls) {
    const text = typeof value === 'number' ? fmtNum(value) : String(value === undefined || value === null ? '' : value);
    const span = el('span', { class: 'numbox' + (cls ? ' ' + cls : ''), text });
    const n = Math.max(digits || 0, digitsOf(text));
    const commas = Math.floor((n - 1) / 3);
    span.style.minWidth = `${(n * 0.67 + commas * 0.3).toFixed(2)}em`;
    span._num = typeof value === 'number' ? value : Number(text.replace(/[^0-9.-]/g, '')) || 0;
    return span;
  }
  // el의 숫자를 지금 값에서 to까지 굴린다. opts: {from, duration(ms, 기본 --t-data 600), format(n) → 글자, done()}
  // 구르는 동안 부모에 .is-rolling이 붙고 숫자는 <span class="dg">로 감싸진다. 멈추면 둘 다 사라지고 평범한 글자가 남는다.
  function rollNumber(node, to, opts) {
    const o = opts || {};
    const format = o.format || fmtNum;
    const host = node.parentElement || node;
    const from = o.from !== undefined ? o.from : node._num !== undefined ? node._num : Number(String(node.textContent).replace(/[^0-9.-]/g, '')) || 0;
    cancelAnimationFrame(node._roll || 0);
    const settle = () => {
      node._num = to;
      node._roll = 0;
      node.textContent = format(to);
      if (!host.querySelector('.dg')) host.classList.remove('is-rolling');
      if (o.done) o.done();
    };
    const dur = o.duration === undefined ? 600 : o.duration;
    if (from === to || !dur || reducedMotion() || !node.isConnected) return settle();
    host.classList.add('is-rolling');
    const t0 = performance.now();
    const whole = Number.isInteger(from) && Number.isInteger(to);
    const paint = (value) => {
      clear(node);
      for (const ch of format(value)) node.append(/[0-9]/.test(ch) ? el('span', { class: 'dg', text: ch }) : document.createTextNode(ch));
    };
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      const value = from + (to - from) * e;
      node._num = whole ? Math.round(value) : value;
      if (p >= 1) return settle();
      paint(node._num);
      node._roll = requestAnimationFrame(step);
      return undefined;
    };
    node._roll = requestAnimationFrame(step);
    return undefined;
  }
  const num = { box: numBox, roll: rollNumber, fmt: fmtNum };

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
  // 무대 테마는 세 가지. 클래스는 theme-paper | theme-room | theme-night 로 .stage / .phone 의 조상(보통 body)에 붙인다.
  const THEMES = [{ id: 'paper', name: '종이' }, { id: 'room', name: '컬러 룸' }, { id: 'night', name: '나이트' }];
  // 모르는 값은 종이. (예전 여섯 가지 이름으로 저장된 자료는 서버가 읽을 때 새 이름으로 바꿔 준다.)
  const themeOf = (id) => (THEMES.some((t) => t.id === id) ? id : 'paper');
  // 슬라이드 유형 → 방 이름. .stage 와 .phone 의 data-room 에 넣는다 (컬러 룸 테마가 방마다 바탕색을 바꾼다).
  // 유형이 아닌 장면은 'lobby'(대기실), 'rank'(순위표·시상대), 'end'(마무리)를 직접 쓴다.
  const ROOM_OF = { choice: 'poll', number: 'poll', pin: 'poll', wordcloud: 'cloud', cloud: 'cloud', open: 'open', scale: 'scale', grid: 'scale', ranking: 'rank', points: 'rank', quiz: 'quiz', qna: 'qna', content: 'content' };
  const roomOf = (type) => ROOM_OF[type] || 'content';
  const typeTile = (type, size) => el('span', { class: `type-tile tone-${(TYPES[type] || TYPES.content).tone}` + (size && size < 18 ? ' sm' : '') }, icon((TYPES[type] || TYPES.content).icon, size || 18));

  // ---------- 슬라이드 축소판: 실제 무대 마크업을 작은 --u 로 그린다 ----------
  // 축소판 상자(.mini-wrap)가 놓인 자리의 너비에 맞춰 안쪽 무대의 크기를 정한다.
  //  기본: u=5px(889×500)로 짠 뒤 통째로 줄인다 → 글자가 브라우저 최소 크기에 걸리지 않고, 테두리도 함께 가늘어진다.
  //  direct: --u 를 실제 값(너비/177.78)으로 준다 → 편집 캔버스처럼 큰 자리. 테두리는 정수 픽셀로 맞춘다.
  function fitMini(wrap, direct) {
    const stage = wrap.firstElementChild;
    if (!stage) return () => {};
    if (direct) wrap.dataset.mini = 'direct';
    const fit = () => {
      const W = wrap.clientWidth;
      if (!W) return;
      if (wrap.dataset.mini === 'direct') {
        const u = W / 177.78;
        stage.style.setProperty('--u', u + 'px');
        stage.style.setProperty('--st-key-w', (u >= 3.6 ? 2 : 1) + 'px');
        stage.style.setProperty('--st-lift', (u >= 3.6 ? 2 : 1) + 'px');
        stage.style.transform = '';
      } else {
        stage.style.setProperty('--u', '5px');
        stage.style.transform = `scale(${W / (177.78 * 5)})`;
      }
      if (wrap._draw && !wrap._drawn) {
        wrap._drawn = true;
        wrap._draw();
      }
    };
    fit();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(fit);
      ro.observe(wrap);
      return () => ro.disconnect();
    }
    g.addEventListener('resize', fit);
    return () => g.removeEventListener('resize', fit);
  }
  // 질문 길이 → 크기 이름. 무대(.st-q)·편집 캔버스(.cv-q)·축소판(.mini-q)이 모두 이 함수로 정해서 셋의 줄바꿈이 같다
  const questionTier = (t) => ((n) => (n <= 20 ? '' : n <= 36 ? ' m' : n <= 90 ? ' l' : ' xl'))(String(t).length);
  const SAMPLE_QNA = [
    { id: 'a', text: '참가자가 올린 질문이 공감 순으로 나타나요', votes: 8, status: 'visible', at: 1 },
    { id: 'b', text: '다음 일정은 언제인가요?', votes: 5, status: 'visible', at: 2 },
    { id: 'c', text: '자료는 어디에서 볼 수 있나요?', votes: 3, status: 'visible', at: 3 },
  ];
  // mini(slide, fallbackTitle, opts) → <div class="mini-wrap"><div class="stage mini" data-room>질문 + 차트</div></div>
  //  slide: {id?, type, question, config}. 차트는 viz.js(Viz.draw / Viz.sample / Viz.qna)가 그린다: 무대와 같은 그림이 작게 나온다.
  //  opts: {theme: 'paper'|'room'|'night'(예전 이름도 됨), tally(없으면 예시 응답), seed, direct, empty(true면 차트 없이 질문만)}
  //  부모는 position: relative + 16:9 여야 한다(.cover, .deck-thumb). viz.js가 없거나 그리다 실패하면 질문만 보인다.
  let miniSeq = 0;
  const blankArt = (layout, titled) => {
    const line = (w) => el('i', { style: { '--w': w } });
    const say = (t, cls) => el('b', { class: 'disp' + (cls ? ' ' + cls : ''), text: t });
    const title = titled ? null : say('제목을 입력해 주세요');
    return el('div', { class: 'mini-blank is-' + (layout || 'paragraph') },
      layout === 'heading' ? [title, line('52%')]
        : layout === 'quote' ? [say('\u201c', 'big'), line('78%'), line('46%')]
          : layout === 'number' ? [say('00', 'big'), line('52%')]
            : layout === 'image' ? [title, el('span', { class: 'pic' }, icon('image', 24))]
              : layout === 'bullets' ? [title, ['62%', '48%', '56%'].map((w) => el('span', { class: 'li' }, el('em'), line(w)))]
                : [title, line('92%'), line('86%'), line('54%')]);
  };
  function mini(slide, fallbackTitle, opts) {
    const o = opts || {};
    const s = slide || { type: 'content', question: '', config: {} };
    const c = s.config || {};
    const room = o.room || roomOf(s.type);
    const question = s.question || '';
    const shown = question || fallbackTitle || '';
    const stage = el('div', { class: 'stage mini', 'data-room': room });
    const wrap = el('div', { class: 'mini-wrap' + (o.theme ? ' theme-' + themeOf(o.theme) : ''), 'aria-hidden': 'true' }, stage);
    // 제목을 차트 쪽이 직접 그리는 슬라이드는 위에 질문을 따로 쓰지 않는다. viz.js가 Viz.ownsTitle(slide)를 내놓으면 그 답을 따른다.
    const ownTitle = g.Viz && typeof g.Viz.ownsTitle === 'function' ? !!g.Viz.ownsTitle(s) : s.type === 'content' && ['heading', 'quote', 'number', 'join'].includes(c.layout);
    if (shown && !ownTitle) stage.append(el('h1', { class: 'mini-q disp' + questionTier(shown) + (question ? '' : ' ph'), text: shown }));
    const box = stage.appendChild(el('div', { class: 'mini-viz' }));
    // 아직 아무것도 적지 않은 내용 슬라이드는 빈 네모 대신 모양을 흐리게 그린다: 목록인지 이미지인지 축소판만 보고 알 수 있게
    const blank = s.type === 'content' && c.layout !== 'join' && !question && !c.body && !c.imageId && !c.big;
    wrap._draw = () => {
      const V = g.Viz;
      if (o.empty || (!V && !blank)) return;
      if (blank) {
        put(box, blankArt(c.layout, !!fallbackTitle && !ownTitle));
        return;
      }
      try {
        const view = Object.assign({}, s, { id: s.id || 'mini' + (++miniSeq), config: c, question: ownTitle ? question || fallbackTitle || '' : question });
        if (s.type === 'qna') V.qna(box, o.qna || SAMPLE_QNA, view.id + ':qna', { fit: true, mini: true });
        else V.draw(box, view, o.tally !== undefined ? o.tally : V.sample(view, o.seed || 7), { fit: true, mini: true, small: wrap.clientWidth < 260, reveal: s.type === 'choice' && (c.correct || []).length > 0, join: () => el('div', { class: 'mini-join' }, qrSvg(location.origin + '/')) });
      } catch (e) {
        clear(box); // 그림을 못 그려도 쪽은 멈추지 않는다
      }
    };
    fitMini(wrap, !!o.direct);
    return wrap;
  }

  // QR 코드를 SVG로 그린다(외부 서비스 호출 없음). 잉크색 점, 늘 밝은 바탕(--fill-paper) 위에.
  // opts.margin: 둘레의 빈 칸 수(기본 2). 이미 여백이 있는 카드 안에 넣을 때는 0.
  function qrSvg(text, opts) {
    const margin = opts && opts.margin !== undefined ? opts.margin : 2;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'qr-svg');
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'QR 코드');
    if (typeof g.qrcode !== 'function') {
      svg.setAttribute('viewBox', '0 0 1 1');
      return svg;
    }
    const qr = g.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
    svg.setAttribute('viewBox', `0 0 ${n + margin * 2} ${n + margin * 2}`);
    const bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('width', '100%');
    bg.setAttribute('height', '100%');
    bg.setAttribute('fill', '#fffdf8');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', '#2b2d3a');
    svg.append(bg, p);
    return svg;
  }

  // ---------- 머리글 ----------
  // 로고 + 이름. opts.word === false 면 로고만.
  const brand = (href, opts) => el(href ? 'a' : 'span', { class: 'brand', href, 'aria-label': href ? '라이브폴' : null }, logo(), opts && opts.word === false ? null : el('span', { class: 'brand-word', text: '라이브폴' }));
  // 계정마다 늘 같은 캐릭터가 나오게 이름에서 코드를 만든다.
  function userAvatar(user) {
    const key = String((user && (user.login || user.name || user.id)) || '');
    let h = 7;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    const A = g.Avatars;
    if (!A) return el('span', { class: 'user-dot', text: ((user && user.name) || '?').slice(0, 1) });
    return A.el(`${h % A.count}-${(h >>> 5) % A.bgs}-1`);
  }
  // 스튜디오 머리글.
  //  topbar(user)                 → 로고 · 메뉴(내 발표 자료, 관리) · 참여 코드로 들어가기 · 계정
  //  topbar(user, center, right)  → 편집 화면처럼 가운데를 직접 채우는 좁은 머리글: 목록으로 · 로고 · center · right · 계정
  //  opts: {nav: false(메뉴 숨김), door: false(참여 링크 숨김), back: '/app'(돌아갈 곳), home: '/app'(로고가 가는 곳), compact, account}
  //  720px 아래에서는 메뉴가 지금 보기 이름을 단 버튼(.nav-pick) 하나로 접힌다. 누르면 모든 보기가 나온다.
  //  좁은 머리글에는 계정 버튼을 두지 않는다(오른쪽 끝은 그 화면의 가장 중요한 버튼 자리). 꼭 필요하면 opts.account: true.
  function topbar(user, center, right, opts) {
    const o = opts || {};
    const compact = o.compact !== undefined ? !!o.compact : !!center;
    const path = location.pathname;
    // 보기 메뉴는 어느 쪽에서나 같다: 내 발표 자료 · 템플릿 · 지난 결과 (· 관리). 템플릿과 지난 결과는 홈(/app)의 보기다.
    const view = path === '/app' ? location.hash.replace(/^#/, '').split('=')[0] : '';
    const links = [
      { href: '/app', label: '내 발표 자료', on: (path === '/app' && view !== 'templates' && view !== 'runs') || path === '/edit' },
      { href: '/app#templates', label: '템플릿', on: view === 'templates' },
      { href: '/app#runs', label: '지난 결과', on: view === 'runs' || path === '/results' },
    ];
    if (user && user.role === 'admin') links.push({ href: '/admin', label: '관리', on: path === '/admin' });
    const showAccount = o.account !== undefined ? !!o.account : !compact;
    const account = user && showAccount ? el('button', { class: 'user-chip', type: 'button', 'aria-label': '계정 메뉴', 'aria-haspopup': 'menu', onclick: (e) => menu(e.currentTarget, [
      user.role === 'admin' ? { label: '관리', icon: 'sliders', onclick: () => (location.href = '/admin') } : null,
      { label: '내 발표 자료', icon: 'tContent', onclick: () => (location.href = '/app') },
      { label: '비밀번호 바꾸기', icon: 'lock', onclick: () => (location.href = '/app#account') },
      { label: '접속 시험', icon: 'flask', onclick: () => (location.href = '/check') },
      '-',
      { label: '로그아웃', icon: 'logout', onclick: async () => { await api('POST', '/api/logout', {}); location.href = '/login'; } },
    ]) }, userAvatar(user), compact ? null : el('span', { class: 'user-name', text: user.name }), icon('down', 16)) : null;
    const door = o.door === false || compact ? null : el('a', { class: 'btn sm quiet door-link', href: '/', 'aria-label': '참여 코드로 들어가기' }, icon('phone', 16), el('span', { text: '참여 코드로 들어가기' }));
    return el('header', { class: 'topbar' + (compact ? ' compact' : '') },
      compact ? el('a', { class: 'btn sm quiet', href: o.back || '/app', 'aria-label': '목록으로' }, icon('back', 18)) : null,
      brand(o.home || '/app', { word: !compact }),
      compact || o.nav === false ? null : el('nav', { class: 'topbar-nav', 'aria-label': '메뉴' }, links.map((l) => el('a', { href: l.href, class: l.on ? 'on' : null, 'aria-current': l.on ? 'page' : null, text: l.label }))),
      compact || o.nav === false ? null : navPick(),
      el('div', { class: 'topbar-center' }, center || null),
      el('div', { class: 'topbar-right' }, right || null, door, door && account ? el('span', { class: 'topbar-sep' }) : null, account));
  }
  // 좁은 화면의 보기 메뉴. 어느 보기가 켜져 있는지는 늘 옆의 메뉴(.topbar-nav)에서 읽는다
  function navPick() {
    const name = el('span');
    const b = el('button', { class: 'nav-pick', type: 'button', 'aria-haspopup': 'menu', onclick: () => menu(b, $$('.topbar-nav a', b.parentElement).map((a) => ({ label: a.textContent, on: a.classList.contains('on'), onclick: () => a.click() }))) }, name, icon('down', 16));
    b.sync = () => {
      const on = $('.topbar-nav a.on', b.parentElement);
      name.textContent = on ? on.textContent : '메뉴';
      b.setAttribute('aria-label', on ? `메뉴 · 지금 보는 곳: ${on.textContent}` : '메뉴');
    };
    Promise.resolve().then(b.sync);
    return b;
  }
  async function requireUser() {
    const r = await api('GET', '/api/me');
    return r.user;
  }

  // ---------- 비어 있음 · 불러오는 중 ----------
  const faceOf = (code) => (g.Avatars ? g.Avatars.face(code) : null);
  // emptyState({code, title, text, action}) → 홀로 선 캐릭터 + 제목 하나 + 한 줄 + 버튼은 많아야 하나
  function emptyState(o) {
    const q = o || {};
    return el('div', { class: 'empty' }, faceOf(q.code || HOST), q.title ? el('h2', { text: q.title }) : null, q.text ? el('p', { text: q.text }) : null, q.action || null);
  }
  // loading(text) → 진행자 별 + 깜빡이는 점 세 개 (돌아가는 바퀴는 쓰지 않는다)
  function loading(text) {
    return el('div', { class: 'loading', role: 'status' }, faceOf(HOST), el('div', { class: 'loading-dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), el('p', { text: text || '불러오는 중이에요' }));
  }

  g.LP = { $, $$, el, put, clear, api, icon, logo, crown, HOST, reactionIcon, REACTIONS, toast, passedBy, modal, confirmBox, sheet, menu, qs, fmtDate, fmtAgo, fmtCode, fmtNum, copyText,
    num, rollNumber, TYPES, TYPE_NAMES, THEMES, themeOf, roomOf, typeTile, mini, fitMini, questionTier, qrSvg, brand, userAvatar, topbar, requireUser, startPresentation, askFix, emptyState, loading, reducedMotion, onFonts };
})(window);
