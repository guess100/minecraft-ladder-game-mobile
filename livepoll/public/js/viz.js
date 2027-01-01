'use strict';
// 결과 시각화: 무대의 결과 칸, 그리고 그것을 작게 다시 쓰는 휴대폰·리모컨·결과 보고서·편집 축소판.
// 원칙
//  - 같은 슬라이드에서는 요소를 다시 만들지 않는다. 보기 번호·단어·응답 id로 찾아 값만 고친다(ensure + Map).
//    그래야 1초마다 오는 집계에 막대가 자라고, 숫자가 구르고, 카드와 줄이 제자리에서 옮겨 간다(FLIP).
//  - 색은 보기 번호대로 --c1..--c8 (보기 i = 색 i: 휴대폰 버튼, 무대 막대, 퀴즈 타일이 같다).
//  - 크기는 CSS가 무대 단위(--u)로 잡는다. 여기서는 글자 크기를 재어 맞추지 않는다. 넘칠 때만 통째로 줄인다(fitScale).
//  - 축소판(o.mini)과 '움직임 줄이기'에서는 움직임과 마우스 값을 끈다.
// 부르는 쪽이 줄 수 있는 것(o): fit(높이가 정해진 칸), compact(휴대폰·리모컨), mini(축소판), reveal(정답 공개),
//   collect(응답을 모으는 중: 오른쪽에 진행자 칸이 있으니 막대를 짧게 잰다) + total(방에 있는 사람 수),
//   onItem(card, item), onWord(span, word), join(), final, highlight, empty, lockup(false면 정답 공개의 큰 숫자를 그리지 않는다)
(function (g) {
  const LP = g.LP;
  const { el, clear, icon } = LP;
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const num = (n) => (Number.isInteger(n) ? n.toLocaleString('ko-KR') : (Math.round(n * 10) / 10).toLocaleString('ko-KR'));
  const people = (n) => `${num(n)}명`;
  const C = (i) => `var(--c${(i % 8) + 1})`;
  const clamp01 = (x) => Math.max(0, Math.min(1, x || 0));
  const EASE = 'cubic-bezier(.2, .8, .2, 1)';
  const T_DATA = 600;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs, ...kids) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v);
    for (const kid of kids.flat()) if (kid) e.append(kid);
    return e;
  };
  const ic = (name) => icon(name, 24);
  const reduced = () => (LP.reducedMotion ? LP.reducedMotion() : false);
  function hashOf(s) {
    let h = 0;
    const str = String(s);
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
    return Math.abs(h);
  }
  const avatar = (code, cls) => (g.Avatars && code !== undefined && code !== null ? g.Avatars.el(code, cls) : null);
  const face = (code, cls) => (g.Avatars ? g.Avatars.face(code, cls) : null);

  // ----- 지금 그리는 자리 -----
  let cx = { fit: false, compact: false, mini: false, solo: false, still: false, collect: false, total: 0 };
  function begin(root, o) {
    const stage = root.closest('.stage');
    const mini = !!o.mini || !!(stage && stage.classList.contains('mini'));
    cx = {
      fit: !!o.fit && !o.compact, compact: !!o.compact, mini, solo: !stage, still: mini || reduced(),
      collect: o.collect !== undefined ? !!o.collect : !!root.closest('.collecting, .is-collecting, [data-collect="1"]'),
      total: Number(o.total) || 0,
    };
    const cl = root.classList;
    cl.add('vz');
    cl.toggle('vz-fit', cx.fit);
    cl.toggle('vz-solo', cx.solo);
    cl.toggle('vz-compact', cx.compact);
    cl.toggle('vz-still', cx.still);
    soloUnit(root);
    tipCheck();
  }
  // 무대(.stage) 밖인데 높이가 정해진 칸이면 칸 크기에서 --u를 정해 준다(무대와 같은 비례로 그려진다).
  function soloUnit(root) {
    if (cx.solo && cx.fit) {
      const set = () => {
        const w = root.clientWidth;
        const h = root.clientHeight;
        if (w > 0 && h > 0) root.style.setProperty('--u', Math.max(1, Math.min(w / 162, h / 62)).toFixed(3) + 'px');
      };
      set();
      if (!root._vzRO && typeof ResizeObserver === 'function') {
        root._vzRO = new ResizeObserver(set);
        root._vzRO.observe(root);
      }
    } else if (root._vzRO) {
      root._vzRO.disconnect();
      root._vzRO = null;
      root.style.removeProperty('--u');
    }
  }
  // 1u가 몇 px인지(배치를 계산하는 차트용). .vz-cloud 처럼 font-size: var(--u)인 요소에서 읽는다.
  function unitOf(node) {
    const probe = node.appendChild(el('i', { style: { position: 'absolute', width: 'calc(var(--u) * 100)', height: '0', visibility: 'hidden' } }));
    const w = probe.getBoundingClientRect().width;
    const ow = probe.offsetWidth;
    probe.remove();
    return (ow || w) / 100 || 1;
  }

  function ensure(root, key, build) {
    if (root.dataset.vkey !== key || !root._v) {
      hideTip();
      for (const off of root._vOff || []) off();
      root._vOff = [];
      clear(root);
      root.dataset.vkey = key;
      root._v = build() || {};
      root._v.fresh = true;
    } else root._v.fresh = false;
    return root._v;
  }
  const onLeave = (root, fn) => (root._vOff = root._vOff || []).push(fn);

  // ----- 글꼴이 늦게 오면 다시 맞춘다 -----
  // 글자 폭을 재서 정하는 것(단어 자리, 쪽지 줄 수, 넘침 줄이기)은 글꼴 조각이 도착하기 전에 그리면 어긋난다.
  // 한 번만 그리는 축소판도 있으므로, 글꼴이 새로 오면 화면에 남아 있는 그림을 마지막 자료로 한 번 더 그린다.
  const emCache = new Map(); // 단어 폭(글꼴 크기 1 기준)
  const liveRoots = new Set();
  function remember(root, again, o) {
    root._vzAgain = o && o.noAutoRedraw ? null : again; // 편집 캔버스처럼 스스로 다시 그리는 곳은 noAutoRedraw로 끈다
    liveRoots.add(root);
    if (liveRoots.size > 300) for (const r of liveRoots) if (!r.isConnected) liveRoots.delete(r);
  }
  let fontTimer = 0;
  if (document.fonts && document.fonts.addEventListener) {
    document.fonts.addEventListener('loadingdone', () => {
      clearTimeout(fontTimer);
      fontTimer = setTimeout(() => {
        emCache.clear();
        for (const r of [...liveRoots]) {
          if (!r.isConnected) {
            liveRoots.delete(r);
            continue;
          }
          if (r._v) {
            r._v.sig = ''; // 단어 자리 다시 재기
            r._v.len = 0; // 쪽지 글자 단계 다시 고르기
          }
          try {
            if (r._vzAgain) r._vzAgain();
          } catch (e) { /* 다시 그리기는 덤이다 */ }
        }
      }, 80);
    });
  }

  // ----- 마우스를 올리면 뜨는 값 (발표자가 정확한 수를 확인할 때) -----
  // 슬라이드가 바뀌거나 그림이 다시 지어지면 반드시 사라진다. 가리키는 요소가 없어졌는데 남아 있는 일이 없도록 그릴 때마다 확인한다.
  let tipEl = null;
  let tipOwner = null;
  let tipTimer = 0;
  function hideTip() {
    clearTimeout(tipTimer);
    tipOwner = null;
    if (tipEl) tipEl.classList.remove('is-on');
  }
  function tipCheck() {
    if (!tipOwner) return;
    if (!tipOwner.isConnected || !tipOwner.matches(':hover')) hideTip();
    else paintTip();
  }
  function paintTip() {
    const d = tipOwner && tipOwner._tip && tipOwner._tip();
    if (!d || !tipEl) return false;
    if (tipEl.firstChild.textContent !== d[0]) tipEl.firstChild.textContent = d[0];
    if (tipEl.lastChild.textContent !== d[1]) tipEl.lastChild.textContent = d[1];
    return true;
  }
  function showTip(node, x, y) {
    if (!tipEl) {
      tipEl = document.body.appendChild(el('div', { class: 'vz-tip', role: 'tooltip' }, el('b'), el('span')));
      // 화면이 넘어가는 모든 계기에서 지운다
      g.addEventListener('keydown', hideTip, true);
      g.addEventListener('pointerdown', hideTip, true);
      g.addEventListener('scroll', hideTip, true);
      g.addEventListener('blur', hideTip);
    }
    tipOwner = node;
    if (!paintTip()) return hideTip();
    tipEl.classList.add('is-on');
    const w = tipEl.offsetWidth;
    tipEl.style.left = Math.max(8, Math.min(g.innerWidth - w - 8, x - w / 2)) + 'px';
    tipEl.style.top = Math.max(8, y - tipEl.offsetHeight - 14) + 'px';
    clearTimeout(tipTimer);
    tipTimer = setTimeout(hideTip, 2500); // 마우스가 멈추면 곧 사라진다
    return undefined;
  }
  function bindTip(node, get) {
    node._tip = get;
    if (node._tipBound || cx.mini) return;
    node._tipBound = true;
    node.addEventListener('pointermove', (e) => showTip(node, e.clientX, e.clientY));
    node.addEventListener('pointerleave', hideTip);
  }

  // ----- 움직임 도구 -----
  // 숫자를 지금 값에서 굴린다(공용 LP.rollNumber). 멈춘 자리(축소판 등)에서는 바로 쓴다.
  function setNum(node, to, fmt) {
    if (node._to === to) return;
    node._to = to;
    const f = fmt || num;
    if (cx.still || !LP.rollNumber || !node.isConnected) {
      node.textContent = f(to);
      node._num = to;
      return;
    }
    LP.rollNumber(node, to, { format: f, duration: T_DATA });
  }
  const setText = (node, text) => {
    if (node.textContent !== text) node.textContent = text;
  };
  // FLIP: 바꾸기 전 자리를 재고, 바꾼 뒤 예전 자리에서 새 자리로 미끄러지게 한다.
  function flip(nodes, mutate, opts) {
    const o = opts || {};
    if (cx.still || !nodes.length || typeof Element.prototype.animate !== 'function') return mutate();
    const first = new Map();
    for (const n of nodes) if (n && n.isConnected) first.set(n, n.getBoundingClientRect());
    mutate();
    let i = 0;
    for (const [n, a] of first) {
      if (!n.isConnected) continue;
      const b = n.getBoundingClientRect();
      if (!b.width || !a.width) continue;
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      const s = o.scale ? a.width / b.width : 1;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(s - 1) < 0.01) continue;
      n.animate([{ transform: `translate(${dx}px, ${dy}px)` + (s !== 1 ? ` scale(${s})` : ''), transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }],
        { duration: o.duration || T_DATA, easing: EASE, delay: o.stagger ? o.stagger(n, i) : 0, fill: 'backwards' });
      i++;
    }
    return undefined;
  }
  function popIn(node, cls) {
    if (cx.still) return;
    node.classList.add(cls || 'is-in');
    setTimeout(() => node.classList.remove(cls || 'is-in'), 800);
  }
  // 값 배열을 지금 값에서 목표까지 옮기며 매 프레임 그린다(도넛 조각, 거미줄 꼭짓점).
  function tween(st, to, paint) {
    cancelAnimationFrame(st.raf || 0);
    const from = st.cur && st.cur.length === to.length ? st.cur.slice() : to.map(() => 0);
    if (cx.still) {
      st.cur = to.slice();
      return paint(st.cur);
    }
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / T_DATA);
      const e = 1 - Math.pow(1 - p, 3);
      st.cur = to.map((v, i) => from[i] + (v - from[i]) * e);
      paint(st.cur);
      if (p < 1) st.raf = requestAnimationFrame(step);
    };
    st.cur = from;
    paint(from);
    st.raf = requestAnimationFrame(step);
    return undefined;
  }
  // 내용이 칸보다 커질 때만(보기 10개에 긴 글 등) 통째로 줄인다. 평소에는 아무 일도 하지 않는다.
  function overflows(wrap) {
    // 가운데로 모은 배치는 위아래로 똑같이 넘쳐서 scrollHeight에 절반만 잡힌다. 잴 때만 위로 붙인다(.vz-measure).
    wrap.classList.add('vz-measure');
    const ch = wrap.clientHeight;
    const sh = wrap.scrollHeight;
    wrap.classList.remove('vz-measure');
    return ch && sh > ch + 1 ? sh / ch : 0;
  }
  function fitScale(root, wrap) {
    if (!wrap || !wrap.isConnected) return;
    if (wrap.style.zoom) wrap.style.zoom = '';
    if (!cx.fit) return;
    let k = 1;
    for (let i = 0; i < 3; i++) {
      const over = overflows(wrap);
      if (!over) break;
      k = Math.max(0.4, (k / over) * 0.985);
      wrap.style.zoom = k.toFixed(3);
    }
  }
  // 칸 안쪽 높이(안쪽 여백을 뺀)를 u 단위로
  function innerH(root, u) {
    const cs = getComputedStyle(root);
    return Math.max(0, root.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0)) / u;
  }

  function emptyNote(text, host) {
    return el('div', { class: 'vz-empty' }, host === false || cx.compact ? null : face(LP.HOST), el('span', { text }));
  }
  function setEmpty(host, isEmpty, text, withHost) {
    const cur = host.querySelector(':scope > .vz-empty');
    host.classList.toggle('is-empty', !!isEmpty);
    if (isEmpty && !cur) host.appendChild(emptyNote(text, withHost));
    else if (!isEmpty && cur) cur.remove();
    else if (isEmpty && cur) setText(cur.lastChild, text);
  }
  const lockup = (value, a, b, cls) => {
    const numEl = el('b', { class: 'numbox' });
    const box = el('p', { class: 'vz-lock' + (cls ? ' ' + cls : '') }, numEl, el('span', null, a, el('b', { text: b })));
    box._num = numEl;
    if (value !== undefined) numEl.textContent = typeof value === 'number' ? num(value) : value;
    return box;
  };
  const badge = () => el('span', { class: 'vz-badge' }, ic('check'), '정답');
  const sizeTier = (text, a, b) => (String(text).length <= a ? '' : String(text).length <= b ? 'sz-m' : 'sz-l');

  // =====================================================================
  // 막대 (객관식 가로·세로, 순위, 100점 나누기, 입력형 퀴즈의 답)
  // items: [{id, n(막대 안 번호), label, ci(색 번호), p(0~1 길이), main:{v, unit, fmt}|{text}, sub, tip:[값, 이름], ok, dim, zero}]
  // o: {cls, collect, bump, empty}
  // =====================================================================
  function rows(root, key, items, o) {
    const v = ensure(root, key, () => ({ wrap: root.appendChild(el('div', { class: 'vz-rows' + (o.cls ? ' ' + o.cls : '') })), map: new Map() }));
    const wrap = v.wrap;
    const n = items.length;
    wrap.style.setProperty('--n', String(Math.max(1, n)));
    wrap.dataset.n = n <= 5 ? 'few' : n <= 8 ? 'mid' : 'many';
    // 모으기가 끝나 진행자 칸이 비면 세로 막대는 가운데로 옮겨 간다: 그 이동도 미끄러지게
    const shift = !v.fresh && wrap.classList.contains('is-vert') && wrap.classList.contains('is-collect') !== !!o.collect;
    if (!shift) wrap.classList.toggle('is-collect', !!o.collect);
    const setOrder = (r, pos) => {
      r.pos = pos;
      // 줄은 display: contents 라서 순서는 자식(이름 칸, 막대 칸)에도 준다
      r.row.style.order = r.lab.style.order = r.cell.style.order = pos;
      r.row.style.setProperty('--i', String(pos));
    };
    const seen = new Set();
    let reorder = false;
    let made = 0;
    items.forEach((it, pos) => {
      seen.add(it.id);
      let r = v.map.get(it.id);
      if (!r) {
        const lab = el('div', { class: 'vz-row-label' }, el('span', { text: it.label }));
        const nEl = el('b', { class: 'vz-row-n' });
        const bar = el('div', { class: 'vz-row-bar' }, nEl);
        const numEl = el('span', { class: 'vz-n' });
        const unit = document.createTextNode('');
        const main = el('b', { class: 'vz-row-val' }, numEl, unit);
        const sub = el('span', { class: 'vz-row-sub' });
        const cell = el('div', { class: 'vz-row-cell' }, bar, el('div', { class: 'vz-val' }, main, sub));
        const row = el('div', { class: 'vz-row' + (it.zero ? ' is-zero' : '') }, lab, cell); // 값이 0인 줄은 처음부터 값 없이 그린다("0명"이 비쳤다 사라지지 않게)
        r = { row, lab, cell, bar, nEl, numEl, unit, sub, badge: null };
        v.map.set(it.id, r);
        wrap.appendChild(row);
        setOrder(r, pos);
        made++;
      } else if (r.pos !== pos) reorder = true;
      r.next = pos;
      r.it = it;
    });
    for (const [id, r] of v.map) {
      if (!seen.has(id)) {
        r.row.remove();
        v.map.delete(id);
      }
    }
    const live = [...v.map.values()];
    const place = () => {
      wrap.classList.toggle('is-collect', !!o.collect);
      live.forEach((r) => setOrder(r, r.next));
    };
    if (reorder || shift) flip(live.flatMap((r) => [r.lab, r.cell]), place);
    else place();
    if ((v.fresh || made) && !cx.still) void wrap.offsetWidth; // 새 막대는 0에서 자라게 한다
    for (const r of live) {
      const it = r.it;
      r.row.style.setProperty('--p', clamp01(it.p).toFixed(4));
      r.row.style.setProperty('--c', it.color || C(it.ci));
      setText(r.nEl, String(it.n));
      setText(r.lab.firstChild, it.label);
      if (it.main.text !== undefined) {
        setText(r.numEl, it.main.text);
        r.numEl._to = undefined;
        r.unit.nodeValue = '';
      } else {
        setNum(r.numEl, it.main.v, it.main.fmt);
        r.unit.nodeValue = it.main.unit || '';
      }
      setText(r.sub, it.sub || '');
      r.row.classList.toggle('is-zero', !!it.zero);
      r.row.classList.toggle('is-ok', !!it.ok);
      r.row.classList.toggle('is-dim', !!it.dim);
      if (it.ok && !r.badge) {
        r.badge = r.bar.appendChild(badge());
        if (!v.fresh) popIn(r.badge);
      } else if (!it.ok && r.badge) {
        r.badge.remove();
        r.badge = null;
      }
      // 새 응답이 들어온 막대는 한 번 움찔한다
      const val = it.main.v;
      if (o.bump && !v.fresh && !cx.still && r.lastV !== undefined && val > r.lastV && r.bar.animate) {
        const ax = wrap.classList.contains('is-vert') ? 'scaleY' : 'scaleX';
        r.bar.animate([{ transform: `${ax}(1)` }, { transform: `${ax}(1.04)` }, { transform: `${ax}(1)` }], { duration: 180, easing: 'ease-out' });
      }
      r.lastV = val;
      bindTip(r.cell, () => r.it.tip);
      bindTip(r.lab, () => r.it.tip);
    }
    setEmpty(wrap, !n, o.empty || '응답이 들어오면 여기에 나타나요');
    fitScale(root, wrap);
  }

  // 객관식 막대. 짧은 보기(모두 6자 이하, 6개까지)는 세워서, 그 밖에는 눕혀서 그린다.
  function choiceBars(root, slide, t, key, o) {
    const c = slide.config;
    const opts = c.options || [];
    const counts = opts.map((_, i) => (t && t.counts ? t.counts[i] || 0 : 0));
    const n = t ? t.n || 0 : 0;
    const max = Math.max(0, ...counts);
    // 모으는 동안에는 방 전체에서 차지하는 몫으로, 결과를 볼 때는 1등에 견주어 잰다
    const base = cx.collect ? Math.max(max, cx.total, 1) : Math.max(max, 1);
    const vert = !cx.solo && !cx.compact && opts.length <= 6 && opts.every((x) => String(x).length <= 6);
    rows(root, key + (vert ? ':v' : ':h'), opts.map((name, i) => {
      const k = counts[i];
      const share = pct(k, n);
      const ok = !!o.correct && o.correct.includes(i);
      return {
        id: i, n: String(i + 1), label: name, ci: i, p: k / base,
        main: c.percent ? { v: share, unit: '%' } : { v: k, unit: '명' },
        sub: cx.collect ? '' : c.percent ? people(k) : share + '%',
        zero: !k, ok, dim: !!o.correct && !ok,
        tip: [`${people(k)} · ${share}%`, name + (ok ? ' · 정답' : '')],
      };
    }), { cls: vert ? 'is-vert' : '', collect: cx.collect, bump: true });
  }

  // ===== 객관식: 도넛·파이 (전체에서 차지하는 몫) =====
  function arcPath(R, r, a0, a1) {
    const P = (rad, a) => {
      const t = a * 2 * Math.PI - Math.PI / 2;
      return `${(rad * Math.cos(t)).toFixed(3)} ${(rad * Math.sin(t)).toFixed(3)}`;
    };
    const span = a1 - a0;
    if (span <= 0.0008) return '';
    if (span >= 0.9992) {
      const outer = `M${P(R, 0)}A${R} ${R} 0 1 1 ${P(R, 0.5)}A${R} ${R} 0 1 1 ${P(R, 1)}Z`;
      return r ? outer + `M${P(r, 0)}A${r} ${r} 0 1 0 ${P(r, 0.5)}A${r} ${r} 0 1 0 ${P(r, 1)}Z` : outer;
    }
    const big = span > 0.5 ? 1 : 0;
    return r ? `M${P(R, a0)}A${R} ${R} 0 ${big} 1 ${P(R, a1)}L${P(r, a1)}A${r} ${r} 0 ${big} 0 ${P(r, a0)}Z` : `M0 0L${P(R, a0)}A${R} ${R} 0 ${big} 1 ${P(R, a1)}Z`;
  }
  function donut(root, slide, t, key, o) {
    const opts = slide.config.options || [];
    const pie = slide.config.layout === 'pie';
    const R = 49;
    const r0 = pie ? 0 : 26.2; // 지름 56u에 두께 13u
    const v = ensure(root, key, () => {
      const segs = opts.map((_, i) => svg('path', { class: 'vz-seg', 'fill-rule': 'evenodd', style: `--c:${C(i)}` }));
      const track = svg('path', { class: 'vz-donut-track', 'fill-rule': 'evenodd', d: arcPath(R, r0, 0, 1) });
      const midNum = el('span');
      const midLabel = el('span');
      const mid = pie ? null : el('div', { class: 'vz-donut-mid' }, el('b', null, midNum, el('i', { text: '%' })), midLabel);
      const art = svg('svg', { viewBox: '-50 -50 100 100', role: 'img' }, track, segs);
      const chart = el('div', { class: 'vz-donut-chart' + (pie ? ' is-pie' : '') }, art, mid);
      const legend = opts.map((name, i) => {
        const cnt = el('b');
        const share = el('span');
        const label = el('span', { class: 'vz-legend-label' }, el('span', { text: name }));
        const row = el('div', { class: 'vz-legend-row' }, el('i', { class: 'vz-key', text: String(i + 1), style: { '--c': C(i) } }), label, el('div', { class: 'vz-legend-val' }, cnt, share));
        return { row, cnt, share, label, name, tag: null };
      });
      root.append(el('div', { class: 'vz-donut' }, chart, el('div', { class: 'vz-legend', data: { n: opts.length > 6 ? 'many' : '' } }, legend.map((l) => l.row))));
      return { segs, legend, mid, midNum, midLabel, art, st: {} };
    });
    const counts = opts.map((_, i) => (t && t.counts ? t.counts[i] || 0 : 0));
    const sum = counts.reduce((a, b) => a + b, 0);
    tween(v.st, counts.map((k) => (sum ? k / sum : 0)), (cur) => {
      let at = 0;
      cur.forEach((f, i) => {
        v.segs[i].setAttribute('d', arcPath(R, r0, at, Math.min(1, at + f)));
        at += f;
      });
    });
    let lead = -1;
    counts.forEach((k, i) => {
      if (k > 0 && (lead < 0 || k > counts[lead])) lead = i;
      const ok = !!o.correct && o.correct.includes(i);
      const dim = !!o.correct && !ok;
      v.segs[i].classList.toggle('is-dim', dim);
      const l = v.legend[i];
      setNum(l.cnt, k, people);
      setText(l.share, pct(k, sum) + '%');
      l.cnt.parentNode.style.visibility = k ? '' : 'hidden'; // 0명은 쓰지 않는다
      l.row.classList.toggle('is-ok', ok);
      l.row.classList.toggle('is-dim', dim);
      if (ok && !l.tag) l.tag = l.label.appendChild(el('span', { class: 'vz-ok-tag' }, ic('check'), '정답'));
      else if (!ok && l.tag) {
        l.tag.remove();
        l.tag = null;
      }
      const tipFn = () => [`${people(k)} · ${pct(k, sum)}%`, l.name + (ok ? ' · 정답' : '')];
      bindTip(v.segs[i], tipFn);
      bindTip(l.label, tipFn);
    });
    v.art.setAttribute('aria-label', sum ? opts.map((name, i) => `${name} ${pct(counts[i], sum)}%`).join(', ') : '아직 응답이 없어요');
    if (v.mid) {
      // 가운데에는 가장 많이 고른 보기의 몫
      v.mid.firstChild.style.visibility = lead < 0 ? 'hidden' : '';
      if (lead >= 0) setNum(v.midNum, pct(counts[lead], sum));
      setText(v.midLabel, lead < 0 ? '응답을 기다리고 있어요' : opts[lead]);
    }
    fitScale(root, root.firstChild);
  }

  // ===== 객관식: 점 (응답 하나가 점 하나) =====
  function dots(root, slide, t, key, o) {
    const opts = slide.config.options || [];
    const v = ensure(root, key, () => {
      const note = el('div', { class: 'vz-dots-note hidden' });
      const list = opts.map((name, i) => {
        const pile = el('div', { class: 'vz-pile' });
        const numEl = el('span', { class: 'vz-n' });
        const sub = el('span', { class: 'vz-row-sub' });
        const lab = el('div', { class: 'vz-row-label' }, el('span', { text: name }));
        const cell = el('div', { class: 'vz-row-cell' }, el('i', { class: 'vz-key', text: String(i + 1) }), pile, el('div', { class: 'vz-val' }, el('b', { class: 'vz-row-val' }, numEl, '명'), sub));
        const row = el('div', { class: 'vz-row', style: { '--c': C(i) } }, lab, cell);
        return { row, pile, numEl, sub, lab, cell, name };
      });
      const wrap = root.appendChild(el('div', { class: 'vz-rows vz-dots', data: { n: opts.length <= 5 ? 'few' : opts.length <= 8 ? 'mid' : 'many' } }, list.map((c) => c.row), note));
      return { list, note, wrap };
    });
    const counts = opts.map((_, i) => (t && t.counts ? t.counts[i] || 0 : 0));
    const n = t ? t.n || 0 : 0;
    // 한 줄에 12개. 보기가 많을수록 줄 수를 줄이고, 넘치면 점 하나가 여러 명을 뜻한다
    const lines = Math.max(1, Math.min(4, Math.floor(8 / Math.max(1, opts.length))));
    const unit = Math.max(1, Math.ceil(Math.max(0, ...counts) / (12 * lines)));
    setText(v.note, unit > 1 ? `점 하나 = ${unit}명` : '');
    v.note.classList.toggle('hidden', unit <= 1);
    v.list.forEach((c, i) => {
      const k = counts[i];
      const want = Math.ceil(k / unit);
      while (c.pile.children.length < want) {
        const d = c.pile.appendChild(el('i'));
        if (!v.fresh) popIn(d);
      }
      while (c.pile.children.length > want) c.pile.lastChild.remove();
      setNum(c.numEl, k);
      setText(c.sub, pct(k, n) + '%');
      const ok = !!o.correct && o.correct.includes(i);
      c.row.classList.toggle('is-zero', !k);
      c.row.classList.toggle('is-ok', ok);
      c.row.classList.toggle('is-dim', !!o.correct && !ok);
      const tipFn = () => [`${people(k)} · ${pct(k, n)}%`, c.name + (ok ? ' · 정답' : '')];
      bindTip(c.cell, tipFn);
      bindTip(c.lab, tipFn);
    });
    fitScale(root, v.wrap);
  }

  function choice(root, slide, t, key, o) {
    const c = slide.config;
    const corr = (t && t.correct) || c.correct;
    const opt = { correct: o.reveal && corr && corr.length ? corr : null };
    const layout = c.layout || 'bars';
    const n = (c.options || []).length;
    if ((layout === 'donut' || layout === 'pie') && n <= 8) return donut(root, slide, t, key + ':' + layout, opt);
    if (layout === 'dots') return dots(root, slide, t, key + ':dots', opt);
    return choiceBars(root, slide, t, key + ':bars', opt);
  }

  // =====================================================================
  // 워드클라우드. 단어는 한번 잡은 자리를 지킨다: 새 집계가 와도 font-size만 바뀐다.
  //  - 자리는 상자 가운데를 기준으로 한 u 단위 좌표라서 화면 크기가 달라도 그대로 쓴다.
  //  - 이미 있는 단어끼리 커져서 부딪칠 때만 작은 쪽이 가장 가까운 빈자리로 조금 비킨다.
  //  - 새 단어는 빈자리에(가운데에서 나선으로) 놓고, 자리가 모자라면 전체 글자 크기를 한 단계 줄인다.
  // =====================================================================
  let measureCtx = null;
  function emWidth(text, family) {
    const k = family + '|' + text;
    let w = emCache.get(k);
    if (w === undefined) {
      if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
      measureCtx.font = `700 100px ${family}`;
      w = measureCtx.measureText(text).width / 100;
      emCache.set(k, w);
    }
    return w;
  }
  function cloudLayout(v, words, W, H, family) {
    const maxC = words[0].count;
    const minC = words[words.length - 1].count;
    const hit = (a, b) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;
    const inside = (r) => Math.abs(r.x) + r.w / 2 <= W / 2 && Math.abs(r.y) + r.h / 2 <= H / 2;
    const ax = Math.max(1, Math.min(2.6, W / Math.max(H, 1))) * 0.8;
    const rect1 = (w, big, small) => {
      const k = maxC === minC ? 0.42 : (w.count - minC) / (maxC - minC);
      const em = emWidth(w.word, family);
      let size = small + (big - small) * Math.pow(k, 0.85);
      size = Math.max(Math.min(size, (W * 0.92) / (em + 0.5)), 2.4);
      return { word: w.word, count: w.count, size, w: size * (em + 0.5), h: size * 1.16, x: 0, y: 0 };
    };
    const rects = (list, big, small) => list.map((w) => rect1(w, big, small));
    const pass = (s) => {
      const big = Math.min(24, H * 0.42) * s;
      const small = Math.max(3.4, 4.6 * Math.min(1, s * 1.25));
      const placed = [];
      if (rects(words, big, small).reduce((a, r) => a + r.w * r.h, 0) > W * H * 0.66) return null; // 넓이부터 모자라면 볼 것도 없다
      const free = (r) => inside(r) && !placed.some((p) => hit(p, r));
      const search = (r, cx0, cy0, step, turns, seed) => {
        for (let i = 0; i < turns; i++) {
          const a = seed + i * 0.42;
          const rad = step * Math.sqrt(i);
          r.x = cx0 + rad * Math.cos(a) * ax;
          r.y = cy0 + rad * Math.sin(a) * 0.8;
          if (free(r)) return true;
        }
        return false;
      };
      const rectOf = (w) => rect1(w, big, small);
      const fresh = [];
      for (const w of words) {
        const p = v.pos.get(w.word);
        if (!p) {
          fresh.push(w);
          continue;
        }
        const r = rectOf(w);
        r.x = p.x;
        r.y = p.y;
        if (!free(r) && !search(r, Math.max(-W / 2 + r.w / 2, Math.min(W / 2 - r.w / 2, p.x)), Math.max(-H / 2 + r.h / 2, Math.min(H / 2 - r.h / 2, p.y)), 0.55, 1600, hashOf(w.word) % 7)) return null;
        placed.push(r);
      }
      for (const w of fresh) {
        const r = rectOf(w);
        if (!search(r, 0, 0, 1.25, 2600, (hashOf(w.word) % 360) * (Math.PI / 180))) return null;
        placed.push(r);
      }
      return placed;
    };
    for (let s = v.s; s > 0.16; s *= 0.88) {
      const out = pass(s);
      if (out) {
        v.s = s;
        return out;
      }
    }
    return [];
  }
  function cloudPaint(v) {
    const box = v.box;
    const u = unitOf(box);
    const W = box.clientWidth / u;
    const H = box.clientHeight / u;
    if (W < 8 || H < 6) return;
    const list = v.words;
    // 같은 횟수면 먼저 온 단어가 앞: 색을 가진 단어가 자주 바뀌지 않는다
    for (const w of list) if (!v.seen.has(w.word)) v.seen.set(w.word, v.seq++);
    const words = list.slice().sort((a, b) => b.count - a.count || v.seen.get(a.word) - v.seen.get(b.word));
    if (Math.abs(W - v.W) > 1 || Math.abs(H - v.H) > 1 || words.length < v.count) v.s = 1; // 상자가 달라졌거나 단어가 줄었으면 다시 크게 잡아 본다
    v.W = W;
    v.H = H;
    v.count = words.length;
    const family = getComputedStyle(box).fontFamily;
    const placed = words.length ? cloudLayout(v, words, W, H, family) : [];
    // 위쪽 8개 단어는 색을 갖는다. 한번 받은 색은 8위 밖으로 밀릴 때까지 지킨다
    const top = new Set(words.slice(0, 8).map((w) => w.word));
    for (const w of [...v.col.keys()]) if (!top.has(w)) v.col.delete(w);
    for (const w of top) {
      if (v.col.has(w)) continue;
      const used = new Set(v.col.values());
      let k = hashOf(w) % 8;
      while (used.has(k)) k = (k + 1) % 8;
      v.col.set(w, k);
    }
    const seen = new Set();
    for (const p of placed) {
      seen.add(p.word);
      v.pos.set(p.word, { x: p.x, y: p.y });
      let span = v.map.get(p.word);
      const isNew = !span;
      if (isNew) {
        span = el('span', { class: 'vz-word', text: p.word });
        v.map.set(p.word, span);
      }
      span.style.fontSize = p.size.toFixed(2) + 'em';
      span.style.left = `calc(50% + var(--u) * ${p.x.toFixed(2)})`;
      span.style.top = `calc(50% + var(--u) * ${p.y.toFixed(2)})`;
      const k = v.col.get(p.word);
      span.classList.toggle('is-hi', k !== undefined);
      if (k !== undefined) span.style.setProperty('--t', `var(--st-t${k + 1})`);
      if (isNew) {
        box.appendChild(span);
        if (!v.first) popIn(span);
      }
      bindTip(span, () => [`${num(p.count)}번`, p.word]);
      if (v.onWord) v.onWord(span, p.word);
    }
    for (const [w, span] of v.map) {
      if (!seen.has(w)) {
        span.remove();
        v.map.delete(w);
        v.pos.delete(w);
      }
    }
    v.first = false;
    setEmpty(box, !words.length, '단어가 들어오면 여기에 나타나요');
  }
  function cloud(root, slide, t, key, o) {
    const v = ensure(root, key, () => {
      const box = root.appendChild(el('div', { class: 'vz-cloud' }));
      const st = { box, map: new Map(), pos: new Map(), col: new Map(), seen: new Map(), seq: 0, s: 1, W: 0, H: 0, count: 0, first: true, sig: '', words: [] };
      // 상자 크기가 바뀌거나 글꼴이 늦게 오면 같은 자료로 다시 맞춘다(자리는 지킨다)
      const again = () => {
        if (!box.isConnected) return;
        const keep = cx;
        cx = st.cx || cx;
        cloudPaint(st);
        cx = keep;
      };
      if (typeof ResizeObserver === 'function') {
        let w0 = 0;
        let h0 = 0;
        const ro = new ResizeObserver(() => {
          if (Math.abs(box.clientWidth - w0) < 2 && Math.abs(box.clientHeight - h0) < 2) return;
          w0 = box.clientWidth;
          h0 = box.clientHeight;
          if (!st.first) again();
        });
        ro.observe(box);
        onLeave(root, () => ro.disconnect());
      }
      return st;
    });
    v.cx = cx;
    v.onWord = o.onWord;
    v.words = t && t.words ? t.words.filter((w) => !w.hidden) : [];
    const sig = v.words.map((w) => w.word + ':' + w.count).join('|') + '@' + v.box.clientWidth + 'x' + v.box.clientHeight;
    if (sig === v.sig && !v.first) return;
    v.sig = sig;
    cloudPaint(v);
  }

  // =====================================================================
  // 주관식: 쪽지 벽(격자), 말풍선, 하나씩 보기
  // =====================================================================
  function open(root, slide, t, key, o) {
    const layout = slide.config.layout || 'grid';
    const all = t && t.items ? t.items : [];
    if (layout === 'spotlight' && !cx.compact) return spotlight(root, all, key + ':spot', o);
    const bubbles = layout === 'bubbles';
    const v = ensure(root, key + ':' + layout, () => ({ grid: root.appendChild(el('div', { class: 'vz-open ' + (bubbles ? 'is-bubbles' : 'is-grid') })), map: new Map(), slots: [], more: null, newTimer: 0 }));
    const grid = v.grid;
    const voted = !!(t && t.voted);
    const topVotes = voted ? Math.max(0, ...all.map((x) => x.votes || 0)) : 0;
    const fresh = v.fresh;
    const total = Math.max(all.length, (t && t.total) || 0);
    let newest = null;
    // 무대에서는 정해진 수(쪽지 9장, 말풍선 12개)만 보여 준다: 가장 새로운 것부터, 투표 중에는 공감이 많은 것부터.
    // 자리는 지킨다. 벽이 차면 새 쪽지는 가장 오래된 쪽지가 있던 자리에 들어간다(나머지는 움직이지 않는다).
    // 투표가 시작되면 공감 순서로 줄을 다시 선다(FLIP).
    const place = (cap) => {
      const shown = all.slice(0, cap);
      let order;
      if (!cx.fit || voted) order = shown.map((x) => x.id);
      else {
        const keep = new Set(shown.map((x) => x.id));
        const slots = v.slots.slice(0, cap).map((id) => (keep.has(id) ? id : null));
        while (slots.length < Math.min(cap, shown.length)) slots.push(null);
        const seated = new Set(slots.filter((id) => id !== null));
        const waiting = shown.filter((x) => !seated.has(x.id)).map((x) => x.id);
        if (v.slots.length) waiting.reverse(); // 이미 벽이 있으면: 더 오래된 것부터 빈자리에(가장 새것이 마지막 빈자리)
        for (let i = 0; i < slots.length && waiting.length; i++) if (slots[i] === null) slots[i] = waiting.shift();
        order = slots.filter((id) => id !== null);
      }
      const byId = new Map(shown.map((x) => [x.id, x]));
      const seen = new Set();
      order.forEach((id, i) => {
        const it = byId.get(id);
        seen.add(id);
        let card = v.map.get(id);
        if (!card) {
          const k = hashOf(id) % 8;
          card = el('div', { class: 'vz-card', style: { '--c': C(k), '--cs': `var(--c${k + 1}-soft)` } }, el('span'), el('b', { class: 'vz-cvotes hidden' }));
          v.map.set(id, card);
          grid.appendChild(card);
          if (!fresh) {
            popIn(card);
            if (!voted && (!newest || it.at > byId.get(newest).at)) newest = id;
          }
        }
        setText(card.firstChild, it.text);
        card.classList.toggle('is-hidden', !!it.hidden);
        card.style.order = i;
        const chip = card.lastChild;
        chip.classList.toggle('hidden', !voted);
        if (voted) {
          if (!chip.firstChild) chip.append(ic('thumb'), el('span'));
          const nv = it.votes || 0;
          if (card._votes !== undefined && nv > card._votes && !cx.still && chip.animate) chip.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.2)' }, { transform: 'scale(1)' }], { duration: 260, easing: EASE });
          card._votes = nv;
          setText(chip.lastChild, String(nv));
        }
        card.classList.toggle('is-top', voted && topVotes > 0 && it.votes === topVotes);
        if (o.onItem) o.onItem(card, it);
      });
      for (const [id, card] of v.map) {
        if (!seen.has(id)) {
          card.remove();
          v.map.delete(id);
        }
      }
      // 글자 크기 단계는 벽 전체가 함께 쓰고, 한번 작아지면 그 슬라이드에서는 다시 커지지 않는다(응답마다 출렁이지 않게)
      const longest = Math.max(0, ...shown.map((x) => String(x.text).length));
      v.len = Math.max(v.len || 0, longest <= 30 ? 0 : longest <= 72 ? 1 : 2);
      grid.dataset.n = bubbles ? '' : String(Math.min(3, order.length));
      grid.dataset.len = 'sml'[v.len];
      // 다 보여 주지 못할 때는 벽 아래에 한 줄로 알린다(넘침을 재기 전에 넣어야 그 높이도 셈에 든다)
      const rest = total - order.length;
      if (rest > 0 && cx.fit) {
        if (!v.more) v.more = grid.appendChild(el('div', { class: 'vz-open-more' }));
        setText(v.more, voted ? `공감이 많은 ${order.length}개를 보여 드려요 · 모두 ${num(total)}개` : `최근 ${order.length}개를 보여 드려요 · 모두 ${num(total)}개`);
      } else if (v.more) {
        v.more.remove();
        v.more = null;
      }
      grid.classList.toggle('has-more', !!v.more);
      return order;
    };
    flip([...v.map.values()], () => {
      let cap = cx.fit ? (bubbles ? 12 : voted ? 6 : 9) : Infinity;
      let order = place(cap);
      // 넘치면 먼저 글자를 한 단계 줄이고, 그래도 넘치면 한 줄(3장)씩 덜어 낸다
      while (cx.fit && order.length > 3 && overflows(grid)) {
        if (!v.len) v.len = 1;
        else cap = Math.max(3, Math.ceil(order.length / 3) * 3 - 3);
        order = place(cap);
      }
      if (cx.fit && !voted) v.slots = order;
      else v.slots = [];
      // 방금 온 쪽지 표시: 다음 쪽지가 오거나 몇 초 지나면 내려간다
      if (newest || voted) {
        clearTimeout(v.newTimer);
        for (const c of v.map.values()) c.classList.remove('is-new');
        const c = newest && v.map.get(newest);
        if (c) {
          c.classList.add('is-new');
          v.newTimer = setTimeout(() => c.classList.remove('is-new'), 8000);
        }
      } else if (fresh && cx.mini && order.length) v.map.get(order[0]).classList.add('is-new');
    }, { duration: 420 });
    setEmpty(grid, !all.length, '응답이 들어오면 여기에 나타나요');
    fitScale(root, grid);
    return undefined;
  }
  // 하나씩 크게 보기. 새 응답이 오면 맨 앞으로 따라간다.
  function spotlight(root, items, key, o) {
    const v = ensure(root, key, () => {
      const text = el('div', { class: 'vz-spot-text' });
      const count = el('div', { class: 'vz-spot-count' });
      const st = { at: 0, ids: [], items: [] };
      const go = (d) => {
        st.at = Math.max(0, Math.min(st.ids.length - 1, st.at + d));
        st.render(true);
      };
      const prev = el('button', { class: 'vz-spot-nav', type: 'button', 'aria-label': '이전 응답', onclick: () => go(1) }, ic('left'));
      const next = el('button', { class: 'vz-spot-nav', type: 'button', 'aria-label': '다음 응답', onclick: () => go(-1) }, ic('right'));
      const wrap = root.appendChild(el('div', { class: 'vz-spot' }, prev, el('div', { class: 'vz-spot-body' }, text, count), next));
      Object.assign(st, { text, count, prev, next, wrap });
      root._spotStep = go;
      onLeave(root, () => {
        root._spotStep = null;
      });
      return st;
    });
    const ids = items.map((x) => x.id);
    const curId = v.ids[v.at];
    const follow = v.at === 0;
    v.ids = ids;
    v.items = items;
    v.at = follow ? 0 : Math.max(0, ids.indexOf(curId));
    const still = cx.still;
    v.render = (moved) => {
      const it = v.items[v.at];
      const changed = v.shownId !== (it ? it.id : null);
      v.shownId = it ? it.id : null;
      setText(v.text, it ? it.text : '응답이 들어오면 여기에 나타나요');
      v.text.className = 'vz-spot-text' + (it ? ' ' + sizeTier(it.text, 40, 90) : ' vz-empty-text');
      setText(v.count, it ? `${v.items.length - v.at} / ${v.items.length}${it.votes !== undefined ? ` · 공감 ${it.votes}` : ''}` : '');
      v.prev.disabled = v.at >= v.items.length - 1;
      v.next.disabled = v.at <= 0;
      if (changed && (moved || !v.fresh) && !still && v.text.animate) v.text.animate([{ transform: 'scale(.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: EASE });
      if (it && o.onItem) o.onItem(v.text, it);
    };
    v.render(false);
    fitScale(root, v.wrap);
  }

  // =====================================================================
  // 척도: 레일 + 평균 막대 + 분포
  // =====================================================================
  function scale(root, slide, t, key) {
    const c = slide.config;
    const items = c.items || [];
    const max = c.max || 5;
    if (c.layout === 'spider' && items.length >= 5 && !cx.compact) return spider(root, slide, t, key + ':spider');
    const v = ensure(root, key + ':rail', () => {
      const list = items.map((name, i) => {
        const fill = el('div', { class: 'vz-sfill', text: String(i + 1) });
        const hist = el('div', { class: 'vz-hist' }, Array.from({ length: max }, (_, k) => el('i', { style: { '--x': String(max > 1 ? k / (max - 1) : 0) } })));
        const avg = el('b', { class: 'vz-avg' });
        const lab = el('div', { class: 'vz-slabel', text: name });
        const box = el('div', { class: 'vz-sbox' }, el('div', { class: 'vz-srail' }, fill), hist);
        const row = el('div', { class: 'vz-srow', style: { '--c': C(i) } }, lab, box, el('div', { class: 'vz-sval' }, avg, el('span', { text: `/ ${max}점` })));
        return { row, fill, hist, avg, lab, box, name };
      });
      const axis = el('div', { class: 'vz-saxis' }, Array.from({ length: max }, (_, k) => el('span', null, String(k + 1), k === 0 && c.minLabel ? el('small', { text: c.minLabel }) : null, k === max - 1 && c.maxLabel ? el('small', { text: c.maxLabel }) : null)));
      const wrap = root.appendChild(el('div', { class: 'vz-scale', style: { '--max': String(max) }, data: { n: items.length <= 3 ? 'few' : items.length <= 5 ? 'mid' : 'many' } }, list.map((r) => r.row), axis));
      return { list, wrap };
    });
    if (v.fresh && !cx.still) void v.wrap.offsetWidth;
    v.list.forEach((r, i) => {
      const it = t && t.items && t.items[i] ? t.items[i] : { avg: 0, dist: [] };
      const top = Math.max(1, ...(it.dist || []));
      [...r.hist.children].forEach((bar, k) => {
        const d = (it.dist && it.dist[k]) || 0;
        bar.style.setProperty('--h', Math.sqrt(d / top).toFixed(3)); // 원의 넓이가 사람 수를 따른다
        bar.classList.toggle('is-zero', !d);
      });
      r.row.style.setProperty('--p', (it.avg ? clamp01((it.avg - 1) / Math.max(1, max - 1)) : 0).toFixed(4));
      if (it.avg) setNum(r.avg, it.avg, (x) => x.toFixed(1));
      else {
        r.avg._to = undefined;
        setText(r.avg, '–');
      }
      const tipFn = () => [it.avg ? `평균 ${it.avg.toFixed(2)}점` : '아직 응답이 없어요', `${r.name} · ${(it.dist || []).map((d, k) => `${k + 1}점 ${d}명`).join(', ')}`];
      bindTip(r.box, tipFn);
      bindTip(r.lab, tipFn);
    });
    fitScale(root, v.wrap);
    return undefined;
  }
  function spider(root, slide, t, key) {
    const c = slide.config;
    const items = c.items || [];
    const n = items.length;
    const max = c.max || 5;
    const R = 35;
    const pt = (i, val) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      const r = (R * Math.max(0, val - 1)) / Math.max(1, max - 1);
      return [r * Math.cos(a), r * Math.sin(a)];
    };
    const v = ensure(root, key, () => {
      const every = max > 6 ? 2 : 1;
      const rings = [];
      for (let k = max; k >= 2; k -= every) rings.push(svg('polygon', { points: items.map((_, i) => pt(i, k).map((x) => x.toFixed(2)).join(',')).join(' '), class: 'vz-ring' + (k === max ? ' is-outer' : '') }));
      const spokes = items.map((_, i) => svg('line', { x1: 0, y1: 0, x2: pt(i, max)[0].toFixed(2), y2: pt(i, max)[1].toFixed(2), class: 'vz-ring' }));
      const area = svg('polygon', { class: 'vz-spider-area is-off' });
      const marks = items.map(() => svg('circle', { r: 1.7, class: 'vz-spider-dot is-off' }));
      const labels = items.map((name, i) => {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
        const x = Math.cos(a);
        const y = Math.sin(a);
        const anchor = Math.abs(x) < 0.2 ? (y < 0 ? 'a-top' : 'a-bottom') : x > 0 ? 'a-start' : 'a-end';
        const val = el('b');
        const node = el('div', { class: 'vz-spider-label ' + anchor, style: { left: (50 + (R + 4) * x).toFixed(2) + '%', top: (50 + (R + 4) * y).toFixed(2) + '%' } }, el('span', { text: name }), val);
        return { node, val, name };
      });
      const plot = el('div', { class: 'vz-spider-plot' }, svg('svg', { viewBox: '-50 -50 100 100' }, rings, spokes, area, marks), labels.map((l) => l.node));
      root.append(el('div', { class: 'vz-spider' }, plot));
      return { area, marks, labels, st: {} };
    });
    const avgs = items.map((_, i) => (t && t.items && t.items[i] ? t.items[i].avg : 0));
    v.area.classList.toggle('is-off', !(t && t.n));
    tween(v.st, avgs.map((a) => a || 1), (cur) => {
      v.area.setAttribute('points', cur.map((a, i) => pt(i, a).map((x) => x.toFixed(2)).join(',')).join(' '));
      cur.forEach((a, i) => {
        const [x, y] = pt(i, a);
        v.marks[i].setAttribute('cx', x.toFixed(2));
        v.marks[i].setAttribute('cy', y.toFixed(2));
      });
    });
    avgs.forEach((a, i) => {
      v.marks[i].classList.toggle('is-off', !a);
      if (a) setNum(v.labels[i].val, a, (x) => x.toFixed(1));
      else {
        v.labels[i].val._to = undefined;
        setText(v.labels[i].val, '');
      }
      bindTip(v.labels[i].node, () => [a ? `평균 ${a.toFixed(2)}점` : '아직 응답이 없어요', v.labels[i].name]);
    });
  }

  // ===== 순위, 100점 나누기, 입력형 퀴즈의 답: 같은 막대 =====
  function ranking(root, slide, t, key) {
    const opts = slide.config.options || [];
    const has = !!(t && t.n);
    const order = has ? t.order : opts.map((_, i) => i);
    const top = has ? Math.max(1, ...opts.map((_, i) => t.score[i] || 0)) : 1;
    rows(root, key, order.map((opt, pos) => ({
      id: opt, n: String(opt + 1), label: opts[opt], ci: opt, p: has ? (t.score[opt] || 0) / top : 0,
      main: { text: has ? `${pos + 1}위` : '' }, sub: has ? num(t.score[opt]) + '점' : '', zero: !has,
      tip: [has ? `${pos + 1}위 · ${num(t.score[opt])}점` : '아직 응답이 없어요', `${opts[opt]}${has ? ` · 1위로 고른 사람 ${t.firsts[opt]}명` : ''}`],
    })), { cls: 'vz-ranked' });
  }
  function points(root, slide, t, key) {
    const opts = slide.config.options || [];
    const has = !!(t && t.n);
    const order = has ? t.order : opts.map((_, i) => i);
    const top = has ? Math.max(1, ...t.sums) : 1;
    rows(root, key, order.map((opt) => ({
      id: opt, n: String(opt + 1), label: opts[opt], ci: opt, p: has ? t.sums[opt] / top : 0,
      main: { v: has ? pct(t.sums[opt], t.total) : 0, unit: '%' }, sub: has ? `평균 ${num(t.avg[opt])}점` : '', zero: !has || !t.sums[opt],
      tip: [has ? `${num(t.sums[opt])}점 · ${pct(t.sums[opt], t.total)}%` : '아직 응답이 없어요', `${opts[opt]}${has ? ` · 한 사람 평균 ${t.avg[opt]}점` : ''}`],
    })), { cls: 'vz-points' });
  }
  function typed(root, slide, t, key) {
    const list = t && t.answers ? t.answers : [];
    const top = Math.max(1, ...list.map((a) => a.count));
    rows(root, key, list.map((a, i) => ({
      id: (a.ok ? 'o:' : 'x:') + a.text, n: String(i + 1), label: a.text, ci: i, color: a.ok ? 'var(--st-good)' : undefined, p: a.count / top,
      main: { v: a.count, unit: '명' }, sub: t.n ? pct(a.count, t.n) + '%' : '', ok: !!a.ok, dim: !a.ok,
      tip: [people(a.count), a.text + (a.ok ? ' · 정답' : '')],
    })), { cls: 'vz-typed', empty: '아직 답이 없어요' });
  }

  // =====================================================================
  // 2x2: 항목마다 번호가 든 원판. 이름과 값은 옆 범례에서 찾는다
  // =====================================================================
  function grid(root, slide, t, key) {
    const c = slide.config;
    const items = c.items || [];
    const v = ensure(root, key, () => {
      const inner = el('div', { class: 'vz-grid-in' });
      const plot = el('div', { class: 'vz-grid-plot' }, el('i', { class: 'vx' }), el('i', { class: 'vy' }), inner);
      const marks = items.map((_, i) => inner.appendChild(el('b', { class: 'vz-grid-dot is-off', text: String(i + 1), style: { '--c': C(i), left: '50%', top: '50%' } })));
      const legend = items.map((name, i) => {
        const val = el('span', { class: 'vz-grid-xy' });
        const label = el('span', { class: 'vz-legend-label', text: name });
        return { row: el('div', { class: 'vz-legend-row' }, el('i', { class: 'vz-key', text: String(i + 1), style: { '--c': C(i) } }), label, val), val, label, name };
      });
      const wrap = root.appendChild(el('div', { class: 'vz-grid' },
        el('div', { class: 'vz-grid-wrap' },
          el('div', { class: 'vz-grid-y' }, el('span', { text: c.yHigh || '높음' }), el('b', { text: c.yLabel || '세로축' }), el('span', { text: c.yLow || '낮음' })), plot, el('div'),
          el('div', { class: 'vz-grid-x' }, el('span', { text: c.xLow || '낮음' }), el('b', { text: c.xLabel || '가로축' }), el('span', { text: c.xHigh || '높음' }))),
        el('div', { class: 'vz-legend', data: { n: items.length > 6 ? 'many' : '' } }, el('div', { class: 'vz-grid-head', text: `${c.xLabel || '가로'}, ${c.yLabel || '세로'}` }), legend.map((l) => l.row))));
      return { marks, legend, wrap };
    });
    const max = (t && t.max) || 10;
    const has = !!(t && t.n);
    // 자리: 0~1. 겹치는 원판은 서로 조금 밀어 번호가 모두 보이게 한다
    const pos = items.map((_, i) => (has && t.items[i] ? { x: (t.items[i].x - 1) / (max - 1), y: 1 - (t.items[i].y - 1) / (max - 1) } : null));
    const gap = 0.17;
    for (let round = 0; round < 6; round++) {
      for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) {
        const a = pos[i];
        const b = pos[j];
        if (!a || !b) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d >= gap) continue;
        if (d < 1e-4) {
          const ang = ((i * 7 + j * 3) % 8) * (Math.PI / 4);
          dx = Math.cos(ang);
          dy = Math.sin(ang);
        } else {
          dx /= d;
          dy /= d;
        }
        const push = (gap - d) / 2;
        a.x = clamp01(a.x - dx * push);
        a.y = clamp01(a.y - dy * push);
        b.x = clamp01(b.x + dx * push);
        b.y = clamp01(b.y + dy * push);
      }
    }
    items.forEach((_, i) => {
      const p = has ? t.items[i] : null;
      const m = v.marks[i];
      m.classList.toggle('is-off', !p);
      if (p && pos[i]) {
        m.style.left = (pos[i].x * 100).toFixed(2) + '%';
        m.style.top = (pos[i].y * 100).toFixed(2) + '%';
      }
      setText(v.legend[i].val, p ? `${p.x.toFixed(1)}, ${p.y.toFixed(1)}` : '');
      const tipFn = () => [p ? `${c.xLabel || '가로'} ${p.x.toFixed(1)} · ${c.yLabel || '세로'} ${p.y.toFixed(1)}` : '아직 응답이 없어요', v.legend[i].name];
      bindTip(m, tipFn);
      bindTip(v.legend[i].label, tipFn);
    });
    fitScale(root, v.wrap);
  }

  // ===== 이미지에 핀 =====
  function pin(root, slide, t, key) {
    const c = slide.config;
    const v = ensure(root, key + ':' + (c.imageId || ''), () => {
      const layer = el('div', { class: 'vz-pin-layer' });
      const area = el('div', { class: 'vz-pin-area hidden' }, el('span'));
      const frame = el('div', { class: 'vz-pin-frame' }, c.imageId ? el('img', { src: '/img/' + c.imageId, alt: '', draggable: 'false' }) : el('div', { class: 'vz-pin-noimg', text: '이미지를 올려 주세요' }), area, layer);
      root.append(el('div', { class: 'vz-pin' }, frame));
      return { layer, area };
    });
    const pins = t && t.pins ? t.pins : [];
    v.layer.dataset.n = pins.length > 80 ? 'many' : '';
    while (v.layer.children.length < pins.length) {
      const d = v.layer.appendChild(el('i'));
      if (!v.fresh && pins.length - v.layer.children.length < 40) popIn(d);
    }
    while (v.layer.children.length > pins.length) v.layer.lastChild.remove();
    pins.forEach((p, i) => {
      const s = v.layer.children[i].style;
      const l = p[0] * 100 + '%';
      const tp = p[1] * 100 + '%';
      if (s.left !== l) s.left = l;
      if (s.top !== tp) s.top = tp;
    });
    const a = (t && t.correct) || c.correct;
    const was = v.area.classList.contains('hidden');
    v.area.classList.toggle('hidden', !a);
    if (a) {
      Object.assign(v.area.style, { left: a.x * 100 + '%', top: a.y * 100 + '%', width: a.w * 100 + '%', height: a.h * 100 + '%' });
      v.area.classList.toggle('is-low', a.y < 0.16);
      setText(v.area.firstChild, t && t.hit !== undefined ? `정답 영역 · ${num(t.hit)}명 적중` : '정답 영역');
      if (was && !v.fresh && !cx.still && v.area.animate) v.area.animate([{ opacity: 0, transform: 'scale(1.08)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: EASE });
    }
  }

  // =====================================================================
  // 숫자 맞히기: 평균을 크게, 옆에 중앙값과 가장 많은 답, 공개하면 정답. 아래에 분포
  // =====================================================================
  function number(root, slide, t, key) {
    const c = slide.config;
    const unit = c.unit || '';
    const v = ensure(root, key, () => {
      const plot = el('div', { class: 'vz-num-plot' });
      const stat = (cls, label) => {
        const b = el('b', { class: 'numbox' });
        const lab = el('b', { text: label });
        const note = el('span');
        const node = el('div', { class: 'vz-stat ' + cls }, b, el('span', null, note, lab));
        return { node, b, lab, note };
      };
      const mean = stat('is-big', '평균');
      const median = stat('', '중앙값');
      const mode = stat('', '가장 많은 답');
      const ok = stat('ok', '정답');
      ok.node.classList.add('hidden');
      const stats = el('div', { class: 'vz-num-stats' }, mean.node, median.node, mode.node, ok.node);
      const ref = el('div', { class: 'vz-num-ref hidden' }, el('span'));
      const axis = el('div', { class: 'vz-num-axis' }, el('span', { text: num(c.min) + unit }), el('span', { text: num((c.min + c.max) / 2) + unit }), el('span', { text: num(c.max) + unit }));
      const wrap = root.appendChild(el('div', { class: 'vz-num' }, stats, el('div', { class: 'vz-num-body' }, plot, ref), axis));
      return { plot, stats, ref, mean, median, mode, ok, bars: [], wrap };
    });
    const bins = t && t.bins ? t.bins : [];
    while (v.bars.length < bins.length) {
      const bar = el('i');
      const cnt = el('em');
      const col = v.plot.appendChild(el('div', { class: 'vz-num-col' }, bar, cnt));
      v.bars.push({ bar, cnt, col });
    }
    if (v.fresh && !cx.still) void v.wrap.offsetWidth;
    const max = Math.max(1, ...bins.map((b) => b.count));
    const revealed = !!t && t.correct !== undefined;
    const has = !!(t && t.n);
    let modeAt = -1;
    bins.forEach((b, i) => {
      if (b.count > 0 && (modeAt < 0 || b.count > bins[modeAt].count)) modeAt = i;
    });
    const many = bins.length > 12;
    bins.forEach((b, i) => {
      const r = v.bars[i];
      r.col.style.setProperty('--h', (b.count / max).toFixed(3));
      r.bar.classList.toggle('is-none', !b.count);
      const mid = (b.from + b.to) / 2;
      const hit = revealed && Math.abs(mid - t.correct) <= (t.margin || 0) + (b.to - b.from) / 2 + 1e-9;
      r.bar.classList.toggle('is-ok', !!hit);
      r.bar.classList.toggle('is-dim', revealed && !hit);
      // 막대 위 숫자: 막대가 적으면 모두, 많으면 가장 높은 것만
      setText(r.cnt, b.count && !revealed && (!many || i === modeAt) ? people(b.count) : '');
      bindTip(r.col, () => [people(b.count), t.exact ? num(b.from) + unit : `${num(b.from)}~${num(b.to)}${unit}`]);
    });
    const put = (s, value, note) => {
      if (value === null || value === undefined) {
        s.b._to = undefined;
        setText(s.b, '–');
      } else setNum(s.b, value);
      setText(s.note, note);
    };
    v.mean.node.classList.toggle('is-wait', !has);
    put(v.mean, has ? t.mean : null, has ? unit : '');
    setText(v.mean.lab, has ? '평균' : '응답을 기다리고 있어요');
    v.median.node.classList.toggle('hidden', !has);
    v.mode.node.classList.toggle('hidden', !has || modeAt < 0);
    if (has) {
      put(v.median, t.median, unit);
      if (modeAt >= 0) {
        const b = bins[modeAt];
        if (t.exact) put(v.mode, b.from, unit);
        else {
          v.mode.b._to = undefined;
          setText(v.mode.b, `${num(b.from)}~${num(b.to)}`);
          setText(v.mode.note, unit);
        }
      }
    }
    const wasHidden = v.ok.node.classList.contains('hidden');
    v.ok.node.classList.toggle('hidden', !revealed);
    v.ref.classList.toggle('hidden', !revealed);
    if (revealed) {
      v.ok.b._to = undefined;
      setText(v.ok.b, num(t.correct));
      setText(v.ok.note, `${unit}${t.margin ? ` ±${num(t.margin)}` : ''} · ${num(t.hit)}명 적중`);
      const x = clamp01((t.correct - c.min) / (c.max - c.min || 1));
      v.ref.style.left = x * 100 + '%';
      v.ref.classList.toggle('is-flip', x > 0.8);
      setText(v.ref.firstChild, `정답 ${num(t.correct)}${unit}`);
      if (wasHidden && !v.fresh) popIn(v.ok.node);
    }
  }

  // =====================================================================
  // 퀴즈 타일. 문제 화면(options)과 정답 공개(draw)가 같은 타일을 쓴다:
  // 공개되면 틀린 타일이 차례로 가라앉고, 맞는 타일이 떠오르며 초록 고리와 표시를 받는다.
  // =====================================================================
  function tiles(root, slide, t, key, o) {
    const c = slide.config;
    const opts = c.options || [];
    const v = ensure(root, key, () => {
      const lock = lockup(0, '명이', '맞혔어요', 'is-xl');
      const reveal = el('div', { class: 'vz-reveal is-off' }, lock);
      const list = opts.map((name, i) => {
        const cnt = el('span', { class: 'vz-n' });
        const tile = el('div', { class: 'vz-tile', style: { '--c': C(i), '--i': String(i) } },
          el('span', { class: 'vz-tile-n', text: String(i + 1) }), el('span', { class: 'vz-tile-t ' + sizeTier(name, 12, 26), text: name }), el('span', { class: 'vz-tile-cnt' }, cnt, '명'));
        return { tile, cnt, name, badge: null };
      });
      const grid = el('div', { class: 'vz-tiles', data: { n: String(opts.length) } }, list.map((x) => x.tile));
      const wrap = root.appendChild(el('div', { class: 'vz-quiz' }, reveal, grid));
      return { list, grid, reveal, lock, wrap, shown: false };
    });
    const shown = !!t && !!o.reveal;
    const correct = shown ? (t.correct || c.correct || []) : [];
    const flipNow = shown && !v.shown && !v.fresh && !cx.still; // 문제 화면에서 막 공개로 넘어온 순간
    v.shown = shown;
    v.grid.classList.toggle('is-shown', shown);
    v.reveal.classList.toggle('is-off', !shown || o.lockup === false);
    if (shown) {
      const right = t.right !== undefined ? t.right : correct.reduce((a, i) => a + (t.counts[i] || 0), 0);
      if (flipNow) v.lock._num._to = undefined;
      setNum(v.lock._num, right);
    }
    let wrongAt = 0;
    v.list.forEach((x, i) => {
      const ok = shown && correct.includes(i);
      const off = shown && !ok;
      // 400ms 숨을 고른 뒤 틀린 타일이 60ms 간격으로 가라앉고, 맞는 타일은 그 뒤에
      const delay = flipNow ? (off ? 400 + wrongAt++ * 60 : 400 + opts.length * 60 + 80) : 0;
      x.tile.style.setProperty('--d', delay + 'ms');
      x.tile.classList.toggle('is-ok', ok);
      x.tile.classList.toggle('is-dim', off);
      if (shown) setNum(x.cnt, t.counts[i] || 0);
      if (ok && !x.badge) {
        x.badge = x.tile.appendChild(badge());
        x.badge.style.setProperty('--d', delay + 120 + 'ms');
        if (flipNow) popIn(x.badge);
      } else if (!ok && x.badge) {
        x.badge.remove();
        x.badge = null;
      }
      bindTip(x.tile, () => (shown ? [`${people(t.counts[i] || 0)} · ${pct(t.counts[i] || 0, t.n)}%`, x.name + (ok ? ' · 정답' : '')] : null));
    });
    fitScale(root, v.wrap);
  }

  // ===== 보기 목록(결과를 보이기 전): 퀴즈는 타일, 그 밖에는 번호가 든 네모만 남은 막대 =====
  function options(root, slide, opts) {
    const o = opts || {};
    begin(root, o);
    remember(root, () => options(root, slide, opts), opts);
    root._spotStep = null;
    const key = slide.id + ':' + slide.type;
    if (slide.type === 'quiz') {
      if (slide.config.mode === 'type') return ensure(root, key + ':typed-wait', () => ({}));
      if (!cx.solo) return tiles(root, slide, null, key + ':tiles', o);
      return choiceBars(root, slide, null, key + ':bars', { correct: null });
    }
    return drawSlide(root, slide, null, key, o);
  }

  // =====================================================================
  // 순위표. 이름으로 줄을 찾아 고친다. 처음 나타날 때는 직전 순위에서 지금 순위로 아래부터 옮겨 가고 점수가 구른다.
  // =====================================================================
  function board(root, rowsIn, key, opts) {
    const o = opts || {};
    begin(root, o);
    remember(root, () => board(root, rowsIn, key, opts), opts);
    root._spotStep = null;
    const list = rowsIn || [];
    if (o.final) return podium(root, list, key + ':final');
    const v = ensure(root, key + ':board', () => ({ wrap: root.appendChild(el('div', { class: 'vz-board' })), map: new Map(), timers: [], busy: false, live: [] }));
    const wrap = v.wrap;
    // 무대에서는 칸에 들어가는 만큼(16:9에서 5명)만 보여 준다
    let cap = list.length;
    if (cx.fit) {
      const H = innerH(root, unitOf(wrap));
      cap = Math.max(3, Math.min(10, H ? 1 + Math.floor((H - 14.2) / 11.8) : 5));
    }
    const shown = list.slice(0, cap);
    const seen = new Set();
    const made = [];
    shown.forEach((r) => {
      seen.add(r.name);
      let row = v.map.get(r.name);
      if (!row) {
        const rank = el('b', { class: 'vz-brank' });
        const score = el('b', { class: 'vz-bscore' });
        const move = el('span', { class: 'vz-bmove' });
        const gain = el('span', { class: 'vz-bgain' });
        const node = el('div', { class: 'vz-brow' }, rank, avatar(r.avatar, 'vz-bava'), el('span', { class: 'vz-bname', text: r.name }), move, gain, score);
        row = { node, rank, score, move, gain };
        v.map.set(r.name, row);
        wrap.appendChild(node);
        made.push(row);
      }
      row.r = r;
    });
    for (const [name, row] of v.map) {
      if (!seen.has(name)) {
        row.node.remove();
        v.map.delete(name);
      }
    }
    v.live = shown.map((r) => v.map.get(r.name));
    // 직전 순위: 이번에 얻은 점수를 빼고 다시 줄 세운 것. 지난번에도 점수가 있었을 때만 뜻이 있다
    v.hadPrev = shown.some((r) => r.gain !== undefined && r.score - (r.gain || 0) > 0);
    v.prevRank = new Map(shown.map((r, i) => ({ r, i, was: r.score - (r.gain || 0) })).sort((a, b) => b.was - a.was || a.i - b.i).map((p, k) => [p.r.name, k + 1]));
    setEmpty(wrap, !list.length, '아직 점수가 없어요');
    if (v.busy) return undefined; // 등장하는 중이면 그 연출이 끝날 때 최신 자료로 마무리된다
    if (v.fresh && !cx.still && v.live.length) {
      // 1) 직전 순위와 직전 점수로 선다  2) 아래 줄부터 새 자리로 옮겨 가며 점수가 구른다  3) 마지막에 1위가 금빛이 된다
      v.busy = true;
      wrap.classList.add('is-pre');
      const n = v.live.length;
      v.live.forEach((row, i) => {
        const r = row.r;
        const at = v.hadPrev ? v.prevRank.get(r.name) - 1 : i;
        row.node.style.order = at;
        setText(row.rank, String(v.hadPrev ? at + 1 : r.rank));
        row.node.classList.toggle('is-top', at === 0);
        row.score._num = v.hadPrev ? r.score - (r.gain || 0) : 0;
        row.score.textContent = boardScore(row.score._num);
        if (row.node.animate) row.node.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: EASE, delay: (n - 1 - at) * 70, fill: 'backwards' });
      });
      const keep = cx;
      v.timers[0] = setTimeout(() => {
        if (!wrap.isConnected) return;
        const now = cx;
        cx = keep;
        flip(v.live.map((row) => row.node), () => boardSettle(v, false), { stagger: (node) => (v.live.length - 1 - Number(node.style.order)) * 120 });
        wrap.classList.remove('is-pre');
        v.live.forEach((row) => {
          row.score._to = undefined;
          setNum(row.score, row.r.score, boardScore);
        });
        cx = now;
        v.timers[1] = setTimeout(() => {
          v.busy = false;
          if (wrap.isConnected) boardSettle(v, true);
        }, 640 + v.live.length * 120);
      }, v.hadPrev ? 900 : 560);
      onLeave(root, () => v.timers.forEach(clearTimeout));
    } else {
      const changed = v.live.some((row, i) => row.node.style.order !== String(i));
      if (changed && !v.fresh) flip(v.live.map((row) => row.node), () => boardSettle(v, true));
      else boardSettle(v, true);
      v.live.forEach((row) => setNum(row.score, row.r.score, boardScore));
      if (!v.fresh) for (const row of made) popIn(row.node);
    }
    fitScale(root, wrap);
    return undefined;
  }
  const boardScore = (x) => num(x) + '점';
  function boardSettle(v, withFirst) {
    v.live.forEach((row, i) => {
      const r = row.r;
      row.node.style.order = i;
      setText(row.rank, String(r.rank));
      row.node.classList.toggle('is-first', withFirst && i === 0 && r.score > 0);
      row.node.classList.toggle('is-second', withFirst && i === 1 && v.live[0].r.score > 0);
      row.node.classList.toggle('is-top', i === 0);
      const moved = v.hadPrev ? v.prevRank.get(r.name) - (i + 1) : 0;
      row.move.className = 'vz-bmove' + (moved > 0 ? ' is-up' : '');
      clear(row.move);
      if (moved) row.move.append(ic(moved > 0 ? 'arrowUp' : 'arrowDown'), String(Math.abs(moved)));
      setText(row.gain, r.gain !== undefined ? '+' + num(r.gain) : '');
    });
  }

  // 색종이. 씨앗이 같으면 늘 같은 자리: 다시 그려도 튀지 않는다. 가운데(시상대)는 비운다.
  // keep: 글이 있는 자리를 비운다(빈 하늘에만 날린다). {l: 왼쪽 띠가 시작하는 높이 %, r: 오른쪽 띠 가운데 rx% 오른쪽이 시작하는 높이 %, rx}
  function confettiField(count, seed, keep) {
    let s = seed || 11;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const k = keep || {};
    const layer = el('div', { class: 'vz-confetti', 'aria-hidden': 'true' });
    for (let i = 0; i < count; i++) {
      const side = i % 2;
      const x = side ? 62 + rnd() * 38 : rnd() * 20;
      const floor = side ? (k.r && x > (k.rx || 0) ? k.r : 0) : k.l || 0; // 이 높이 위로는 글이 있다(0 = 화면 위 바깥에서부터 난다)
      const top = floor ? Math.round(floor + rnd() * 14) : 0; // 조각마다 조금씩 다른 높이에서 나타난다(한 줄로 서지 않게)
      const y = floor ? floor + rnd() * (78 - floor) : side ? rnd() * 72 : 28 + rnd() * 50;
      const shape = i % 3;
      const piece = el('i', { class: i % 5 === 0 ? 'is-drift' : '', style: {
        '--x': x.toFixed(1) + '%', '--y': y.toFixed(1) + '%', '--y0': top ? top + '%' : null, '--c': C(i % 7), '--s': (1.3 + rnd() * 1.3).toFixed(2), '--ar': shape === 0 ? '.42' : '1', '--br': shape === 1 ? '50%' : '22%',
        '--rot': Math.round(rnd() * 180) + 'deg', '--dx': (rnd() * 8 - 4).toFixed(1), '--dur': (i % 5 === 0 ? 7 + rnd() * 5 : 2.2 + rnd() * 1.4).toFixed(2) + 's', '--dl': (i % 5 === 0 ? rnd() * 6 : rnd() * 1.3).toFixed(2) + 's',
      } });
      layer.appendChild(piece);
    }
    return layer;
  }

  // 시상대의 빈 하늘: 왼쪽 위에는 제목과 안내 글이, 오른쪽 위에는 참여 코드와 QR이 있다. 색종이는 그 아래에서만 난다.
  const SKY = { l: 38, r: 24, rx: 70 };
  // 시상대: 점수를 얻은 사람만 오른다. 3위 → 2위 → 1위 순서로 블록이 솟고, 캐릭터가 내려앉고, 왕관이 마지막에 떨어진다.
  function podium(root, list, key) {
    const sig = key + '|' + list.slice(0, 5).map((r) => `${r.name}:${r.score}:${r.avatar}`).join('|');
    const v = ensure(root, sig, () => {
      const top = list.slice(0, 3);
      const seat = (place, delay) => {
        const r = top[place - 1];
        const on = !!r && r.score > 0;
        return el('div', { class: `vz-podium-seat p${place}` + (on ? '' : ' is-vacant'), style: { '--d': delay + 'ms' } },
          on ? el('div', { class: 'vz-podium-who' }, place === 1 && LP.crown ? LP.crown() : null, face(r.avatar, 'vz-podium-ava'),
            el('div', { class: 'vz-podium-name', text: r.name }), el('div', { class: 'vz-podium-score', text: num(r.score) + '점' })) : null,
          el('div', { class: 'vz-podium-block' }, el('b', { text: String(place) })));
      };
      const anyone = top.some((r) => r.score > 0);
      const pod = el('div', { class: 'vz-podium' }, seat(2, 900), seat(1, 1800), seat(3, 0));
      const rest = list.slice(3, 5).filter((r) => r.score > 0);
      const runners = el('div', { class: 'vz-runners' }, rest.map((r) => el('div', { class: 'vz-runner' }, el('em', { text: `${r.rank}위` }), avatar(r.avatar), el('span', { text: r.name }), el('b', { text: num(r.score) + '점' }))));
      const wrap = el('div', { class: 'vz-final' }, anyone ? null : el('div', { class: 'vz-podium-note', text: '아직 점수를 얻은 사람이 없어요' }), pod, runners);
      root.appendChild(wrap);
      const st = { wrap, pod, anyone };
      if (anyone && !reduced()) {
        if (cx.still) wrap.insertBefore(confettiField(40, 5, SKY), wrap.firstChild);
        else {
          wrap.classList.add('is-play');
          const timer = setTimeout(() => {
            if (!wrap.isConnected) return;
            const layer = confettiField(56, 5, SKY);
            layer.classList.add('is-play');
            wrap.insertBefore(layer, wrap.firstChild);
          }, 2900);
          onLeave(root, () => clearTimeout(timer));
        }
      }
      return st;
    });
    // 칸이 낮으면 통째로 줄인다. 칸이 넘침을 허락하면(overflow: visible) 위쪽 빈 하늘을 조금 빌린다.
    if (cx.fit) {
      const u = unitOf(v.wrap);
      const H = v.pod.clientHeight / u;
      const need = 84;
      if (H > 0) {
        const loose = getComputedStyle(root).overflowY === 'visible';
        const k = Math.max(0.45, Math.min(1, (H + (loose ? Math.min(26, Math.max(0, need - H)) : 0)) / need));
        v.pod.style.setProperty('--k', k.toFixed(3));
      }
    }
    return undefined;
  }

  // =====================================================================
  // Q&A. 무대(fit)에서는 왼쪽에 지금 답하는 질문 하나, 오른쪽에 다음 질문 셋. 그 밖에서는 한 줄 목록.
  // =====================================================================
  function qna(root, list, key, opts) {
    const o = opts || {};
    begin(root, o);
    remember(root, () => qna(root, list, key, opts), opts);
    root._spotStep = null;
    const feat = cx.fit;
    const v = ensure(root, key + (feat ? ':feat' : ':list'), () => {
      const wrap = root.appendChild(el('div', { class: 'vz-qna' + (feat ? ' is-feat' : '') }));
      const st = { wrap, map: new Map() };
      if (feat) {
        st.cap1 = el('div', { class: 'vz-qcap' });
        st.featBox = wrap.appendChild(el('div', { class: 'vz-qfeat' }, st.cap1));
        st.cap2 = el('div', { class: 'vz-qcap', text: '다음 질문 · 공감이 많은 순서' });
        st.more = el('div', { class: 'vz-qmore hidden' });
        st.listBox = wrap.appendChild(el('div', { class: 'vz-qlist' }, st.cap2, st.more));
      }
      return st;
    });
    const hl = o.highlight;
    const sorted = [...(list || [])].sort((a, b) => (b.id === hl) - (a.id === hl) || (a.status === 'answered') - (b.status === 'answered') || b.votes - a.votes || a.at - b.at);
    const shown = feat ? sorted.slice(0, 4) : sorted;
    const fresh = v.fresh;
    flip([...v.map.values()].map((r) => r.row), () => {
      const seen = new Set();
      shown.forEach((q, i) => {
        seen.add(q.id);
        let r = v.map.get(q.id);
        if (!r) {
          const count = el('b');
          const votes = el('div', { class: 'vz-votes' }, ic('thumb'), el('i', { text: '공감' }), count);
          const state = el('span', { class: 'vz-qstate' });
          const extra = el('div', { class: 'vz-qextra' });
          const text = el('div', { class: 'vz-qtext' }, el('span', { text: q.text }), state);
          const row = el('div', { class: 'vz-qrow' }, votes, text, extra);
          r = { row, votes, count, extra, state, text };
          v.map.set(q.id, r);
          if (!fresh) popIn(row);
        }
        const home = feat ? (i === 0 ? v.featBox : v.listBox) : v.wrap;
        if (r.row.parentNode !== home) {
          if (feat && home === v.listBox) home.insertBefore(r.row, v.more);
          else home.appendChild(r.row);
        }
        r.row.style.order = i;
        if (r.lastVotes !== undefined && q.votes > r.lastVotes && !cx.still && r.votes.animate) r.votes.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 260, easing: EASE });
        r.lastVotes = q.votes;
        setText(r.count, num(q.votes));
        setText(r.text.firstChild, q.text);
        r.text.className = 'vz-qtext ' + sizeTier(q.text, 34, 70);
        r.row.className = 'vz-qrow' + (q.status === 'answered' ? ' answered' : '') + (q.status === 'pending' || q.status === 'hidden' ? ' pending' : '') + (q.id === hl ? ' hl' : '') + (r.row.classList.contains('is-in') ? ' is-in' : '');
        setText(r.state, { answered: '답변 완료', pending: '승인 대기', hidden: '숨김' }[q.status] || '');
        if (o.onItem) o.onItem(clear(r.extra), q);
      });
      for (const [id, r] of v.map) {
        if (!seen.has(id)) {
          r.row.remove();
          v.map.delete(id);
        }
      }
      if (feat) {
        const first = shown[0];
        setText(v.cap1, !first ? '' : first.id === hl ? '지금 답하는 질문' : first.status === 'answered' ? '답한 질문' : '공감이 가장 많은 질문');
        v.featBox.classList.toggle('hidden', !first);
        v.listBox.classList.toggle('hidden', shown.length < 2);
        v.wrap.classList.toggle('is-single', shown.length === 1);
        const rest = sorted.length - shown.length;
        v.more.classList.toggle('hidden', rest <= 0);
        setText(v.more, rest > 0 ? `질문이 ${num(rest)}개 더 있어요` : '');
      }
    }, { duration: 420 });
    setEmpty(v.wrap, !sorted.length, o.empty || '질문이 올라오면 여기에 나타나요');
    if (feat) v.wrap.classList.toggle('is-feat', !!sorted.length);
    fitScale(root, v.wrap);
  }

  // =====================================================================
  // 내용 슬라이드
  // =====================================================================
  const OWN_TITLE = ['heading', 'quote', 'number', 'join'];
  // 제목을 차트가 직접 그리는 슬라이드인가(그러면 부르는 쪽은 위에 질문을 따로 쓰지 않는다)
  const ownsTitle = (slide) => !!slide && slide.type === 'content' && OWN_TITLE.includes((slide.config || {}).layout);
  function content(root, slide, key, o) {
    const c = slide.config || {};
    const layout = c.layout || 'paragraph';
    const say = (o && o.bubble) || ''; // 진행 캐릭터의 말풍선(발표의 첫 제목 슬라이드에서 무대가 넘겨 준다)
    const v = ensure(root, [key, layout, c.imageId || '', slide.question || '', c.body || '', c.big || '', c.author || '', say].join('\u0001'), () => {
      const img = c.imageId ? el('img', { src: '/img/' + c.imageId, alt: '' }) : null;
      const lines = (c.body || '').split('\n').map((x) => x.trim()).filter(Boolean);
      const side = img ? el('div', { class: 'vz-ct-img' }, img) : null;
      let body;
      if (layout === 'heading') {
        body = el('div', { class: 'vz-ct ct-heading' },
          el('div', { class: 'vz-ct-main' }, el('h1', { class: sizeTier(slide.question || '', 22, 44), text: slide.question || '' }), c.body ? el('p', { class: 'vz-lead', text: c.body }) : null),
          side || el('div', { class: 'vz-hostfig' }, say ? el('div', { class: 'vz-bubble', text: say }) : null, face(LP.HOST)));
      } else if (layout === 'bullets') {
        body = el('div', { class: 'vz-ct ct-bullets' },
          el('div', { class: 'vz-ct-main' }, el('ul', { data: { n: lines.length <= 4 ? 'few' : lines.length <= 6 ? 'mid' : 'many' } }, lines.map((x, i) => el('li', null, el('i', { class: 'vz-key', text: String(i + 1), style: { '--c': C(i) } }), el('span', { text: x.replace(/^[-•·*]\s*/, '') }))))), side);
      } else if (layout === 'image') {
        body = el('div', { class: 'vz-ct ct-image' }, img || el('div', { class: 'vz-pin-noimg', text: '이미지를 올려 주세요' }), c.body ? el('p', { class: 'vz-ct-cap', text: c.body }) : null);
      } else if (layout === 'quote') {
        const text = c.body || slide.question || '';
        body = el('div', { class: 'vz-ct ct-quote' }, el('blockquote', { class: sizeTier(text, 40, 90), text }), c.author ? el('cite', { text: '— ' + c.author }) : null);
      } else if (layout === 'number') {
        body = el('div', { class: 'vz-ct ct-number' }, el('b', { class: sizeTier(c.big || '0', 5, 9), text: c.big || '0' }), c.body ? el('p', { class: 'vz-lead', text: c.body }) : null);
      } else if (layout === 'join') {
        body = el('div', { class: 'vz-ct ct-join' }, o && o.join ? o.join() : el('p', { class: 'vz-lead', text: '큰 화면에 참여 코드와 QR이 나와요' }));
      } else {
        body = el('div', { class: 'vz-ct ct-paragraph' }, el('div', { class: 'vz-ct-main' }, c.body ? el('p', { class: 'vz-lead ' + sizeTier(c.body, 120, 260), text: c.body }) : null), side);
      }
      root.appendChild(body);
      if (!cx.still && body.animate) body.animate([{ opacity: 0, transform: 'translateY(calc(var(--u) * 1.5))' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: EASE });
      return { body };
    });
    fitScale(root, v.body);
  }

  // =====================================================================
  // 대기실: 들어온 사람들. list = [[이름, 캐릭터 코드], ...] (들어온 순서, 마지막이 가장 새 사람)
  // =====================================================================
  const TIERS = [
    { id: 'a', max: 12, cols: 4, cell: 21.5 },
    { id: 'b', max: 30, cols: 6, cell: 16.6, extra: 1.6 },
    { id: 'c', max: 60, cols: 10, cell: 12 },
    { id: 'd', max: Infinity, cols: 12, cell: 7.4 },
  ];
  function crowd(root, list, key, opts) {
    const o = opts || {};
    begin(root, o);
    remember(root, () => crowd(root, list, key, opts), opts);
    const v = ensure(root, key, () => {
      const top = el('div', { class: 'vz-crowd-top' });
      const grid = el('div', { class: 'vz-crowd-grid' });
      const wrap = root.appendChild(el('div', { class: 'vz-crowd' }, top, grid));
      return { wrap, top, grid, map: new Map(), more: null, lastNew: null };
    });
    const all = list || [];
    // 단계 고르기: 사람 수에 맞는 첫 단계. 칸 높이에 줄이 다 안 들어가면 다음 단계로 간다
    const u = unitOf(v.wrap);
    const H = cx.fit || !cx.solo ? innerH(root, u) : 0;
    let tier = TIERS[TIERS.length - 1];
    for (const tr of TIERS) {
      if (all.length > tr.max) continue;
      if (H && tr.id !== 'd' && Math.ceil(all.length / tr.cols) * tr.cell + (tr.extra || 0) > H + 0.5) continue;
      tier = tr;
      break;
    }
    // 마지막 단계에서는 방금 온 3명을 위에 크게 두고, 나머지 원판은 칸에 들어가는 만큼만 (남는 수는 "+N명")
    const lift = tier.id === 'd' ? Math.min(3, all.length) : 0;
    const gridPeople = all.slice(0, all.length - lift);
    let room = gridPeople.length;
    if (tier.id === 'd' && H) room = Math.max(tier.cols, Math.floor((H - 24) / tier.cell) * tier.cols);
    const limit = gridPeople.length <= room ? gridPeople.length : room - 2; // 넘치면 끝의 두 칸은 "+N명"이 쓴다
    const hiddenCount = gridPeople.length - limit;
    const keep = gridPeople.slice(hiddenCount);
    // 자리: 보통은 들어온 순서. 칸이 다 찬 뒤에는 새로 내려온 사람이 가장 오래된 사람의 자리에 들어간다(나머지는 그대로).
    let inGrid = keep;
    if (tier.id === 'd' && v.slots && v.slots.length) {
      const byName = new Map(keep.map((p) => [p[0], p]));
      const slots = v.slots.slice(0, limit).map((n) => (byName.has(n) ? n : null));
      const seated = new Set(slots.filter(Boolean));
      const waiting = keep.filter((p) => !seated.has(p[0])).map((p) => p[0]);
      for (let i = 0; i < slots.length && waiting.length; i++) if (slots[i] === null) slots[i] = waiting.shift();
      while (slots.length < limit && waiting.length) slots.push(waiting.shift());
      inGrid = slots.filter(Boolean).map((n) => byName.get(n));
    }
    v.slots = tier.id === 'd' ? inGrid.map((p) => p[0]) : [];
    const named = new Set(tier.id === 'c' ? keep.slice(-6).map((p) => p[0]) : []);
    const inTop = lift ? all.slice(all.length - lift) : [];
    const newest = all.length ? all[all.length - 1][0] : null;
    const arrived = !v.fresh && newest !== v.lastNew && newest !== null && !v.map.has(newest);
    const fresh = v.fresh;
    flip([...v.map.values()], () => {
      v.wrap.dataset.tier = tier.id;
      // 한 줄이 다 차지 않으면 가운데로 모은다
      const cols = Math.max(1, Math.min(tier.cols, inGrid.length + (hiddenCount > 0 ? 2 : 0)));
      v.grid.style.setProperty('--cols', String(cols));
      v.grid.style.maxWidth = cols < tier.cols ? ((cols / tier.cols) * 100).toFixed(2) + '%' : '';
      const seen = new Set();
      const put = (p, home, pos, withName) => {
        const id = p[0];
        seen.add(id);
        let node = v.map.get(id);
        if (!node) {
          node = el('div', { class: 'vz-person' }, avatar(p[1]), el('span', { text: p[0] }));
          v.map.set(id, node);
          if (!fresh) popIn(node, id === newest ? 'is-arrive' : 'is-in');
        } else if (node.firstChild.dataset && node.firstChild.dataset.code !== String(p[1])) node.replaceChild(avatar(p[1]), node.firstChild);
        if (node.parentNode !== home || home.children[pos] !== node) home.insertBefore(node, home.children[pos] || null);
        node.classList.toggle('is-new', id === newest);
        node.classList.toggle('is-named', !!withName);
      };
      if (v.more && v.more.parentNode) v.more.remove();
      inGrid.forEach((p, i) => put(p, v.grid, i, named.has(p[0])));
      inTop.forEach((p, i) => put(p, v.top, i, true));
      for (const [id, node] of v.map) {
        if (!seen.has(id)) {
          node.remove();
          v.map.delete(id);
        }
      }
      if (hiddenCount > 0) {
        if (!v.more) v.more = el('div', { class: 'vz-crowd-more' });
        setText(v.more, `+${num(hiddenCount)}명`);
        v.grid.appendChild(v.more);
      }
    }, { scale: true, duration: 260 });
    if (arrived || fresh) v.lastNew = newest;
    fitScale(root, v.wrap);
  }

  // slide: {id, type, question, config}, tally: 집계(없으면 0으로 그린다: 보기 목록은 첫 응답 전에도 보인다)
  function drawSlide(root, slide, tally, key, o) {
    switch (slide.type) {
      case 'choice': return choice(root, slide, tally, key, Object.assign({}, o, { reveal: !!(tally && tally.correct) || o.reveal }));
      case 'quiz':
        if (slide.config.mode === 'type') return typed(root, slide, tally, key + ':typed');
        // 무대에서는 문제 화면의 타일이 그대로 정답을 보여 준다. 작은 화면과 보고서에서는 막대
        if (!cx.solo && !cx.compact) return tiles(root, slide, tally, key + ':tiles', Object.assign({}, o, { reveal: true }));
        return choiceBars(root, slide, tally, key + ':bars', { correct: (tally && tally.correct) || slide.config.correct || null });
      case 'wordcloud': return cloud(root, slide, tally, key, o);
      case 'open': return open(root, slide, tally, key, o);
      case 'scale': return scale(root, slide, tally, key);
      case 'ranking': return ranking(root, slide, tally, key);
      case 'points': return points(root, slide, tally, key);
      case 'grid': return grid(root, slide, tally, key);
      case 'pin': return pin(root, slide, tally, key);
      case 'number': return number(root, slide, tally, key);
      case 'content': return content(root, slide, key, o);
      default: return undefined;
    }
  }
  function draw(root, slide, tally, opts) {
    const o = opts || {};
    begin(root, o);
    remember(root, () => draw(root, slide, tally, opts), opts);
    if (!(slide.type === 'open' && slide.config.layout === 'spotlight')) root._spotStep = null;
    return drawSlide(root, slide, tally, slide.id + ':' + slide.type, o);
  }

  // ===== 예시 데이터(편집 미리보기, 축소판, 시험 응답 표시) =====
  function sample(slide, seed) {
    const c = slide.config || {};
    let s = (seed || 7) * 9301 + 49297;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const opts = c.options || [];
    switch (slide.type) {
      case 'choice': {
        // 예시 응답: 첫 보기가 앞서는 차분한 분포(12 · 5 · 3 · 1). 다섯째 보기부터만 씨앗으로 흔든다.
        const lead = [12, 5, 3, 1];
        const counts = opts.map((_, i) => (i < lead.length ? lead[i] : Math.round(1 + rnd() * 5)));
        return { n: counts.reduce((a, b) => a + b, 0), counts };
      }
      case 'quiz': {
        if (c.mode === 'type') return { n: 14, right: 9, answers: [{ text: (c.answers && c.answers[0]) || '정답', count: 9, ok: true }, { text: '다른 답', count: 3, ok: false }, { text: '또 다른 답', count: 2, ok: false }] };
        const counts = opts.map((_, i) => ((c.correct || []).includes(i) ? 11 : Math.round(1 + rnd() * 4)));
        return { n: counts.reduce((a, b) => a + b, 0), counts, correct: c.correct || [], right: 11 };
      }
      case 'wordcloud':
        return { n: 18, distinct: 12, words: [['참여', 9], ['소통', 7], ['성장', 6], ['도전', 5], ['협업', 4], ['재미', 4], ['변화', 3], ['신뢰', 3], ['속도', 2], ['배움', 2], ['여유', 1], ['응원', 1]].map(([word, count]) => ({ word, count })) };
      case 'open':
        return { n: 4, total: 4, items: ['응답은 이렇게 쪽지로 나타나요', '회의 시간을 조금 줄이면 좋겠어요', '서로 칭찬하는 시간을 만들어요', '자료를 미리 공유해 주세요'].map((text, i) => ({ id: 's' + i, text, at: 10 - i })) };
      case 'scale':
        return { n: 12, items: (c.items || []).map((_, i) => ({ avg: Math.max(1.4, Math.min(c.max, c.max - 0.6 - ((i * 37) % 23) / 10)), dist: Array.from({ length: c.max }, (_, k) => Math.round(1 + rnd() * 5 + (k === c.max - 2 ? 3 : 0))) })) };
      case 'ranking': {
        const order = opts.map((_, i) => i);
        return { n: 10, order, score: opts.map((_, i) => (opts.length - i) * 10 - Math.min(i * 2, 8)), firsts: opts.map((_, i) => Math.max(0, 6 - i * 2)), max: opts.length * 10 };
      }
      case 'points': {
        const sums = opts.map((_, i) => Math.round(120 + rnd() * 260 - i * 20));
        const total = sums.reduce((a, b) => a + b, 0);
        return { n: 10, sums, total, order: opts.map((_, i) => i).sort((a, b) => sums[b] - sums[a]), avg: sums.map((x) => Math.round(x / 10)) };
      }
      case 'grid':
        return { n: 9, max: 10, items: (c.items || []).map((_, i) => ({ x: 2 + ((i * 53) % 70) / 10, y: 2.5 + ((i * 31 + 40) % 65) / 10 })) };
      case 'pin':
        return { n: 12, pins: Array.from({ length: 12 }, () => [0.2 + rnd() * 0.6, 0.2 + rnd() * 0.6]) };
      case 'number': {
        const steps = Math.round((c.max - c.min) / (c.step || 1)) + 1;
        const k = Math.min(20, Math.max(2, steps));
        const w = (c.max - c.min) / k;
        const bins = Array.from({ length: k }, (_, i) => ({ from: c.min + i * w, to: c.min + (i + 1) * w, count: Math.max(0, Math.round(7 - Math.abs(i - k * 0.6) * 1.6 + rnd() * 2)) }));
        return { n: bins.reduce((a, b) => a + b.count, 0), bins, exact: false, mean: c.min + (c.max - c.min) * 0.58, median: c.min + (c.max - c.min) * 0.6 };
      }
      default:
        return null;
    }
  }

  // ===== 표로 보기 (차트와 같은 값을 글자로) =====
  function table(slide, t) {
    const c = slide.config;
    const head = (cols) => el('thead', null, el('tr', null, cols.map((x) => el('th', { text: x }))));
    const body = (rowsIn) => el('tbody', null, rowsIn.map((r) => el('tr', null, r.map((x) => el('td', { text: x === undefined || x === null ? '' : String(x) })))));
    const make = (cols, rowsIn) => el('div', { class: 'table-scroll' }, el('table', { class: 'simple' }, head(cols), body(rowsIn)));
    if (!t) return null;
    switch (slide.type) {
      case 'choice': return make(['보기', '응답 수', '비율', c.correct && c.correct.length ? '정답' : ''], c.options.map((name, i) => [name, t.counts[i], pct(t.counts[i], t.n) + '%', c.correct && c.correct.includes(i) ? '✓' : '']));
      case 'quiz': return c.mode === 'type' ? make(['입력한 답', '응답 수', '정답'], t.answers.map((a) => [a.text, a.count, a.ok ? '✓' : ''])) : make(['보기', '응답 수', '비율', '정답'], c.options.map((name, i) => [name, t.counts[i], pct(t.counts[i], t.n) + '%', c.correct.includes(i) ? '✓' : '']));
      case 'wordcloud': return make(['단어', '횟수', ''], t.words.map((w) => [w.word, w.count, w.hidden ? '숨김' : '']));
      case 'open': return make(['응답', ''], t.items.map((x) => [x.text, x.hidden ? '숨김' : '']));
      case 'scale': return make(['항목', '평균', ...Array.from({ length: c.max }, (_, k) => `${k + 1}점`)], c.items.map((name, i) => [name, t.items[i].avg, ...t.items[i].dist]));
      case 'ranking': return make(['순위', '보기', '점수', '1위로 고른 수'], t.order.map((opt, pos) => [pos + 1, c.options[opt], t.score[opt], t.firsts[opt]]));
      case 'points': return make(['보기', '받은 점수', '비율', '1인 평균'], t.order.map((opt) => [c.options[opt], t.sums[opt], pct(t.sums[opt], t.total) + '%', t.avg[opt]]));
      case 'grid': return make(['항목', c.xLabel || '가로축', c.yLabel || '세로축'], c.items.map((name, i) => [name, t.items[i].x, t.items[i].y]));
      case 'number': return make([t.exact ? '값' : '구간', '응답 수'], t.bins.map((b) => [t.exact ? b.from : `${num(b.from)}~${num(b.to)}`, b.count]));
      case 'pin': return make(['핀 수', c.correct ? '정답 영역 안' : ''], [[t.n, c.correct ? t.hit : '']]);
      default: return null;
    }
  }

  g.Viz = { draw, board, qna, options, crowd, sample, table, pct, num, ownsTitle, hideTip, lockup, confetti: confettiField };
})(window);
