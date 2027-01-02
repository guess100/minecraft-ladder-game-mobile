'use strict';
// 발표 자료 편집. 왼쪽 슬라이드 줄(실제 축소판) | 가운데 캔버스(실제 무대 슬라이드, 글자를 눌러 그 자리에서 고친다) | 오른쪽 속성 한 장(결과 모양 · 응답 · 진행).
// 캔버스와 축소판은 큰 화면과 같은 그림(viz.js)을 쓴다. 고칠 때마다 자동으로 저장하고, 지운 것은 되돌릴 수 있다.
(async function () {
  const { $, $$, el, put, clear, api, toast, qs, icon, modal, TYPES, THEMES, typeTile, topbar, reactionIcon, REACTIONS, qrSvg } = LP;
  const root = $('#root');
  const id = qs('id');
  if (!id) {
    location.replace('/app');
    return;
  }
  put(root, LP.loading('발표 자료를 불러오는 중이에요'));
  let user;
  let pres;
  try {
    user = await LP.requireUser();
    pres = await api('GET', '/api/presentations/' + id);
  } catch (e) {
    put(clear(root), topbar(user || null), LP.emptyState({ code: '20-0-5', title: '발표 자료를 열지 못했어요', text: e.message, action: el('a', { class: 'btn', href: '/app' }, '내 발표 자료로 가기') }));
    return;
  }

  // ===================================================================
  // 유형별 기본값과 규칙
  // ===================================================================
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
  const DEFAULTS = {
    choice: () => ({ options: ['', ''], multi: false, correct: [], layout: 'bars', percent: false }),
    wordcloud: () => ({ maxWords: 3, multi: false }),
    open: () => ({ maxLen: 150, multi: false, layout: 'grid', vote: false, votes: 3 }),
    scale: () => ({ items: ['', ''], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다', layout: 'bars' }),
    ranking: () => ({ options: ['', '', ''] }),
    points: () => ({ options: ['', '', ''] }),
    grid: () => ({ items: ['', ''], xLabel: '노력', yLabel: '효과', xLow: '적음', xHigh: '많음', yLow: '작음', yHigh: '큼' }),
    pin: () => ({ imageId: null, correct: null }),
    number: () => ({ min: 0, max: 100, step: 1, correct: null, margin: 0, unit: '' }),
    quiz: () => ({ mode: 'select', options: ['', '', '', ''], correct: [], answers: [''], seconds: 20, scoring: 'speed' }),
    qna: () => ({}),
    content: () => ({ layout: 'heading', body: '', imageId: null, big: '', author: '' }),
  };
  const POLLS = ['choice', 'wordcloud', 'open', 'scale', 'ranking', 'points', 'grid', 'pin', 'number'];
  const CONTENT_LAYOUTS = [['heading', '제목', '큰 제목과 한 줄 설명'], ['paragraph', '본문', '제목과 글'], ['bullets', '목록', '줄마다 항목 하나'], ['image', '이미지', '이미지를 크게'], ['quote', '인용', '한 문장을 강조'], ['number', '큰 숫자', '숫자 하나를 크게'], ['join', '참여 안내', 'QR과 참여 코드 보여 주기']];
  const IMAGE_LAYOUTS = ['heading', 'paragraph', 'bullets', 'image'];
  const ZW = '\u200b'; // 빈 글상자도 그려지게 잠깐 넣는 글자(그린 뒤 바로 지운다)
  const MAX_BULLETS = 8;
  const typeName = (s) => (s.type === 'quiz' ? (s.config.mode === 'type' ? '퀴즈 · 직접 입력' : '퀴즈') : s.type === 'content' ? (CONTENT_LAYOUTS.find((x) => x[0] === s.config.layout) || CONTENT_LAYOUTS[0])[1] : TYPES[s.type].name);
  const narrow = window.matchMedia('(max-width: 899px)'); // 속성이 시트로 내려가는 너비
  const phone = window.matchMedia('(max-width: 640px)'); // 캔버스 글자가 너무 작아 보기만 하는 너비

  // 정답 번호 묶음을 보기 목록의 변화(지우기, 끼워 넣기, 옮기기)에 맞춰 고친다.
  const marker = (c, single) => ({
    has: (i) => c.correct.includes(i),
    toggle: (i) => { c.correct = single ? [i] : c.correct.includes(i) ? c.correct.filter((x) => x !== i) : [...c.correct, i].sort((a, b) => a - b); },
    removed: (i) => { c.correct = c.correct.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)); },
    inserted: (i) => { c.correct = c.correct.map((x) => (x >= i ? x + 1 : x)); },
    swapped: (i, j) => { c.correct = c.correct.map((x) => (x === i ? j : x === j ? i : x)).sort((a, b) => a - b); },
  });
  // 화면에서만 기억하는 것(슬라이드 id): 퀴즈 정답을 여러 개 두게 켰는가, 객관식에 정답을 두려고 켰는가
  const multiRight = new Map();
  const wantsRight = new Map();
  const manyRight = (s) => (multiRight.has(s.id) ? multiRight.get(s.id) : s.config.correct.length > 1);
  const asksRight = (s) => s.config.correct.length > 0 || !!wantsRight.get(s.id);
  // 캔버스에서 고치는 목록(보기 · 항목 · 목록 줄). 없으면 null.
  function listOf(s) {
    const c = s.config;
    switch (s.type) {
      case 'choice': return { arr: c.options, noun: '보기', min: 2, max: 10, len: 80, mark: asksRight(s) ? marker(c, false) : null };
      case 'ranking':
      case 'points': return { arr: c.options, noun: '보기', min: 2, max: 10, len: 80 };
      case 'quiz': return c.mode === 'select' ? { arr: c.options, noun: '보기', min: 2, max: 6, len: 80, mark: marker(c, !manyRight(s)) } : null;
      case 'scale': return { arr: c.items, noun: '항목', min: 1, max: 8, len: 80 };
      case 'grid': return { arr: c.items, noun: '항목', min: 1, max: 8, len: 60 };
      case 'content': {
        if (c.layout !== 'bullets') return null;
        const arr = (c.body || '').split('\n');
        return { arr, noun: '항목', min: 1, max: Math.max(MAX_BULLETS, arr.length), len: 120, commit: () => { c.body = arr.join('\n'); } };
      }
      default: return null;
    }
  }

  // ===================================================================
  // 상태
  // ===================================================================
  // ?slide=3 으로 들어오면 그 장을 연다(목록에서 '발표 시작'이 막혔을 때 고칠 곳으로 데려온다)
  let sel = Math.min(pres.slides.length, Math.max(1, parseInt(qs('slide'), 10) || 1)) - 1;
  const cur = () => pres.slides[sel];
  const seedOf = (s) => { let h = 7; for (const ch of String(s.id || '')) h = (h * 31 + ch.charCodeAt(0)) % 9973; return 3 + (h % 40); };
  const fill = (arr, word) => (arr || []).map((o, i) => o || `${word} ${i + 1}`);

  // ----- 되돌리기 -----
  const snap = () => JSON.stringify({ title: pres.title, settings: pres.settings, slides: pres.slides });
  let hist = [{ j: snap(), sel: 0 }];
  let hi = 0;
  let histTimer = 0;
  function pushHist() {
    clearTimeout(histTimer);
    histTimer = 0;
    const j = snap();
    if (j === hist[hi].j) {
      hist[hi].sel = sel;
      return;
    }
    hist = hist.slice(0, hi + 1);
    hist.push({ j, sel });
    if (hist.length > 80) hist.shift();
    hi = hist.length - 1;
    paintUndo();
  }
  let histFrom = 0; // 쉬지 않고 오래 치면 3초마다 한 단계로 끊는다(한 번 되돌렸다고 긴 글이 통째로 사라지지 않게)
  const histSoon = () => {
    if (!histTimer) histFrom = Date.now();
    clearTimeout(histTimer);
    if (Date.now() - histFrom > 3000) pushHist();
    else histTimer = setTimeout(pushHist, 500);
  };
  // 목록을 바꾸는 일 앞에서 부른다: 치던 글을 먼저 한 단계로 묶고, 지금 고른 슬라이드를 기억한다.
  function before() {
    pushHist();
    hist[hi].sel = sel;
  }
  function travel(d) {
    pushHist();
    if (hi + d < 0 || hi + d >= hist.length) return false;
    const a = document.activeElement;
    const inMemo = a === memoInput;
    const at = isEdit(a) ? { key: a.dataset.ek, id: cur() && cur().id, caret: caretOf(a) } : null;
    hi += d;
    const data = JSON.parse(hist[hi].j);
    pres.title = data.title;
    pres.settings = data.settings;
    pres.slides = data.slides;
    sel = Math.max(0, Math.min(hist[hi].sel, pres.slides.length - 1));
    titleInput.value = pres.title;
    fitTitle();
    schedule();
    renderAll();
    paintUndo();
    if (at && cur() && cur().id === at.id) focusEdit(at.key, at.caret); // 치던 자리로 돌아간다
    if (inMemo) memoInput.focus({ preventScroll: true });
    return true;
  }
  const undo = () => travel(-1);
  const redo = () => travel(1);

  // ===================================================================
  // 뼈대
  // ===================================================================
  const titleInput = el('input', { type: 'text', class: 'title-input', maxlength: '80', value: pres.title, placeholder: '발표 제목', 'aria-label': '발표 제목', oninput: () => {
    pres.title = titleInput.value;
    fitTitle();
    if (cv.title) cv.title.textContent = pres.title || '제목 없는 발표';
    typed();
  } });
  const titleMirror = el('span', { class: 'title-mirror', 'aria-hidden': 'true' });
  const fitTitle = () => {
    titleMirror.textContent = titleInput.value || titleInput.placeholder;
    titleInput.style.width = Math.ceil(titleMirror.getBoundingClientRect().width) + 22 + 'px';
  };
  const saveState = el('span', { class: 'save-state', role: 'status', 'aria-live': 'polite' });
  const undoBtn = el('button', { class: 'icon-btn ed-undo', type: 'button', 'aria-label': '되돌리기', title: '되돌리기 (Ctrl+Z)', onclick: () => undo() }, icon('undo', 18));
  const redoBtn = el('button', { class: 'icon-btn ed-redo', type: 'button', 'aria-label': '다시 하기', title: '다시 하기 (Ctrl+Shift+Z)', onclick: () => redo() }, icon('redo', 18));
  const paintUndo = () => {
    undoBtn.disabled = hi <= 0;
    redoBtn.disabled = hi >= hist.length - 1;
  };
  const startBtn = el('button', { class: 'btn primary', id: 'start-btn', type: 'button', onclick: start }, icon('play', 16), el('span', { text: '발표 시작' }));
  const settingsBtn = el('button', { class: 'btn quiet', id: 'settings-btn', type: 'button', 'aria-label': '테마 · 설정', title: '테마, 진행 방식, 질문 받기, 반응', onclick: openSettings }, icon('palette', 18), el('span', { text: '테마 · 설정' }));
  // 시작하기 전에 채울 곳이 몇 장인지 시작 단추 옆에서 미리 알린다. 누르면 어디인지 보여 주고 그 슬라이드로 간다
  const todoBtn = el('button', { class: 'btn quiet ed-todo hidden', id: 'todo-btn', type: 'button', onclick: () => LP.menu(todoBtn, todos().map((x) => ({ label: `${x.i + 1}번 · ${x.why}`, icon: TYPES[pres.slides[x.i].type].icon, onclick: () => goFix(x.i) }))) });
  const slidesBox = el('div', { class: 'ed-slides', role: 'group', 'aria-label': '슬라이드. 위아래 화살표로 고르고, Alt와 화살표로 옮겨요' });
  const railHead = el('div', { class: 'ed-rail-head hidden' }, el('span'), el('button', { class: 'btn sm quiet', id: 'overview-btn', type: 'button', title: '모든 슬라이드를 한 화면에서 보고 순서를 바꿔요', 'aria-label': '한눈에 보기', onclick: openOverview }, icon('tpl', 16), el('span', { text: '한눈에 보기' })));
  const note = el('div', { class: 'ed-notes' }); // 머리글 바로 아래 알림 줄: 지금 진행 중, 다른 창에서 고침
  const addBtn = el('button', { class: 'btn block', id: 'add-slide', type: 'button', onclick: () => pickType((t, extra) => addSlide(t, extra), null, { adding: true }) }, icon('plus', 18), el('span', { text: '슬라이드 추가' }));
  const bench = el('main', { class: 'ed-bench' });
  const panel = el('div', { class: 'ed-panel' });
  const inspHome = el('aside', { class: 'ed-insp', 'aria-label': '슬라이드 설정' }, panel);
  const bar = topbar(user, [titleInput, titleMirror, saveState], [undoBtn, redoBtn, settingsBtn, todoBtn, startBtn]);
  put(clear(root), bar, note,
    el('div', { class: 'ed' },
      el('aside', { class: 'ed-rail', 'aria-label': '슬라이드 목록' }, railHead, slidesBox, el('div', { class: 'ed-add' }, addBtn)),
      bench, inspHome));
  fitTitle();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitTitle);

  // ===================================================================
  // 저장: 고치면 0.6초 뒤에 저장한다. 실패하면 알리고, 간격을 늘려 가며 다시 해 본다.
  // ===================================================================
  let saveTimer = 0;
  let retryTimer = 0;
  let saveSeq = 0;
  let savePromise = Promise.resolve();
  let dirty = false;
  let failed = 0;
  let saveError = '';
  let base = pres.updatedAt; // 마지막으로 불러오거나 저장한 판. 그사이 다른 창이 고쳤는지 서버가 이것으로 가려낸다
  let conflict = false; // 다른 창에서 고쳤다: 어느 쪽을 남길지 고를 때까지 저장을 멈춘다
  let live = pres.live || null; // 이 자료로 지금 진행 중인 발표
  function paintSave() {
    clear(saveState);
    if (conflict) {
      saveState.classList.add('bad');
      saveState.removeAttribute('title');
      put(saveState, icon('alert', 16), el('span', { text: '저장을 멈췄어요' }));
      return;
    }
    saveState.classList.toggle('bad', failed > 0 && dirty);
    if (failed > 0 && dirty) {
      saveState.title = saveError;
      put(saveState, icon('alert', 16), el('span', { text: '저장하지 못했어요' }), el('button', { class: 'btn sm', type: 'button', text: '다시 시도', onclick: () => save() }));
    } else {
      saveState.removeAttribute('title');
      if (dirty) put(saveState, el('span', { text: '저장 중…' }));
      else put(saveState, icon('cloudOk', 16), el('span', { text: '저장됨' }));
    }
  }
  function schedule() {
    dirty = true;
    clearTimeout(saveTimer);
    clearTimeout(retryTimer);
    if (conflict) return;
    saveTimer = setTimeout(save, 600);
    if (!failed) paintSave();
  }
  function save() {
    clearTimeout(saveTimer);
    clearTimeout(retryTimer);
    saveTimer = 0;
    const mine = ++saveSeq;
    savePromise = savePromise.then(async () => {
      if (mine !== saveSeq || conflict) return; // 더 새 저장이 줄 서 있거나, 어느 쪽을 남길지 아직 고르지 않았다
      try {
        const r = await api('PUT', '/api/presentations/' + id, { title: pres.title, settings: pres.settings, slides: pres.slides, base });
        base = r.updatedAt;
        failed = 0;
        if (mine === saveSeq && !saveTimer) dirty = false;
      } catch (e) {
        if (e.data && e.data.conflict) {
          conflict = true;
          failed = 0;
          paintNotes();
          paintSave();
          return;
        }
        failed++;
        saveError = e.status ? e.message : '서버에 닿지 못했어요. 인터넷 연결을 확인해 주세요.';
        if (failed === 1) toast(e.status ? '저장하지 못했어요. ' + e.message : '저장하지 못했어요. 연결되면 다시 저장할게요.', true);
        if (mine === saveSeq && !saveTimer) retryTimer = setTimeout(save, Math.min(30000, 2000 * 2 ** (failed - 1)));
      }
      paintSave();
    });
    return savePromise;
  }
  paintSave();
  // ----- 다른 창에서 고쳤을 때 · 지금 진행 중일 때: 머리글 아래 한 줄 -----
  async function takeTheirs() {
    try {
      const fresh = await api('GET', '/api/presentations/' + id);
      const keep = cur() && cur().id;
      pres.title = fresh.title;
      pres.settings = fresh.settings;
      pres.slides = fresh.slides;
      base = fresh.updatedAt;
      live = fresh.live;
      conflict = false;
      dirty = false;
      clearTimeout(histTimer);
      histTimer = 0;
      sel = Math.max(0, pres.slides.findIndex((s) => s.id === keep));
      hist = [{ j: snap(), sel }];
      hi = 0;
      titleInput.value = pres.title;
      fitTitle();
      paintSave();
      paintNotes();
      renderAll();
      return true;
    } catch (e) {
      toast(e.message, true);
      return false;
    }
  }
  function keepMine() {
    base = undefined; // base 없이 보내면 서버가 그대로 덮어쓴다
    conflict = false;
    dirty = true;
    paintNotes();
    save();
  }
  function paintNotes() {
    clear(note);
    if (conflict) {
      put(note, el('div', { class: 'ed-note is-warn', role: 'alert' }, icon('alert', 20),
        el('p', null, el('b', { text: '다른 창에서 이 자료를 고쳤어요' }), el('span', { text: '어느 쪽을 남길지 고를 때까지 저장하지 않아요.' })),
        el('button', { class: 'btn sm', type: 'button', text: '새로 불러오기', title: '다른 창에서 고친 내용으로 바꿔요. 이 창에서 저장하지 못한 내용은 사라져요', onclick: async () => { if (await takeTheirs()) toast('다른 창에서 고친 내용을 불러왔어요'); } }),
        el('button', { class: 'btn sm', type: 'button', text: '내 것으로 덮어쓰기', title: '이 창의 내용으로 저장해요. 다른 창에서 고친 내용은 사라져요', onclick: keepMine })));
    } else if (live) {
      put(note, el('div', { class: 'ed-note is-live' }, el('span', { class: 'badge live', text: '지금 진행 중' }),
        el('p', null, el('b', { text: `참여 코드 ${LP.fmtCode(live.code)}` }), el('span', { text: '여기서 고친 내용은 다음에 시작하는 발표부터 보여요.' })),
        el('button', { class: 'btn sm quiet', type: 'button', text: '고친 내용으로 새로 시작', onclick: () => start(true) })));
    }
    startBtn.lastChild.textContent = live ? '발표 이어 하기' : '발표 시작';
  }
  // 이 창으로 돌아오면 그사이 바뀐 것을 살핀다: 진행 중인지, 다른 창에서 고쳤는지(여기서 고친 것이 없으면 조용히 새 판을 연다)
  let peekAt = Date.now();
  async function peek() {
    if (document.hidden || conflict || Date.now() - peekAt < 3000) return;
    peekAt = Date.now();
    try {
      const fresh = await api('GET', '/api/presentations/' + id);
      if (JSON.stringify(fresh.live) !== JSON.stringify(live)) {
        live = fresh.live;
        paintNotes();
      }
      if (!dirty && base !== undefined && fresh.updatedAt !== base && await takeTheirs()) toast('다른 창에서 고친 내용을 불러왔어요');
    } catch (e) { /* 연결이 끊겼으면 저장할 때 알린다 */ }
  }
  window.addEventListener('focus', peek);
  window.addEventListener('online', () => { if (dirty && failed) save(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) peek();
    else if (saveTimer) save();
  });
  const onLeave = (e) => {
    if (!dirty) return;
    if (saveTimer) save();
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('beforeunload', onLeave);
  // 목록으로 나갈 때는 먼저 저장을 끝낸다(경고 없이 안전하게).
  for (const a of $$('a[href="/app"]', bar)) {
    a.addEventListener('click', async (e) => {
      if (!dirty) return;
      e.preventDefault();
      await save();
      if (dirty) toast(conflict ? '먼저 어느 쪽을 남길지 골라 주세요.' : '아직 저장하지 못했어요. 연결을 확인해 주세요.', true);
      else location.href = '/app';
    });
  }
  // 슬라이드로 가서 비어 있는 첫 칸에 커서를 둔다
  function goFix(i) {
    select(i, true);
    const s = cur();
    if (!s) return;
    if (narrow.matches) {
      openSheet();
      return;
    }
    const why = problemOf(s);
    const gap = cvStage.querySelector('.cv-edit:empty');
    if (why && gap && !/정답|이미지|최댓값/.test(why)) focusEdit(gap.dataset.ek);
    else focusQuestion();
  }
  async function start(anew) {
    const fresh = anew === true;
    startBtn.disabled = true;
    if (dirty && !conflict) await save();
    if (dirty && !(live && !fresh)) {
      toast(conflict ? '먼저 어느 쪽을 남길지 골라 주세요.' : '저장한 뒤에 시작할 수 있어요. 연결을 확인해 주세요.', true);
      startBtn.disabled = false;
      return;
    }
    if (live && !fresh) {
      if (conflict || dirty) window.removeEventListener('beforeunload', onLeave);
      location.href = '/present?s=' + live.id;
      return;
    }
    const ok = await LP.startPresentation(id, goFix);
    if (!ok) startBtn.disabled = false;
  }

  // 글을 치는 동안: 저장 예약, 축소판 곧 새로 그리기, 되돌리기 단계는 잠깐 쉬면 하나로.
  let thumbTimer = 0;
  function typed() {
    schedule();
    histSoon();
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(refreshThumb, 220);
  }
  // 구조가 바뀌는 일(보기 추가·삭제, 모양, 스위치) 뒤에: 바로 한 단계로 남기고 다시 그린다.
  function changed(o) {
    const opt = o || {};
    schedule();
    pushHist();
    renderTools();
    drawCanvas();
    refreshThumb();
    if (opt.panel !== false) renderPanel();
    if (opt.rail) renderList();
  }

  // ===================================================================
  // 슬라이드가 발표를 시작할 수 있는 상태인지(서버의 시작 검사와 같은 규칙). 문제가 있으면 한 줄로 돌려준다.
  // ===================================================================
  function problemOf(s) {
    const c = s.config;
    const count = (arr) => (arr || []).filter(Boolean).length;
    if (s.type !== 'content' && !s.question) return '질문을 적어 주세요';
    switch (s.type) {
      case 'content': return c.layout === 'join' || s.question || c.body || c.imageId || c.big ? '' : '내용이 비어 있어요';
      case 'choice':
      case 'ranking':
      case 'points': return count(c.options) >= 2 ? '' : '보기를 2개 이상 적어 주세요';
      case 'scale':
      case 'grid': return count(c.items) >= 1 ? '' : '항목을 1개 이상 적어 주세요';
      case 'pin': return c.imageId ? '' : '이미지를 올려 주세요';
      case 'number': return !(c.max > c.min) ? '최댓값은 최솟값보다 커야 해요' : c.correct !== null && c.correct !== '' && (c.correct < c.min || c.correct > c.max) ? '정답이 범위 밖에 있어요' : '';
      case 'quiz':
        if (c.mode === 'select') return count(c.options) < 2 ? '보기를 2개 이상 적어 주세요' : !c.correct.some((i) => c.options[i]) ? '정답을 골라 주세요' : '';
        return count(c.answers) >= 1 ? '' : '정답으로 인정할 답을 적어 주세요';
      default: return '';
    }
  }
  const todos = () => pres.slides.map((s, i) => ({ i, why: problemOf(s) })).filter((x) => x.why);
  function paintTodo() {
    const n = todos().length;
    todoBtn.classList.toggle('hidden', !n);
    if (!n || todoBtn.dataset.n === String(n)) return;
    todoBtn.dataset.n = String(n);
    todoBtn.setAttribute('aria-label', `채울 곳이 있는 슬라이드 ${n}장`);
    todoBtn.title = '발표를 시작하기 전에 채울 곳이 있어요';
    put(clear(todoBtn), el('i', { class: 'warn-dot' }), el('span', null, el('span', { class: 'wide-only', text: '채울 슬라이드 ' }), el('b', { text: `${n}장` })));
  }

  // ===================================================================
  // 유형 고르기: 유형마다 실제 축소판을 보여 준다
  // ===================================================================
  const SAMPLE = {
    choice: { question: '점심 회식 메뉴를 골라 주세요', config: { options: ['한식', '중식', '일식', '양식'] } },
    wordcloud: { question: '우리 팀을 한 단어로 말하면?', config: {} },
    open: { question: '올해 가장 뿌듯했던 순간은?', config: { layout: 'grid' } },
    scale: { question: '지난 분기 협업은 어땠나요?', config: { items: ['의견을 편하게 말했다', '도움을 쉽게 받았다', '회의가 알맞았다'], max: 5 } },
    ranking: { question: '다음 분기 우선순위는?', config: { options: ['고객 경험', '업무 자동화', '신규 채용', '사내 교육'] } },
    qna: { question: '무엇이든 물어보세요', config: {} },
    quiz: { question: '우리 회사 창립 연도는?', config: { mode: 'select', options: ['1995년', '2001년', '2008년', '2015년'], correct: [] } },
    quizType: { question: '대한민국의 수도는?', config: { mode: 'type', answers: ['서울'] } },
    points: { question: '예산 100점을 나눠 주세요', config: { options: ['교육', '장비', '복지', '행사'] } },
    grid: { question: '과제를 평가해 주세요', config: { items: ['배포 자동화', '문서 정리', '온보딩'], xLabel: '노력', yLabel: '효과', xLow: '적음', xHigh: '많음', yLow: '작음', yHigh: '큼' } },
    pin: { question: '가장 좋아하는 자리는?', config: { imageId: null } },
    numberQ: { question: '우리 팀 평균 근속 연수는?', config: { min: 0, max: 20, step: 1, unit: '년', correct: null } },
    heading: { question: '함께 돌아보고, 다음을 정해요', config: { body: '휴대폰으로 참여해 주세요' } },
    paragraph: { question: '오늘의 목표', config: { body: '지난 분기를 함께 돌아보고 다음 분기에 집중할 일을 세 가지로 좁혀요.' } },
    bullets: { question: '오늘의 순서', config: { body: '지난 분기 돌아보기\n우선순위 정하기\n질문과 답' } },
    image: { question: '새 사무실 배치도', config: {} },
    quote: { question: '', config: { body: '빨리 가려면 혼자 가고, 멀리 가려면 함께 가라', author: '아프리카 속담' } },
    number: { question: '', config: { big: '87%', body: '다시 참여하고 싶다고 답한 사람' } },
    join: { question: '', config: {} },
  };
  const sampleSlide = (type, extra, key) => {
    const src = SAMPLE[key] || SAMPLE[type] || { question: '', config: {} };
    return { id: 'pick-' + key, type, question: src.question, config: Object.assign(DEFAULTS[type](), extra, src.config) };
  };
  function pickType(onPick, title, opts) {
    const o = opts || {};
    let close;
    const theme = pres.settings.theme;
    const card = (type, extra, name, help, key) => el('button', { class: 'type-card' + (o.current === key ? ' on' : ''), type: 'button', 'aria-current': o.current === key ? 'true' : null, onclick: () => { close(); onPick(type, extra); } },
      el('span', { class: 'cover' }, LP.mini(sampleSlide(type, extra, key), '', key === 'quiz' ? { theme, tally: null } : { theme, seed: 11 })), el('b', { text: name }), el('small', { text: help }));
    const plain = (t) => card(t, null, TYPES[t].name, TYPES[t].help, t === 'number' ? 'numberQ' : t);
    const files = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', multiple: true, class: 'hidden', onchange: async (e) => { close(); importImages([...e.target.files]); } });
    const groups = [
      ['자주 쓰는 질문', ['choice', 'wordcloud', 'open', 'scale', 'ranking', 'qna'].map(plain)],
      ['퀴즈', [card('quiz', { mode: 'select' }, '퀴즈 · 보기에서 고르기', '정답을 골라 맞히기', 'quiz'), card('quiz', { mode: 'type' }, '퀴즈 · 직접 입력', '답을 써서 맞히기', 'quizType')]],
      ['더 많은 질문', ['points', 'grid', 'pin', 'number'].map(plain)],
      ['내용 슬라이드', [
        ...CONTENT_LAYOUTS.map(([layout, n, h]) => card('content', { layout }, n, h, layout)),
        o.adding ? el('button', { class: 'type-card is-import', type: 'button', onclick: () => files.click() }, el('span', { class: 'cover' }, icon('image', 28)), el('b', { text: '이미지 여러 장' }), el('small', { text: '고른 이미지마다 슬라이드 하나' }), files) : null,
      ]],
    ];
    const body = el('div', { class: 'type-groups' }, groups.map(([name, cards]) => el('section', { class: 'type-group' }, el('h3', { text: name }), el('div', { class: 'type-grid' }, cards))));
    dialogOpens();
    modal(title || '어떤 슬라이드를 추가할까요?', body, [], { wide: true, onOpen: (c) => (close = c) });
    scrollCue(body);
    const on = body.querySelector('.type-card.on');
    (on || body.querySelector('.type-card')).focus();
  }
  const keyOfType = (s) => (s.type === 'quiz' ? (s.config.mode === 'type' ? 'quizType' : 'quiz') : s.type === 'content' ? s.config.layout : s.type);

  function addSlide(type, extra, copy) {
    if (pres.slides.length >= 60) return toast('슬라이드는 60장까지 만들 수 있어요.', true);
    before();
    const s = copy || { id: newId(), type, question: '', notes: '', config: Object.assign(DEFAULTS[type](), extra) };
    pres.slides.splice(Math.min(pres.slides.length, sel + 1), 0, s);
    sel = Math.min(sel + 1, pres.slides.length - 1);
    schedule();
    pushHist();
    renderAll();
    focusQuestion();
    return undefined;
  }
  function duplicate(i) {
    if (Number.isInteger(i)) sel = i;
    const s = cur();
    if (s) addSlide(s.type, null, Object.assign(JSON.parse(JSON.stringify(s)), { id: newId() }));
  }
  function removeSlide(i) {
    if (!pres.slides[i]) return;
    before();
    pres.slides.splice(i, 1);
    if (sel > i || sel >= pres.slides.length) sel = Math.max(0, sel - 1);
    schedule();
    pushHist();
    renderAll();
    notice('슬라이드를 지웠어요', '되돌리기', undo);
  }
  function moveSlide(from, to) {
    if (from === to || from < 0 || to < 0 || from >= pres.slides.length || to >= pres.slides.length) return;
    before();
    const keep = cur();
    const [moved] = pres.slides.splice(from, 1);
    pres.slides.splice(to, 0, moved);
    sel = pres.slides.indexOf(keep);
    schedule();
    pushHist();
    renderAll();
  }
  const typeCache = new WeakMap(); // 유형을 바꿨다 돌아오면 예전 설정을 되살린다
  function changeType(type, extra) {
    const s = cur();
    if (!s) return;
    before();
    const old = s.config;
    let memo = typeCache.get(s);
    if (!memo) typeCache.set(s, (memo = {}));
    memo[s.type] = old;
    const c = Object.assign(DEFAULTS[type](), memo[type], extra);
    const list = (old.options || old.items || []).filter(Boolean);
    if (list.length && !memo[type]) {
      if ('options' in c) c.options = list.slice(0, type === 'quiz' ? 6 : 10);
      if ('items' in c) c.items = list.slice(0, 8);
    }
    if (Array.isArray(c.correct)) c.correct = memo[type] ? c.correct.filter((i) => i < (c.options || []).length) : []; // 정답은 사람이 고른다
    if (type === 'content' && s.type === 'content') Object.assign(c, { body: old.body, imageId: old.imageId, big: old.big, author: old.author }, extra);
    if ('imageId' in c && old.imageId && !c.imageId) c.imageId = old.imageId;
    s.type = type;
    s.config = c;
    changed({ rail: true });
  }
  async function importImages(list) {
    let done = 0;
    before();
    for (const f of list) {
      if (pres.slides.length >= 60) {
        toast('슬라이드는 60장까지 만들 수 있어요.', true);
        break;
      }
      try {
        const imageId = await upload(f);
        pres.slides.push({ id: newId(), type: 'content', question: '', notes: '', config: Object.assign(DEFAULTS.content(), { layout: 'image', imageId }) });
        done++;
      } catch (err) {
        toast(`${f.name}: ${err.message}`, true);
      }
    }
    if (done) {
      sel = pres.slides.length - done;
      schedule();
      pushHist();
      renderAll();
      toast(`이미지 ${done}장을 슬라이드로 가져왔어요`);
    }
  }

  // 대화창이 열리면 되돌리기 알림은 치운다(아래쪽 버튼을 가린다). 되돌리기는 머리글 단추와 Ctrl+Z로 남아 있다.
  const dialogOpens = () => $$('.toast.has-act').forEach((t) => t.remove());
  // 대화창 내용이 길어 스크롤되면 아래에 더 있다는 표시를 낸다
  function scrollCue(inner) {
    const box = inner.closest('.modal-body');
    if (!box) return;
    box.classList.add('scroll-cue');
    const paint = () => box.classList.toggle('more', box.scrollHeight - box.scrollTop - box.clientHeight > 8);
    box.addEventListener('scroll', paint, { passive: true });
    paint();
    setTimeout(paint, 300);
  }
  // 알림에 버튼 하나를 붙인다(지운 것 되돌리기). 보통 알림보다 오래 떠 있는다.
  const notice = (msg, label, fn) => toast(msg, { action: { label, onclick: fn } });

  // ===================================================================
  // 왼쪽: 슬라이드 줄. 축소판은 큰 화면과 같은 그림이다.
  // ===================================================================
  // 축소판과 캔버스가 함께 쓰는 예시 응답
  function tallyOf(s, view) {
    const c = s.config;
    if (s.type === 'content' || s.type === 'qna') return null;
    if (s.type === 'pin' && !c.imageId) return null; // 이미지가 없으면 핀도 없다
    const t = Viz.sample(view, seedOf(s));
    if (!t) return t;
    if (s.type === 'open' && c.vote && t.items) {
      t.voted = true; // 공감 투표를 켠 슬라이드는 투표가 끝난 모습으로
      t.items.forEach((it, i) => { it.votes = Math.max(0, 7 - i * 2); });
    }
    if (s.type === 'points' && t.sums) {
      // 편집 중에는 적은 순서 그대로 보이게(점수순으로 뒤섞이면 어느 보기를 고치는지 헷갈린다)
      t.sums.sort((a, b) => b - a);
      t.order = t.sums.map((_, i) => i);
      t.avg = t.sums.map((x) => Math.round(x / 10));
    }
    if (s.type === 'pin' && c.correct) {
      t.correct = c.correct;
      t.hit = 5;
    }
    if (s.type === 'number' && c.correct !== null && c.correct !== '') {
      t.correct = Number(c.correct);
      t.margin = Number(c.margin) || 0;
      t.hit = 4;
    }
    return t;
  }
  // 축소판용: 빈 보기는 "보기 1"처럼 채워서 보여 준다
  function filledView(s) {
    const c = s.config;
    const config = Object.assign({}, c);
    if (c.options) config.options = fill(c.options, '보기');
    if (c.items) config.items = fill(c.items, '항목');
    if (s.type === 'choice') config.correct = []; // 정답 공개 전의 모습
    return { id: s.id, type: s.type, question: s.question, config };
  }
  const thumbs = new Map(); // id → {sig, node}
  function frameOf(s) {
    const sig = pres.settings.theme + JSON.stringify([s.type, s.question, s.config]);
    const hit = thumbs.get(s.id);
    if (hit && hit.sig === sig) return hit.node;
    const view = filledView(s);
    const isQuizQ = s.type === 'quiz' && s.config.mode === 'select';
    const node = el('span', { class: 'frame' }, LP.mini(view, s.type === 'content' ? '' : '질문을 입력해 주세요', { theme: pres.settings.theme, tally: isQuizQ ? null : tallyOf(s, view) }));
    thumbs.set(s.id, { sig, node });
    return node;
  }
  let dragFrom = -1;
  const thumbAt = (i) => (slidesBox.children[i] ? slidesBox.children[i].querySelector('.ed-thumb') : null);
  const warnDot = (why) => (why ? el('i', { class: 'warn-dot', title: why }) : null);
  // 슬라이드 하나에 하는 일. 줄의 ⋯ 단추와 오른쪽 단추 누르기가 같은 메뉴를 연다(손가락으로도 순서를 바꿀 수 있다)
  function slideMenu(anchor, i) {
    const last = pres.slides.length - 1;
    const go = (to) => () => {
      moveSlide(i, to);
      if (thumbAt(to)) thumbAt(to).focus();
    };
    LP.menu(anchor, [
      { label: '복제', icon: 'copy', onclick: () => duplicate(i) },
      i > 0 ? { label: narrow.matches ? '앞으로 옮기기' : '위로 옮기기', icon: narrow.matches ? 'arrowLeft' : 'arrowUp', onclick: go(i - 1) } : null,
      i < last ? { label: narrow.matches ? '뒤로 옮기기' : '아래로 옮기기', icon: narrow.matches ? 'arrowRight' : 'arrowDown', onclick: go(i + 1) } : null,
      i > 1 ? { label: '맨 처음으로', icon: 'undo', onclick: go(0) } : null,
      i < last - 1 ? { label: '맨 끝으로', icon: 'redo', onclick: go(last) } : null,
      '-',
      { label: '삭제', icon: 'trash', danger: true, onclick: () => removeSlide(i) },
    ]);
  }
  // 끌어 옮기기(줄과 한눈에 보기가 함께 쓴다)
  function draggable(node, i, done) {
    node.draggable = true;
    node.addEventListener('dragstart', (e) => {
      dragFrom = i;
      node.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(i));
    });
    node.addEventListener('dragend', () => {
      dragFrom = -1;
      node.classList.remove('dragging');
      done();
    });
  }
  function renderList() {
    const hadFocus = slidesBox.contains(document.activeElement);
    clear(slidesBox);
    const alive = new Set();
    pres.slides.forEach((s, i) => {
      alive.add(s.id);
      const why = problemOf(s);
      const t = el('button', { class: 'ed-thumb' + (i === sel ? ' on' : ''), type: 'button', 'aria-label': `${i + 1}번 슬라이드, ${typeName(s)}${why ? ', ' + why : ''}`, 'aria-current': i === sel ? 'true' : null, tabindex: i === sel ? '0' : '-1', title: why || null, onclick: () => select(i) },
        el('span', { class: 'side' }, el('span', { class: 'n', text: String(i + 1) }), icon(TYPES[s.type].icon, 14), warnDot(why)), frameOf(s));
      const item = el('div', { class: 'ed-item' + (i === sel ? ' on' : ''), oncontextmenu: (e) => {
        e.preventDefault();
        slideMenu({ getBoundingClientRect: () => ({ bottom: e.clientY - 4, right: e.clientX + 190 }), isConnected: false }, i);
      } }, t, el('button', { class: 'ed-more', type: 'button', tabindex: i === sel ? '0' : '-1', 'aria-label': `${i + 1}번 슬라이드 메뉴`, 'aria-haspopup': 'menu', title: '복제, 옮기기, 삭제', onclick: (e) => slideMenu(e.currentTarget, i) }, icon('more', 18)));
      draggable(t, i, () => dropMark(-1));
      slidesBox.append(item);
    });
    for (const k of [...thumbs.keys()]) if (!alive.has(k)) thumbs.delete(k);
    railHead.classList.toggle('hidden', pres.slides.length < 10);
    railHead.firstChild.textContent = `${pres.slides.length}장`;
    paintTodo();
    const on = thumbAt(sel);
    if (on) {
      on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (hadFocus) on.focus();
    }
  }
  function refreshThumb() {
    clearTimeout(thumbTimer);
    const s = cur();
    const t = thumbAt(sel);
    if (!s || !t) return;
    const node = frameOf(s);
    if (t.lastChild !== node) t.replaceChild(node, t.lastChild);
    const why = problemOf(s);
    const side = t.firstChild;
    const dot = side.querySelector('.warn-dot');
    if (why && !dot) side.append(warnDot(why));
    else if (!why && dot) dot.remove();
    if (why) t.title = why;
    else t.removeAttribute('title');
    paintTodo();
    refreshWhy();
  }
  // 슬라이드가 많을 때: 모두를 한 화면에 놓고 고르거나 끌어서 순서를 바꾼다
  function openOverview() {
    let close;
    const grid = el('div', { class: 'ov-grid', role: 'group', 'aria-label': '모든 슬라이드' });
    const paint = (focusAt) => {
      clear(grid);
      pres.slides.forEach((s, i) => {
        const why = problemOf(s);
        const view = filledView(s);
        const b = el('button', { class: 'ov-card' + (i === sel ? ' on' : ''), type: 'button', 'aria-label': `${i + 1}번 슬라이드, ${typeName(s)}${why ? ', ' + why : ''}`, 'aria-current': i === sel ? 'true' : null,
          onclick: () => {
            close();
            select(i, true);
          },
          onkeydown: (e) => {
            if (!e.altKey || !/^Arrow/.test(e.key)) return;
            e.preventDefault();
            const to = i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1);
            if (to < 0 || to >= pres.slides.length) return;
            moveSlide(i, to);
            paint(to);
          } },
        el('span', { class: 'frame' }, LP.mini(view, s.type === 'content' ? '' : '질문을 입력해 주세요', { theme: pres.settings.theme, tally: s.type === 'quiz' && s.config.mode === 'select' ? null : tallyOf(s, view) })),
        el('span', { class: 'ov-cap' }, el('b', { text: String(i + 1) }), el('span', { text: s.question || typeName(s) }), warnDot(why)));
        draggable(b, i, () => $$('.drop-before, .drop-after', grid).forEach((n) => n.classList.remove('drop-before', 'drop-after')));
        const after = (e) => e.clientX > b.getBoundingClientRect().left + b.offsetWidth / 2;
        b.addEventListener('dragover', (e) => {
          if (dragFrom < 0) return;
          e.preventDefault();
          $$('.drop-before, .drop-after', grid).forEach((n) => n.classList.remove('drop-before', 'drop-after'));
          b.classList.add(after(e) ? 'drop-after' : 'drop-before');
        });
        b.addEventListener('drop', (e) => {
          if (dragFrom < 0) return;
          e.preventDefault();
          const from = dragFrom;
          const at = i + (after(e) ? 1 : 0);
          dragFrom = -1;
          const to = at > from ? at - 1 : at;
          moveSlide(from, to);
          paint(to);
        });
        grid.append(b);
      });
      if (focusAt !== undefined && grid.children[focusAt]) grid.children[focusAt].focus();
    };
    dialogOpens();
    modal(`슬라이드 ${pres.slides.length}장`, [el('p', { class: 'hint', text: '누르면 그 슬라이드를 열어요. 끌어서 순서를 바꿀 수 있어요.' }), grid], [], { wide: true, onOpen: (c) => (close = c) });
    paint(sel);
    scrollCue(grid);
    if (grid.children[sel]) grid.children[sel].scrollIntoView({ block: 'center' });
  }
  // 끌어 옮길 때 놓일 자리를 줄로 보여 준다
  let dropAt = -1;
  function dropMark(at) {
    dropAt = at;
    [...slidesBox.children].forEach((t, k) => {
      t.classList.toggle('drop-before', k === at);
      t.classList.toggle('drop-after', at === slidesBox.children.length && k === at - 1);
    });
  }
  slidesBox.addEventListener('dragover', (e) => {
    if (dragFrom < 0) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const items = [...slidesBox.children];
    let at = items.length;
    for (let k = 0; k < items.length; k++) {
      const r = items[k].getBoundingClientRect();
      if (narrow.matches ? e.clientX < r.left + r.width / 2 : e.clientY < r.top + r.height / 2) {
        at = k;
        break;
      }
    }
    if (at !== dropAt) dropMark(at);
  });
  slidesBox.addEventListener('drop', (e) => {
    if (dragFrom < 0) return;
    e.preventDefault();
    const from = dragFrom;
    const at = dropAt < 0 ? from : dropAt;
    dragFrom = -1;
    dropMark(-1);
    moveSlide(from, at > from ? at - 1 : at);
  });
  // 키보드: ↑↓ 고르기, Alt+↑↓ 옮기기, Delete 지우기, Enter 질문 고치기
  slidesBox.addEventListener('keydown', (e) => {
    const t = e.target.closest('.ed-thumb');
    if (!t) return;
    const i = [...slidesBox.children].indexOf(t.parentNode);
    const prev = e.key === 'ArrowUp' || e.key === 'ArrowLeft';
    const next = e.key === 'ArrowDown' || e.key === 'ArrowRight';
    if (prev || next) {
      e.preventDefault();
      const to = i + (next ? 1 : -1);
      if (to < 0 || to >= pres.slides.length) return;
      if (e.altKey) {
        sel = i;
        moveSlide(i, to);
      } else select(to);
      thumbAt(to).focus();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeSlide(i);
      if (thumbAt(sel)) thumbAt(sel).focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      select(i);
      focusQuestion(true);
    }
  });
  function select(i, keepFocus) {
    if (i === sel && !keepFocus) return;
    pushHist();
    sel = i;
    renderAll();
  }

  // ===================================================================
  // 가운데: 캔버스. 실제 무대 마크업을 캔버스 너비에 맞는 --u 로 그리고, 글자는 그 자리에서 고친다.
  // ===================================================================
  const PLAIN = (() => {
    const d = document.createElement('div');
    d.setAttribute('contenteditable', 'plaintext-only');
    return d.contentEditable === 'plaintext-only' ? 'plaintext-only' : 'true';
  })();
  const cv = { title: null, q: null, box: null, ticket: null, parts: [], list: null };
  const cvStage = el('div', { class: 'stage mini' });
  const cvWrap = el('div', { class: 'mini-wrap' }, cvStage);
  const cvOver = el('div', { class: 'cv-over' });
  const cvSel = el('div', { class: 'cv-sel hidden', 'aria-hidden': 'true' }, el('i', { class: 'cv-cut' }, el('span', { text: '큰 화면에는 여기까지 보여요' })), el('b', { class: 'cv-count num' }));
  // 무대의 아랫줄 자리(진행 점과 응답 수가 놓이는 곳)에 편집용 것을 둔다: 차트 위에 겹치지 않는다
  const cvTag = el('span', { class: 'cv-tag', text: '예시 응답으로 보는 중' });
  const cvAsk = el('span', { class: 'cv-ask hidden' }, icon('check', 15), el('span', { text: '정답인 보기의 동그라미를 눌러 주세요' }));
  const cvAdd = el('span', { class: 'cv-add' });
  const cvFoot = el('div', { class: 'cv-foot' }, cvAdd, cvAsk, el('span', { class: 'grow' }), cvTag);
  const canvas = el('div', { class: 'ed-canvas' }, cvWrap, cvFoot, cvOver, cvSel);
  const canvasSlot = el('div', { class: 'ed-canvas-slot' }, canvas);
  // 캔버스 안의 무엇도 옆이나 아래로 밀리지 않는다: 긴 글을 칠 때 브라우저가 커서를 따라 상자를 밀어 슬라이드가 통째로 사라지던 일을 막는다
  cvWrap.addEventListener('scroll', (e) => {
    if (e.target.scrollLeft) e.target.scrollLeft = 0;
    if (e.target.scrollTop) e.target.scrollTop = 0;
  }, true);
  const toolsRow = el('div', { class: 'ed-tools' });
  const memoInput = el('textarea', { id: 'memo', maxlength: '1000', rows: '2', placeholder: '리모컨에만 보여요. 여기에 진행 멘트를 적어 두세요.', oninput: () => {
    const s = cur();
    if (!s) return;
    s.notes = memoInput.value;
    schedule();
    histSoon();
  } });
  // 좁은 화면에서는 캔버스를 보기만 하고, 글과 설정은 이 단추가 여는 시트에서 고친다
  const sheetBtn = el('button', { class: 'btn sheet-open', type: 'button', onclick: () => openSheet() }, icon('edit', 18), el('span', { text: '내용과 설정 고치기' }));
  canvas.addEventListener('click', (e) => { if (phone.matches && !e.target.closest('.cv-upload')) openSheet(); });
  const cvFile = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', class: 'hidden', tabindex: '-1', 'aria-hidden': 'true', onchange: (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f && takesImage(cur())) setImage(cur().config, f);
  } });
  const memo = el('label', { class: 'ed-memo' }, el('span', { text: '발표자 메모' }), memoInput);
  // 무대 단위: 캔버스 너비에 맞춘 --u. 너무 작아지면(글자가 브라우저 최소 크기에 걸린다) u는 4.2px에 두고 통째로 줄인다.
  const U_MIN = 4.2;
  function fitUnit() {
    const W = canvas.clientWidth;
    if (!W) return;
    const u = Math.max(W / 177.78, U_MIN);
    const k = W / (u * 177.78);
    cvStage.style.setProperty('--u', u.toFixed(4) + 'px');
    cvStage.style.setProperty('--st-key-w', '2px');
    cvStage.style.setProperty('--st-lift', '2px');
    cvStage.style.transform = k < 0.999 ? `scale(${k.toFixed(5)})` : '';
    canvas.style.setProperty('--cu', (W / 177.78).toFixed(4) + 'px');
    canvas.style.setProperty('--px', (1 / k).toFixed(4) + 'px'); // 무대 안에서 화면의 1px (줄여 그린 만큼 되돌린 값)
  }

  // 캔버스를 작업대의 너비와 높이 모두에 맞춘다(메모가 가려지지 않게).
  function fitBench() {
    if (!canvasSlot.isConnected) return;
    if (narrow.matches) {
      canvas.style.width = '';
      return;
    }
    const cs = getComputedStyle(bench);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const W = canvasSlot.clientWidth;
    const H = bench.clientHeight - padY - toolsRow.offsetHeight - 12 - 16 - 68;
    const fit = (h) => Math.floor(Math.max(280, Math.min(W, (h * 16) / 9)));
    // 슬라이드가 작으면 아랫줄(보기 추가, 안내)이 차트에 닿는다: 그때는 슬라이드 바로 아래로 내린다
    const out = fit(H) < 660;
    canvasSlot.classList.toggle('foot-out', out);
    canvas.style.width = fit(out ? H - 42 : H) - 4 + 'px'; // 테두리 두 줄을 뺀 안쪽이 16:9
  }
  let drawTimer = 0;
  const drawSoon = () => {
    cancelAnimationFrame(drawTimer);
    drawTimer = requestAnimationFrame(drawCanvas);
  };
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(fitBench).observe(bench);
    let lastW = 0;
    new ResizeObserver(() => {
      const w = canvas.clientWidth;
      if (w === lastW) return layoutOver();
      lastW = w;
      fitUnit();
      return drawSoon();
    }).observe(canvas);
  }
  // 글꼴 조각이 늦게 오면(새 글자를 칠 때마다 올 수 있다) 글자 폭이 달라지므로 다시 맞춘다.
  // 글을 치는 중이면 자리만 다시 잡고, 그림은 글상자를 떠날 때 다시 그린다(치던 글과 커서를 지킨다).
  const editing = () => {
    const a = document.activeElement;
    return !!(a && a.classList && a.classList.contains('cv-edit') && cvStage.contains(a));
  };
  if (document.fonts && document.fonts.addEventListener) {
    document.fonts.addEventListener('loadingdone', () => setTimeout(() => {
      if (editing()) {
        cvDirty = true;
        layoutOver();
      } else drawSoon();
    }, 200));
  }

  // ----- 그 자리에서 고치는 글상자 -----
  // 글을 담은 상자(hold)는 무대와 똑같이 줄 수를 자른다. 그 안의 글(node)만 고칠 수 있고, 고치는 동안에는 상자의 자리는 그대로 둔 채
  // 글이 아래로 자라 위에 얹힌다: 치는 동안 차트가 들썩이지 않고, 큰 화면에서 어디까지 보이는지도 점선으로 알 수 있다.
  // o: {key, label, noun(알림에 쓰는 이름), ph, get, set, max, multi, enter(), backEmpty(), move(d), lines(list)}
  function editable(hold, o) {
    const text = hold.textContent;
    const node = el('span', { class: 'cv-edit', contenteditable: PLAIN, role: 'textbox', 'aria-label': o.label, spellcheck: 'false', 'data-ph': o.ph || '', 'aria-multiline': o.multi ? 'true' : null, id: o.id || null, text: text === ZW ? '' : text });
    node.dataset.ek = o.key;
    node._ed = o;
    put(clear(hold), node);
    hold.classList.add('cv-hold');
    return node;
  }
  const holdOf = (node) => node.parentNode;
  const isEdit = (n) => !!(n && n.classList && n.classList.contains('cv-edit') && cvStage.contains(n));
  // 무대에서 보이는 높이를 재어 상자를 그 높이로 묶고, 글은 다 펼친다
  function openHold(node) {
    const h = holdOf(node);
    h.classList.remove('is-open', 'is-cut');
    h.style.height = '';
    if (cv.box && cv.box.contains(h) && Viz.fitTiles) Viz.fitTiles(cv.box); // 퀴즈 타일은 가장 긴 보기에 맞춰 글자 크기를 함께 바꾼다
    const seen = h.getBoundingClientRect().height;
    h.style.height = h.offsetHeight + 'px';
    h.classList.add('is-open');
    const now = h.getBoundingClientRect().height;
    if (now && Math.abs(now - seen) > 1) h.style.height = h.offsetHeight * (seen / now) + 'px'; // 차트가 통째로 줄여 그려졌을 때(zoom)
    node._seen = seen;
    h.classList.toggle('is-cut', node.getBoundingClientRect().height - seen > 4); // 잘리는 글은 무대가 줄을 고르게 나누지 않는다(text-wrap)
    node.style.setProperty('--seen', Math.min(100, (seen / Math.max(1, node.getBoundingClientRect().height)) * 100).toFixed(2) + '%');
  }
  function shutHold(node) {
    const h = holdOf(node);
    if (!h) return;
    h.classList.remove('is-open', 'is-cut');
    h.style.height = '';
  }
  const josa = (word, a, b) => word + ((word.charCodeAt(word.length - 1) - 0xac00) % 28 ? a : b);
  const limitOf = (o) => o.max || 200;
  const nounOf = (o) => o.noun || o.label;
  let cutSaid = 0;
  const sayCut = (o, lost) => {
    if (!lost && Date.now() - cutSaid < 4000) return; // 끝에서 계속 칠 때마다 알림이 튀지 않게
    cutSaid = Date.now();
    toast(`${josa(nounOf(o), '은', '는')} ${LP.fmtNum(limitOf(o))}자까지예요.${lost ? ' 뒤쪽이 잘렸어요' : ''}`);
  };
  const clean = (text, o) => {
    const t = String(text).replace(/\u200b/g, '');
    return o.multi ? t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : t.replace(/\s+/g, ' ').trim();
  };
  const tidy = (text, o) => clean(text, o).slice(0, limitOf(o));
  let cvDirty = false; // 글을 친 뒤 아직 다시 그리지 않았다(글자 수에 따른 크기 단계 등)
  const caretOf = (node) => {
    const r = window.getSelection();
    if (!r || !r.rangeCount || !node.contains(r.anchorNode)) return null;
    const range = r.getRangeAt(0).cloneRange();
    range.selectNodeContents(node);
    range.setEnd(r.anchorNode, r.anchorOffset);
    return range.toString().length;
  };
  const pickOf = (node) => { // 고른 범위를 글자 차례로: [시작, 끝]
    const s = window.getSelection();
    if (!s || !s.rangeCount || !node.contains(s.anchorNode)) return [node.textContent.length, node.textContent.length];
    const r = s.getRangeAt(0);
    const head = document.createRange();
    head.selectNodeContents(node);
    head.setEnd(r.startContainer, r.startOffset);
    const a = head.toString().length;
    return [a, a + r.toString().length];
  };
  function setCaret(node, at) {
    const r = document.createRange();
    const text = node.firstChild;
    const here = text && text.nodeType === 3;
    if (here) r.setStart(text, Math.min(at === null || at === undefined ? text.length : at, text.length));
    else r.selectNodeContents(node);
    r.collapse(true);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }
  function focusEdit(key, at) {
    const node = cvStage.querySelector(`.cv-edit[data-ek="${key}"]`);
    if (!node) return false;
    node.focus({ preventScroll: true });
    setCaret(node, at);
    layoutOver();
    return true;
  }
  function focusQuestion(force) {
    if (narrow.matches && !force) return;
    if (!focusEdit('q')) {
      const first = cvStage.querySelector('.cv-edit');
      if (first) focusEdit(first.dataset.ek);
    }
  }
  cvStage.addEventListener('beforeinput', (e) => {
    const n = e.target.closest && e.target.closest('.cv-edit');
    if (!n || e.isComposing) return;
    if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
      if (!n._ed.multi) e.preventDefault();
      return;
    }
    if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
      e.preventDefault(); // 브라우저 차림표의 되돌리기도 편집기의 것을 쓴다
      travel(e.inputType === 'historyUndo' ? -1 : 1);
      return;
    }
    const sel0 = window.getSelection();
    if (/^insert/.test(e.inputType) && e.inputType !== 'insertFromPaste' && n.textContent.length >= limitOf(n._ed) && sel0 && sel0.isCollapsed) {
      e.preventDefault();
      sayCut(n._ed);
    }
  });
  cvStage.addEventListener('input', (e) => {
    const n = e.target.closest && e.target.closest('.cv-edit');
    if (!n) return;
    const o = n._ed;
    let t = n.textContent;
    if (t === '\n' || (n.firstElementChild && !t)) {
      n.textContent = ''; // 다 지웠을 때 브라우저가 남기는 줄바꿈을 치운다(빈 글상자 안내가 보이게)
      t = '';
    }
    o.set((o.multi ? t : t.replace(/[\r\n]+/g, ' ')).slice(0, limitOf(o)));
    cvDirty = true;
    typed();
    if (o.key === 'q' && cv.q && cv.q.contains(n)) cv.q.className = 'cv-q disp cv-hold' + LP.questionTier(t);
    openHold(n);
    layoutOver();
  });
  cvStage.addEventListener('keydown', (e) => {
    const n = e.target.closest && e.target.closest('.cv-edit');
    if (!n || e.isComposing || e.keyCode === 229) return;
    const o = n._ed;
    if (e.key === 'Enter') {
      if (o.multi && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (o.enter) o.enter(e);
      else n.blur();
    } else if (e.key === 'Backspace' && !n.textContent && o.backEmpty) {
      e.preventDefault();
      o.backEmpty();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      n.blur();
    } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && o.move) {
      e.preventDefault();
      o.move(e.key === 'ArrowUp' ? -1 : 1);
    }
  });
  cvStage.addEventListener('paste', (e) => {
    const n = e.target.closest && e.target.closest('.cv-edit');
    if (!n) return;
    e.preventDefault();
    const o = n._ed;
    const raw = (e.clipboardData || window.clipboardData).getData('text') || '';
    const lines = raw.split(/\r?\n/).map((x) => x.replace(/^\s*(?:[-•·*]|\d+[.)])\s+/, '').trim()).filter(Boolean);
    if (o.lines && lines.length > 1) {
      // 커서 앞의 글 + 첫 줄, 마지막 줄 + 커서 뒤의 글. 적어 둔 글은 사라지지 않는다
      const all = n.textContent;
      const [at, end] = pickOf(n);
      const list = lines.slice();
      list[0] = all.slice(0, at) + list[0];
      const rest = all.slice(end);
      const caret = list[list.length - 1].length;
      if (rest.trim()) list[list.length - 1] += rest;
      return o.lines(list, caret);
    }
    const room = limitOf(o) - n.textContent.length + String(window.getSelection()).length;
    const whole = o.multi ? raw.replace(/\r/g, '') : lines.join(' ');
    const text = whole.slice(0, Math.max(0, room));
    if (text) document.execCommand('insertText', false, text);
    if (text.length < whole.length) sayCut(o, true);
    return undefined;
  });
  cvStage.addEventListener('drop', (e) => {
    if (e.target.closest && e.target.closest('.cv-edit') && !(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length)) e.preventDefault();
  });
  // 글상자 바깥(타일, 막대, 질문 옆 빈 곳)을 눌러도 그 글을 고치기 시작한다
  cvStage.addEventListener('mousedown', (e) => {
    if (e.button || e.target.closest('.cv-edit, button, .cv-upload')) return;
    const hold = e.target.closest('.cv-hold');
    const k = hold ? -1 : cv.parts.findIndex((p) => p && p.hits && p.hits.some((x) => x && x.contains(e.target)));
    const node = hold ? hold.querySelector('.cv-edit') : k >= 0 && cv.parts[k].node;
    if (!node) return;
    e.preventDefault();
    focusEdit(node.dataset.ek);
  });
  cvStage.addEventListener('focusin', (e) => {
    if (isEdit(e.target)) {
      openHold(e.target);
      layoutOver();
      paintCtx();
    }
    hot(e.target);
  });
  cvStage.addEventListener('focusout', (e) => {
    const n = e.target;
    if (!isEdit(n)) return;
    const o = n._ed;
    const whole = clean(n.textContent, o);
    const kept = whole.slice(0, limitOf(o));
    if (kept.length < whole.length) sayCut(o, true); // 한글 조합 중에는 한도를 넘길 수 있다
    if (kept !== n.textContent) {
      n.textContent = kept;
      o.set(kept);
      typed();
    }
    shutHold(n);
    cvSel.classList.add('hidden');
    requestAnimationFrame(paintCtx);
    // 캔버스 밖으로 나갔을 때만 다시 그린다(캔버스 안의 다른 것을 누르는 중이면 그 누름이 끊기지 않게).
    const to = e.relatedTarget;
    if (cvDirty && !cvDown && !(to && (canvas.contains(to) || toolsRow.contains(to)))) drawSoon();
    else requestAnimationFrame(() => {
      markCuts();
      layoutOver();
    });
  });
  // 캔버스 안의 단추를 누르는 동안에는 다시 그리지 않는다(누르는 도중에 단추가 바뀌면 눌림이 사라진다).
  let cvDown = false;
  canvas.addEventListener('pointerdown', () => { cvDown = true; }, true);
  window.addEventListener('pointerup', () => setTimeout(() => {
    cvDown = false;
    if (cvDirty && !canvas.contains(document.activeElement)) drawSoon();
  }, 0), true);
  // 고치는 글 둘레의 테두리, 큰 화면에서 잘리는 자리, 글자 수(한도의 80%부터)
  function placeSel() {
    const n = document.activeElement;
    if (!isEdit(n)) return cvSel.classList.add('hidden');
    const c = cvOver.getBoundingClientRect();
    const r = n.getBoundingClientRect();
    const px = Math.max(4, c.width / 177.78);
    const py = Math.max(1, Math.min(4, (c.width / 177.78) * 0.5));
    const over = r.height - n._seen > 4;
    Object.assign(cvSel.style, { left: r.left - c.left - px + 'px', top: r.top - c.top - py + 'px', width: r.width + px * 2 + 'px', height: r.height + py * 2 + 'px' });
    cvSel.style.setProperty('--cut', n._seen + py + 'px');
    cvSel.classList.toggle('is-over', over);
    cvSel.classList.toggle('is-right', r.right - c.left > c.width - 220);
    const len = n.textContent.length;
    const max = limitOf(n._ed);
    cvSel.lastChild.textContent = len >= max * 0.8 ? `${len} / ${max}자` : '';
    cvSel.classList.toggle('is-full', len >= max);
    return cvSel.classList.remove('hidden');
  }
  // 고치지 않을 때: 큰 화면에서 뒤가 잘리는 글 옆에 점을 찍고, 위쪽 줄에서 말로 알린다
  const cutDots = new Map();
  function markCuts() {
    for (const d of cutDots.values()) d.remove();
    cutDots.clear();
    for (const h of cvStage.querySelectorAll('.cv-hold')) {
      if (h.classList.contains('is-open') || h.scrollHeight <= h.clientHeight + 3) continue;
      const cs = getComputedStyle(h);
      if (cs.webkitLineClamp === 'none' || h.scrollHeight - h.clientHeight < parseFloat(cs.lineHeight) * 0.6) continue; // 글자 획이 줄 높이를 조금 넘는 것은 잘린 것이 아니다
      cutDots.set(h, cvOver.appendChild(el('i', { class: 'cv-cutdot', title: '큰 화면에서 뒤가 잘려요' })));
    }
    refreshWhy();
  }

  // ----- 목록 다루기(보기 · 항목 · 목록 줄): 캔버스와 좁은 화면의 입력란이 함께 쓴다 -----
  function optAdd(at) {
    const s = cur();
    const L = s && listOf(s);
    if (!L || L.arr.length >= L.max) return;
    before();
    const i = at === undefined ? L.arr.length : at;
    L.arr.splice(i, 0, '');
    if (L.mark) L.mark.inserted(i);
    if (L.commit) L.commit();
    changed();
    focusEdit('o' + i);
  }
  function optRemove(i, quiet) {
    const s = cur();
    const L = s && listOf(s);
    if (!L || L.arr.length <= L.min) return;
    const fromCtx = ctx >= 0;
    before();
    const [gone] = L.arr.splice(i, 1);
    if (L.mark) L.mark.removed(i);
    if (L.commit) L.commit();
    changed();
    if (gone && !quiet) notice(`${josa(L.noun, '을', '를')} 지웠어요`, '되돌리기', undo);
    if (quiet || fromCtx) focusEdit('o' + Math.max(0, i - 1));
  }
  function optMove(i, d) {
    const s = cur();
    const L = s && listOf(s);
    const j = i + d;
    if (!L || j < 0 || j >= L.arr.length) return;
    before();
    [L.arr[i], L.arr[j]] = [L.arr[j], L.arr[i]];
    if (L.mark) L.mark.swapped(i, j);
    if (L.commit) L.commit();
    const at = caretOf(document.activeElement);
    changed();
    focusEdit('o' + j, at);
    hotRow(j);
  }
  function optLines(i, lines, caret) {
    const s = cur();
    const L = s && listOf(s);
    if (!L) return;
    before();
    const room = L.max - L.arr.length + 1;
    const use = lines.slice(0, room).map((x) => x.slice(0, L.len));
    const long = lines.slice(0, room).some((x) => x.length > L.len);
    L.arr.splice(i, 1, ...use);
    if (L.mark) for (let k = 1; k < use.length; k++) L.mark.inserted(i + k);
    if (L.commit) L.commit();
    changed();
    focusEdit('o' + (i + use.length - 1), use.length === lines.length ? caret : undefined);
    if (lines.length > room) toast(`${josa(L.noun, '은', '는')} ${L.max}개까지 넣을 수 있어요. 남은 ${lines.length - room}줄은 넣지 않았어요`);
    else if (long) toast(`${josa(L.noun, '은', '는')} ${L.len}자까지예요. 뒤쪽이 잘렸어요`);
  }
  function optMark(i) {
    const s = cur();
    const L = s && listOf(s);
    if (!L || !L.mark) return;
    before();
    L.mark.toggle(i);
    changed();
  }

  // 그려진 차트에서 i번째 보기를 찾는다. label: 글을 담은 칸, box: 단추를 맞출 네모, hits: 누르면 이 보기를 고치기 시작하는 곳,
  // at: 단추 자리 — row(슬라이드 좌우 여백) · lane(타일 오른쪽 칸) · under(이름 아래) · after(줄 끝) · side(이름 바깥쪽)
  function findParts(s, box) {
    const q = (sel2, r) => [...(r || box).querySelectorAll(sel2)];
    if (s.type === 'quiz') return q('.vz-tile').map((t) => ({ label: t.querySelector('.vz-tile-t'), box: t, hits: [t], at: 'lane' }));
    if (s.type === 'scale') {
      const sp = q('.vz-spider-label');
      if (sp.length) return sp.map((n) => ({ label: n.firstElementChild, box: n, hits: [n], at: 'side' }));
      return q('.vz-srow').map((r) => ({ label: r.querySelector('.vz-slabel'), box: r, hits: [...r.children], at: 'row' }));
    }
    if (s.type === 'grid') return q('.vz-legend-row').map((r) => ({ label: r.querySelector('.vz-legend-label'), box: r, hits: [r], at: r.classList.contains('vz-grid-chip') ? 'chip' : 'after' }));
    if (s.type === 'content') return q('.ct-bullets li').map((li) => ({ label: li.lastElementChild, box: li, hits: [li], at: 'row' }));
    const legend = q('.vz-donut .vz-legend-row');
    if (legend.length) return legend.map((r) => ({ label: r.querySelector('.vz-legend-label'), box: r, hits: [...r.children], at: 'after' }));
    const vert = !!box.querySelector('.vz-rows.is-vert');
    const out = [];
    q('.vz-rows > .vz-row').forEach((r, k) => {
      const nEl = r.querySelector('.vz-row-n, .vz-key');
      const idx = s.type === 'choice' && nEl ? Number(nEl.textContent) - 1 : k;
      const lab = r.querySelector('.vz-row-label');
      out[Number.isInteger(idx) && idx >= 0 ? idx : k] = { label: lab, box: vert ? lab : r, hits: [...r.children], at: vert ? 'under' : 'row' };
    });
    return out;
  }

  // 캔버스 위에 띄우는 조작 단추(정답, 위·아래, 지우기). 차트 마크업은 건드리지 않고 자리만 맞춘다.
  // display: contents 인 줄은 자기 크기가 없으므로 자식들을 감싼 네모를 쓴다
  function rectOf(node) {
    const r = node.getBoundingClientRect();
    if (r.width || r.height) return r;
    let box = null;
    for (const k of node.children) {
      const c = k.getBoundingClientRect();
      if (!c.width && !c.height) continue;
      box = box ? { left: Math.min(box.left, c.left), top: Math.min(box.top, c.top), right: Math.max(box.right, c.right), bottom: Math.max(box.bottom, c.bottom) } : { left: c.left, top: c.top, right: c.right, bottom: c.bottom };
    }
    if (!box) return r;
    return Object.assign(box, { width: box.right - box.left, height: box.bottom - box.top });
  }
  // 단추는 글과 값이 놓이지 않는 자리에만 둔다: 슬라이드의 좌우 여백(좁으면 테두리에 걸친다), 타일의 오른쪽 칸, 이름 아래.
  const BTN = 32;
  function layoutOver() {
    const c = cvOver.getBoundingClientRect();
    if (!c.width) return;
    const pad = (c.width / 177.78) * 8;
    const spare = Math.max(0, c.left - bench.getBoundingClientRect().left - 4); // 슬라이드 밖으로 나가도 되는 폭
    const put2 = (node, x, y, h) => {
      if (!node) return;
      node.style.left = x + 'px';
      node.style.top = y + 'px';
      node.style.height = h + 'px';
      node.classList.remove('is-out');
    };
    for (const p of cv.parts) {
      if (!p || !p.ctl || !p.box.isConnected) continue;
      const r = rectOf(p.box);
      const L = r.left - c.left;
      const R = r.right - c.left;
      const y = r.top - c.top + r.height / 2;
      const h = Math.max(18, Math.min(BTN, r.height - 3));
      const two = !!(p.mark && p.del);
      if (p.at === 'lane') {
        // 타일 오른쪽에는 정답 공개 때 사람 수가 나올 자리가 비어 있다. 그 안에서만 둔다: 높으면 위아래로, 낮고 길면 나란히,
        // 둘 다 안 되면 정답만(지우기는 위쪽 줄에 있다)
        const cnt = p.box.querySelector('.vz-tile-cnt');
        const room = cnt ? r.right - cnt.getBoundingClientRect().left : 0;
        p.ctl.classList.toggle('is-tight', room < 62); // 좁으면 '정답' 대신 체크만
        const hh = (r.height - 14) / 2;
        if (!two || hh >= 24) {
          const b = two ? Math.min(BTN, hh) : h;
          put2(p.mark, R - 32, y - (two ? b / 2 + 2 : 0), b);
          put2(p.del, R - 32, y + (two ? b / 2 + 2 : 0), b);
        } else if (room >= 88) {
          put2(p.mark, R - 66, y, h);
          put2(p.del, R - 23, y, h);
        } else {
          put2(p.mark, R - 32, y, h);
          p.del.classList.add('is-out');
        }
      } else if (p.at === 'under') {
        const x = (L + R) / 2;
        const yy = r.bottom - c.top + 4 + BTN / 2;
        put2(p.mark, x - (two ? 18 : 0), yy, BTN);
        put2(p.del, x + (two ? 18 : 0), yy, BTN);
      } else if (p.at === 'side') {
        put2(p.del, p.box.classList.contains('a-end') ? L - 20 : R + 20, y, h);
      } else if (p.at === 'chip') {
        // 평면 위의 이름표: 다른 원판이나 이름표에 닿지 않는 쪽에 둔다. 양쪽 다 닿으면 내지 않는다(위쪽 줄에 '지우기'가 있다)
        const hc = Math.max(24, h);
        const others = [...cv.box.querySelectorAll('.vz-grid-dot:not(.is-off), .vz-grid-chip:not(.is-off)')].filter((n) => n !== p.box).map((n) => n.getBoundingClientRect());
        const free = (x) => x > 16 && x < c.width - 16 && !others.some((o) => o.left - c.left < x + 16 && o.right - c.left > x - 16 && o.top - c.top < y + hc / 2 && o.bottom - c.top > y - hc / 2);
        const x = [R + 19, L - 19].find(free);
        if (x === undefined) p.del && p.del.classList.add('is-out');
        else put2(p.del, x, y, hc);
      } else if (p.at === 'after' && R + 10 + (two ? 68 : 32) <= c.width + spare) {
        if (p.mark) put2(p.mark, R + 10 + 16, y, h);
        put2(p.del, R + 10 + 16 + (p.mark ? 36 : 0), y, h);
      } else if (p.at === 'after') {
        put2(p.mark || p.del, c.width - pad + 20, y, h);
        if (two) p.del.classList.add('is-out'); // 자리가 없으면 위쪽 줄의 '지우기'를 쓴다
      } else {
        put2(p.mark, pad - 20, y, h);
        put2(p.del, c.width - pad + 20, y, h);
      }
    }
    if (cv.area && cv.area.frame.isConnected) {
      const r = cv.area.frame.getBoundingClientRect();
      Object.assign(cv.area.node.style, { left: r.left - c.left + 'px', top: r.top - c.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    }
    for (const [h, d] of cutDots) {
      const r = h.getBoundingClientRect();
      d.style.left = r.right - c.left + 3 + 'px';
      d.style.top = r.bottom - c.top - 12 + 'px';
    }
    placeSel();
  }
  function hotRow(i) {
    cv.parts.forEach((p, k) => p && p.ctl && p.ctl.classList.toggle('is-hot', k === i));
  }
  function hot(target) {
    const k = cv.parts.findIndex((p) => p && ((p.hits || []).some((x) => x && x.contains(target)) || (p.ctl && p.ctl.contains(target))));
    hotRow(k);
  }
  for (const n of [cvStage, cvOver]) n.addEventListener('pointerover', (e) => hot(e.target));
  canvas.addEventListener('pointerleave', () => {
    const a = document.activeElement;
    if (a && cvStage.contains(a)) hot(a);
    else hotRow(-1);
  });

  function decorate(s) {
    clear(cvOver);
    cv.parts = [];
    cv.area = null;
    const c = s.config;
    const L = listOf(s);
    const vert = !!cv.box.querySelector('.is-vert');
    cvStage.classList.toggle('has-under', vert && !!L && (!!L.mark || L.arr.length > L.min));
    if (L) {
      const parts = findParts(s, cv.box);
      if (parts.filter((p) => p && p.label).length === L.arr.length) {
        cv.parts = parts;
        parts.forEach((p, i) => {
          p.node = editable(p.label, {
            key: 'o' + i, label: `${L.noun} ${i + 1}`, noun: L.noun, ph: `${L.noun} ${i + 1}`, max: L.len,
            set: (t) => {
              L.arr[i] = t;
              if (L.commit) L.commit();
            },
            enter: () => (i + 1 < L.arr.length ? focusEdit('o' + (i + 1)) : L.arr.length < L.max ? optAdd() : p.node.blur()),
            backEmpty: L.arr.length > L.min ? () => optRemove(i, true) : null,
            move: (d) => optMove(i, d),
            lines: (lines, caret) => optLines(i, lines, caret),
          });
          p.node.classList.add('opt-text');
          const marked = !!L.mark && L.mark.has(i);
          p.mark = L.mark ? el('button', { class: 'mark' + (marked ? ' on' : ''), type: 'button', 'aria-label': `${i + 1}번을 정답으로 표시`, 'aria-pressed': marked ? 'true' : 'false', title: marked ? '정답이에요' : '정답으로 표시', onclick: () => optMark(i) }, icon('check', 16), el('span', { text: '정답' })) : null;
          p.del = L.arr.length > L.min ? el('button', { class: 'cv-btn del', type: 'button', 'aria-label': `${L.noun} ${i + 1} 지우기`, title: `${L.noun} ${i + 1} 지우기`, onclick: () => optRemove(i) }, icon('x', 15)) : null;
          p.ctl = el('div', { class: 'opt-row cv-ctl', 'data-at': p.at, role: 'group', 'aria-label': `${L.noun} ${i + 1}` }, p.mark, p.del);
          cvOver.append(p.ctl);
        });
      }
    }
    const ask = !!(L && L.mark && !L.arr.some((_, i) => L.mark.has(i)));
    cvOver.classList.toggle('is-ask', ask);
    cvAsk.classList.toggle('hidden', !ask);
    if (ask) cvTag.classList.add('hidden');
    // 내용 슬라이드: 제목·설명·인용·큰 숫자를 그 자리에서 고친다
    if (s.type === 'content') {
      const set = (k) => (t) => { c[k] = t; };
      const find = (q) => cv.box.querySelector(q);
      const Lo = c.layout;
      const h1 = find('.ct-heading h1');
      if (h1) editable(h1, { key: 'q', id: 'q-input', label: '제목', ph: '제목을 입력해 주세요', max: 200, set: (t) => { s.question = t; }, enter: () => focusEdit('body') || document.activeElement.blur() });
      const lead = find('.vz-lead');
      if (lead && Lo !== 'join') editable(lead, { key: 'body', noun: '글', label: Lo === 'paragraph' ? '본문' : '설명', ph: Lo === 'paragraph' ? '본문을 적어 주세요' : Lo === 'number' ? '숫자가 뜻하는 것' : '한 줄 설명', max: 1500, multi: Lo === 'paragraph', set: set('body') });
      const cap = find('.vz-ct-cap');
      if (cap) editable(cap, { key: 'body', label: '이미지 설명', ph: '이미지 설명(없어도 돼요)', max: 300, set: set('body') });
      const quote = find('.ct-quote blockquote');
      if (quote) editable(quote, { key: 'body', label: '인용문', ph: '강조할 한 문장을 적어 주세요', max: 600, multi: true, set: set('body') });
      const big = find('.ct-number > b');
      if (big) editable(big, { key: 'big', label: '큰 숫자', ph: '87%', max: 14, set: set('big'), enter: () => focusEdit('body') || document.activeElement.blur() });
    }
    const noimg = cv.box.querySelector('.vz-pin-noimg');
    if (noimg) {
      noimg.classList.add('cv-upload');
      noimg.setAttribute('role', 'button');
      noimg.tabIndex = 0;
      put(clear(noimg), icon('image', 24), el('b', { text: '이미지 올리기' }), el('span', { text: '눌러서 고르거나 여기에 끌어다 놓아 주세요' }));
      noimg.onclick = () => cvFile.click();
      noimg.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cvFile.click(); } };
    }
    // 이미지에 핀 꽂기: 캔버스의 이미지 위에서 끌어 정답 영역을 그린다
    if (s.type === 'pin' && c.imageId) {
      const frame = cv.box.querySelector('.vz-pin-frame');
      if (frame) {
        const ghost = el('i', { class: 'hidden' });
        const node = el('div', { class: 'cv-area', title: '끌어서 정답 영역을 그려요' }, ghost);
        cv.area = { frame, node };
        cvOver.append(node);
        let from = null;
        const at = (e) => {
          const r = node.getBoundingClientRect();
          return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
        };
        const rect = (e) => {
          const [x, y] = at(e);
          return { x: Math.min(from[0], x), y: Math.min(from[1], y), w: Math.abs(x - from[0]), h: Math.abs(y - from[1]) };
        };
        node.addEventListener('pointerdown', (e) => {
          node.setPointerCapture(e.pointerId);
          from = at(e);
        });
        node.addEventListener('pointermove', (e) => {
          if (!from) return;
          const a = rect(e);
          ghost.classList.remove('hidden');
          Object.assign(ghost.style, { left: a.x * 100 + '%', top: a.y * 100 + '%', width: a.w * 100 + '%', height: a.h * 100 + '%' });
        });
        node.addEventListener('pointerup', (e) => {
          if (!from) return;
          const a = rect(e);
          from = null;
          if (a.w < 0.02 || a.h < 0.02) return ghost.classList.add('hidden');
          before();
          c.correct = { x: +a.x.toFixed(3), y: +a.y.toFixed(3), w: +a.w.toFixed(3), h: +a.h.toFixed(3) };
          return changed();
        });
        const img = frame.querySelector('img');
        if (img && !img.complete) img.addEventListener('load', layoutOver, { once: true });
      }
    }
    for (const img of cv.box.querySelectorAll('img')) if (!img.complete) img.addEventListener('load', layoutOver, { once: true });
    cutDots.clear();
    markCuts();
    layoutOver();
  }

  // 캔버스에 넘길 슬라이드. 목록이 있는 유형은 설정을 그대로 넘겨(빈 보기는 빈 글상자), 글꼴이 늦게 와 다시 그려져도 치던 글이 남는다.
  function canvasView(s) {
    const c = s.config;
    if (s.type !== 'content') return { id: s.id, type: s.type, question: s.question, config: c };
    const L = c.layout;
    const body = L === 'bullets' ? (c.body || '').split('\n').map((x) => x.trim() || ZW).join('\n') : L === 'quote' ? c.body || s.question || ZW : L === 'join' ? '' : c.body || ZW;
    return { id: s.id, type: s.type, question: s.question, config: Object.assign({}, c, { body, big: c.big || ZW }) };
  }
  const joinSample = () => el('div', { class: 'cv-join' }, el('div', { class: 'cv-join-qr' }, qrSvg(location.origin + '/', { margin: 0 })), el('div', null, el('p', { text: `${location.host} 에서` }), el('b', { text: '123 456' }), el('span', { text: '발표를 시작하면 진짜 참여 코드와 QR이 나와요' })));

  // 무대의 타이머 줄(present.css의 .st-clockwrap과 같은 크기). 제한 시간을 바꾸면 큰 화면에서 어떻게 보이는지 바로 보인다
  const secText = (n) => (n >= 60 ? `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}` : String(n));
  const secWord = (n) => (n < 60 ? `${n}초` : n % 60 ? `${Math.floor(n / 60)}분 ${n % 60}초` : `${n / 60}분`);
  const clockRow = (n) => el('div', { class: 'cv-clock', 'aria-hidden': 'true' }, el('div', { class: 'cv-clock-rail' }, el('i'), el('b', { class: n >= 60 ? 'is-long' : '', text: secText(n) })), el('span', { text: secWord(n) }));

  function drawCanvas() {
    cancelAnimationFrame(drawTimer);
    const s = cur();
    if (!s || !canvas.isConnected) return;
    // 고치던 자리 기억
    const a = document.activeElement;
    const keep = isEdit(a) ? { key: a.dataset.ek, at: caretOf(a) } : null;
    cvDirty = false;
    fitUnit();
    const c = s.config;
    cvWrap.className = 'mini-wrap theme-' + LP.themeOf(pres.settings.theme);
    cvStage.dataset.room = LP.roomOf(s.type);
    clear(cvStage);
    cv.title = el('span', { text: pres.title || '제목 없는 발표' });
    if (!cv.ticket) cv.ticket = el('div', { class: 'cv-ticket', 'aria-hidden': 'true' }, el('div', null, el('span', { text: location.host }), el('b', { text: '123 456' })), el('div', { class: 'cv-qr' }, qrSvg(location.origin + '/', { margin: 0 })));
    const own = Viz.ownsTitle(s);
    const L = listOf(s);
    cv.q = own ? null : el('h1', { class: 'cv-q disp' + LP.questionTier(s.question), text: s.question });
    if (cv.q) {
      editable(cv.q, {
        key: 'q', id: 'q-input', label: s.type === 'content' ? '제목' : '질문', ph: s.type === 'content' ? '제목을 입력해 주세요' : '질문을 입력해 주세요', max: 200,
        set: (t) => { s.question = t; },
        enter: () => focusEdit('o0') || focusEdit('body') || document.activeElement.blur(),
      });
    }
    cv.box = el('div', { class: 'mini-viz cv-viz' });
    const tiles = s.type === 'quiz' && c.mode === 'select';
    cvStage.dataset.kind = tiles ? 'tiles' : '';
    put(clear(cvAdd), L && L.arr.length < L.max ? el('button', { class: 'cv-ghost', type: 'button', onclick: () => optAdd() }, icon('plus', 16), `${L.noun} 추가`) : null);
    put(cvStage, el('div', { class: 'cv-eyebrow', 'aria-hidden': 'true' }, LP.logo(), cv.title, el('i'), el('span', { text: typeName(s) })), c.layout === 'join' && s.type === 'content' ? null : cv.ticket, cv.q,
      tiles || (c.seconds > 0 && POLLS.includes(s.type) && pres.settings.pace !== 'audience') ? clockRow(c.seconds) : null, cv.box, el('div', { class: 'cv-gap', 'aria-hidden': 'true' }));
    const view = canvasView(s);
    let sample = false;
    try {
      if (s.type === 'qna') {
        Viz.qna(cv.box, [{ id: 'a', text: '참가자가 올린 질문이 공감 순으로 나타나요', votes: 8, status: 'visible', at: 1 }, { id: 'b', text: '다음 일정은 언제인가요?', votes: 5, status: 'visible', at: 2 }, { id: 'c', text: '자료는 어디에서 볼 수 있나요?', votes: 3, status: 'visible', at: 3 }], s.id + ':qna', { fit: true, mini: true, noAutoRedraw: true });
        sample = true;
      } else {
        if (tiles) {
          // viz.js는 작은 무대(mini)에 시간 줄이 없다고 보고 그 높이를 스스로 뺀다. 캔버스에는 시간 줄이 있으므로 재는 동안만 숨겨, 큰 화면과 같은 글자 크기가 나오게 한다
          const clock = cvStage.querySelector('.cv-clock');
          if (clock) clock.style.display = 'none';
          Viz.options(cv.box, view, { fit: true, mini: true, noAutoRedraw: true });
          if (clock) clock.style.display = '';
        } else {
          const t = tallyOf(s, s.type === 'content' ? view : filledView(s));
          sample = !!t;
          Viz.draw(cv.box, view, t, { fit: true, mini: true, reveal: false, join: joinSample, noAutoRedraw: true });
        }
      }
    } catch (err) {
      clear(cv.box);
    }
    // viz.js는 글꼴이 늦게 오면 그림을 스스로 다시 그리는데, 캔버스에서는 그 일을 위(loadingdone)에서 직접 하므로 noAutoRedraw로 꺼 두었다:
    // 치는 도중에 차트가 통째로 다시 지어지면(보기가 길어져 막대가 눕는 순간 등) 글상자와 커서가 사라진다.
    cvTag.classList.toggle('hidden', !sample);
    decorate(s);
    if (keep) focusEdit(keep.key, keep.at);
  }
  // 이미지 파일을 캔버스에 끌어다 놓으면 그 슬라이드의 이미지가 된다
  const hasFiles = (e) => !!(e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files'));
  const takesImage = (s) => !!s && (s.type === 'pin' || (s.type === 'content' && IMAGE_LAYOUTS.includes(s.config.layout)));
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); });
  canvas.addEventListener('dragover', (e) => {
    if (hasFiles(e) && takesImage(cur())) canvas.classList.add('is-drop');
  });
  canvas.addEventListener('dragleave', () => canvas.classList.remove('is-drop'));
  canvas.addEventListener('drop', (e) => {
    canvas.classList.remove('is-drop');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && takesImage(cur())) setImage(cur().config, f);
  });

  // ----- 캔버스 위쪽 줄: 유형 · 몇 번째 · 지금 할 일(또는 고르고 있는 보기에 할 일) · 복제 · 삭제 -----
  const mid = el('div', { class: 'ed-mid' });
  let midKey = '';
  let ctx = -1; // 글을 고치고 있는 보기의 차례
  // 비어 있는 곳으로 커서를 데려간다
  function fixHere() {
    const s = cur();
    const why = s && problemOf(s);
    if (!why) return;
    const gap = [...cvStage.querySelectorAll('.cv-edit')].filter((n) => !n.textContent);
    if (/질문/.test(why)) focusEdit('q');
    else if (/^(보기|항목)/.test(why)) focusEdit((gap.find((n) => /^o/.test(n.dataset.ek)) || { dataset: { ek: 'o0' } }).dataset.ek);
    else if (/이미지/.test(why)) (cvStage.querySelector('.cv-upload') || cvFile).focus();
    else if (/정답을 골라/.test(why)) {
      cvAsk.classList.remove('is-nudge');
      void cvAsk.offsetWidth;
      cvAsk.classList.add('is-nudge');
      const m = cvOver.querySelector('.mark');
      if (m) m.focus();
    } else if (/정답|최댓값/.test(why)) {
      const at = panel.querySelector(/최댓값/.test(why) ? '[aria-label="최댓값"]' : /범위/.test(why) ? '[aria-label="정답"]' : '.opt-list input');
      if (at) at.focus();
    } else focusQuestion();
  }
  function paintMid() {
    const s = cur();
    if (!s) return;
    const L = listOf(s);
    if (!L || ctx >= L.arr.length) ctx = -1;
    const why = problemOf(s);
    const on = ctx >= 0 && !phone.matches;
    const marked = on && L.mark && L.mark.has(ctx);
    const cuts = on || why ? [] : [...new Set([...cutDots.keys()].map((h) => h.firstChild._ed && h.firstChild._ed.label))].filter(Boolean);
    const key = JSON.stringify([s.id, s.type, ctx, why, cuts, marked, L && L.arr.length, !!(L && L.mark), !!s.config.imageId]);
    if (key === midKey && mid.firstChild) return;
    midKey = key;
    clear(mid);
    if (on) {
      const i = ctx;
      const b = (ic, label, tip, fn, off, cls) => el('button', { class: 'btn sm quiet' + (cls ? ' ' + cls : ''), type: 'button', 'aria-label': `${L.noun} ${i + 1} ${label}`, title: tip, disabled: off, onclick: fn }, icon(ic, 16), el('span', { text: label }));
      put(mid, el('div', { class: 'ed-ctx', role: 'toolbar', 'aria-label': `${L.noun} ${i + 1}에 할 일` }, el('b', { text: `${L.noun} ${i + 1}` }),
        b('arrowUp', '위로', '위로 옮기기 (Alt+↑)', () => optMove(i, -1), i === 0),
        b('arrowDown', '아래로', '아래로 옮기기 (Alt+↓)', () => optMove(i, 1), i === L.arr.length - 1),
        L.mark ? b('check', marked ? '정답 지우기' : '정답으로', marked ? '정답 표시 지우기' : '정답으로 표시', () => optMark(i), false, marked ? 'is-right' : '') : null,
        b('x', '지우기', L.arr.length > L.min ? `${L.noun} ${i + 1} 지우기` : `${josa(L.noun, '은', '는')} ${L.min}개보다 적을 수 없어요`, () => optRemove(i), L.arr.length <= L.min)));
    } else if (why) put(mid, el('button', { class: 'why', type: 'button', title: '채울 곳으로 가기', onclick: fixHere }, el('i', { class: 'warn-dot' }), el('span', { text: why })));
    else if (cuts.length) put(mid, el('span', { class: 'cut-line', title: '줄여 쓰면 큰 화면에 모두 보여요' }, el('i', { class: 'warn-dot' }), el('span', { text: `${cuts.length > 2 ? cuts.slice(0, 2).join(', ') + ` 등 ${cuts.length}곳` : cuts.join(', ')}의 뒤쪽은 큰 화면에서 잘려요` })));
    else put(mid, el('span', { class: 'hint-line', text: s.type === 'pin' && s.config.imageId ? '이미지 위를 끌어 정답 영역을 그려 보세요' : s.type === 'qna' || s.type === 'wordcloud' || s.type === 'open' ? '질문을 눌러 바로 고쳐 보세요' : s.type === 'content' && s.config.layout === 'join' ? '' : '글자를 눌러 바로 고쳐 보세요' }));
  }
  function paintCtx() {
    const a = document.activeElement;
    const m = isEdit(a) ? /^o(\d+)$/.exec(a.dataset.ek) : null;
    ctx = m ? Number(m[1]) : a && a.closest && a.closest('.ed-ctx') ? ctx : -1;
    paintMid();
  }
  // 위쪽 줄의 단추를 눌러도 글상자의 초점과 커서는 그대로 둔다
  mid.addEventListener('mousedown', (e) => { if (e.target.closest('.ed-ctx')) e.preventDefault(); });
  mid.addEventListener('focusout', () => requestAnimationFrame(paintCtx));
  function renderTools() {
    const s = cur();
    if (!s) return;
    put(clear(toolsRow),
      el('button', { class: 'type-pick', type: 'button', 'aria-label': `슬라이드 유형: ${typeName(s)}. 바꾸기`, title: '슬라이드 유형 바꾸기', onclick: () => pickType(changeType, '어떤 유형으로 바꿀까요?', { current: keyOfType(s) }) }, typeTile(s.type, 14), el('span', { text: typeName(s) }), icon('down', 16)),
      el('span', { class: 'pos', text: `${sel + 1} / ${pres.slides.length}` }), mid,
      el('button', { class: 'btn sm quiet', type: 'button', 'aria-label': '슬라이드 복제', title: '이 슬라이드 복제 (Ctrl+D)', onclick: () => duplicate() }, icon('copy', 16), el('span', { text: '복제' })),
      el('button', { class: 'btn sm quiet', id: 'del-slide', type: 'button', 'aria-label': '슬라이드 삭제', title: '이 슬라이드 삭제', onclick: () => removeSlide(sel) }, icon('trash', 16), el('span', { text: '삭제' })));
    paintMid();
  }
  function renderBench() {
    const s = cur();
    clear(bench);
    if (!s) {
      put(bench, LP.emptyState({ code: '20-0-1', title: '슬라이드가 없어요', text: '질문이나 내용을 담을 첫 슬라이드를 만들어 보세요.', action: el('button', { class: 'btn', type: 'button', onclick: () => pickType((t, extra) => addSlide(t, extra), null, { adding: true }) }, icon('plus', 18), '첫 슬라이드 만들기') }));
      return;
    }
    renderTools();
    memoInput.value = s.notes || '';
    put(bench, toolsRow, canvasSlot, sheetBtn, memo, cvFile);
    fitBench();
    drawCanvas();
  }
  const refreshWhy = () => { if (toolsRow.isConnected) paintMid(); }; // 글을 치는 동안 '질문을 적어 주세요' 같은 안내도 따라 바뀌게

  // ===================================================================
  // 오른쪽: 속성. 탭 없이 한 장: 결과 모양 · 응답 · 진행 차례로 모두 보인다
  // ===================================================================
  // 다시 그려도 초점이 달아나지 않게: 몇 번째 컨트롤에 있었는지 기억했다가 돌려준다
  const FOCUSABLE = 'button, input, textarea, select';
  function renderPanel() {
    const s = cur();
    const a = document.activeElement;
    const keepAt = a && panel.contains(a) ? $$(FOCUSABLE, panel).indexOf(a) : -1;
    const keepCaret = keepAt >= 0 && a.selectionStart !== undefined && a.type !== 'number' && a.type !== 'checkbox' && a.type !== 'file' ? [a.selectionStart, a.selectionEnd] : null;
    clear(panel);
    refreshWhy();
    if (!s) return;
    put(panel, sections(s));
    if (keepAt >= 0) {
      const again = $$(FOCUSABLE, panel)[keepAt];
      if (again) {
        again.focus({ preventScroll: true });
        if (keepCaret && again.setSelectionRange) {
          try { again.setSelectionRange(keepCaret[0], keepCaret[1]); } catch (e) { /* 숫자 칸 등 */ }
        }
      }
    }
  }
  // ←→ 로 옆 칸으로 옮겨 가며 고르는 묶음
  function roving(box) {
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const list = $$('button:not(:disabled)', box);
      const at = list.indexOf(document.activeElement);
      if (at < 0) return;
      e.preventDefault();
      const next = list[(at + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length];
      next.focus();
      next.click();
    });
    return box;
  }
  // ----- 속성 부품 -----
  // 묶음(굵은 제목, 위에 가는 줄)과 그 안의 작은 묶음(이름 + 조작)
  const group = (title, ...kids) => el('section', { class: 'ed-grp' }, title ? el('h3', { text: title }) : null, kids);
  const sub = (label, ...kids) => el('div', { class: 'ed-sub', role: 'group', 'aria-label': label }, el('span', { class: 'ed-sub-l', text: label }), kids);
  const hint = (text) => el('p', { class: 'hint', text });
  const sw = (label, help, value, onchange, o) => el('label', { class: 'switch' }, el('input', { type: 'checkbox', checked: value, disabled: o && o.disabled, onchange: (e) => { before(); onchange(e.target.checked); changed(); } }), el('span', { class: 'track' }), el('span', { class: 'label' }, label, help ? el('small', { text: help }) : null));
  const seg = (options, value, onpick, cls) => roving(el('div', { class: 'seg' + (cls ? ' ' + cls : ''), role: 'radiogroup' }, options.map(([v, label, pic]) => el('button', { class: v === value ? 'on' : '', type: 'button', role: 'radio', 'aria-checked': v === value ? 'true' : 'false', tabindex: v === value || (value === undefined && v === options[0][0]) ? '0' : '-1', onclick: () => { if (v === value) return; before(); onpick(v); changed(); } }, pic ? svgPic(pic) : null, el('span', { text: label })))));
  const looks = (options, value, onpick) => seg(options, value, onpick, 'looks' + (options.length > 4 ? ' many' : ''));
  // 글 입력: 치는 동안 저장하고 캔버스를 곧 다시 그린다
  const text = (value, attrs, oninput) => el('input', Object.assign({ type: 'text', value: value || '' }, attrs, { oninput: (e) => { oninput(e.target.value); typed(); drawSoon(); } }));
  const field = (label, control, help) => el('label', { class: 'field' }, el('span', { text: label }), control, help ? el('small', { text: help }) : null);
  const numInput = (label, value, min, max, onchange, o) => el('input', { type: 'number', inputmode: 'decimal', min: String(min), max: String(max), step: (o && o.step) || 'any', placeholder: (o && o.ph) || '', disabled: o && o.disabled, value: value === null || value === undefined ? '' : String(value), 'aria-label': label, onchange: (e) => {
    const raw = e.target.value;
    const n = raw === '' ? null : Math.min(max, Math.max(min, Number(raw)));
    before();
    onchange(Number.isFinite(n) ? n : null);
    changed();
  } });
  const numField = (label, value, min, max, onchange, ph, disabled) => field(label, numInput(label, value, min, max, onchange, { ph, disabled }));
  // 숫자 한 칸: 이름은 왼쪽, 좁은 숫자 칸은 오른쪽
  const numRow = (label, help, value, min, max, onchange, unit, o) => el('label', { class: 'ed-row' }, el('span', { class: 'label' }, label, help ? el('small', { text: help }) : null),
    el('span', { class: 'ed-num' }, numInput(label, value, min, max, onchange, o), unit ? el('i', { text: unit }) : null));
  const PICS = {
    bars: '<rect class="a" x="2" y="3" width="26" height="5.5" rx="2"/><rect class="b" x="2" y="11.3" width="16" height="5.5" rx="2"/><rect class="c" x="2" y="19.6" width="9" height="5.5" rx="2"/>',
    donut: '<circle class="b" cx="17" cy="14" r="10"/><path class="a" d="M17 14V4a10 10 0 018.7 14.9z"/><circle class="p" cx="17" cy="14" r="4"/>',
    pie: '<circle class="b" cx="17" cy="14" r="10"/><path class="a" d="M17 14V4a10 10 0 018.7 14.9z"/><path class="c" d="M17 14l8.7 4.9A10 10 0 0112 22.7z"/>',
    dots: '<circle class="a" cx="6" cy="8" r="2.6"/><circle class="a" cx="13" cy="8" r="2.6"/><circle class="a" cx="20" cy="8" r="2.6"/><circle class="a" cx="27" cy="8" r="2.6"/><circle class="b" cx="6" cy="15" r="2.6"/><circle class="b" cx="13" cy="15" r="2.6"/><circle class="c" cx="6" cy="22" r="2.6"/>',
    grid: '<rect class="p" x="2" y="3" width="9" height="9.5" rx="2"/><rect class="p" x="12.5" y="3" width="9" height="9.5" rx="2"/><rect class="p" x="23" y="3" width="9" height="9.5" rx="2"/><rect class="p" x="2" y="15.5" width="9" height="9.5" rx="2"/><rect class="p" x="12.5" y="15.5" width="9" height="9.5" rx="2"/><path class="l a" d="M4 5.5h4M14.5 5.5h4M25 5.5h4M4 18h4M14.5 18h4"/>',
    bubbles: '<rect class="a" x="2" y="3" width="17" height="8" rx="4"/><rect class="b" x="13" y="12.5" width="19" height="8" rx="4"/><rect class="c" x="4" y="20" width="12" height="6" rx="3"/>',
    spotlight: '<rect class="p" x="5" y="4" width="24" height="20" rx="3"/><path class="l" d="M10 11h14M10 16h9"/>',
    rails: '<path class="l" d="M3 7h28M3 14h28M3 21h28"/><rect class="a" x="3" y="4.5" width="20" height="5" rx="2"/><rect class="b" x="3" y="11.5" width="14" height="5" rx="2"/><rect class="c" x="3" y="18.5" width="24" height="5" rx="2"/>',
    spider: '<path class="l" d="M17 3l11 8-4.2 13H10.2L6 11z"/><path class="a" d="M17 7l7 5.5-3 8.5h-8l-3.5-8z"/>',
    heading: '<path class="l k" d="M3 9h17M3 14.5h12"/><path class="l" d="M3 21h9"/><circle class="b" cx="26" cy="14" r="5"/>',
    paragraph: '<path class="l k" d="M3 6h14"/><path class="l" d="M3 12h28M3 17h28M3 22h18"/>',
    bullets: '<rect class="a" x="3" y="3.5" width="5" height="5" rx="1.5"/><rect class="b" x="3" y="11.5" width="5" height="5" rx="1.5"/><rect class="c" x="3" y="19.5" width="5" height="5" rx="1.5"/><path class="l" d="M12 6h18M12 14h14M12 22h17"/>',
    image: '<rect class="p" x="3" y="4" width="28" height="20" rx="3"/><circle class="b" cx="11" cy="11" r="2.6"/><path class="a" d="M5 22l8-7 5 4 5-6 7 9z"/>',
    quote: '<path class="b" d="M4 5h6v6c0 2.5-1.5 4-4 4.500v-2.500c1-.3 1.500-1 1.500-2H4zM13 5h6v6c0 2.500-1.500 4-4 4.500v-2.500c1-.3 1.500-1 1.500-2H13z"/><path class="l" d="M4 20h26M4 24.500h15"/>',
    number: '<path class="l k" d="M5 6.500l4-2.500v14M14 6.500c0-1.500 1.500-2.500 3.500-2.500s3.500 1 3.500 3-1.500 3.500-7 11h7.500"/><path class="l" d="M5 24h22"/>',
    join: '<rect class="p" x="3" y="3" width="17" height="17" rx="2.500"/><rect class="k" x="6" y="6" width="4.500" height="4.500"/><rect class="k" x="12.500" y="6" width="4.500" height="4.500"/><rect class="k" x="6" y="12.500" width="4.500" height="4.500"/><rect class="k" x="13.500" y="13.500" width="3" height="3"/><path class="l k" d="M24 8h7M24 13h7"/><path class="l" d="M3 25h28"/>',
  };
  function svgPic(name) {
    const span = el('span', { class: 'pic', 'aria-hidden': 'true' });
    span.innerHTML = `<svg viewBox="0 0 34 28">${PICS[name] || ''}</svg>`;
    return span;
  }

  // 좁은 화면과 입력형 퀴즈의 답에서 쓰는 목록 입력란
  function listEditor(arr, o) {
    const box = el('div', { class: 'opt-list' });
    const afterEdit = () => {
      if (o.commit) o.commit();
      typed();
      drawSoon();
    };
    const add = (at) => {
      if (arr.length >= (o.max || 10)) return;
      before();
      arr.splice(at === undefined ? arr.length : at, 0, '');
      if (o.mark) o.mark.inserted(at === undefined ? arr.length - 1 : at);
      if (o.commit) o.commit();
      changed();
      const inputs = $$('.opt-row input[type=text]', panel);
      const want = inputs[at === undefined ? inputs.length - 1 : at];
      if (want) want.focus();
    };
    arr.forEach((v, i) => {
      const marked = o.mark && o.mark.has(i);
      box.append(el('div', { class: 'opt-row' },
        o.mark ? el('button', { class: 'mark' + (marked ? ' on' : ''), type: 'button', title: '정답으로 표시', 'aria-label': `${i + 1}번을 정답으로 표시`, 'aria-pressed': marked ? 'true' : 'false', onclick: () => { before(); o.mark.toggle(i); changed(); } }, icon('check', 14)) : el('span', { class: 'idx', text: String(i + 1) }),
        el('input', { type: 'text', value: v || '', maxlength: String(o.len || 80), placeholder: `${o.noun} ${i + 1}`, 'aria-label': `${o.noun} ${i + 1}`, oninput: (e) => { arr[i] = e.target.value; afterEdit(); },
          onkeydown: (e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              const inputs = $$('.opt-row input[type=text]', box);
              if (inputs[i + 1]) inputs[i + 1].focus();
              else add();
            } else if (e.key === 'Backspace' && !e.target.value && arr.length > (o.min || 1)) {
              e.preventDefault();
              before();
              arr.splice(i, 1);
              if (o.mark) o.mark.removed(i);
              if (o.commit) o.commit();
              changed();
              const inputs = $$('.opt-row input[type=text]', panel);
              if (inputs[Math.max(0, i - 1)]) inputs[Math.max(0, i - 1)].focus();
            }
          },
          onpaste: (e) => {
            const lines = ((e.clipboardData || window.clipboardData).getData('text') || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
            if (lines.length < 2) return;
            e.preventDefault();
            before();
            const use = lines.slice(0, (o.max || 10) - arr.length + 1).map((x) => x.slice(0, o.len || 80));
            arr.splice(i, 1, ...use);
            if (o.mark) for (let k = 1; k < use.length; k++) o.mark.inserted(i + k);
            if (o.commit) o.commit();
            changed();
          } }),
        el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': `${o.noun} ${i + 1} 지우기`, disabled: arr.length <= (o.min || 1), onclick: () => {
          before();
          const [gone] = arr.splice(i, 1);
          if (o.mark) o.mark.removed(i);
          if (o.commit) o.commit();
          changed();
          if (gone) notice(`${josa(o.noun, '을', '를')} 지웠어요`, '되돌리기', undo);
        } }, icon('x', 16))));
    });
    box.append(el('button', { class: 'btn sm', type: 'button', disabled: arr.length >= (o.max || 10), onclick: () => add() }, icon('plus', 15), `${o.noun} 추가`));
    return box;
  }

  // ----- 이미지 -----
  async function upload(file) {
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) throw new Error('PNG, JPG, GIF, WebP 이미지만 올릴 수 있어요.');
    if (file.size > 3 * 1024 * 1024) throw new Error('이미지는 3MB 이하만 올릴 수 있어요.');
    const r = await api('POST', '/api/images', file, { raw: true, headers: { 'Content-Type': file.type } });
    return r.id;
  }
  async function setImage(c, file) {
    try {
      const imageId = await upload(file);
      before();
      c.imageId = imageId;
      if ('correct' in c && c.correct && typeof c.correct === 'object' && !Array.isArray(c.correct)) c.correct = null;
      changed();
    } catch (err) {
      toast(err.message, true);
    }
  }
  function imagePicker(c) {
    const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', class: 'hidden', 'aria-hidden': 'true', tabindex: '-1', onchange: (e) => { if (e.target.files[0]) setImage(c, e.target.files[0]); } });
    const zone = el('div', { class: 'img-drop' + (c.imageId ? ' has' : '') },
      c.imageId ? null : el('span', { class: 'img-drop-ic' }, icon('image', 24)),
      el('div', { class: 'img-drop-act' },
        el('button', { class: 'btn sm', type: 'button', onclick: () => file.click() }, c.imageId ? '다른 이미지로 바꾸기' : '이미지 올리기'),
        c.imageId ? el('button', { class: 'btn sm quiet', type: 'button', text: '빼기', onclick: () => { before(); c.imageId = null; if (c.correct && !Array.isArray(c.correct)) c.correct = null; changed(); } }) : null),
      c.imageId ? null : el('small', { text: '여기나 캔버스에 끌어다 놓아도 돼요 · 3MB 이하' }), file);
    zone.addEventListener('dragover', (e) => { if (hasFiles(e)) zone.classList.add('is-drop'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('is-drop'));
    zone.addEventListener('drop', (e) => {
      zone.classList.remove('is-drop');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) setImage(c, f);
    });
    return zone;
  }

  // ----- 속성의 차례 -----
  const ABOUT = {
    choice: '보기 가운데에서 골라요.', wordcloud: '단어를 모아 구름으로 보여요. 많이 나온 단어일수록 커요.', open: '자유롭게 적은 글을 모아 보여요.',
    scale: '항목마다 점수를 매겨 평균을 보여요.', ranking: '보기를 중요한 순서대로 늘어놓아요. 순위를 점수로 바꿔 모아요.', points: '한 사람이 100점을 보기들에 나눠 줘요.',
    grid: '항목마다 가로축과 세로축의 점수를 매겨 평면에 놓아요.', pin: '이미지에서 한 곳을 짚어요.', number: '숫자 하나를 골라 평균과 분포를 봐요.',
    qna: '질문을 올리고 서로 공감을 눌러요. 공감이 많은 질문이 위로 올라와요.',
  };
  const about = (s) => (s.type === 'quiz' ? (s.config.mode === 'type' ? '답을 직접 써서 맞히고 점수를 겨뤄요.' : '보기에서 정답을 골라 점수를 겨뤄요.') : s.type === 'content' ? `${(CONTENT_LAYOUTS.find((x) => x[0] === s.config.layout) || [])[2] || ''}. 응답은 받지 않아요.` : ABOUT[s.type]);
  // 정답 고르기: 보기 번호 단추. 캔버스의 동그라미와 같은 일을 하지만 늘 크고, 줄이 많아도 누르기 쉽다
  function rightPick(s, L) {
    if (narrow.matches) return null; // 시트에서는 바로 위 보기 목록의 동그라미로 고른다
    const none = !L.arr.some((_, i) => L.mark.has(i));
    return sub('정답', el('div', { class: 'right-pick' + (none ? ' is-ask' : '') }, L.arr.map((o, i) => el('button', { class: L.mark.has(i) ? 'on' : '', type: 'button', 'aria-pressed': L.mark.has(i) ? 'true' : 'false', 'aria-label': `${i + 1}번 ${o || ''} 정답`, title: o || `보기 ${i + 1}`, style: { '--c': `var(--c${(i % 8) + 1})` }, onclick: () => optMark(i) }, el('b', { text: String(i + 1) }), L.mark.has(i) ? icon('check', 14) : null))),
      hint(none ? '정답을 골라 주세요. 여기서 번호를 누르거나 슬라이드의 동그라미를 눌러요.' : `정답: ${L.arr.map((o, i) => (L.mark.has(i) ? o || `보기 ${i + 1}` : null)).filter(Boolean).join(', ')}`));
  }
  const area = (value, attrs, oninput) => el('textarea', Object.assign({ value: value || '' }, attrs, { oninput: (e) => { oninput(e.target.value); typed(); drawSoon(); } }));
  function sections(s) {
    const c = s.config;
    const out = [el('p', { class: 'ed-about', text: about(s) })];
    const L = listOf(s);
    // 좁은 화면에서는 캔버스 글자가 작으니 글도 여기서 고친다
    if (narrow.matches) {
      const own = Viz.ownsTitle(s);
      if (!own || c.layout === 'heading') out.push(group(s.type === 'content' ? '제목' : '질문', area(s.question, { class: 'q-area', rows: '2', maxlength: '200', placeholder: s.type === 'content' ? '제목을 입력해 주세요' : '질문을 입력해 주세요', 'aria-label': s.type === 'content' ? '제목' : '질문' }, (v) => { s.question = v.replace(/\n/g, ' '); })));
      if (L) out.push(group(L.noun, listEditor(L.arr, L), L.mark ? hint(L.arr.some((_, i) => L.mark.has(i)) ? '초록 동그라미가 정답이에요.' : '정답인 보기의 동그라미를 눌러 주세요.') : null));
      if (s.type === 'content' && !L && c.layout !== 'join') {
        if (c.layout === 'number') out.push(group('큰 숫자', text(c.big, { maxlength: '14', placeholder: '87%', 'aria-label': '큰 숫자' }, (v) => { c.big = v; })));
        const name = c.layout === 'quote' ? '인용문' : c.layout === 'image' ? '이미지 설명' : c.layout === 'paragraph' ? '본문' : '설명';
        out.push(group(name, area(c.body, { rows: '3', maxlength: '1500', 'aria-label': name }, (v) => { c.body = v; })));
      }
    }
    out.push(lookPart(s), answerPart(s, L), runPart(s));
    return out;
  }

  // ----- 결과 모양 -----
  function lookPart(s) {
    const c = s.config;
    switch (s.type) {
      case 'choice':
        return group('결과 모양', looks([['bars', '막대', 'bars'], ['donut', '도넛', 'donut'], ['pie', '파이', 'pie'], ['dots', '점', 'dots']], c.layout, (v) => { c.layout = v; }),
          (c.layout === 'donut' || c.layout === 'pie') && c.options.length > 6 ? hint('보기가 6개를 넘으면 막대로 보여 줘요.') : null,
          sw('퍼센트를 크게 보여 주기', '끄면 사람 수를 크게 보여 줘요', c.percent, (v) => { c.percent = v; }));
      case 'open':
        return group('결과 모양', looks([['grid', '쪽지', 'grid'], ['bubbles', '말풍선', 'bubbles'], ['spotlight', '하나씩', 'spotlight']], c.layout, (v) => { c.layout = v; }));
      case 'scale':
        return group('결과 모양', looks([['bars', '막대와 평균', 'rails'], ['spider', '거미줄', 'spider']], c.layout, (v) => { c.layout = v; }), c.layout === 'spider' && !cv.box.querySelector('.vz-spider-plot') ? hint('항목이 적으면 거미줄 대신 막대로 보여 줘요.') : null);
      case 'content':
        return [group('슬라이드 모양', looks(CONTENT_LAYOUTS.map(([v, label]) => [v, label, v]), c.layout, (v) => { c.layout = v; })),
          IMAGE_LAYOUTS.includes(c.layout) ? group('이미지', imagePicker(c), hint(c.layout === 'heading' ? '넣으면 캐릭터 자리에 나와요. 공개해도 되는 것만 올려 주세요.' : c.layout === 'image' ? '공개해도 되는 것만 올려 주세요.' : '글 옆에 나와요. 공개해도 되는 것만 올려 주세요.')) : null,
          c.layout === 'quote' ? group('출처', text(c.author, { maxlength: '40', placeholder: '누구의 말인가요? 없어도 돼요', 'aria-label': '출처' }, (v) => { c.author = v; })) : null];
      case 'pin':
        return group('이미지', imagePicker(c), hint('공개해도 되는 것만 올려 주세요.'));
      default:
        return null;
    }
  }

  // ----- 응답 -----
  function answerPart(s, L) {
    const c = s.config;
    const pair = (name, k, ph) => sub(name, el('div', { class: 'pair' }, field('낮은 쪽', text(c[k + 'Low'], { maxlength: '16', placeholder: ph[0] }, (v) => { c[k + 'Low'] = v; })), field('높은 쪽', text(c[k + 'High'], { maxlength: '16', placeholder: ph[1] }, (v) => { c[k + 'High'] = v; }))));
    switch (s.type) {
      case 'choice':
        return group('응답', sw('여러 개 고르기', '한 사람이 둘 이상 고를 수 있어요', c.multi, (v) => { c.multi = v; }),
          sw('정답이 있는 질문', '결과를 본 뒤 정답을 보여 줄 수 있어요', asksRight(s), (v) => {
            wantsRight.set(s.id, v);
            if (!v) c.correct = [];
          }), L.mark ? rightPick(s, L) : null);
      case 'quiz':
        return group('응답', sub('답하는 방법', seg([['select', '보기에서 고르기'], ['type', '직접 입력']], c.mode, (v) => { c.mode = v; })),
          c.mode === 'select' ? [rightPick(s, L), sw('정답 여러 개', '고른 보기가 모두 정답이에요', manyRight(s), (v) => {
            multiRight.set(s.id, v);
            if (!v) c.correct = c.correct.slice(0, 1);
          })] : sub('정답으로 인정할 답', listEditor(c.answers, { noun: '답', min: 1, max: 10, len: 40 }), hint('대소문자, 띄어쓰기, 문장 부호는 가리지 않아요.')),
          sub('점수', seg([['speed', '빠를수록 높게'], ['flat', '모두 똑같이']], c.scoring, (v) => { c.scoring = v; }), hint(c.scoring === 'speed' ? '맞히면 500~1,000점이에요. 빨리 답할수록 높아요.' : '맞히면 모두 1,000점이에요.')));
      case 'wordcloud':
        return group('응답', sub('한 번에 적는 단어', seg([[1, '1개'], [2, '2개'], [3, '3개'], [4, '4개'], [5, '5개']], c.maxWords, (v) => { c.maxWords = v; })), sw('여러 번 보내기', '같은 사람이 단어를 더 보탤 수 있어요', c.multi, (v) => { c.multi = v; }));
      case 'open':
        return group('응답', numRow('최대 글자 수', '20~300자', c.maxLen, 20, 300, (n) => { c.maxLen = n || 150; }, '자', { step: '10' }), sw('여러 번 보내기', '한 사람이 10개까지 보낼 수 있어요', c.multi, (v) => { c.multi = v; }));
      case 'scale':
        return group('응답', numRow('최고 점수', '3~10점', c.max, 3, 10, (n) => { c.max = n || 5; }, '점', { step: '1' }),
          el('div', { class: 'pair' }, field('1점의 뜻', text(c.minLabel, { maxlength: '20' }, (v) => { c.minLabel = v; })), field(`${c.max}점의 뜻`, text(c.maxLabel, { maxlength: '20' }, (v) => { c.maxLabel = v; }))));
      case 'grid':
        return [group('가로축', field('이름', text(c.xLabel, { maxlength: '30' }, (v) => { c.xLabel = v; })), pair('끝의 뜻', 'x', ['적음', '많음'])),
          group('세로축', field('이름', text(c.yLabel, { maxlength: '30' }, (v) => { c.yLabel = v; })), pair('끝의 뜻', 'y', ['작음', '큼']))];
      case 'pin':
        return c.imageId ? group('정답 영역', hint(c.correct ? '슬라이드의 이미지를 다시 끌면 새로 그려요.' : '정답이 있는 질문이면 슬라이드의 이미지 위를 끌어 네모를 그려요. 없어도 돼요.'), c.correct ? el('button', { class: 'btn sm', type: 'button', text: '정답 영역 지우기', onclick: () => { before(); c.correct = null; changed(); } }) : null) : null;
      case 'number':
        return group('응답', el('div', { class: 'pair' }, numField('최솟값', c.min, -1e9, 1e9, (n) => { c.min = n === null ? 0 : n; }), numField('최댓값', c.max, -1e9, 1e9, (n) => { c.max = n === null ? 100 : n; })),
          el('div', { class: 'pair' }, numField('눈금 간격', c.step, 0.01, 1e9, (n) => { c.step = n || 1; }), field('단위', text(c.unit, { maxlength: '8', placeholder: '명, 년 …', 'aria-label': '단위' }, (v) => { c.unit = v; }))),
          el('div', { class: 'pair' }, numField('정답', c.correct, -1e9, 1e9, (n) => { c.correct = n; }, '없음'), numField('허용 오차', c.margin, 0, 1e9, (n) => { c.margin = n || 0; }, '0', c.correct === null || c.correct === '')),
          hint(c.correct === null || c.correct === '' ? '정답을 비워 두면 분포만 봐요.' : c.margin ? `${c.correct - c.margin}~${c.correct + c.margin}${c.unit || ''}까지 맞은 것으로 봐요.` : `${c.correct}${c.unit || ''}만 맞은 것으로 봐요.`));
      case 'qna':
        return group('응답', hint(pres.settings.qna === 'all' ? '지금은 모든 슬라이드에서 질문을 받아요.' : '발표 내내 질문을 받으려면 "모든 슬라이드에서 질문 받기"를 켜요.'), hint(pres.settings.qnaModeration ? '승인한 질문만 큰 화면에 보여요.' : '올라온 질문이 바로 큰 화면에 보여요.'),
          el('button', { class: 'btn sm', type: 'button', onclick: openSettings }, icon('sliders', 16), '질문 받기 설정'));
      default:
        return null;
    }
  }

  // ----- 진행 -----
  function runPart(s) {
    const c = s.config;
    const self = pres.settings.pace === 'audience';
    if (s.type === 'quiz') {
      return group('진행', sub('답할 시간', seg([[10, '10초'], [20, '20초'], [30, '30초'], [60, '1분']], c.seconds, (v) => { c.seconds = v; })), numRow('직접 정하기', '5~120초', c.seconds, 5, 120, (n) => { c.seconds = n || 20; }, '초', { step: '5' }));
    }
    if (!POLLS.includes(s.type)) return null;
    const secs = c.seconds || 0;
    const TIMES = [[0, '없음'], [30, '30초'], [60, '1분'], [120, '2분'], [180, '3분'], [300, '5분']];
    return group('진행',
      sub('제한 시간', seg(TIMES, secs, (v) => { c.seconds = v; }, 'times'),
        self ? hint('참가자가 각자 넘기는 발표에서는 제한 시간을 쓰지 않아요.') : !TIMES.some((x) => x[0] === secs) ? hint(`지금은 ${secWord(secs)}예요.`) : secs ? hint('이 슬라이드를 처음 띄울 때 시간이 가기 시작해요.') : null),
      sw('처음에 결과 가리기', '발표자가 보여 줄 때까지 큰 화면에 나오지 않아요', !!c.hideStart, (v) => { c.hideStart = v; }),
      s.type === 'open' ? [sw('공감 투표', '글을 모은 뒤 서로의 글에 공감을 눌러요', !!c.vote, (v) => { c.vote = v; }),
        c.vote ? numRow('한 사람이 누를 수 있는 공감', '1~10개', c.votes || 3, 1, 10, (n) => { c.votes = n || 3; }, '개', { step: '1' }) : null,
        c.vote && self ? hint('참가자가 각자 넘기는 발표에서는 공감 투표를 쓸 수 없어요.') : null] : null);
  }

  // 좁은 화면: 속성은 아래에서 올라오는 시트
  let sheetOpen = null;
  function openSheet() {
    if (sheetOpen) return;
    renderPanel();
    sheetOpen = LP.sheet('내용과 설정', panel, { onClose: () => {
      inspHome.append(panel);
      sheetOpen = null;
    } });
    sheetOpen.el.classList.add('ed-sheet');
  }
  const onNarrow = () => {
    if (!narrow.matches && sheetOpen) sheetOpen.close();
    renderPanel();
    fitBench();
  };
  if (narrow.addEventListener) narrow.addEventListener('change', onNarrow);
  else if (narrow.addListener) narrow.addListener(onNarrow);

  // ===================================================================
  // 테마 · 설정: 테마(실제 슬라이드로 미리 보기), 진행 방식, 질문, 이름, 반응. 저장을 눌러야 적용된다.
  // ===================================================================
  function openSettings() {
    const st = JSON.parse(JSON.stringify(pres.settings));
    const body = el('div', { class: 'set-body' });
    const s = cur();
    const covers = new Map();
    const cover = (t) => {
      if (!covers.has(t.id)) {
        const view = s ? filledView(s) : { type: 'content', question: pres.title, config: { layout: 'heading', body: '' } };
        covers.set(t.id, el('span', { class: 'cover' }, LP.mini(view, s && s.type !== 'content' ? '질문을 입력해 주세요' : '', { theme: t.id, tally: s && !(s.type === 'quiz' && s.config.mode === 'select') ? tallyOf(s, view) : null })));
      }
      return covers.get(t.id);
    };
    const paint = () => {
      const a = document.activeElement;
      const keepAt = a && body.contains(a) ? $$(FOCUSABLE, body).indexOf(a) : -1;
      const upd = (fn) => (v) => {
        fn(v);
        paint();
      };
      const toggle = (label, help, value, set) => el('label', { class: 'switch' }, el('input', { type: 'checkbox', checked: value, onchange: (e) => upd(set)(e.target.checked) }), el('span', { class: 'track' }), el('span', { class: 'label' }, label, el('small', { text: help })));
      const pick = (options, value, set) => roving(el('div', { class: 'seg', role: 'radiogroup' }, options.map(([v, label]) => el('button', { class: v === value ? 'on' : '', type: 'button', role: 'radio', 'aria-checked': v === value ? 'true' : 'false', tabindex: v === value ? '0' : '-1', text: label, onclick: () => upd(set)(v) }))));
      put(clear(body),
        group('무대 테마', el('div', { class: 'swatches', role: 'radiogroup', 'aria-label': '무대 테마' }, THEMES.map((t) => el('button', { class: 'swatch' + (st.theme === t.id ? ' on' : ''), type: 'button', role: 'radio', 'aria-checked': st.theme === t.id ? 'true' : 'false', onclick: () => upd(() => { st.theme = t.id; })() }, cover(t), el('span', { text: t.name }))))),
        group('진행 방식', pick([['presenter', '발표자가 넘기기'], ['audience', '참가자가 각자 넘기기']], st.pace, (v) => { st.pace = v; }),
          st.pace === 'audience' ? hint('참가자가 슬라이드를 앞뒤로 넘기며 각자 속도로 응답해요(퀴즈는 빼고). 설문처럼 쓸 때 좋아요.') : null),
        group('질문 받기',
          toggle('모든 슬라이드에서 질문 받기', '끄면 Q&A 슬라이드에서만 받아요', st.qna === 'all', (v) => { st.qna = v ? 'all' : 'slide'; }),
          toggle('승인한 질문만 큰 화면에 보이기', '리모컨이나 질문 목록에서 승인해요', st.qnaModeration, (v) => { st.qnaModeration = v; })),
        group('이름과 결과',
          toggle('응답에 이름 기록하기', '켜면 내려받은 결과에 누가 어떤 응답을 했는지 나와요', st.names, (v) => { st.names = v; }),
          toggle('참가자 휴대폰에도 결과 보이기', '응답한 뒤 자기 화면에서 지금까지의 결과를 볼 수 있어요', st.deviceResults, (v) => { st.deviceResults = v; })),
        group('큰 화면에 띄울 반응', el('div', { class: 'rx-pick' }, Object.keys(REACTIONS).map((k) => el('button', { class: st.reactions.includes(k) ? 'on' : '', type: 'button', title: REACTIONS[k].label, 'aria-label': REACTIONS[k].label, 'aria-pressed': st.reactions.includes(k) ? 'true' : 'false', onclick: () => upd(() => { st.reactions = st.reactions.includes(k) ? st.reactions.filter((x) => x !== k) : [...st.reactions, k]; })() }, reactionIcon(k, 24))))),
        group('퀴즈 순위표', pick([['each', '문제마다 보이기'], ['final', '마지막에만 보이기']], st.quizBoard, (v) => { st.quizBoard = v; })),
        hint('질문과 보기에 사내 기밀이나 개인정보를 적지 마세요. 이 자료는 회사 밖 서버에 저장돼요.'));
      if (keepAt >= 0) {
        const again = $$(FOCUSABLE, body)[keepAt];
        if (again) again.focus({ preventScroll: true });
      }
    };
    paint();
    dialogOpens();
    modal('테마 · 설정', body, [{ label: '취소', kind: 'quiet', value: false }, { label: '저장', kind: 'primary', value: true }]).then((ok) => {
      if (!ok || JSON.stringify(st) === JSON.stringify(pres.settings)) return;
      before();
      pres.settings = st;
      schedule();
      pushHist();
      renderAll();
    });
    scrollCue(body);
    const on = body.querySelector('.swatch.on');
    if (on) on.focus();
  }

  // ===================================================================
  // 단축키
  // ===================================================================
  const inField = (t) => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('.modal-back:not(.out), .sheet-back:not(.out)')) return; // 닫히는 중인 창은 없는 것으로 본다
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 's') {
      e.preventDefault();
      if (dirty) save();
    } else if (mod && (k === 'z' || k === 'y')) {
      // 글을 치는 중에도 편집기의 되돌리기를 쓴다: 복제·유형 바꾸기·여러 줄 붙여넣기 뒤에는 커서가 글상자에 들어가 있어
      // 브라우저의 글 되돌리기에 맡기면 아무 일도 일어나지 않는다
      e.preventDefault();
      if (e.isComposing) return;
      const fwd = k === 'y' || e.shiftKey;
      if (!(fwd ? redo() : undo())) toast(fwd ? '다시 할 것이 없어요' : '되돌릴 것이 없어요');
    } else if (mod && k === 'd' && !inField(e.target)) {
      e.preventDefault();
      duplicate();
    }
  });

  function renderAll() {
    renderList();
    renderBench();
    renderPanel();
    paintUndo();
  }
  paintNotes();
  renderAll();
})();
