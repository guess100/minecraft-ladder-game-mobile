'use strict';
// 없는 주소로 들어왔을 때: 캐릭터 하나, 제목 하나, 한 줄, 버튼 하나.
(function () {
  const { $, el, brand, emptyState } = LP;
  $('#root').append(el('main', { class: 'hero' }, brand('/'),
    emptyState({ code: '19-3-5', title: '찾는 화면이 없어요', text: '주소가 바뀌었거나 잘못 들어온 것 같아요.', action: el('a', { class: 'btn primary', href: '/', text: '처음으로 가기' }) })));
})();
