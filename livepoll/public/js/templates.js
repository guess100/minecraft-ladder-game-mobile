'use strict';
// 바로 쓸 수 있는 시작 템플릿. 고르면 같은 내용의 새 발표 자료가 만들어진다.
(function (g) {
  const S = (type, question, config, notes) => ({ type, question, config: config || {}, notes: notes || '' });
  g.LP_TEMPLATES = [
    {
      name: '아이스브레이킹', desc: '회의나 교육을 시작할 때 분위기를 푸는 가벼운 질문 네 가지',
      settings: { theme: 'lavender' },
      slides: [
        S('choice', '지금 컨디션은 어떤가요?', { options: ['아주 좋아요', '괜찮아요', '조금 피곤해요', '커피가 필요해요'], layout: 'donut' }),
        S('wordcloud', '오늘 기분을 한 단어로 표현한다면?', { maxWords: 2 }),
        S('scale', '오늘 모임에 대한 기대감은?', { items: ['기대돼요', '배울 것이 있을 것 같아요', '편하게 말할 수 있어요'], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' }),
        S('open', '요즘 나를 웃게 한 것 한 가지', { multi: true, layout: 'bubbles' }),
      ],
    },
    {
      name: '회의 회고', desc: '좋았던 점과 아쉬운 점을 모으고, 다음에 고칠 것의 순서를 정합니다',
      settings: { theme: 'light' },
      slides: [
        S('content', '이번 분기 회고', { layout: 'heading', body: '솔직한 의견을 들려주세요. 응답에는 이름이 붙지 않습니다.' }),
        S('scale', '이번 분기를 돌아보면', { items: ['목표가 분명했다', '협업이 원활했다', '일정이 적절했다', '성과에 만족한다'], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' }),
        S('open', '계속 이어 가고 싶은 것은?', { multi: true, layout: 'grid' }),
        S('open', '다음에는 바꾸고 싶은 것은?', { multi: true, layout: 'grid' }),
        S('ranking', '가장 먼저 고칠 것의 순서를 정해 주세요', { options: ['회의 줄이기', '문서 정리', '일정 관리', '역할 분담'] }),
      ],
    },
    {
      name: '교육 이해도 퀴즈', desc: '교육이 끝난 뒤 퀴즈로 이해도를 확인하고 질문을 받습니다',
      settings: { theme: 'ocean', quizBoard: 'each' },
      slides: [
        S('content', '얼마나 기억하고 있을까요?', { layout: 'heading', body: '빨리 맞힐수록 점수가 높아요' }),
        S('quiz', '첫 번째 문제를 여기에 적으세요', { mode: 'select', options: ['보기 1', '보기 2', '보기 3', '보기 4'], correct: [0], seconds: 20 }),
        S('quiz', '두 번째 문제를 여기에 적으세요', { mode: 'select', options: ['보기 1', '보기 2', '보기 3', '보기 4'], correct: [1], seconds: 20 }),
        S('quiz', '답을 직접 입력하는 문제', { mode: 'type', answers: ['정답'], seconds: 30 }),
        S('qna', '궁금한 점을 남겨 주세요', {}),
      ],
    },
    {
      name: '아이디어 모으기', desc: '아이디어를 자유롭게 모아 공감 투표로 추린 뒤, 점수를 나눠 주고 효과와 노력으로 평가합니다',
      settings: { theme: 'cream' },
      slides: [
        S('open', '우리 팀이 시도해 볼 만한 아이디어는?', { multi: true, layout: 'grid', vote: true, votes: 3 }, '응답이 모이면 Enter로 공감 투표를 시작하세요'),
        S('points', '어디에 힘을 실을까요? 100점을 나눠 주세요', { options: ['아이디어 A', '아이디어 B', '아이디어 C', '아이디어 D'] }),
        S('grid', '각 아이디어를 평가해 주세요', { items: ['아이디어 A', '아이디어 B', '아이디어 C', '아이디어 D'], xLabel: '노력', yLabel: '효과', xLow: '적음', xHigh: '많음', yLow: '작음', yHigh: '큼' }),
      ],
    },
    {
      name: '타운홀 Q&A', desc: '발표 내내 질문을 받고, 공감이 많은 질문부터 답합니다',
      settings: { theme: 'dark', qna: 'all' },
      slides: [
        S('content', '전사 타운홀', { layout: 'heading', body: '언제든 질문을 남기고, 궁금한 질문에 공감을 눌러 주세요' }),
        S('choice', '오늘 가장 듣고 싶은 주제는?', { options: ['사업 방향', '조직 변화', '복지·제도', '일하는 방식'], layout: 'bars', percent: true }),
        S('qna', '질문에 답하는 시간', {}),
      ],
    },
    {
      name: '행사 만족도 조사', desc: '행사가 끝난 뒤 만족도와 추천 의향, 의견을 받습니다',
      settings: { theme: 'light' },
      slides: [
        S('scale', '오늘 행사는 어땠나요?', { items: ['내용이 유익했다', '진행이 매끄러웠다', '시간이 적절했다'], max: 5, minLabel: '전혀 아니다', maxLabel: '매우 그렇다' }),
        S('number', '동료에게 추천하고 싶은 정도는? (0~10)', { min: 0, max: 10, step: 1, unit: '점' }),
        S('choice', '가장 좋았던 순서는?', { options: ['발표', '토론', '네트워킹', '간식'], layout: 'bars' }),
        S('open', '더 좋아지려면 무엇을 바꾸면 될까요?', {}),
      ],
    },
  ];
})(window);
