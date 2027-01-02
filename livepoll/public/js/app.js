'use strict';
// 홈(/app). 주소의 # 뒤가 보기다:
//   (없음)            내 발표 자료 — 표지는 실제 슬라이드 축소판, 진행 중인 자료는 맨 앞에 '지금 진행 중'
//   #templates        템플릿 — 고르면 미리보기가 열리고, 거기서 새 자료를 만든다
//   #runs[=자료 id]    지난 결과 — 끝난 발표(와 아직 진행 중인 발표)의 목록
//   #account          비밀번호 바꾸기 대화창을 연다(계정 메뉴에서 온다)
// 화면에서 가장 중요한 버튼(.btn.primary)은 늘 하나다: 새 발표 자료(#new-deck).
(async function () {
  const { $, $$, el, put, clear, api, toast, fmtAgo, fmtCode, fmtNum, topbar, icon, modal, confirmBox, menu, TYPE_NAMES } = LP;
  const TEMPLATES = window.LP_TEMPLATES || [];
  const PAGE = 12; // 자료가 많을 때 처음 보이는 장수
  const root = $('#root');
  const page = el('main', { class: 'page home is-loading' }, LP.loading('발표 자료를 불러오는 중이에요'));
  // ---------- 머리글 (LP.topbar): 보기 메뉴는 어느 쪽에서나 같고, 여기서는 지금 보기만 켠다 ----------
  // 지금 보기에 맞는 메뉴 항목을 켠다
  function syncNav() {
    const name = location.hash.replace(/^#/, '').split('=')[0];
    const key = name === 'templates' || name === 'runs' ? name : '';
    for (const a of $$('.topbar-nav a[href^="/app"]')) {
      const on = (a.getAttribute('href').split('#')[1] || '') === key;
      a.classList.toggle('on', on);
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    const pick = $('.nav-pick');
    if (pick) pick.sync();
    return key;
  }
  // 계정을 확인하는 동안에도 머리글은 제자리에 있다(확인되면 계정 버튼이 붙은 것으로 바꾼다).
  let bar = root.appendChild(topbar(null));
  root.append(page);
  const user = await LP.requireUser();
  bar.replaceWith((bar = topbar(user)));

  const glass = () => icon('search', 18);

  // ---------- 자료 ----------
  let data = { presentations: [], sessions: [] };
  const VIEW_KEY = 'lp_home_view'; // 표지로 볼지 목록으로 볼지(자료가 많을 때만 고를 수 있다)
  const saved = (() => { try { return localStorage.getItem(VIEW_KEY); } catch (e) { return null; } })();
  const ui = { q: '', sort: 'recent', all: false, runQ: '', view: saved === 'list' ? 'list' : 'grid' };
  const runsOf = (id) => data.sessions.filter((s) => s.presentationId === id);
  const liveOf = (id) => data.sessions.find((s) => s.presentationId === id && s.status === 'live');
  async function reload() {
    data = await api('GET', '/api/presentations');
    render();
  }
  const fail = (e) => toast(e.message, true);

  // ---------- 표지: 실제 슬라이드를 그 자료의 테마로 작게 그린다 ----------
  // 퀴즈는 정답을 공개하기 전의 문제 화면(색 타일)을 보여 준다.
  function cover(slide, title, theme, tally) {
    const s = slide;
    const c = (s && s.config) || {};
    if (s && s.type === 'quiz' && c.mode !== 'type' && (c.options || []).length && window.Viz) {
      const q = s.question || title || '';
      const stage = el('div', { class: 'stage mini', 'data-room': 'quiz' }, q ? el('h1', { class: 'mini-q disp' + LP.questionTier(q), text: q }) : null);
      const box = stage.appendChild(el('div', { class: 'mini-viz' }));
      const wrap = el('div', { class: 'mini-wrap theme-' + LP.themeOf(theme), 'aria-hidden': 'true' }, stage);
      wrap._draw = () => {
        try {
          window.Viz.options(box, Object.assign({}, s, { id: s.id || 'cover', config: c }), { fit: true, mini: true });
        } catch (e) {
          clear(box);
        }
      };
      LP.fitMini(wrap);
      return wrap;
    }
    return LP.mini(s, title, tally ? { theme, tally } : { theme });
  }
  // 표지는 화면 가까이 왔을 때에만 그린다(자료가 40개여도 처음 그리는 것은 몇 장뿐).
  const lazy = typeof IntersectionObserver === 'function' ? new IntersectionObserver((list) => {
    for (const it of list) {
      if (!it.isIntersecting) continue;
      lazy.unobserve(it.target);
      it.target.append(it.target._make());
    }
  }, { rootMargin: '400px 0px' }) : null;
  function frame(tag, attrs, make) {
    const f = el(tag, attrs);
    if (lazy) {
      f._make = make;
      lazy.observe(f);
    } else f.append(make());
    return f;
  }

  // ---------- 만들기 · 시작 · 고치기 ----------
  let creating = false;
  async function create(body, from) {
    if (creating) return;
    creating = true;
    if (from) from.disabled = true;
    try {
      const r = await api('POST', '/api/presentations', body || { title: '' });
      location.href = '/edit?id=' + r.id;
    } catch (e) {
      creating = false;
      if (from) from.disabled = false;
      fail(e);
    }
  }
  const start = (p, mode) => LP.startPresentation(p.id, (at) => (location.href = `/edit?id=${p.id}&slide=${at + 1}`), mode);

  // 폼이 들어 있는 대화창: 잘못이 있으면 닫히지 않고 칸 아래에 이유를 보여 준다.
  function formDialog(title, fields, okLabel, onSubmit) {
    const err = el('p', { class: 'error-text hidden', role: 'alert' });
    const ok = el('button', { class: 'btn primary', type: 'submit', text: okLabel });
    let close = () => {};
    const form = el('form', { class: 'modal-form', novalidate: true }, fields, err,
      el('div', { class: 'modal-foot' }, el('button', { class: 'btn quiet', type: 'button', text: '취소', onclick: () => close(null) }), ok));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (ok.disabled) return;
      ok.disabled = true;
      err.classList.add('hidden');
      $$('[aria-invalid]', form).forEach((i) => i.removeAttribute('aria-invalid'));
      try {
        await onSubmit();
        close(true);
      } catch (ex) {
        ok.disabled = false;
        err.textContent = ex.message;
        err.classList.remove('hidden');
        if (ex.field) {
          ex.field.setAttribute('aria-invalid', 'true');
          ex.field.focus();
        }
      }
    });
    return modal(title, form, [], { confirm: true, onOpen: (c) => (close = c) });
  }
  const wrong = (message, field) => Object.assign(new Error(message), { field });

  async function rename(p) {
    const input = el('input', { class: 'input', type: 'text', maxlength: '80', value: p.title, autocomplete: 'off' });
    setTimeout(() => input.select(), 0);
    const done = await formDialog('이름 바꾸기', el('label', { class: 'field' }, el('span', { text: '발표 자료 이름' }), input), '저장', async () => {
      const title = input.value.trim();
      if (!title) throw wrong('이름을 적어 주세요.', input);
      if (title === p.title) return;
      const full = await api('GET', '/api/presentations/' + p.id);
      await api('PUT', '/api/presentations/' + p.id, { title, settings: full.settings, slides: full.slides });
    });
    if (done) {
      await reload().catch(fail);
      toast('이름을 바꿨어요');
    }
  }
  async function duplicate(p) {
    try {
      await api('POST', `/api/presentations/${p.id}/duplicate`, {});
      ui.sort = 'recent';
      await reload();
      toast('복사본을 만들었어요');
    } catch (e) {
      fail(e);
    }
  }
  async function remove(p) {
    const live = liveOf(p.id);
    const text = `"${p.title}" 자료가 사라지고 되돌릴 수 없어요.\n지난 진행 결과는 그대로 남아요.` + (live ? '\n지금 진행 중인 발표는 끝낼 때까지 이어져요.' : '');
    if (!(await confirmBox('발표 자료를 지울까요?', text, '삭제', true))) return;
    try {
      await api('DELETE', '/api/presentations/' + p.id);
      await reload();
      toast('발표 자료를 지웠어요');
    } catch (e) {
      fail(e);
    }
  }
  function changePassword() {
    const oldPw = el('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
    const newPw = el('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
    formDialog('비밀번호 바꾸기', [
      el('label', { class: 'field' }, el('span', { text: '지금 비밀번호' }), oldPw),
      el('label', { class: 'field' }, el('span', { text: '새 비밀번호' }), newPw, el('small', { text: '8자 이상으로 정해 주세요. 바꾸면 모든 기기에서 다시 로그인해야 해요.' })),
    ], '바꾸기', async () => {
      if (!oldPw.value) throw wrong('지금 쓰는 비밀번호를 넣어 주세요.', oldPw);
      if (newPw.value.length < 8) throw wrong('새 비밀번호는 8자 이상으로 정해 주세요.', newPw);
      try {
        await api('POST', '/api/password', { old: oldPw.value, new: newPw.value });
      } catch (e) {
        throw wrong(e.message, e.status === 403 ? oldPw : newPw);
      }
    }).then((done) => {
      if (!done) return;
      toast('비밀번호를 바꿨어요. 새 비밀번호로 다시 로그인해 주세요.');
      setTimeout(() => (location.href = '/login'), 1400);
    });
  }

  // ---------- 날짜 · 진행 한 줄 ----------
  const pad = (n) => String(n).padStart(2, '0');
  function whenText(t) {
    const d = new Date(t);
    const now = new Date();
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const gap = Math.round((day(now) - day(d)) / 86400000);
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (gap === 0) return '오늘 ' + hm;
    if (gap === 1) return '어제 ' + hm;
    return (d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '년 ') + `${d.getMonth() + 1}월 ${d.getDate()}일 ${hm}`;
  }
  function spanText(s) {
    if (!s.endedAt || s.endedAt <= s.startedAt) return '';
    const m = Math.max(1, Math.round((s.endedAt - s.startedAt) / 60000));
    return m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간${m % 60 ? ' ' + (m % 60) + '분' : ''}`;
  }
  // 지난 진행 한 줄. 날짜는 왼쪽 조각에 있으니 글줄에는 시각만 적는다(읽어 주는 기기에는 날짜까지).
  function runRow(s) {
    const d = new Date(s.startedAt);
    const isLive = s.status === 'live';
    const meta = isLive ? [`참여 코드 ${fmtCode(s.code)}`, `${fmtNum(s.joined)}명 참여`, `${fmtAgo(s.startedAt)} 시작`] : [`${fmtNum(s.joined)}명 참여`, `${pad(d.getHours())}:${pad(d.getMinutes())} 시작`, spanText(s)].filter(Boolean);
    return el('a', { class: 'run', href: isLive ? '/present?s=' + s.id : '/results?s=' + s.id },
      el('div', { class: 'run-date', 'aria-hidden': 'true' }, el('div', null, `${d.getMonth() + 1}월`, el('b', { text: String(d.getDate()) }))),
      el('div', { class: 'run-body' }, el('b', null, el('i', { text: s.title }), isLive ? el('span', { class: 'badge live', text: '지금 진행 중' }) : null), isLive ? null : el('span', { class: 'sr-only', text: whenText(s.startedAt) }), el('span', { class: 'm' }, meta.map((t, i) => [i ? el('i', { text: ' · ' }) : null, el('span', { text: t })]))),
      el('span', { class: 'run-go' }, isLive ? '발표 이어 하기' : '결과', icon('right', 16)));
  }

  // ---------- 템플릿 카드 ----------
  function tplCard(t, big) {
    const first = t.slides[t.cover || 0];
    const kinds = [...new Set(t.slides.filter((s) => s.type !== 'content').map((s) => TYPE_NAMES[s.type]))].slice(0, big ? 3 : 2);
    return el('button', { class: 'tpl', type: 'button', title: big ? null : t.desc, 'aria-haspopup': 'dialog', onclick: () => previewTemplate(t) },
      frame('div', { class: 'cover' }, () => cover(first, t.name, t.settings.theme, first.sample)),
      el('b', { text: t.name }), big ? el('p', { text: t.desc }) : null,
      el('span', { text: `${t.slides.length}장 · ${kinds.join(', ')}` }));
  }

  // 템플릿 미리보기: 큰 그림 한 장 + 차례대로 늘어선 슬라이드. 둘러보는 것만으로는 자료가 만들어지지 않는다.
  async function previewTemplate(t) {
    const big = el('div', { class: 'cover tp-big' });
    const said = el('p', { class: 'tp-cap', 'aria-live': 'polite' });
    const show = (i, focus) => {
      const s = t.slides[i];
      clear(big).append(cover(s, t.name, t.settings.theme, s.sample));
      put(clear(said), el('b', { text: `${i + 1}. ${TYPE_NAMES[s.type]}` }), ` ${LP.TYPES[s.type].help}`);
      rail.forEach((b, k) => { b.setAttribute('aria-pressed', String(k === i)); });
      if (focus) rail[i].focus();
      if (focus || i) rail[i].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    const rail = t.slides.map((s, i) => el('button', { class: 'tp-slide', type: 'button', 'aria-label': `${i + 1}번 슬라이드, ${TYPE_NAMES[s.type]}: ${s.question}`, onclick: () => show(i) },
      el('span', { class: 'cover' }, cover(s, t.name, t.settings.theme, s.sample)), el('span', { class: 'tp-no', text: String(i + 1) })));
    const more = () => {
      const [at, all, seen] = list.scrollWidth > list.clientWidth + 1 ? [list.scrollLeft, list.scrollWidth, list.clientWidth] : [list.scrollTop, list.scrollHeight, list.clientHeight];
      list.classList.toggle('more-before', at > 2);
      list.classList.toggle('more-after', all - at - seen > 2);
    };
    const list = el('div', { class: 'tp-rail', onscroll: more, onkeydown: (e) => {
      const at = rail.indexOf(document.activeElement);
      const to = /^Arrow(Down|Right)$/.test(e.key) ? at + 1 : /^Arrow(Up|Left)$/.test(e.key) ? at - 1 : -1;
      if (at < 0 || !rail[to]) return;
      e.preventDefault();
      show(to, true);
    } }, rail);
    const theme = LP.THEMES.find((x) => x.id === LP.themeOf(t.settings.theme)).name;
    const go = modal(t.name, [
      el('p', { class: 'tp-desc' }, t.desc, el('span', { text: `슬라이드 ${t.slides.length}장 · ${theme} 테마` })),
      el('div', { class: 'tp-view' }, el('div', { class: 'tp-main' }, big, said), list),
    ], [{ label: '닫기', value: false }, { label: '이 템플릿으로 시작', kind: 'primary', value: true, autofocus: true }], { wide: true });
    show(0);
    more();
    if (typeof ResizeObserver === 'function') new ResizeObserver(more).observe(list);
    if (await go) create({ title: t.name, settings: t.settings, slides: t.slides.map(({ type, question, config, notes }) => ({ type, question, config, notes })) });
  }

  // ---------- 발표 자료 카드 ----------
  function deckCard(p) {
    const runs = runsOf(p.id);
    const live = runs.find((s) => s.status === 'live');
    const ended = runs.filter((s) => s.status !== 'live');
    const edit = '/edit?id=' + p.id;
    const meta = el('p', { class: 'deck-meta' });
    if (live) meta.textContent = `참여 코드 ${fmtCode(live.code)} · ${fmtNum(live.joined)}명 참여 · ${fmtAgo(live.startedAt)} 시작`;
    else put(meta, `슬라이드 ${p.slideCount}장 · ${fmtAgo(p.updatedAt)} 수정`, ended.length ? [' · ', el('a', { href: ended.length === 1 ? '/results?s=' + ended[0].id : '#runs=' + p.id, text: `진행 ${ended.length}회`, title: '지난 결과 보기' })] : null);
    const more = el('button', { class: 'btn sm quiet deck-more', type: 'button', 'aria-label': `${p.title} 더 보기`, 'aria-haspopup': 'menu', onclick: (e) => menu(e.currentTarget, [
      live ? { label: '리모컨 열기', icon: 'phone', onclick: () => (location.href = '/remote?s=' + live.id) } : null,
      live ? { label: '새로 시작', icon: 'reset', onclick: () => start(p, 'again') } : null,
      ended.length ? { label: '지난 결과 보기', icon: 'table', onclick: () => (location.href = ended.length === 1 && !live ? '/results?s=' + ended[0].id : '/app#runs=' + p.id) } : null,
      live || ended.length ? '-' : null,
      { label: '이름 바꾸기', icon: 'edit', onclick: () => rename(p) },
      { label: '복제', icon: 'copy', onclick: () => duplicate(p) },
      { label: '삭제', icon: 'trash', danger: true, onclick: () => remove(p) },
    ]) }, icon('more', 18));
    return el('article', { class: 'deck' + (live ? ' is-live' : '') },
      frame('a', { class: 'deck-thumb cover', href: edit, tabindex: '-1', 'aria-hidden': 'true' }, () => cover(p.cover || p.first, p.title, p.theme)),
      el('div', { class: 'deck-body' },
        el('h3', { class: 'deck-head' }, el('a', { class: 'deck-title', href: edit, text: p.title, title: p.title }), live ? el('span', { class: 'badge live', text: '지금 진행 중' }) : null),
        meta),
      el('div', { class: 'deck-actions' },
        live ? el('a', { class: 'btn sm deck-start', href: '/present?s=' + live.id }, icon('play', 16), '발표 이어 하기')
          : el('button', { class: 'btn sm deck-start', type: 'button', onclick: () => start(p) }, icon('play', 16), '발표 시작'),
        el('a', { class: 'btn sm quiet', href: edit }, icon('edit', 16), '편집'),
        more));
  }

  // ---------- 보기: 내 발표 자료 ----------
  function newDeckBtn(label) {
    return el('button', { class: 'btn primary', id: 'new-deck', type: 'button', onclick: (e) => create(null, e.currentTarget) }, icon('plus', 18), label);
  }
  const footLinks = () => el('div', { class: 'foot-links' },
    el('a', { href: '/check', text: '접속 시험' }),
    el('button', { type: 'button', text: '비밀번호 바꾸기', onclick: changePassword }),
    el('a', { href: '/', text: '참여 코드로 들어가기' }));

  // 발표가 어떻게 흘러가는지 세 걸음. 처음 온 사람의 첫 화면과, 자료가 한두 개뿐이라 옆이 빈 홈에 놓는다.
  function guide(wide) {
    const step = (art, title, text) => el('li', null, el('div', { class: 'g-art', 'aria-hidden': 'true' }, art), el('div', null, el('b', { text: title }), el('p', { text })));
    const bar = (w, c) => el('i', { style: { width: w, '--c': `var(--c${c})` } });
    return el('section', { class: 'guide' + (wide ? ' wide' : '') },
      el('h2', { text: '발표는 이렇게 진행돼요' }),
      el('ol', null,
        step(el('div', { class: 'g-slide' }, bar('82%', 1), bar('54%', 2), bar('34%', 3)), '질문을 만들어요', '슬라이드 위에 바로 적으면 돼요.'),
        step(el('div', { class: 'g-code num', text: '751 259' }), '발표를 시작해요', '큰 화면에 참여 코드와 QR이 떠요.'),
        step(el('div', { class: 'ava-stack' }, ['5-3-1', '17-4-1', '8-0-3'].map((c) => Avatars.el(c))), '휴대폰으로 답해요', '응답이 바로 차트로 바뀌어요.')),
      el('a', { class: 'g-more', href: '/check' }, '발표할 PC에서 접속 시험 해 보기', icon('right', 16)));
  }

  function renderFirstRun() {
    put(page,
      el('div', { class: 'first-run' },
        el('div', { class: 'fr-hello' }, Avatars.face(LP.HOST),
          el('h1', { text: '첫 발표 자료를 만들어 볼까요?' }),
          el('p', { text: '질문 하나면 충분해요. 나머지는 발표하면서 채워도 돼요.' }),
          newDeckBtn('새 발표 자료 만들기')),
        guide()),
      el('section', null,
        el('div', { class: 'sec-h' }, el('h2', { text: '템플릿으로 빨리 시작하기' })),
        el('div', { class: 'tpls big' }, TEMPLATES.map((t) => tplCard(t, true)))),
      footLinks());
  }

  function sortedDecks() {
    const q = ui.q.trim().toLowerCase();
    let list = data.presentations.filter((p) => !q || p.title.toLowerCase().includes(q));
    const lastRun = (p) => Math.max(0, ...runsOf(p.id).map((s) => s.startedAt));
    if (ui.sort === 'name') list = [...list].sort((a, b) => a.title.localeCompare(b.title, 'ko'));
    else if (ui.sort === 'run') list = [...list].sort((a, b) => lastRun(b) - lastRun(a) || b.updatedAt - a.updatedAt);
    // 진행 중인 자료는 늘 맨 앞에
    return [...list.filter((p) => liveOf(p.id)), ...list.filter((p) => !liveOf(p.id))];
  }
  function renderHome() {
    const decks = data.presentations;
    if (!decks.length) return renderFirstRun();
    const ended = data.sessions.filter((s) => s.status !== 'live');
    const liveN = data.sessions.length - ended.length;
    put(page, el('div', { class: 'hd' },
      el('div', null, el('h1', { text: '내 발표 자료' }), el('p', { text: [`발표 자료 ${fmtNum(decks.length)}개`, ended.length ? `지난 진행 ${fmtNum(ended.length)}회` : '', liveN ? `지금 ${liveN}개 진행 중` : ''].filter(Boolean).join(' · ') })),
      el('div', { class: 'hd-acts' }, el('a', { class: 'btn quiet', href: '#templates' }, icon('tpl', 18), '템플릿으로 시작'), newDeckBtn('새 발표 자료'))));

    const many = decks.length > PAGE;
    const grid = el('div', { class: 'deck-grid' });
    const tail = el('div');
    const count = el('span', { class: 'count', role: 'status' });
    const draw = () => {
      const list = sortedDecks();
      const asList = many && ui.view === 'list';
      const shown = ui.all || ui.q || asList ? list : list.slice(0, PAGE);
      grid.classList.toggle('as-list', asList);
      clear(grid);
      clear(tail);
      for (const p of shown) grid.append(deckCard(p));
      if (decks.length < 3) grid.append(el('div', { class: 'guide-cell n' + decks.length }, guide(decks.length === 1)));
      count.textContent = ui.q ? `${fmtNum(decks.length)}개 중 ${fmtNum(list.length)}개` : '';
      if (!list.length) tail.append(el('div', { class: 'no-match' }, el('b', { text: '찾는 자료가 없어요' }), '다른 낱말로 찾아보거나 찾기 칸을 비워 주세요.'));
      else if (shown.length < list.length) tail.append(el('div', { class: 'more-row' }, el('button', { class: 'btn', type: 'button', text: `발표 자료 ${fmtNum(list.length - shown.length)}개 더 보기`, onclick: () => { ui.all = true; draw(); } })));
    };
    // 자료가 여러 줄을 넘기면 찾기와 줄 세우기를 내놓는다. 찾는 말이 남아 있으면 자료가 줄어도 둔다: 지울 칸도 없이 걸러진 채로 남지 않게
    if (decks.length > 6 || ui.q) {
      const input = el('input', { class: 'input', type: 'search', placeholder: '이름으로 찾기', 'aria-label': '발표 자료를 이름으로 찾기', value: ui.q, autocomplete: 'off', oninput: (e) => { ui.q = e.target.value; draw(); } });
      const seg = el('div', { class: 'seg', role: 'group', 'aria-label': '줄 세우기' }, [['recent', '최근 수정'], ['run', '최근 진행'], ['name', '이름']].map(([id, label]) =>
        el('button', { type: 'button', 'aria-pressed': String(ui.sort === id), text: label, onclick: (e) => { ui.sort = id; $$('button', seg).forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); draw(); } })));
      const views = many ? el('div', { class: 'seg seg-ic', role: 'group', 'aria-label': '보는 방식' }, [['grid', 'tpl', '표지로 보기'], ['list', 'tContent', '목록으로 보기']].map(([id, pic, label]) =>
        el('button', { type: 'button', 'aria-pressed': String(ui.view === id), 'aria-label': label, title: label, onclick: (e) => {
          ui.view = id;
          try { localStorage.setItem(VIEW_KEY, id); } catch (err) { /* 저장하지 못해도 지금 보기는 바뀐다 */ }
          $$('button', views).forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
          draw();
        } }, icon(pic, 18)))) : null;
      put(page, el('div', { class: 'tools' }, el('div', { class: 'search' }, glass(), input), count, el('div', { class: 'tools-r' }, seg, views)));
    }
    draw();
    put(page, grid, tail,
      el('div', { class: 'cols' },
        el('section', null,
          el('div', { class: 'sec-h' }, el('h2', { text: '템플릿으로 빨리 시작하기' }), el('a', { href: '#templates', text: '모두 보기' })),
          el('div', { class: 'tpls' }, TEMPLATES.slice(0, 4).map((t) => tplCard(t)))),
        el('section', null,
          el('div', { class: 'sec-h' }, el('h2', { text: '지난 진행' }), ended.length > 3 ? el('a', { href: '#runs', text: '모두 보기' }) : null),
          ended.length ? el('div', { class: 'runs' }, ended.slice(0, 3).map(runRow))
            : el('p', { class: 'runs-empty', text: '아직 끝난 발표가 없어요. 발표를 마치면 참여한 사람 수와 결과가 여기에 쌓여요.' }))),
      footLinks());
    return undefined;
  }

  // ---------- 보기: 템플릿 ----------
  function renderTemplates() {
    put(page, el('div', { class: 'hd' },
      el('div', null, el('h1', { text: '템플릿' }), el('p', { text: '먼저 안을 둘러보고 골라 주세요. 질문과 보기는 나중에 자유롭게 고칠 수 있어요.' })),
      el('div', { class: 'hd-acts' }, newDeckBtn('빈 자료로 시작'))),
      el('div', { class: 'tpls big' }, TEMPLATES.map((t) => tplCard(t, true))));
  }

  // ---------- 보기: 지난 결과 ----------
  function renderRuns(deckId) {
    const deck = deckId ? data.presentations.find((p) => p.id === deckId) : null;
    const all = data.sessions.filter((s) => !deckId || s.presentationId === deckId);
    const ended = all.filter((s) => s.status !== 'live');
    put(page, el('div', { class: 'hd' },
      el('div', null, el('h1', { text: '지난 결과' }), el('p', { text: all.length ? `끝난 발표 ${fmtNum(ended.length)}개` + (all.length > ended.length ? ` · 진행 중 ${all.length - ended.length}개` : '') : '발표를 마치면 결과가 여기에 쌓여요.' }))));
    const box = el('div');
    const draw = () => {
      const q = ui.runQ.trim().toLowerCase();
      const list = all.filter((s) => !q || s.title.toLowerCase().includes(q));
      clear(box);
      // 달마다 묶는다: 몇 년 몇 월인지는 묶음 제목이 말하고, 줄에는 날만 남는다. 진행 중인 발표는 맨 위에 따로 둔다.
      const groups = new Map();
      for (const s of [...list.filter((x) => x.status === 'live'), ...list.filter((x) => x.status !== 'live')]) {
        const d = new Date(s.startedAt);
        const key = s.status === 'live' ? '지금 진행 중' : `${d.getFullYear()}년 ${d.getMonth() + 1}월`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(s);
      }
      if (list.length) for (const [name, rows] of groups) box.append(el('section', { class: 'run-group' }, el('h2', null, name, el('span', { text: `${fmtNum(rows.length)}회` })), el('div', { class: 'runs full' }, rows.map(runRow))));
      else if (q) box.append(el('div', { class: 'no-match' }, el('b', { text: '찾는 발표가 없어요' }), '다른 낱말로 찾아보거나 찾기 칸을 비워 주세요.'));
    };
    const tools = el('div', { class: 'tools' });
    if (all.length > 6 || (all.length && ui.runQ)) tools.append(el('div', { class: 'search' }, glass(), el('input', { class: 'input', type: 'search', placeholder: '이름으로 찾기', 'aria-label': '지난 발표를 이름으로 찾기', value: ui.runQ, autocomplete: 'off', oninput: (e) => { ui.runQ = e.target.value; draw(); } })));
    if (deckId) tools.append(el('span', { class: 'filter-chip' }, `${deck ? deck.title : '지운 자료'}의 진행만 보는 중`, el('a', { class: 'icon-btn', href: '#runs', 'aria-label': '모든 발표 보기' }, icon('x', 16))));
    if (tools.firstChild) page.append(tools);
    if (!all.length) {
      page.append(LP.emptyState({ code: '13-4-1', title: '아직 끝난 발표가 없어요', text: '발표를 마치면 참여한 사람 수와 질문별 결과가 여기에 쌓여요.', action: el('a', { class: 'btn', href: '/app', text: '내 발표 자료로 가기' }) }));
      return;
    }
    draw();
    page.append(box);
  }

  // ---------- 보기 고르기 ----------
  const viewOf = () => {
    const h = location.hash.replace(/^#/, '');
    const [name, arg] = h.split('=');
    return { name: ['templates', 'runs', 'account'].includes(name) ? name : '', arg: arg ? decodeURIComponent(arg) : '' };
  };
  function render() {
    const v = viewOf();
    $$('.menu').forEach((m) => m.remove());
    page.classList.remove('is-loading');
    clear(page);
    const key = syncNav();
    document.title = '라이브폴 - ' + (key === 'templates' ? '템플릿' : key === 'runs' ? '지난 결과' : '내 발표 자료');
    if (key === 'templates') renderTemplates();
    else if (key === 'runs') renderRuns(v.arg);
    else renderHome();
    if (v.name === 'account') {
      history.replaceState(null, '', '/app');
      changePassword();
    }
  }
  let lastHash = location.hash;
  let runArg = viewOf().arg; // 어느 자료의 지난 결과를 보고 있었는지('' = 모든 자료)
  const onRoute = () => {
    if (location.hash === '#account') { // 계정 메뉴의 '비밀번호 바꾸기': 보기는 그대로 두고 대화창만 연다
      history.replaceState(null, '', '/app' + lastHash);
      changePassword();
      return;
    }
    if (location.hash === lastHash) return;
    lastHash = location.hash;
    const v = viewOf();
    if (v.name === 'runs' && v.arg !== runArg) { // 다른 자료의 결과를 보러 왔다: 앞에서 찾던 말로 거르면 결과가 없는 것처럼 보인다
      runArg = v.arg;
      ui.runQ = '';
    }
    $$('.modal-head .icon-btn').forEach((b) => b.click()); // 앞 보기에서 연 대화창은 그 보기와 함께 닫는다
    render();
    window.scrollTo(0, 0);
  };
  window.addEventListener('hashchange', onRoute);
  window.addEventListener('popstate', onRoute);
  // 같은 쪽 안에서 '내 발표 자료'(/app)로 갈 때는 새로 읽지 않고 보기만 바꾼다
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href="/app"]');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    if (location.hash) history.pushState(null, '', '/app');
    onRoute();
  });
  // 다른 탭에서 발표를 시작하거나 끝내고 돌아오면 목록을 새로 읽는다. 열린 대화창과 메뉴 밑은 바꾸지 않는다
  let loadedAt = Date.now();
  async function freshen() {
    if (document.visibilityState !== 'visible' || $('.modal') || $('.menu')) return;
    loadedAt = Date.now();
    const sought = ui.q + '\n' + ui.runQ;
    const d = await api('GET', '/api/presentations').catch(() => null);
    if (!d || JSON.stringify(d) === JSON.stringify(data) || $('.modal') || $('.menu')) return;
    if (sought !== ui.q + '\n' + ui.runQ) { // 읽어 오는 사이에 찾는 말을 치기 시작했다: 칸을 새로 그려 글자를 끊지 않고 다음에 돌아올 때 읽는다
      loadedAt = 0;
      return;
    }
    data = d;
    // 찾기 칸에 두었던 커서는 새로 그린 칸의 그 자리에 돌려 놓는다
    const was = document.activeElement;
    const at = was && was.matches('.search input') ? was.selectionStart : -1;
    render();
    const box = at < 0 ? null : $('.search input', page);
    if (box) {
      box.focus({ preventScroll: true });
      box.setSelectionRange(at, at);
    }
  }
  document.addEventListener('visibilitychange', () => { if (Date.now() - loadedAt >= 5000) freshen(); });
  // 브라우저의 뒤로 가기로 되살아난 쪽은 떠나던 모습 그대로다: 새 자료를 만들러 가며 꺼 둔 단추를 되돌리고 목록을 새로 읽는다
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    creating = false;
    const b = $('#new-deck');
    if (b) b.disabled = false;
    loadedAt = 0;
    freshen();
  });

  try {
    data = await api('GET', '/api/presentations');
    render();
  } catch (e) {
    page.classList.remove('is-loading');
    clear(page);
    page.append(LP.emptyState({ code: '19-3-5', title: '발표 자료를 불러오지 못했어요', text: e.message, action: el('button', { class: 'btn', type: 'button', text: '다시 불러오기', onclick: () => location.reload() }) }));
  }
})();
