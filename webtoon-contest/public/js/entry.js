(function () {
  'use strict';
  const { h, api, entryNo, statusText, voteButtonState, applyVoteButton, createVoteDialog } = window.WC;
  const $ = (id) => document.getElementById(id);

  const match = location.pathname.match(/\/entry\/(\d+)/);
  const entryId = match ? Number(match[1]) : NaN;
  let data = null;

  const dialog = createVoteDialog({
    onChange(me) {
      data.me = me;
      refreshVoteUi();
    },
    onClosed: async () => {
      try {
        const fresh = await api('GET', `/api/entries/${entryId}`);
        data.settings = fresh.settings;
        data.me = fresh.me;
        refreshVoteUi();
      } catch {
        /* ignore */
      }
    },
  });

  const voteButtons = [$('subnav-vote'), $('head-vote'), $('end-vote')];
  for (const b of voteButtons) b.addEventListener('click', () => data && dialog.open(data.entry));

  async function load() {
    try {
      data = await api('GET', `/api/entries/${entryId}`);
    } catch (err) {
      $('title').textContent = err.status === 404 ? '작품을 찾을 수 없어요' : '작품을 불러오지 못했어요';
      $('author').textContent = '';
      $('desc').replaceChildren(err.status === 404 ? '삭제되었거나 주소가 잘못되었을 수 있어요. ' : `${err.message} `, h('a', { href: '/' }, '전체 작품 보기'));
      $('reader').hidden = true;
      return;
    }
    render();
  }

  function render() {
    const { entry, settings } = data;
    document.title = `${entry.title} · ${settings.title}`;
    $('footer-title').textContent = settings.title;
    $('subnav-title').textContent = entry.title;
    $('eyebrow').textContent = `출품작 ${entryNo(entry.no)} / ${data.total}편`;
    $('title').textContent = entry.title;
    $('author').textContent = entry.author;
    $('desc').textContent = entry.description || '';
    $('head-cta').hidden = false;
    $('end').hidden = false;

    const strip = $('strip');
    strip.replaceChildren(
      ...entry.pages.map((p, i) => {
        const img = h('img', {
          src: p.url,
          alt: `${entry.title} ${i + 1}번째 이미지`,
          loading: i < 2 ? 'eager' : 'lazy',
          decoding: 'async',
          width: p.width || null,
          height: p.height || null,
        });
        img.addEventListener('load', () => img.classList.add('is-loaded'), { once: true });
        return img;
      }),
    );

    const pager = $('pager');
    const link = (cls, target, label) =>
      h('a', { class: cls, href: `/entry/${target.id}` }, h('span', { class: 'label' }, label), h('span', { class: 'title' }, target.title));
    pager.replaceChildren(
      ...[data.prev && link('prev', data.prev, '‹ 이전 작품'), data.next && link('next', data.next, '다음 작품 ›')].filter(Boolean),
    );
    refreshVoteUi();
    onScroll();
  }

  function refreshVoteUi() {
    const { settings, me, entry } = data;
    const s = voteButtonState(settings, me, entry.id);
    for (const b of voteButtons) {
      applyVoteButton(b, s);
      b.hidden = false;
    }
    // Keep the big end-of-story button wording on brand.
    if (!s.disabled) {
      $('end-vote').textContent = '이 작품에 투표하기';
    }
    const lead = $('end-lead');
    if (s.mine) lead.textContent = '이 작품에 투표하셨어요. 참여해 주셔서 감사합니다.';
    else if (me && me.voted) lead.textContent = '이미 다른 작품에 투표하셨어요. 다른 출품작도 둘러보세요.';
    else if (!settings.votingOpen) lead.textContent = statusText(settings);
    else lead.textContent = '마음에 들었다면 이 작품에 한 표를 보내 주세요.';
    $('end-status').textContent = settings.votingOpen && settings.votingEnds ? statusText(settings) : '';
  }

  // Reading progress bar under the sub nav.
  const bar = $('progress');
  let ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const strip = $('strip');
      const r = strip.getBoundingClientRect();
      const total = r.height - window.innerHeight + 52;
      const p = total > 0 ? Math.min(1, Math.max(0, (52 - r.top) / total)) : r.top < window.innerHeight ? 1 : 0;
      bar.style.transform = `scaleX(${p})`;
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);

  if (!Number.isFinite(entryId)) {
    $('title').textContent = '작품을 찾을 수 없어요';
    $('reader').hidden = true;
  } else {
    load();
  }
})();
