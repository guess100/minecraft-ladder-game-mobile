'use strict';
// 결과 시각화. 같은 슬라이드에서는 요소를 재사용해 값이 바뀔 때 부드럽게 움직인다.
// 색 규칙: 막대는 한 가지 색(--series), 전체 대비 비율(도넛·파이)은 정해진 순서의 범주색(--c1..--c8),
//          정답·오답은 상태색 + 표시(✓)로 함께 알린다. 글자는 항상 글자색을 쓴다.
(function (g) {
  const { el, put, clear, icon } = g.LP;
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const num = (n) => (Number.isInteger(n) ? n.toLocaleString() : (Math.round(n * 10) / 10).toLocaleString());
  const CAT = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c8)'];
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs, ...kids) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v);
    for (const kid of kids.flat()) if (kid) e.append(kid);
    return e;
  };

  function ensure(root, key, build) {
    if (root.dataset.vkey !== key || !root._v) {
      clear(root);
      root.dataset.vkey = key;
      root._v = build();
    }
    return root._v;
  }

  // ----- 마우스를 올리면 뜨는 값 (값을 크게, 이름은 작게) -----
  let tipEl = null;
  function bindTip(node, get) {
    node._tip = get;
    if (node._tipBound) return;
    node._tipBound = true;
    node.tabIndex = 0;
    const show = (x, y) => {
      const d = node._tip && node._tip();
      if (!d) return;
      if (!tipEl) tipEl = document.body.appendChild(el('div', { class: 'vz-tip', role: 'tooltip' }));
      clear(tipEl).append(el('b', { text: d[0] }), el('span', { text: d[1] }));
      tipEl.classList.add('on');
      const w = tipEl.offsetWidth;
      tipEl.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, x - w / 2)) + 'px';
      tipEl.style.top = Math.max(8, y - tipEl.offsetHeight - 14) + 'px';
    };
    const hide = () => tipEl && tipEl.classList.remove('on');
    node.addEventListener('pointermove', (e) => show(e.clientX, e.clientY));
    node.addEventListener('pointerleave', hide);
    node.addEventListener('focus', () => {
      const r = node.getBoundingClientRect();
      show(r.left + r.width / 2, r.top);
    });
    node.addEventListener('blur', hide);
  }
  const people = (n) => `${num(n)}명`;
  const emptyNote = (text) => el('div', { class: 'vz-empty', text });
  function setEmpty(host, isEmpty, text) {
    const cur = host.querySelector(':scope > .vz-empty');
    if (isEmpty && !cur) host.appendChild(emptyNote(text));
    else if (!isEmpty && cur) cur.remove();
  }

  // ===== 객관식: 세로 막대 =====
  function columns(root, slide, t, key, o) {
    const opts = slide.config.options;
    const v = ensure(root, key, () => {
      const cols = opts.map((name) => {
        const val = el('div', { class: 'vz-col-val' });
        const bar = el('div', { class: 'vz-col-bar' });
        const mark = el('span', { class: 'vz-mark' }, icon('check', 16));
        const slot = el('div', { class: 'vz-col' }, val, bar);
        const label = el('div', { class: 'vz-col-label' }, mark, el('span', { text: name }));
        return { slot, bar, val, label, name };
      });
      const wrap = el('div', { class: 'vz-cols' }, el('div', { class: 'vz-cols-plot' }, cols.map((c) => c.slot)), el('div', { class: 'vz-cols-labels' }, cols.map((c) => c.label)));
      wrap.style.maxWidth = opts.length * 11 + 'em'; // 보기가 적을 때 막대가 너무 멀리 떨어지지 않게
      root.append(wrap);
      return cols;
    });
    const counts = t ? t.counts : opts.map(() => 0);
    const max = Math.max(1, ...counts);
    const n = t ? t.n : 0;
    const correct = o.correct;
    v.forEach((c, i) => {
      const k = counts[i] || 0;
      c.bar.style.height = `calc((100% - 2em) * ${k / max})`;
      c.val.textContent = o.percent ? pct(k, n) + '%' : num(k);
      const ok = correct && correct.includes(i);
      c.slot.classList.toggle('is-ok', !!ok);
      c.label.classList.toggle('is-ok', !!ok);
      c.slot.classList.toggle('is-dim', !!correct && !ok);
      c.label.classList.toggle('is-dim', !!correct && !ok);
      bindTip(c.slot, () => [o.percent ? people(k) : pct(k, n) + '%', c.name + (ok ? ' · 정답' : '')]);
    });
  }

  let compactNow = false; // 작은 화면(휴대폰, 리모컨)용으로 그리는 중인지
  let fitNow = false; // 높이가 정해진 칸(발표 화면, 편집 미리보기)에 맞춰 글자 크기를 조절할지
  // 내용의 자연스러운 높이를 재서, 칸을 넘지 않는 선에서 가장 크게(최대 max배) 보이도록 글자 크기를 정한다.
  // 항목이 적으면 커지고 많으면 작아진다. 크기는 모두 em 단위라 글자 크기만 바꾸면 전체가 함께 변한다.
  function fitTo(root, wrap, max, min, wraps) {
    wrap.style.fontSize = '';
    if (!fitNow || !wrap.isConnected) return;
    const H = root.clientHeight - 8;
    if (H < 40) return;
    const lo = min || 0.6;
    // 옆으로 흘러 줄이 바뀌는 배치(카드, 말풍선, 캐릭터)는 글자를 키우면 줄 수도 늘어나 높이가 제곱으로 변한다.
    const pow = wraps ? 0.5 : 1;
    const keep = [wrap.style.minHeight, wrap.style.height];
    wrap.style.minHeight = '0';
    wrap.style.height = 'auto';
    const at = (k) => {
      wrap.style.fontSize = k + 'em';
      return wrap.offsetHeight;
    };
    let k = 1;
    let h = at(1);
    for (let i = 0; i < 3 && h > 0; i++) {
      const next = Math.min(max, Math.max(lo, k * Math.pow(H / h, pow) * 0.97));
      if (Math.abs(next - k) < 0.02) break;
      k = next;
      h = at(k);
      if (h <= H && k >= max) break;
    }
    for (let i = 0; i < 3 && h > H && k > lo; i++) {
      k = Math.max(lo, k * Math.pow(H / h, pow) * 0.96);
      h = at(k);
    }
    wrap.style.minHeight = keep[0];
    wrap.style.height = keep[1];
  }
  // ===== 가로 막대(긴 보기, 순위, 100점, 입력형 퀴즈 답) =====
  // items: [{id, label, value(막대 길이 기준), text(끝에 쓰는 숫자), tip:[값,이름], rank, ok, dim}]
  function rows(root, key, items, o) {
    const v = ensure(root, key, () => ({ wrap: root.appendChild(el('div', { class: 'vz-rows' + (o && o.ranked ? ' ranked' : '') })), map: new Map() }));
    const max = Math.max(1e-9, ...items.map((x) => x.value));
    const seen = new Set();
    v.wrap.classList.toggle('dense', items.length > 6);
    v.wrap.dataset.n = compactNow ? '' : items.length <= 3 ? 'xs' : items.length <= 5 ? 's' : ''; // 항목이 적으면 크게 그린다
    items.forEach((it, pos) => {
      seen.add(it.id);
      let r = v.map.get(it.id);
      if (!r) {
        const rank = el('span', { class: 'vz-rank' });
        const mark = el('span', { class: 'vz-mark' }, icon('check', 16));
        const label = el('div', { class: 'vz-row-label' }, rank, mark, el('span', { text: it.label }));
        const bar = el('div', { class: 'vz-row-bar' });
        const val = el('div', { class: 'vz-row-val' });
        const row = el('div', { class: 'vz-row' }, label, el('div', { class: 'vz-row-track' }, bar, val));
        r = { row, bar, val, rank };
        v.map.set(it.id, r);
        v.wrap.appendChild(r.row);
      }
      r.row.style.order = pos;
      r.rank.textContent = it.rank === undefined ? '' : it.rank;
      r.rank.classList.toggle('hidden', it.rank === undefined);
      r.bar.style.width = `calc((100% - 4.6em) * ${Math.max(0, it.value) / max})`;
      r.val.textContent = it.text;
      r.row.classList.toggle('is-ok', !!it.ok);
      r.row.classList.toggle('is-dim', !!it.dim);
      bindTip(r.row, () => it.tip);
    });
    for (const [id, r] of v.map) {
      if (!seen.has(id)) {
        r.row.remove();
        v.map.delete(id);
      }
    }
    setEmpty(v.wrap, !items.length, (o && o.empty) || '응답이 들어오면 여기에 나타납니다.');
    fitTo(root, v.wrap, 1.7);
  }
  function choiceRows(root, slide, t, key, o) {
    const opts = slide.config.options;
    const counts = t ? t.counts : opts.map(() => 0);
    const n = t ? t.n : 0;
    rows(root, key, opts.map((name, i) => {
      const ok = o.correct && o.correct.includes(i);
      return { id: i, label: name, value: counts[i] || 0, text: o.percent ? pct(counts[i], n) + '%' : num(counts[i] || 0), tip: [o.percent ? people(counts[i] || 0) : pct(counts[i], n) + '%', name + (ok ? ' · 정답' : '')], ok, dim: !!o.correct && !ok };
    }), {});
  }

  // ===== 객관식: 도넛·파이 (전체에서 차지하는 비율) =====
  function donut(root, slide, t, key, o) {
    const opts = slide.config.options;
    const pie = slide.config.layout === 'pie';
    const R = pie ? 21 : 36;
    const W = pie ? 42 : 15;
    const C = 2 * Math.PI * R;
    const v = ensure(root, key, () => {
      const segs = opts.map((name, i) => svg('circle', { cx: 50, cy: 50, r: R, fill: 'none', stroke: CAT[i % 8], 'stroke-width': W, class: 'vz-seg', transform: 'rotate(-90 50 50)', 'stroke-dasharray': `0 ${C}` }));
      const total = el('div', { class: 'vz-donut-total' });
      const chart = el('div', { class: 'vz-donut-chart' + (pie ? ' pie' : '') }, svg('svg', { viewBox: '0 0 100 100' }, svg('circle', { cx: 50, cy: 50, r: R, fill: 'none', stroke: 'var(--stage-track)', 'stroke-width': W }), segs), pie ? null : total);
      const legend = opts.map((name, i) => {
        const val = el('b');
        const mark = el('span', { class: 'vz-mark' }, icon('check', 16));
        const row = el('div', { class: 'vz-legend-row' }, el('i', { style: { background: CAT[i % 8] } }), el('span', { class: 'grow' }, mark, name), val);
        return { row, val, name };
      });
      root.append(el('div', { class: 'vz-donut' }, chart, el('div', { class: 'vz-legend' }, legend.map((l) => l.row))));
      return { segs, legend, total };
    });
    const counts = t ? t.counts : opts.map(() => 0);
    const sum = counts.reduce((a, b) => a + b, 0);
    const gap = sum && counts.filter((k) => k > 0).length > 1 ? 0.9 : 0; // 조각 사이 틈(배경색)
    let at = 0;
    v.segs.forEach((seg, i) => {
      const len = sum ? (counts[i] / sum) * C : 0;
      seg.setAttribute('stroke-dasharray', `${Math.max(0, len - gap)} ${C}`);
      seg.setAttribute('stroke-dashoffset', -at);
      at += len;
      const ok = o.correct && o.correct.includes(i);
      seg.classList.toggle('is-dim', !!o.correct && !ok);
      const l = v.legend[i];
      l.val.textContent = pct(counts[i], sum) + '%';
      l.row.classList.toggle('is-ok', !!ok);
      l.row.classList.toggle('is-dim', !!o.correct && !ok);
      const tipFn = () => [people(counts[i] || 0), l.name + (ok ? ' · 정답' : '')];
      bindTip(seg, tipFn);
      bindTip(l.row, tipFn);
    });
    if (!pie) clear(v.total).append(el('b', { text: num(t ? t.n : 0) }), el('span', { text: '명 응답' }));
  }

  // ===== 객관식: 점 (한 표가 점 하나) =====
  function dots(root, slide, t, key, o) {
    const opts = slide.config.options;
    const v = ensure(root, key, () => {
      const note = el('div', { class: 'vz-dots-note' });
      const cols = opts.map((name) => {
        const val = el('div', { class: 'vz-col-val' });
        const pile = el('div', { class: 'vz-pile' });
        const mark = el('span', { class: 'vz-mark' }, icon('check', 16));
        const label = el('div', { class: 'vz-col-label' }, mark, el('span', { text: name }));
        return { col: el('div', { class: 'vz-dotcol' }, val, pile, label), pile, val, label, name };
      });
      root.append(el('div', { class: 'vz-dots' }, el('div', { class: 'vz-dots-plot' }, cols.map((c) => c.col)), note));
      return { cols, note };
    });
    const counts = t ? t.counts : opts.map(() => 0);
    const n = t ? t.n : 0;
    const unit = Math.max(1, Math.ceil(Math.max(0, ...counts) / 50)); // 점이 너무 많아지면 점 하나가 여러 명
    v.note.textContent = unit > 1 ? `점 하나 = ${unit}명` : '';
    v.cols.forEach((c, i) => {
      const k = counts[i] || 0;
      const want = Math.ceil(k / unit);
      while (c.pile.children.length < want) c.pile.appendChild(el('i'));
      while (c.pile.children.length > want) c.pile.lastChild.remove();
      c.val.textContent = o.percent ? pct(k, n) + '%' : num(k);
      const ok = o.correct && o.correct.includes(i);
      c.col.classList.toggle('is-ok', !!ok);
      c.col.classList.toggle('is-dim', !!o.correct && !ok);
      bindTip(c.col, () => [o.percent ? people(k) : pct(k, n) + '%', c.name + (ok ? ' · 정답' : '')]);
    });
  }

  function choice(root, slide, t, key, o) {
    const c = slide.config;
    const corr = (t && t.correct) || c.correct;
    const opt = { percent: !!c.percent, correct: o.reveal && corr && corr.length ? corr : null };
    const layout = c.layout || 'bars';
    const n = c.options.length;
    // 도넛·파이는 전체에서 차지하는 비율을 보는 그림이므로 항상 백분율을 쓴다.
    if ((layout === 'donut' || layout === 'pie') && n <= 8) return donut(root, slide, t, key + ':' + layout, opt);
    if (layout === 'dots') return dots(root, slide, t, key + ':dots', opt);
    const longest = Math.max(0, ...c.options.map((x) => x.length));
    if (n <= 6 && longest <= 14 && !o.compact) return columns(root, slide, t, key + ':cols', opt);
    return choiceRows(root, slide, t, key + ':rows', opt);
  }

  // ===== 워드클라우드: 큰 단어부터 나선을 따라 겹치지 않는 자리를 찾는다 =====
  let measureCtx = null;
  function textWidth(text, size) {
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    measureCtx.font = `800 ${size}px ${getComputedStyle(document.body).fontFamily}`;
    return measureCtx.measureText(text).width;
  }
  function hashOf(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(h);
  }
  function layoutCloud(words, W, H) {
    if (!words.length) return [];
    const maxC = words[0].count;
    const minC = words[words.length - 1].count;
    let big = Math.min(H * 0.3, W * 0.17, 170);
    for (let attempt = 0; attempt < 7; attempt++) {
      const small = Math.max(14, big * 0.24);
      const placed = [];
      let ok = true;
      for (const w of words) {
        const k = maxC === minC ? 0.55 : (w.count - minC) / (maxC - minC);
        const size = Math.round(small + (big - small) * Math.pow(k, 0.7));
        const bw = textWidth(w.word, size) + size * 0.55;
        const bh = size * 1.18;
        let found = null;
        const seed = hashOf(w.word) % 360;
        for (let i = 0; i < 1100 && !found; i++) {
          const a = (seed * Math.PI) / 180 + i * 0.33;
          const r = 2.2 * Math.sqrt(i) * (Math.min(W, H) / 64);
          const x = W / 2 + r * Math.cos(a) * Math.min(2.2, W / Math.max(H, 1)) * 0.6 - bw / 2;
          const y = H / 2 + r * Math.sin(a) * 0.6 - bh / 2;
          if (x < 2 || y < 2 || x + bw > W - 2 || y + bh > H - 2) continue;
          if (!placed.some((p) => x < p.x + p.w && x + bw > p.x && y < p.y + p.h && y + bh > p.y)) found = { x, y };
        }
        if (!found) {
          ok = false;
          break;
        }
        placed.push({ word: w.word, count: w.count, x: found.x, y: found.y, w: bw, h: bh, size, tier: k >= 0.75 ? 0 : k >= 0.4 ? 1 : k >= 0.15 ? 2 : 3 });
      }
      if (ok) return placed;
      big *= 0.82;
    }
    return [];
  }
  function cloud(root, slide, t, key, o) {
    const v = ensure(root, key, () => ({ box: root.appendChild(el('div', { class: 'vz-cloud' })), map: new Map() }));
    const words = t ? t.words.filter((w) => !w.hidden) : [];
    const W = v.box.clientWidth || 800;
    const H = v.box.clientHeight || 360;
    const placed = layoutCloud(words, W, H);
    const seen = new Set();
    for (const p of placed) {
      seen.add(p.word);
      let span = v.map.get(p.word);
      if (!span) {
        span = el('span', { class: 'vz-word new', text: p.word });
        span.style.transform = `translate(${W / 2}px, ${H / 2}px)`;
        span.style.fontSize = '10px';
        v.box.appendChild(span);
        v.map.set(p.word, span);
        void span.offsetWidth; // 처음 위치를 적용한 뒤 움직이게 한다
        span.classList.remove('new');
      }
      span.dataset.tier = p.tier;
      span.style.fontSize = p.size + 'px';
      span.style.transform = `translate(${Math.round(p.x + p.size * 0.27)}px, ${Math.round(p.y + p.size * 0.09)}px)`;
      bindTip(span, () => [`${num(p.count)}회`, p.word]);
      if (o.onWord) o.onWord(span, p.word);
    }
    for (const [w, span] of v.map) {
      if (!seen.has(w)) {
        span.remove();
        v.map.delete(w);
      }
    }
    setEmpty(v.box, !placed.length, '단어가 들어오면 여기에 나타납니다.');
  }

  // ===== 주관식 =====
  function open(root, slide, t, key, o) {
    const layout = slide.config.layout || 'grid';
    const items = t ? t.items : [];
    if (layout === 'spotlight' && !o.compact) return spotlight(root, items, key + ':spot', o);
    const v = ensure(root, key + ':' + layout, () => ({ grid: root.appendChild(el('div', { class: 'vz-open ' + (layout === 'bubbles' ? 'bubbles' : 'grid') })), map: new Map() }));
    const seen = new Set();
    const voted = !!(t && t.voted);
    const topVotes = voted ? Math.max(0, ...items.map((x) => x.votes || 0)) : 0;
    v.grid.classList.toggle('voted', voted);
    // 응답이 적을 때는 크게, 많아지면 촘촘하게
    v.grid.classList.toggle('few', !o.compact && items.length <= 4);
    items.forEach((it, i) => {
      seen.add(it.id);
      let card = v.map.get(it.id);
      if (!card) {
        card = el('div', { class: 'vz-card' }, el('span'), el('b', { class: 'vz-cvotes hidden' }));
        v.map.set(it.id, card);
        v.grid.insertBefore(card, v.grid.children[i] || null);
      }
      if (card.firstChild.textContent !== it.text) card.firstChild.textContent = it.text;
      card.classList.toggle('is-hidden', !!it.hidden);
      // 공감 투표를 시작했으면 공감 수를 붙이고, 많이 받은 순서로 놓는다.
      card.style.order = i;
      const badge = card.lastChild;
      badge.classList.toggle('hidden', !voted);
      if (voted) {
        if (!badge.firstChild) badge.append(icon('heart', 15), el('span'));
        const n = String(it.votes || 0);
        if (badge.lastChild.textContent !== n) badge.lastChild.textContent = n;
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
    setEmpty(v.grid, !items.length, '응답이 들어오면 여기에 나타납니다.');
    fitTo(root, v.grid, 1.9, 0.9, true); // 응답이 많으면 더 줄이지 않고 스크롤한다(새 응답이 위에 온다)
  }
  // 하나씩 크게 보기. 새 응답이 오면 맨 앞으로 따라간다.
  function spotlight(root, items, key, o) {
    const v = ensure(root, key, () => {
      const text = el('div', { class: 'vz-spot-text' });
      const count = el('div', { class: 'vz-spot-count' });
      const st = { at: 0, ids: [] };
      const go = (d) => {
        st.at = Math.max(0, Math.min(st.ids.length - 1, st.at + d));
        st.render();
      };
      const prev = el('button', { class: 'vz-spot-nav', 'aria-label': '이전 응답', onclick: () => go(1) }, icon('left', 28));
      const next = el('button', { class: 'vz-spot-nav', 'aria-label': '다음 응답', onclick: () => go(-1) }, icon('right', 28));
      root.append(el('div', { class: 'vz-spot' }, prev, el('div', { class: 'vz-spot-body' }, text, count), next));
      st.text = text;
      st.count = count;
      st.prev = prev;
      st.next = next;
      root._spotStep = go;
      return st;
    });
    const ids = items.map((x) => x.id);
    const curId = v.ids[v.at];
    const follow = v.at === 0;
    v.ids = ids;
    v.items = items;
    v.at = follow ? 0 : Math.max(0, ids.indexOf(curId));
    v.render = () => {
      const it = v.items[v.at];
      v.text.textContent = it ? it.text : '응답이 들어오면 여기에 나타납니다.';
      v.text.classList.toggle('vz-empty-text', !it);
      v.count.textContent = it ? `${v.items.length - v.at} / ${v.items.length}${it.votes !== undefined ? ` · 공감 ${it.votes}` : ''}` : '';
      v.prev.disabled = v.at >= v.items.length - 1;
      v.next.disabled = v.at <= 0;
      if (it && o.onItem) o.onItem(v.text, it);
    };
    v.render();
  }

  // ===== 척도 =====
  function scale(root, slide, t, key, o) {
    const c = slide.config;
    if (c.layout === 'spider' && c.items.length >= 3 && !o.compact) return spider(root, slide, t, key + ':spider');
    const v = ensure(root, key, () => {
      const rowsEl = c.items.map((name) => {
        const hist = el('div', { class: 'vz-hist' }, Array.from({ length: c.max }, () => el('i')));
        const dot = el('div', { class: 'vz-dot' });
        const avg = el('div', { class: 'vz-avg' });
        const row = el('div', { class: 'vz-srow' }, el('div', { class: 'vz-slabel', text: name }), el('div', { class: 'vz-sbox' }, hist, el('div', { class: 'vz-axis' }, dot)), avg);
        return { row, hist, dot, avg, name };
      });
      root.append(el('div', { class: 'vz-scale', data: { n: o.compact ? '' : c.items.length <= 3 ? 'xs' : c.items.length <= 5 ? 's' : '' } }, rowsEl.map((r) => r.row),
        el('div', { class: 'vz-srow vz-ends' }, el('div'), el('div', { class: 'vz-ends-in' }, el('span', { text: `1${c.minLabel ? ' · ' + c.minLabel : ''}` }), el('span', { text: `${c.maxLabel ? c.maxLabel + ' · ' : ''}${c.max}` })), el('div'))));
      return rowsEl;
    });
    v.forEach((r, i) => {
      const it = t && t.items[i] ? t.items[i] : { avg: 0, dist: [] };
      const max = Math.max(1, ...it.dist);
      [...r.hist.children].forEach((bar, k) => (bar.style.height = ((it.dist[k] || 0) / max) * 100 + '%'));
      r.dot.style.left = (it.avg ? ((it.avg - 1) / (c.max - 1)) * 100 : 50) + '%';
      r.dot.classList.toggle('off', !it.avg);
      r.avg.textContent = it.avg ? it.avg.toFixed(1) : '–';
      bindTip(r.row, () => [it.avg ? it.avg.toFixed(2) + '점' : '응답 없음', `${r.name} · ${it.dist.map((d, k) => `${k + 1}점 ${d}명`).join(', ')}`]);
    });
    if (v[0]) fitTo(root, v[0].row.parentNode, 1.5);
  }
  function spider(root, slide, t, key) {
    const c = slide.config;
    const n = c.items.length;
    const CX = 150, CY = 130, R = 92;
    const pt = (i, val) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      const r = (R * Math.max(0, val - 1)) / (c.max - 1);
      return [CX + r * Math.cos(a), CY + r * Math.sin(a)];
    };
    const v = ensure(root, key, () => {
      const rings = Array.from({ length: c.max }, (_, k) => svg('polygon', { points: c.items.map((_, i) => pt(i, k + 1).join(',')).join(' '), class: 'vz-ring' + (k === c.max - 1 ? ' outer' : '') }));
      const spokes = c.items.map((_, i) => svg('line', { x1: CX, y1: CY, x2: pt(i, c.max)[0], y2: pt(i, c.max)[1], class: 'vz-ring' }));
      const area = svg('polygon', { class: 'vz-spider-area' });
      const marks = c.items.map(() => svg('circle', { r: 4.2, class: 'vz-spider-dot' }));
      const labels = c.items.map((name, i) => {
        const [x, y] = pt(i, c.max + (c.max - 1) * 0.2);
        const anchor = Math.abs(x - CX) < 8 ? 'middle' : x > CX ? 'start' : 'end';
        const val = svg('tspan', { class: 'vz-spider-val', dx: 5 });
        const text = svg('text', { x, y: y + 4, 'text-anchor': anchor, class: 'vz-spider-label' });
        text.append(name.length > 12 ? name.slice(0, 11) + '…' : name, val);
        return { text, val, name };
      });
      root.append(el('div', { class: 'vz-spider' }, svg('svg', { viewBox: '0 0 300 260' }, rings, spokes, area, marks, labels.map((l) => l.text))));
      return { area, marks, labels };
    });
    const avgs = c.items.map((_, i) => (t && t.items[i] ? t.items[i].avg : 0));
    v.area.setAttribute('points', avgs.map((a, i) => pt(i, a || 1).join(',')).join(' '));
    v.area.classList.toggle('off', !(t && t.n));
    avgs.forEach((a, i) => {
      const [x, y] = pt(i, a || 1);
      v.marks[i].setAttribute('cx', x);
      v.marks[i].setAttribute('cy', y);
      v.marks[i].classList.toggle('off', !a);
      v.labels[i].val.textContent = a ? a.toFixed(1) : '';
      bindTip(v.marks[i], () => [a ? a.toFixed(2) + '점' : '응답 없음', v.labels[i].name]);
    });
  }

  function ranking(root, slide, t, key) {
    const opts = slide.config.options;
    const has = t && t.n;
    const order = has ? t.order : opts.map((_, i) => i);
    rows(root, key, order.map((opt, pos) => ({
      id: opt, label: opts[opt], rank: has ? pos + 1 : '–', value: has ? t.score[opt] : 0, text: has ? num(t.score[opt]) + '점' : '',
      tip: [has ? `${pos + 1}위` : '–', `${opts[opt]}${has ? ` · 1위로 고른 사람 ${t.firsts[opt]}명` : ''}`],
    })), { ranked: true });
  }
  function points(root, slide, t, key) {
    const opts = slide.config.options;
    const has = t && t.n;
    const order = has ? t.order : opts.map((_, i) => i);
    rows(root, key, order.map((opt) => ({
      id: opt, label: opts[opt], value: has ? t.sums[opt] : 0, text: has ? pct(t.sums[opt], t.total) + '%' : '0%',
      tip: [has ? num(t.sums[opt]) + '점' : '0점', `${opts[opt]}${has ? ` · 1인 평균 ${t.avg[opt]}점` : ''}`],
    })), {});
  }
  function typed(root, slide, t, key) {
    const list = t ? t.answers : [];
    rows(root, key, list.map((a, i) => ({ id: a.text + i, label: a.text, value: a.count, text: num(a.count), ok: a.ok, dim: !a.ok, tip: [people(a.count), a.text + (a.ok ? ' · 정답' : '')] })), { empty: '아직 답이 없습니다.' });
  }

  // ===== 2x2 매트릭스: 항목마다 번호가 붙은 점. 이름은 옆의 목록에서 찾는다 =====
  function grid(root, slide, t, key) {
    const c = slide.config;
    const v = ensure(root, key, () => {
      const plot = el('div', { class: 'vz-grid-plot' }, el('i', { class: 'vx' }), el('i', { class: 'vy' }));
      const marks = c.items.map((name, i) => plot.appendChild(el('b', { class: 'vz-grid-dot off', text: String(i + 1) })));
      const legend = c.items.map((name, i) => {
        const val = el('span', { class: 'vz-grid-xy' });
        return { row: el('div', { class: 'vz-legend-row' }, el('b', { class: 'vz-grid-num', text: String(i + 1) }), el('span', { class: 'grow', text: name }), val), val, name };
      });
      root.append(el('div', { class: 'vz-grid' },
        el('div', { class: 'vz-grid-wrap' },
          el('div', { class: 'vz-grid-y' }, el('span', { text: c.yHigh || '높음' }), el('b', { text: c.yLabel || '세로축' }), el('span', { text: c.yLow || '낮음' })), plot, el('div'),
          el('div', { class: 'vz-grid-x' }, el('span', { text: c.xLow || '낮음' }), el('b', { text: c.xLabel || '가로축' }), el('span', { text: c.xHigh || '높음' }))),
        el('div', { class: 'vz-legend' }, legend.map((l) => l.row))));
      return { marks, legend };
    });
    const max = (t && t.max) || 10;
    c.items.forEach((_, i) => {
      const p = t && t.n ? t.items[i] : null;
      const m = v.marks[i];
      m.classList.toggle('off', !p);
      if (p) {
        m.style.left = ((p.x - 1) / (max - 1)) * 100 + '%';
        m.style.top = (1 - (p.y - 1) / (max - 1)) * 100 + '%';
      }
      v.legend[i].val.textContent = p ? `${p.x.toFixed(1)}, ${p.y.toFixed(1)}` : '';
      bindTip(m, () => [p ? `${p.x.toFixed(1)} · ${p.y.toFixed(1)}` : '–', `${v.legend[i].name} (${c.xLabel || '가로'} · ${c.yLabel || '세로'})`]);
    });
  }

  // ===== 이미지에 핀 =====
  function pin(root, slide, t, key) {
    const c = slide.config;
    const v = ensure(root, key, () => {
      const layer = el('div', { class: 'vz-pin-layer' });
      const area = el('div', { class: 'vz-pin-area hidden' }, el('span'));
      const frame = el('div', { class: 'vz-pin-frame' }, c.imageId ? el('img', { src: '/img/' + c.imageId, alt: '', draggable: 'false' }) : el('div', { class: 'vz-pin-noimg', text: '이미지를 올려 주세요' }), area, layer);
      root.append(el('div', { class: 'vz-pin' }, frame));
      return { layer, area };
    });
    const pins = t ? t.pins : [];
    while (v.layer.children.length < pins.length) v.layer.appendChild(el('i'));
    while (v.layer.children.length > pins.length) v.layer.lastChild.remove();
    pins.forEach((p, i) => {
      v.layer.children[i].style.left = p[0] * 100 + '%';
      v.layer.children[i].style.top = p[1] * 100 + '%';
    });
    const a = (t && t.correct) || c.correct;
    v.area.classList.toggle('hidden', !a);
    if (a) {
      Object.assign(v.area.style, { left: a.x * 100 + '%', top: a.y * 100 + '%', width: a.w * 100 + '%', height: a.h * 100 + '%' });
      v.area.firstChild.textContent = t && t.hit !== undefined ? `정답 영역 · ${num(t.hit)}명 적중` : '정답 영역';
    }
  }

  // ===== 숫자 맞히기: 분포 막대 =====
  function number(root, slide, t, key) {
    const c = slide.config;
    const unit = c.unit || '';
    const v = ensure(root, key, () => {
      const plot = el('div', { class: 'vz-num-plot' });
      const stats = el('div', { class: 'vz-num-stats' });
      const ref = el('div', { class: 'vz-num-ref hidden' }, el('span'));
      const axis = el('div', { class: 'vz-num-axis' }, el('span', { text: num(c.min) + unit }), el('span', { text: num((c.min + c.max) / 2) + unit }), el('span', { text: num(c.max) + unit }));
      root.append(el('div', { class: 'vz-num' }, stats, el('div', { class: 'vz-num-body' }, plot, ref), axis));
      return { plot, stats, ref, bars: [] };
    });
    const bins = t ? t.bins : [];
    while (v.bars.length < bins.length) {
      const bar = el('i');
      v.bars.push(bar);
      v.plot.appendChild(el('div', { class: 'vz-num-col' }, bar));
    }
    const max = Math.max(1, ...bins.map((b) => b.count));
    const revealed = t && t.correct !== undefined;
    bins.forEach((b, i) => {
      const bar = v.bars[i];
      bar.style.height = (b.count / max) * 100 + '%';
      const mid = (b.from + b.to) / 2;
      bar.classList.toggle('is-ok', !!revealed && Math.abs(mid - t.correct) <= (t.margin || 0) + (b.to - b.from) / 2 + 1e-9);
      bar.classList.toggle('is-dim', !!revealed && !bar.classList.contains('is-ok'));
      bindTip(bar.parentNode, () => [people(b.count), t.exact ? num(b.from) + unit : `${num(b.from)}~${num(b.to)}${unit}`]);
    });
    clear(v.stats);
    if (t && t.n) {
      v.stats.append(el('div', { class: 'vz-stat' }, el('b', { text: num(t.mean) + unit }), el('span', { text: '평균' })), el('div', { class: 'vz-stat' }, el('b', { text: num(t.median) + unit }), el('span', { text: '중앙값' })));
      if (revealed) v.stats.append(el('div', { class: 'vz-stat ok' }, el('b', null, icon('check', 18), num(t.correct) + unit), el('span', { text: `정답${t.margin ? ` (±${num(t.margin)})` : ''} · ${num(t.hit)}명 적중` })));
    } else v.stats.append(el('div', { class: 'vz-stat' }, el('b', { text: '–' }), el('span', { text: '응답을 기다리는 중' })));
    v.ref.classList.toggle('hidden', !revealed);
    if (revealed) {
      v.ref.style.left = ((t.correct - c.min) / (c.max - c.min)) * 100 + '%';
      v.ref.firstChild.textContent = `정답 ${num(t.correct)}${unit}`;
    }
  }

  // ===== 보기 목록(결과를 보이기 전) =====
  function options(root, slide, o) {
    ensure(root, slide.id + ':options', () => {
      const list = slide.config.options || slide.config.items || [];
      const wrap = root.appendChild(el('div', { class: 'vz-options', data: { n: String(list.length) } }, list.map((name, i) => el('div', { class: 'vz-option' }, el('b', { text: String(i + 1) }), el('span', { text: name })))));
      return { wrap };
    });
    fitNow = !!(o && o.fit);
    fitTo(root, root._v.wrap, 1.15);
  }

  // ===== 순위표 =====
  function board(root, rowsIn, key, o) {
    const list = rowsIn || [];
    fitNow = !!(o && o.fit);
    const sig = key + (o && o.final ? ':final' : '') + JSON.stringify(list);
    if (root.dataset.vkey === sig) return root._v && root._v.wrap ? fitTo(root, root._v.wrap, root._v.max) : undefined;
    clear(root);
    root.dataset.vkey = sig;
    root._v = {};
    if (!list.length) {
      root.appendChild(emptyNote('아직 점수가 없습니다.'));
      return;
    }
    const wrap = root.appendChild(el('div', { class: 'vz-board' + (o && o.final ? ' final' : ''), data: { n: list.length <= 5 ? 'few' : '' } }));
    let rest = list;
    if (o && o.final && list.length >= 3) {
      const top = list.slice(0, 3);
      const seat = (r, place) => el('div', { class: `vz-podium-seat p${place}` },
        g.Avatars ? g.Avatars.el(r.avatar, 'vz-podium-ava') : null, el('div', { class: 'vz-podium-name', text: r.name }), el('div', { class: 'vz-podium-score', text: num(r.score) + '점' }),
        el('div', { class: 'vz-podium-block' }, el('b', { text: String(place) }))); // 시상대는 선 자리(1·2·3)를 적는다
      wrap.appendChild(el('div', { class: 'vz-podium' }, seat(top[1], 2), seat(top[0], 1), seat(top[2], 3)));
      rest = list.slice(3, 7);
    }
    const listEl = wrap.appendChild(el('div', { class: 'vz-board-list' + (rest.length > 5 ? ' two' : '') }));
    if (rest.length > 5) listEl.style.gridTemplateRows = `repeat(${Math.ceil(rest.length / 2)}, auto)`;
    rest.forEach((r, i) => {
      const row = listEl.appendChild(el('div', { class: 'vz-brow' + (r.rank === 1 ? ' first' : '') },
        el('b', { class: 'vz-brank', text: String(r.rank) }), g.Avatars && r.avatar ? g.Avatars.el(r.avatar, 'vz-bava') : null,
        el('span', { class: 'grow vz-bname', text: r.name }), r.gain ? el('span', { class: 'vz-bgain', text: '+' + num(r.gain) }) : null, el('b', { class: 'vz-bscore', text: num(r.score) })));
      row.style.animationDelay = i * 70 + 'ms';
    });
    root._v.wrap = wrap;
    root._v.max = rest.length > 5 ? 1 : 1.45; // 두 줄로 나눌 때는 이름이 잘리지 않게 키우지 않는다
    fitTo(root, wrap, root._v.max);
  }

  // ===== Q&A 목록 =====
  function qna(root, list, key, o) {
    const v = ensure(root, key, () => ({ wrap: root.appendChild(el('div', { class: 'vz-qna' })), map: new Map() }));
    const hl = o && o.highlight;
    const sorted = [...(list || [])].sort((a, b) => (b.id === hl) - (a.id === hl) || (a.status === 'answered') - (b.status === 'answered') || b.votes - a.votes || a.at - b.at);
    v.wrap.dataset.n = sorted.length <= 4 ? 'few' : '';
    const seen = new Set();
    sorted.forEach((q, i) => {
      seen.add(q.id);
      let r = v.map.get(q.id);
      if (!r) {
        const votes = el('div', { class: 'vz-votes' });
        const state = el('span', { class: 'vz-qstate' });
        const extra = el('div', { class: 'vz-qextra' });
        const row = el('div', { class: 'vz-qrow' }, votes, el('div', { class: 'vz-qtext' }, el('span', { text: q.text }), state), extra);
        r = { row, votes, extra, state };
        v.map.set(q.id, r);
        v.wrap.appendChild(row);
      }
      r.row.style.order = i;
      clear(r.votes).append(icon('up', 14), el('b', { text: num(q.votes) }));
      r.row.className = 'vz-qrow' + (q.status === 'answered' ? ' answered' : '') + (q.status === 'pending' || q.status === 'hidden' ? ' pending' : '') + (q.id === hl ? ' hl' : '');
      r.state.textContent = { answered: '답변 완료', pending: '승인 대기', hidden: '숨김' }[q.status] || '';
      if (o && o.onItem) o.onItem(clear(r.extra), q);
    });
    for (const [id, r] of v.map) {
      if (!seen.has(id)) {
        r.row.remove();
        v.map.delete(id);
      }
    }
    setEmpty(v.wrap, !sorted.length, (o && o.empty) || '질문이 올라오면 여기에 나타납니다.');
    fitNow = !!(o && o.fit);
    fitTo(root, v.wrap, 1.35, 0.9); // 질문이 많아지면 줄이지 않고 스크롤한다
  }

  // ===== 내용 슬라이드 =====
  function content(root, slide, key, o) {
    const c = slide.config;
    const layout = c.layout || 'paragraph';
    const v = ensure(root, key + ':' + layout + ':' + (c.imageId || '') + ':' + (c.body || '').length + ':' + (c.big || ''), () => {
      const img = c.imageId ? el('img', { src: '/img/' + c.imageId, alt: '' }) : null;
      const lines = (c.body || '').split('\n').map((x) => x.trim()).filter(Boolean);
      let body;
      if (layout === 'heading') body = el('div', { class: 'vz-ct heading' }, el('h1', { text: slide.question }), c.body ? el('p', { text: c.body }) : null);
      else if (layout === 'bullets') body = el('div', { class: 'vz-ct bullets', data: { n: lines.length <= 4 ? 'few' : '' } }, el('ul', null, lines.map((x) => el('li', { text: x.replace(/^[-•·*]\s*/, '') }))), img);
      else if (layout === 'image') body = el('div', { class: 'vz-ct image' }, img || el('div', { class: 'vz-pin-noimg', text: '이미지를 올려 주세요' }), c.body ? el('p', { text: c.body }) : null);
      else if (layout === 'quote') body = el('div', { class: 'vz-ct quote' }, el('blockquote', { text: c.body || slide.question }), c.author ? el('cite', { text: '— ' + c.author }) : null);
      else if (layout === 'number') body = el('div', { class: 'vz-ct number' }, el('b', { text: c.big || '0' }), c.body ? el('p', { text: c.body }) : null);
      else if (layout === 'join') body = el('div', { class: 'vz-ct join' }, o && o.join ? o.join() : el('p', { text: '발표 화면에 참가 코드와 QR이 크게 나옵니다.' }));
      else body = el('div', { class: 'vz-ct paragraph' }, c.body ? el('p', { text: c.body }) : null, img);
      root.appendChild(body);
      return { body, flow: !img && (layout === 'bullets' || layout === 'paragraph') };
    });
    if (v.flow) fitTo(root, v.body, 1.9, 0.6); // 글만 있는 슬라이드는 칸에 맞춰 크게
  }

  // ===== 대기실: 입장한 캐릭터들 =====
  function crowd(root, list, key, o) {
    const v = ensure(root, key, () => ({ wrap: root.appendChild(el('div', { class: 'vz-crowd' })), map: new Map() }));
    const seen = new Set();
    v.wrap.classList.toggle('few', (list || []).length <= 12);
    (list || []).forEach((p) => {
      const id = p[0];
      seen.add(id);
      let chip = v.map.get(id);
      if (!chip) {
        chip = el('div', { class: 'vz-person' }, g.Avatars.el(p[1]), el('span', { text: p[0] }));
        v.map.set(id, chip);
        v.wrap.appendChild(chip);
      } else if (chip.firstChild.dataset.code !== String(p[1])) chip.replaceChild(g.Avatars.el(p[1]), chip.firstChild);
    });
    for (const [id, chip] of v.map) {
      if (!seen.has(id)) {
        chip.remove();
        v.map.delete(id);
      }
    }
    fitNow = !!(o && o.fit);
    fitTo(root, v.wrap, 1.45, 0.4, true); // 사람이 적으면 크게, 많으면 작게
  }

  // slide: {id,type,question,config}, tally: 집계(없으면 0으로 그림)
  // o: {reveal, compact, onItem, onWord, join}
  function draw(root, slide, tally, opts) {
    const o = opts || {};
    const key = slide.id + ':' + slide.type;
    root.classList.add('vz');
    compactNow = !!o.compact;
    fitNow = !!o.fit && !o.compact;
    switch (slide.type) {
      case 'choice': return choice(root, slide, tally, key, Object.assign({ reveal: !!(tally && tally.correct) || o.reveal }, o));
      case 'quiz': return slide.config.mode === 'type' ? typed(root, slide, tally, key + ':typed') : choice(root, { id: slide.id, type: 'choice', config: Object.assign({}, slide.config, { layout: 'bars' }) }, tally, key, Object.assign({}, o, { reveal: true }));
      case 'wordcloud': return cloud(root, slide, tally, key, o);
      case 'open': return open(root, slide, tally, key, o);
      case 'scale': return scale(root, slide, tally, key, o);
      case 'ranking': return ranking(root, slide, tally, key);
      case 'points': return points(root, slide, tally, key);
      case 'grid': return grid(root, slide, tally, key);
      case 'pin': return pin(root, slide, tally, key);
      case 'number': return number(root, slide, tally, key);
      case 'content': return content(root, slide, key, o);
      default: return undefined;
    }
  }

  // ===== 예시 데이터(편집 미리보기, 시험 응답 표시) =====
  function sample(slide, seed) {
    const c = slide.config;
    let s = (seed || 7) * 9301 + 49297;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const opts = c.options || [];
    switch (slide.type) {
      case 'choice': {
        const counts = opts.map((_, i) => Math.round(3 + rnd() * 14 + (i === 1 ? 6 : 0)));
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
        return { n: 4, total: 4, items: ['응답은 이렇게 카드로 나타납니다.', '회의 시간을 조금 줄이면 좋겠어요', '서로 칭찬하는 시간을 만들어요', '자료를 미리 공유해 주세요'].map((text, i) => ({ id: 's' + i, text, at: 10 - i })) };
      case 'scale':
        return { n: 12, items: (c.items || []).map((_, i) => ({ avg: Math.max(1.4, Math.min(c.max, c.max - 0.6 - ((i * 37) % 23) / 10)), dist: Array.from({ length: c.max }, (_, k) => Math.round(1 + rnd() * 5 + (k === c.max - 2 ? 3 : 0))) })) };
      case 'ranking': {
        const order = opts.map((_, i) => i);
        return { n: 10, order, score: opts.map((_, i) => (opts.length - i) * 10 - i * 2), firsts: opts.map((_, i) => Math.max(0, 6 - i * 2)), max: opts.length * 10 };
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

  g.Viz = { draw, board, qna, options, crowd, sample, table, pct, num };
})(window);
