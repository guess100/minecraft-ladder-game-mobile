'use strict';
// 발표 화면. WebSocket 없이 HTTPS 요청만으로 1초마다 최신 상태를 받아 온다.
(function () {
  const { $, el, put, clear, api, toast, qs, fmtCode, PHASE_NAMES, TYPE_NAMES, qrSvg } = LP;
  const sid = qs('s');
  if (!sid) {
    location.replace('/app');
    return;
  }
  const INTERVAL = Math.min(5000, Math.max(300, Number(qs('interval')) || 1000));
  const joinUrl = (code) => `${location.origin}/j/${code}`;

  let view = null;
  let version = '';
  let skew = 0;
  let fails = 0;
  let busy = false;
  let overlayOpen = false;
  let overlayAuto = true;

  // ----- 뼈대 -----
  const root = $('#root');
  root.style.display = 'contents';
  const title = el('div', { class: 'grow', style: { fontWeight: '700', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } });
  const connBad = el('span', { class: 'conn-bad hidden', text: '연결 확인 중' });
  const joinBox = el('div', { class: 'p-join' });
  const countBox = el('div', { class: 'p-count' });
  const question = el('div', { class: 'p-q' });
  const status = el('div', { class: 'p-status' });
  const viz = el('div', { class: 'p-viz' });
  const overlay = el('div', { class: 'overlay hidden' });
  const btnPrev = el('button', { class: 'btn', text: '← 이전' });
  const btnNext = el('button', { class: 'btn primary', text: '다음' });
  const btnHide = el('button', { class: 'btn', text: '결과 숨김 (H)' });
  const btnReset = el('button', { class: 'btn', text: '응답 초기화' });
  const btnJoin = el('button', { class: 'btn', text: '참가 안내 (Q)' });
  const btnFull = el('button', { class: 'btn', text: '전체 화면 (F)' });
  const btnEnd = el('button', { class: 'btn danger', text: '발표 종료' });
  const pos = el('span', { class: 'muted small nowrap' });
  root.append(
    el('div', { class: 'p-top' }, title, connBad, countBox, joinBox),
    el('div', { class: 'p-main' }, question, status, viz),
    el('div', { class: 'p-bar' }, btnPrev, btnNext, pos, el('div', { class: 'grow' }),
      el('span', { class: 'hint', text: 'Space 다음 · ← 이전' }), btnHide, btnReset, btnJoin, btnFull,
      el('a', { class: 'btn', href: '/remote?s=' + encodeURIComponent(sid), target: '_blank', rel: 'noopener', text: '리모컨' }), btnEnd),
    overlay);

  // ----- 서버와 주고받기 -----
  function apply(r) {
    view = r;
    version = r.v;
    window.__lpVersion = r.v;
    if (r.now) skew = r.now - Date.now();
    if (r.status === 'ended') {
      location.replace('/results?s=' + encodeURIComponent(sid));
      return;
    }
    render();
  }
  async function loop() {
    const started = Date.now();
    try {
      const r = await api('GET', `/api/host/sessions/${sid}/view?v=${version}`);
      fails = 0;
      connBad.classList.add('hidden');
      if (r) apply(r);
    } catch (e) {
      if (e.status === 404) {
        toast('진행 회차를 찾을 수 없습니다.', true);
        setTimeout(() => location.replace('/app'), 1500);
        return;
      }
      if (++fails >= 2) connBad.classList.remove('hidden');
    }
    setTimeout(loop, Math.max(0, INTERVAL - (Date.now() - started)));
  }
  async function command(type, extra) {
    if (busy) return;
    busy = true;
    try {
      apply(await api('POST', `/api/host/sessions/${sid}/command`, Object.assign({ type }, extra)));
    } catch (e) {
      toast(e.message, true);
    }
    busy = false;
  }

  // ----- 그리기 -----
  function nextLabel(v) {
    const i = v.seq.indexOf(v.phase);
    const nx = v.seq[i + 1];
    if (nx === 'open') return '응답 받기 시작';
    if (nx === 'closed') return '응답 마감';
    if (nx === 'result') return v.slide.type === 'quiz' ? '정답 공개' : '결과 보기';
    if (nx === 'board') return '순위 보기';
    return v.atEnd ? '마지막 슬라이드' : '다음 슬라이드';
  }
  let timerRaf = 0;
  function renderStatus(v) {
    cancelAnimationFrame(timerRaf);
    clear(status);
    const t = v.slide.type;
    if (t === 'content') {
      status.className = 'p-status hidden';
      return;
    }
    const isOpen = v.phase === 'open';
    status.className = 'p-status' + (isOpen ? '' : ' closed');
    let text = PHASE_NAMES[v.phase] || '';
    if (t === 'qna') text = isOpen ? '질문을 받고 있습니다' : '질문 받기 종료';
    if (t === 'quiz' && v.phase === 'result') text = '정답 공개';
    put(status, el('span', { class: 'dot' }), el('span', { text }));
    if (t !== 'qna') put(status, el('span', { text: `· 응답 ${v.answered}명` }));
    else put(status, el('span', { text: `· 질문 ${v.qna.length}개` }), v.pending ? el('span', { class: 'badge warn', text: `승인 대기 ${v.pending}` }) : null);
    if (t === 'quiz' && isOpen && v.deadline) {
      const timer = status.appendChild(el('span', { class: 'timer' }));
      const tick = () => {
        const left = Math.max(0, Math.ceil((v.deadline - (Date.now() + skew)) / 1000));
        timer.textContent = left;
        timer.classList.toggle('low', left <= 5);
        if (left > 0 && view === v) timerRaf = requestAnimationFrame(tick);
      };
      tick();
    }
  }
  function placeholder(key, big, text) {
    if (viz.dataset.vkey === key && viz._big) {
      viz._big.textContent = big;
      return;
    }
    clear(viz);
    viz.dataset.vkey = key;
    viz._big = el('b', { text: big });
    viz.append(el('div', { class: 'hidden-results' }, viz._big, el('span', { text })));
  }
  function renderViz(v) {
    const s = v.slide;
    if (s.type === 'content') return Viz.draw(viz, s, null);
    if (s.type === 'qna') {
      return Viz.qna(viz, v.qna, s.id + ':qna', {
        highlight: v.highlight,
        onItem(box, q) {
          box.append(
            el('button', { class: 'btn sm hover-only', text: v.highlight === q.id ? '강조 해제' : '강조', onclick: () => command('qna', { id: q.id, action: 'highlight' }) }),
            el('button', { class: 'btn sm hover-only', text: q.status === 'answered' ? '답변 취소' : '답변 완료', onclick: () => command('qna', { id: q.id, action: q.status === 'answered' ? 'unanswer' : 'answer' }) }),
            el('button', { class: 'btn sm hover-only danger', text: '숨김', onclick: () => command('qna', { id: q.id, action: 'hide' }) }));
        },
      });
    }
    if (s.type === 'quiz' && v.phase === 'board') return Viz.board(viz, v.board, s.id + ':board');
    if (v.tally) {
      return Viz.draw(viz, s, v.tally, {
        onItem(card, it) {
          if (card._bound) return;
          card._bound = true;
          card.classList.add('clickable');
          card.title = '누르면 이 응답을 화면에서 숨깁니다';
          card.addEventListener('click', () => confirm('이 응답을 화면에서 숨길까요?') && command('hideResponse', { id: it.id, hidden: true }));
        },
        onWord(span, word) {
          if (span._bound) return;
          span._bound = true;
          span.classList.add('clickable');
          span.addEventListener('click', () => confirm(`"${word}" 단어를 화면에서 숨길까요?`) && command('hideWord', { word }));
        },
      });
    }
    if (v.resultsHidden) return placeholder(s.id + ':hidden', String(v.answered), '명이 응답했습니다 · 결과는 숨겨 두었습니다');
    if (s.type === 'quiz' || ((s.type === 'choice' || s.type === 'ranking' || s.type === 'scale') && v.phase === 'wait')) return Viz.options(viz, s);
    return placeholder(s.id + ':count', String(v.answered), v.phase === 'wait' ? '곧 시작합니다' : '명이 응답했습니다');
  }
  function renderJoin(v) {
    if (joinBox.dataset.code !== v.code) {
      joinBox.dataset.code = v.code;
      const mini = el('div', { class: 'qr-mini', title: '크게 보기 (Q)', onclick: () => toggleOverlay(true) }, qrSvg(joinUrl(v.code)));
      clear(joinBox).append(el('div', null, el('span', { class: 'muted', text: location.host + ' 에서 코드 ' }), el('b', { text: fmtCode(v.code) })), mini);
      clear(overlay).append(
        el('div', { class: 'lead', text: '휴대폰으로 QR을 찍거나, 아래 주소에서 코드를 입력하세요' }),
        el('div', { class: 'qr-big' }, qrSvg(joinUrl(v.code))),
        el('div', { class: 'url', text: location.host }),
        el('div', { class: 'code', text: fmtCode(v.code) }),
        el('div', { class: 'p-count', id: 'ov-count' }),
        el('button', { class: 'btn primary big', text: '시작하기 (Space)', onclick: () => toggleOverlay(false) }));
    }
    const oc = $('#ov-count');
    if (oc) oc.textContent = `지금 ${v.participants}명 접속`;
  }
  function render() {
    const v = view;
    document.title = `${v.title} - 라이브폴`;
    title.textContent = v.title;
    countBox.textContent = `접속 ${v.participants}명`;
    renderJoin(v);
    if (overlayAuto && v.index === 0 && v.joined === 0 && !overlayOpen) toggleOverlay(true, true);
    question.textContent = v.slide.question;
    question.classList.toggle('hidden', !v.slide.question);
    renderStatus(v);
    renderViz(v);
    pos.textContent = `${v.index + 1} / ${v.total} · ${TYPE_NAMES[v.slide.type]}`;
    btnPrev.disabled = v.index === 0;
    btnNext.textContent = nextLabel(v) + ' →';
    btnNext.disabled = v.atEnd;
    btnHide.textContent = (v.resultsHidden ? '결과 보이기' : '결과 숨김') + ' (H)';
    const poll = ['choice', 'wordcloud', 'open', 'scale', 'ranking', 'quiz'].includes(v.slide.type);
    btnHide.disabled = !poll || v.slide.type === 'quiz';
    btnReset.disabled = !poll;
  }
  function toggleOverlay(on, auto) {
    overlayOpen = on === undefined ? !overlayOpen : on;
    if (!auto) overlayAuto = false;
    overlay.classList.toggle('hidden', !overlayOpen);
  }

  // ----- 조작 -----
  const next = () => {
    if (overlayOpen) return toggleOverlay(false);
    if (view && !view.atEnd) command('next');
  };
  const clicky = (btn, fn) => btn.addEventListener('click', (e) => {
    e.currentTarget.blur();
    fn();
  });
  clicky(btnNext, next);
  clicky(btnPrev, () => command('prev'));
  clicky(btnHide, () => command('toggleResults'));
  clicky(btnReset, () => confirm('이 슬라이드의 응답을 모두 지우고 다시 받을까요?') && command('reset'));
  clicky(btnJoin, () => toggleOverlay());
  clicky(btnFull, () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {})));
  clicky(btnEnd, () => confirm('발표를 종료할까요? 참가 코드는 더 이상 쓸 수 없게 됩니다.') && command('end'));
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !view) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    const k = e.key;
    if (k === ' ' || k === 'ArrowRight' || k === 'PageDown' || k === 'Enter') {
      e.preventDefault();
      next();
    } else if (k === 'ArrowLeft' || k === 'PageUp') {
      e.preventDefault();
      if (overlayOpen) toggleOverlay(false);
      else command('prev');
    } else if (k === 'h' || k === 'H' || k === 'ㅗ') {
      if (!btnHide.disabled) command('toggleResults');
    } else if (k === 'q' || k === 'Q' || k === 'ㅂ') toggleOverlay();
    else if (k === 'f' || k === 'F' || k === 'ㄹ') btnFull.click();
    else if (k === 'Escape' && overlayOpen) toggleOverlay(false);
  });
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => view && renderViz(view), 200);
  });

  loop();
})();
