'use strict';
// 참가자 화면. 먼저 WebSocket으로 붙고, 안 되면 HTTPS 폴링으로 바꾼다.
(function () {
  const { $, el, put, clear, toast, api, qs, icon, reactionIcon, REACTIONS, TYPES, typeTile, brand } = LP;
  const m = /^\/j\/(\d{6})$/.exec(location.pathname);
  const code = m ? m[1] : qs('code') || '';
  if (!/^\d{6}$/.test(code)) {
    location.replace('/');
    return;
  }
  const POLL_MS = 2000;
  const root = $('#root');
  root.className = 'pl';
  const head = root.appendChild(el('div', { class: 'pl-head' }));
  const progress = root.appendChild(el('div', { class: 'pl-progress hidden' }, el('i')));
  const timerBar = root.appendChild(el('div', { class: 'pl-timer hidden' }, icon('timer', 17), el('b'), el('span', { class: 'bar' }, el('i'))));
  const main = root.appendChild(el('div', { class: 'pl-main' }));
  const foot = root.appendChild(el('div', { class: 'pl-foot hidden' }));

  // ----- 기기 토큰: 다시 들어와도 같은 참가자로 인식된다 -----
  let memToken = null;
  function newToken() {
    const b = new Uint8Array(24);
    crypto.getRandomValues(b);
    return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function getToken() {
    try {
      let t = localStorage.getItem('lp_token');
      if (!t) {
        t = newToken();
        localStorage.setItem('lp_token', t);
      }
      return t;
    } catch (e) {
      return memToken || (memToken = newToken());
    }
  }
  const token = getToken();
  const tokenHeader = { headers: { 'X-Device-Token': token }, auth: false };

  // ----- 연결 -----
  let mode = qs('net') === 'poll' ? 'poll' : 'ws';
  let ws = null;
  let wsFails = 0;
  let wsEverOpen = false;
  let online = false;
  let stopped = false;
  let state = null;
  let skew = 0;
  let pollTimer = null;

  function setOnline(v) {
    if (online === v) return;
    online = v;
    renderHead();
  }
  function connectWs() {
    if (stopped) return;
    let opened = false;
    try {
      ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    } catch (e) {
      return startPolling();
    }
    const sock = ws;
    const guard = setTimeout(() => {
      if (!opened) sock.close();
    }, 5000);
    sock.onopen = () => {
      opened = true;
      wsEverOpen = true;
      wsFails = 0;
      clearTimeout(guard);
      setOnline(true);
      sock.send(JSON.stringify({ t: 'join', code, token }));
    };
    sock.onmessage = (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch (err) {
        return;
      }
      onMsg(msg);
    };
    sock.onclose = () => {
      clearTimeout(guard);
      if (ws !== sock || stopped || mode !== 'ws') return;
      setOnline(false);
      wsFails++;
      // 한 번도 못 붙었으면 WebSocket이 막힌 환경으로 보고 폴링으로 바꾼다.
      if ((!wsEverOpen && wsFails >= 2) || wsFails >= 5) return startPolling();
      setTimeout(connectWs, Math.min(4000, 700 * wsFails));
    };
  }
  setInterval(() => {
    if (mode === 'ws' && ws && ws.readyState === 1) ws.send('{"t":"ping"}');
  }, 25000);

  function startPolling() {
    if (stopped) return;
    mode = 'poll';
    poll();
  }
  async function poll() {
    clearTimeout(pollTimer);
    if (stopped) return;
    try {
      const s = await api('GET', `/api/play/${code}/state?v=${state ? state.pv : ''}`, undefined, tokenHeader);
      setOnline(true);
      if (s) onMsg(s);
    } catch (e) {
      if (e.status === 404) return onMsg({ type: 'gone', message: e.message });
      setOnline(false);
    }
    if (!stopped) pollTimer = setTimeout(poll, POLL_MS);
  }

  async function send(msg) {
    if (mode === 'ws') {
      if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
      else if (msg.t !== 'react') onMsg({ type: 'error', message: '연결 중입니다. 잠시 후 다시 눌러 주세요.' });
      return;
    }
    try {
      if (msg.t === 'answer') {
        const r = await api('POST', `/api/play/${code}/answer`, { slideId: msg.slideId, value: msg.value }, tokenHeader);
        onMsg({ type: 'ack', slideId: msg.slideId, mine: r.mine });
      } else if (msg.t === 'profile') onMsg(await api('POST', `/api/play/${code}/profile`, { nickname: msg.nickname, avatar: msg.avatar }, tokenHeader));
      else if (msg.t === 'qna') onMsg(await api('POST', `/api/play/${code}/qna`, { action: msg.action, text: msg.text, id: msg.id }, tokenHeader));
      else if (msg.t === 'vote') onMsg(await api('POST', `/api/play/${code}/vote`, { slideId: msg.slideId, id: msg.id }, tokenHeader));
      else if (msg.t === 'react') await api('POST', `/api/play/${code}/react`, { k: msg.k }, tokenHeader);
    } catch (e) {
      if (msg.t === 'react') return;
      onMsg({ type: 'error', for: msg.t, message: e.message });
      if (e.status === 409) poll();
    }
  }

  // ----- 화면 상태 -----
  let draft = null; // 작성 중인 응답
  let editing = false;
  let busy = false;
  let lastKey = null;
  let at = 0; // 청중 속도일 때 내가 보고 있는 슬라이드
  let placed = false; // 청중 속도에서 처음 볼 슬라이드를 정했는지
  let profileDraft = null; // {avatar, name}
  let profileOpen = false;
  let qnaSheet = null;
  let submitBtn = null;
  let celebrated = '';

  const slides = () => (state.deck ? state.deck : null);
  const cur = () => (state.deck ? state.deck[Math.min(at, state.deck.length - 1)] : state.slide);

  function onMsg(msg) {
    if (msg.type === 'state') {
      const prevSlide = state && state.started && state.status === 'live' ? cur() : null;
      state = msg;
      if (msg.now) skew = msg.now - Date.now();
      if (state.deck && state.started && !placed) {
        // 청중 속도에서는 발표자 화면을 따라가지 않는다. 처음이면 맨 앞부터, 다시 들어왔으면 아직 답하지 않은 질문부터 본다.
        placed = true;
        const done = (x) => x.mine !== null && x.mine !== undefined;
        const i = state.deck.findIndex((x) => x.type !== 'content' && x.type !== 'qna' && !done(x));
        at = state.deck.some(done) ? (i < 0 ? state.deck.length - 1 : i) : 0;
      }
      const nowSlide = state.started && state.status === 'live' ? cur() : null;
      if (!prevSlide || !nowSlide || prevSlide.id !== nowSlide.id) {
        draft = null;
        editing = false;
      }
      busy = false;
      if (msg.status === 'ended') stopped = true;
      if (msg.me && profileOpen && profileOpen.close) {
        profileOpen.close();
        profileOpen = false;
      }
      render();
    } else if (msg.type === 'ack') {
      const sl = state && state.started ? (state.deck ? state.deck.find((x) => x.id === msg.slideId) : state.slide) : null;
      if (sl && sl.id === msg.slideId) {
        sl.mine = msg.mine;
        editing = false;
        draft = null;
        busy = false;
        render();
      }
    } else if (msg.type === 'error') {
      busy = false;
      toast(msg.message, true);
      render(true);
    } else if (msg.type === 'gone') {
      stopped = true;
      state = null;
      clear(head).append(brand('/'));
      progress.classList.add('hidden');
      foot.classList.add('hidden');
      put(clear(main), el('div', { class: 'note' }, el('div', { class: 'mark wait' }, icon('help', 30)), el('h2', { text: '발표를 찾을 수 없어요' }), el('p', { text: msg.message })),
        el('a', { class: 'btn primary big block', href: '/', text: '코드 다시 입력하기' }));
    }
  }

  // ----- 머리글·타이머 -----
  function renderHead() {
    clear(head);
    if (!state || !state.me) {
      put(head, brand(), el('div', { class: 'grow' }), state && !online && !stopped ? el('span', { class: 'pl-bad', text: '연결 확인 중' }) : null);
      return;
    }
    put(head,
      el('button', { class: 'pl-me', 'aria-label': '이름과 캐릭터 바꾸기', onclick: openProfile, disabled: state.status !== 'live' }, Avatars.el(state.me.avatar), el('span', { text: state.me.name })),
      !online && !stopped ? el('span', { class: 'pl-bad', text: '연결 확인 중' }) : null,
      el('div', { class: 'pl-title', text: state.title }));
  }
  let timerRaf = 0;
  function renderTimer() {
    cancelAnimationFrame(timerRaf);
    const on = state && state.status === 'live' && state.started && state.deadline && state.timerMs;
    timerBar.classList.toggle('hidden', !on);
    if (!on) return;
    const bar = timerBar.lastChild.firstChild;
    const label = timerBar.children[1];
    const tick = () => {
      const left = Math.max(0, state.deadline - (Date.now() + skew));
      const sec = Math.ceil(left / 1000);
      const text = sec >= 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : sec + '초';
      if (label.textContent !== text) label.textContent = text;
      bar.style.width = Math.min(100, (left / state.timerMs) * 100) + '%';
      timerBar.classList.toggle('low', left < 5000);
      if (left > 0) timerRaf = requestAnimationFrame(tick);
    };
    tick();
  }
  function confetti() {
    const box = document.body.appendChild(el('div', { class: 'confetti' }));
    const colors = ['#5b5bf0', '#ff5c7a', '#ffc83d', '#00b894', '#4d8df7', '#f47230'];
    for (let i = 0; i < 70; i++) {
      const p = box.appendChild(el('i'));
      p.style.left = Math.random() * 100 + '%';
      p.style.background = colors[i % colors.length];
      p.style.animationDelay = Math.random() * 0.6 + 's';
      p.style.setProperty('--dx', (Math.random() * 160 - 80) + 'px');
      p.style.setProperty('--r', (Math.random() * 900 - 450) + 'deg');
    }
    setTimeout(() => box.remove(), 3600);
  }
  const note = (markEl, title, text, extra) => el('div', { class: 'note' }, markEl, el('h2', { text: title }), text ? el('p', { text }) : null, extra || null);
  const mark = (kind, ic) => el('div', { class: 'mark ' + (kind || '') }, icon(ic || 'check', 32));

  // ----- 입장: 캐릭터와 이름 -----
  function joinForm(isEdit) {
    if (!profileDraft) profileDraft = state.me ? { avatar: state.me.avatar, name: state.me.name } : { avatar: Avatars.random(), name: '' };
    const kind = el('div', { class: 'join-kind' });
    const avaBtn = el('button', { class: 'join-ava', type: 'button', 'aria-label': '다른 캐릭터로 바꾸기' });
    const input = el('input', { type: 'text', maxlength: '16', placeholder: '이름 또는 별명', value: profileDraft.name, enterkeyhint: 'go', autocomplete: 'off', 'aria-label': '이름' });
    const go = el('button', { class: 'btn primary big block', type: 'submit', text: isEdit ? '바꾸기' : '입장하기' });
    const paint = (pop) => {
      clear(avaBtn).append(Avatars.el(profileDraft.avatar), el('span', { class: 'join-dice' }, icon('dice', 24)));
      kind.textContent = Avatars.kindName(profileDraft.avatar);
      if (pop) {
        avaBtn.classList.remove('pop');
        void avaBtn.offsetWidth;
        avaBtn.classList.add('pop');
      }
    };
    avaBtn.onclick = () => {
      profileDraft.avatar = Avatars.random();
      paint(true);
    };
    input.oninput = () => {
      profileDraft.name = input.value;
    };
    const form = el('form', { class: 'join-form', onsubmit: (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) {
        input.focus();
        return toast('이름을 입력해 주세요.', true);
      }
      send({ t: 'profile', nickname: name, avatar: profileDraft.avatar });
    } },
      el('div', { class: 'name-row' }, input, el('button', { class: 'icon-btn', type: 'button', title: '별명 추천받기', 'aria-label': '별명 추천받기', onclick: () => {
        input.value = profileDraft.name = Avatars.nickname(profileDraft.avatar);
      } }, icon('sparkle', 20))),
      go);
    paint(false);
    return [avaBtn, kind, form,
      el('p', { class: 'join-note', text: state.names ? '이 발표는 응답과 함께 이름이 기록됩니다.' : '이름은 입장 화면과 순위표에만 보여요. 투표 응답에는 이름이 붙지 않아요.' })];
  }
  function openProfile() {
    if (!state || state.status !== 'live' || profileOpen) return;
    profileDraft = null;
    const body = el('div', { class: 'sheet-body' }, el('div', { class: 'join', style: { padding: '4px 0 10px' } }, joinForm(true)));
    const back = el('div', { class: 'sheet-back', onmousedown: (e) => e.target === back && close() }, el('div', { class: 'sheet' },
      el('div', { class: 'sheet-head' }, el('h2', { text: '이름과 캐릭터 바꾸기' }), el('button', { class: 'icon-btn', 'aria-label': '닫기', onclick: () => close() }, icon('x'))), body));
    const close = () => {
      back.remove();
      profileOpen = false;
      profileDraft = null;
    };
    profileOpen = { close };
    document.body.appendChild(back);
  }

  // ----- 유형별 입력 -----
  function submit(value) {
    if (busy) return;
    busy = true;
    send({ t: 'answer', slideId: cur().id, value });
    refreshSubmit();
  }
  let submitSpec = null;
  function refreshSubmit() {
    if (!submitBtn || !submitSpec) return;
    submitBtn.disabled = busy || !submitSpec.valid();
    submitBtn.textContent = busy ? '보내는 중…' : submitSpec.label || '제출하기';
  }
  const setSubmit = (spec) => {
    submitSpec = spec;
  };
  const range = (min, max, step, value, oninput) => {
    const r = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
    const paint = () => r.style.setProperty('--fill', ((Number(r.value) - min) / (max - min || 1)) * 100 + '%');
    r.addEventListener('input', () => {
      oninput(Number(r.value), r);
      paint();
    });
    r._paint = paint;
    paint();
    return r;
  };

  const FORMS = {
    choice(sl) {
      const c = sl.config;
      if (!Array.isArray(draft)) draft = editing && Array.isArray(sl.mine) ? [...sl.mine] : [];
      const btns = c.options.map((o, i) => el('button', { class: 'opt' + (c.multi ? ' multi' : '') + (draft.includes(i) ? ' on' : ''), 'aria-pressed': draft.includes(i) ? 'true' : 'false', onclick: () => {
        if (c.multi) draft = draft.includes(i) ? draft.filter((x) => x !== i) : [...draft, i];
        else draft = [i];
        btns.forEach((b, k) => {
          b.classList.toggle('on', draft.includes(k));
          b.setAttribute('aria-pressed', draft.includes(k) ? 'true' : 'false');
        });
        refreshSubmit();
      } }, el('span', { class: 'box' }, icon('check', 16)), el('span', { text: o })));
      setSubmit({ valid: () => draft.length > 0, value: () => draft });
      return [c.multi ? el('p', { class: 'pl-help', text: '여러 개를 고를 수 있어요.' }) : null, el('div', { class: 'opts' }, btns)];
    },
    quiz(sl) {
      const c = sl.config;
      if (c.mode === 'type') {
        if (typeof draft !== 'string') draft = '';
        const input = el('input', { type: 'text', class: 'word-in', maxlength: '40', placeholder: '답을 입력하세요', value: draft, enterkeyhint: 'send', autocomplete: 'off', oninput: (e) => {
          draft = e.target.value;
          refreshSubmit();
        }, onkeydown: (e) => e.key === 'Enter' && draft.trim() && submit(draft) });
        setSubmit({ valid: () => !!draft.trim(), value: () => draft, label: '답 보내기' });
        setTimeout(() => input.focus(), 50);
        return [el('p', { class: 'pl-help', text: '한 번만 보낼 수 있어요.' }), input];
      }
      setSubmit(null);
      const btns = c.options.map((o, i) => el('button', { class: 'opt', disabled: busy, onclick: (e) => {
        btns.forEach((b) => (b.disabled = true));
        e.currentTarget.classList.add('picked');
        submit(i);
      } }, el('span', { class: 'num', text: String(i + 1) }), el('span', { text: o })));
      return [el('p', { class: 'pl-help', text: '누르면 바로 제출돼요. 한 번만 고를 수 있어요.' }), el('div', { class: 'opts' }, btns)];
    },
    wordcloud(sl) {
      const n = sl.config.maxWords;
      if (!Array.isArray(draft)) draft = editing && Array.isArray(sl.mine) && !sl.config.multi ? [...sl.mine] : [];
      const inputs = Array.from({ length: n }, (_, i) => el('input', { type: 'text', class: 'word-in', maxlength: '20', value: draft[i] || '', placeholder: n > 1 ? `단어 ${i + 1}` : '단어', enterkeyhint: i === n - 1 ? 'send' : 'next', autocomplete: 'off', oninput: (e) => {
        draft[i] = e.target.value;
        refreshSubmit();
      } }));
      const values = () => inputs.map((x) => x.value.trim()).filter(Boolean);
      setSubmit({ valid: () => values().length > 0, value: values });
      return [el('p', { class: 'pl-help', text: `짧은 단어로 ${n > 1 ? n + '개까지 ' : ''}적어 주세요.` }), el('div', { class: 'opts' }, inputs)];
    },
    open(sl) {
      const max = sl.config.maxLen;
      if (typeof draft !== 'string') draft = editing && !sl.config.multi && Array.isArray(sl.mine) ? sl.mine[sl.mine.length - 1] || '' : '';
      const count = el('div', { class: 'counter', text: `${draft.length} / ${max}` });
      const ta = el('textarea', { maxlength: String(max), placeholder: '자유롭게 적어 주세요', oninput: (e) => {
        draft = e.target.value;
        count.textContent = `${draft.length} / ${max}`;
        refreshSubmit();
      } });
      ta.value = draft;
      setSubmit({ valid: () => !!draft.trim(), value: () => draft });
      return [ta, count];
    },
    scale(sl) {
      const c = sl.config;
      if (!Array.isArray(draft)) draft = editing && Array.isArray(sl.mine) ? [...sl.mine] : c.items.map(() => 0);
      const ends = c.minLabel || c.maxLabel ? el('div', { class: 'rate-ends' }, el('span', { text: c.minLabel || '' }), el('span', { text: c.maxLabel || '' })) : null;
      setSubmit({ valid: () => draft.every((v) => v > 0), value: () => draft });
      return c.items.map((it, i) => {
        const val = el('b', { text: draft[i] ? String(draft[i]) : '' });
        let control;
        if (c.max <= 7) {
          const btns = Array.from({ length: c.max }, (_, k) => el('button', { class: draft[i] === k + 1 ? 'on' : '', text: String(k + 1), 'aria-label': `${it} ${k + 1}점`, onclick: () => {
            draft[i] = k + 1;
            btns.forEach((b, j) => b.classList.toggle('on', j === k));
            val.textContent = String(k + 1);
            refreshSubmit();
          } }));
          control = el('div', { class: 'rate-btns' }, btns);
        } else {
          control = range(1, c.max, 1, draft[i] || Math.ceil(c.max / 2), (v) => {
            draft[i] = v;
            val.textContent = String(v);
            refreshSubmit();
          });
        }
        return el('div', { class: 'rate' }, el('div', { class: 'rate-head' }, el('span', { text: it }), val), control, ends ? ends.cloneNode(true) : null);
      });
    },
    ranking(sl) {
      const c = sl.config;
      if (!Array.isArray(draft)) draft = editing && Array.isArray(sl.mine) ? [...sl.mine] : [];
      const help = el('p', { class: 'pl-help' });
      const btns = c.options.map((o, i) => el('button', { class: 'rank-opt', onclick: () => {
        const pos = draft.indexOf(i);
        if (pos >= 0) draft.splice(pos, 1);
        else draft.push(i);
        paint();
      } }, el('span', { class: 'n' }), el('span', { text: o })));
      const paint = () => {
        btns.forEach((b, i) => {
          const pos = draft.indexOf(i);
          b.classList.toggle('on', pos >= 0);
          b.firstChild.textContent = pos >= 0 ? String(pos + 1) : '';
        });
        help.textContent = draft.length === c.options.length ? '순서를 바꾸려면 다시 눌러 빼세요.' : `${draft.length + 1}번째로 중요한 것을 눌러 주세요.`;
        refreshSubmit();
      };
      setSubmit({ valid: () => draft.length === c.options.length, value: () => draft });
      setTimeout(paint, 0);
      return [help, el('div', { class: 'rank-list' }, btns)];
    },
    points(sl) {
      const c = sl.config;
      if (!Array.isArray(draft)) draft = editing && Array.isArray(sl.mine) ? [...sl.mine] : c.options.map(() => 0);
      const left = el('b');
      const budget = el('div', { class: 'budget' }, el('span', { text: '남은 점수' }), left);
      const paintLeft = () => {
        const rest = 100 - draft.reduce((a, b) => a + b, 0);
        left.textContent = rest + '점';
        budget.classList.toggle('zero', rest === 0);
        refreshSubmit();
      };
      const cards = c.options.map((o, i) => {
        const val = el('b', { text: draft[i] + '점' });
        const r = range(0, 100, 5, draft[i], (v, node) => {
          const others = draft.reduce((a, b, k) => a + (k === i ? 0 : b), 0);
          const ok = Math.min(v, 100 - others); // 합계가 100을 넘지 않게
          if (ok !== v) node.value = String(ok);
          draft[i] = ok;
          val.textContent = ok + '점';
          paintLeft();
        });
        return el('div', { class: 'rate' }, el('div', { class: 'rate-head' }, el('span', { text: o }), val), r);
      });
      setSubmit({ valid: () => draft.reduce((a, b) => a + b, 0) > 0, value: () => draft });
      setTimeout(paintLeft, 0);
      return [el('p', { class: 'pl-help', text: '100점을 중요한 만큼 나눠 주세요.' }), budget, cards];
    },
    grid(sl) {
      const c = sl.config;
      if (!Array.isArray(draft)) draft = editing && Array.isArray(sl.mine) ? sl.mine.map((p) => [...p]) : c.items.map(() => [5, 5]);
      setSubmit({ valid: () => true, value: () => draft });
      const axis = (i, k, label, lo, hi) => {
        const val = el('b', { text: String(draft[i][k]) });
        return [el('div', { class: 'rate-head' }, el('span', { class: 'small muted', text: label }), val),
          range(1, 10, 1, draft[i][k], (v) => {
            draft[i][k] = v;
            val.textContent = String(v);
          }),
          el('div', { class: 'rate-ends' }, el('span', { text: lo || '낮음' }), el('span', { text: hi || '높음' }))];
      };
      return c.items.map((it, i) => el('div', { class: 'rate' }, el('div', { class: 'rate-head' }, el('span', { text: it })),
        axis(i, 0, c.xLabel || '가로축', c.xLow, c.xHigh), axis(i, 1, c.yLabel || '세로축', c.yLow, c.yHigh)));
    },
    pin(sl) {
      if (!draft || typeof draft.x !== 'number') draft = editing && sl.mine ? { x: sl.mine.x, y: sl.mine.y } : null;
      const pinEl = el('span', { class: 'pin-me hidden' });
      pinEl.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 22s7-6 7-11.500a7 7 0 10-14 0C5 16 12 22 12 22z" fill="currentColor" stroke="#fff" stroke-width="1.500"/><circle cx="12" cy="10.500" r="2.600" fill="#fff"/></svg>';
      const box = el('div', { class: 'pin-box' }, el('img', { src: '/img/' + sl.config.imageId, alt: '핀을 꽂을 이미지' }), pinEl);
      const place = () => {
        pinEl.classList.toggle('hidden', !draft);
        if (draft) {
          pinEl.style.left = draft.x * 100 + '%';
          pinEl.style.top = draft.y * 100 + '%';
        }
      };
      const setAt = (e) => {
        const r = box.getBoundingClientRect();
        draft = { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
        place();
        refreshSubmit();
      };
      box.addEventListener('pointerdown', (e) => {
        box.setPointerCapture(e.pointerId);
        setAt(e);
      });
      box.addEventListener('pointermove', (e) => e.buttons && setAt(e));
      place();
      setSubmit({ valid: () => !!draft, value: () => draft });
      return [el('p', { class: 'pl-help', text: '이미지에서 원하는 곳을 눌러 핀을 꽂으세요.' }), box];
    },
    number(sl) {
      const c = sl.config;
      const fix = (v) => Math.round(v * 1e6) / 1e6;
      if (typeof draft !== 'number') draft = editing && typeof sl.mine === 'number' ? sl.mine : fix(c.min + Math.round((c.max - c.min) / c.step / 2) * c.step);
      const big = el('div', { class: 'bignum', text: LP.fmtNum(draft) + (c.unit || '') });
      const set = (v) => {
        draft = fix(Math.min(c.max, Math.max(c.min, v)));
        big.textContent = LP.fmtNum(draft) + (c.unit || '');
        r.value = String(draft);
        r._paint();
      };
      const r = range(c.min, c.max, c.step, draft, (v) => set(v));
      setSubmit({ valid: () => true, value: () => draft });
      return [big, el('div', { class: 'stepper' }, el('button', { class: 'btn big', text: '−', 'aria-label': '줄이기', onclick: () => set(draft - c.step) }), el('div', { class: 'grow' }, r), el('button', { class: 'btn big', text: '+', 'aria-label': '늘리기', onclick: () => set(draft + c.step) })),
        el('div', { class: 'rate-ends' }, el('span', { text: LP.fmtNum(c.min) + (c.unit || '') }), el('span', { text: LP.fmtNum(c.max) + (c.unit || '') }))];
    },
  };

  function mineText(sl) {
    const c = sl.config;
    const v = sl.mine;
    switch (sl.type) {
      case 'choice': return v.map((i) => c.options[i]).join(', ');
      case 'quiz': return c.mode === 'type' ? String(v) : c.options[v];
      case 'wordcloud': return v.join(', ');
      case 'open': return v.join('\n');
      case 'scale': return c.items.map((it, i) => `${it}: ${v[i]}점`).join('\n');
      case 'ranking': return v.map((i, pos) => `${pos + 1}. ${c.options[i]}`).join('\n');
      case 'points': return c.options.map((o, i) => `${o}: ${v[i]}점`).filter((_, i) => v[i] > 0).join('\n');
      case 'grid': return c.items.map((it, i) => `${it}: ${c.xLabel || '가로'} ${v[i][0]}, ${c.yLabel || '세로'} ${v[i][1]}`).join('\n');
      case 'pin': return '핀을 꽂았어요';
      case 'number': return LP.fmtNum(v) + (c.unit || '');
      default: return '';
    }
  }

  // ----- 주관식 응답에 공감 투표 -----
  let voteListEl = null;
  function fillVotes() {
    const sl = state && state.started && state.status === 'live' ? cur() : null;
    if (!voteListEl || !sl || !sl.entries) return;
    const voting = sl.voting === 1;
    const left = sl.votesLeft || 0;
    const head = voteListEl.previousElementSibling;
    if (head && head.classList.contains('vote-left')) {
      head.classList.toggle('hidden', !voting);
      head.lastChild.textContent = left > 0 ? `남은 공감 ${left}개` : '공감을 모두 썼어요';
      head.classList.toggle('done', left === 0);
    }
    clear(voteListEl);
    if (!sl.entries.length) voteListEl.append(el('p', { class: 'muted center small', text: '아직 응답이 없어요.' }));
    const top = voting ? 0 : Math.max(0, ...sl.entries.map((e) => e.votes || 0));
    sl.entries.forEach((e) => {
      const canPick = voting && !e.own && (e.voted || left > 0); // 내 응답에는 공감할 수 없다
      voteListEl.append(el('button', { class: 'vote-item' + (e.voted ? ' on' : '') + (!voting && top > 0 && e.votes === top ? ' top' : ''), disabled: !canPick, 'aria-pressed': e.voted ? 'true' : 'false',
        onclick: () => send({ t: 'vote', slideId: sl.id, id: e.id }) },
        el('span', { class: 'txt' }, e.text, e.own ? el('span', { class: 'badge', text: '내 응답' }) : null),
        el('span', { class: 'heart' }, icon('heart', 20), voting ? null : el('b', { text: String(e.votes || 0) }))));
    });
  }

  // ----- Q&A -----
  let qnaListEl = null;
  function fillQna() {
    if (!qnaListEl || !state || !state.qna) return;
    clear(qnaListEl);
    const open = state.qnaOpen;
    if (!state.qna.length) qnaListEl.append(el('p', { class: 'muted center small', text: '아직 질문이 없어요. 첫 질문을 남겨 보세요.' }));
    for (const q of state.qna) {
      const waiting = q.status === 'pending' || q.status === 'hidden';
      qnaListEl.append(el('div', { class: 'q-item' + (q.status === 'answered' ? ' answered' : '') },
        el('button', { class: 'upv' + (q.voted ? ' on' : ''), disabled: waiting, 'aria-label': `공감 ${q.votes}`, 'aria-pressed': q.voted ? 'true' : 'false', onclick: () => send({ t: 'qna', action: 'vote', id: q.id }) }, icon('up', 16), String(q.votes)),
        el('div', { class: 'txt' }, q.text,
          q.mine ? el('span', { class: 'badge', text: '내 질문' }) : null,
          q.status === 'pending' ? el('span', { class: 'badge warn', text: '승인 대기' }) : null,
          q.status === 'hidden' ? el('span', { class: 'badge gray', text: '숨겨짐' }) : null,
          q.status === 'answered' ? el('span', { class: 'badge gray', text: '답변 완료' }) : null)));
    }
    const formEl = qnaListEl.parentNode && qnaListEl.parentNode.querySelector('.q-form');
    if (formEl) formEl.classList.toggle('hidden', !open);
    const closedEl = qnaListEl.parentNode && qnaListEl.parentNode.querySelector('.q-closed');
    if (closedEl) closedEl.classList.toggle('hidden', open);
  }
  function qnaBody() {
    const ta = el('textarea', { maxlength: '150', placeholder: '궁금한 것을 적어 주세요', style: { minHeight: '84px' } });
    const form = el('div', { class: 'q-form' }, ta, el('button', { class: 'btn primary block', onclick: () => {
      const text = ta.value.trim();
      if (!text) return ta.focus();
      send({ t: 'qna', action: 'ask', text });
      ta.value = '';
    } }, icon('chat', 18), '질문 올리기'));
    qnaListEl = el('div', { class: 'q-list' });
    const wrap = el('div', { class: 'stack' }, form, el('p', { class: 'q-closed muted small center hidden', text: '지금은 새 질문을 받지 않아요.' }), qnaListEl);
    setTimeout(fillQna, 0);
    return wrap;
  }
  function openQna() {
    if (qnaSheet) return;
    const back = el('div', { class: 'sheet-back', onmousedown: (e) => e.target === back && close() }, el('div', { class: 'sheet' },
      el('div', { class: 'sheet-head' }, el('h2', { text: '질문하기' }), el('button', { class: 'icon-btn', 'aria-label': '닫기', onclick: () => close() }, icon('x'))),
      el('div', { class: 'sheet-body' }, qnaBody())));
    const close = () => {
      back.remove();
      qnaSheet = null;
      qnaListEl = null;
    };
    qnaSheet = { close };
    document.body.appendChild(back);
  }

  // ----- 하단 -----
  function renderFoot(showSubmit) {
    clear(foot);
    submitBtn = null;
    const s = state;
    const live = s && s.status === 'live' && s.me;
    if (!live) return foot.classList.add('hidden');
    if (showSubmit && submitSpec) {
      submitBtn = el('button', { class: 'btn primary big block', onclick: () => submitSpec && submitSpec.valid() && submit(submitSpec.value()) });
      foot.append(submitBtn);
      refreshSubmit();
    }
    const rx = s.started && s.reactions && s.reactions.length ? el('div', { class: 'rx-bar' }, s.reactions.map((k) => el('button', { class: 'rx-btn', 'aria-label': REACTIONS[k].label, title: REACTIONS[k].label, onclick: (e) => {
      send({ t: 'react', k });
      const fly = e.currentTarget.appendChild(el('span', { class: 'rx-fly' }, reactionIcon(k, 28)));
      fly.style.setProperty('--rot', (Math.random() * 40 - 20) + 'deg');
      setTimeout(() => fly.remove(), 900);
    } }, reactionIcon(k, 28)))) : null;
    if (rx) foot.append(rx);
    if (s.started && s.qna && cur().type !== 'qna') foot.append(el('button', { class: 'btn qna-fab', onclick: openQna }, icon('chat', 18), `질문하기${s.qna.length ? ' · ' + s.qna.length : ''}`));
    foot.classList.toggle('hidden', !foot.children.length);
  }
  // 청중 속도(설문처럼 각자 넘기는 방식): 응답한 뒤 바로 다음 질문으로 갈 수 있게 한다.
  function paceNext() {
    if (at < state.deck.length - 1) return el('button', { class: 'btn primary big block pace-go', onclick: () => move(1) }, '다음 질문', icon('arrowRight', 18));
    return el('p', { class: 'pl-help center', text: '마지막 질문이에요. 참여해 주셔서 고마워요!' });
  }
  function move(d) {
    at = Math.max(0, Math.min(state.deck.length - 1, at + d));
    draft = null;
    editing = false;
    render(true);
    window.scrollTo(0, 0);
  }

  // ----- 그리기 -----
  function render(force) {
    const s = state;
    if (!s) return;
    renderHead();
    renderTimer();
    const live = s.status === 'live';
    const sl = live && s.started && s.me ? cur() : null;
    progress.classList.toggle('hidden', !sl);
    if (sl) progress.firstChild.style.width = (((s.deck ? at : s.index) + 1) / s.total) * 100 + '%';
    const key = [s.status, s.started, s.me ? 1 : 0, sl ? sl.id : '', sl ? sl.phase : '', sl ? sl.open : '', sl ? JSON.stringify(sl.mine) : '', sl && sl.tally ? 1 : 0, sl ? sl.voting || 0 : 0, editing, s.quiz ? `${s.quiz.got}/${s.quiz.rank}/${s.quiz.final}` : '', at, s.rated || 0].join('|');
    if (!force && key === lastKey) {
      // 같은 화면이면 바뀌는 부분만 고친다.
      if (qnaListEl) fillQna();
      if (voteListEl) fillVotes();
      const rc = main.querySelector('.result-card');
      if (rc && sl && sl.tally) Viz.draw(rc, sl, sl.tally, { compact: true });
      const lc = main.querySelector('.lobby-count');
      if (lc) lc.textContent = s.joined > 1 ? `지금 ${s.joined}명이 함께하고 있어요` : '곧 다른 분들도 들어올 거예요';
      const fab = foot.querySelector('.qna-fab');
      if (fab && s.qna) fab.lastChild.textContent = `질문하기${s.qna.length ? ' · ' + s.qna.length : ''}`;
      return;
    }
    lastKey = key;
    if (!qnaSheet) qnaListEl = null;
    voteListEl = null;
    submitSpec = null;
    clear(main);
    main.style.animation = 'none';
    void main.offsetWidth;
    main.style.animation = '';

    if (!live) {
      renderFoot(false);
      const stars = el('div', { class: 'stars' }, [1, 2, 3, 4, 5].map((n) => el('button', { class: n <= (s.rated || 0) ? 'on' : '', 'aria-label': `별 ${n}개`, onclick: async () => {
        try {
          onMsg(await api('POST', `/api/play/${code}/rate`, { stars: n }, tokenHeader));
        } catch (e) {
          toast(e.message, true);
        }
      } }, icon('star', 38))));
      put(main, el('div', { class: 'note' }, s.me ? Avatars.el(s.me.avatar, 'bob') : mark(), el('h2', { text: '발표가 끝났어요' }), el('p', { text: '함께해 주셔서 고마워요.' })),
        s.me ? el('div', { class: 'note' }, el('h2', { text: s.rated ? '소중한 의견 고마워요!' : '오늘 발표는 어땠나요?', style: { fontSize: '1.1rem' } }), stars) : null);
      return;
    }
    if (!s.me) {
      renderFoot(false);
      put(main, el('div', { class: 'join' }, el('h1', { text: '어떤 모습으로 들어갈까요?' }), joinForm(false)));
      return;
    }
    if (!s.started) {
      renderFoot(false);
      put(main, el('div', { class: 'join' }, el('div', { class: 'note', style: { width: '100%' } }, Avatars.el(s.me.avatar, 'bob'),
        el('h2', { text: `${s.me.name} 님, 환영해요!` }), el('p', { text: '발표자가 곧 시작합니다. 큰 화면에서 내 캐릭터를 찾아보세요.' }),
        el('p', { class: 'lobby-count small', text: s.joined > 1 ? `지금 ${s.joined}명이 함께하고 있어요` : '곧 다른 분들도 들어올 거예요' }),
        el('button', { class: 'btn soft', onclick: openProfile }, icon('pencil', 16), '이름·캐릭터 바꾸기'))));
      return;
    }
    const info = TYPES[sl.type];
    const kicker = el('div', { class: 'pl-kicker' }, typeTile(sl.type, 16), el('span', { class: 'grow', text: `${(s.deck ? at : s.index) + 1} / ${s.total} · ${info.name}` }),
      // 청중 속도에서는 각자 앞뒤로 넘길 수 있다.
      s.deck ? el('span', { class: 'pace-nav' },
        el('button', { class: 'icon-btn sm', disabled: at <= 0, 'aria-label': '이전 질문', onclick: () => move(-1) }, icon('left', 18)),
        el('button', { class: 'icon-btn sm', disabled: at >= s.deck.length - 1, 'aria-label': '다음 질문', onclick: () => move(1) }, icon('right', 18))) : null);
    const q = sl.question ? el('div', { class: 'pl-q', text: sl.question }) : null;
    const answered = sl.mine !== null && sl.mine !== undefined;
    let showSubmit = false;

    if (sl.type === 'content') {
      const c = sl.config;
      put(main, kicker, q, c.body && c.layout !== 'number' ? el('div', { class: 'mine', text: c.body }) : null,
        s.deck ? paceNext() : el('div', { class: 'note' }, Avatars.el(s.me.avatar, 'bob'), el('h2', { text: '큰 화면을 봐 주세요' }), el('p', { text: '다음 질문이 나오면 여기에 바로 나타나요.' })));
    } else if (sl.type === 'qna') {
      put(main, kicker, q, qnaBody());
    } else if (sl.type === 'quiz' && sl.phase === 'wait') {
      put(main, kicker, q, note(Avatars.el(s.me.avatar, 'bob'), '곧 문제가 시작돼요', sl.config.scoring === 'flat' ? '맞히면 1000점이에요.' : '빨리 맞힐수록 점수가 높아요.'));
    } else if (sl.type === 'quiz' && (sl.phase === 'result' || sl.phase === 'board') && s.quiz && sl === s.slide) {
      const z = s.quiz;
      const c = sl.config;
      const correctText = c.mode === 'type' ? (c.answers || []).join(', ') : (c.correct || []).map((i) => c.options[i]).join(', ');
      if (sl.phase === 'board') {
        put(main, kicker, note(Avatars.el(s.me.avatar, 'bob'), z.rank ? `${z.final ? '최종' : '현재'} ${z.rank}위` : '순위표', `${z.total.toLocaleString()}점 · ${z.players}명 참가`));
        if (z.final && z.rank && z.rank <= 3 && celebrated !== sl.id + 'f') {
          celebrated = sl.id + 'f';
          confetti();
        }
      } else {
        put(main, kicker, q,
          z.right ? note(mark(), `정답! +${z.got.toLocaleString()}점`, `정답: ${correctText}`) : note(mark(z.answered ? 'no' : 'wait', z.answered ? 'x' : 'timer'), z.answered ? '아쉬워요' : '시간이 지났어요', `정답: ${correctText}`),
          answered && !z.right ? el('div', { class: 'mine' }, el('small', { text: '내가 고른 답' }), mineText(sl)) : null,
          el('div', { class: 'mine center' }, `내 점수 ${z.total.toLocaleString()}점${z.rank ? ` · ${z.players}명 중 ${z.rank}위` : ''}`));
        if (z.right && celebrated !== sl.id) {
          celebrated = sl.id;
          confetti();
        }
      }
    } else if (sl.type === 'open' && sl.voting) {
      // 공감 투표: 서로의 응답을 보고 마음에 드는 것에 공감을 준다.
      voteListEl = el('div', { class: 'vote-list' });
      put(main, kicker, q,
        el('p', { class: 'pl-help', text: sl.voting === 1 ? '마음에 드는 응답을 눌러 공감을 주세요. 다시 누르면 취소돼요.' : '투표가 끝났어요. 공감을 많이 받은 순서예요.' }),
        el('div', { class: 'vote-left' }, icon('heart', 18), el('span')), voteListEl);
      fillVotes();
    } else if (sl.open && (!answered || editing)) {
      put(main, kicker, q, FORMS[sl.type](sl));
      showSubmit = true;
    } else if (answered) {
      const multi = sl.open && (sl.type === 'open' || sl.type === 'wordcloud') && sl.config.multi;
      const canEdit = sl.open && sl.type !== 'quiz' && !multi;
      put(main, kicker, q,
        note(mark(), sl.open || sl.type === 'quiz' ? '제출했어요!' : '응답이 마감됐어요', sl.type === 'quiz' ? '결과를 기다려 주세요.' : sl.config.vote && sl.voting === 0 ? '응답이 다 모이면 공감 투표가 시작돼요.' : sl.tally ? '지금까지의 결과예요.' : s.deck ? '응답이 저장됐어요.' : '큰 화면에서 결과를 확인하세요.'),
        s.deck ? paceNext() : null,
        sl.tally ? el('div', { class: 'result-card' }) : null,
        el('div', { class: 'mine' }, el('small', { text: '내 응답' }), mineText(sl)),
        multi ? el('button', { class: 'btn block', onclick: () => { editing = true; draft = null; render(true); } }, icon('plus', 18), '하나 더 보내기') : null,
        canEdit ? el('button', { class: 'btn block', onclick: () => { editing = true; draft = null; render(true); } }, icon('pencil', 16), '응답 고치기') : null);
      const rc = main.querySelector('.result-card');
      if (rc) Viz.draw(rc, sl, sl.tally, { compact: true });
    } else {
      put(main, kicker, q, note(mark('wait', 'lock'), sl.type === 'quiz' ? '응답 시간이 끝났어요' : '응답이 마감됐어요', s.deck ? '다른 질문에 응답해 보세요.' : '다음 질문을 기다려 주세요.'),
        sl.tally ? el('div', { class: 'result-card' }) : null);
      const rc = main.querySelector('.result-card');
      if (rc) Viz.draw(rc, sl, sl.tally, { compact: true });
    }
    renderFoot(showSubmit);
  }

  renderHead();
  put(clear(main), el('div', { class: 'join' }, el('div', { class: 'note', style: { width: '100%' } }, el('div', { class: 'mark wait' }, icon('timer', 30)), el('h2', { text: '연결하는 중이에요' }))));
  if (mode === 'ws' && 'WebSocket' in window) connectWs();
  else startPolling();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && mode === 'poll' && !stopped) poll();
  });
})();
