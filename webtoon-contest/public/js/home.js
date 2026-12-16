(function () {
  'use strict';
  const { h, icon, api, entryNo, statusPill, voteButtonState, applyVoteButton, createVoteDialog } = window.WC;

  const $ = (id) => document.getElementById(id);
  const touch = window.matchMedia('(hover: none)').matches;
  let state = null;
  const voteButtons = new Map(); // entryId -> button
  const cards = new Map(); // entryId -> card element

  const dialog = createVoteDialog({
    onChange(me) {
      state.me = me;
      refreshVoteUi();
    },
    onClosed: load,
  });

  const signature = (s) => JSON.stringify([s.entries.map((e) => [e.id, e.updatedAt, e.no]), Boolean(s.results)]);

  async function load() {
    try {
      const next = await api('GET', '/api/state');
      // Background refresh: keep the cards (and their images) if the line-up did not change.
      const soft = state && signature(state) === signature(next);
      state = next;
      if (soft) {
        renderHeader();
        if (state.results) {
          for (const [id, el] of cards) {
            const old = el.querySelector('.card-result');
            const e = state.entries.find((x) => x.id === id);
            if (old && e) old.replaceWith(resultBlock(e));
          }
        }
        renderResults();
        refreshVoteUi();
      } else {
        render();
      }
    } catch (err) {
      if (state) return; // keep what is on screen
      $('grid').replaceChildren(h('div', { class: 'empty' }, h('p', { class: 'tagline' }, '작품을 불러오지 못했어요'), h('p', null, err.message)));
      $('entries-meta').textContent = '';
    }
  }

  function renderHeader() {
    const { settings } = state;
    document.title = settings.title;
    $('subnav-title').textContent = settings.title;
    $('footer-title').textContent = settings.title;
    $('hero-title').textContent = settings.title;
    $('hero-subtitle').textContent = settings.subtitle || '';
    $('hero-status').replaceChildren(statusPill(settings));
    $('rule-ip').hidden = !state.ipLimit;
  }

  function render() {
    const { entries } = state;
    renderHeader();
    renderShelf(entries);
    renderGrid(entries);
    renderResults();
    refreshVoteUi();
  }

  function renderShelf(entries) {
    const shelf = $('shelf');
    // Odd count keeps the shelf symmetric around the first entry.
    const picks = entries.slice(0, entries.length >= 5 ? 5 : entries.length >= 3 ? 3 : entries.length);
    shelf.hidden = picks.length === 0;
    // Put the first entry in the middle of the shelf.
    const order = [3, 1, 0, 2, 4].filter((i) => picks[i]);
    shelf.replaceChildren(
      ...order.map((i) =>
        h(
          'a',
          { href: `/entry/${picks[i].id}`, tabindex: '-1', class: `s${i === 0 ? 0 : i < 3 ? 1 : 2}` },
          h('img', { src: picks[i].cover || picks[i].preview, alt: '', loading: 'eager' }),
        ),
      ),
    );
  }

  function renderGrid(entries) {
    const grid = $('grid');
    voteButtons.clear();
    cards.clear();
    $('entries-meta').textContent = entries.length
      ? `총 ${entries.length}편 · ${touch ? '화면에 보이는 카드가 미리보기로 움직여요' : '카드에 마우스를 올리면 미리보기'}, 누르면 전체 감상`
      : '';
    if (!entries.length) {
      grid.replaceChildren(
        h('div', { class: 'empty', style: 'grid-column:1/-1' }, h('p', { class: 'tagline' }, '아직 등록된 작품이 없어요'), h('p', { class: 'caption' }, '출품작이 올라오면 이곳에서 볼 수 있어요.')),
      );
      return;
    }
    grid.replaceChildren(...entries.map(card));
    observePeek();
  }

  function card(e) {
    const href = `/entry/${e.id}`;
    const peek = h('img', { class: 'peek', src: e.preview, alt: '', loading: 'lazy', decoding: 'async' });
    const media = h(
      'a',
      { class: 'card-media', href, tabindex: '-1', 'aria-hidden': 'true' },
      peek,
      e.cover ? h('img', { class: 'cover', src: e.cover, alt: '', loading: 'lazy', decoding: 'async' }) : null,
      h('span', { class: 'media-chip' }, icon('scroll'), '미리보기'),
    );
    const voteBtn = h('button', { class: 'btn btn-sm', type: 'button', onclick: () => dialog.open(e) }, '투표하기');
    voteButtons.set(e.id, voteBtn);

    const el = h(
      'article',
      { class: 'entry-card card', dataset: { id: e.id } },
      media,
      h(
        'div',
        { class: 'card-body' },
        h('p', { class: 'card-no' }, entryNo(e.no)),
        h('h3', { class: 'card-title' }, h('a', { href }, e.title)),
        h('p', { class: 'card-author' }, e.author),
        e.description ? h('p', { class: 'card-desc' }, e.description) : null,
      ),
      resultBlock(e),
      h('div', { class: 'card-actions' }, h('a', { class: 'link-chevron', href }, '작품 보기'), voteBtn),
    );

    // Pan speed follows strip length so long previews don't fly past.
    peek.addEventListener('load', () => {
      const box = media.getBoundingClientRect();
      const ratio = peek.naturalHeight / Math.max(1, peek.naturalWidth);
      const boxRatio = box.height / Math.max(1, box.width) || 1.25;
      const secs = Math.min(10, Math.max(2.5, (ratio - boxRatio) * 1.8));
      el.style.setProperty('--peek-dur', `${secs.toFixed(1)}s`);
    });
    cards.set(e.id, el);
    return el;
  }

  function resultBlock(e) {
    if (!state.results) return null;
    const n = state.results.counts[e.id] || 0;
    const pct = state.results.total ? Math.round((n / state.results.total) * 1000) / 10 : 0;
    return h(
      'div',
      { class: 'card-result' },
      h('div', { class: 'bar' }, h('span', { style: `width:${pct}%` })),
      h('div', { class: 'bar-meta' }, h('span', null, `${n.toLocaleString()}표`), h('span', null, `${pct}%`)),
    );
  }

  function renderResults() {
    const section = $('results');
    const show = Boolean(state.results);
    section.hidden = !show;
    $('nav-results').hidden = !show;
    if (!show) return;
    const { total, counts } = state.results;
    $('results-meta').textContent = `총 ${total.toLocaleString()}표 · 실시간 집계`;
    const ranked = [...state.entries].sort((a, b) => (counts[b.id] || 0) - (counts[a.id] || 0) || a.no - b.no);
    let rank = 0;
    let last = null;
    $('ranking').replaceChildren(
      ...ranked.map((e, i) => {
        const n = counts[e.id] || 0;
        if (n !== last) {
          rank = i + 1;
          last = n;
        }
        const pct = total ? Math.round((n / total) * 1000) / 10 : 0;
        return h(
          'li',
          null,
          h('span', { class: 'rank' }, rank),
          h('a', { class: 'rank-title', href: `/entry/${e.id}`, style: 'color:inherit;text-align:left' }, e.title, h('small', null, e.author)),
          h('span', { class: 'rank-votes' }, `${n.toLocaleString()}표 · ${pct}%`),
          h('div', { class: 'bar' }, h('span', { style: `width:${pct}%` })),
        );
      }),
    );
  }

  function refreshVoteUi() {
    const { settings, me } = state;
    for (const [id, btn] of voteButtons) {
      const s = voteButtonState(settings, me, id);
      applyVoteButton(btn, s);
      const cardEl = cards.get(id);
      const media = cardEl && cardEl.querySelector('.card-media');
      const existing = media && media.querySelector('.mine-chip');
      if (s.mine && media && !existing) media.append(h('span', { class: 'mine-chip' }, icon('check'), '내 투표'));
      if (!s.mine && existing) existing.remove();
    }
    const cta = $('subnav-cta');
    if (me && me.voted) {
      cta.textContent = '내 투표 보기';
      cta.href = `/entry/${me.entryId}`;
    } else {
      cta.textContent = settings.votingOpen ? '투표하기' : '작품 보기';
      cta.href = '#entries';
    }
  }

  // On touch screens there is no hover: animate the preview of cards that are on screen.
  let observer;
  function observePeek() {
    if (observer) observer.disconnect();
    if (!touch || !('IntersectionObserver' in window)) return;
    observer = new IntersectionObserver(
      (items) => {
        for (const it of items) it.target.classList.toggle('is-peeking', it.intersectionRatio >= 0.7);
      },
      { threshold: [0, 0.7, 1] },
    );
    for (const el of cards.values()) observer.observe(el);
  }

  // Refresh when coming back to the tab (e.g. after voting on the viewer page).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state) load();
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) load();
  });

  load();
})();
