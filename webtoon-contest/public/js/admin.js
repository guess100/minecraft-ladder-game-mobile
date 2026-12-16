(function () {
  'use strict';
  const { h, icon, api, toast, entryNo, statusPill, formatDateTime } = window.WC;
  const $ = (id) => document.getElementById(id);

  let overview = null;
  let settingsDirty = false;
  let currentTab = 'entries';

  // ---------------------------------------------------------------- session
  async function init() {
    try {
      const s = await api('GET', '/api/admin/session');
      if (s.admin) return showApp();
    } catch {
      /* fall through to login */
    }
    showLogin();
  }

  function showLogin(message) {
    $('app-view').hidden = true;
    $('logout').hidden = true;
    $('login-view').hidden = false;
    $('login-error').textContent = message || '';
    $('login-form').password.focus();
  }

  async function showApp() {
    $('login-view').hidden = true;
    $('app-view').hidden = false;
    $('logout').hidden = false;
    selectTab((location.hash || '').slice(1) || 'entries');
    await refresh();
    renderCreateForm();
  }

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      await api('POST', '/api/admin/login', { password: e.target.password.value });
      e.target.password.value = '';
      await showApp();
    } catch (err) {
      $('login-error').textContent = err.message;
      e.target.password.select();
    } finally {
      btn.disabled = false;
    }
  });

  $('logout').addEventListener('click', async () => {
    try {
      await api('POST', '/api/admin/logout');
    } finally {
      overview = null;
      showLogin('로그아웃했어요.');
    }
  });

  /** Wraps an admin action: shows errors and returns to login on 401. */
  async function guard(fn) {
    try {
      return await fn();
    } catch (err) {
      if (err.status === 401) showLogin('로그인이 만료되었어요. 다시 로그인해 주세요.');
      else toast(err.message);
      throw err;
    }
  }

  // ---------------------------------------------------------------- tabs
  for (const t of document.querySelectorAll('.tab')) t.addEventListener('click', () => selectTab(t.dataset.tab));
  function selectTab(name) {
    if (!['entries', 'votes', 'settings'].includes(name)) name = 'entries';
    currentTab = name;
    for (const t of document.querySelectorAll('.tab')) t.setAttribute('aria-selected', String(t.dataset.tab === name));
    for (const p of ['entries', 'votes', 'settings']) $(`panel-${p}`).hidden = p !== name;
    history.replaceState(null, '', `#${name}`);
    if (name === 'votes' && overview) refresh().catch(() => {});
  }

  async function refresh() {
    overview = await guard(() => api('GET', '/api/admin/overview'));
    renderEntries();
    renderVotes();
    renderSettings();
  }

  // Keep the vote board live while it is open.
  setInterval(() => {
    if (overview && currentTab === 'votes' && document.visibilityState === 'visible' && !$('app-view').hidden) {
      refresh().catch(() => {});
    }
  }, 15000);

  // ---------------------------------------------------------------- upload helpers
  const naturalCompare = (a, b) => a.localeCompare(b, 'ko', { numeric: true, sensitivity: 'base' });
  const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif';
  const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);

  function xhrUpload(method, url, formData, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, url);
      xhr.setRequestHeader('X-Requested-With', 'webtoon-contest');
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      xhr.upload.onload = () => onProgress(1);
      xhr.onload = () => {
        let data = null;
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          /* ignore */
        }
        if (xhr.status >= 200 && xhr.status < 300) return resolve(data);
        const err = new Error((data && data.message) || `업로드에 실패했어요. (${xhr.status})`);
        err.status = xhr.status;
        reject(err);
      };
      xhr.onerror = () => reject(new Error('네트워크 오류로 업로드하지 못했어요.'));
      xhr.send(formData);
    });
  }

  function fileDrop({ name, multiple, title, hint }) {
    const input = h('input', { type: 'file', name, accept: ACCEPT, multiple: Boolean(multiple) });
    const summary = h('div', { class: 'file-summary', hidden: true });
    const zone = h(
      'label',
      { class: 'drop' },
      input,
      h('strong', null, title),
      h('span', { class: 'muted' }, hint),
    );
    zone.addEventListener('dragenter', () => zone.classList.add('is-over'));
    zone.addEventListener('dragleave', () => zone.classList.remove('is-over'));
    zone.addEventListener('drop', () => zone.classList.remove('is-over'));

    function files() {
      return [...input.files].sort((a, b) => naturalCompare(a.name, b.name));
    }
    input.addEventListener('change', () => {
      const list = files();
      summary.hidden = list.length === 0;
      if (!list.length) return summary.replaceChildren();
      const total = list.reduce((s, f) => s + f.size, 0);
      summary.replaceChildren(
        h('span', null, multiple ? `${list.length}장 선택 · ${fmtSize(total)} · 이 순서대로 위에서 아래로 이어져요` : `${list[0].name} · ${fmtSize(total)}`),
        multiple ? h('ol', null, list.map((f) => h('li', null, `${f.name} (${fmtSize(f.size)})`))) : null,
      );
    });
    return {
      el: h('div', null, zone, summary),
      files,
      reset() {
        input.value = '';
        summary.hidden = true;
        summary.replaceChildren();
      },
    };
  }

  function checkFiles(list) {
    const limits = (overview && overview.limits) || { maxFileMb: 50, maxPages: 300 };
    if (list.length > limits.maxPages) return `원고 이미지는 최대 ${limits.maxPages}장까지 올릴 수 있어요.`;
    for (const f of list) {
      if (!ACCEPT.split(',').includes(f.type)) return `이미지 파일(JPG, PNG, WEBP, GIF)만 올릴 수 있어요: ${f.name}`;
      if (f.size > limits.maxFileMb * 1048576) return `파일 하나는 ${limits.maxFileMb}MB 이하여야 해요: ${f.name}`;
    }
    return null;
  }

  /** Builds the create/edit form. */
  function entryForm({ entry, onDone, onCancel }) {
    const editing = Boolean(entry);
    const title = h('input', { class: 'input', name: 'title', maxlength: '80', required: true, value: entry ? entry.title : '' });
    const author = h('input', { class: 'input', name: 'author', maxlength: '60', required: true, placeholder: '이름 또는 팀명', value: entry ? entry.author : '' });
    const desc = h('textarea', { class: 'textarea', name: 'description', maxlength: '1000', rows: '3', placeholder: '작품 소개, 기획 의도 등 (선택)' });
    desc.value = entry ? entry.description : '';
    const limits = (overview && overview.limits) || { maxFileMb: 50, maxPages: 300 };
    const pages = fileDrop({
      name: 'pages',
      multiple: true,
      title: editing ? '새 원고로 교체하려면 이미지를 선택하세요' : '원고 이미지를 끌어다 놓거나 눌러서 선택',
      hint: `파일 이름 순서(01, 02 …)대로 이어 붙여요 · JPG·PNG·WEBP·GIF · 장당 ${limits.maxFileMb}MB, 최대 ${limits.maxPages}장`,
    });
    const cover = fileDrop({
      name: 'cover',
      multiple: false,
      title: editing && entry.cover ? '표지를 바꾸려면 이미지를 선택하세요' : '표지 이미지 (선택)',
      hint: '없으면 원고의 첫 장면이 표지로 쓰여요',
    });
    const removeCover = editing && entry.cover ? h('input', { type: 'checkbox', name: 'removeCover' }) : null;
    const err = h('p', { class: 'form-error', role: 'alert' });
    const progressText = h('span');
    const progressBar = h('span', { style: 'width:0%' });
    const progress = h('div', { class: 'upload-progress', hidden: true }, progressText, h('div', { class: 'bar' }, progressBar));
    const submit = h('button', { class: 'btn', type: 'submit' }, editing ? '저장' : '작품 등록');

    const form = h(
      'form',
      { novalidate: true },
      h(
        'div',
        { class: 'form-grid' },
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, '작품 제목'), title),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, '작가'), author),
        h('label', { class: 'field full' }, h('span', { class: 'field-label' }, '작품 소개'), desc),
        h(
          'div',
          { class: 'field full' },
          h('span', { class: 'field-label' }, editing ? `원고 이미지 · 현재 ${entry.pageCount}장` : '원고 이미지'),
          pages.el,
        ),
        h(
          'div',
          { class: 'field full' },
          h('span', { class: 'field-label' }, '표지'),
          cover.el,
          removeCover ? h('label', { class: 'check', style: 'margin-top:10px' }, removeCover, '현재 표지 삭제 (첫 장면을 표지로 사용)') : null,
        ),
      ),
      err,
      h(
        'div',
        { class: 'form-actions' },
        submit,
        onCancel ? h('button', { class: 'text-btn', type: 'button', onclick: onCancel }, '취소') : null,
        progress,
      ),
    );

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      if (!title.value.trim()) return (err.textContent = '작품 제목을 입력해 주세요.'), title.focus();
      if (!author.value.trim()) return (err.textContent = '작가를 입력해 주세요.'), author.focus();
      const pageFiles = pages.files();
      const coverFiles = cover.files();
      if (!editing && !pageFiles.length) return (err.textContent = '원고 이미지를 1장 이상 선택해 주세요.');
      const problem = checkFiles([...pageFiles, ...coverFiles]);
      if (problem) return (err.textContent = problem);

      const fd = new FormData();
      fd.append('title', title.value.trim());
      fd.append('author', author.value.trim());
      fd.append('description', desc.value.trim());
      for (const f of pageFiles) fd.append('pages', f, f.name);
      if (coverFiles[0]) fd.append('cover', coverFiles[0], coverFiles[0].name);
      if (removeCover && removeCover.checked) fd.append('removeCover', '1');

      submit.disabled = true;
      const hasFiles = pageFiles.length + coverFiles.length > 0;
      progress.hidden = !hasFiles;
      try {
        const res = await xhrUpload(editing ? 'PUT' : 'POST', editing ? `/api/admin/entries/${entry.id}` : '/api/admin/entries', fd, (p) => {
          progressBar.style.width = `${Math.round(p * 100)}%`;
          progressText.textContent = p < 1 ? `업로드 중 ${Math.round(p * 100)}%` : '이미지 처리 중… 잠시만 기다려 주세요';
        });
        toast(editing ? '저장했어요.' : '작품을 등록했어요.');
        if (!editing) {
          form.reset();
          pages.reset();
          cover.reset();
        }
        if (onDone) onDone(res);
      } catch (ex) {
        if (ex.status === 401) showLogin('로그인이 만료되었어요. 다시 로그인해 주세요.');
        err.textContent = ex.message;
      } finally {
        submit.disabled = false;
        progress.hidden = true;
        progressBar.style.width = '0%';
      }
    });
    return form;
  }

  function renderCreateForm() {
    $('create-card').replaceChildren(
      h('h2', { class: 'tagline' }, '새 작품 등록'),
      h('p', { class: 'caption muted card-sub' }, '원고를 올리면 메인 화면용 미리보기가 자동으로 만들어져요.'),
      entryForm({ onDone: () => refresh() }),
    );
  }

  // ---------------------------------------------------------------- entries list
  function renderEntries() {
    const list = $('entry-list');
    const entries = overview.entries;
    $('entries-count').textContent = `등록된 작품 ${entries.length}편`;
    if (!entries.length) {
      list.replaceChildren(h('div', { class: 'card empty' }, '아직 등록된 작품이 없어요. 위에서 첫 작품을 등록해 보세요.'));
      return;
    }
    list.replaceChildren(
      ...entries.map((e, i) =>
        h(
          'div',
          { class: 'card admin-row' },
          e.preview || e.cover ? h('img', { src: e.cover || e.preview, alt: '', loading: 'lazy' }) : h('div', { class: 'ph' }),
          h(
            'div',
            { class: 'info' },
            h('p', { class: 'card-no' }, entryNo(e.no)),
            h('strong', null, e.title),
            h('span', null, `${e.author} · 이미지 ${e.pageCount}장 · ${e.votes.toLocaleString()}표`),
          ),
          h(
            'div',
            { class: 'row-actions' },
            h('button', { class: 'btn-icon', type: 'button', 'aria-label': '위로', title: '위로', disabled: i === 0, onclick: () => move(e, -1) }, icon('up')),
            h('button', { class: 'btn-icon', type: 'button', 'aria-label': '아래로', title: '아래로', disabled: i === entries.length - 1, onclick: () => move(e, 1) }, icon('down')),
            h('a', { class: 'btn btn-pearl', href: `/entry/${e.id}`, target: '_blank', rel: 'noopener' }, '보기'),
            h('button', { class: 'btn btn-pearl', type: 'button', onclick: () => openEdit(e) }, '수정'),
            h('button', { class: 'text-btn danger', type: 'button', onclick: () => removeEntry(e) }, '삭제'),
          ),
        ),
      ),
    );
  }

  async function move(e, dir) {
    await guard(() => api('POST', `/api/admin/entries/${e.id}/move`, { dir }));
    await refresh();
  }

  async function removeEntry(e) {
    const extra = e.votes ? `\n이 작품이 받은 투표 ${e.votes}건도 함께 삭제돼요.` : '';
    if (!confirm(`「${e.title}」을(를) 삭제할까요?\n이미지가 모두 지워지며 되돌릴 수 없어요.${extra}`)) return;
    await guard(() => api('DELETE', `/api/admin/entries/${e.id}`));
    toast('삭제했어요.');
    await refresh();
  }

  let editDialog;
  async function openEdit(e) {
    const { entry } = await guard(() => api('GET', `/api/admin/entries/${e.id}`));
    if (editDialog) editDialog.remove();
    const close = () => editDialog.close();
    editDialog = h(
      'dialog',
      { class: 'sheet wide', 'aria-labelledby': 'edit-title' },
      h('button', { class: 'btn-icon sheet-close', type: 'button', 'aria-label': '닫기', onclick: close }, icon('close')),
      h(
        'div',
        { class: 'sheet-body' },
        h('h2', { class: 'tagline', id: 'edit-title' }, `${entryNo(entry.no)} 수정`),
        h('p', { class: 'caption muted card-sub' }, '원고나 표지를 선택하지 않으면 기존 이미지가 그대로 유지돼요.'),
        entryForm({
          entry,
          onCancel: close,
          onDone: async () => {
            close();
            await refresh();
          },
        }),
      ),
    );
    editDialog.addEventListener('close', () => editDialog.remove());
    document.body.append(editDialog);
    editDialog.showModal();
  }

  // ---------------------------------------------------------------- votes
  function renderVotes() {
    const o = overview;
    const stat = (label, value, small) => h('div', { class: 'card stat' }, h('div', { class: 'label' }, label), h('div', { class: `value ${small ? 'small' : ''}` }, value));
    $('stats').replaceChildren(
      stat('총 투표', `${o.totalVotes.toLocaleString()}표`),
      stat('참여 IP', `${o.uniqueIps.toLocaleString()}개`),
      stat('출품작', `${o.entries.length}편`),
      stat('투표 상태', o.status.votingOpen ? '진행 중' : o.status.closedReason === 'ended' ? '마감됨' : '닫힘', true),
    );

    const dockerish = /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.1$|^192\.168\.65\.1$|^10\.0\.2\.2$/.test(o.yourIp);
    const allSame = o.totalVotes >= 3 && o.uniqueIps === 1;
    const notice = $('ip-notice');
    notice.classList.toggle('warn', !o.ipLimit || dockerish || allSame);
    const parts = [h('div', null,
      h('strong', null, '지금 이 화면에 접속한 IP: '), h('code', null, o.yourIp || '알 수 없음'), h('br'),
      o.ipLimit
        ? '투표는 IP 하나당 한 번, 사번 하나당 한 번만 받아요.'
        : 'IP 중복 방지가 꺼져 있어요 (IP_LIMIT=off). 사번 중복만 막아요.',
      dockerish || allSame ? h('br') : null,
      dockerish || allSame
        ? h('strong', null, allSame
          ? '모든 투표가 같은 IP로 기록되고 있어요. 프록시나 도커 네트워크 때문에 실제 PC IP가 안 보이는 상태일 수 있어요 — README의 "IP가 모두 같게 찍힐 때"를 확인하세요.'
          : '위 IP는 도커 내부 주소로 보여요. 서버 컴퓨터에서 직접 접속했다면 정상이에요. 다른 PC에서 접속했는데도 이렇게 보이면 모든 사람이 같은 IP로 기록돼 한 명만 투표할 수 있으니 README의 "IP가 모두 같게 찍힐 때"를 확인하세요.')
        : null,
    )];
    notice.replaceChildren(...parts);

    const total = o.totalVotes;
    $('rank-meta').textContent = `총 ${total.toLocaleString()}표 · 15초마다 자동 갱신`;
    const ranked = [...o.entries].sort((a, b) => b.votes - a.votes || a.no - b.no);
    let rank = 0;
    let last = null;
    $('ranking').replaceChildren(
      ...ranked.map((e, i) => {
        if (e.votes !== last) {
          rank = i + 1;
          last = e.votes;
        }
        const pct = total ? Math.round((e.votes / total) * 1000) / 10 : 0;
        return h(
          'li',
          null,
          h('span', { class: 'rank' }, rank),
          h('span', { class: 'rank-title' }, `${entryNo(e.no)} ${e.title}`, h('small', null, e.author)),
          h('span', { class: 'rank-votes' }, `${e.votes.toLocaleString()}표 · ${pct}%`),
          h('div', { class: 'bar' }, h('span', { style: `width:${pct}%` })),
        );
      }),
    );
    renderVoteRows();
  }

  $('vote-search').addEventListener('input', () => overview && renderVoteRows());

  function renderVoteRows() {
    const q = $('vote-search').value.trim().toLowerCase();
    const rows = overview.votes.filter((v) => !q || [v.name, v.employeeId, v.ip, v.entryTitle].some((x) => String(x).toLowerCase().includes(q)));
    $('vote-empty').hidden = rows.length > 0;
    $('vote-empty').textContent = overview.votes.length ? '검색 결과가 없어요.' : '아직 투표가 없어요.';
    const n = overview.votes.length;
    $('vote-rows').replaceChildren(
      ...rows.map((v) =>
        h(
          'tr',
          null,
          h('td', { class: 'num' }, n - overview.votes.indexOf(v)),
          h('td', { class: 'num' }, formatDateTime(v.createdAt)),
          h('td', null, v.name),
          h('td', { class: 'mono' }, v.employeeId),
          h('td', { class: 'title', title: v.entryTitle }, v.entryNo ? `${entryNo(v.entryNo)} ${v.entryTitle}` : v.entryTitle),
          h('td', { class: 'mono' }, v.ip),
          h('td', null, h('button', { class: 'text-btn danger', type: 'button', onclick: () => removeVote(v) }, '삭제')),
        ),
      ),
    );
  }

  async function removeVote(v) {
    if (!confirm(`${v.name}(${v.employeeId})님의 투표를 삭제할까요?\n삭제하면 이 사번과 IP(${v.ip})로 다시 투표할 수 있어요.`)) return;
    await guard(() => api('DELETE', `/api/admin/votes/${v.id}`));
    toast('투표를 삭제했어요.');
    await refresh();
  }

  $('reset-votes').addEventListener('click', async () => {
    const answer = prompt('모든 투표 기록을 지웁니다. 되돌릴 수 없어요.\n계속하려면 "초기화"를 입력하세요.');
    if (answer == null) return;
    if (answer.trim() !== '초기화') return toast('입력한 문구가 달라서 취소했어요.');
    const res = await guard(() => api('POST', '/api/admin/votes/reset', { confirm: '초기화' }));
    toast(`투표 ${res.deleted}건을 지웠어요.`);
    await refresh();
  });

  // ---------------------------------------------------------------- settings
  const form = $('settings-form');
  form.addEventListener('input', () => (settingsDirty = true));

  function toLocalInput(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function renderSettings() {
    $('settings-status').replaceChildren(statusPill(overview.status));
    if (settingsDirty) return;
    const s = overview.settings;
    form.title.value = s.title || '';
    form.subtitle.value = s.subtitle || '';
    form.votingOpen.checked = s.votingOpen;
    form.votingEnds.value = toLocalInput(s.votingEnds);
    form.showResults.checked = s.showResults;
  }

  $('clear-ends').addEventListener('click', () => {
    form.votingEnds.value = '';
    settingsDirty = true;
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    $('settings-error').textContent = '';
    const body = {
      title: form.title.value.trim(),
      subtitle: form.subtitle.value.trim(),
      votingOpen: form.votingOpen.checked,
      votingEnds: form.votingEnds.value ? new Date(form.votingEnds.value).toISOString() : '',
      showResults: form.showResults.checked,
    };
    if (!body.title) return ($('settings-error').textContent = '공모전 제목을 입력해 주세요.');
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await guard(() => api('PUT', '/api/admin/settings', body));
      settingsDirty = false;
      toast('설정을 저장했어요.');
      await refresh();
    } catch (err) {
      $('settings-error').textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  init();
})();
