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
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else if (k === 'value') e.value = v;
        else if (k === 'checked' || k === 'disabled' || k === 'selected') e[k] = !!v;
        else e.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid === null || kid === undefined || kid === false) continue;
      e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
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

  let toastWrap;
  function toast(msg, bad) {
    if (!toastWrap) toastWrap = document.body.appendChild(el('div', { class: 'toast-wrap' }));
    const t = toastWrap.appendChild(el('div', { class: 'toast' + (bad ? ' bad' : ''), text: msg }));
    setTimeout(() => t.remove(), bad ? 5000 : 2600);
  }
  const qs = (k) => new URLSearchParams(location.search).get(k);
  const pad = (n) => String(n).padStart(2, '0');
  function fmtDate(t) {
    if (!t) return '';
    const d = new Date(t);
    return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  const fmtCode = (c) => String(c).replace(/^(\d{3})(\d{3})$/, '$1 $2');

  const TYPE_NAMES = { content: '내용', choice: '객관식 투표', wordcloud: '워드클라우드', open: '주관식', scale: '척도', ranking: '순위 매기기', quiz: '퀴즈', qna: 'Q&A' };
  const TYPE_HELP = {
    choice: '보기 중에서 고르기', wordcloud: '짧은 단어 모으기', open: '자유롭게 적기', scale: '항목별 점수 매기기',
    ranking: '보기의 순서 정하기', quiz: '정답 맞히기, 점수 경쟁', qna: '질문 받고 공감 모으기', content: '설명·이미지 보여 주기',
  };
  const PHASE_NAMES = { wait: '곧 시작합니다', show: '', open: '응답을 받고 있습니다', closed: '응답 마감', result: '결과', board: '순위' };

  // QR 코드를 SVG로 그린다(외부 서비스 호출 없음).
  function qrSvg(text) {
    const qr = g.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 2} ${r + 2}h1v1h-1z`;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${n + 4} ${n + 4}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    const bg = document.createElementNS(svg.namespaceURI, 'rect');
    bg.setAttribute('width', '100%');
    bg.setAttribute('height', '100%');
    bg.setAttribute('fill', '#fff');
    const p = document.createElementNS(svg.namespaceURI, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', '#111');
    svg.append(bg, p);
    return svg;
  }

  // 발표자용 화면 머리글
  function topbar(user, extra) {
    return el('header', { class: 'topbar' },
      el('a', { class: 'brand', href: '/app' }, el('i'), '라이브폴'),
      el('div', { class: 'grow' }),
      extra || null,
      user && user.role === 'admin' ? el('a', { class: 'btn ghost sm', href: '/admin', text: '관리' }) : null,
      user ? el('span', { class: 'muted small nowrap', text: user.name }) : null,
      user ? el('button', { class: 'btn ghost sm', text: '로그아웃', onclick: async () => { await api('POST', '/api/logout', {}); location.href = '/login'; } }) : null
    );
  }
  async function requireUser() {
    const r = await api('GET', '/api/me');
    return r.user;
  }

  g.LP = { $, $$, el, put, clear, api, toast, qs, fmtDate, fmtCode, TYPE_NAMES, TYPE_HELP, PHASE_NAMES, qrSvg, topbar, requireUser };
})(window);
