'use strict';
// 발표 자료 편집. 고칠 때마다 자동으로 저장한다.
(async function () {
  const { $, el, clear, api, toast, qs, TYPE_NAMES, TYPE_HELP, topbar } = LP;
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
  const TYPE_ORDER = ['choice', 'wordcloud', 'open', 'scale', 'ranking', 'quiz', 'qna', 'content'];
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
  const DEFAULTS = {
    choice: () => ({ options: ['', ''], multi: false }),
    wordcloud: () => ({ maxWords: 3 }),
    open: () => ({ maxLen: 150 }),
    scale: () => ({ items: [''], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' }),
    ranking: () => ({ options: ['', '', ''] }),
    quiz: () => ({ options: ['', '', '', ''], correct: 0, seconds: 20 }),
    qna: () => ({}),
    content: () => ({ body: '', imageId: null }),
  };

  // ----- 뼈대 -----
  const titleInput = el('input', { type: 'text', maxlength: '80', value: pres.title, placeholder: '발표 제목', style: { maxWidth: '360px' }, oninput: () => { pres.title = titleInput.value; schedule(); } });
  const saveState = el('span', { class: 'save-state', text: '저장됨' });
  const startBtn = el('button', { class: 'btn primary', text: '발표 시작', onclick: start });
  const listBox = el('aside', { class: 'slide-list' });
  const mainBox = el('section', { class: 'stack' });
  $('#root').append(topbar(user, [titleInput, saveState, startBtn]), el('div', { class: 'editor' }, listBox, mainBox));

  // ----- 저장 -----
  function schedule() {
    saveState.textContent = '저장 중…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 600);
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    const body = { title: pres.title, settings: pres.settings, slides: pres.slides };
    savePromise = savePromise.then(() => api('PUT', '/api/presentations/' + id, body)).then(() => {
      if (!saveTimer) saveState.textContent = '저장됨';
    }, (e) => {
      saveState.textContent = '저장 실패';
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
    try {
      await save();
      const r = await api('POST', `/api/presentations/${id}/sessions`, {});
      location.href = '/present?s=' + r.id;
    } catch (e) {
      toast(e.message, true);
      startBtn.disabled = false;
    }
  }

  // ----- 슬라이드 목록 -----
  function renderList() {
    clear(listBox);
    pres.slides.forEach((s, i) => {
      listBox.append(el('button', { class: 'thumb' + (i === sel ? ' on' : ''), onclick: () => { sel = i; renderAll(); } },
        el('span', { class: 'num', text: String(i + 1) }),
        el('span', { class: 'grow' }, el('span', { class: 't', text: TYPE_NAMES[s.type] }), el('span', { class: 'q', text: s.question || '(질문 없음)' }))));
    });
    listBox.append(el('div', { class: 'card stack', style: { padding: '12px' } }, el('b', { class: 'small', text: '+ 슬라이드 추가' }),
      el('div', { class: 'type-menu' }, TYPE_ORDER.map((t) => el('button', { onclick: () => addSlide(t) }, TYPE_NAMES[t], el('small', { text: TYPE_HELP[t] }))))));
  }
  function addSlide(type, extra) {
    if (pres.slides.length >= 60) return toast('슬라이드는 60장까지 만들 수 있습니다.', true);
    pres.slides.splice(sel + 1, 0, Object.assign({ id: newId(), type, question: '', config: DEFAULTS[type]() }, extra));
    sel = Math.min(sel + 1, pres.slides.length - 1);
    schedule();
    renderAll();
    const q = $('#q-input');
    if (q) q.focus();
  }

  // ----- 미리보기 -----
  const previewBox = el('div');
  const previewQ = el('div', { class: 'pq' });
  function renderPreview() {
    const s = pres.slides[sel];
    if (!s) return;
    previewQ.textContent = s.question || '질문을 입력하세요';
    previewBox.removeAttribute('data-vkey');
    previewBox._v = null;
    previewBox.style.height = s.type === 'wordcloud' ? '220px' : '';
    const c = s.config;
    const opts = (c.options || []).map((o, i) => o || `보기 ${i + 1}`);
    const view = { id: s.id, type: s.type, question: s.question, config: Object.assign({}, c, { options: opts, items: (c.items || []).map((o, i) => o || `항목 ${i + 1}`) }) };
    const counts = opts.map((_, i) => Math.max(1, 7 - i * 2));
    const SAMPLE = {
      choice: () => ({ n: counts.reduce((a, b) => a + b, 0), counts }),
      quiz: () => ({ n: counts.reduce((a, b) => a + b, 0), counts: opts.map((_, i) => (i === c.correct ? 8 : 2)) }),
      wordcloud: () => ({ n: 9, words: [['참여', 6], ['소통', 4], ['성장', 3], ['도전', 2], ['협업', 2], ['재미', 1], ['변화', 1]].map(([word, count]) => ({ word, count })) }),
      open: () => ({ n: 3, items: [{ id: 'a', text: '응답은 이렇게 카드로 나타납니다.' }, { id: 'b', text: '두 번째 응답 예시' }, { id: 'c', text: '세 번째 응답 예시' }] }),
      scale: () => ({ n: 6, items: view.config.items.map((_, i) => ({ avg: Math.max(1.5, c.max - 1 - i * 0.7), dist: Array.from({ length: c.max }, (_, k) => (k + i) % 4 + 1) })) }),
      ranking: () => ({ n: 4, order: opts.map((_, i) => i), score: opts.map((_, i) => (opts.length - i) * 4 - i), firsts: opts.map(() => 1), max: opts.length * 4 }),
    };
    if (s.type === 'qna') Viz.qna(previewBox, [{ id: 'a', text: '질문 예시가 공감 순으로 나타납니다.', votes: 5, status: 'visible', at: 1 }, { id: 'b', text: '두 번째 질문 예시', votes: 2, status: 'visible', at: 2 }], 'preview-qna');
    else Viz.draw(previewBox, view, SAMPLE[s.type] ? SAMPLE[s.type]() : null);
  }

  // ----- 편집 영역 -----
  const text = (value, attrs, oninput) => el('input', Object.assign({ type: 'text', value: value || '' }, attrs, { oninput: (e) => { oninput(e.target.value); schedule(); renderPreview(); } }));
  function optionEditor(arr, opts) {
    const o = opts || {};
    const box = el('div', { class: 'stack', style: { gap: '8px' } });
    arr.forEach((v, i) => {
      box.append(el('div', { class: 'opt-row' },
        o.mark ? o.mark(i) : el('span', { class: 'muted small', style: { width: '18px', textAlign: 'center' }, text: String(i + 1) }),
        text(v, { maxlength: '80', placeholder: `${o.noun || '보기'} ${i + 1}` }, (val) => { arr[i] = val; }),
        el('button', { class: 'btn ghost sm', text: '✕', 'aria-label': '지우기', disabled: arr.length <= (o.min || 2), onclick: () => {
          arr.splice(i, 1);
          if (o.onRemove) o.onRemove(i);
          schedule();
          renderMain();
        } })));
    });
    box.append(el('button', { class: 'btn sm', text: `+ ${o.noun || '보기'} 추가`, disabled: arr.length >= (o.max || 10), onclick: () => {
      arr.push('');
      schedule();
      renderMain();
      const inputs = box.querySelectorAll('input[type=text]');
      if (inputs.length) inputs[inputs.length - 1].focus();
    } }));
    return box;
  }
  const check = (label, value, onchange) => el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: value, onchange: (e) => { onchange(e.target.checked); schedule(); renderPreview(); } }), el('span', { text: label }));
  const number = (label, value, min, max, onchange) => el('label', { class: 'field', style: { maxWidth: '220px' } }, label,
    el('input', { type: 'number', min: String(min), max: String(max), value: String(value), onchange: (e) => {
      const n = Math.min(max, Math.max(min, Math.round(Number(e.target.value)) || min));
      e.target.value = n;
      onchange(n);
      schedule();
      renderMain();
    } }));

  async function upload(file) {
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) throw new Error('PNG, JPG, GIF, WebP 이미지만 올릴 수 있습니다.');
    if (file.size > 3 * 1024 * 1024) throw new Error('이미지는 3MB 이하만 올릴 수 있습니다.');
    const r = await api('POST', '/api/images', file, { raw: true, headers: { 'Content-Type': file.type } });
    return r.id;
  }

  function typeFields(s) {
    const c = s.config;
    switch (s.type) {
      case 'choice':
        return [el('b', { class: 'small', text: '보기' }), optionEditor(c.options), check('여러 개 선택 허용', c.multi, (v) => { c.multi = v; })];
      case 'ranking':
        return [el('b', { class: 'small', text: '순서를 정할 보기' }), optionEditor(c.options)];
      case 'quiz':
        return [el('b', { class: 'small', text: '보기 (정답을 눌러 표시하세요)' }),
          optionEditor(c.options, { max: 6, onRemove: (i) => { if (c.correct === i) c.correct = 0; else if (c.correct > i) c.correct--; },
            mark: (i) => el('button', { class: 'mark' + (c.correct === i ? ' on' : ''), text: '✓', title: '정답으로 지정', 'aria-label': '정답으로 지정', onclick: () => { c.correct = i; schedule(); renderMain(); } }) }),
          number('제한 시간(초)', c.seconds, 5, 120, (n) => { c.seconds = n; }),
          el('p', { class: 'muted small', text: '빨리 맞힐수록 점수가 높습니다(500~1000점). 퀴즈가 있으면 참가자가 이름을 입력합니다.' })];
      case 'wordcloud':
        return [number('한 사람이 적을 수 있는 단어 수', c.maxWords, 1, 5, (n) => { c.maxWords = n; }), el('p', { class: 'muted small', text: '단어는 20자까지 적을 수 있고, 많이 나온 단어일수록 크게 보입니다.' })];
      case 'open':
        return [number('최대 글자 수', c.maxLen, 20, 300, (n) => { c.maxLen = n; })];
      case 'scale':
        return [el('b', { class: 'small', text: '평가 항목' }), optionEditor(c.items, { noun: '항목', min: 1, max: 8 }),
          number('최고 점수', c.max, 3, 10, (n) => { c.max = n; }),
          el('div', { class: 'row wrap' },
            el('label', { class: 'field grow' }, '1점의 뜻', text(c.minLabel, { maxlength: '20' }, (v) => { c.minLabel = v; })),
            el('label', { class: 'field grow' }, `${c.max}점의 뜻`, text(c.maxLabel, { maxlength: '20' }, (v) => { c.maxLabel = v; })))];
      case 'qna':
        return [el('p', { class: 'muted small', text: '참가자가 질문을 올리고 서로 공감을 누릅니다. 공감이 많은 질문이 위로 올라옵니다.' })];
      case 'content': {
        const ta = el('textarea', { maxlength: '1500', placeholder: '본문', style: { minHeight: '140px' }, oninput: (e) => { c.body = e.target.value; schedule(); renderPreview(); } });
        ta.value = c.body || '';
        const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', onchange: async (e) => {
          try {
            c.imageId = await upload(e.target.files[0]);
            schedule();
            renderMain();
          } catch (err) {
            toast(err.message, true);
          }
        } });
        return [el('label', { class: 'field' }, '본문', ta),
          el('div', { class: 'row wrap' }, el('label', { class: 'field' }, '이미지 (선택, 3MB 이하)', file),
            c.imageId ? el('button', { class: 'btn sm danger', text: '이미지 빼기', onclick: () => { c.imageId = null; schedule(); renderMain(); } }) : null),
          el('p', { class: 'muted small', text: '이미지는 사외 서버에 올라갑니다. 공개해도 되는 자료만 올려 주세요.' })];
      }
      default:
        return [];
    }
  }

  function renderMain() {
    clear(mainBox);
    const s = pres.slides[sel];
    if (!s) {
      mainBox.append(el('div', { class: 'card center muted', text: '왼쪽에서 슬라이드를 추가하세요.' }));
      return;
    }
    const move = (d) => {
      const to = sel + d;
      if (to < 0 || to >= pres.slides.length) return;
      [pres.slides[sel], pres.slides[to]] = [pres.slides[to], pres.slides[sel]];
      sel = to;
      schedule();
      renderAll();
    };
    const qInput = el('input', { id: 'q-input', type: 'text', maxlength: '200', value: s.question, placeholder: s.type === 'content' ? '제목' : '질문을 입력하세요', style: { fontSize: '1.15rem', fontWeight: '700' },
      oninput: (e) => { s.question = e.target.value; schedule(); renderPreview(); const q = listBox.querySelectorAll('.thumb .q')[sel]; if (q) q.textContent = s.question || '(질문 없음)'; } });
    mainBox.append(
      el('div', { class: 'card stack' },
        el('div', { class: 'row wrap' }, el('span', { class: 'badge', text: `${sel + 1}. ${TYPE_NAMES[s.type]}` }), el('div', { class: 'grow' }),
          el('button', { class: 'btn ghost sm', text: '▲ 위로', disabled: sel === 0, onclick: () => move(-1) }),
          el('button', { class: 'btn ghost sm', text: '▼ 아래로', disabled: sel === pres.slides.length - 1, onclick: () => move(1) }),
          el('button', { class: 'btn ghost sm', text: '복제', onclick: () => addSlide(s.type, { question: s.question, config: JSON.parse(JSON.stringify(s.config)) }) }),
          el('button', { class: 'btn ghost sm danger', text: '삭제', onclick: () => {
            if (!confirm('이 슬라이드를 삭제할까요?')) return;
            pres.slides.splice(sel, 1);
            sel = Math.max(0, Math.min(sel, pres.slides.length - 1));
            schedule();
            renderAll();
          } })),
        qInput, typeFields(s)),
      el('div', null, el('div', { class: 'muted small', style: { margin: '0 0 6px 4px' }, text: '발표 화면 미리보기 (예시 데이터)' }), el('div', { class: 'preview' }, previewQ, previewBox)),
      settingsCard());
    renderPreview();
  }

  function settingsCard() {
    const st = pres.settings;
    const set = (k) => (v) => { st[k] = v; };
    const files = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', multiple: true, onchange: async (e) => {
      const list = [...e.target.files];
      let done = 0;
      for (const f of list) {
        try {
          const imageId = await upload(f);
          pres.slides.push({ id: newId(), type: 'content', question: '', config: { body: '', imageId } });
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
    return el('div', { class: 'card stack' }, el('b', { text: '발표 전체 설정' }),
      check('슬라이드를 띄우면 바로 응답 받기 (끄면 "응답 받기 시작"을 따로 눌러야 합니다)', st.autoOpen, set('autoOpen')),
      check('응답을 받는 동안 결과를 화면에 보여 주기 (끄면 마감 후 "결과 보기"를 눌러야 보입니다)', st.liveResults, set('liveResults')),
      check('참가자 이름 받기 (끄면 익명. 퀴즈가 있으면 항상 이름을 받습니다)', st.names, set('names')),
      check('Q&A 질문을 승인한 뒤에 화면에 보이기 (리모컨에서 승인)', st.qnaModeration, set('qnaModeration')),
      el('label', { class: 'field' }, '이미지 여러 장을 내용 슬라이드로 가져오기 (파워포인트를 이미지로 저장한 뒤 선택)', files),
      el('p', { class: 'muted small', text: '질문과 보기에 사내 기밀이나 개인정보를 적지 마세요. 이 자료는 사외 서버에 저장됩니다.' }));
  }

  function renderAll() {
    renderList();
    renderMain();
  }
  renderAll();
})();
