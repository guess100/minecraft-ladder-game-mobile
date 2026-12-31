'use strict';
// 결과 시각화. 같은 슬라이드에서는 요소를 재사용해 값이 바뀔 때 부드럽게 움직인다.
(function (g) {
  const { el, clear } = g.LP;
  const COLORS = ['var(--c0)', 'var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c8)', 'var(--c9)'];
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

  function ensure(root, key, build) {
    if (root.dataset.vkey !== key || !root._v) {
      clear(root);
      root.dataset.vkey = key;
      root._v = build();
    }
    return root._v;
  }

  function bars(root, slide, t, key) {
    const opts = slide.config.options;
    const v = ensure(root, key, () => {
      const wrap = root.appendChild(el('div', { class: 'v-bars' }));
      return opts.map((o, i) => {
        const fill = el('div', { class: 'v-fill', style: { background: COLORS[i % COLORS.length] } });
        const val = el('div', { class: 'v-val' });
        const row = wrap.appendChild(el('div', { class: 'v-row' }, el('div', { class: 'v-label', text: o }), el('div', { class: 'v-track' }, fill), val));
        return { row, fill, val };
      });
    });
    const counts = t ? t.counts : opts.map(() => 0);
    const max = Math.max(1, ...counts);
    const total = slide.type === 'choice' && slide.config.multi ? (t ? t.n : 0) : counts.reduce((a, b) => a + b, 0);
    v.forEach((r, i) => {
      const c = counts[i] || 0;
      r.fill.style.width = (c / max) * 100 + '%';
      clear(r.val).append(String(c), el('small', { text: pct(c, total) + '%' }));
      const reveal = slide.type === 'quiz' && typeof slide.config.correct === 'number';
      r.row.classList.toggle('correct', reveal && i === slide.config.correct);
      r.row.classList.toggle('dim', reveal && i !== slide.config.correct);
    });
  }

  // ----- 워드클라우드: 큰 단어부터 나선을 따라 겹치지 않는 자리를 찾는다 -----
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
    let big = Math.min(H * 0.26, W * 0.16, 150);
    const small = Math.max(13, big * 0.22);
    for (let attempt = 0; attempt < 6; attempt++) {
      const placed = [];
      let ok = true;
      for (const w of words) {
        const k = maxC === minC ? 0.6 : (w.count - minC) / (maxC - minC);
        const size = Math.round(small + (big - small) * Math.sqrt(k));
        const bw = textWidth(w.word, size) + size * 0.5;
        const bh = size * 1.12;
        let found = null;
        const seed = hashOf(w.word) % 360;
        for (let i = 0; i < 900 && !found; i++) {
          const a = (seed * Math.PI) / 180 + i * 0.35;
          const r = 2.1 * Math.sqrt(i) * (Math.min(W, H) / 60);
          const x = W / 2 + r * Math.cos(a) * (W / Math.max(H, 1)) * 0.62 - bw / 2;
          const y = H / 2 + r * Math.sin(a) * 0.62 - bh / 2;
          if (x < 2 || y < 2 || x + bw > W - 2 || y + bh > H - 2) continue;
          if (!placed.some((p) => x < p.x + p.w && x + bw > p.x && y < p.y + p.h && y + bh > p.y)) found = { x, y };
        }
        if (!found) {
          ok = false;
          break;
        }
        placed.push({ word: w.word, count: w.count, x: found.x, y: found.y, w: bw, h: bh, size });
      }
      if (ok) return placed;
      big *= 0.8;
    }
    return [];
  }
  function cloud(root, slide, t, key, o) {
    const v = ensure(root, key, () => ({ box: root.appendChild(el('div', { class: 'v-cloud' })), map: new Map() }));
    const words = t ? t.words : [];
    const W = v.box.clientWidth || 800;
    const H = v.box.clientHeight || 360;
    const placed = layoutCloud(words, W, H);
    const seen = new Set();
    for (const p of placed) {
      seen.add(p.word);
      let span = v.map.get(p.word);
      const fresh = !span;
      if (fresh) {
        span = el('span', { class: 'v-word new', text: p.word, style: { color: COLORS[hashOf(p.word) % COLORS.length] } });
        span.style.transform = `translate(${W / 2}px, ${H / 2}px)`;
        span.style.fontSize = '10px';
        v.box.appendChild(span);
        v.map.set(p.word, span);
        void span.offsetWidth; // 처음 위치를 적용한 뒤 움직이게 한다
        span.classList.remove('new');
      }
      span.style.fontSize = p.size + 'px';
      span.style.transform = `translate(${Math.round(p.x + p.size * 0.25)}px, ${Math.round(p.y + p.size * 0.06)}px)`;
      span.title = `${p.count}회`;
      if (o && o.onWord) o.onWord(span, p.word);
    }
    for (const [w, span] of v.map) {
      if (!seen.has(w)) {
        span.remove();
        v.map.delete(w);
      }
    }
    let empty = v.box.querySelector('.v-empty');
    if (!placed.length && !empty) v.box.appendChild(el('div', { class: 'v-empty', text: '단어가 들어오면 여기에 나타납니다.' }));
    else if (placed.length && empty) empty.remove();
  }

  function open(root, slide, t, key, o) {
    const v = ensure(root, key, () => ({ grid: root.appendChild(el('div', { class: 'v-open' })), map: new Map() }));
    const items = t ? t.items : [];
    const seen = new Set();
    items.forEach((it, i) => {
      seen.add(it.id);
      let card = v.map.get(it.id);
      if (!card) {
        card = el('div', { class: 'v-card' });
        v.map.set(it.id, card);
        v.grid.insertBefore(card, v.grid.children[i] || null);
      }
      if (card.textContent !== it.text) card.textContent = it.text;
      card.classList.toggle('is-hidden', !!it.hidden);
      if (o && o.onItem) o.onItem(card, it);
    });
    for (const [id, card] of v.map) {
      if (!seen.has(id)) {
        card.remove();
        v.map.delete(id);
      }
    }
    let empty = v.grid.querySelector('.v-empty');
    if (!items.length && !empty) v.grid.appendChild(el('div', { class: 'v-empty', text: '응답이 들어오면 여기에 나타납니다.' }));
    else if (items.length && empty) empty.remove();
  }

  function scale(root, slide, t, key) {
    const c = slide.config;
    const v = ensure(root, key, () => {
      const wrap = root.appendChild(el('div', { class: 'v-scale' }));
      return c.items.map((name) => {
        const hist = el('div', { class: 'v-hist' }, Array.from({ length: c.max }, () => el('i')));
        const dot = el('div', { class: 'v-dot', style: { left: '0%' } });
        const avg = el('div', { class: 'v-avg', text: '-' });
        wrap.appendChild(el('div', { class: 'v-srow' },
          el('div', { class: 'v-label', text: name }),
          el('div', { class: 'v-sbox' }, hist, el('div', { class: 'v-axis' }, dot),
            el('div', { class: 'v-ends' }, el('span', { text: `1 ${c.minLabel || ''}` }), el('span', { text: `${c.maxLabel || ''} ${c.max}` }))),
          avg));
        return { hist, dot, avg };
      });
    });
    v.forEach((r, i) => {
      const it = t && t.items[i] ? t.items[i] : { avg: 0, dist: [] };
      const max = Math.max(1, ...it.dist);
      [...r.hist.children].forEach((bar, k) => (bar.style.height = ((it.dist[k] || 0) / max) * 100 + '%'));
      r.dot.style.left = (it.avg ? ((it.avg - 1) / (c.max - 1)) * 100 : 0) + '%';
      r.dot.style.opacity = it.avg ? 1 : 0;
      r.avg.textContent = it.avg ? it.avg.toFixed(1) : '-';
    });
  }

  function ranking(root, slide, t, key) {
    const opts = slide.config.options;
    const v = ensure(root, key, () => {
      const wrap = root.appendChild(el('div', { class: 'v-rank' }));
      return opts.map((o, i) => {
        const num = el('div', { class: 'v-rnum' });
        const fill = el('div', { class: 'v-fill', style: { background: COLORS[i % COLORS.length] } });
        const row = wrap.appendChild(el('div', { class: 'v-rrow' }, num, el('div', { class: 'v-label', text: o }), el('div', { class: 'v-track' }, fill)));
        return { row, num, fill };
      });
    });
    const order = t && t.n ? t.order : opts.map((_, i) => i);
    order.forEach((opt, pos) => {
      const r = v[opt];
      if (!r) return;
      r.row.style.order = pos;
      r.num.textContent = t && t.n ? pos + 1 : '-';
      r.fill.style.width = (t && t.n ? (t.score[opt] / t.max) * 100 : 0) + '%';
    });
  }

  function board(root, rows, key) {
    const sig = key + JSON.stringify(rows || []);
    if (root.dataset.vkey === sig) return;
    clear(root);
    root.dataset.vkey = sig;
    const wrap = root.appendChild(el('div', { class: 'v-board' }));
    if (!rows || !rows.length) wrap.appendChild(el('div', { class: 'v-empty', text: '아직 점수가 없습니다.' }));
    (rows || []).forEach((r, i) => {
      const row = wrap.appendChild(el('div', { class: 'v-brow' }, el('div', { class: 'v-rnum', text: r.rank }), el('div', { text: r.name }), el('div', { class: 'sc', text: r.score.toLocaleString() + '점' })));
      row.style.animationDelay = i * 60 + 'ms';
    });
  }

  function qna(root, list, key, o) {
    const v = ensure(root, key, () => ({ wrap: root.appendChild(el('div', { class: 'v-qna' })), map: new Map() }));
    const hl = o && o.highlight;
    const sorted = [...(list || [])].sort((a, b) => (b.id === hl) - (a.id === hl) || (a.status === 'answered') - (b.status === 'answered') || b.votes - a.votes || a.at - b.at);
    const seen = new Set();
    sorted.forEach((q, i) => {
      seen.add(q.id);
      let r = v.map.get(q.id);
      if (!r) {
        const votes = el('div', { class: 'v-votes' });
        const txt = el('div', { text: q.text });
        const extra = el('div', { class: 'row wrap' });
        const row = el('div', { class: 'v-qrow' }, votes, el('div', { class: 'stack', style: { gap: '6px' } }, txt, extra));
        r = { row, votes, extra };
        v.map.set(q.id, r);
      }
      r.row.style.order = i;
      if (r.row.parentNode !== v.wrap) v.wrap.appendChild(r.row);
      clear(r.votes).append(String(q.votes), el('small', { text: '공감' }));
      r.row.className = 'v-qrow' + (q.status === 'answered' ? ' answered' : '') + (q.status === 'pending' || q.status === 'hidden' ? ' pending' : '') + (q.id === hl ? ' hl' : '');
      if (o && o.onItem) o.onItem(clear(r.extra), q);
    });
    for (const [id, r] of v.map) {
      if (!seen.has(id)) {
        r.row.remove();
        v.map.delete(id);
      }
    }
    v.wrap.style.display = 'flex';
    let empty = v.wrap.querySelector('.v-empty');
    if (!sorted.length && !empty) v.wrap.appendChild(el('div', { class: 'v-empty', text: '질문이 올라오면 여기에 나타납니다.' }));
    else if (sorted.length && empty) empty.remove();
  }

  function content(root, slide, key) {
    ensure(root, key, () => {
      const c = slide.config;
      root.appendChild(el('div', { class: 'v-content' },
        c.body ? el('div', { class: 'body', text: c.body }) : null,
        c.imageId ? el('img', { src: '/img/' + c.imageId, alt: '' }) : null));
      return {};
    });
  }

  // 결과 공개 전: 보기만 나열한다.
  function options(root, slide) {
    ensure(root, slide.id + ':options', () => {
      const wrap = root.appendChild(el('div', { class: 'v-bars' }));
      (slide.config.options || slide.config.items || []).forEach((o, i) => {
        wrap.appendChild(el('div', { class: 'v-opt' }, el('span', { class: 'v-chip', text: String(i + 1), style: { background: COLORS[i % COLORS.length] } }), el('span', { class: 'v-label', text: o })));
      });
      return {};
    });
  }

  // slide: {id,type,question,config}, tally: 집계(없으면 0으로 그림)
  function draw(root, slide, tally, o) {
    const key = slide.id + ':' + slide.type + ':' + ((o && o.mode) || '');
    switch (slide.type) {
      case 'choice':
      case 'quiz': return bars(root, slide, tally, key);
      case 'wordcloud': return cloud(root, slide, tally, key, o);
      case 'open': return open(root, slide, tally, key, o);
      case 'scale': return scale(root, slide, tally, key);
      case 'ranking': return ranking(root, slide, tally, key);
      case 'content': return content(root, slide, key);
      default: return undefined;
    }
  }

  g.Viz = { draw, board, qna, options, COLORS };
})(window);
