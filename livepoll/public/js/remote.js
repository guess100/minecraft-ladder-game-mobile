'use strict';
// 휴대폰 리모컨: 슬라이드 넘기기, 결과 미리 보기, 응답·질문 관리.
(async function () {
  const { $, el, clear, api, toast, qs, fmtCode, PHASE_NAMES, TYPE_NAMES } = LP;
  const sid = qs('s');
  if (!sid) {
    location.replace('/app');
    return;
  }
  await LP.requireUser();
  const root = $('#root');
  root.className = 'remote';
  const head = el('div', { class: 'card stack', style: { gap: '4px' } });
  const btnPrev = el('button', { class: 'btn', text: '← 이전' });
  const btnNext = el('button', { class: 'btn primary', text: '다음 →' });
  const btnHide = el('button', { class: 'btn block', text: '결과 숨김' });
  const peek = el('div', { class: 'card', style: { fontSize: '15px' } });
  const mod = el('div', { class: 'card hidden' });
  const btnEnd = el('button', { class: 'btn danger block', text: '발표 종료' });
  root.append(head, el('div', { class: 'nav' }, btnPrev, btnNext), btnHide, peek, mod, btnEnd, el('a', { class: 'btn ghost block', href: '/app', text: '목록으로' }));

  let view = null;
  let version = '';
  let busy = false;
  function apply(r) {
    view = r;
    version = r.v;
    render();
  }
  async function loop() {
    try {
      const r = await api('GET', `/api/host/sessions/${sid}/view?peek=1&v=${version}`);
      if (r) apply(r);
    } catch (e) { /* 다음 주기에 다시 시도 */ }
    if (!view || view.status !== 'ended') setTimeout(loop, 1000);
  }
  async function command(type, extra) {
    if (busy) return;
    busy = true;
    try {
      apply(await api('POST', `/api/host/sessions/${sid}/command?peek=1`, Object.assign({ type }, extra)));
    } catch (e) {
      toast(e.message, true);
    }
    busy = false;
  }
  btnPrev.onclick = () => command('prev');
  btnNext.onclick = () => command('next');
  btnHide.onclick = () => command('toggleResults');
  btnEnd.onclick = () => confirm('발표를 종료할까요?') && command('end');

  function render() {
    const v = view;
    if (v.status === 'ended') {
      clear(root).append(el('div', { class: 'card center stack' }, el('h2', { text: '발표가 종료되었습니다' }), el('a', { class: 'btn primary', href: '/results?s=' + sid, text: '결과 보기' })));
      return;
    }
    const s = v.slide;
    clear(head).append(
      el('div', { class: 'row' }, el('span', { class: 'badge', text: `${v.index + 1} / ${v.total} · ${TYPE_NAMES[s.type]}` }), el('div', { class: 'grow' }), el('span', { class: 'muted small', text: `코드 ${fmtCode(v.code)}` })),
      el('b', { text: s.question || '(제목 없음)', style: { fontSize: '1.15rem' } }),
      el('span', { class: 'muted small', text: s.type === 'qna'
        ? `${v.phase === 'open' ? '질문을 받고 있습니다' : '질문 받기 종료'} · 접속 ${v.participants}명 · 질문 ${v.qna.length}개`
        : `${PHASE_NAMES[v.phase] || '내용 슬라이드'} · 접속 ${v.participants}명${s.type === 'content' ? '' : ` · 응답 ${v.answered}명`}` }));
    const i = v.seq.indexOf(v.phase);
    const nx = v.seq[i + 1];
    btnNext.textContent = (nx === 'open' ? '응답 받기 시작' : nx === 'closed' ? '응답 마감' : nx === 'result' ? (s.type === 'quiz' ? '정답 공개' : '결과 보기') : nx === 'board' ? '순위 보기' : v.atEnd ? '마지막 슬라이드' : '다음 슬라이드') + ' →';
    btnNext.disabled = v.atEnd;
    btnPrev.disabled = v.index === 0;
    btnHide.textContent = v.resultsHidden ? '큰 화면에 결과 보이기' : '큰 화면에서 결과 숨기기';
    btnHide.classList.toggle('hidden', !['choice', 'wordcloud', 'open', 'scale', 'ranking'].includes(s.type));

    // 미리 보기
    peek.classList.toggle('hidden', s.type === 'content' || s.type === 'qna' || s.type === 'open');
    if (s.type === 'quiz' && v.phase === 'board') Viz.board(peek, v.board, s.id + ':board');
    else if (v.tally && s.type !== 'open') {
      peek.style.height = s.type === 'wordcloud' ? '240px' : '';
      Viz.draw(peek, s, v.tally);
    } else if (s.type === 'quiz') Viz.options(peek, s);

    // 관리
    clear(mod);
    mod.classList.add('hidden');
    const row = (text, off, buttons) => el('div', { class: 'mod-row' + (off ? ' off' : '') }, el('div', { class: 'txt', text }), buttons);
    if (s.type === 'open' && v.tally) {
      mod.classList.remove('hidden');
      mod.append(el('b', { text: `응답 ${v.tally.items.length}개` }));
      for (const it of v.tally.items) mod.append(row(it.text, it.hidden, el('button', { class: 'btn sm', text: it.hidden ? '보이기' : '숨김', onclick: () => command('hideResponse', { id: it.id, hidden: !it.hidden }) })));
    }
    if (s.type === 'wordcloud' && v.tally) {
      mod.classList.remove('hidden');
      mod.append(el('b', { text: '단어 숨기기' }));
      for (const w of v.tally.words) mod.append(row(`${w.word} (${w.count})`, false, el('button', { class: 'btn sm', text: '숨김', onclick: () => command('hideWord', { word: w.word }) })));
      for (const w of v.tally.hiddenWords || []) mod.append(row(w, true, el('button', { class: 'btn sm', text: '보이기', onclick: () => command('hideWord', { word: w, hidden: false }) })));
    }
    if (s.type === 'qna') {
      mod.classList.remove('hidden');
      mod.append(el('b', { text: `질문 ${v.qna.length}개${v.pending ? ` · 승인 대기 ${v.pending}` : ''}` }));
      const order = { pending: 0, visible: 1, answered: 2, hidden: 3 };
      for (const q of [...v.qna].sort((a, b) => order[a.status] - order[b.status] || b.votes - a.votes)) {
        const act = (label, action, cls) => el('button', { class: 'btn sm ' + (cls || ''), text: label, onclick: () => command('qna', { id: q.id, action }) });
        const btns = el('div', { class: 'row wrap', style: { gap: '4px', justifyContent: 'flex-end' } });
        if (q.status === 'pending') btns.append(act('승인', 'approve', 'primary'), act('숨김', 'hide'));
        else if (q.status === 'hidden') btns.append(act('보이기', 'unhide'));
        else btns.append(act(v.highlight === q.id ? '강조 해제' : '강조', 'highlight'), act(q.status === 'answered' ? '답변 취소' : '답변 완료', q.status === 'answered' ? 'unanswer' : 'answer'), act('숨김', 'hide'));
        mod.append(row(`▲${q.votes}  ${q.text}${q.status === 'pending' ? '  (승인 대기)' : ''}`, q.status === 'hidden', btns));
      }
    }
  }
  loop();
})();
