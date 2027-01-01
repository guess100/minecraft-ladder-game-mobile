'use strict';
// 휴대폰 리모컨: 슬라이드 넘기기, 발표자 메모, 결과 미리 보기, 응답·질문 관리.
(async function () {
  const { $, el, put, clear, api, toast, qs, fmtCode, icon, typeTile, TYPES, brand, confirmBox, menu } = LP;
  const sid = qs('s');
  if (!sid) {
    location.replace('/app');
    return;
  }
  await LP.requireUser();
  const POLL = ['choice', 'wordcloud', 'open', 'scale', 'ranking', 'points', 'grid', 'pin', 'number'];
  const root = $('#root');
  root.className = 'rm';
  const head = el('div', { class: 'rm-card' });
  const notes = el('div', { class: 'rm-card hidden' });
  const btnPrev = el('button', { class: 'btn', 'aria-label': '이전 슬라이드' }, icon('arrowLeft', 24));
  const btnNext = el('button', { class: 'btn primary', id: 'rm-next' });
  const actions = el('div', { class: 'rm-actions' });
  const peek = el('div', { class: 'rm-card hidden' });
  const peekBox = el('div', { class: 'rm-peek theme-light' });
  peek.append(el('b', { class: 'small muted', text: '지금까지의 결과' }), peekBox);
  const mod = el('div', { class: 'rm-card hidden' });
  put(root, el('div', { class: 'rm-head' }, brand('/app'), el('div', { class: 'grow' }), el('a', { class: 'btn sm ghost', href: '/present?s=' + encodeURIComponent(sid), text: '발표 화면' })),
    head, el('div', { class: 'rm-nav' }, btnPrev, btnNext), actions, notes, peek, mod,
    el('button', { class: 'btn danger block', onclick: async () => (await confirmBox('발표를 종료할까요?', '참가 코드는 더 이상 쓸 수 없게 됩니다.', '종료', true)) && command('end') }, '발표 종료'));

  let view = null;
  let version = '';
  let busy = false;
  function apply(r) {
    view = r;
    version = r.v;
    render();
  }
  async function loop() {
    let r = null;
    try {
      r = await api('GET', `/api/host/sessions/${sid}/view?peek=1&v=${version}&pk=x`);
    } catch (e) { /* 다음 주기에 다시 시도 */ }
    if (!r || r.status !== 'ended') setTimeout(loop, 1000);
    if (r) apply(r);
  }
  async function command(type, extra) {
    if (busy) return;
    busy = true;
    try {
      apply(await api('POST', `/api/host/sessions/${sid}/command?peek=1&pk=x`, Object.assign({ type }, extra)));
    } catch (e) {
      toast(e.message, true);
    }
    busy = false;
  }
  btnPrev.onclick = () => command('prev');
  btnNext.onclick = () => command('next');
  const tool = (ic, label, fn, on, disabled) => el('button', { class: 'tool' + (on ? ' on' : ''), disabled, onclick: fn }, icon(ic, 22), el('span', { text: label }));
  const chip = (cls, text) => el('span', { class: 'badge ' + cls, text });

  function render() {
    const v = view;
    if (v.status === 'ended') {
      put(clear(root), el('div', { class: 'rm-card center' }, el('h2', { text: '발표가 종료되었습니다' }), el('a', { class: 'btn primary', href: '/results?s=' + sid, text: '결과 보기' })));
      return;
    }
    const s = v.slide;
    const isPoll = POLL.includes(s.type);
    put(clear(head),
      el('div', { class: 'row' }, typeTile(s.type, 16), el('span', { class: 'small muted grow', text: v.started ? `${v.index + 1} / ${v.total} · ${TYPES[s.type].name}` : '대기실' }), el('span', { class: 'small muted', text: `코드 ${fmtCode(v.code)}` })),
      el('h2', { text: v.started ? s.question || '(제목 없음)' : '참가자를 기다리는 중' }),
      el('div', { class: 'rm-chips' }, chip('gray', `접속 ${v.participants}명`), v.started && (isPoll || s.type === 'quiz') ? chip('gray', `응답 ${v.answered}명`) : null,
        v.closed ? chip('warn', '응답 마감') : null, v.voting === 1 ? chip('', `공감 투표 중 · ${v.voters || 0}명`) : v.voting === 2 ? chip('warn', '투표 마감') : null, v.hidden ? chip('warn', '결과 숨김') : null, v.deadline ? chip('', '타이머 진행 중') : null, v.pending ? chip('warn', `승인 대기 ${v.pending}`) : null));
    const label = !v.started ? '시작하기' : s.type === 'quiz' && v.phase === 'wait' ? '카운트다운 시작' : s.type === 'quiz' && v.phase === 'open' ? '정답 공개' : v.boardNext ? '순위 보기' : v.atEnd ? '마지막 슬라이드' : '다음';
    put(clear(btnNext), label, icon('arrowRight', 24));
    btnNext.disabled = v.atEnd;
    btnPrev.disabled = !v.started || v.index === 0;
    put(clear(actions),
      tool(v.hidden ? 'eye' : 'eyeOff', v.hidden ? '결과 보이기' : '결과 숨김', () => command('hide'), v.hidden, !v.started || !isPoll),
      tool(v.closed ? 'unlock' : 'lock', v.closed ? '응답 열기' : '응답 닫기', () => command('close'), v.closed, !v.started || !(isPoll || s.type === 'qna')),
      v.votable ? tool('heart', v.voting === 1 ? '투표 마감' : v.voting === 2 ? '투표 다시' : '공감 투표', () => command('reveal'), v.voting === 1, !v.started)
        : tool('check', v.shown ? '정답 숨김' : '정답 공개', () => command('reveal'), v.shown, !v.started || !s.config.hasCorrect || s.type === 'quiz'),
      tool('tContent', '슬라이드', (e) => menu(e.currentTarget, (v.slideTitles || []).map((t, i) => ({ label: `${i + 1}. ${t.question || TYPES[t.type].name}`, icon: TYPES[t.type].icon, on: i === v.index, onclick: () => command('goto', { index: i }) }))), false, !v.started),
      tool('timer', '타이머', (e) => menu(e.currentTarget, [[10, '10초'], [30, '30초'], [60, '1분'], [120, '2분'], [300, '5분']].map(([sec, l]) => ({ label: l + ' 더하기', icon: 'timer', onclick: () => command('timer', { seconds: sec }) })).concat([{ label: '타이머 취소', icon: 'x', onclick: () => command('timer', { seconds: 0 }) }])), !!v.deadline, !v.started || !isPoll));

    notes.classList.toggle('hidden', !v.notes);
    if (v.notes) put(clear(notes), el('b', { class: 'small muted', text: '발표자 메모' }), el('div', { class: 'rm-notes', text: v.notes }));

    // 결과 미리 보기
    const showPeek = v.started && ((isPoll && s.type !== 'open' && v.tally) || (s.type === 'quiz' && (v.phase === 'result' || v.phase === 'board')));
    peek.classList.toggle('hidden', !showPeek);
    if (showPeek) {
      peekBox.classList.toggle('tall', ['wordcloud', 'pin', 'grid', 'number'].includes(s.type));
      if (s.type === 'quiz' && v.phase === 'board') Viz.board(peekBox, v.board, s.id + ':board', {});
      else Viz.draw(peekBox, s, v.tally, { compact: true, reveal: v.shown });
    }

    // 응답·질문 관리
    clear(mod);
    const row = (text, off, buttons, votes) => el('div', { class: 'mod-row' + (off ? ' off' : '') }, el('div', { class: 'txt' }, votes === undefined ? null : el('span', { class: 'votes', text: '▲ ' + votes }), el('span', { text })), el('div', { class: 'btns' }, buttons));
    const act = (label, fn, cls) => el('button', { class: 'btn sm ' + (cls || ''), text: label, onclick: fn });
    if (v.started && s.type === 'open' && v.tally) {
      mod.append(el('b', { text: `응답 ${v.tally.items.length}개` }));
      for (const it of v.tally.items) mod.append(row(it.text, it.hidden, act(it.hidden ? '보이기' : '숨김', () => command('hideResponse', { id: it.id, hidden: !it.hidden }))));
    }
    if (v.started && s.type === 'wordcloud' && v.tally && (v.tally.words.length || (v.tally.hiddenWords || []).length)) {
      mod.append(el('b', { text: '단어 숨기기' }));
      for (const w of v.tally.words) mod.append(row(`${w.word} (${w.count})`, false, act('숨김', () => command('hideWord', { word: w.word }))));
      for (const w of v.tally.hiddenWords || []) mod.append(row(w, true, act('보이기', () => command('hideWord', { word: w, hidden: false }))));
    }
    if (v.qna && v.qna.length) {
      mod.append(el('b', { text: `청중 질문 ${v.qna.length}개` }));
      const order = { pending: 0, visible: 1, answered: 2, hidden: 3 };
      for (const q of [...v.qna].sort((a, b) => order[a.status] - order[b.status] || b.votes - a.votes)) {
        const q1 = (action) => () => command('qna', { id: q.id, action });
        const btns = q.status === 'pending' ? [act('승인', q1('approve'), 'primary'), act('숨김', q1('hide'))]
          : q.status === 'hidden' ? [act('보이기', q1('unhide'))]
            : [act(v.highlight === q.id ? '강조 해제' : '크게 보기', q1('highlight'), 'soft'), act(q.status === 'answered' ? '답변 취소' : '답변 완료', q1(q.status === 'answered' ? 'unanswer' : 'answer')), act('숨김', q1('hide'))];
        mod.append(row(q.text + (q.status === 'pending' ? ' (승인 대기)' : q.status === 'answered' ? ' (답변 완료)' : ''), q.status === 'hidden', btns, q.votes));
      }
    }
    mod.classList.toggle('hidden', !mod.children.length);
  }
  loop();
})();
