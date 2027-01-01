'use strict';
// 발표 자료 편집: 왼쪽 슬라이드 목록, 가운데 미리보기, 오른쪽 속성. 고칠 때마다 자동으로 저장한다.
(async function () {
  const { $, el, put, clear, api, toast, qs, icon, modal, confirmBox, menu, TYPES, THEMES, typeTile, topbar, reactionIcon, REACTIONS, qrSvg } = LP;
  const id = qs('id');
  if (!id) {
    location.replace('/app');
    return;
  }
  const user = await LP.requireUser();
  let pres;
  try {
    pres = await api('GET', '/api/presentations/' + id);
  } catch (e) {
    toast(e.message, true);
    setTimeout(() => location.replace('/app'), 1500);
    return;
  }
  let sel = 0;
  let saveTimer = 0;
  let savePromise = Promise.resolve();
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
    quiz: () => ({ mode: 'select', options: ['', '', '', ''], correct: [0], answers: [''], seconds: 20, scoring: 'speed' }),
    qna: () => ({}),
    content: () => ({ layout: 'heading', body: '', imageId: null, big: '', author: '' }),
  };
  const GROUPS = [
    ['자주 쓰는 질문', ['choice', 'wordcloud', 'open', 'scale', 'ranking', 'qna']],
    ['퀴즈', ['quiz']],
    ['더 많은 질문', ['points', 'grid', 'pin', 'number']],
    ['내용 슬라이드', ['content']],
  ];

  // ----- 뼈대 -----
  const titleInput = el('input', { type: 'text', class: 'title-input', maxlength: '80', value: pres.title, placeholder: '발표 제목', 'aria-label': '발표 제목', oninput: () => { pres.title = titleInput.value; schedule(); } });
  const saveState = el('span', { class: 'save-state' }, icon('check', 15), el('span', { text: '저장됨' }));
  const startBtn = el('button', { class: 'btn primary', id: 'start-btn', onclick: start }, icon('play', 16), '발표 시작');
  const slidesBox = el('div', { class: 'ed-slides' });
  const stage = el('section', { class: 'ed-stage' });
  const panel = el('aside', { class: 'ed-panel' });
  put($('#root'),
    topbar(user, [titleInput, saveState], [el('button', { class: 'btn', id: 'settings-btn', onclick: openSettings }, icon('sliders', 17), '설정'), startBtn]),
    el('div', { class: 'ed' },
      el('aside', { class: 'ed-list' }, slidesBox, el('div', { class: 'ed-add' }, el('button', { class: 'btn soft block', id: 'add-slide', onclick: () => pickType((t, extra) => addSlide(t, extra)) }, icon('plus', 18), '새 슬라이드'))),
      stage, panel));

  // ----- 저장 -----
  const setSave = (text, bad) => {
    saveState.lastChild.textContent = text;
    saveState.classList.toggle('bad', !!bad);
    saveState.firstChild.classList.toggle('hidden', text !== '저장됨');
  };
  function schedule() {
    setSave('저장 중…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 600);
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    const body = { title: pres.title, settings: pres.settings, slides: pres.slides };
    savePromise = savePromise.then(() => api('PUT', '/api/presentations/' + id, body)).then(() => {
      if (!saveTimer) setSave('저장됨');
    }, (e) => {
      setSave('저장 실패', true);
      toast('저장하지 못했습니다: ' + e.message, true);
    });
    return savePromise;
  }
  window.addEventListener('beforeunload', (e) => {
    if (saveTimer) {
      save();
      e.preventDefault();
    }
  });
  async function start() {
    startBtn.disabled = true;
    await save();
    if (!(await LP.startPresentation(id))) startBtn.disabled = false;
  }

  // ----- 유형 고르기 -----
  function pickType(onPick, title) {
    let close;
    const card = (t, extra, name, help) => el('button', { class: 'type-card', onclick: () => { close(); onPick(t, extra); } }, typeTile(t), el('span', null, name || TYPES[t].name, el('small', { text: help || TYPES[t].help })));
    const groups = el('div', { class: 'type-groups' }, GROUPS.map(([name, types]) => el('div', null, el('h3', { text: name }), el('div', { class: 'type-grid' }, types.flatMap((t) => {
      if (t === 'quiz') return [card('quiz', { mode: 'select' }, '퀴즈 · 보기에서 고르기', '정답을 골라 맞히기'), card('quiz', { mode: 'type' }, '퀴즈 · 직접 입력', '답을 써서 맞히기')];
      if (t === 'content') return [['heading', '제목', '큰 제목과 한 줄 설명'], ['paragraph', '본문', '글과 이미지'], ['bullets', '목록', '줄마다 항목 하나'], ['image', '이미지', '이미지를 크게'], ['quote', '인용', '한 문장을 강조'], ['number', '큰 숫자', '숫자 하나를 크게'], ['join', '참가 안내', 'QR과 코드 보여 주기']].map(([layout, n, h]) => card('content', { layout }, n, h));
      return [card(t)];
    })))));
    modal(title || '어떤 슬라이드를 추가할까요?', groups, [], { wide: true, onOpen: (c) => (close = c) });
  }
  function addSlide(type, extra, copy) {
    if (pres.slides.length >= 60) return toast('슬라이드는 60장까지 만들 수 있습니다.', true);
    const s = copy || { id: newId(), type, question: '', notes: '', config: Object.assign(DEFAULTS[type](), extra) };
    pres.slides.splice(Math.min(pres.slides.length, sel + 1), 0, s);
    sel = Math.min(sel + 1, pres.slides.length - 1);
    schedule();
    renderAll();
    const q = $('#q-input');
    if (q) q.focus();
    return undefined;
  }
  function changeType(type, extra) {
    const s = pres.slides[sel];
    const old = s.config;
    const c = Object.assign(DEFAULTS[type](), extra);
    const list = (old.options || old.items || []).filter(Boolean);
    if (list.length) {
      if ('options' in c) c.options = list.slice(0, type === 'quiz' ? 6 : 10);
      if ('items' in c) c.items = list.slice(0, 8);
    }
    if (type === 'content' && s.type === 'content') Object.assign(c, { body: old.body, imageId: old.imageId, big: old.big, author: old.author }, extra);
    if ('imageId' in c && old.imageId) c.imageId = old.imageId;
    s.type = type;
    s.config = c;
    schedule();
    renderAll();
  }

  // ----- 왼쪽: 슬라이드 목록 -----
  function miniFrame(s) {
    return el('div', { class: 'frame theme-' + pres.settings.theme }, LP.mini(s, s.type === 'content' ? '' : '질문을 입력하세요'));
  }
  let dragFrom = -1;
  function renderList() {
    clear(slidesBox);
    pres.slides.forEach((s, i) => {
      const t = el('button', { class: 'ed-thumb' + (i === sel ? ' on' : ''), draggable: 'true', 'aria-label': `${i + 1}번 슬라이드`, onclick: () => { sel = i; renderAll(); } }, el('span', { class: 'n', text: String(i + 1) }), miniFrame(s));
      t.addEventListener('dragstart', (e) => {
        dragFrom = i;
        t.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
      });
      t.addEventListener('dragend', () => t.classList.remove('dragging'));
      t.addEventListener('dragover', (e) => {
        e.preventDefault();
        t.classList.add('over');
      });
      t.addEventListener('dragleave', () => t.classList.remove('over'));
      t.addEventListener('drop', (e) => {
        e.preventDefault();
        if (dragFrom < 0 || dragFrom === i) return;
        const cur = pres.slides[sel];
        const [moved] = pres.slides.splice(dragFrom, 1);
        pres.slides.splice(i, 0, moved);
        sel = pres.slides.indexOf(cur);
        dragFrom = -1;
        schedule();
        renderAll();
      });
      slidesBox.append(t);
    });
    const on = slidesBox.children[sel];
    if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function refreshThumb() {
    const t = slidesBox.children[sel];
    if (t) t.replaceChild(miniFrame(pres.slides[sel]), t.lastChild);
  }

  // ----- 가운데: 미리보기 -----
  const canvas = el('div', { class: 'canvas' });
  const canvasQ = el('div', { class: 'canvas-q' });
  const canvasV = el('div', { class: 'canvas-v' });
  put(canvas, el('div', { class: 'canvas-tag', text: `참가 ${location.host} · 코드 123 456` }), canvasQ, canvasV);
  new ResizeObserver(() => {
    canvas.style.fontSize = Math.max(8, canvas.clientWidth * 0.0152) + 'px';
    renderPreview();
  }).observe(canvas);
  function renderPreview() {
    const s = pres.slides[sel];
    if (!s) return;
    canvas.className = 'canvas theme-' + pres.settings.theme;
    const c = s.config;
    const big = s.type === 'content' && ['heading', 'quote', 'number', 'join'].includes(c.layout);
    canvasQ.textContent = s.question || (s.type === 'content' ? '' : '질문을 입력하세요');
    canvasQ.classList.toggle('ph', !s.question);
    canvasQ.classList.toggle('hidden', big || (s.type === 'content' && !s.question));
    canvasV.removeAttribute('data-vkey');
    canvasV._v = null;
    const fill = (arr, word) => (arr || []).map((o, i) => o || `${word} ${i + 1}`);
    const view = { id: s.id, type: s.type, question: s.question || (big ? '제목을 입력하세요' : ''), config: Object.assign({}, c, { options: fill(c.options, '보기'), items: fill(c.items, '항목') }) };
    if (s.type === 'qna') return Viz.qna(canvasV, [{ id: 'a', text: '청중이 올린 질문이 공감 순으로 나타납니다.', votes: 8, status: 'visible', at: 1 }, { id: 'b', text: '두 번째 질문 예시', votes: 3, status: 'visible', at: 2 }], 'preview-qna', { fit: true });
    if (s.type === 'content') return Viz.draw(canvasV, view, null, { fit: true, join: () => el('div', { class: 'center', style: { fontSize: '.9em' } }, el('div', { style: { width: '9em', height: '9em', margin: '0 auto .6em', background: '#fff', borderRadius: '.8em', padding: '.5em' } }, qrSvg(location.origin)), el('b', { text: '참가 코드와 QR이 크게 나옵니다', style: { fontSize: '1.1em' } })) });
    const t = Viz.sample(view, sel + 4);
    if (s.type === 'open' && c.vote && t.items) {
      // 공감 투표를 켠 슬라이드는 투표가 끝난 모습으로 보여 준다.
      t.voted = true;
      t.items.forEach((it, i) => { it.votes = Math.max(0, 7 - i * 2); });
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
    return Viz.draw(canvasV, view, t, { fit: true, reveal: s.type === 'choice' && (c.correct || []).length > 0 });
  }

  // ----- 오른쪽: 속성 -----
  const changed = (structural) => {
    schedule();
    renderPreview();
    refreshThumb();
    if (structural) renderPanel();
  };
  const text = (value, attrs, oninput) => el('input', Object.assign({ type: 'text', value: value || '' }, attrs, { oninput: (e) => { oninput(e.target.value); changed(); } }));
  const field = (label, control, hint) => el('label', { class: 'field' }, label, control, hint ? el('small', { text: hint }) : null);
  const sw = (label, hint, value, onchange) => el('label', { class: 'switch' }, el('input', { type: 'checkbox', checked: value, onchange: (e) => { onchange(e.target.checked); changed(true); } }), el('span', { class: 'track' }), el('span', { class: 'label' }, label, hint ? el('small', { text: hint }) : null));
  const seg = (options, value, onpick) => el('div', { class: 'seg', role: 'radiogroup' }, options.map(([v, label]) => el('button', { class: v === value ? 'on' : '', role: 'radio', 'aria-checked': v === value ? 'true' : 'false', text: label, onclick: () => { onpick(v); changed(true); } })));
  const num = (label, value, min, max, onchange, hint) => field(label, el('input', { type: 'number', min: String(min), max: String(max), value: value === null || value === undefined ? '' : String(value), onchange: (e) => {
    const raw = e.target.value;
    const n = raw === '' ? null : Math.min(max, Math.max(min, Number(raw)));
    onchange(n);
    changed(true);
  } }), hint);
  const sec = (title, ...kids) => el('div', { class: 'panel-sec' }, title ? el('h3', { text: title }) : null, kids);

  function listEditor(arr, o) {
    const box = el('div', { class: 'stack', style: { gap: '8px' } });
    arr.forEach((v, i) => {
      box.append(el('div', { class: 'opt-row' },
        o.mark ? el('button', { class: 'mark' + (o.mark.has(i) ? ' on' : ''), title: '정답으로 표시', 'aria-label': `${i + 1}번을 정답으로 표시`, 'aria-pressed': o.mark.has(i) ? 'true' : 'false', onclick: () => { o.mark.toggle(i); changed(true); } }, icon('check', 16)) : el('span', { class: 'idx', text: String(i + 1) }),
        text(v, { maxlength: String(o.len || 80), placeholder: `${o.noun} ${i + 1}` }, (val) => { arr[i] = val; }),
        el('button', { class: 'icon-btn sm', 'aria-label': `${o.noun} ${i + 1} 지우기`, disabled: arr.length <= (o.min || 1), onclick: () => {
          arr.splice(i, 1);
          if (o.mark) o.mark.removed(i);
          changed(true);
        } }, icon('x', 16))));
    });
    box.append(el('button', { class: 'btn sm', disabled: arr.length >= (o.max || 10), onclick: () => {
      arr.push('');
      changed(true);
      const inputs = panel.querySelectorAll('.opt-row input[type=text]');
      const mine = [...inputs].filter((x) => box.contains(x));
      if (mine.length) mine[mine.length - 1].focus();
    } }, icon('plus', 15), `${o.noun} 추가`));
    return box;
  }
  const marker = (c, single) => ({
    has: (i) => c.correct.includes(i),
    toggle: (i) => { c.correct = single ? [i] : c.correct.includes(i) ? c.correct.filter((x) => x !== i) : [...c.correct, i].sort((a, b) => a - b); },
    removed: (i) => { c.correct = c.correct.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)); },
  });

  async function upload(file) {
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) throw new Error('PNG, JPG, GIF, WebP 이미지만 올릴 수 있습니다.');
    if (file.size > 3 * 1024 * 1024) throw new Error('이미지는 3MB 이하만 올릴 수 있습니다.');
    const r = await api('POST', '/api/images', file, { raw: true, headers: { 'Content-Type': file.type } });
    return r.id;
  }
  function imagePicker(c) {
    const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', class: 'hidden', onchange: async (e) => {
      if (!e.target.files[0]) return;
      try {
        c.imageId = await upload(e.target.files[0]);
        if ('correct' in c && c.correct && typeof c.correct === 'object' && !Array.isArray(c.correct)) c.correct = null;
        changed(true);
      } catch (err) {
        toast(err.message, true);
      }
    } });
    return el('div', { class: 'img-drop' }, c.imageId ? el('img', { src: '/img/' + c.imageId, alt: '' }) : icon('image', 28),
      el('div', { class: 'row', style: { justifyContent: 'center' } }, el('button', { class: 'btn sm', onclick: () => file.click() }, c.imageId ? '다른 이미지로 바꾸기' : '이미지 올리기'),
        c.imageId ? el('button', { class: 'btn sm danger', text: '빼기', onclick: () => { c.imageId = null; changed(true); } }) : null),
      el('span', { class: 'tiny', text: '3MB 이하. 이미지는 서버에 올라가므로 공개해도 되는 것만 올려 주세요.' }), file);
  }
  // 이미지 위에서 끌어 정답 영역을 그린다.
  function areaPicker(c) {
    const box = el('i', { class: c.correct ? '' : 'hidden' });
    const wrap = el('div', { class: 'area-pick' }, el('img', { src: '/img/' + c.imageId, alt: '정답 영역을 그릴 이미지', draggable: 'false' }), box);
    const paint = (a) => {
      box.classList.toggle('hidden', !a);
      if (a) Object.assign(box.style, { left: a.x * 100 + '%', top: a.y * 100 + '%', width: a.w * 100 + '%', height: a.h * 100 + '%' });
    };
    paint(c.correct);
    let from = null;
    const at = (e) => {
      const r = wrap.getBoundingClientRect();
      return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
    };
    const rect = (e) => {
      const [x, y] = at(e);
      return { x: Math.min(from[0], x), y: Math.min(from[1], y), w: Math.abs(x - from[0]), h: Math.abs(y - from[1]) };
    };
    wrap.addEventListener('pointerdown', (e) => {
      wrap.setPointerCapture(e.pointerId);
      from = at(e);
    });
    wrap.addEventListener('pointermove', (e) => from && paint(rect(e)));
    wrap.addEventListener('pointerup', (e) => {
      if (!from) return;
      const a = rect(e);
      from = null;
      c.correct = a.w >= 0.02 && a.h >= 0.02 ? { x: +a.x.toFixed(3), y: +a.y.toFixed(3), w: +a.w.toFixed(3), h: +a.h.toFixed(3) } : null;
      changed(true);
    });
    return wrap;
  }

  function typeFields(s) {
    const c = s.config;
    switch (s.type) {
      case 'choice':
        return [sec('보기', listEditor(c.options, { noun: '보기', min: 2, max: 10, mark: marker(c, false) }), el('p', { class: 'hint', text: '정답이 있으면 ✓를 눌러 표시하세요. 발표 중 Enter로 공개합니다.' })),
          sec('결과 모양', seg([['bars', '막대'], ['donut', '도넛'], ['pie', '파이'], ['dots', '점']], c.layout, (v) => { c.layout = v; }), c.layout !== 'bars' && c.layout !== 'dots' && c.options.length > 6 ? el('p', { class: 'hint', text: '보기가 6개를 넘으면 막대로 보여 줍니다.' }) : null),
          sec('옵션', sw('여러 개 선택 허용', '', c.multi, (v) => { c.multi = v; }), sw('결과를 백분율로 표시', '끄면 응답 수로 보여 줍니다.', c.percent, (v) => { c.percent = v; }))];
      case 'ranking':
        return [sec('순서를 정할 보기', listEditor(c.options, { noun: '보기', min: 2, max: 10 }))];
      case 'points':
        return [sec('점수를 나눠 줄 보기', listEditor(c.options, { noun: '보기', min: 2, max: 10 }), el('p', { class: 'hint', text: '참가자가 100점을 보기들에 나눠 줍니다.' }))];
      case 'quiz':
        return [sec('답하는 방법', seg([['select', '보기에서 고르기'], ['type', '직접 입력']], c.mode, (v) => { c.mode = v; })),
          c.mode === 'select'
            ? sec('보기와 정답', listEditor(c.options, { noun: '보기', min: 2, max: 6, mark: marker(c, false) }), el('p', { class: 'hint', text: '✓를 눌러 정답을 표시하세요. 여러 개를 정답으로 둘 수 있습니다.' }))
            : sec('정답으로 인정할 답', listEditor(c.answers, { noun: '답', min: 1, max: 10, len: 40 }), el('p', { class: 'hint', text: '대소문자, 띄어쓰기, 문장 부호는 구분하지 않습니다.' })),
          sec('시간과 점수', num('답할 시간(초)', c.seconds, 5, 120, (n) => { c.seconds = n || 20; }),
            seg([['speed', '빨리 맞힐수록 높게'], ['flat', '맞히면 1000점']], c.scoring, (v) => { c.scoring = v; }),
            el('p', { class: 'hint', text: c.scoring === 'speed' ? '정답이면 500~1000점. 빨리 답할수록 높습니다.' : '정답이면 모두 1000점입니다.' }))];
      case 'wordcloud':
        return [sec('옵션', num('한 번에 적을 수 있는 단어 수', c.maxWords, 1, 5, (n) => { c.maxWords = n || 3; }), sw('여러 번 제출 허용', '같은 사람이 단어를 계속 보탤 수 있습니다.', c.multi, (v) => { c.multi = v; }))];
      case 'open':
        return [sec('결과 모양', seg([['grid', '격자'], ['bubbles', '말풍선'], ['spotlight', '하나씩']], c.layout, (v) => { c.layout = v; })),
          sec('옵션', num('최대 글자 수', c.maxLen, 20, 300, (n) => { c.maxLen = n || 150; }), sw('여러 번 제출 허용', '한 사람이 응답을 10개까지 보낼 수 있습니다.', c.multi, (v) => { c.multi = v; })),
          sec('공감 투표', sw('응답에 공감 투표 받기', '응답을 모은 뒤 Enter를 누르면, 참가자들이 서로의 응답에 공감을 줍니다. 아이디어를 모아 고를 때 좋습니다.', !!c.vote, (v) => { c.vote = v; }),
            c.vote ? num('한 사람이 줄 수 있는 공감 수', c.votes || 3, 1, 10, (n) => { c.votes = n || 3; }) : null,
            c.vote && pres.settings.pace === 'audience' ? el('p', { class: 'hint', text: '지금은 진행 방식이 "청중 속도"라서 공감 투표를 쓸 수 없습니다. 설정에서 "발표자 속도"로 바꿔 주세요.' }) : null)];
      case 'scale':
        return [sec('평가 항목', listEditor(c.items, { noun: '항목', min: 1, max: 8 })),
          sec('점수', num('최고 점수', c.max, 3, 10, (n) => { c.max = n || 5; }), el('div', { class: 'pair' }, field('1점의 뜻', text(c.minLabel, { maxlength: '20' }, (v) => { c.minLabel = v; })), field(`${c.max}점의 뜻`, text(c.maxLabel, { maxlength: '20' }, (v) => { c.maxLabel = v; })))),
          sec('결과 모양', seg([['bars', '분포와 평균'], ['spider', '거미줄']], c.layout, (v) => { c.layout = v; }), c.layout === 'spider' && c.items.length < 3 ? el('p', { class: 'hint', text: '거미줄은 항목이 3개 이상일 때 쓸 수 있습니다.' }) : null)];
      case 'grid':
        return [sec('평가할 항목', listEditor(c.items, { noun: '항목', min: 1, max: 8, len: 60 })),
          sec('가로축', field('이름', text(c.xLabel, { maxlength: '30' }, (v) => { c.xLabel = v; })), el('div', { class: 'pair' }, field('낮은 쪽', text(c.xLow, { maxlength: '16' }, (v) => { c.xLow = v; })), field('높은 쪽', text(c.xHigh, { maxlength: '16' }, (v) => { c.xHigh = v; })))),
          sec('세로축', field('이름', text(c.yLabel, { maxlength: '30' }, (v) => { c.yLabel = v; })), el('div', { class: 'pair' }, field('낮은 쪽', text(c.yLow, { maxlength: '16' }, (v) => { c.yLow = v; })), field('높은 쪽', text(c.yHigh, { maxlength: '16' }, (v) => { c.yHigh = v; }))))];
      case 'pin':
        return [sec('이미지', imagePicker(c)),
          c.imageId ? sec('정답 영역 (선택)', areaPicker(c), el('p', { class: 'hint', text: '이미지 위에서 끌어 네모를 그리세요. 발표 중 Enter로 공개합니다.' }), c.correct ? el('button', { class: 'btn sm', text: '정답 영역 지우기', onclick: () => { c.correct = null; changed(true); } }) : null) : null];
      case 'number':
        return [sec('범위', el('div', { class: 'pair' }, num('최솟값', c.min, -1e9, 1e9, (n) => { c.min = n === null ? 0 : n; }), num('최댓값', c.max, -1e9, 1e9, (n) => { c.max = n === null ? 100 : n; })),
          el('div', { class: 'pair' }, num('눈금 간격', c.step, 0.01, 1e9, (n) => { c.step = n || 1; }), field('단위', text(c.unit, { maxlength: '8', placeholder: '예: 명, 년' }, (v) => { c.unit = v; })))),
          sec('정답 (선택)', el('div', { class: 'pair' }, num('정답', c.correct, -1e9, 1e9, (n) => { c.correct = n; }), num('허용 오차', c.margin, 0, 1e9, (n) => { c.margin = n || 0; })), el('p', { class: 'hint', text: '정답을 적으면 발표 중 Enter로 공개할 수 있습니다.' }))];
      case 'qna':
        return [sec('', el('p', { class: 'hint', text: '참가자가 질문을 올리고 서로 공감을 누릅니다. 공감이 많은 질문이 위로 올라옵니다.' }),
          el('p', { class: 'hint', text: pres.settings.qna === 'all' ? '지금은 모든 슬라이드에서 질문을 받도록 설정되어 있습니다.' : '발표 내내 질문을 받으려면 설정에서 "모든 슬라이드에서 질문 받기"를 켜세요.' }))];
      case 'content': {
        const L = c.layout;
        const body = el('textarea', { maxlength: '1500', placeholder: L === 'bullets' ? '한 줄에 항목 하나씩' : L === 'quote' ? '인용할 문장' : L === 'heading' ? '제목 아래 한 줄 설명' : '본문', oninput: (e) => { c.body = e.target.value; changed(); } });
        body.value = c.body || '';
        return [sec('슬라이드 모양', seg([['heading', '제목'], ['paragraph', '본문'], ['bullets', '목록'], ['image', '이미지'], ['quote', '인용'], ['number', '큰 숫자'], ['join', '참가 안내']], L, (v) => { c.layout = v; })),
          L === 'join' ? sec('', el('p', { class: 'hint', text: '발표 화면에 참가 주소, 코드, QR이 크게 나옵니다. 중간에 참가 방법을 다시 알릴 때 쓰세요.' })) : null,
          L === 'number' ? sec('숫자', field('크게 보일 숫자', text(c.big, { maxlength: '14', placeholder: '예: 87%' }, (v) => { c.big = v; }))) : null,
          L !== 'join' ? sec(L === 'number' ? '설명' : L === 'heading' ? '설명' : '내용', body) : null,
          L === 'quote' ? sec('출처', field('누구의 말인가요?', text(c.author, { maxlength: '40' }, (v) => { c.author = v; }))) : null,
          ['paragraph', 'bullets', 'image'].includes(L) ? sec('이미지', imagePicker(c)) : null];
      }
      default:
        return [];
    }
  }

  function renderPanel() {
    clear(panel);
    const s = pres.slides[sel];
    if (!s) return;
    const info = TYPES[s.type];
    const qInput = el('input', { id: 'q-input', type: 'text', maxlength: '200', value: s.question, placeholder: s.type === 'content' ? '제목' : '질문을 입력하세요', oninput: (e) => { s.question = e.target.value; changed(); } });
    const POLLS = ['choice', 'wordcloud', 'open', 'scale', 'ranking', 'points', 'grid', 'pin', 'number'];
    put(panel,
      sec('슬라이드 유형', el('button', { class: 'type-pick', onclick: () => pickType(changeType, '어떤 유형으로 바꿀까요?') }, typeTile(s.type), el('span', { class: 'grow' }, info.name, el('small', { text: info.help })), icon('down', 18))),
      s.type === 'content' && ['quote', 'number', 'join'].includes(s.config.layout) ? null : sec(s.type === 'content' ? '제목' : '질문', qInput),
      typeFields(s),
      POLLS.includes(s.type) ? sec('발표할 때', sw('결과를 숨긴 채 시작', '응답을 다 받은 뒤 H 키나 "결과 보이기"로 공개합니다. 먼저 나온 결과에 휩쓸리는 것을 막아 줍니다.', !!s.config.hideStart, (v) => { s.config.hideStart = v; })) : null);
  }

  function renderStage() {
    clear(stage);
    const s = pres.slides[sel];
    if (!s) {
      put(stage, el('div', { class: 'card empty', style: { margin: 'auto' } }, Avatars.el('20-0-1'), el('b', { text: '슬라이드가 없어요' }), el('button', { class: 'btn primary', onclick: () => pickType((t, extra) => addSlide(t, extra)) }, icon('plus', 18), '첫 슬라이드 만들기')));
      return;
    }
    const notes = el('textarea', { maxlength: '1000', placeholder: '발표자 메모 (리모컨에만 보입니다)', 'aria-label': '발표자 메모', oninput: (e) => { s.notes = e.target.value; schedule(); } });
    notes.value = s.notes || '';
    put(stage,
      el('div', { class: 'ed-stage-bar' }, el('span', { class: 'badge gray', text: `${sel + 1} / ${pres.slides.length}` }), el('span', { class: 'muted small', text: '발표 화면 미리보기 · 예시 데이터' }), el('div', { class: 'grow' }),
        el('button', { class: 'btn ghost sm', onclick: () => addSlide(s.type, null, Object.assign(JSON.parse(JSON.stringify(s)), { id: newId() })) }, icon('copy', 15), '복제'),
        el('button', { class: 'btn ghost sm danger', id: 'del-slide', onclick: async () => {
          if (!(await confirmBox('슬라이드를 삭제할까요?', s.question || '이 슬라이드를 삭제합니다.', '삭제', true))) return;
          pres.slides.splice(sel, 1);
          sel = Math.max(0, Math.min(sel, pres.slides.length - 1));
          schedule();
          renderAll();
        } }, icon('trash', 15), '삭제')),
      canvas, el('div', { class: 'ed-notes' }, notes));
    renderPreview();
  }

  // ----- 발표 전체 설정 -----
  function openSettings() {
    const st = pres.settings;
    const body = el('div', { class: 'stack', style: { gap: '22px' } });
    const paint = () => {
      const upd = (fn) => (v) => {
        fn(v);
        schedule();
        renderPreview();
        renderList();
        paint();
      };
      const toggle = (label, hint, key) => el('label', { class: 'switch' }, el('input', { type: 'checkbox', checked: st[key], onchange: (e) => upd(() => { st[key] = e.target.checked; })() }), el('span', { class: 'track' }), el('span', { class: 'label' }, label, el('small', { text: hint })));
      const pick = (options, value, set) => el('div', { class: 'seg' }, options.map(([v, label]) => el('button', { class: v === value ? 'on' : '', text: label, onclick: () => upd(set)(v) })));
      const files = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', multiple: true, class: 'hidden', onchange: async (e) => {
        let done = 0;
        for (const f of [...e.target.files]) {
          try {
            const imageId = await upload(f);
            pres.slides.push({ id: newId(), type: 'content', question: '', notes: '', config: Object.assign(DEFAULTS.content(), { layout: 'image', imageId }) });
            done++;
          } catch (err) {
            toast(`${f.name}: ${err.message}`, true);
          }
        }
        if (done) {
          schedule();
          renderAll();
          toast(`이미지 ${done}장을 슬라이드로 가져왔습니다.`);
        }
      } });
      put(clear(body),
        sec('테마', el('div', { class: 'swatches' }, THEMES.map((t) => el('button', { class: 'swatch theme-' + t.id + (st.theme === t.id ? ' on' : ''), 'aria-pressed': st.theme === t.id ? 'true' : 'false', onclick: () => upd(() => { st.theme = t.id; })() }, el('div', { class: 'chip-bg' }, [12, 22, 16].map((h) => el('i', { style: { height: h + 'px' } }))), el('span', { text: t.name }))))),
        sec('진행 방식', pick([['presenter', '발표자 속도'], ['audience', '청중 속도']], st.pace, (v) => { st.pace = v; }),
          el('p', { class: 'hint', text: st.pace === 'audience' ? '참가자가 슬라이드를 앞뒤로 넘기며 각자 속도로 응답합니다(퀴즈는 제외). 설문처럼 쓸 때 좋습니다.' : '발표자가 넘기는 슬라이드에만 응답합니다.' })),
        sec('반응', el('div', { class: 'rx-pick' }, Object.keys(REACTIONS).map((k) => el('button', { class: st.reactions.includes(k) ? 'on' : '', title: REACTIONS[k].label, 'aria-label': REACTIONS[k].label, 'aria-pressed': st.reactions.includes(k) ? 'true' : 'false', onclick: () => upd(() => { st.reactions = st.reactions.includes(k) ? st.reactions.filter((x) => x !== k) : [...st.reactions, k]; })() }, reactionIcon(k, 28)))),
          el('p', { class: 'hint', text: '참가자가 누르면 발표 화면 오른쪽 아래에서 떠오릅니다. 쓰지 않을 반응은 꺼 두세요.' })),
        sec('청중 질문 (Q&A)', toggle('모든 슬라이드에서 질문 받기', '끄면 Q&A 슬라이드에서만 받습니다. 발표 중 Q 키로 질문 목록을 엽니다.', '_qnaAll'), toggle('승인한 질문만 화면에 보이기', '리모컨이나 질문 목록에서 승인합니다.', 'qnaModeration')),
        sec('이름과 결과', toggle('응답에 이름 기록하기', '켜면 내보낸 결과에 누가 어떤 응답을 했는지 나옵니다. 꺼 두면 이름은 입장 화면과 순위표에만 쓰입니다.', 'names'), toggle('참가자 휴대폰에도 결과 보이기', '응답한 뒤 자기 화면에서 지금까지의 결과를 볼 수 있습니다.', 'deviceResults')),
        sec('퀴즈 순위표', pick([['each', '문제마다 보이기'], ['final', '마지막에만 보이기']], st.quizBoard, (v) => { st.quizBoard = v; })),
        sec('이미지 여러 장 가져오기', el('div', null, el('button', { class: 'btn', onclick: () => files.click() }, icon('image', 18), '이미지 골라서 슬라이드로 만들기'), files), el('p', { class: 'hint', text: '파워포인트를 이미지로 저장한 뒤 한꺼번에 고르면, 장마다 이미지 슬라이드가 됩니다.' })),
        el('p', { class: 'hint', text: '질문과 보기에 사내 기밀이나 개인정보를 적지 마세요. 이 자료는 사외 서버에 저장됩니다.' }));
    };
    // qna 설정은 'slide' | 'all' 이라서 스위치용 가짜 키로 이어 준다.
    Object.defineProperty(st, '_qnaAll', { get: () => st.qna === 'all', set: (v) => { st.qna = v ? 'all' : 'slide'; }, enumerable: false, configurable: true });
    paint();
    modal('발표 전체 설정', body, [{ label: '닫기', kind: 'primary', value: true }], { wide: true });
  }

  function renderAll() {
    renderList();
    renderStage();
    renderPanel();
  }
  renderAll();
})();
