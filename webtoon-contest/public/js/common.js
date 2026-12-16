/* Shared helpers: DOM builder, API client, toast, vote dialog. No user data ever goes through innerHTML. */
(function () {
  'use strict';

  const ICONS = {
    check:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    close:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 14l6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 10l6 6 6-6"/></svg>',
    scroll:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v14M6 12l6 6 6-6"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h6M9 11h6M9 15h3"/></svg>',
  };

  function icon(name) {
    const t = document.createElement('template');
    t.innerHTML = ICONS[name] || '';
    return t.content.firstChild;
  }

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k === 'vars') for (const [n, val] of Object.entries(v)) el.style.setProperty(n, val);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k in el && typeof v !== 'string') el[k] = v;
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  async function api(method, url, body) {
    const init = { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'webtoon-contest' } };
    if (body instanceof FormData) init.body = body;
    else if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(url, init);
    } catch {
      const e = new Error('서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.');
      e.status = 0;
      throw e;
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* non-JSON response */
    }
    if (!res.ok) {
      const e = new Error((data && data.message) || `요청에 실패했습니다. (${res.status})`);
      e.status = res.status;
      e.data = data;
      throw e;
    }
    return data;
  }

  let toastEl;
  let toastTimer;
  function toast(message) {
    if (!toastEl) {
      toastEl = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
      document.body.append(toastEl);
    }
    toastEl.textContent = message;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  const pad2 = (n) => String(n).padStart(2, '0');
  const entryNo = (n) => `No. ${pad2(n)}`;

  function formatDeadline(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('ko-KR', {
      month: 'long',
      day: 'numeric',
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso));
  }

  function formatDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function statusText(settings) {
    if (settings.votingOpen) {
      return settings.votingEnds ? `투표 진행 중 · ${formatDeadline(settings.votingEnds)} 마감` : '투표 진행 중';
    }
    return settings.closedReason === 'ended' ? '투표가 마감되었습니다' : '지금은 투표 기간이 아니에요';
  }

  function statusPill(settings, extraClass) {
    return h(
      'p',
      { class: `status-pill ${settings.votingOpen ? 'is-open' : ''} ${extraClass || ''}` },
      h('span', { class: 'status-dot', 'aria-hidden': 'true' }),
      statusText(settings),
    );
  }

  /** What the vote button for `entryId` should look like. */
  function voteButtonState(settings, me, entryId) {
    if (me && me.voted && me.entryId === entryId) return { label: '내가 투표한 작품', disabled: true, mine: true };
    if (me && me.voted) return { label: '투표 완료', disabled: true };
    if (!settings.votingOpen) return { label: settings.closedReason === 'ended' ? '투표 마감' : '투표 전', disabled: true };
    return { label: '투표하기', disabled: false };
  }

  function applyVoteButton(btn, state) {
    btn.textContent = '';
    if (state.mine) btn.append(icon('check'));
    btn.append(state.label);
    btn.disabled = state.disabled;
    btn.classList.toggle('btn-done', Boolean(state.mine));
  }

  /**
   * The vote sheet. `onChange(me)` is called whenever we learn the visitor's vote status
   * (successful vote, or the server reports this IP already voted). `onClosed()` when voting is closed.
   */
  function createVoteDialog({ onChange, onClosed } = {}) {
    const err = h('p', { class: 'form-error', role: 'alert' });
    const nameInput = h('input', {
      class: 'input', name: 'name', autocomplete: 'name', maxlength: '30', required: true, placeholder: '홍길동',
    });
    const empInput = h('input', {
      class: 'input', name: 'employeeId', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false',
      maxlength: '20', required: true, placeholder: '예: 20231234',
    });
    const thumb = h('img', { alt: '' });
    const entryTitle = h('strong');
    const entryMeta = h('span');
    const submit = h('button', { class: 'btn btn-block', type: 'submit' }, '투표하기');
    const doneTitle = h('p', { class: 'caption muted', style: 'margin:8px 0 24px' });

    const form = h(
      'form',
      { novalidate: true },
      h('h2', { class: 'tagline', id: 'vote-title' }, '이 작품에 투표할까요?'),
      h('p', { class: 'caption muted', style: 'margin:6px 0 0' }, '투표는 한 번만 할 수 있고, 제출한 뒤에는 바꿀 수 없어요.'),
      h('div', { class: 'sheet-entry' }, thumb, h('div', null, entryTitle, entryMeta)),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, '이름'), nameInput),
      h(
        'label',
        { class: 'field' },
        h('span', { class: 'field-label' }, '사번'),
        empInput,
        h('span', { class: 'field-hint' }, '영문·숫자만 입력해 주세요. 사번 하나당 한 번 투표할 수 있어요.'),
      ),
      err,
      submit,
      h('p', { class: 'form-note' }, '입력한 이름과 사번은 중복 투표 확인과 집계에만 사용돼요.'),
    );
    const done = h(
      'div',
      { class: 'sheet-done', hidden: true },
      h('div', { class: 'check-badge' }, icon('check')),
      h('h2', { class: 'tagline' }, '투표가 완료되었어요'),
      doneTitle,
      h('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, '확인'),
    );
    const closeBtn = h('button', { class: 'btn-icon sheet-close', type: 'button', 'aria-label': '닫기', onclick: () => dialog.close() }, icon('close'));
    const dialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'vote-title' }, closeBtn, h('div', { class: 'sheet-body' }, form, done));
    document.body.append(dialog);

    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });

    let current = null;
    let busy = false;

    function setError(msg, field) {
      err.textContent = msg || '';
      nameInput.setAttribute('aria-invalid', field === 'name' ? 'true' : 'false');
      empInput.setAttribute('aria-invalid', field === 'employeeId' ? 'true' : 'false');
      if (field === 'name') nameInput.focus();
      if (field === 'employeeId') empInput.focus();
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy || !current) return;
      const name = nameInput.value.trim();
      const employeeId = empInput.value.replace(/\s+/g, '').toUpperCase();
      if (!name) return setError('이름을 입력해 주세요.', 'name');
      if (!/^[0-9A-Za-z_-]{2,20}$/.test(employeeId)) return setError('사번을 정확히 입력해 주세요. (영문·숫자 2~20자)', 'employeeId');
      setError('');
      busy = true;
      submit.disabled = true;
      submit.textContent = '투표하는 중…';
      try {
        const res = await api('POST', '/api/votes', { entryId: current.id, name, employeeId });
        form.hidden = true;
        done.hidden = false;
        doneTitle.textContent = `「${res.title}」에 한 표를 보냈어요. 참여해 주셔서 감사합니다.`;
        if (onChange) onChange({ voted: true, entryId: res.entryId, votedAt: res.votedAt });
        done.querySelector('button').focus();
      } catch (ex) {
        const data = ex.data || {};
        setError(ex.message, data.field);
        if (data.error === 'duplicate_ip' && data.me && onChange) onChange(data.me);
        if (data.error === 'closed' && onClosed) onClosed();
        if (data.error === 'duplicate_ip' || data.error === 'closed') {
          submit.textContent = '닫기';
          submit.disabled = false;
          submit.type = 'button';
          submit.onclick = () => dialog.close();
          busy = false;
          return;
        }
      }
      busy = false;
      if (submit.type === 'submit') {
        submit.disabled = false;
        submit.textContent = '투표하기';
      }
    });

    function open(entry) {
      current = entry;
      form.hidden = false;
      done.hidden = true;
      submit.type = 'submit';
      submit.onclick = null;
      submit.disabled = false;
      submit.textContent = '투표하기';
      setError('');
      thumb.src = entry.cover || entry.preview || '';
      entryTitle.textContent = entry.title;
      entryMeta.textContent = `${entryNo(entry.no)} · ${entry.author}`;
      dialog.showModal();
      (nameInput.value ? empInput : nameInput).focus();
    }

    return { open, close: () => dialog.close() };
  }

  window.WC = {
    h, icon, api, toast, pad2, entryNo, formatDeadline, formatDateTime, statusText, statusPill,
    voteButtonState, applyVoteButton, createVoteDialog,
  };
})();
