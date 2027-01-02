'use strict';
// 바로 쓸 수 있는 시작 템플릿. 고르면 미리보기가 열리고, '이 템플릿으로 시작'을 누르면 같은 내용의 새 발표 자료가 만들어진다.
//  desc   어디에 쓰는지 한 줄(홈, 템플릿 보기, 미리보기에 그대로 나온다)
//  cover  표지로 그릴 슬라이드의 차례(0부터). 여섯 장이 서로 다른 그림이 되도록 고른다
//  sample 슬라이드마다 미리보기에만 쓰는 예시 응답. 새 자료에는 들어가지 않는다
// 홈에는 앞의 네 개가 먼저 보인다.
(function (g) {
  const S = (type, question, config, o) => ({ type, question, config: config || {}, notes: (o && o.notes) || '', sample: (o && o.sample) || null });
  const words = (list) => ({ n: 18, distinct: list.length, words: list.map(([word, count]) => ({ word, count })) });
  const notes = (...texts) => ({ n: texts.length, total: texts.length, items: texts.map((text, i) => ({ id: 's' + i, text, at: i + 1 })) });
  g.LP_TEMPLATES = [
    {
      name: '아이스브레이킹', desc: '회의나 교육의 분위기를 푸는 가벼운 질문 네 가지예요.', cover: 0,
      settings: { theme: 'room' },
      slides: [
        S('wordcloud', '오늘 기분을 한 단어로 표현한다면?', { maxWords: 2 }, { sample: words([['설렘', 9], ['평온', 7], ['기대', 6], ['졸림', 5], ['상쾌', 4], ['배고픔', 4], ['든든', 3], ['두근두근', 3], ['나른', 2], ['반가움', 2], ['활기', 1], ['여유', 1]]) }),
        S('choice', '지금 컨디션은 어떤가요?', { options: ['아주 좋아요', '괜찮아요', '조금 피곤해요', '커피가 필요해요'], layout: 'donut' }),
        S('scale', '오늘 모임에 대한 기대감은?', { items: ['기대돼요', '배울 것이 있을 것 같아요', '편하게 말할 수 있어요'], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' }),
        S('open', '요즘 나를 웃게 한 것 한 가지', { multi: true, layout: 'bubbles' }, { sample: notes('아침에 만난 동네 고양이', '오랜만에 친구와 통화했어요', '점심에 나온 떡볶이', '아이가 그려 준 그림') }),
      ],
    },
    {
      name: '회의 회고', desc: '좋았던 점과 아쉬운 점을 모으고 고칠 순서를 정해요.', cover: 1,
      settings: { theme: 'paper' },
      slides: [
        S('content', '이번 분기 회고', { layout: 'heading', body: '솔직한 의견을 들려주세요. 응답에는 이름이 붙지 않아요.' }),
        S('open', '계속 이어 가고 싶은 것은?', { multi: true, layout: 'grid' }, { sample: notes('월요일 15분 체크인', '서로 코드 봐 주기', '회의록을 바로 공유하기', '금요일 오후 집중 시간') }),
        S('open', '다음에는 바꾸고 싶은 것은?', { multi: true, layout: 'grid' }, { sample: notes('회의 시간을 30분으로', '갑작스러운 일정 변경', '자료는 하루 전에 공유', '메신저 답장 재촉') }),
        S('scale', '이번 분기를 돌아보면', { items: ['목표가 분명했다', '협업이 원활했다', '일정이 적절했다', '성과에 만족한다'], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' }),
        S('ranking', '가장 먼저 고칠 것의 순서를 정해 주세요', { options: ['회의 줄이기', '문서 정리', '일정 관리', '역할 분담'] }),
      ],
    },
    {
      name: '교육 이해도 퀴즈', desc: '보안 교육을 예로 든 퀴즈예요. 끝나면 질문도 받아요.', cover: 1,
      settings: { theme: 'room', quizBoard: 'each' },
      slides: [
        S('content', '얼마나 기억하고 있을까요?', { layout: 'heading', body: '빨리 맞힐수록 점수가 높아요' }),
        S('quiz', '의심스러운 메일, 가장 먼저 할 일은?', { mode: 'select', options: ['링크를 눌러 확인하기', '보안 담당자에게 알리기', '동료에게 전달하기', '답장해서 물어보기'], correct: [1], seconds: 20 }),
        S('quiz', '가장 안전한 비밀번호는?', { mode: 'select', options: ['생일과 이름', '모든 곳에 같은 것', '길고 곳마다 다른 것', '짧고 외우기 쉬운 것'], correct: [2], seconds: 20 }),
        S('quiz', '자리를 비울 때 화면에 꼭 걸어야 하는 것은?', { mode: 'type', answers: ['잠금', '화면 잠금', '잠금 화면'], seconds: 30 }),
        S('qna', '궁금한 점을 남겨 주세요', {}),
      ],
    },
    {
      name: '행사 만족도 조사', desc: '행사가 끝난 뒤 만족도와 추천 의향, 의견을 받아요.', cover: 0,
      settings: { theme: 'paper' },
      slides: [
        S('scale', '오늘 행사는 어땠나요?', { items: ['내용이 유익했다', '진행이 매끄러웠다', '시간이 적절했다'], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' }),
        S('number', '동료에게 추천하고 싶은 정도는? (0~10)', { min: 0, max: 10, step: 1, unit: '점' }),
        S('choice', '가장 좋았던 순서는?', { options: ['발표', '토론', '네트워킹', '간식'], layout: 'bars' }),
        S('open', '더 좋아지려면 무엇을 바꾸면 될까요?', {}, { sample: notes('쉬는 시간을 조금 더 길게', '발표 자료를 미리 받고 싶어요', '토론 시간이 짧아 아쉬웠어요', '다음에도 꼭 불러 주세요') }),
      ],
    },
    {
      name: '아이디어 모으기', desc: '아이디어를 모아 공감 투표로 추리고 함께 평가해요.', cover: 2,
      settings: { theme: 'room' },
      slides: [
        S('open', '우리 팀이 시도해 볼 만한 아이디어는?', { multi: true, layout: 'grid', vote: true, votes: 3 }, { notes: '응답이 모이면 공감 투표를 시작해 주세요', sample: notes('점심시간 산책 모임', '한 달에 한 번 서로 배우기', '질문 게시판 만들기', '고객과 직접 통화해 보기') }),
        S('points', '어디에 힘을 실을까요? 100점을 나눠 주세요', { options: ['아이디어 A', '아이디어 B', '아이디어 C', '아이디어 D'] }),
        S('grid', '각 아이디어를 평가해 주세요', { items: ['아이디어 A', '아이디어 B', '아이디어 C', '아이디어 D'], xLabel: '노력', yLabel: '효과', xLow: '적음', xHigh: '많음', yLow: '작음', yHigh: '큼' }, { sample: { n: 9, max: 10, items: [{ x: 2.6, y: 8.4 }, { x: 7.8, y: 8.1 }, { x: 4.6, y: 5.2 }, { x: 8.2, y: 3 }] } }),
      ],
    },
    {
      name: '타운홀 Q&A', desc: '발표 내내 질문을 받고 공감이 많은 것부터 답해요.', cover: 1,
      settings: { theme: 'night', qna: 'all' },
      slides: [
        S('content', '전사 타운홀', { layout: 'heading', body: '언제든 질문을 남기고, 궁금한 질문에 공감을 눌러 주세요' }),
        S('choice', '오늘 가장 듣고 싶은 주제는?', { options: ['사업 방향', '조직 변화', '복지·제도', '일하는 방식'], layout: 'bars', percent: true }),
        S('qna', '질문에 답하는 시간', {}),
      ],
    },
  ];
})(window);
