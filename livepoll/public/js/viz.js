'use strict';
// 결과 시각화: 무대의 결과 칸, 그리고 그것을 작게 다시 쓰는 휴대폰·리모컨·결과 보고서·편집 축소판.
// 원칙
//  - 같은 슬라이드에서는 요소를 다시 만들지 않는다. 보기 번호·단어·응답 id로 찾아 값만 고친다(ensure + Map).
//    그래야 1초마다 오는 집계에 막대가 자라고, 숫자가 구르고, 카드와 줄이 제자리에서 옮겨 간다(FLIP).
//  - 색은 보기 번호대로 --c1..--c8 (보기 i = 색 i: 휴대폰 버튼, 무대 막대, 퀴즈 타일이 같다).
//  - 크기는 CSS가 무대 단위(--u)로 잡는다. 줄 수에 맞는 단계(data-step)를 여기서 고른다: 큰 단계부터 입혀 보고 글이 잘리지 않는 첫 단계를 쓴다.
//    청중이 읽는 글은 본문 크기(--st-body) 아래로 내려가지 않는다. 넘치면 줄이지 않고 덜 보여 준다(쪽 나누기).
//  - 축소판(o.mini)과 '움직임 줄이기'에서는 움직임과 마우스 값을 끈다.
// 부르는 쪽이 줄 수 있는 것(o): fit(높이가 정해진 칸), compact(휴대폰·리모컨), mini(축소판), reveal(정답 공개),
//   collect(응답을 모으는 중: 수를 보이지 않고 보기를 큰 네모로 세운다. 오른쪽에는 진행자 칸을 비운다) + total(방에 있는 사람 수: 점의 크기를 처음부터 정한다),
//   onItem(card, item), onWord(span, word), join(), final, highlight, empty, lockup(false면 정답 공개의 큰 숫자를 그리지 않는다)
(function (g) {
  const LP = g.LP;
  const { el, clear, icon } = LP;
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const num = (n) => (Number.isInteger(n) ? n.toLocaleString('ko-KR') : (Math.round(n * 10) / 10).toLocaleString('ko-KR'));
  // 숫자 질문의 값은 눈금만큼 잘게 적는다: 눈금이 0.01이면 둘째 자리까지(정답 3.14가 3.1로 보이지 않게). 눈금이 0.1 이상이면 첫째 자리까지
  const fineOf = (c) => ([c.step, c.min, c.max, c.margin, c.correct].some((x) => x && Math.abs(x * 10 - Math.round(x * 10)) > 1e-6) ? (n) => (Math.round(n * 100) / 100).toLocaleString('ko-KR') : num);
  const people = (n) => `${num(n)}명`;
  const C = (i) => `var(--c${(i % 8) + 1})`;
  const clamp01 = (x) => Math.max(0, Math.min(1, x || 0));
  const EASE = 'cubic-bezier(.2, .8, .2, 1)';
  const T_DATA = 600;
  const T_OPEN = 180; // 결과가 열릴 때: 네모가 번호표로 거의 줄어든 뒤에 막대와 수가 떠난다(viz.css .is-opening의 --open과 같다)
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
    // 칸의 크기를 u로 재 둔다: 그림이 칸 높이를 채우게 하는 데(--bh) 쓴다
    cx.u = cx.fit ? unitOf(root) : 0;
    cx.H = cx.u ? innerH(root, cx.u) : 0;
    cx.W = cx.u ? root.clientWidth / cx.u : 0;
    if (cx.H) root.style.setProperty('--bh', cx.H.toFixed(1));
    // 모으는 동안 오른쪽에 서는 진행자 칸(52u)과 그 앞의 틈. 부르는 쪽이 칸의 오른쪽을 이미 비워 두었으면 그만큼 뺀다
    cx.side = cx.collect && cx.u ? Math.max(0, 57 - parseFloat(getComputedStyle(root).paddingRight) / cx.u) : 0;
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
  LP.onFonts(() => {
    clearTimeout(fontTimer);
    fontTimer = setTimeout(() => {
      emCache.clear();
      for (const r of [...liveRoots]) {
        if (!r.isConnected) {
          liveRoots.delete(r);
          continue;
        }
        for (const box of [r, ...r.querySelectorAll('[data-vkey]')]) {
          if (!box._v) continue;
          box._v.sig = ''; // 단어 자리 다시 재기
          box._v.stepSig = ''; // 글자 단계 다시 고르기
          box._v.chipSig = '';
          box._v.sizeSig = '';
          box._v.axisSig = '';
          box._v.low = 0;
        }
        try {
          if (r._vzAgain) r._vzAgain();
        } catch (e) { /* 다시 그리기는 덤이다 */ }
      }
    }, 80);
  });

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
  // 여러 값을 한 박자로 굴린다: 수와 비율처럼 함께 읽는 값은 늘 같은 순간의 것을 보여 준다(따로 구르면 "1명 17%" 같은 틀린 짝이 비친다).
  // paint(값들, 움직이는 중인가). 정수는 정수로 반올림해서 준다.
  // 값이 그대로여도 쓰는 법은 달라질 수 있다(응답을 모을 때는 비율을 뺀다). 그래서 늘 가장 새 paint로 쓰고, 멈춰 있으면 그 자리에서 다시 쓴다.
  function setVals(st, node, to, start, paint, delay) {
    st.paint = paint;
    if (st.to && st.to.length === to.length && to.every((x, i) => x === st.to[i])) {
      if (st.cur && st.cur.every((x, i) => x === st.to[i])) paint(st.cur, false);
      return;
    }
    cancelAnimationFrame(st.raf || 0);
    const from = st.cur && st.cur.length === to.length ? st.cur.slice() : start;
    st.to = to.slice();
    if (cx.still || !node.isConnected) {
      st.cur = to.slice();
      paint(st.cur, false);
      return;
    }
    const t0 = performance.now() + (delay || 0);
    const step = (now) => {
      const p = Math.min(1, Math.max(0, (now - t0) / T_DATA));
      const e = 1 - Math.pow(1 - p, 3);
      st.cur = p < 1 ? to.map((v, i) => from[i] + (v - from[i]) * e) : to.slice();
      st.paint(p < 1 ? st.cur.map((v, i) => (Number.isInteger(to[i]) ? Math.round(v) : v)) : st.cur, p < 1);
      if (p < 1) st.raf = requestAnimationFrame(step);
    };
    st.cur = from;
    paint(from, true);
    st.raf = requestAnimationFrame(step);
  }
  // 구르는 동안에는 자릿수마다 같은 너비의 칸(.dg)에 넣어 옆 글자가 흔들리지 않게 한다
  function digits(node, text, rolling) {
    const host = node.parentElement;
    if (host) host.classList.toggle('is-rolling', rolling);
    if (!rolling && !node.firstElementChild) return setText(node, text);
    clear(node); // 멈춘 뒤에는 칸(.dg)을 걷어 낸다
    if (!rolling) return node.append(text);
    for (const ch of text) node.append(/[0-9]/.test(ch) ? el('span', { class: 'dg', text: ch }) : document.createTextNode(ch));
    return undefined;
  }
  function popIn(node, cls) {
    if (cx.still) return;
    node.classList.add(cls || 'is-in');
    setTimeout(() => node.classList.remove(cls || 'is-in'), 800);
  }
  // 값 배열을 지금 값에서 목표까지 옮기며 매 프레임 그린다(도넛 조각, 거미줄 꼭짓점).
  function tween(st, to, paint, delay) {
    cancelAnimationFrame(st.raf || 0);
    const from = st.cur && st.cur.length === to.length ? st.cur.slice() : to.map(() => 0);
    if (cx.still) {
      st.cur = to.slice();
      return paint(st.cur);
    }
    const t0 = performance.now() + (delay || 0);
    const step = (now) => {
      const p = clamp01((now - t0) / T_DATA);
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
  // 글이 제 칸(줄 수 제한)에서 잘렸는가. 반 줄보다 많이 넘칠 때만 잘린 것으로 본다.
  const isCut = (node) => node.scrollHeight - node.clientHeight > parseFloat(getComputedStyle(node).lineHeight) * 0.5;
  // 칸의 크기(u)가 지난번에 잰 것과 같은가. 창이 커져도(전체 화면) 무대는 같은 비례로 커지고, px로 반올림된 만큼만 다르다: 그 차이로 글의 단계가 바뀌어 화면이 튀지 않게 한다
  const sameRoom = (at) => !!at && Math.abs(at[0] - cx.W) < .6 && Math.abs(at[1] - cx.H) < .6;
  // 큰 단계부터 차례로 입혀 보고, 칸을 넘지도 글이 잘리지도 않는 첫 단계를 고른다. 글과 칸이 그대로면 다시 재지 않는다.
  // tune: 단계마다 먼저 맞출 것이 있으면 부른다(점 차트의 한 줄 개수)
  function pickStep(v, node, steps, sig, labels, tune) {
    if (v.stepSig === sig + '|' && sameRoom(v.stepAt)) return;
    v.stepSig = sig + '|'; // 글꼴이 새로 오면 ''로 지워진다
    v.stepAt = [cx.W, cx.H];
    node.style.removeProperty('--labfit'); // 지난번 글에 맞춘 너비로 재면, 길어진 이름이 자리가 있는데도 접힌다
    for (const s of steps) {
      node.dataset.step = s;
      if (tune) tune();
      if (!cx.H || (!overflows(node) && !labels().some(isCut))) break;
    }
    // 여러 줄로 접힌 이름은 접힌 만큼만 자리를 차지하게 한다(글 옆에 빈 띠가 남지 않고 막대가 길어진다)
    if (!labels().length || node.classList.contains('is-vert') || node.classList.contains('vz-legend')) return;
    const ink = Math.max(...labels().map(inkWidth));
    // 무대 단위로 적어 둔다: px로 적으면 창이 커질 때(전체 화면) 글만 커지고 칸은 그대로라 이름이 다시 접힌다. 글자 너비도 크기마다 조금씩 반올림되므로 그만큼 더 준다
    const w = Math.min(ink * 1.012 + 2, parseFloat(getComputedStyle(labels()[0]).maxWidth) || Infinity);
    if (ink) node.style.setProperty('--labfit', cx.u ? `calc(var(--u) * ${Math.ceil((w / cx.u) * 10) / 10})` : Math.ceil(w) + 'px');
    if (tune) tune(); // 이름 칸이 좁아졌으면 그만큼 더 놓을 수 있다
  }
  // 접힌 글의 실제 너비(px): 가장 긴 줄
  function inkWidth(node) {
    const range = document.createRange();
    range.selectNodeContents(node);
    const k = node.getBoundingClientRect().width / (node.offsetWidth || 1) || 1; // 축소판은 통째로 줄여 그린다
    return Math.max(0, ...[...range.getClientRects()].map((r) => r.width)) / k;
  }
  // 내용이 칸보다 커질 때만 통째로 줄인다(마지막 안전장치). 평소에는 아무 일도 하지 않는다.
  function overflows(wrap) {
    // 가운데로 모은 배치는 위아래로 똑같이 넘쳐서 scrollHeight에 절반만 잡힌다. 잴 때만 위로 붙인다(.vz-measure).
    wrap.classList.add('vz-measure');
    const ch = wrap.clientHeight;
    const sh = wrap.scrollHeight;
    wrap.classList.remove('vz-measure');
    // 글자 획은 줄 높이보다 조금 더 내려간다. 파이어폭스는 그만큼도 넘친 것으로 세므로, 눈에 보이지 않는 만큼(0.4u)은 봐준다
    return ch && sh > ch + Math.max(1, (cx.u || 0) * 0.4) ? sh / ch : 0;
  }
  // 움직이는 중인 쪽지는 옮겨 그린 만큼 넘친 것으로 잡힌다. 그래서 쪽지 벽은 그려진 자리가 아니라 놓인 자리(offset*)로 잰다
  function spills(wrap) {
    wrap.classList.add('vz-measure');
    const kids = [...wrap.children].filter((n) => n.offsetHeight);
    const need = Math.max(0, ...kids.map((n) => n.offsetTop + n.offsetHeight)) - Math.min(...kids.map((n) => n.offsetTop));
    const over = kids.length > 0 && wrap.clientHeight > 0 && need > wrap.clientHeight + 1;
    wrap.classList.remove('vz-measure');
    return over;
  }
  function fitScale(root, wrap) {
    if (!wrap || !wrap.isConnected) return;
    if (wrap.style.zoom) wrap.style.zoom = '';
    wrap.style.removeProperty('--st-key-w');
    if (!cx.fit) return;
    let k = 1;
    for (let i = 0; i < 3; i++) {
      const over = overflows(wrap);
      if (!over) break;
      k = Math.max(0.4, (k / over) * 0.985);
      wrap.style.zoom = k.toFixed(3);
    }
    // 테두리는 정수 픽셀로 내려 그려진다: 2px에 0.96을 곱하면 1px이 되어 반으로 얇아진다. 줄인 만큼 미리 늘려 옆 그림과 같은 굵기로 둔다
    const line = k < 1 ? parseFloat(getComputedStyle(root).getPropertyValue('--st-key-w')) : 0;
    if (line) wrap.style.setProperty('--st-key-w', (line / k + 0.02).toFixed(2) + 'px');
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
  // 줄로 그리는 차트의 뼈대 (객관식 막대·점, 순위, 100점 나누기, 입력형 퀴즈의 답)
  //   눕혀서: [번호표] [이름] | 막대 값        세워서: 값 · 막대 · 바닥 줄 · [번호표] [이름]
  // 막대는 0의 줄에서 시작해 값에 정비례한다. 0은 막대 없이 "0명"이라고만 쓴다. 번호가 막대 안에 있으면 이 약속을 지킬 수 없어서 번호표를 이름 앞에 둔다.
  // items: [{id, n(번호표의 글: 휴대폰이 그 보기에 쓰는 번호나 순위), label, ci(색 번호), p(0~1 길이),
  //   vals: [값들], from(처음 구르기 시작할 값), show(값들) → [굵은 수, 단위, 곁의 글], width: [굵은 글, 곁의 글](가장 길 때), tip:[값, 이름], ok, dim, zero}]
  // o: {cls, wait(아직 결과가 없다: 번호표가 큰 네모로 서 있고 막대는 없다), mark(정답이 있는 보기: 정답 표시가 붙을 자리를 처음부터 비운다), pile(막대 대신 점), bump, empty, note}
  // =====================================================================
  // 결과를 아직 그리지 않는 때: 진행자가 옆에서 응답을 모으거나, 결과를 가려 두었거나, 축소판에 아직 응답이 없을 때
  const waiting = (t) => cx.collect || !t || (cx.mini && !t.n);
  const poseOf = (node) => {
    const r = node.getBoundingClientRect();
    const cs = getComputedStyle(node);
    return { left: r.left, x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, fs: parseFloat(cs.fontSize) || 1, round: cs.borderTopLeftRadius, lift: cs.boxShadow };
  };
  const posesOf = (r) => ({ key: poseOf(r.nEl), lab: poseOf(r.lab) });
  // 번호표와 이름을 예전 자세(a)에서 지금 자세로 옮긴다: 큰 네모가 번호표로 줄어드는 만큼 이름이 따라온다. mid = 가운데를 맞춘다(세운 막대)
  function morph(key, lab, a, mid) {
    for (const n of [key, lab]) for (const m of n.getAnimations()) m.cancel();
    const b = { key: poseOf(key), lab: poseOf(lab) };
    const t = { duration: T_DATA, easing: EASE };
    if (a.key.w && b.key.w) {
      const look = (k) => ({ width: k.w + 'px', height: k.h + 'px', fontSize: k.fs + 'px', borderRadius: k.round, boxShadow: k.lift });
      key.animate([{ transform: `translate(${a.key.x - b.key.x}px, ${a.key.y - b.key.y}px)` }, { transform: 'none' }], t);
      key.animate([look(a.key), look(b.key)], { duration: T_DATA * .7, easing: EASE }); // 옮겨 가는 것보다 먼저 작아진다: 가는 길에 이름을 덮지 않게
    }
    if (a.lab.w && b.lab.w) {
      const dx = mid ? a.lab.x - b.lab.x : a.lab.left - b.lab.left;
      const origin = mid ? '50% 50%' : '0 50%';
      // 세운 막대에서는 이름이 네모 아래에서 옆으로 돌아 나온다: 먼저 닿아 있어야 내려오는 번호표와 겹치지 않는다
      lab.animate([{ transform: `translate(${dx}px, ${a.lab.y - b.lab.y}px) scale(${a.lab.fs / b.lab.fs})`, transformOrigin: origin }, { transform: 'none', transformOrigin: origin }], { duration: mid ? T_DATA * .5 : T_DATA, easing: EASE });
    }
  }
  function rows(root, key, items, o) {
    const v = ensure(root, key, () => ({ wrap: root.appendChild(el('div', { class: 'vz-rows' + (o.cls ? ' ' + o.cls : '') })), map: new Map() }));
    const wrap = v.wrap;
    const n = items.length;
    const vert = wrap.classList.contains('is-vert');
    const wait = !!o.wait;
    const side = wait && cx.collect;
    const first = !v.map.size;
    // 기다리는 모습과 결과 사이를 오갈 때는 지금 자리를 먼저 재어 둔다
    const turn = !first && !cx.still && v.wait !== wait && typeof Element.prototype.animate === 'function';
    const was = turn ? new Map([...v.map].map(([id, r]) => [id, posesOf(r)])) : null;
    v.wait = wait;
    v.turn = turn;
    wrap.style.setProperty('--n', String(Math.max(1, n)));
    wrap.classList.toggle('has-ok', !!o.mark || items.some((it) => it.ok));
    wrap.classList.toggle('vz-roomy', n <= 5);
    wrap.dataset.rows = n <= 3 ? 'few' : n <= 6 ? 'some' : 'many';
    const setOrder = (r, pos) => {
      r.pos = pos;
      // 줄은 display: contents 라서 순서는 자식(이름 칸, 막대 칸)에도 준다
      r.row.style.order = r.head.style.order = r.cell.style.order = pos;
      r.row.style.setProperty('--i', String(pos));
      r.row.classList.toggle('is-lead', pos === 0);
      r.row.classList.toggle('is-last', pos === n - 1);
    };
    const seen = new Set();
    let reorder = false;
    let made = 0;
    items.forEach((it, pos) => {
      seen.add(it.id);
      let r = v.map.get(it.id);
      if (!r) {
        const nEl = el('i', { class: 'vz-key vz-row-n' });
        const lab = el('div', { class: 'vz-row-label' }, el('span', { text: it.label }));
        const head = el('div', { class: 'vz-row-head' }, el('span', { class: 'vz-row-tag' }, nEl), lab); // 번호표가 커지고 작아져도 이름이 밀리지 않게, 자리(.vz-row-tag)와 번호표를 나눈다
        const bar = el('div', { class: o.pile ? 'vz-pile' : 'vz-row-bar' });
        const numEl = el('span', { class: 'vz-n' });
        const unit = document.createTextNode('');
        const main = el('b', { class: 'vz-row-val' }, numEl, unit);
        const sub = el('span', { class: 'vz-row-sub' });
        const val = el('div', { class: 'vz-val' }, main, sub);
        const cell = el('div', { class: 'vz-row-cell' }, bar, val);
        const row = el('div', { class: 'vz-row' + (it.zero || wait ? ' is-zero' : '') }, head, cell);
        r = { row, head, lab, cell, bar, val, main, nEl, numEl, unit, sub, badge: null, st: {} };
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
      wrap.classList.toggle('is-wait', wait);
      wrap.classList.toggle('is-collect', side);
      live.forEach((r) => setOrder(r, r.next));
    };
    if (side) wrap.style.setProperty('--side', cx.side.toFixed(1));
    if (turn && !wait) popIn(wrap, 'is-opening'); // 막대와 줄이 떠날 때를 정한다. 모습을 바꾸기 전에 붙여야 그 전환에 듣는다
    if (reorder && !turn) flip(live.flatMap((r) => [r.head, r.cell]), place);
    else place();
    for (const r of live) {
      r.row.classList.toggle('is-zero', wait || !!r.it.zero); // 0은 작은 글자로 쓴다. 아래에서 값의 너비를 재기 전에 정해 둔다
      setText(r.nEl, String(r.it.n));
      r.nEl.classList.toggle('is-two', r.it.n > 9);
      setText(r.lab.firstChild, r.it.label);
      if (!r.st.cur) [r.numEl.textContent, r.unit.nodeValue, r.sub.textContent] = r.it.show(r.it.vals); // 값의 높이까지 셈에 넣어 단계를 고른다
    }
    setEmpty(wrap, !n, o.empty || '응답이 들어오면 여기에 나타나요');
    if (cx.fit && n) {
      // 줄 수에 맞는 단계: 1~3줄은 크게, 4~6줄은 이름 크기, 그보다 많으면 한 줄일 때만 이름 크기, 아니면 본문 크기(이름 칸을 넓히고, 그래도 넘치면 한 줄로)
      // 기다리는 동안(w…)은 이름이 주인공이라 한 단계 크게 시작한다
      const steps = wait ? (n <= 3 ? ['wh2', 'wl3', 'wb4', 'wb2', 'wb1'] : n <= 6 ? ['wh1', 'wl2', 'wb3', 'wb2', 'wb1'] : ['wl1', 'wb2', 'wb1'])
        : n <= 3 ? ['xl', 'lg', 'lw', 'md', 'sm', 'xs'] : n <= 6 ? ['lg', 'lw', 'md', 'sm', 'xs'] : ['ml', 'mm', 'md', 'sm', 'xs', 'xx'];
      if (wrap.style.zoom) wrap.style.zoom = ''; // 통째로 줄여 둔 채로 재면 단계를 잘못 고른다
      pickStep(v, wrap, steps, items.map((it) => it.label).join('\u0001') + '|' + wait + side + (o.size || ''), () => live.map((r) => r.lab), o.tune && (() => o.tune(v, live)));
      if (!vert && wrap.dataset.step === steps[steps.length - 1]) fitScale(root, wrap); // 가장 작은 단계로도 넘치면(보기 10개 + 세 줄 질문 + 타이머) 통째로 조금 줄인다: 아랫줄을 덮지 않는다
    }
    if (!cx.fit && o.tune && n) o.tune(v, live);
    if (n && !wait && !o.pile) {
      // 값이 차지할 너비만큼 막대 끝을 비운다(가장 긴 막대 옆에도 값이 온전히 선다). 세운 막대에서는 값이 기둥 사이를 넘으면 두 줄로 쌓는다
      const at = live.find((r) => !r.it.zero) || live[0];
      const f1 = parseFloat(getComputedStyle(at.main).fontSize);
      const f2 = parseFloat(getComputedStyle(at.sub).fontSize);
      const fam = getComputedStyle(at.main).fontFamily;
      const gap = parseFloat(getComputedStyle(at.val).columnGap) || 0;
      const w = Math.max(...live.map((r) => emWidth(r.it.width[0], fam) * f1 + (r.it.width[1] ? emWidth(r.it.width[1], fam) * f2 + gap : 0)));
      if (vert) wrap.classList.toggle('is-stack', w > at.cell.offsetWidth - (cx.u ? cx.u * 2 : 10));
      else wrap.style.setProperty('--vw', cx.u ? `calc(var(--u) * ${Math.ceil(w / cx.u / 3) * 3})` : Math.ceil(w / 12) * 12 + 'px');
    }
    if (turn) for (const r of live) if (was.has(r.it.id)) morph(r.nEl, r.lab, was.get(r.it.id), vert);
    if ((first || made) && !cx.still) void wrap.offsetWidth; // 새 막대는 0에서 자라게 한다
    for (const r of live) {
      const it = r.it;
      const zero = (now) => now.map(() => 0);
      const from = it.from || zero(it.vals);
      r.row.style.setProperty('--p', wait ? '0' : clamp01(it.p).toFixed(4));
      r.row.style.setProperty('--c', it.color || C(it.ci));
      if (turn && !wait) r.st = {}; // 기다리는 동안 0이던 수가 막대와 함께 구르게 한다
      setVals(r.st, r.row, wait ? from : it.vals, from, (now, rolling) => {
        const [main, unit, sub] = r.it.show(now);
        digits(r.numEl, main, rolling);
        if (r.unit.nodeValue !== unit) r.unit.nodeValue = unit;
        setText(r.sub, sub || '');
      }, turn && !wait ? T_OPEN + (vert ? 100 : 0) : 0);
      r.row.classList.toggle('is-ok', !!it.ok && !wait);
      r.row.classList.toggle('is-dim', !!it.dim && !wait);
      if (it.ok && !wait && !r.badge) {
        r.badge = r.val.appendChild(badge()); // 값 뒤에: 막대 끝이나 값과 겹치지 않는다
        if (!v.fresh) popIn(r.badge);
      } else if (!(it.ok && !wait) && r.badge) {
        r.badge.remove();
        r.badge = null;
      }
      // 새 응답이 들어온 막대는 한 번 움찔한다
      const val = wait ? 0 : it.vals[0];
      if (o.bump && !v.fresh && !turn && !cx.still && r.lastV !== undefined && val > r.lastV && r.bar.animate) {
        const ax = vert ? 'scaleY' : 'scaleX';
        r.bar.animate([{ transform: `${ax}(1)` }, { transform: `${ax}(1.04)` }, { transform: `${ax}(1)` }], { duration: 180, easing: 'ease-out' });
      }
      r.lastV = val;
      bindTip(r.cell, () => !v.wait && r.it.tip);
      bindTip(r.head, () => !v.wait && r.it.tip);
    }
    if (o.note !== undefined) {
      if (!v.note) v.note = wrap.appendChild(el('div', { class: 'vz-rows-note' }));
      setText(v.note, o.note);
    }
    return v;
  }
  // 막대를 세울지: 보기가 6개까지이고, 이름이 모두 6자 이하이면서 진행자가 옆에 선 좁은 자리에서도 한 줄로 설 때.
  // 글꼴이 오기 전이나 편집 화면에서도 같은 답이 나오게 글자 폭은 어림한다(한글 .89em).
  const roughEm = (text) => [...String(text)].reduce((w, ch) => w + (ch > '\u10ff' ? .89 : ch === ' ' ? .23 : .6), 0);
  const standing = (names) => names.length <= 6 && names.every((x) => String(x).length <= 6 && roughEm(x) * 4.3 <= 104 / names.length - 2);

  // 정답이 있는 질문인가. 공개하기 전에는 무대가 정답을 모르고, 있다는 것(hasCorrect)만 안다
  const answerable = (c, o) => !!(o.correct || c.hasCorrect || (c.correct && c.correct.length));

  // 객관식 막대. 짧은 보기는 세워서, 그 밖에는 눕혀서 그린다.
  function choiceBars(root, slide, t, key, o) {
    const c = slide.config;
    const opts = c.options || [];
    const counts = opts.map((_, i) => (t && t.counts ? t.counts[i] || 0 : 0));
    const n = t ? t.n || 0 : 0;
    const max = Math.max(1, ...counts);
    const vert = !cx.solo && !cx.compact && standing(opts);
    rows(root, key + (vert ? ':v' : ':h'), opts.map((name, i) => {
      const k = counts[i];
      const share = pct(k, n);
      const ok = !!o.correct && o.correct.includes(i);
      return {
        id: i, n: String(i + 1), label: name, ci: i, p: k / max,
        vals: [k, n], from: [0, n],
        show: ([a, b]) => (c.percent ? [String(pct(a, b)), '%', k ? people(a) : ''] : [num(a), '명', k ? pct(a, b) + '%' : '']),
        width: !k ? [c.percent ? '0%' : '0명', ''] : c.percent ? [share + '%', people(k)] : [people(k), share + '%'],
        zero: !k, ok, dim: !!o.correct && !ok,
        tip: [`${people(k)} · ${share}%`, name + (ok ? ' · 정답' : '')],
      };
    }), { cls: vert ? 'is-vert' : '', wait: waiting(t), mark: answerable(c, o), bump: true });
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
  // 왼쪽은 막대와 같은 줄([번호표] [이름] 값), 오른쪽은 고리. 기다리는 동안에는 줄만 큰 네모로 서고, 결과가 열리면 비어 있던 오른쪽에 고리가 그려진다
  function donut(root, slide, t, key, o) {
    const opts = slide.config.options || [];
    const pie = slide.config.layout === 'pie';
    const R = 49;
    const r0 = pie ? 0 : 26.2; // 지름 56u에 두께 13u
    const v = ensure(root, key, () => {
      const segs = opts.map((_, i) => svg('path', { class: 'vz-seg', 'fill-rule': 'evenodd', style: `--c:${C(i)}` }));
      // 조각에도 번호를 쓴다: 색을 가리기 어려운 사람도 줄과 짝을 지을 수 있다(휴대폰의 보기 번호와 같다)
      const nums = opts.map((_, i) => svg('text', { class: 'vz-seg-n is-off' }, String(i + 1)));
      const track = svg('path', { class: 'vz-donut-track', 'fill-rule': 'evenodd', d: arcPath(R, r0, 0, 1) });
      const midNum = el('span');
      const midLabel = el('span');
      const mid = pie ? null : el('div', { class: 'vz-donut-mid' }, el('b', null, midNum, el('i', { text: '%' })), midLabel);
      const art = svg('svg', { viewBox: '-50 -50 100 100', role: 'img' }, track, segs, nums);
      const chart = el('div', { class: 'vz-donut-chart' + (pie ? ' is-pie' : '') }, art, mid);
      const list = el('div', { class: 'vz-donut-list' });
      const box = root.appendChild(el('div', { class: 'vz-donut' }, list, chart));
      return { segs, nums, list, box, mid, midNum, midLabel, midSt: {}, art, st: {} };
    });
    const wait = waiting(t);
    const counts = opts.map((_, i) => (!wait && t.counts ? t.counts[i] || 0 : 0));
    const sum = counts.reduce((a, b) => a + b, 0);
    const opening = !v.fresh && v.box.classList.contains('is-wait') && !wait;
    if (opening) popIn(v.box, 'is-opening');
    v.box.classList.toggle('is-wait', wait);
    v.list.classList.toggle('vz-fit', cx.fit);
    const okOf = (i) => !!o.correct && o.correct.includes(i);
    const tipOf = (i) => [`${people(counts[i])} · ${pct(counts[i], sum)}%`, opts[i] + (okOf(i) ? ' · 정답' : '')];
    // 값 칸은 두 자리(백 명이 넘으면 세 자리)로 잡아 둔다: 수가 늘어도 이름이 다시 접히지 않는다. 이름이 한 줄로 서는 데 자리가 모자라면 고리가 50u까지 줄어든다
    const lots = counts.some((k) => k > 99);
    const tune = (_, live) => {
      if (!cx.fit || wait) return;
      const cs = getComputedStyle(live[0].main);
      v.list.style.setProperty('--lw', `calc(var(--u) * ${(emWidth(lots ? '000명' : '00명', cs.fontFamily) * parseFloat(cs.fontSize) / cx.u).toFixed(1)})`);
      v.box.style.setProperty('--dia', '0px');
      const need = v.list.offsetWidth / cx.u;
      v.box.style.setProperty('--dia', `calc(var(--u) * ${Math.min(cx.H, Math.max(50, Math.min(64, cx.W - 6.2 - need))).toFixed(1)})`);
    };
    const list = rows(v.list, 'list', opts.map((name, i) => ({
      id: i, n: String(i + 1), label: name, ci: i, p: 0, vals: [counts[i], sum], from: [0, sum],
      show: ([a, b]) => [num(a), '명', counts[i] ? pct(a, b) + '%' : ''], width: [people(counts[i]), ''],
      zero: !counts[i], ok: okOf(i), dim: !!o.correct && !okOf(i), tip: tipOf(i),
    })), { cls: 'vz-list', wait, mark: answerable(slide.config, o), tune, size: lots ? '3' : '2' });
    for (const r of list.map.values()) {
      r.row.classList.add('vz-legend-row'); // 편집 캔버스는 고리 옆의 줄을 이 이름으로 찾아, 단추를 줄 바로 뒤에 놓는다
      r.lab.classList.add('vz-legend-label');
    }
    tween(v.st, counts.map((k) => (sum ? k / sum : 0)), (cur) => {
      let at = 0;
      cur.forEach((f, i) => {
        v.segs[i].setAttribute('d', arcPath(R, r0, at, Math.min(1, at + f)));
        const a = (at + f / 2) * 2 * Math.PI - Math.PI / 2;
        const r = f > 0.99 ? (pie ? 0 : (R + r0) / 2) : pie ? (f > 0.3 ? 28 : f > 0.12 ? 33 : 39) : (R + r0) / 2;
        v.nums[i].setAttribute('x', (r * Math.cos(a)).toFixed(2));
        v.nums[i].setAttribute('y', (r * Math.sin(a)).toFixed(2));
        v.nums[i].classList.toggle('is-off', f < 0.035);
        at += f;
      });
    }, opening ? T_OPEN : 0);
    counts.forEach((k, i) => {
      const dim = !!o.correct && !okOf(i);
      v.segs[i].classList.toggle('is-dim', dim);
      v.nums[i].classList.toggle('is-dim', dim);
      bindTip(v.segs[i], () => tipOf(i));
    });
    v.art.setAttribute('aria-label', sum ? opts.map((name, i) => `${name} ${pct(counts[i], sum)}%`).join(', ') : '아직 응답이 없어요');
    if (!v.mid) return;
    // 가운데에는 가장 많이 고른 보기의 몫(정답을 공개하면 정답을 고른 몫). 같은 수로 앞선 보기가 여럿이면 여럿이라고 쓴다
    const top = Math.max(...counts);
    const lead = counts.flatMap((k, i) => (top && k === top ? [i] : []));
    const name = opts[lead[0]] || '';
    v.mid.firstChild.style.visibility = sum ? '' : 'hidden';
    if (opening) v.midSt = {}; // 고리와 함께 0에서 구른다
    if (sum) setVals(v.midSt, v.midNum, [pct(o.correct ? counts.reduce((a, k, i) => a + (okOf(i) ? k : 0), 0) : top, sum)], [0], ([x], rolling) => digits(v.midNum, num(x), rolling), opening ? T_OPEN : 0);
    setText(v.midLabel, !sum ? (wait ? '' : '응답이 없어요') : o.correct ? '정답' : lead.length > 3 ? `${lead.length}개 동률` : lead.length > 1 ? `${lead.map((i) => i + 1).join('번 · ')}번 동률` : name.length > 12 ? `${lead[0] + 1}번` : name); // 긴 이름은 왼쪽 줄에 있으니 번호로 가리킨다
  }

  // ===== 객관식: 점 (응답 하나가 점 하나) =====
  // 막대와 같은 줄에 막대 대신 점을 놓는다. 점의 크기와 한 줄의 개수(24개까지)는 실제 자리와 방에 있는 사람 수로 정한다: 열에 일곱이 한 보기로 몰려도 점 하나가 한 명이고, 응답이 늘어도 크기가 바뀌지 않게.
  // 그래도 모자랄 때만 점 하나가 여러 명을 뜻하고, 남는 사람은 그만큼 작은 점으로 그린다(한 명이 세 명짜리 점으로 보이지 않게)
  function dots(root, slide, t, key, o) {
    const opts = slide.config.options || [];
    const len = Math.max(1, opts.length);
    const wait = waiting(t);
    const counts = opts.map((_, i) => (t && t.counts ? t.counts[i] || 0 : 0));
    const n = t ? t.n || 0 : 0;
    const max = Math.max(0, ...counts);
    const GAP = cx.fit ? .9 : 3;
    const sizes = !cx.fit ? [14, 11] : len <= 3 ? [7, 5.6, 4.6, 3.8, 3.2] : len <= 6 ? [5.6, 4.6, 3.8, 3.2] : [4.2, 3.6, 3];
    let fits = { per: 12, cap: 12, size: sizes[0] };
    // 점 하나가 여러 명일 때만 아래에 적는다
    const say = (v, unit) => {
      if (!v.note) v.note = v.wrap.appendChild(el('div', { class: 'vz-rows-note' }));
      setText(v.note, unit > 1 ? `점 하나 = ${unit}명` : '');
    };
    // 이름 칸과 값이 차지하고 남은 너비에 점이 몇 개 들어가나. 값의 너비는 늘 세 자리로 친다: 수가 늘어도 줄이 바뀌지 않게
    const tune = (v, live) => {
      if (wait) return;
      const unit = cx.u || 1;
      const at = live[0];
      const fam = getComputedStyle(at.main).fontFamily;
      const val = emWidth(max > 99 ? '000명' : '00명', fam) * parseFloat(getComputedStyle(at.main).fontSize) + emWidth('100%', fam) * parseFloat(getComputedStyle(at.sub).fontSize);
      // 좁은 칸(휴대폰)에서는 수가 마지막 점 뒤에 이어지므로 너비를 다 쓴다
      const room = at.cell.clientWidth / unit - (cx.compact ? 9 : val / unit + (cx.fit ? 6 : 24)) - (v.wrap.classList.contains('has-ok') && cx.fit ? 10.6 + 1.8 * parseFloat(getComputedStyle(v.wrap).fontSize) / unit : 0);
      const fitAt = (size, H) => {
        const per = Math.max(5, Math.min(24, Math.floor((room + GAP) / (size + GAP))));
        const rowH = Math.min(H / len, len <= 3 ? 20 : len <= 6 ? 19 : 11) - 1.6;
        return { per, cap: per * (cx.fit ? Math.max(1, Math.floor((rowH + GAP) / (size + GAP))) : 4), size };
      };
      for (const size of sizes) {
        fits = fitAt(size, cx.H);
        if (fits.cap >= Math.max(max, cx.fit ? cx.total * .7 : 0)) break;
      }
      if (fits.cap < max) fits = fitAt(fits.size, cx.H - 7); // 점 하나가 몇 명인지 아래에 적을 자리를 뺀다
      v.wrap.style.setProperty('--dot', String(fits.size));
      v.wrap.style.setProperty('--per', String(fits.per));
      v.fits = fits;
      say(v, Math.ceil(max / fits.cap)); // 글자 단계를 고르기 전에: 이 한 줄도 자리를 차지한다
    };
    const v = rows(root, key, opts.map((name, i) => {
      const k = counts[i];
      const ok = !!o.correct && o.correct.includes(i);
      return {
        id: i, n: String(i + 1), label: name, ci: i, p: 0, vals: [k, n], from: [0, n], show: ([a, b]) => [num(a), '명', k ? pct(a, b) + '%' : ''], width: [people(k), pct(k, n) + '%'],
        zero: !k, ok, dim: !!o.correct && !ok, tip: [`${people(k)} · ${pct(k, n)}%`, name + (ok ? ' · 정답' : '')],
      };
    }), { cls: 'vz-dots', wait, pile: true, mark: answerable(slide.config, o), tune, size: `${max}/${cx.total}` });
    if (v.fits) fits = v.fits;
    const unit = Math.max(1, Math.ceil(max / fits.cap));
    // 0의 줄은 가장 높은 점 묶음만큼 선다
    const tall = Math.ceil(Math.ceil(max / unit) / fits.per) * (fits.size + GAP) - GAP;
    if (cx.fit && !wait) v.wrap.style.setProperty('--barh', `calc(var(--u) * ${Math.max(7, tall).toFixed(1)})`);
    for (const r of v.map.values()) {
      const k = wait ? 0 : counts[r.it.id];
      const want = Math.ceil(k / unit);
      const pile = r.bar;
      while (pile.children.length > want) pile.lastChild.remove();
      for (let j = pile.children.length; j < want; j++) {
        const d = pile.appendChild(el('i'));
        if (v.fresh || cx.still) continue;
        if (v.turn) d.style.animationDelay = Math.round(T_OPEN + (j / Math.max(1, want)) * 380) + 'ms'; // 결과가 열릴 때는 0의 줄에서부터 차례로 놓인다
        popIn(d);
      }
      for (const d of pile.children) d.style.removeProperty('--f');
      if (k % unit) pile.lastChild.style.setProperty('--f', Math.sqrt((k % unit) / unit).toFixed(3)); // 넓이가 사람 수에 비례하게
    }
    say(v, wait ? 1 : unit);
  }

  function choice(root, slide, t, key, o) {
    const c = slide.config;
    const corr = (t && t.correct) || c.correct;
    const opt = { correct: o.reveal && corr && corr.length ? corr : null };
    const layout = c.layout || 'bars';
    const n = (c.options || []).length;
    // 여러 개 고르기는 비율을 더하면 100%가 넘는다: 고리로는 그릴 수 없어서 늘 막대로 그린다
    if ((layout === 'donut' || layout === 'pie') && n <= 8 && !c.multi) return donut(root, slide, t, key + ':' + layout, opt);
    if (layout === 'dots') return dots(root, slide, t, key + ':dots', opt);
    return choiceBars(root, slide, t, key + ':bars', opt);
  }

  // =====================================================================
  // 워드클라우드: 글자 크기 = 나온 횟수. 자리는 상자 가운데를 기준으로 한 u 단위 좌표라서 화면 크기가 달라도 그대로 쓴다.
  //  - 단어는 이미 앉은 단어의 옆이나 위아래에 붙어 앉는다: 줄이 맞고 틈이 고르다.
  //  - 한번 앉은 단어는 자리를 지킨다. 새 단어가 앉을 데가 없으면 먼저 틈을 좁혀 보고, 그래도 모자라면 그림 전체가 한 걸음 물러난다
  //    (글자와 사이가 같은 비율로 작아진다). 어느 때든 단어들의 앞뒤좌우는 바뀌지 않는다.
  //  - 무대는 앉은 자리를 기억한다: 앞뒤 장을 다녀오거나 새로고침해도 방금 보던 그림이다.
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
  // 단어마다 글자 크기와 차지하는 칸(u). words는 많이 나온 순서. 크기는 횟수의 비율을 따르고(절반 나온 말은 2/3 크기) 같은 횟수는 늘 같은 크기다
  function cloudRects(words, big, W, family) {
    const out = [];
    let size = Infinity;
    for (let i = 0; i < words.length;) {
      const { count } = words[i];
      const same = [];
      for (; i < words.length && words[i].count === count; i++) same.push({ word: words[i].word, count, em: emWidth(words[i].word, family) });
      // 긴 말은 칸 너비에 걸려 작아진다. 그보다 적게 나온 단어가 더 커 보이지 않게 함께 낮춘다
      size = Math.max(3.4, Math.min(size, big * Math.max(0.2, Math.pow(count / words[0].count, 0.62)), (W * 0.96) / (Math.max(...same.map((w) => w.em)) + 0.16)));
      for (const w of same) out.push({ word: w.word, count, size, w: size * w.em + Math.min(size * 0.5, 2.2 + size * 0.1), h: size * 1.13, x: 0, y: 0 });
    }
    return out;
  }
  const areaOf = (list) => list.reduce((a, r) => a + r.w * r.h, 0);
  // 단어들을 W×H 칸에 앉힌다. 다 들어가지 않으면 null.
  // o: {goal(이미 본 단어의 자리), tight(그 자리에서 가장 가까운 '붙는 자리'로 모으고 무리를 가운데에 둔다. 아니면 그 자리 그대로), reach(이보다 멀리 옮겨야 하면 포기), turn(처음 놓을 때 먼저 볼 쪽)}
  function cloudSeat(rects, W, H, o) {
    const placed = [];
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]; // 지금까지 앉은 무리의 테두리
    // 칸을 얼마나 쓰게 되나. 1을 넘으면 앉을 수 없다
    const used = (r, x, y) => (o.tight
      ? Math.max((Math.max(x1, x + r.w / 2) - Math.min(x0, x - r.w / 2)) / W, (Math.max(y1, y + r.h / 2) - Math.min(y0, y - r.h / 2)) / H)
      : Math.max((Math.abs(x) * 2 + r.w) / W, (Math.abs(y) * 2 + r.h) / H));
    const free = (r, x, y) => placed.every((p) => Math.abs(x - p.x) * 2 > p.w + r.w - 0.02 || Math.abs(y - p.y) * 2 > p.h + r.h - 0.02);
    const sit = (r, x, y) => {
      [x0, x1, y0, y1] = [Math.min(x0, x - r.w / 2), Math.max(x1, x + r.w / 2), Math.min(y0, y - r.h / 2), Math.max(y1, y + r.h / 2)];
      r.x = x;
      r.y = y;
      placed.push(r);
      return true;
    };
    // 앉은 단어의 옆(가운데·위·아래 맞춤)과 위아래(가운데·왼쪽·오른쪽 맞춤, 반 칸씩 엇갈림) 가운데 cost가 가장 작은 빈자리
    const find = (r, cost) => {
      let best = Infinity;
      let at = null;
      const look = (p, x, y) => {
        const m = used(r, x, y);
        const c = m > 1 ? Infinity : cost(x, y, m, p);
        if (c < best && free(r, x, y)) {
          best = c;
          at = [x, y];
        }
      };
      for (const p of placed) {
        const ex = (p.w - r.w) / 2;
        const ey = (p.h - r.h) / 2;
        for (const side of [-1, 1]) {
          for (const y of Math.abs(ey) < 0.3 ? [0] : [0, ey, -ey]) look(p, p.x + side * (p.w + r.w) / 2, p.y + y);
          for (const x of [0, ex, -ex, p.w / 2, -p.w / 2]) look(p, p.x + x, p.y + side * (p.h + r.h) / 2);
        }
      }
      return !!at && sit(r, at[0], at[1]);
    };
    // 이미 본 단어: 안쪽부터 앉힌다. 그래야 바깥 단어가 기댈 이웃이 먼저 앉아 있다
    const inner = (r) => Math.hypot(o.goal.get(r.word).x / W, o.goal.get(r.word).y / H);
    for (const r of rects.filter((w) => o.goal.has(w.word)).sort((a, b) => inner(a) - inner(b))) {
      const g = o.goal.get(r.word);
      const away = (x, y) => {
        const d = Math.hypot(x - g.x, y - g.y);
        return d > o.reach ? Infinity : d;
      };
      if (!placed.length || (!o.tight && used(r, g.x, g.y) <= 1 && free(r, g.x, g.y))) sit(r, g.x, g.y);
      else if (!find(r, away)) return null;
    }
    // 새 단어: 칸을 덜 쓰면서 무게 중심에 가까운 자리. 큰 말이 가운데 남고 작은 말이 둘러싼다
    for (const r of rects) {
      if (o.goal.has(r.word)) continue;
      if (!placed.length) sit(r, 0, 0);
      else {
        const mass = areaOf(placed);
        const mx = o.tight ? placed.reduce((a, p) => a + p.x * p.w * p.h, 0) / mass : 0;
        const my = o.tight ? placed.reduce((a, p) => a + p.y * p.w * p.h, 0) / mass : 0;
        const lean = (x, y) => Math.cos(o.turn * 2.4) * Math.sign(x - mx) + Math.sin(o.turn * 2.4) * Math.sign(y - my);
        // 너비가 같은 말이 위아래로 줄을 맞추면 표처럼 보인다: 벽돌처럼 엇갈리는 자리를 먼저 본다
        const table = (x, p) => (Math.abs(p.w - r.w) < 3 && Math.abs(p.x - x) < 1.5 ? 0.12 : 0);
        if (!find(r, (x, y, m, p) => m + 0.9 * Math.hypot((x - mx) / W, (y - my) / H) + 0.01 * lean(x, y) + table(x, p))) return null;
      }
    }
    if (o.tight) {
      // 같은 줄에 벌어진 틈은 가운데 쪽으로 밀어 메우고, 무리를 칸 가운데로 옮긴다
      const mid = (x0 + x1) / 2;
      for (const r of placed.slice().sort((a, b) => Math.abs(a.x - mid) - Math.abs(b.x - mid))) {
        const dir = Math.sign(mid - r.x);
        const gap = Math.min(...placed.filter((p) => (p.x - r.x) * dir > 0 && Math.abs(p.y - r.y) * 2 < p.h + r.h - 0.02).map((p) => Math.abs(p.x - r.x) - (p.w + r.w) / 2));
        if (gap > 0.02 && gap < 20) r.x += dir * gap;
      }
      for (const [at, size] of ['xw', 'yh']) {
        const m = (Math.min(...placed.map((r) => r[at] - r[size] / 2)) + Math.max(...placed.map((r) => r[at] + r[size] / 2))) / 2;
        for (const r of placed) r[at] -= m;
      }
    }
    return placed;
  }
  function cloudLayout(v, words, W, H, family) {
    const few = words.length <= 8; // 단어가 몇 안 될 때는 틈 하나하나가 눈에 띈다: 늘 붙여서 가운데에 둔다
    const at = (big, o) => {
      const rects = cloudRects(words, big, W, family);
      if (areaOf(rects) > W * H * 0.94) return null; // 넓이부터 모자라면 볼 것도 없다
      // 본 단어의 자리를 글자와 같은 비율로 늘이고 줄인다. fold면 칸 밖으로 나갈 만큼 칸 안으로 접는다
      const f = v.big ? big / v.big : 1;
      const was = rects.filter((r) => v.pos.has(r.word)).map((r) => [r, v.pos.get(r.word)]);
      const fold = (size, room, x) => (o && o.fold ? Math.min(1, ...was.map(([r, p]) => ((room - r[size]) / 2) / Math.max(1, Math.abs(p[x]) * f))) * o.fold : 1) * f;
      const fx = fold('w', W, 'x');
      const fy = fold('h', H, 'y');
      return cloudSeat(rects, W, H, Object.assign({ goal: new Map(was.map(([r, p]) => [r.word, { x: p.x * fx, y: p.y * fy }])), tight: true, reach: 24, turn: 0 }, o));
    };
    const seen = v.pos.size > 0;
    const keep = seen && !v.grow ? at(v.big, { tight: few }) : null;
    if (keep && !few && areaOf(keep) > W * H * 0.66) return keep; // 지금 크기로 다 앉고 빈 데도 많지 않다
    for (let big = Math.min(46, H * 0.8); big > 3.2; big *= 0.95) {
      if (keep && big < v.big * (few ? 1.15 : 1.08)) return keep; // 조금 더 키우자고 그림을 움직이지 않는다
      const loose = (list) => list.reduce((a, r) => a + r.w * r.h * Math.hypot(r.x / W, r.y / H), 0);
      const out = seen ? at(big) || at(big, { fold: 1 }) || at(big, { fold: 0.85 }) || (big < v.big * 0.7 && at(big, { reach: Infinity })) // 자리를 지키느라 글자가 훨씬 작아질 때만 멀리 옮긴다
        : [0, 1, 2, 3, 4, 5].map((turn) => at(big, { turn })).filter(Boolean).sort((a, b) => loose(a) - loose(b))[0]; // 처음이면 여섯 가지로 놓아 보고 가장 잘 뭉친 것
      if (!out) continue;
      v.big = big;
      return out;
    }
    if (seen) v.pos.clear(); // 자리를 지키면서는 다 넣을 수 없다: 처음부터 다시
    else words = words.slice(0, Math.floor(words.length * 0.9)); // 가장 작은 글자로도 모자라면 적게 나온 말부터 뺀다
    v.big = 0;
    return words.length ? cloudLayout(v, words, W, H, family) : [];
  }
  // 무대에서 앉은 자리를 이 탭에 적어 둔다: 앞뒤 장을 다녀오거나 새로고침해도 방금 보던 그림이다
  function cloudBook(id, save) {
    try {
      if (save) sessionStorage.setItem('lp-cloud-' + id, JSON.stringify(save));
      return save || JSON.parse(sessionStorage.getItem('lp-cloud-' + id));
    } catch {
      return null;
    }
  }
  function cloudPaint(v) {
    const box = v.box;
    const u = unitOf(box);
    const W = box.clientWidth / u;
    const H = box.clientHeight / u;
    if (W < 8 || H < 6) return;
    const words = v.words.slice().sort((a, b) => b.count - a.count); // 횟수가 같으면 서버가 보낸 순서
    const was = !v.pos.size && words.length && v.book && cloudBook(v.book); // 결과를 가렸다가 다시 보여도 방금 보던 그림이다
    if (was && was.at.filter(([w]) => words.some((x) => x.word === w)).length > Math.max(words.length, was.at.length) * 0.6) { // 다른 회차의 그림은 잇지 않는다
      [v.big, v.W, v.H, v.count] = [was.big, was.W, was.H, 0];
      for (const [w, x, y, k] of was.at) {
        v.pos.set(w, { x, y });
        if (k !== null) v.col.set(w, k);
      }
    }
    const same = (r) => Math.abs(W - r.W) <= 1 && Math.abs(H - r.H) <= 1;
    let back = null;
    if (v.pos.size && !same(v)) {
      // 시간 재기나 질문 창이 나왔다가 사라져 상자가 전 크기로 돌아오면 그때의 크기와 자리를 되살린다
      back = v.rooms.find(same);
      v.rooms = [{ W: v.W, H: v.H, big: v.big, pos: new Map(v.pos) }, ...v.rooms.filter((r) => r !== back && !(Math.abs(r.W - v.W) <= 1 && Math.abs(r.H - v.H) <= 1))].slice(0, 4);
      if (back) [v.big, v.pos] = [back.big, new Map([...v.pos, ...back.pos].filter(([w]) => words.some((x) => x.word === w)))];
    }
    v.grow = (!same(v) && !back) || words.length < v.count; // 상자가 달라졌거나 단어가 줄었으면 다시 크게 잡아 본다
    v.W = W;
    v.H = H;
    v.count = words.length;
    const placed = words.length ? cloudLayout(v, words, W, H, getComputedStyle(box).fontFamily) : [];
    // 많이 나온 말은 색을 갖는다. 횟수로 자른다: 같은 횟수인데 누구는 색이 있고 누구는 없으면 잘못 그린 것으로 보인다
    const cut = words.length > 7 ? words[7].count : 0;
    let hi = words.filter((w) => w.count >= cut);
    if (hi.length > 12) hi = words.filter((w) => w.count > cut);
    const top = new Set((hi.length ? hi : words).map((w) => w.word));
    for (const w of [...v.col.keys()]) if (!top.has(w)) v.col.delete(w); // 한번 받은 색은 색을 잃을 때까지 지킨다
    for (const w of top) {
      if (v.col.has(w)) continue;
      const uses = Array(8).fill(0);
      for (const k of v.col.values()) uses[k]++;
      let k = hashOf(w) % 8;
      while (uses[k] > Math.min(...uses)) k = (k + 1) % 8; // 가장 덜 쓴 색
      v.col.set(w, k);
    }
    const moved = placed.some((p) => v.pos.has(p.word) && Math.hypot(v.pos.get(p.word).x - p.x, v.pos.get(p.word).y - p.y) > 2);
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
        if (moved) span.style.animationDelay = '200ms'; // 먼저 있던 말이 자리를 비켜 준 다음에 나타난다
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
    if (v.book && placed.length) cloudBook(v.book, { big: v.big, W, H, at: placed.map((p) => [p.word, +p.x.toFixed(2), +p.y.toFixed(2), v.col.has(p.word) ? v.col.get(p.word) : null]) });
    v.first = false;
    setEmpty(box, !words.length, v.empty || '단어가 들어오면 여기에 나타나요');
  }
  function cloud(root, slide, t, key, o) {
    const v = ensure(root, key, () => {
      const box = root.appendChild(el('div', { class: 'vz-cloud' }));
      const st = { box, map: new Map(), pos: new Map(), col: new Map(), big: 0, W: 0, H: 0, count: 0, rooms: [], first: true, sig: '', words: [], book: cx.fit && !cx.mini && slide.id };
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
        let later = 0;
        const ro = new ResizeObserver(() => {
          if (Math.abs(box.clientWidth - w0) < 2 && Math.abs(box.clientHeight - h0) < 2) return;
          w0 = box.clientWidth;
          h0 = box.clientHeight;
          if (st.first) return;
          clearTimeout(later);
          const u = unitOf(box);
          if (w0 / u < st.W - 1 || h0 / u < st.H - 1) again();
          else later = setTimeout(again, 120); // 시간 줄이 접히며 서서히 넓어지는 동안에는 기다렸다가 한 번만 다시 놓는다
        });
        ro.observe(box);
        onLeave(root, () => ro.disconnect());
      }
      return st;
    });
    v.cx = cx;
    v.onWord = o.onWord;
    v.empty = o.empty;
    v.words = t && t.words ? t.words.filter((w) => !w.hidden) : [];
    const sig = v.words.map((w) => w.word + ':' + w.count).join('|') + '@' + v.box.clientWidth + 'x' + v.box.clientHeight + '|' + (o.empty || '');
    if (sig === v.sig && !v.first) return;
    v.sig = sig;
    cloudPaint(v);
  }

  // =====================================================================
  // 주관식: 쪽지 벽(격자), 말풍선, 하나씩 보기
  // =====================================================================
  // 글자 단계는 큰 것부터 z·a·b·c·d(d = 본문 크기, 더 작아지지 않는다)
  const WALL_TEXT = ['z', 'a', 'b', 'c', 'm', 'd'];
  const WALL_LEAST = WALL_TEXT.length - 1;
  // 쪽을 나눌 때의 후보: {cap 한 쪽의 장수, f 글자 단계, c 한 줄의 칸 수(말풍선은 0)}. 앞에서부터 보고, 어느 쪽을 펼쳐도 들어가는 첫 후보를 쓴다
  // 가장 작은 글자는 장수를 줄여 본 다음에 쓴다: 짧은 글이 빈 쪽지 한가운데 작게 놓이지 않는다. 네 장 아래로는 긴 글이 많은 때라 장수를 먼저 지킨다
  const wallSteps = (list) => {
    const late = (s) => (s.cap <= 4 ? 2 : s.f === WALL_LEAST ? 1 : 0);
    return list.flatMap(([cap, big, cols]) => WALL_TEXT.slice(big).flatMap((_, i) => cols.map((c) => ({ cap, f: big + i, c })))).sort((a, b) => late(a) - late(b));
  };
  const wallSeats = new Map(); // 슬라이드 → 한 쪽의 장수 → 앉은 차례
  const WALL_GRID = wallSteps([[9, 3, [3]], [6, 2, [3, 2]], [4, 1, [2]], [3, 1, [1, 3]], [2, 0, [2, 1]], [1, 0, [1]]]);
  const WALL_BUBBLES = wallSteps([[12, 3, [0]], [10, 3, [0]], [8, 3, [0]], [6, 2, [0]], [5, 2, [0]], [4, 1, [0]], [3, 1, [0]], [2, 0, [0]], [1, 0, [0]]]);
  // 마우스로 누른 단추에는 초점을 남기지 않는다: 남아 있으면 다음에 누른 스페이스가 슬라이드가 아니라 쪽을 넘긴다
  const unfocus = (e) => {
    if (e.detail > 0) e.currentTarget.blur();
  };
  function open(root, slide, t, key, o) {
    const layout = slide.config.layout || 'grid';
    const all = t && t.items ? t.items : [];
    if (layout === 'spotlight' && !cx.compact) return spotlight(root, all, key + ':spot', o);
    const bubbles = layout === 'bubbles';
    const v = ensure(root, key + ':' + layout, () => {
      const grid = root.appendChild(el('div', { class: 'vz-open ' + (bubbles ? 'is-bubbles' : 'is-grid') }));
      onLeave(root, () => {
        root._spotStep = null;
      });
      return { grid, map: new Map(), known: new Set(), sizes: new Map(), slots: [], slotCap: 0, foot: null, newTimer: 0, book: null, anchor: null, cap: 0, from: 0, step: 0, low: 0, count: 0 };
    });
    const grid = v.grid;
    const voted = !!(t && t.voted);
    const topVotes = voted ? Math.max(0, ...all.map((x) => x.votes || 0)) : 0;
    const hasTop = topVotes > 0 && all.filter((x) => x.votes === topVotes).length <= 3; // 여럿이 똑같이 받았으면 아무도 돋우지 않는다
    const total = Math.max(all.length, (t && t.total) || 0);
    const tiny = cx.mini && !!o.small; // 손톱만 한 축소판에는 두 장만 크게: 여러 장이면 글이 점처럼 보인다
    const byId = new Map(all.map((x) => [x.id, x]));
    const ids = [...byId.keys()];
    const came = new Set(v.fresh ? [] : ids.filter((id) => !v.known.has(id))); // 지난번에 그린 뒤로 새로 온 쪽지(쪽을 넘겨 처음 보이는 옛 쪽지는 아니다)
    for (const id of ids) v.known.add(id);

    // ----- 쪽지 한 장 -----
    const cardOf = (id) => {
      const k = hashOf(id) % 8;
      return el('div', { class: 'vz-card', style: { '--c': C(k), '--cs': `var(--c${k + 1}-soft)` } }, el('span'), el('b', { class: 'vz-cvotes' + (voted ? '' : ' hidden') }));
    };
    const fill = (card, it) => {
      setText(card.firstChild, it.text);
      const chip = card.lastChild;
      chip.classList.toggle('hidden', !voted);
      if (!voted) return;
      if (!chip.firstChild) chip.append(ic('thumb'), el('span'));
      const n = it.votes || 0;
      if (card._votes !== undefined && n > card._votes && !cx.still && chip.animate) chip.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.2)' }, { transform: 'scale(1)' }], { duration: 260, easing: EASE });
      card._votes = n;
      setText(chip.lastChild, String(n));
    };
    const paint = (order) => {
      order.forEach((id, i) => {
        const it = byId.get(id);
        let card = v.map.get(id);
        if (!card) {
          card = grid.appendChild(cardOf(id));
          v.map.set(id, card);
          if (came.has(id)) popIn(card);
        }
        fill(card, it);
        card.style.order = i;
        card.classList.toggle('is-hidden', !!it.hidden);
        card.classList.toggle('is-top', hasTop && it.votes === topVotes);
        if (o.onItem) o.onItem(card, it);
      });
      const shown = new Set(order);
      for (const [id, card] of v.map) {
        if (shown.has(id)) continue;
        card.remove();
        v.map.delete(id);
      }
    };

    // ----- 첫 쪽의 자리 -----
    // 먼저 온 쪽지부터 차례로 앉고, 벽이 차면 새 쪽지가 가장 오래된 쪽지의 자리에 앉는다(나머지는 움직이지 않는다).
    // 온 차례만으로 정해지는 자리라서 화면을 새로 고쳐도 같은 벽이 선다. last는 win의 첫(가장 새) 쪽지가 몇 번째로 왔는지.
    const ring = (win, last, cap) => {
      const out = [];
      win.forEach((id, j) => { out[(((last - j) % cap) + cap) % cap] = id; });
      return out.filter((id) => id !== undefined);
    };
    const memo = cx.fit && !cx.mini ? wallSeats.get(slide.id) || wallSeats.set(slide.id, new Map()).get(slide.id) : null;
    const seats = (win, cap) => {
      if (voted) return win; // 공감 투표를 시작하면 공감이 많은 순서로 다시 선다
      // 앉은 차례는 한 쪽의 장수마다 적어 둔다: 결과를 가렸다 다시 보이거나 시간을 재느라 칸이 잠깐 줄어도 쪽지가 섞이지 않는다
      const mine = v.slotCap === cap && v.slots.length ? v.slots : (memo && memo.get(cap)) || null;
      const old = mine || v.slots;
      const keep = new Set(win);
      if (!old.some((id) => keep.has(id))) return ring(win, total - 1, cap);
      const slots = mine ? Array.from({ length: Math.min(cap, win.length) }, (_, i) => (keep.has(old[i]) ? old[i] : null)) : old.filter((id) => keep.has(id));
      const sat = new Set(slots);
      const waiting = win.filter((id) => !sat.has(id)).reverse();
      if (!mine) return slots.concat(waiting);
      // 비어 있던 자리, 그다음에 오래된 쪽지가 떠난 자리부터 채운다: 한꺼번에 여럿이 와도 하나씩 왔을 때와 같은 벽이 선다
      const age = new Map(ids.map((id, i) => [id, i]));
      const gone = (i) => (i >= old.length ? Infinity : age.has(old[i]) ? age.get(old[i]) : ids.length);
      slots.map((id, i) => (id === null ? i : -1)).filter((i) => i >= 0).sort((a, b) => gone(b) - gone(a) || a - b).forEach((i) => (slots[i] = waiting.shift()));
      return slots;
    };

    // ----- 크기 -----
    const dress = (node, n, f, c) => {
      node.dataset.n = String(n);
      node.dataset.size = WALL_TEXT[f];
      node.dataset.cols = String(c);
      if (c) node.style.setProperty('--rows', String(Math.ceil(n / c)));
    };
    // 말풍선의 폭은 가장 긴 줄까지만: 접힌 글을 그대로 두면 오른쪽에 빈자리가 남는다. 튀어 오르는 중인 쪽지는 줄어 보이므로 그 비율을 되돌려 잰다
    const snug = (cards) => {
      if (!bubbles) return;
      const texts = cards.map((c) => c.firstChild);
      for (const n of texts) n.style.width = '';
      const wide = texts.map((n) => {
        if (n.offsetHeight < parseFloat(getComputedStyle(n).fontSize) * 2) return 0; // 한 줄
        const r = document.createRange();
        r.selectNodeContents(n);
        return (r.getBoundingClientRect().width * n.offsetWidth) / (n.getBoundingClientRect().width || 1);
      });
      texts.forEach((n, i) => {
        if (wide[i]) n.style.width = `calc(var(--u) * ${(wide[i] / cx.u + 0.15).toFixed(2)})`;
      });
    };
    // 한 쪽에 다 들어갈 때: 장수에 맞는 [칸 수, 글자 단계]를 큰 것부터 입혀 본다
    const fit = (n) => {
      const first = n <= 2 ? 0 : n <= 4 ? 1 : n <= 6 ? 2 : 3;
      const cols = bubbles ? [0] : n <= 2 ? [1, 2] : n === 3 ? [1, 3] : n === 4 ? [2] : n <= 6 ? [3, 2] : n === 9 ? [3] : [3, 4]; // 아홉 장은 3x3: 네 칸으로 접으면 마지막 줄에 한 장만 남는다
      for (let f = Math.max(first, v.low); f < WALL_TEXT.length; f++) for (const c of cols) {
        dress(grid, n, f, c);
        snug([...v.map.values()]);
        if (!spills(grid)) {
          v.low = f;
          return true;
        }
      }
      return false;
    };
    // 쪽을 나눌 때: 지금 쪽만 재면 쪽을 넘기거나 새 응답이 올 때마다 장수와 글자가 달라진다.
    // 그래서 모든 쪽지의 크기를 보이지 않는 벽에서 한 번씩 재고, 쪽이 어디서 나뉘어도 들어가는지를 본다. 잰 값은 무대 단위로 둔다(창이 커져도 그대로 쓴다).
    const sizesAt = (f, c) => {
      const k = `${f}|${c}|${voted}`;
      if (!v.sizes.has(k)) v.sizes.set(k, new Map());
      const m = v.sizes.get(k);
      const todo = all.filter((x) => !m.has(x.text));
      if (todo.length) {
        const wall = root.appendChild(el('div', { class: grid.className + ' vz-ruler', 'aria-hidden': 'true' }));
        wall.style.width = grid.clientWidth + 'px';
        dress(wall, todo.length, f, c);
        const cards = todo.map((x) => {
          const card = wall.appendChild(cardOf(x.id));
          fill(card, x);
          return card;
        });
        snug(cards);
        const gap = parseFloat(getComputedStyle(wall).columnGap) || 0;
        cards.forEach((card, i) => m.set(todo[i].text, [(card.offsetWidth + 0.5) / cx.u, card.offsetHeight / cx.u]));
        m.gap = gap / cx.u;
        wall.remove();
      }
      return m;
    };
    // 말풍선 줄이 접힌 뒤의 높이
    const wrapped = (boxes, W, gap) => {
      let y = 0;
      let x = 0;
      let row = 0;
      for (const [w, h] of boxes) {
        if (x && x + gap + w > W) {
          y += row + gap;
          x = 0;
          row = 0;
        }
        x += (x ? gap : 0) + w;
        row = Math.max(row, h);
      }
      return y + row;
    };
    // 말풍선은 놓인 차례에 따라 줄이 달리 접힌다: 차례를 돌려 가며 들어가는 첫 차례를 찾는다(없으면 null)
    const turned = (list, { f }) => {
      const m = sizesAt(f, 0);
      for (let k = 0; k < list.length; k++) {
        const turn = list.slice(k).concat(list.slice(0, k));
        if (wrapped(turn.map((id) => m.get(byId.get(id).text)), grid.clientWidth / cx.u, m.gap) <= grid.clientHeight / cx.u + 0.15) return turn;
      }
      return null;
    };
    const holds = (step) => {
      const { cap, f, c } = step;
      const m = sizesAt(f, c);
      const room = grid.clientHeight / cx.u + 0.15;
      const boxOf = (id) => m.get(byId.get(id).text);
      const rows = c ? Math.ceil(cap / c) : 0;
      const tall = (list) => list.map((id) => boxOf(id)[1]).sort((a, b) => b - a).slice(0, rows).reduce((a, h) => a + h, 0) + m.gap * (rows - 1);
      // 공감 순서는 계속 바뀐다: 가장 큰 쪽지들이 한 쪽에 모여도 들어가야 한다
      if (voted) return c ? tall(ids) <= room : !!turned(ids.slice().sort((a, b) => boxOf(b)[0] * boxOf(b)[1] - boxOf(a)[0] * boxOf(a)[1]).slice(0, cap), step);
      for (let i = 0; i < ids.length; i++) {
        const win = ids.slice(i, i + cap);
        if (c ? tall(win) > room : !turned(win, step) || !turned(ring(win, total - 1 - i, cap), step)) return false;
      }
      return true;
    };

    // ----- 쪽 번호 줄: 벽 아래에 따로 있어 쪽지가 몇 장이든 같은 자리에 선다 -----
    const foot = (on) => {
      if (on && !v.foot) {
        const nav = (d, name, label) => el('button', { class: 'vz-page', type: 'button', 'aria-label': label, onclick: (e) => {
          unfocus(e);
          if (root._spotStep) root._spotStep(d);
        } }, ic(name));
        const f = { text: el('span'), at: el('b'), prev: nav(-1, 'left', '더 새로운 응답'), next: nav(1, 'right', '더 지난 응답') };
        f.node = root.appendChild(el('div', { class: 'vz-open-more' }, f.text, el('span', { class: 'vz-pages' }, f.prev, f.at, f.next)));
        v.foot = f;
      } else if (!on && v.foot) {
        v.foot.node.remove();
        v.foot = null;
      }
    };

    setEmpty(grid, !all.length, o.empty || '응답이 들어오면 여기에 나타나요'); // 글자 크기를 고르기 전에 치운다(남아 있으면 그 높이만큼 글자가 작아진다)
    flip([...v.map.values()], () => {
      if (!cx.fit) {
        paint(ids);
        return;
      }
      // 한번 작아진 글자와 쪽은 응답이 줄거나 칸이 달라질 때만 다시 커진다(응답마다 출렁이지 않게)
      const sizeKey = `${cx.W.toFixed(0)}x${cx.H.toFixed(0)}|${voted}`;
      if (sizeKey !== v.sizeKey || !v.low) v.sizes.clear();
      if (all.length < v.count || sizeKey !== v.sizeKey || !v.low) {
        v.low = 0;
        v.step = 0;
      }
      v.sizeKey = sizeKey;
      v.count = all.length;
      // 지난 쪽을 보는 동안에는 쪽을 넘긴 순간의 차례를 그대로 쓴다: 새 응답은 첫 쪽에 쌓이고, 보고 있던 쪽지는 움직이지 않는다
      if (v.book) v.book = v.bookVoted === voted ? v.book.filter((id) => byId.has(id)) : null;
      if (v.book && !v.book.length) v.book = null;
      const most = tiny ? 2 : voted ? 6 : bubbles ? 12 : 9;
      let order = ids;
      let pages = 1;
      const one = tiny ? ids.slice(0, most) : ids;
      let whole = one.length <= most && !v.book;
      if (whole) {
        foot(false);
        v.cap = most;
        v.from = 0;
        order = seats(one, most);
        paint(order);
        whole = !order.length || fit(order.length) || order.length === 1;
      }
      if (!whole) {
        foot(!tiny);
        const steps = bubbles ? WALL_BUBBLES : WALL_GRID;
        const list = v.book || ids;
        v.step = Math.max(v.step, steps.findIndex((s) => s.cap <= most && s.cap < one.length));
        for (;;) {
          while (v.step < steps.length - 1 && (steps[v.step].cap > most || !holds(steps[v.step]))) v.step++;
          const { cap, f, c } = steps[v.step];
          const at = v.book ? list.indexOf(v.anchor) : 0;
          v.from = v.book ? Math.floor((at < 0 ? Math.min(v.from, list.length - 1) : at) / cap) * cap : 0;
          if (!v.from) v.book = null;
          v.cap = cap;
          v.low = f;
          pages = Math.ceil((v.book || ids).length / cap);
          order = v.from ? v.book.slice(v.from, v.from + cap) : seats(ids.slice(0, cap), cap);
          paint((!c && turned(order, steps[v.step])) || order);
          dress(grid, cap, f, c);
          snug([...v.map.values()]);
          if (v.step >= steps.length - 1 || !spills(grid)) break;
          v.step++;
        }
        if (v.book) v.anchor = order[0];
      }
      v.slots = voted || v.from ? [] : order;
      v.slotCap = v.cap;
      if (memo && v.slots.length) memo.set(v.cap, v.slots);
      if (v.foot) {
        const at = v.from / v.cap;
        const late = v.book ? ids.length - v.book.length : 0;
        setText(v.foot.text, `${voted ? '공감이 많은 순서' : late > 0 ? `새 응답 ${num(late)}개` : '새 응답부터'} · 모두 ${num(total)}개`);
        setText(v.foot.at, `${at + 1} / ${pages}`);
        v.foot.prev.disabled = at <= 0;
        v.foot.next.disabled = at >= pages - 1;
        v.foot.node.classList.toggle('is-one', cx.mini);
      }
      // 방금 온 쪽지 표시: 다음 쪽지가 오거나 몇 초 지나면 내려간다
      const newest = voted ? undefined : order.filter((id) => came.has(id) || (v.fresh && cx.mini)).sort((x, y) => byId.get(y).at - byId.get(x).at)[0];
      if (newest !== undefined || voted || v.turning) {
        clearTimeout(v.newTimer);
        for (const c of v.map.values()) c.classList.remove('is-new');
        const c = v.map.get(newest);
        if (c) {
          c.classList.add('is-new');
          if (!cx.mini) v.newTimer = setTimeout(() => c.classList.remove('is-new'), 8000);
        }
      }
      root._spotStep = pages > 1 && !cx.mini ? (d) => {
        const to = Math.max(0, Math.min(pages - 1, v.from / v.cap + d));
        if (to * v.cap === v.from) return;
        if (!v.book) {
          v.book = ids;
          v.bookVoted = voted;
        }
        v.anchor = v.book[to * v.cap];
        if (!to) v.book = null;
        v.turning = true;
        draw(root, slide, t, o);
        v.turning = false;
        if (!cx.still && grid.animate) grid.animate([{ opacity: 0, transform: `translateX(${d > 0 ? 2 : -2}%)` }, { opacity: 1, transform: 'none' }], { duration: 220, easing: EASE });
      } : null;
    }, { duration: 420 });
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
      const prev = el('button', { class: 'vz-spot-nav', type: 'button', 'aria-label': '이전 응답', onclick: (e) => {
        unfocus(e);
        go(1);
      } }, ic('left'));
      const next = el('button', { class: 'vz-spot-nav', type: 'button', 'aria-label': '다음 응답', onclick: (e) => {
        unfocus(e);
        go(-1);
      } }, ic('right'));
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
      setText(v.text, it ? it.text : o.empty || '응답이 들어오면 여기에 나타나요');
      v.text.className = 'vz-spot-text' + (it ? '' : ' vz-empty-text');
      // 글이 들어가는 가장 큰 단계
      for (const s of ['a', 'b', 'c', 'd']) {
        v.text.dataset.size = s;
        if (!cx.fit || !overflows(v.wrap)) break;
      }
      setText(v.count, it ? `${v.items.length - v.at} / ${v.items.length}${it.votes !== undefined ? ` · 공감 ${it.votes}` : ''}` : '');
      v.prev.disabled = v.at >= v.items.length - 1;
      v.next.disabled = v.at <= 0;
      if (changed && (moved || !v.fresh) && !still && v.text.animate) v.text.animate([{ transform: 'scale(.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: EASE });
      if (it && o.onItem) o.onItem(v.text, it);
    };
    v.render(false);
    fitScale(root, v.wrap);
  }

  // ----- 척도·2x2·핀이 답을 기다리는 모습 -----
  // 진행자가 오른쪽에서 답을 모으는 동안, 그리고 답이 하나도 없을 때. 방은 이때 문항과 그림을 읽는다: 값 자리는 비워 두고 읽을 것만 그린다
  const idle = (t) => cx.fit && (cx.collect || !(t && t.n));
  // 진행자가 비켜난 뒤 넓어진 칸으로: 그림이 앞 자리에서 새 자리로 미끄러진다. 창 크기가 달라져 다시 그릴 때는 움직이지 않는다
  function glide(v, node, moved) {
    const a = v.seat;
    const r = node.getBoundingClientRect();
    v.seat = { x: r.left, y: r.top, w: r.width, h: r.height, u: cx.u };
    if (!moved || !a || a.u !== cx.u || !r.width || cx.still || !node.animate) return;
    node.animate([{ transform: `translate(${a.x - r.left}px, ${a.y - r.top}px) scale(${a.w / r.width}, ${a.h / r.height})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: T_DATA, easing: EASE });
  }

  // =====================================================================
  // 척도: 1부터 N까지의 눈금 위에 평균까지 뻗은 막대. 막대 안에는 번호를 쓰지 않는다(휴대폰에는 항목 번호가 없다).
  // 답을 기다리는 동안에는 막대도 평균도 없이 문항과 고를 수 있는 점수만 보인다.
  // =====================================================================
  function scale(root, slide, t, key) {
    const c = slide.config;
    const items = c.items || [];
    const max = c.max || 5;
    if (c.layout === 'spider' && items.length >= 5 && !cx.compact) return spider(root, slide, t, key + ':spider');
    const v = ensure(root, key + ':rail', () => {
      const list = items.map((name, i) => {
        const fill = el('div', { class: 'vz-sfill' });
        const avg = el('b', { class: 'vz-avg' });
        const lab = el('div', { class: 'vz-slabel', text: name });
        const box = el('div', { class: 'vz-srail' }, fill);
        const row = el('div', { class: 'vz-srow' + (i ? '' : ' is-lead'), style: { '--c': C(i) } }, lab, box, el('div', { class: 'vz-sval' }, avg, el('span', { text: `/ ${max}점` })));
        return { row, fill, avg, lab, box, name };
      });
      const axis = el('div', { class: 'vz-saxis' }, el('div', { class: 'vz-sticks' }, Array.from({ length: max }, (_, k) => el('span', { text: String(k + 1) }))),
        c.minLabel || c.maxLabel ? el('div', { class: 'vz-sends' }, el('small', { text: c.minLabel || '' }), el('small', { text: c.maxLabel || '' })) : null);
      const wrap = root.appendChild(el('div', { class: 'vz-scale' + (items.length <= 5 ? ' vz-roomy' : ''), style: { '--max': String(max), '--n': String(Math.max(1, items.length)) } }, list.map((r) => r.row), axis));
      return { list, wrap, axis };
    });
    const wait = idle(t);
    const was = v.wait;
    v.wait = wait;
    v.wrap.classList.toggle('is-wait', wait);
    if (v.fresh && !cx.still) void v.wrap.offsetWidth;
    v.list.forEach((r, i) => {
      const it = !wait && t && t.items && t.items[i] ? t.items[i] : { avg: 0, dist: [] };
      r.row.classList.toggle('is-none', !it.avg);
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
    if (!cx.fit) return undefined;
    // 칸이 달라졌으면 앞서 맞춘 이름 폭을 풀고 잰다: 좁은 폭에 묶인 채로 재면 긴 문항이 한 줄로 잘린다
    const size = `${cx.W.toFixed(1)}x${cx.H.toFixed(1)}`;
    if (!v.stepSig || v.size !== size) {
      v.size = size;
      v.stepSig = '';
      v.wrap.style.removeProperty('--labfit');
    }
    pickStep(v, v.wrap, items.length <= 3 ? ['xl', 'lg', 'lw', 'md', 'sm', 'xs'] : items.length <= 6 ? ['lg', 'lw', 'md', 'sm', 'xs'] : ['ml', 'mm', 'md', 'sm', 'xs', 'xx'], items.join('\u0001'), () => v.list.map((r) => r.lab));
    // 눈금 사이가 좁으면 숫자는 양 끝만 쓴다
    const rail = v.axis.clientWidth / cx.u;
    v.wrap.classList.toggle('is-ends', rail / Math.max(1, max - 1) < (max > 9 ? 5 : 3.6));
    // 진행자가 비켜나면 레일이 오른쪽으로 마저 그어진다
    if (was && !wait && v.rail && v.rail.u === cx.u && rail > v.rail.w + 1 && !cx.still) for (const n of [...v.list.map((r) => r.box), v.axis]) {
      if (n.animate) n.animate([{ clipPath: `inset(-20px ${((rail - v.rail.w) * cx.u).toFixed(0)}px -20px -20px)` }, { clipPath: 'inset(-20px -20px -20px -20px)' }], { duration: T_DATA, easing: EASE });
    }
    v.rail = { w: rail, u: cx.u };
    return undefined;
  }
  function spider(root, slide, t, key) {
    const c = slide.config;
    const items = c.items || [];
    const n = items.length;
    const max = c.max || 5;
    // 꼭짓점이 짝수면 반 칸 돌려 맨 위에 변이 오게 한다: 이름이 모두 양옆에 서서 그림이 칸 높이를 다 쓴다
    const turn = n % 2 ? 0 : Math.PI / n;
    const ang = (i) => -Math.PI / 2 + turn + (i * 2 * Math.PI) / n;
    const R = 50;
    const y0 = Math.min(...items.map((_, i) => Math.sin(ang(i)))) * R;
    const y1 = Math.max(...items.map((_, i) => Math.sin(ang(i)))) * R;
    const pt = (i, val) => {
      const r = (R * Math.max(0, val - 1)) / Math.max(1, max - 1);
      return [r * Math.cos(ang(i)), r * Math.sin(ang(i))];
    };
    const v = ensure(root, key, () => {
      const every = max > 6 ? 2 : 1;
      const rings = [];
      for (let k = max; k >= 2; k -= every) rings.push(svg('polygon', { points: items.map((_, i) => pt(i, k).map((x) => x.toFixed(2)).join(',')).join(' '), class: 'vz-ring' + (k === max ? ' is-outer' : '') }));
      const spokes = items.map((_, i) => svg('line', { x1: 0, y1: 0, x2: pt(i, max)[0].toFixed(2), y2: pt(i, max)[1].toFixed(2), class: 'vz-ring' }));
      const area = svg('polygon', { class: 'vz-spider-area is-off' });
      const marks = items.map(() => svg('circle', { r: 1.5, class: 'vz-spider-dot is-off' }));
      const labels = items.map((name, i) => {
        const x = Math.cos(ang(i));
        const y = Math.sin(ang(i));
        const anchor = Math.abs(x) < 0.1 ? 'a-top' : x > 0 ? 'a-start' : 'a-end';
        const val = el('b');
        const node = el('div', { class: 'vz-spider-label ' + anchor, style: { left: (50 + R * x).toFixed(2) + '%', top: ((100 * (R * y - y0)) / (y1 - y0)).toFixed(2) + '%' } }, el('span', { text: name }), val);
        return { node, val, name };
      });
      const plot = el('div', { class: 'vz-spider-plot', style: { aspectRatio: `100 / ${(y1 - y0).toFixed(2)}`, '--dh': (0.84 * (y1 - y0)).toFixed(1) } }, svg('svg', { viewBox: `-50 ${y0.toFixed(2)} 100 ${(y1 - y0).toFixed(2)}` }, rings, spokes, area, marks), labels.map((l) => l.node));
      const wrap = root.appendChild(el('div', { class: 'vz-spider' + (turn ? '' : ' has-top'), data: { n: String(n) } }, plot));
      return { area, marks, labels, plot, wrap, st: {} };
    });
    const wait = idle(t);
    const was = v.wait;
    v.wait = wait;
    v.wrap.classList.toggle('is-wait', wait);
    const avgs = items.map((_, i) => (!wait && t && t.items && t.items[i] ? t.items[i].avg : 0));
    v.area.classList.toggle('is-off', wait || !(t && t.n));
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
    if (!cx.fit) return;
    // 그림은 꼭짓점마다 그 이름이 두 줄 안에 설 자리를 남기고 커진다. 진행자가 옆에 서 있어 칸이 좁을 때는 그만큼 작아진다
    const tall = (y1 - y0) / 100;
    const fam = getComputedStyle(v.plot).fontFamily;
    v.plot.dataset.size = n > 6 ? 'small' : 'big';
    const fs = parseFloat(getComputedStyle(v.labels[0].node).fontSize) / cx.u;
    const most = Math.min(84, ...v.labels.map((l, i) => {
      const long = emWidth(l.name, fam) * fs;
      const out = Math.abs(Math.cos(ang(i)));
      return out < 0.1 ? 84 : (cx.W - 7 - 2 * Math.min(34, Math.max(long * 0.56, Math.min(long, 20)))) / out;
    }));
    v.plot.style.setProperty('--dh', (Math.max(36, most) * tall).toFixed(1));
    // 이름을 꼭짓점 바깥에 둔다: 칸 밖으로 나가지 않고 서로 겹치지 않게 위아래로 밀고, 그만큼 기울어진 변을 피해 옆으로 더 비킨다
    const plotW = v.plot.clientWidth / cx.u;
    const H = v.plot.clientHeight / cx.u;
    const roof = n % 2 ? 7 : 0;
    v.labels.forEach((l, i) => l.node.style.setProperty('--w', Math.min(56, (cx.W - plotW * Math.abs(Math.cos(ang(i)))) / 2 - 3.5).toFixed(1)));
    const sides = [1, -1].map((s) => v.labels.map((l, i) => ({ node: l.node, x: Math.cos(ang(i)), y: Math.sin(ang(i)), i })).filter((l) => l.x * s > 0.1).sort((a, b) => a.y - b.y));
    for (const size of ['big', 'small']) {
      v.plot.dataset.size = n > 6 ? 'small' : size;
      let room = true;
      for (const side of sides) {
        for (const l of side) {
          l.h = l.node.offsetHeight / cx.u;
          l.at = ((R * l.y - y0) / (y1 - y0)) * H;
          l.top = l.at - l.h / 2;
        }
        let floor = -roof - 1;
        for (const l of side) {
          l.top = Math.max(floor, l.top);
          floor = l.top + l.h + 1.2;
        }
        let ceil = H + 2;
        for (const l of side.slice().reverse()) {
          l.top = Math.min(l.top, ceil - l.h);
          ceil = l.top - 1.2;
        }
        if (ceil < -roof - 3.4) room = false;
      }
      if (room) break;
    }
    for (const l of sides.flat()) {
      const next = [l.i - 1, l.i + 1].map((k) => [Math.cos(ang(k)), Math.sin(ang(k))]).sort((a, b) => Math.abs(b[0]) - Math.abs(a[0]))[0]; // 더 바깥쪽 이웃
      const slope = Math.abs(next[0]) > Math.abs(l.x) + 0.01 ? Math.abs((next[0] - l.x) / (next[1] - l.y || 1)) : 0;
      const over = Math.max(0, next[1] > l.y ? l.top + l.h - l.at : l.at - l.top); // 이웃 쪽으로 뻗은 높이
      const gap = (2.6 + over * slope).toFixed(2);
      l.node.style.transform = l.x > 0 ? `translateX(calc(var(--u) * ${gap}))` : `translateX(calc(-100% - var(--u) * ${gap}))`;
      l.node.style.top = `calc(var(--u) * ${l.top.toFixed(2)})`;
    }
    glide(v, v.plot, was && !wait);
  }

  // ===== 순위, 100점 나누기, 입력형 퀴즈의 답: 같은 막대 =====
  // 점수가 같으면 순위도 같다: 1, 2, 2, 4
  const rankIn = (list, i) => 1 + list.filter((x) => x > list[i]).length;
  function ranking(root, slide, t, key) {
    const opts = slide.config.options || [];
    const wait = waiting(t);
    const has = !wait && t.n > 0;
    const order = has ? t.order : opts.map((_, i) => i);
    const score = opts.map((_, i) => (has ? t.score[i] || 0 : 0));
    const top = Math.max(1, ...score);
    // 번호표는 순위(휴대폰도 순위는 자리 번호로만 보여 준다), 막대 끝은 점수. 아직 순위가 없으면 번호표에 색만 남긴다
    rows(root, key, order.map((opt) => {
      const rank = rankIn(score, opt);
      const tied = score.filter((x) => x === score[opt]).length > 1;
      return {
        id: opt, n: has ? String(rank) : wait ? '?' : '', label: opts[opt], ci: opt, p: score[opt] / top,
        vals: [score[opt]], show: ([a]) => [num(a), '점', ''], width: [num(score[opt]) + '점', ''], zero: !score[opt],
        tip: has ? [`${tied ? '공동 ' : ''}${rank}위 · ${num(score[opt])}점`, `${opts[opt]} · 1위로 고른 사람 ${t.firsts[opt]}명`] : ['아직 응답이 없어요', opts[opt]],
      };
    }), { cls: 'vz-ranked', wait });
  }
  function points(root, slide, t, key) {
    const opts = slide.config.options || [];
    const wait = waiting(t);
    const has = !wait && t.n > 0;
    const order = has ? t.order : opts.map((_, i) => i);
    const sums = opts.map((_, i) => (has ? t.sums[i] || 0 : 0));
    const total = has ? t.total : 0;
    const top = Math.max(1, ...sums);
    rows(root, key, order.map((opt) => ({
      id: opt, n: String(opt + 1), label: opts[opt], ci: opt, p: sums[opt] / top,
      vals: [sums[opt], total, has ? t.avg[opt] : 0], from: [0, total, 0],
      show: ([a, b, avg]) => [String(pct(a, b)), '%', sums[opt] ? `평균 ${num(avg)}점` : ''],
      width: [pct(sums[opt], total) + '%', sums[opt] ? `평균 ${num(t.avg[opt])}점` : ''], zero: !sums[opt],
      tip: has ? [`${num(sums[opt])}점 · ${pct(sums[opt], total)}%`, `${opts[opt]} · 한 사람 평균 ${t.avg[opt]}점`] : ['아직 응답이 없어요', opts[opt]],
    })), { cls: 'vz-points', wait });
  }
  // 직접 입력 퀴즈의 답. 읽을 수 있는 만큼만 줄로 세우고 나머지는 한 줄로 묶어 센다: 답한 사람은 모두 어딘가에 들어 있다.
  // 목록은 서버가 무대용으로 줄여 보내므로 가짓수(distinct)와 사람 수(n)에서 나머지를 구한다
  function typed(root, slide, t, key) {
    const given = t && t.answers ? t.answers : [];
    // 아무도 맞히지 못했으면 정답을 0명 줄로 맨 앞에 세운다: 방은 정답을 보고 다음으로 넘어가야 한다
    const truth = t && t.accepted && t.accepted[0];
    const all = truth && !given.some((a) => a.ok) ? [{ text: truth, count: 0, ok: true }, ...given] : given;
    const fits = cx.fit ? 8 : 12;
    const list = all.slice(0, all.length > fits ? fits - 1 : fits);
    const top = Math.max(1, ...list.map((a) => a.count));
    const others = (t ? t.n || 0 : 0) - list.reduce((x, a) => x + a.count, 0);
    const kinds = Math.max(given.length, (t && t.distinct) || 0) - list.filter((a) => a.count).length;
    rows(root, key, list.map((a, i) => ({
      id: (a.ok ? 'o:' : 'x:') + a.text, n: '', label: a.text, ci: i, color: a.ok ? 'var(--st-good)' : undefined, p: a.count / top, zero: !a.count,
      vals: [a.count, t.n || 0], from: [0, t.n || 0], show: ([k, n]) => [num(k), '명', n && a.count ? pct(k, n) + '%' : ''], width: [people(a.count), a.count ? pct(a.count, t.n) + '%' : ''], ok: !!a.ok, dim: !a.ok,
      tip: [people(a.count), a.text + (a.ok ? ' · 정답' : '')],
    })), { cls: 'vz-typed', empty: '아직 답이 없어요', note: others > 0 ? `그 밖의 답 ${kinds > 0 ? `${num(kinds)}가지 · ` : ''}${people(others)}` : '' });
  }

  // 발표가 끝난 뒤의 별점(보고서): 5점부터 1점까지. 다른 막대와 같은 모양, 색은 별의 금색 하나
  function stars(root, dist) {
    begin(root, {});
    remember(root, () => stars(root, dist));
    const total = dist.reduce((a, b) => a + b, 0);
    const top = Math.max(1, ...dist);
    rows(root, 'stars', [5, 4, 3, 2, 1].map((k) => {
      const n = dist[k - 1] || 0;
      return { id: 's' + k, n: '', label: `${k}점`, ci: 0, color: 'var(--gold)', p: n / top, zero: !n, vals: [n, total], from: [0, total], show: ([x, all]) => [num(x), '명', all && n ? pct(x, all) + '%' : ''], width: [people(n), n ? pct(n, total) + '%' : ''], tip: [people(n), `별점 ${k}점`] };
    }), { cls: 'vz-typed' });
  }

  // =====================================================================
  // 2x2: 항목마다 번호가 든 원판. 무대에서는 이름을 원판 바로 옆에 붙인다(목록과 오가며 읽지 않는다). 이름이 길거나 원판이 몰려서 다 붙일 수 없으면
  // 번호 목록을 평면 옆에 둔다. 답을 기다리는 동안에는 빈 평면과 목록이 함께 서고, 답이 모이면 원판이 그 목록에서 제자리로 날아간다.
  // 폰과 보고서는 자리가 좁아 늘 목록을 쓴다
  // =====================================================================
  function grid(root, slide, t, key) {
    const c = slide.config;
    const items = c.items || [];
    const fit = cx.fit;
    const axisX = c.xLabel || '가로축';
    const axisY = c.yLabel || '세로축';
    const v = ensure(root, key + (fit ? ':chip' : ''), () => {
      const inner = el('div', { class: 'vz-grid-in' });
      const back = el('div', { class: 'vz-grid-bg' }, el('i', { class: 'vx' }), el('i', { class: 'vy' }));
      const marks = items.map((_, i) => inner.appendChild(el('b', { class: 'vz-grid-dot is-off', text: String(i + 1), style: { '--c': C(i), left: '50%', top: '50%' } })));
      const legend = items.map((name, i) => {
        const val = el('span', { class: 'vz-grid-xy' });
        const mark = el('i', { class: 'vz-key', text: String(i + 1), style: { '--c': C(i) } });
        const label = el('span', { class: 'vz-legend-label', text: name });
        return { row: el('div', { class: 'vz-legend-row' }, mark, label, fit ? null : val), mark, val, label, name };
      });
      const list = el('div', { class: 'vz-legend' }, fit ? null : el('div', { class: 'vz-grid-head', text: `${c.xLabel || '가로'}, ${c.yLabel || '세로'}` }), legend.map((l) => l.row));
      const wrap = root.appendChild(el('div', { class: 'vz-grid' + (fit ? ' is-chips' : '') },
        el('div', { class: 'vz-grid-wrap' },
          el('div', { class: 'vz-grid-y' + (axisY.length > 12 ? ' is-long' : '') }, el('span', { text: c.yHigh || '높음' }), el('b', { text: axisY }), el('span', { text: c.yLow || '낮음' })), el('div', { class: 'vz-grid-plot' }, back, inner), el('div'),
          el('div', { class: 'vz-grid-x' }, el('span', { text: c.xLow || '낮음' }), el('b', { text: axisX }), el('span', { text: c.xHigh || '높음' }))),
        list));
      return { marks, legend, wrap, inner, back, list, axis: wrap.querySelector('.vz-grid-x'), listed: !fit };
    });
    const max = (t && t.max) || 10;
    const wait = idle(t);
    const has = !!(t && t.n) && !wait;
    const was = v.wait;
    v.wait = wait;
    if (fit) gridList(v, wait);
    let pos = gridSpots(v, t, has, max);
    if (fit && has && !v.listed) {
      // 이름은 큰 글자부터 놓아 본다. 다 놓이지 않으면 한 단계 작게, 그래도 안 되면 목록으로 옮긴다.
      // 한번 정하면 이 슬라이드에서는 그대로 둔다: 답이 올 때마다 이름이 커졌다 작아지거나 오가지 않는다
      let full = gridChips(v, pos.at, pos.W, pos.H);
      if (full && !v.small) {
        gridSmall(v, true);
        full = gridChips(v, pos.at, pos.W, pos.H);
      }
      if (full) {
        v.crowded = true;
        gridList(v, false);
        pos = gridSpots(v, t, has, max);
      }
    }
    const fly = fit && has && was && v.seats && v.seats.u === cx.u && !cx.still;
    items.forEach((_, i) => {
      const p = has ? t.items[i] : null;
      const m = v.marks[i];
      const l = v.legend[i];
      if (fly) m.style.transition = 'none'; // 평면 가운데에서 퍼지지 않고 목록의 제 번호에서 떠난다
      m.classList.toggle('is-off', !p);
      if (!v.listed) l.row.classList.toggle('is-off', !p);
      if (p && pos.at[i]) {
        m.style.left = ((pos.at[i].x / pos.W) * 100).toFixed(2) + '%';
        m.style.top = ((pos.at[i].y / pos.H) * 100).toFixed(2) + '%';
        m.setAttribute('aria-label', `${l.name}: ${axisX} ${p.x.toFixed(1)}, ${axisY} ${p.y.toFixed(1)}`);
      }
      if (!fit) setText(l.val, p ? `${p.x.toFixed(1)}, ${p.y.toFixed(1)}` : '');
      const tipFn = () => [p ? `${c.xLabel || '가로'} ${p.x.toFixed(1)} · ${c.yLabel || '세로'} ${p.y.toFixed(1)}` : '아직 응답이 없어요', l.name];
      bindTip(m, tipFn);
      bindTip(l.label, tipFn);
    });
    if (!fit) return;
    glide(v, v.back, was && !wait);
    if (fly) v.legend.forEach((l, i) => {
      const from = v.seats.at[i];
      if (has && pos.at[i]) hop(v.marks[i], from.mark, i * 40);
      if (v.listed) {
        hop(l.mark, from.mark, 0);
        hop(l.label, from.label, 0);
      } else if (pos.at[i]) appear(l.row, T_DATA * 0.7 + i * 40); // 이름은 원판이 제자리에 닿을 때 나타난다: 함께 날아오면 좁은 데서 서로 겹친다
    });
    if (fly && !v.listed) appear(v.axis, T_DATA * 0.5); // 가로축 글은 평면이 넓어진 다음에 제자리에 나타난다
    if (fly) requestAnimationFrame(() => v.marks.forEach((m) => (m.style.transition = '')));
    v.seats = wait ? { u: cx.u, at: v.legend.map((l) => ({ mark: seatOf(l.mark), label: seatOf(l.label) })) } : null;
  }
  const seatOf = (node) => {
    const r = node.getBoundingClientRect();
    return { x: r.left, y: r.top, f: parseFloat(getComputedStyle(node.querySelector('.vz-legend-label') || node).fontSize) || 1 };
  };
  const appear = (node, delay) => node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay, easing: 'ease-out', fill: 'backwards' });
  // 글자 크기가 달라도 앞 자리에서 새 자리로 이어진다
  function hop(node, a, delay) {
    const b = seatOf(node);
    const at = (transform) => ({ transform, transformOrigin: '0 0' });
    node.animate([at(`translate(${a.x - b.x}px, ${a.y - b.y}px) scale(${a.f / b.f})`), at('none')], { duration: T_DATA, delay, easing: EASE, fill: 'backwards' });
  }
  // 원판 곁 이름의 글자: 이름 크기, 또는 한 단계 작은 본문 크기
  function gridSmall(v, on) {
    v.small = on;
    v.wrap.classList.toggle('is-small', on);
    v.inkSig = ''; // 이름표의 폭을 다시 잰다
  }
  // 이름을 평면 옆 목록에 둘지(기다리는 동안, 또는 원판 곁에 다 들어가지 않는 슬라이드) 원판 곁에 둘지 정하고, 목록의 글자 단계를 고른다
  function gridList(v, wait) {
    const sig = `${v.legend.map((l) => l.label.textContent).join('\u0001')}|${cx.H.toFixed(0)}`;
    if (v.chipSig !== sig) { // 이름이나 칸이 바뀌었거나 글꼴이 늦게 왔다: 처음부터 다시 정한다
      v.chipSig = sig;
      v.crowded = false;
      v.listSig = '';
      gridSmall(v, false);
    }
    const listed = wait || v.crowded;
    if (listed !== v.listed || v.fresh) {
      v.listed = listed;
      v.wrap.classList.toggle('is-list', listed);
      for (const l of v.legend) {
        l.row.classList.toggle('vz-grid-chip', !listed);
        l.row.classList.remove('is-off');
        l.row.style.left = l.row.style.top = '';
        if (listed) l.label.style.maxWidth = '';
        (listed ? v.list : v.inner).appendChild(l.row);
      }
      v.inkSig = '';
    }
    v.wrap.classList.toggle('is-wait', wait);
    if (!listed) return;
    v.wrap.classList.toggle('is-stack', cx.W < cx.H * 1.35); // 4:3 화면에서 진행자가 서 있을 때: 목록을 평면 아래에 두 단으로
    const size = `${cx.W.toFixed(0)}|${wait}`;
    if (v.listSig === size) return;
    v.listSig = size;
    const labels = v.legend.map((l) => l.label);
    const fits = (step, lines, wide) => {
      v.list.dataset.step = step;
      v.list.style.setProperty('--lines', String(lines));
      v.list.classList.toggle('is-wide', !!wide);
      return !overflows(v.list) && v.list.scrollWidth <= v.list.clientWidth + 1;
    };
    const reads = (step, lines, wide) => fits(step, lines, wide) && !labels.some(isCut);
    v.wrap.style.removeProperty('--ph');
    // 큰 글자부터: 두 줄 안에 다 읽히면 그 크기로. 안 되면 본문 크기에서 줄 수를, 그다음 목록의 폭을 늘린다. 그래도 넘치면 들어가는 줄까지만 보인다
    if (!['xl', 'lg', 'md'].slice(labels.length > 4 || cx.collect ? 1 : 0).some((step) => reads(step, 2)) && ![[3], [4], [2, 1], [3, 1], [4, 1]].some(([n, wide]) => reads('sm', n, wide))) fits('sm', [4, 3, 2, 1].find((n) => fits('sm', n, true)) || 1, true);
    // 목록에 자리를 내주어 좁아진 평면은 그만큼 낮게: 길쭉한 평면은 좌표로 읽히지 않는다
    const w = v.back.clientWidth / cx.u;
    if (w) v.wrap.style.setProperty('--ph', Math.max(36, w * 1.08).toFixed(1));
  }
  // 원판의 자리(u, 평면 안쪽 기준). 겹치는 원판은 서로 조금 밀어 번호가 모두 보이게 한다
  function gridSpots(v, t, has, max) {
    const fit = cx.fit;
    const W = (fit && v.inner.clientWidth / cx.u) || 1; // 무대가 아니면 정사각형이라 1로 둔다
    const H = (fit && v.inner.clientHeight / cx.u) || 1;
    const gap = fit ? 9 : 0.17;
    const at = v.legend.map((_, i) => (has && t.items[i] ? { x: ((t.items[i].x - 1) / (max - 1)) * W, y: (1 - (t.items[i].y - 1) / (max - 1)) * H } : null));
    const into = (p) => {
      p.x = Math.min(W, Math.max(0, p.x));
      p.y = Math.min(H, Math.max(0, p.y));
    };
    for (let round = 0; round < 10; round++) {
      for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) {
        const a = at[i];
        const b = at[j];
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
        a.x -= dx * push;
        a.y -= dy * push;
        b.x += dx * push;
        b.y += dy * push;
        into(a);
        into(b);
      }
    }
    return { at, W, H };
  }
  // 이름표 놓기: 원판의 오른쪽, 왼쪽, 아래, 위(와 조금 비낀 자리) 가운데 다른 원판·이름표·판 밖과 가장 덜 겹치는 곳.
  // 그래도 가려지거나 남의 원판에 붙는 이름이 있거나, 이름이 평면을 너무 많이 덮으면 true를 돌려준다: 목록으로 옮겨야 한다
  function gridChips(v, pos, W, H) {
    const R = 4.1;
    const edge = 4; // 안쪽 영역 밖으로 판 테두리까지 남은 자리
    // 두 줄로 접힌 이름표는 글만큼만 넓게 한다(원판과 글 사이가 벌어지지 않는다). 무대 단위로 적어 창이 커져도 줄바꿈이 그대로다
    const ink = cx.W.toFixed(0);
    if (ink !== v.inkSig) {
      v.inkSig = ink;
      for (const l of v.legend) l.label.style.maxWidth = '';
      const wide = v.legend.map((l) => Math.ceil(((inkWidth(l.label) + 2) / cx.u) * 10) / 10);
      v.legend.forEach((l, i) => (l.label.style.maxWidth = `calc(var(--u) * ${wide[i]})`));
    }
    const size = v.legend.map((l) => ({ w: l.row.offsetWidth / cx.u, h: l.row.offsetHeight / cx.u }));
    const lap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    const plate = { x: -edge, y: -edge, w: W + edge * 2, h: H + edge * 2 };
    const dots = pos.map((p) => p && { x: p.x - R - 0.2, y: p.y - R - 0.2, w: R * 2 + 0.4, h: R * 2 + 0.4 });
    const box = pos.map(() => null);
    // 이름은 제 원판의 것으로 읽혀야 한다. 가까울수록, 높이가 나란할수록 그 원판의 이름으로 보이고,
    // 글의 왼쪽에 선 원판은 목록의 번호표처럼 읽혀 더 세게 끌어당긴다. 다른 원판도 그만큼 끌어당기면 누구의 이름인지 알 수 없다
    const pull = (p, r) => {
      const gx = Math.max(r.x - p.x, 0, p.x - r.x - r.w);
      const gy = Math.max(r.y - p.y, 0, p.y - r.y - r.h);
      return Math.hypot(gx, gy) + (gx ? Math.abs(p.y - r.y - r.h / 2) * 1.2 : Math.abs(p.x - r.x - r.w / 2) * 0.4) - (p.x < r.x ? 1.5 : 0);
    };
    const unsure = (i, r) => pos.some((p, j) => p && j !== i && pull(p, r) < pull(pos[i], r) + 1);
    const tries = (p, s) => {
      const out = [];
      for (const dy of [0, -3, 3, -5.5, 5.5]) out.push([p.x + R + 0.6, p.y - s.h / 2 + dy, Math.abs(dy)], [p.x - R - 0.6 - s.w, p.y - s.h / 2 + dy, 0.5 + Math.abs(dy)]);
      for (const f of [0.5, 0.2, 0.8, 0, 1]) out.push([p.x - s.w * f, p.y + R + 0.5, 1.5 + Math.abs(f - 0.5) * 4], [p.x - s.w * f, p.y - R - 0.5 - s.h, 2 + Math.abs(f - 0.5) * 4]);
      return out;
    };
    // 두세 번 돌며 서로 비켜 준다
    for (let round = 0; round < 3; round++) pos.forEach((p, i) => {
      if (!p) return;
      const s = size[i];
      let best = null;
      for (const [x, y, cost] of tries(p, s)) {
        const r = { x, y, w: s.w, h: s.h };
        let bad = cost;
        bad += (s.w * s.h - lap(r, plate)) * 6;
        dots.forEach((d, j) => d && j !== i && (bad += lap(r, d) * 8));
        box.forEach((b, j) => b && j !== i && (bad += lap(r, b) * 2));
        if (unsure(i, r)) bad += 60;
        if (!best || bad < best.bad) best = { bad, r };
      }
      box[i] = best.r;
    });
    let area = 0;
    let worst = 0;
    box.forEach((b, i) => {
      if (!b) return;
      v.legend[i].row.style.left = `calc(var(--u) * ${b.x.toFixed(2)})`;
      v.legend[i].row.style.top = `calc(var(--u) * ${b.y.toFixed(2)})`;
      const own = b.w * b.h || 1;
      let lost = own - lap(b, plate);
      dots.forEach((d, j) => d && j !== i && (lost += lap(b, d) * 8)); // 원판에 조금만 가려도 글자 하나가 사라진다
      box.forEach((o, j) => o && j !== i && (lost += lap(b, o)));
      area += own;
      worst = Math.max(worst, lost / own);
    });
    return worst > 0.05 || box.some((b, i) => b && unsure(i, b)) || area > (W + edge * 2) * (H + edge * 2) * 0.24;
  }

  // ===== 이미지에 핀 =====
  function pin(root, slide, t, key) {
    const c = slide.config;
    const v = ensure(root, key + ':' + (c.imageId || ''), () => {
      const layer = el('div', { class: 'vz-pin-layer' });
      const area = el('div', { class: 'vz-pin-area hidden' }, el('span', null, ic('check')));
      // 정답 안내는 그림 아래 가장자리에 건다: 영역 안팎의 그림 속 글(자리 이름 등)을 가리지 않는다
      const note = el('div', { class: 'vz-pin-note hidden' }, ic('check'), el('span'));
      const frame = el('div', { class: 'vz-pin-frame' }, c.imageId ? el('img', { src: '/img/' + c.imageId, alt: '', draggable: 'false' }) : el('div', { class: 'vz-pin-noimg', text: '이미지를 올려 주세요' }), area, layer, note);
      root.append(el('div', { class: 'vz-pin' }, frame));
      return { layer, area, note, frame };
    });
    const wait = idle(t);
    const moved = v.wait && !wait;
    v.wait = wait;
    const pins = !wait && t && t.pins ? t.pins : []; // 답을 모으는 동안에는 그림만 보인다
    v.layer.dataset.n = pins.length >= 100 ? 'many' : pins.length >= 40 ? 'mid' : ''; // 많이 모일수록 작고 옅게: 겹친 자리가 진해 보이고 아래 그림도 읽힌다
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
    v.frame.parentNode.classList.toggle('has-note', !!(a || c.hasCorrect)); // 정답이 있는 그림은 안내가 걸릴 자리를 처음부터 비운다: 공개할 때 그림이 작아지지 않는다
    const was = v.area.classList.contains('hidden');
    v.area.classList.toggle('hidden', !a);
    v.note.classList.toggle('hidden', !a);
    if (a) {
      Object.assign(v.area.style, { left: a.x * 100 + '%', top: a.y * 100 + '%', width: a.w * 100 + '%', height: a.h * 100 + '%' });
      setText(v.note.lastChild, t && t.hit !== undefined ? `정답 영역 · ${num(t.hit)}명이 맞혔어요` : '정답 영역');
      if (was && !v.fresh && !cx.still && v.area.animate) v.area.animate([{ opacity: 0, transform: 'scale(1.08)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: EASE });
    }
    if (cx.fit) glide(v, v.frame, moved);
  }

  // =====================================================================
  // 숫자 맞히기: 평균을 크게, 옆에 중앙값과 가장 많은 답, 공개하면 정답. 아래에 분포
  // 눈금이 적으면(exact) 값마다 막대 하나이고 눈금 글과 정답 줄도 막대의 한가운데에 선다. 많으면 구간(앞은 들고 뒤는 빼는 [from, to))이라 이어진 눈금 위의 제자리에 선다.
  function number(root, slide, t, key) {
    const c = slide.config;
    const unit = c.unit || '';
    const gap = Number(c.step) || 1;
    const val = fineOf(c);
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
      const ok = stat('ok', '');
      ok.node.classList.add('hidden');
      const stats = el('div', { class: 'vz-num-stats' }, mean.node, median.node, mode.node, ok.node);
      const ref = el('div', { class: 'vz-num-ref hidden' }, el('span', { text: '정답' })); // 값은 위의 초록 칸에 있다
      const axis = el('div', { class: 'vz-num-axis' });
      const body = el('div', { class: 'vz-num-body' }, ref, plot); // 정답 줄은 막대 뒤로 지나간다
      const wrap = root.appendChild(el('div', { class: 'vz-num' }, stats, body, axis));
      return { plot, stats, body, ref, axis, mean, median, mode, ok, bars: [], wrap };
    });
    const bins = t && t.bins ? t.bins : [];
    const len = bins.length;
    while (v.bars.length < len) {
      const bar = el('i');
      const cnt = el('em');
      const col = v.plot.appendChild(el('div', { class: 'vz-num-col' }, bar, cnt));
      v.bars.push({ bar, cnt, col });
    }
    const has = !!(t && t.n);
    const revealed = !!t && t.correct !== undefined;
    const answered = revealed || !!c.hasCorrect || (c.correct !== undefined && c.correct !== null && c.correct !== ''); // 정답이 있는 질문: 공개 전부터 그 자리를 비워 둔다
    v.wrap.classList.toggle('has-ok', answered);
    numberSize(v, c, unit, gap, t, answered);
    if (v.fresh && !cx.still) void v.wrap.offsetWidth;
    const max = Math.max(1, ...bins.map((b) => b.count));
    // 막대 한가운데의 자리(0~1)
    const mid = (i) => (i + 0.5) / Math.max(1, len);
    const place = (x) => (t && t.exact ? ((x - c.min) / gap + 0.5) / Math.max(1, len) : clamp01((x - c.min) / (c.max - c.min || 1)));
    numberAxis(v, c, unit, t, bins, gap, mid);
    // 정답으로 센 사람이 그 막대에 얼마나 들어 있나(0~1). 구간 막대에는 맞은 답과 틀린 답이 섞일 수 있다:
    // 통째로 정답 범위 안인 막대는 모두 맞았고, 걸친 막대는 나머지 맞힌 사람 수(t.hit)를 나눠 갖는다
    const share = bins.map(() => 0);
    if (revealed) {
      const lo = t.correct - (t.margin || 0) - 1e-9;
      const hi = t.correct + (t.margin || 0) + 1e-9;
      const first = (b) => c.min + Math.ceil((b.from - c.min) / gap - 1e-6) * gap; // 그 구간에 들어갈 수 있는 가장 작은 답과 가장 큰 답
      const last = (b, i) => (t.exact || i === len - 1 ? b.to : c.min + (Math.ceil((b.to - c.min) / gap - 1e-6) - 1) * gap);
      const edge = [];
      let left = t.hit || 0;
      bins.forEach((b, i) => {
        if (!b.count || last(b, i) < lo || first(b) > hi) return;
        if (first(b) >= lo && last(b, i) <= hi) {
          share[i] = 1;
          left -= b.count;
        } else edge.push(i);
      });
      let pool = edge.reduce((a, i) => a + bins[i].count, 0);
      for (const i of edge) {
        const k = Math.max(0, Math.min(bins[i].count, Math.round((left * bins[i].count) / (pool || 1))));
        share[i] = k / bins[i].count;
        left -= k;
        pool -= bins[i].count;
      }
    }
    const top = Math.max(0, ...bins.map((b) => b.count));
    const tops = bins.filter((b) => top && b.count === top).length;
    let modeAt = tops === 1 ? bins.findIndex((b) => b.count === top) : -1; // 같은 수로 앞선 답이 둘 이상이면 '가장 많은 답'은 없다
    const at = revealed ? (t.exact ? Math.round((t.correct - c.min) / gap) : bins.findIndex((b, i) => t.correct >= b.from - 1e-9 && (t.correct < b.to - 1e-9 || i === len - 1))) : -1;
    // 막대 위의 사람 수: 자리가 되면 모두. 막대가 많거나 이웃끼리 닿으면 정답과 가장 높은 막대만, 그것도 다른 수나 더 높은 옆 막대에 닿지 않을 때만
    const filled = bins.map((b, i) => i).filter((i) => bins[i].count);
    const room = v.plot.clientWidth / Math.max(1, len);
    const cs = v.bars[0] && getComputedStyle(v.bars[0].cnt);
    const wide = cs ? emWidth(people(top), cs.fontFamily) * parseFloat(cs.fontSize) : 0;
    const crowded = filled.length > 12 || filled.some((i, k) => k && (i - filled[k - 1]) * room < wide);
    const blocked = (i) => wide > room && [i - 1, i + 1].some((j) => bins[j] && bins[j].count > bins[i].count);
    const said = new Set();
    for (const i of crowded ? [at, ...filled.filter((i) => bins[i].count === top)] : filled) if (bins[i] && bins[i].count && !blocked(i) && ![...said].some((j) => Math.abs(i - j) * room < wide)) said.add(i);
    v.plot.classList.toggle('is-exact', !!(t && t.exact));
    bins.forEach((b, i) => {
      const r = v.bars[i];
      r.col.style.setProperty('--h', (b.count / max).toFixed(4));
      r.bar.style.setProperty('--ok', Math.round(share[i] * 100) + '%');
      r.bar.classList.toggle('is-none', !b.count);
      r.bar.classList.toggle('is-ok', share[i] > 0);
      r.bar.classList.toggle('is-part', share[i] > 0 && share[i] < 1);
      r.bar.classList.toggle('is-dim', revealed && !share[i]);
      setText(r.cnt, said.has(i) ? people(b.count) : '');
      bindTip(r.col, () => [people(b.count) + (share[i] ? ` · 정답 ${people(Math.round(share[i] * b.count))}` : ''), t.exact ? val(b.from) + unit : rangeOf(b, val) + unit]);
    });
    const put = (s, value, note) => {
      if (value === null || value === undefined) {
        s.b._to = undefined;
        setText(s.b, '–');
      } else setNum(s.b, value, val);
      setText(s.note, note);
    };
    v.mean.node.classList.toggle('is-wait', !has);
    put(v.mean, has ? meanOf(c, t.mean) : null, has ? unit : '');
    setText(v.mean.lab, has ? '평균' : '응답을 기다리고 있어요');
    v.median.node.classList.toggle('hidden', !has);
    if (modeAt >= 0 && bins[modeAt].count === 1 && t.n > 1) modeAt = -1; // 모두 다른 답이면 '가장 많은 답'은 없다
    v.mode.node.classList.toggle('hidden', !has || modeAt < 0);
    if (has) {
      put(v.median, t.median, unit);
      if (modeAt >= 0) {
        const b = bins[modeAt];
        if (t.exact) put(v.mode, b.from, unit);
        else {
          v.mode.b._to = undefined;
          setText(v.mode.b, rangeOf(b, val));
          setText(v.mode.note, unit);
        }
      }
    }
    // 정답 칸: 공개하기 전에도 자리는 잡아 둔다(보이지 않는 빈 칸). 그래야 공개할 때 다른 수와 막대가 움직이지 않는다
    const before = !v.ok.node.classList.contains('hidden') && !v.ok.node.classList.contains('is-held');
    const held = !revealed && answered && cx.fit;
    v.ok.node.classList.toggle('hidden', !revealed && !held);
    v.ok.node.classList.toggle('is-held', held);
    v.ref.classList.toggle('hidden', !revealed);
    v.ok.b._to = undefined;
    const said2 = fineOf({ step: c.step, correct: t && t.correct, margin: t && t.margin }); // 정답은 눈금보다 잘게 적혀 있을 수 있다
    setText(v.ok.b, revealed ? said2(t.correct) : '\u00a0');
    setText(v.ok.note, revealed ? okNote(unit, t.margin ? said2(t.margin) : '') : '\u00a0');
    setText(v.ok.lab, revealed ? `${num(t.hit)}명이 맞혔어요` : '\u00a0');
    if (revealed) {
      const x = place(t.correct);
      v.ref.style.left = x * 100 + '%';
      // 정답 줄이 막대 위의 사람 수를 긋게 되면 그 높이만 비우고 지나간다(두 막대 사이를 지날 때는 양쪽 수 모두). 막대 꼭대기보다 3px 아래부터 비워야 반올림으로 점 하나가 삐져나오지 않는다
      const near = [...said].filter((i) => (Math.abs(x - mid(i)) * v.plot.clientWidth - (emWidth(people(bins[i].count), cs.fontFamily) * parseFloat(cs.fontSize)) / 2) < (cx.fit ? cx.u : 3));
      const cuts = near.map((i) => bins[i].count / max).sort((a, b) => a - b).map((h) => `#000 calc(var(--hh) * ${h.toFixed(4)} - 3px), transparent 0, transparent calc(var(--hh) * ${h.toFixed(4)} + var(--said)), #000 0`);
      v.ref.style.setProperty('--cut', cuts.length ? `linear-gradient(to top, #000 0, ${cuts.join(', ')})` : 'none');
      if (!before && !v.fresh) popIn(v.ok.node);
    }
  }
  const rangeOf = (b, val) => `${val(b.from)}~${val(b.to)}`;
  const okNote = (unit, margin) => `${unit ? unit + ' · ' : ''}정답${margin ? ` ±${margin}` : ''}`;
  const meanOf = (c, x) => (c.max - c.min >= 1000 ? Math.round(x) : x); // 범위가 넓으면 소수점 아래는 뜻이 없다
  // 위에 선 수의 크기: 네 묶음이 한 줄에 서는 가장 큰 크기(--k). 지금 값이 아니라 이 질문에 나올 수 있는 가장 긴 글로 잰다:
  // 답이 하나 올 때마다, 또 정답을 공개할 때 커졌다 작아졌다 하지 않게
  function numberSize(v, c, unit, gap, t, answered) {
    if (!cx.fit) return;
    const bins = (t && t.bins) || [];
    const exact = t ? !!t.exact : (c.max - c.min) / gap <= 20;
    const sig = [c.min, c.max, gap, unit, c.margin, answered, exact, bins.length, cx.total > 99].join('|');
    if (sig === v.sizeSig && sameRoom(v.sizeAt)) return;
    v.sizeSig = sig;
    v.sizeAt = [cx.W, cx.H];
    const fam = getComputedStyle(v.mean.b).fontFamily;
    const val = fineOf(c);
    const bit = val(c.min + .01) === val(c.min) ? .1 : .01; // 평균에 붙을 수 있는 소수점 아래
    const text = getComputedStyle(v.mean.lab).fontFamily;
    const widest = (...list) => list.map((x) => (typeof x === 'number' ? val(x) : x).replace(/\d/g, '0')).sort((a, b) => emWidth(b, fam) - emWidth(a, fam))[0];
    const one = widest(c.min, c.max, c.min + gap, c.max - gap);
    const list = [
      [v.mean, widest(c.min, c.max, meanOf(c, c.min + bit), meanOf(c, c.max - bit)), unit, '평균'],
      [v.median, widest(c.min, c.max, c.min + gap / 2, c.max - gap / 2), unit, '중앙값'],
      [v.mode, exact || !bins.length ? one : widest(...bins.map((b) => rangeOf(b, val))), unit, '가장 많은 답'],
    ];
    // 정답의 오차 범위는 공개해야 오므로 그럴 만한 길이로 미리 잡아 둔다
    if (answered) list.push([v.ok, Number.isInteger(gap) || bit < .1 ? one : one + '0', okNote(unit, widest(val(c.margin || 0), one.slice(1))), `${cx.total > 99 ? '000' : '00'}명이 맞혔어요`]);
    const px = (n, prop) => parseFloat(getComputedStyle(n)[prop]) || 0;
    const width = v.stats.clientWidth;
    v.ok.node.classList.toggle('hidden', !answered); // 크기를 재려면 그려져 있어야 한다
    // 글은 본문 크기까지만 작아진다(tight). 그래도 수가 글만큼 작아져야 하면 '가장 많은 답'을 뺀다: 그것은 아래 막대에 그대로 보인다.
    // 질문 창을 열어 더 좁아진 4:3 화면에서는 중앙값까지 빼고 평균과 정답만 크게 둔다
    for (const [tight, slim] of [[false, 0], [true, 0], [true, 1], [true, 2]]) {
      v.stats.style.setProperty('--k', '1');
      v.stats.classList.toggle('is-tight', tight);
      v.stats.classList.toggle('no-mode', slim > 0);
      v.stats.classList.toggle('no-mid', slim > 1);
      const shown = list.filter(([x]) => !(slim > 0 && x === v.mode) && !(slim > 1 && x === v.median));
      let nums = 0;
      let rest = px(v.stats, 'columnGap') * (shown.length - 1) + 2;
      for (const [s, value, note, label] of shown) {
        nums += emWidth(value, fam) * px(s.b, 'fontSize');
        rest += px(s.node, 'columnGap') + px(s.node, 'paddingLeft') + px(s.node, 'paddingRight') + 2 * px(s.node, 'borderLeftWidth')
          + Math.max(emWidth(note, text) * px(s.note, 'fontSize'), emWidth(label, text) * px(s.lab, 'fontSize'));
      }
      const k = (width - rest) / (nums || 1);
      const least = (1.35 * px(v.median.lab, 'fontSize')) / (11 * cx.u); // 수가 곁의 글보다 늘 크게 보이는 가장 작은 배율
      v.stats.style.setProperty('--k', Math.max(.35, Math.min(1, k)).toFixed(3));
      if (k >= (tight ? least : .8)) break;
    }
  }
  // 눈금 글: 막대마다 값이 하나이고 자리가 되면 모두, 아니면 처음과 끝, 그리고 한가운데가 실제 눈금일 때만 가운데까지
  function numberAxis(v, c, unit, t, bins, gap, mid) {
    const len = bins.length;
    const exact = !!(t && t.exact && len);
    const u = cx.u || 1;
    const W = v.axis.clientWidth / u;
    const cs = getComputedStyle(v.axis);
    const em = parseFloat(cs.fontSize) / u;
    const sig = [c.min, c.max, gap, unit, len, exact, em.toFixed(1)].join('|');
    if (sig === v.axisSig && Math.abs(v.axisW - W) < .6) return;
    v.axisSig = sig;
    v.axisW = W;
    const wide = (text) => emWidth(text, cs.fontFamily) * em;
    const half = (c.min + c.max) / 2;
    const val = fineOf(c);
    const apart = cx.fit ? Math.max(1.5, em * .55) : 5;
    const fits = (list) => list.every(([text, x], i) => !i || Math.min(x * W - wide(text) / 2, W - wide(text)) - Math.max(list[i - 1][1] * W + wide(list[i - 1][0]) / 2, wide(list[i - 1][0])) >= apart);
    // 막대마다 눈금 글을 쓴다. 자리가 모자라면 단위는 양 끝에만, 그다음은 수만(단위는 평균 옆에 있다), 그래도 모자라면 처음·가운데·끝만 적는다
    let marks = exact ? [() => unit, (i) => (i && i < len - 1 ? '' : unit), () => ''].map((tail) => bins.map((b, i) => [val(b.from) + tail(i), mid(i)])).find(fits) : null;
    if (!marks) {
      marks = [[val(c.min) + unit, exact ? mid(0) : 0]];
      if (exact ? len % 2 && len > 2 : Math.abs((half - c.min) / gap - Math.round((half - c.min) / gap)) < 1e-6) marks.push([val(half) + unit, 0.5]);
      marks.push([val(c.max) + unit, exact ? mid(len - 1) : 1]);
    }
    clear(v.axis);
    for (const [text, x] of marks) {
      const w = wide(text) / 2;
      const end = x * W - w < 0 ? 'is-start' : x * W + w > W ? 'is-end' : ''; // 양 끝의 글은 그림의 끝에 맞춰 선다(밖으로 나가지 않는다)
      v.axis.append(el('span', { text, class: end, style: end ? null : { left: (x * 100).toFixed(2) + '%' } }));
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
          el('span', { class: 'vz-tile-n', text: String(i + 1) }), el('span', { class: 'vz-tile-t', text: name }), el('span', { class: 'vz-tile-cnt' }, cnt, '명'));
        return { tile, cnt, name, badge: null };
      });
      const grid = el('div', { class: 'vz-tiles', data: { n: String(opts.length) } }, list.map((x) => x.tile));
      const wrap = root.appendChild(el('div', { class: 'vz-quiz' }, reveal, grid));
      return { list, grid, reveal, lock, wrap, shown: false, stepSig: '' };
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
    const full = cx.fit ? quizHeight(root) : 0;
    if (cx.fit) tileStep(v, opts, full);
    root._tileBox = { u: cx.u, W: cx.W, full };
    root._fitTiles = () => {
      if (!v.grid.isConnected || !root._tileBox.full) return;
      const keep = cx;
      cx = Object.assign({}, cx, root._tileBox);
      v.stepSig = '';
      tileStep(v, v.list.map((x) => x.tile.querySelector('.vz-tile-t').textContent), root._tileBox.full);
      cx = keep;
    };
  }
  // 퀴즈 화면의 온 높이(u): 차트 칸에 지금 떠 있는 시간 줄과 맞힌 사람 줄을 더한다. 시작 전에도, 푸는 중에도, 정답을 보일 때도 같은 값이다
  function quizHeight(root) {
    const slide = root.closest('.st-slide');
    let px = root.clientHeight;
    // 축소판에는 위의 작은 줄과 아랫줄이 없어 그만큼 칸이 높다: 빼고 재야 무대와 같은 글자 크기와 칸 수로 선다
    if (!slide && !root.parentNode.querySelector(':scope > .cv-eyebrow')) px -= 8.8 * cx.u;
    for (const row of slide ? slide.querySelectorAll(':scope > .st-clockwrap, :scope > .st-winners') : []) {
      if (!row.offsetHeight) continue;
      const cs = getComputedStyle(row);
      px += row.offsetHeight + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
    }
    return px / cx.u;
  }
  // 퀴즈 타일의 글자 단계와 칸 수는 한 문제가 함께 쓴다. 타일이 가장 낮아지는 장면(정답 공개: 위에 'N명이 맞혔어요', 아래에 맞힌 사람 줄)에 맞춰 고르므로
  // 장면이 바뀌거나 새로 고쳐도 글자 크기와 줄바꿈이 그대로다. 큰 글자부터 입혀 보고, 네 줄 안에 낱말이 쪼개지지 않고 위아래 틈을 두고 들어가는 첫 단계를 쓴다.
  const TILE_STEPS = ['h1', 'q', 'm', 'h', 'l', 'label', 'body'];
  const TILE_COLS = { 1: [1], 2: [2, 1], 3: [3, 1], 4: [2, 1], 5: [3, 2], 6: [3, 2] };
  function tileStep(v, names, full) {
    const g = v.grid;
    const sig = names.join('\u0001') + '|' + cx.W.toFixed(0);
    if (v.stepSig === sig && Math.abs(full - v.full) < 1) return;
    v.stepSig = sig;
    v.full = full;
    const texts = v.list.map((x) => x.tile.querySelector('.vz-tile-t'));
    const fam = getComputedStyle(g).fontFamily;
    const lines = (t) => t.scrollHeight / parseFloat(getComputedStyle(t).lineHeight);
    // air: 여러 줄 글의 위와 아래에 남길 틈(u). strict: 낱말 가운데서 줄이 바뀌면 안 된다
    const ok = (air, strict) => texts.every((t) => {
      const n = lines(t);
      if (n > 4.4 || t.scrollHeight > t.parentNode.clientHeight - cx.u * (n > 1.5 ? air * 2 : 0.8) || t.scrollWidth > t.clientWidth + 1) return false;
      return !strict || Math.max(...t.textContent.split(/\s+/).map((w) => emWidth(w, fam))) * parseFloat(getComputedStyle(t).fontSize) <= t.clientWidth;
    });
    // 글자의 하한이 걸리는 좁은 무대(4:3에서 질문 창을 연 때): 'N명이 맞혔어요'가 두 줄로는 그 칸에 들어가지 않으므로 늘 한 줄로 쓴다
    const flat = parseFloat(getComputedStyle(v.lock.lastChild).fontSize) * 2.5 > cx.u * 13;
    const wear = (id, c, tight) => {
      const low = tight || flat;
      g.dataset.step = id;
      g.dataset.cols = String(c);
      g.style.setProperty('--rows', String(Math.ceil(names.length / c)));
      v.wrap.classList.toggle('is-low', low); // 세 줄부터, 그리고 글이 빽빽하면 'N명이 맞혔어요' 줄과 틈을 조금씩 줄여 타일에 준다
      g.style.height = `calc(var(--u) * ${Math.max(20, full - (low ? 19.6 : 23.6)).toFixed(1)})`;
    };
    const pick = (steps, air, strict) => steps.some((id) => (TILE_COLS[names.length] || [3, 2]).some((c) => {
      const rows = Math.ceil(names.length / c);
      return (rows > 2 ? [true] : id === 'label' || id === 'body' ? [false, true] : [false]).some((low) => {
        wear(id, c, low);
        return ok(low && c > 1 ? Math.min(air, 1) : air, strict); // 두 칸 세 줄: 한 보기만 두 줄이 되어도 글자를 줄이지 않게 틈을 조금 덜 둔다
      });
    }));
    const big = TILE_STEPS.slice(Math.max(...names.map((x) => x.length)) > 5 ? 1 : 0);
    const dense = names.length > 4 && names.every((x) => x.length > 60); // 보기 대여섯 개가 모두 아주 길 때만 본문보다 한 단계 작은 글자를 쓴다
    g.classList.add('is-measure');
    if (pick(big, 1.5, true)) {
      // 짧은 보기('고객 수')는 두 줄로 갈라 놓지 않는다: 한 단계 작은 글자나 다른 칸 수에서 모두 한 줄로 서면 그쪽을 쓴다
      const split = () => texts.some((t) => t.textContent.length <= 8 && lines(t) > 1.5);
      const { step, cols } = g.dataset;
      const low = v.wrap.classList.contains('is-low');
      if (split()) {
        const next = TILE_STEPS[TILE_STEPS.indexOf(step) + 1] || step;
        const more = (TILE_COLS[names.length] || []).filter((c) => String(c) !== cols);
        const mends = [...more.filter((c) => c > 1).map((c) => [step, c]), [next, Number(cols)], ...more.map((c) => [step, c]), ...more.map((c) => [next, c])];
        if (!mends.some(([id, c]) => {
          wear(id, c, names.length / c > 2);
          return ok(1.5, true) && !split();
        })) wear(step, Number(cols), low);
      }
    } else if (!(dense && pick(['small'], 1, true)) && !pick(big, 1.5, false) && !pick(['body'], 0.4, true)) pick(['body', 'small'], 0.4, false);
    g.classList.remove('is-measure');
    g.style.height = '';
  }
  // 편집 화면이 타일 글을 그 자리에서 고친 뒤 부른다: 무대와 같은 글자 단계를 다시 고른다
  const fitTiles = (root) => root && root._fitTiles && root._fitTiles();

  // ===== 보기 목록(결과를 보이기 전): 퀴즈는 타일, 그 밖에는 기다리는 모습(번호가 든 큰 네모와 이름) =====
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
    const all = rowsIn || [];
    if (o.final) return podium(root, all, key + ':final');
    const list = all.length && all[0].score > 0 ? all : []; // 아무도 점수를 얻지 못했으면 순위가 없다(다섯 사람을 나란히 1위로 세우지 않는다)
    const v = ensure(root, key + ':board', () => ({ wrap: root.appendChild(el('div', { class: 'vz-board' })), map: new Map(), timers: [], busy: false, live: [] }));
    const wrap = v.wrap;
    // 무대에서는 다섯 줄을 보여 주고, 높은 칸(4:3)에서만 더 보여 준다. 칸이 조금 낮으면(시간 줄이 접히는 중이면) 사람을 빼지 않고 줄 높이를 줄인다
    const need = (n) => (n > 3 ? 15.6 + (n - 1) * 11.8 : 18.6 + (n - 1) * 15); // n줄의 높이(u)
    const room = (H) => [10, 9, 8, 7, 6].find((n) => need(n) + 2 <= H) || [5, 4].find((n) => need(n) * 0.86 <= H) || 3;
    const shown = list.slice(0, cx.fit ? room(cx.H || 70) : list.length);
    wrap.style.setProperty('--k', (cx.fit && cx.H ? Math.max(0.6, Math.min(1, cx.H / need(shown.length))) : 1).toFixed(3));
    const firsts = shown.filter((r) => r.rank === 1 && r.score > 0).length;
    wrap.classList.toggle('is-tied', firsts > 1);
    wrap.dataset.n = cx.fit && shown.length <= 3 ? 'few' : '';
    wrap.classList.toggle('is-slim', cx.solo && !cx.fit && root.clientWidth < 420);
    wrap.classList.toggle('has-long', cx.fit && shown.some((r) => r.name.length > 9)); // 긴 이름은 줄임표로 자르지 않고 표를 넓힌다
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
        const ava = avatar(r.avatar, 'vz-bava');
        const name = el('span', { class: 'vz-bname', text: r.name });
        const node = el('div', { class: 'vz-brow' }, rank, ava, name, move, gain, score);
        row = { node, name, rank, score, move, gain, ava, face: r.avatar };
        v.map.set(r.name, row);
        wrap.appendChild(node);
        made.push(row);
      } else if (row.face !== r.avatar && row.ava) { // 보는 사이에 캐릭터를 바꾼 사람
        const ava = avatar(r.avatar, 'vz-bava');
        row.ava.replaceWith(ava);
        row.ava = ava;
        row.face = r.avatar;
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
    // 직전 순위(was)는 서버가 모든 사람을 놓고 매겨 준다. 여기 보이는 몇 줄만으로는 알 수 없다(29위였던 사람이 1위로 올라온다)
    v.hadPrev = shown.some((r) => r.was !== undefined);
    const before = v.hadPrev ? shown.map((r, i) => ({ r, i })).sort((a, b) => a.r.was - b.r.was || a.i - b.i) : [];
    v.startAt = new Map(before.map((p, k) => [p.r.name, k])); // 보이는 줄끼리의 처음 자리
    setEmpty(wrap, !list.length, all.length ? '아직 점수를 얻은 사람이 없어요' : '아직 점수가 없어요');
    // 질문 목록을 열어 표가 좁아져 이름이 잘리면 "+924"(그 사람의 휴대폰에도 있다)가 이름에 자리를 내준다
    wrap.classList.remove('is-tight');
    if (cx.fit) {
      const family = getComputedStyle(wrap).fontFamily;
      const big = shown.length > 3 && !shown.some((r) => r.name.length > 9) ? 1.36 : 1; // 1위의 이름은 굵고, 긴 이름이 없으면 더 크다
      wrap.classList.toggle('is-tight', v.live.some((row) => row.name.clientWidth > 0
        && emWidth(row.r.name, family) * parseFloat(getComputedStyle(row.node).fontSize) * (row.r.rank === 1 ? big : 0.97) > row.name.clientWidth));
    }
    if (v.busy) return undefined; // 등장하는 중이면 그 연출이 끝날 때 최신 자료로 마무리된다
    if (v.fresh && !cx.still && v.live.length) {
      // 1) 직전 순위와 직전 점수로 선다  2) 아래 줄부터 새 자리로 옮겨 가며 점수가 구른다  3) 마지막에 1위가 금빛이 된다
      v.busy = true;
      wrap.classList.add('is-pre');
      const n = v.live.length;
      v.live.forEach((row, i) => {
        const r = row.r;
        const at = v.hadPrev ? v.startAt.get(r.name) : i;
        row.node.style.order = at;
        row.score._num = v.hadPrev ? r.score - (r.gain || 0) : 0;
        setRank(row.rank, !v.hadPrev ? rankOf(r) : row.score._num > 0 ? r.was : NO_RANK);
        row.node.classList.toggle('is-top', at === 0);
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
  const NO_RANK = '–'; // 아직 점수가 없는 사람에게는 순위가 없다: 그 사람의 휴대폰도 그렇게 말한다
  const rankOf = (r) => (r.score > 0 ? r.rank : NO_RANK);
  const setRank = (node, n) => {
    setText(node, String(n));
    node.style.setProperty('--d', String(n).length); // 자릿수: 두세 자리도 같은 칸에 한 줄로 들어간다
  };
  function boardSettle(v, withFirst) {
    v.live.forEach((row, i) => {
      const r = row.r;
      row.node.style.order = i;
      setRank(row.rank, rankOf(r));
      const first = (x) => !!x && x.r.rank === 1 && x.r.score > 0; // 점수도 시간도 같으면 1위가 둘일 수 있다: 둘 다 금빛이다
      row.node.classList.toggle('is-first', withFirst && first(row));
      row.node.classList.toggle('is-second', withFirst && !first(row) && first(v.live[i - 1])); // 금빛 줄 바로 아래에는 가는 줄을 긋지 않는다
      row.node.classList.toggle('is-top', i === 0);
      const moved = v.hadPrev && r.score > 0 ? r.was - r.rank : 0;
      row.move.className = 'vz-bmove' + (moved > 0 ? ' is-up' : '');
      clear(row.move);
      if (moved) row.move.append(ic(moved > 0 ? 'arrowUp' : 'arrowDown'), String(Math.abs(moved)));
      setText(row.gain, r.gain !== undefined ? '+' + num(r.gain) : '');
    });
  }

  // 색종이. 씨앗이 같으면 늘 같은 자리: 다시 그려도 튀지 않는다. 가운데(시상대)는 비운다.
  // keep: 글이 있는 자리를 비운다(빈 하늘에만 날린다). {l: 왼쪽 띠가 시작하는 높이 %, r: 오른쪽 띠 가운데 rx% 오른쪽이 시작하는 높이 %, rx, rs: 오른쪽 띠가 시작하는 자리 %, end: 사라지는 높이 %}
  function confettiField(count, seed, keep) {
    let s = seed || 11;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const k = keep || {};
    const layer = el('div', { class: 'vz-confetti', 'aria-hidden': 'true' });
    for (let i = 0; i < count; i++) {
      const side = i % 2;
      const x = side ? (k.rs || 62) + rnd() * (100 - (k.rs || 62)) : rnd() * (k.rs ? 100 - k.rs : 20);
      const floor = side ? (k.r && x > (k.rx || 0) ? k.r : 0) : k.l || 0; // 이 높이 위로는 글이 있다(0 = 화면 위 바깥에서부터 난다)
      const top = floor ? Math.round(floor + rnd() * 14) : 0; // 조각마다 조금씩 다른 높이에서 나타난다(한 줄로 서지 않게)
      const y = floor ? floor + rnd() * (78 - floor) : side ? rnd() * 72 : 28 + rnd() * 50;
      const shape = i % 3;
      const piece = el('i', { class: i % 5 === 0 ? 'is-drift' : '', style: {
        '--x': x.toFixed(1) + '%', '--y': y.toFixed(1) + '%', '--y0': top ? top + '%' : null, '--y1': k.end ? k.end + '%' : null, '--c': C(i % 7), '--s': (1.3 + rnd() * 1.3).toFixed(2), '--ar': shape === 0 ? '.42' : '1', '--br': shape === 1 ? '50%' : '22%',
        '--rot': Math.round(rnd() * 180) + 'deg', '--dx': (rnd() * 8 - 4).toFixed(1), '--dur': (i % 5 === 0 ? 7 + rnd() * 5 : 2.2 + rnd() * 1.4).toFixed(2) + 's', '--dl': (i % 5 === 0 ? rnd() * 6 : rnd() * 1.3).toFixed(2) + 's',
      } });
      layer.appendChild(piece);
    }
    return layer;
  }

  // 시상대의 빈 하늘: 왼쪽 위에는 제목과 안내 글이, 오른쪽 위에는 참여 코드와 QR이 있다. 색종이는 그 아래, 2위와 3위의 바깥쪽에서만 난다(이름과 점수를 가리지 않는다).
  const SKY = { l: 38, r: 24, rx: 70, rs: 84, end: 90 };
  // 시상대: 점수를 얻은 사람만 오른다. 3위 → 2위 → 1위 순서로 블록이 솟고, 캐릭터가 내려앉고, 왕관이 마지막에 떨어진다.
  // 서 있는 사이에 누가 이름이나 캐릭터를 바꾸면 그 사람 것만 고친다: 시상식을 처음부터 다시 하지 않는다
  function podium(root, list, key) {
    const five = list.slice(0, 5);
    const sig = key + '|' + five.map((r) => `${r.score}:${r.rank}`).join('|');
    const v = ensure(root, sig, () => {
      const top = list.slice(0, 3);
      const people = []; // 자리마다 이름과 캐릭터를 그리는 함수. 순서는 순위 그대로
      const person = (i, name, makeFace, onFace) => {
        let pic = null;
        people[i] = (r) => {
          setText(name, r.name);
          if (pic && pic._code === r.avatar) return;
          const next = makeFace(r.avatar) || el('i');
          next._code = r.avatar;
          if (pic) pic.replaceWith(next);
          pic = next;
          if (onFace) onFace(r.avatar);
        };
        people[i](list[i]);
        return pic;
      };
      const seat = (place, delay) => {
        const r = top[place - 1];
        const on = !!r && r.score > 0;
        const rank = on ? Math.min(place, r.rank || place) : place; // 공동 순위는 높이도 색도 같은 자리에 선다
        const node = el('div', { class: `vz-podium-seat p${rank}` + (on ? '' : ' is-vacant'), style: { '--d': delay + 'ms' } });
        if (on) {
          const name = el('div', { class: 'vz-podium-name' });
          const pic = person(place - 1, name, (code) => face(code, 'vz-podium-ava'), (code) => g.Avatars && node.style.setProperty('--own', g.Avatars.bg(code))); // 제 색 원판을 뒤에 깐다: 흰 캐릭터도 종이 위에서 윤곽이 선다
          node.append(el('div', { class: 'vz-podium-who' }, rank === 1 && LP.crown ? LP.crown() : null, pic, name, el('div', { class: 'vz-podium-score', text: num(r.score) + '점' })));
        }
        node.append(el('div', { class: 'vz-podium-block' }, el('b', { text: String(rank) })));
        return node;
      };
      const anyone = top.some((r) => r.score > 0);
      const pod = el('div', { class: 'vz-podium' + (top[1] && top[1].rank === 1 ? ' is-tied' : '') }, seat(2, 900), seat(1, 1800), seat(3, 0));
      const rest = list.slice(3, 5).filter((r) => r.score > 0);
      const runners = el('div', { class: 'vz-runners' }, rest.map((r, i) => {
        const name = el('span');
        const pic = person(3 + i, name, (code) => avatar(code));
        return el('div', { class: 'vz-runner' }, el('em', { text: `${r.rank}위` }), pic, name, el('b', { text: num(r.score) + '점' }));
      }));
      const wrap = el('div', { class: 'vz-final' }, anyone ? null : el('div', { class: 'vz-podium-note', text: '이번에는 점수를 얻은 사람이 없어요' }), pod, runners);
      root.appendChild(wrap);
      const st = { wrap, pod, anyone, people };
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
    v.people.forEach((draw, i) => draw(five[i]));
    // 칸이 낮으면 통째로 줄인다. 칸이 넘침을 허락하면(overflow: visible) 위쪽 빈 하늘을 조금 빌린다.
    if (cx.fit) {
      const u = unitOf(v.wrap);
      const H = v.pod.clientHeight / u;
      // 두 줄이 된 이름만큼 더 높다. 1위 이름은 옆 블록 위의 빈자리까지 넓게 쓴다
      const names = [...v.pod.querySelectorAll('.vz-podium-name')];
      const tied = v.pod.classList.contains('is-tied'); // 공동 1위: 글자 크기도 얼굴 높이도 나란해야 같은 순위로 보인다
      const long = (n) => emWidth(n.textContent, getComputedStyle(n).fontFamily) > 8.6;
      const over = (n) => n.scrollHeight > n.clientHeight * 1.25; // 글꼴의 위아래 여분(몇 px)은 넘친 것이 아니다
      v.pod.classList.remove('has-two');
      for (const n of names) {
        n.style.removeProperty('--fit');
        n.classList.remove('is-long');
        n.classList.add('is-words'); // 줄은 띄어쓰기에서 나눈다
      }
      // 긴 이름과, 두 줄에 들지 않는 이름은 한 단계 작게 쓴다. 공동 1위는 모두 같은 크기로 쓴다
      const firsts = names.filter((n) => n.closest('.p1'));
      const small = names.filter((n) => long(n) || over(n));
      for (const n of tied && small.some((x) => firsts.includes(x)) ? [...new Set([...firsts, ...small])] : small) n.classList.add('is-long');
      // 그래도 세 줄이면 글자 사이에서도 나눈다. 그것으로도 모자란 이름은 두 줄에 들 때까지 줄인다: 이름의 앞이나 뒤가 잘리지 않는다
      for (const n of names) if (over(n)) n.classList.remove('is-words');
      let fit = 1;
      while (fit > 0.6 && names.some(over)) {
        fit -= 0.08;
        for (const n of names) if (over(n) || (tied && firsts.includes(n))) n.style.setProperty('--fit', fit.toFixed(2));
      }
      const extra = Math.max(0, ...names.map((n) => (n.offsetHeight > parseFloat(getComputedStyle(n).lineHeight) * 1.5 ? (n.closest('.p1') ? 5.2 : 0) : 0)));
      v.pod.classList.toggle('has-two', tied && extra > 0);
      const need = 84 + extra;
      if (H > 0) {
        // 공동 1위면 왼쪽 자리도 높다. 왼쪽 위에는 제목이 있으므로 하늘을 빌리지 않고 칸 안에 딱 맞춘다(이름과 점수 16.4u는 줄지 않는다)
        const loose = getComputedStyle(root).overflowY === 'visible';
        const k = Math.max(0.45, Math.min(1, tied ? (H - 16.4 - extra * 1.35) / 65.6 : (H + (loose ? Math.min(26, Math.max(0, need - H)) : 0)) / need));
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
        st.cap2 = el('div', { class: 'vz-qcap', text: '다음 질문' });
        st.more = el('div', { class: 'vz-qmore hidden' });
        st.listBox = wrap.appendChild(el('div', { class: 'vz-qlist' }, st.cap2, st.more));
      }
      return st;
    });
    const hl = o.highlight;
    const sorted = [...(list || [])].sort((a, b) => (b.id === hl) - (a.id === hl) || (a.status === 'answered') - (b.status === 'answered') || b.votes - a.votes || a.at - b.at);
    const shown = feat ? sorted.slice(0, 4) : sorted;
    const fresh = v.fresh;
    v.wrap.style.setProperty('--vn', String(Math.max(2, ...shown.map((q) => num(q.votes).length)))); // 공감 수의 자릿수: 알약의 폭이 같아야 질문들의 왼쪽이 나란하다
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
        setText(v.cap1, !first ? '' : first.id === hl ? '지금 답하는 질문' : first.status === 'answered' ? '답한 질문' : first.votes ? '공감이 가장 많은 질문' : '먼저 올라온 질문');
        v.featBox.classList.toggle('hidden', !first);
        v.listBox.classList.toggle('hidden', shown.length < 2);
        v.wrap.classList.toggle('is-single', shown.length === 1);
        const rest = sorted.length - shown.length;
        v.more.classList.toggle('hidden', rest <= 0);
        setText(v.more, rest > 0 ? `질문이 ${num(rest)}개 더 있어요` : '');
      }
    }, { duration: 420 });
    setEmpty(v.wrap, !sorted.length, o.closed ? '질문은 여기까지 받을게요' : o.empty || '질문이 올라오면 여기에 나타나요');
    if (!feat) return;
    v.wrap.classList.toggle('is-feat', !!sorted.length);
    if (!sorted.length) {
      // 빈 화면은 초대하는 자리다: 진행 캐릭터가 크게 서서 무엇을 하면 되는지 말한다
      const note = v.wrap.querySelector(':scope > .vz-empty');
      if (!note.querySelector('b')) note.insertBefore(el('b'), note.lastChild);
      setText(note.querySelector('b'), o.closed ? '올라온 질문이 없어요' : '궁금한 점을 휴대폰으로 보내 주세요');
      return;
    }
    const sig = shown.map((q) => q.text + q.status).join('\u0001') + `|${sorted.length > shown.length}|${cx.W.toFixed(0)}x${cx.H.toFixed(0)}`;
    if (sig === v.sizeSig) return;
    v.sizeSig = sig;
    const max = v.wrap.clientHeight - cx.u * 2.6; // 위아래 숨과 그림자
    for (const s of ['a', 'b', 'c', 'd', 'e']) {
      v.featBox.dataset.size = s;
      if (v.featBox.offsetHeight <= max) break;
    }
    for (const s of ['c', 'd']) {
      v.listBox.dataset.size = s;
      if (v.listBox.offsetHeight <= max) break;
    }
  }

  // =====================================================================
  // 내용 슬라이드
  // =====================================================================
  const OWN_TITLE = ['heading', 'quote', 'number', 'join'];
  // 제목을 차트가 직접 그리는 슬라이드인가(그러면 부르는 쪽은 위에 질문을 따로 쓰지 않는다)
  const ownsTitle = (slide) => !!slide && slide.type === 'content' && OWN_TITLE.includes((slide.config || {}).layout);
  // 참여 안내 슬라이드. j = {url, code}: 발표 화면과 리모컨이 넘긴다. 없으면 견본이다(편집 캔버스, 슬라이드 목록, 표지): 어디서나 같은 그림이 나온다
  function joinBlock(j) {
    const real = !!(j && j.code);
    const host = location.host.split('.').flatMap((w, i, all) => [el('span', { text: w + (i < all.length - 1 ? '.' : '') }), el('wbr')]);
    return el('div', { class: 'st-joinblock' }, el('div', { class: 'qr' }, LP.qrSvg(real ? j.url : location.origin + '/', { margin: 0 })),
      el('div', { class: 'st-joinblock-txt' }, el('b', { text: '휴대폰 카메라로 QR을 찍어 주세요' }), el('p', { text: '또는 이 주소에서 코드를 넣어 주세요' }), el('p', { class: 'host' }, host), el('p', { class: 'code', text: LP.fmtCode(real ? j.code : '123456') })));
  }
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
          el('div', { class: 'vz-ct-main' }, el('ul', null, lines.map((x, i) => el('li', null, el('i', { class: 'vz-key' + (i > 8 ? ' is-two' : ''), text: String(i + 1), style: { '--c': C(i) } }), el('span', { text: x.replace(/^[-•·*]\s*/, '') }))))), side);
      } else if (layout === 'image') {
        body = el('div', { class: 'vz-ct ct-image' }, img || el('div', { class: 'vz-pin-noimg', text: '이미지를 올려 주세요' }), c.body ? el('p', { class: 'vz-ct-cap', text: c.body }) : null);
      } else if (layout === 'quote') {
        const text = c.body || slide.question || '';
        body = el('div', { class: 'vz-ct ct-quote' }, el('blockquote', { class: text.length > 120 ? 'sz-x' : sizeTier(text, 34, 64), text }), c.author ? el('cite', { text: '— ' + c.author }) : null);
      } else if (layout === 'number') {
        body = el('div', { class: 'vz-ct ct-number' }, el('b', { class: sizeTier(c.big || '0', 5, 9), text: c.big || '0' }), c.body ? el('p', { class: 'vz-lead', text: c.body }) : null);
      } else if (layout === 'join') {
        body = el('div', { class: 'vz-ct ct-join' }, joinBlock(o && o.join));
      } else {
        body = el('div', { class: 'vz-ct ct-paragraph' }, el('div', { class: 'vz-ct-main' }, c.body ? el('p', { class: 'vz-lead', text: c.body }) : null), side);
      }
      root.appendChild(body);
      if (!cx.still && body.animate) body.animate([{ opacity: 0, transform: 'translateY(calc(var(--u) * 1.5))' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: EASE });
      return { body, lines: lines.length };
    });
    // 목록과 문단: 줄 수에 맞는 크기부터 입혀 보고, 칸에 들어가는 첫 단계를 쓴다
    if (cx.fit && (layout === 'bullets' || layout === 'paragraph')) {
      const steps = layout === 'paragraph' ? ['b', 'c', 'd'] : v.lines <= 3 ? ['a', 'b', 'c', 'd'] : v.lines <= 4 ? ['b', 'c', 'd'] : ['c', 'k', 'd'];
      pickStep(v, v.body, steps, '', () => []);
    }
    fitScale(root, v.body);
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
        // 열 명이 100점씩: 모두 1,000점이라야 비율과 한 사람 평균이 맞는다
        const raw = opts.map((_, i) => 120 + rnd() * 260 - i * 20);
        const all = raw.reduce((a, b) => a + b, 0) || 1;
        const sums = raw.map((x) => Math.round((Math.max(0, x) / all) * 1000));
        const total = sums.reduce((a, b) => a + b, 0);
        return { n: 10, sums, total, order: opts.map((_, i) => i).sort((a, b) => sums[b] - sums[a]), avg: sums.map((x) => Math.round(x / 10)) };
      }
      case 'grid':
        return { n: 9, max: 10, items: (c.items || []).map((_, i) => ({ x: 2 + ((i * 53) % 70) / 10, y: 2.5 + ((i * 31 + 40) % 65) / 10 })) };
      case 'pin':
        return { n: 12, pins: Array.from({ length: 12 }, () => [0.2 + rnd() * 0.6, 0.2 + rnd() * 0.6]) };
      case 'number': {
        // 서버와 같은 셈: 눈금이 21개까지면 값마다 막대 하나, 더 많으면 스무 구간
        const step = Number(c.step) || 1;
        const steps = Math.max(2, Math.round((c.max - c.min) / step) + 1);
        const exact = steps <= 21;
        const k = exact ? steps : 20;
        const w = exact ? step : (c.max - c.min) / k;
        // 정답을 정해 둔 질문이면 그 둘레에, 아니면 범위의 6할쯤에 모인다. 평균과 중앙값은 그 막대에서 센다
        const right = c.correct === null || c.correct === undefined || c.correct === '' ? NaN : (Number(c.correct) - c.min) / w - (exact ? 0 : 0.5);
        const peak = Number.isFinite(right) ? Math.max(0, Math.min(k - 1, right)) + 0.6 : k * 0.6;
        const bins = Array.from({ length: k }, (_, i) => ({ from: c.min + i * w, to: c.min + (exact ? i : i + 1) * w, count: Math.max(0, Math.round(7 - Math.abs(i - peak) * (exact ? 24 / k : 1.6) + rnd() * 2)) }));
        const n = bins.reduce((a, b) => a + b.count, 0) || 1;
        const val = (b) => (exact ? b.from : c.min + Math.round((((b.from + b.to) / 2) - c.min) / step) * step);
        let seen = 0;
        return { n, bins, exact, mean: Math.round((bins.reduce((a, b) => a + val(b) * b.count, 0) / n) * 100) / 100, median: val(bins.find((b) => (seen += b.count) * 2 >= n) || bins[0]) };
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
      case 'open': {
        const liked = t.items.some((x) => x.votes > 0);
        return make(['응답', liked ? '공감' : '', ''], t.items.map((x) => [x.text, liked ? x.votes || 0 : '', x.hidden ? '숨김' : '']));
      }
      case 'scale': return make(['항목', '평균', ...Array.from({ length: c.max }, (_, k) => `${k + 1}점`)], c.items.map((name, i) => [name, t.items[i].avg, ...t.items[i].dist]));
      case 'ranking': return make(['순위', '보기', '점수', '1위로 고른 수'], t.order.map((opt) => [rankIn(t.score, opt), c.options[opt], t.score[opt], t.firsts[opt]]));
      case 'points': return make(['보기', '받은 점수', '비율', '1인 평균'], t.order.map((opt) => [c.options[opt], t.sums[opt], pct(t.sums[opt], t.total) + '%', t.avg[opt]]));
      case 'grid': return make(['항목', c.xLabel || '가로축', c.yLabel || '세로축'], c.items.map((name, i) => [name, t.items[i].x, t.items[i].y]));
      case 'number': return make([t.exact ? '값' : '구간', '응답 수'], t.bins.map((b) => [t.exact ? b.from : rangeOf(b, fineOf(c)), b.count]));
      case 'pin': return make(['핀 수', c.correct ? '정답 영역 안' : ''], [[t.n, c.correct ? t.hit : '']]);
      default: return null;
    }
  }

  g.Viz = { draw, board, qna, stars, options, sample, table, fitTiles, pct, num, fineOf, ownsTitle, hideTip, lockup, confetti: confettiField };
})(window);
