'use strict';
// 입장할 때 쓰는 캐릭터 얼굴. 모두 이 파일에서 직접 그린 SVG다(외부 그림 없음).
// 캐릭터 코드 = "종류-배경-표정" (예: "5-2-1"). 종류 32, 배경 8, 표정 7. server/live.js의 AVATAR와 같아야 한다.
// 표정: 0 기본, 1 웃는 눈, 2 윙크, 3 반짝 (입장할 때는 이 넷 중에서 뽑는다) · 4 놀람, 5 아쉬움, 6 환호 (장면에서 쓴다).
// 그림 규칙: 면은 색으로만 채우고 테두리 선은 없다. 잉크색(#2b2d3a)은 눈·입·눈썹 같은 표정에만 쓴다.
(function (g) {
  const INK = '#2b2d3a';
  const BLUSH = '#ff8fa3';
  const BGS = ['#ffe08a', '#ffc7ad', '#ffb8cb', '#d9c9ff', '#b8dbff', '#aee8d1', '#d2ec97', '#e4e7ee'];

  const f = (n) => Math.round(n * 10) / 10;
  // 눈: 0 기본, 1 웃는 눈, 2 윙크, 3 반짝이는 눈, 4 놀란 눈(동그랗게 뜨고 눈썹이 올라감), 5 아쉬운 눈(처진 눈썹), 6 꼭 감고 웃는 눈
  const stroke = (d, c, w) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w || 2.4}" stroke-linecap="round" stroke-linejoin="round"/>`;
  function eye(x, y, mood, right, color) {
    const c = color || INK;
    const arc = `<path d="M${f(x - 4.2)} ${f(y + 1.2)}Q${x} ${f(y - 4.6)} ${f(x + 4.2)} ${f(y + 1.2)}" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round"/>`;
    if (mood === 1 || (mood === 2 && right)) return arc;
    if (mood === 6) return stroke(`M${f(x - 4.6)} ${f(y + 1.6)}Q${x} ${f(y - 5.6)} ${f(x + 4.6)} ${f(y + 1.6)}`, c, 2.8);
    const s = right ? -1 : 1; // 눈썹은 얼굴 가운데를 기준으로 좌우가 마주 본다
    if (mood === 4) {
      return stroke(`M${f(x - 3.6)} ${f(y - 7.6)}Q${x} ${f(y - 10.4)} ${f(x + 3.6)} ${f(y - 7.6)}`, c, 2) +
        `<circle cx="${x}" cy="${y}" r="4.3" fill="${c}"/><circle cx="${f(x - 1.3)}" cy="${f(y - 1.5)}" r="1.7" fill="#fff"/>`;
    }
    if (mood === 5) {
      return stroke(`M${f(x - s * 4.6)} ${f(y - 5.4)}L${f(x + s * 3.8)} ${f(y - 7.4)}`, c, 2.2) +
        `<circle cx="${x}" cy="${f(y + 0.6)}" r="3.3" fill="${c}"/><circle cx="${f(x - 1)}" cy="${f(y + 1.7)}" r="1.1" fill="#fff"/>`;
    }
    const r = mood === 3 ? 4.5 : 3.5;
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/><circle cx="${f(x - r * 0.32)}" cy="${f(y - r * 0.36)}" r="${f(r * 0.34)}" fill="#fff"/>` +
      (mood === 3 ? `<circle cx="${f(x + 1.5)}" cy="${f(y + 1.6)}" r="0.9" fill="#fff"/>` : '');
  }
  // 입: 0 미소, 1 활짝, 2 살짝, 3 고양이 입, 4 작게 벌린 "오", 5 물결, 6 크게 벌린 입
  const MOUTH = '#7b2d3b';
  function mouth(y, mood, x, color) {
    const cx = x === undefined ? 50 : x;
    const c = color || INK;
    const line = (d) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
    if (mood === 1) return `<path d="M${cx - 6.5} ${y - 0.5}Q${cx} ${y + 10} ${cx + 6.5} ${y - 0.5}Z" fill="${MOUTH}"/><ellipse cx="${cx}" cy="${y + 4.6}" rx="2.8" ry="1.7" fill="#ff8fa3"/>`;
    if (mood === 2) return line(`M${cx - 4} ${y + 1.5}Q${cx + 1} ${y + 5} ${cx + 5.5} ${y}`);
    if (mood === 3) return line(`M${cx - 6} ${y}Q${cx - 3} ${y + 4.5} ${cx} ${y + 0.5}Q${cx + 3} ${y + 4.5} ${cx + 6} ${y}`);
    if (mood === 4) return `<ellipse cx="${cx}" cy="${f(y + 2.6)}" rx="2.9" ry="3.5" fill="${color || MOUTH}"/>`;
    if (mood === 5) return line(`M${f(cx - 5.6)} ${f(y + 2.6)}q2.8-3.4 5.6 0t5.6 0`);
    if (mood === 6) return `<path d="M${f(cx - 7.6)} ${f(y - 1.2)}Q${cx} ${f(y + 13)} ${f(cx + 7.6)} ${f(y - 1.2)}Z" fill="${MOUTH}"/><ellipse cx="${cx}" cy="${f(y + 5.8)}" rx="3.4" ry="2" fill="#ff8fa3"/>`;
    return line(`M${cx - 5} ${y}Q${cx} ${y + 5.5} ${cx + 5} ${y}`);
  }
  // 부리(펭귄·병아리): 놀람·환호는 벌린 부리, 나머지는 다문 부리
  function beak(y, mood, top, low) {
    if (mood === 4 || mood === 6) {
      const h = mood === 6 ? 5 : 3.6;
      return `<path d="M${46.2} ${f(y + 3.4)}h7.6l-3.8 ${f(h + 2)}z" fill="${low}"/><path d="M${46.6} ${f(y + 3)}h6.8l-3.4 ${h}z" fill="${MOUTH}"/><path d="M44.5 ${y}h11l-5.5 4.4z" fill="${top}"/>`;
    }
    return `<path d="M44.5 ${y}h11l-5.5 6.5z" fill="${top}"/>`;
  }
  const cheeks = (dx, y, color) => `<ellipse cx="${50 - dx}" cy="${y}" rx="4.6" ry="3" fill="${color || BLUSH}" opacity=".55"/><ellipse cx="${50 + dx}" cy="${y}" rx="4.6" ry="3" fill="${color || BLUSH}" opacity=".55"/>`;
  // 얼굴 한 벌: 눈 두 개, 입, 볼
  function feat(m, ex, ey, my, o) {
    const q = o || {};
    return (q.noCheeks ? '' : cheeks(ex + (q.cheekDx || 7), ey + (q.cheekDy || 7), q.blush)) +
      eye(50 - ex, ey, m, false, q.ink) + eye(50 + ex, ey, m, true, q.ink) +
      (q.noMouth ? '' : mouth(my, m, 50, q.ink));
  }
  const mirror = (s) => s + `<g transform="matrix(-1 0 0 1 100 0)">${s}</g>`;

  const CHARACTERS = [
    ['고양이', (m) => mirror('<path d="M23 42L25 16 47 31Z" fill="#f5a65b"/><path d="M28.5 35L29.5 24 39 31Z" fill="#ffc2cf"/>') +
      '<ellipse cx="50" cy="57" rx="30" ry="26" fill="#f5a65b"/><path d="M44 33v6M50 32v7M56 33v6" stroke="#d9823b" stroke-width="2.6" stroke-linecap="round"/>' +
      mirror('<path d="M21 58l11 2M21 65l11-1" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".85"/>') +
      '<path d="M47.3 60h5.4l-2.7 3.2z" fill="#e8637a"/>' + feat(m, 11, 54, 65, { noCheeks: true })],
    ['강아지', (m) => '<ellipse cx="24" cy="51" rx="9" ry="18" fill="#9a6b4b" transform="rotate(12 24 51)"/><ellipse cx="76" cy="51" rx="9" ry="18" fill="#9a6b4b" transform="rotate(-12 76 51)"/>' +
      '<ellipse cx="50" cy="55" rx="27" ry="27" fill="#f3d9b8"/><ellipse cx="38" cy="50" rx="9" ry="10.5" fill="#d3a77f"/><ellipse cx="50" cy="66" rx="12.5" ry="9.5" fill="#fff8ee"/>' +
      '<ellipse cx="50" cy="61" rx="4.4" ry="3.1" fill="' + INK + '"/>' + feat(m, 12, 50, 66.5, { noCheeks: true })],
    ['곰', (m) => mirror('<circle cx="28" cy="31" r="10" fill="#b0794f"/><circle cx="28" cy="31" r="5" fill="#e8c9a6"/>') +
      '<circle cx="50" cy="55" r="29" fill="#b0794f"/><ellipse cx="50" cy="64.5" rx="12.5" ry="10" fill="#ecd2b2"/><ellipse cx="50" cy="60" rx="4.2" ry="3" fill="' + INK + '"/>' +
      feat(m, 12, 51, 66, { cheekDx: 9 })],
    ['토끼', (m) => mirror('<ellipse cx="38" cy="27" rx="8" ry="19" fill="#fff"/><ellipse cx="38" cy="28" rx="3.8" ry="13" fill="#ffc2cf"/>') +
      '<ellipse cx="50" cy="61" rx="26" ry="23" fill="#fff"/><ellipse cx="50" cy="62.5" rx="2.7" ry="2" fill="#f27a8f"/>' + feat(m, 11, 57, 66.5)],
    ['여우', (m) => mirror('<path d="M21 46L23 15 47 32Z" fill="#f08a3c"/><path d="M27 37L27.6 23 38 31Z" fill="#3a2a25"/>') +
      '<ellipse cx="50" cy="56" rx="30" ry="26" fill="#f08a3c"/>' + mirror('<path d="M20.5 57C24 73 38 82 50 82 44 73 35 66 20.5 57Z" fill="#fff"/>') +
      '<ellipse cx="50" cy="69" rx="4.2" ry="3.1" fill="' + INK + '"/>' + feat(m, 12, 53, 74, { noCheeks: true })],
    ['판다', (m) => mirror('<circle cx="27" cy="30" r="10" fill="' + INK + '"/>') + '<circle cx="50" cy="55" r="29" fill="#fff"/>' +
      '<ellipse cx="37" cy="52" rx="8" ry="10" fill="' + INK + '" transform="rotate(-18 37 52)"/><ellipse cx="63" cy="52" rx="8" ry="10" fill="' + INK + '" transform="rotate(18 63 52)"/>' +
      (m === 1 || m === 6 ? eye(38, 52, m, false, '#fff') + eye(62, 52, m, true, '#fff') :
        m === 4 ? '<circle cx="38" cy="51.5" r="4.4" fill="#fff"/><circle cx="62" cy="51.5" r="4.4" fill="#fff"/><circle cx="38.3" cy="51.8" r="1.6" fill="' + INK + '"/><circle cx="61.7" cy="51.8" r="1.6" fill="' + INK + '"/>' :
        m === 5 ? '<circle cx="38" cy="53" r="3.2" fill="#fff"/><circle cx="62" cy="53" r="3.2" fill="#fff"/><circle cx="38.8" cy="54.2" r="1.6" fill="' + INK + '"/><circle cx="61.2" cy="54.2" r="1.6" fill="' + INK + '"/>' +
          stroke('M33.6 46.6L41.6 44.8', '#fff', 2) + stroke('M66.4 46.6L58.4 44.8', '#fff', 2) :
        '<circle cx="38" cy="52" r="3.4" fill="#fff"/><circle cx="62" cy="52" r="3.4" fill="#fff"/><circle cx="38.6" cy="52.4" r="1.7" fill="' + INK + '"/><circle cx="61.4" cy="52.4" r="1.7" fill="' + INK + '"/>') +
      '<ellipse cx="50" cy="62" rx="3.7" ry="2.7" fill="' + INK + '"/>' + cheeks(20, 63) + mouth(66.5, m)],
    ['개구리', (m) => mirror('<circle cx="33" cy="36" r="12.5" fill="#7cc96b"/>') + '<ellipse cx="50" cy="59" rx="31" ry="24" fill="#7cc96b"/>' +
      mirror('<circle cx="33" cy="36" r="7.8" fill="#fff"/>') +
      (m === 1 || m === 6 ? eye(33, 37, m, false) + eye(67, 37, m, true) :
        m === 4 ? '<circle cx="33" cy="36.5" r="5" fill="' + INK + '"/><circle cx="67" cy="36.5" r="5" fill="' + INK + '"/><circle cx="31.4" cy="34.7" r="1.8" fill="#fff"/><circle cx="65.4" cy="34.7" r="1.8" fill="#fff"/>' :
        m === 5 ? '<circle cx="34" cy="38.6" r="3.4" fill="' + INK + '"/><circle cx="66" cy="38.6" r="3.4" fill="' + INK + '"/><circle cx="33" cy="39.6" r="1.1" fill="#fff"/><circle cx="65" cy="39.6" r="1.1" fill="#fff"/>' +
          stroke('M27.6 33L37.4 30.6', INK, 2.2) + stroke('M72.4 33L62.6 30.6', INK, 2.2) :
        '<circle cx="34" cy="37" r="4" fill="' + INK + '"/><circle cx="66" cy="37" r="4" fill="' + INK + '"/><circle cx="32.8" cy="35.6" r="1.3" fill="#fff"/><circle cx="64.8" cy="35.6" r="1.3" fill="#fff"/>') +
      '<circle cx="46.5" cy="53" r="1.1" fill="#4f9d45"/><circle cx="53.5" cy="53" r="1.1" fill="#4f9d45"/>' + cheeks(23, 63) +
      (m === 1 ? '<path d="M35 61Q50 78 65 61Z" fill="#7b2d3b"/>' :
        m === 6 ? '<path d="M33 60Q50 82 67 60Z" fill="#7b2d3b"/><ellipse cx="50" cy="70.5" rx="5.4" ry="2.6" fill="#ff8fa3"/>' :
        m === 4 ? '<ellipse cx="50" cy="66" rx="4.6" ry="5.2" fill="#7b2d3b"/>' :
        m === 5 ? stroke('M37 66q3.25-4 6.5 0t6.5 0t6.5 0t6.5 0', INK, 2.6) :
        '<path d="M34 61Q50 73 66 61" fill="none" stroke="' + INK + '" stroke-width="2.6" stroke-linecap="round"/>')],
    ['펭귄', (m) => '<ellipse cx="50" cy="56" rx="28" ry="31" fill="#3d4b6e"/><circle cx="41" cy="52" r="13" fill="#fff"/><circle cx="59" cy="52" r="13" fill="#fff"/><ellipse cx="50" cy="67" rx="17" ry="15" fill="#fff"/>' +
      beak(59.5, m, '#f7a531', '#e08a1c') + feat(m, 9, 52, 0, { noMouth: true, cheekDx: 6, cheekDy: 9 })],
    ['병아리', (m) => '<path d="M50 29q-7-11-2-14q3 4 2 9q3-7 8-6q-1 7-6 11z" fill="#f7b731"/><ellipse cx="22" cy="61" rx="5" ry="9" fill="#f7c531" transform="rotate(14 22 61)"/><ellipse cx="78" cy="61" rx="5" ry="9" fill="#f7c531" transform="rotate(-14 78 61)"/>' +
      '<circle cx="50" cy="56" r="28" fill="#ffd84d"/>' + beak(57.5, m, '#f28a2e', '#d9701c') + feat(m, 11, 51, 0, { noMouth: true })],
    ['코알라', (m) => mirror('<circle cx="24" cy="38" r="14" fill="#a7b0be"/><circle cx="24" cy="38" r="8" fill="#dfe4ea"/>') +
      '<ellipse cx="50" cy="56" rx="27" ry="26" fill="#a7b0be"/><ellipse cx="50" cy="59" rx="6.5" ry="9" fill="#3d4251"/>' + feat(m, 14, 51, 71.5, { cheekDx: 5, cheekDy: 10 })],
    ['호랑이', (m) => mirror('<circle cx="28" cy="31" r="9.5" fill="#f6a23c"/><circle cx="28" cy="31" r="4.6" fill="#3a2a25"/>') + '<circle cx="50" cy="55" r="29" fill="#f6a23c"/>' +
      '<path d="M50 27v9M43 28.5l2 8M57 28.5l-2 8" stroke="#3a2a25" stroke-width="3" stroke-linecap="round"/>' + mirror('<path d="M22.5 50h8M23.5 58h7" stroke="#3a2a25" stroke-width="3" stroke-linecap="round"/>') +
      '<ellipse cx="50" cy="65" rx="13" ry="9.5" fill="#fff4e0"/><path d="M46.4 59.5h7.2l-3.6 4z" fill="#e8637a"/>' + feat(m, 12, 50, 66.5, { noCheeks: true })],
    ['돼지', (m) => mirror('<path d="M25 41L23 19 43 30Z" fill="#ff94a6"/>') + '<circle cx="50" cy="56" r="28" fill="#ffb0bd"/>' +
      '<ellipse cx="50" cy="62.5" rx="11.5" ry="8.5" fill="#ff8fa3"/><ellipse cx="46" cy="62.5" rx="1.9" ry="2.7" fill="#c9566b"/><ellipse cx="54" cy="62.5" rx="1.9" ry="2.7" fill="#c9566b"/>' +
      feat(m, 13, 49, 74, { noCheeks: true })],
    ['원숭이', (m) => mirror('<circle cx="21" cy="54" r="9.5" fill="#9b6a4f"/><circle cx="21" cy="54" r="5" fill="#f0cfae"/>') + '<circle cx="50" cy="54" r="28" fill="#9b6a4f"/>' +
      '<circle cx="41" cy="50" r="12.5" fill="#f3d5b5"/><circle cx="59" cy="50" r="12.5" fill="#f3d5b5"/><ellipse cx="50" cy="64" rx="16.5" ry="13.5" fill="#f3d5b5"/>' +
      '<circle cx="47.8" cy="60" r="1" fill="#9b6a4f"/><circle cx="52.2" cy="60" r="1" fill="#9b6a4f"/>' + feat(m, 9, 50, 66, { cheekDx: 8, cheekDy: 9 })],
    ['부엉이', (m) => mirror('<path d="M25 36L23 15 42 27Z" fill="#8d6e55"/>') + '<ellipse cx="50" cy="58" rx="29" ry="28" fill="#8d6e55"/><ellipse cx="50" cy="72" rx="16" ry="12" fill="#d9c2a3"/>' +
      mirror('<circle cx="38" cy="50" r="12.5" fill="#fff7e6"/>') +
      (m === 1 || m === 6 ? eye(38, 51, m, false) + eye(62, 51, m, true) :
        m === 4 ? '<circle cx="38" cy="50" r="6.6" fill="' + INK + '"/><circle cx="62" cy="50" r="6.6" fill="' + INK + '"/><circle cx="35.8" cy="47.6" r="2.2" fill="#fff"/><circle cx="59.8" cy="47.6" r="2.2" fill="#fff"/>' :
        m === 5 ? '<circle cx="38" cy="52" r="4.4" fill="' + INK + '"/><circle cx="62" cy="52" r="4.4" fill="' + INK + '"/><circle cx="36.8" cy="53.4" r="1.4" fill="#fff"/><circle cx="60.8" cy="53.4" r="1.4" fill="#fff"/>' +
          stroke('M31.5 44.8L43 42', INK, 2.4) + stroke('M68.5 44.8L57 42', INK, 2.4) : m === 2 ? '<circle cx="38" cy="50" r="5" fill="' + INK + '"/><circle cx="36.4" cy="48.2" r="1.7" fill="#fff"/>' + eye(62, 51, 1, true) :
        '<circle cx="38" cy="50" r="' + (m === 3 ? 6 : 5) + '" fill="' + INK + '"/><circle cx="62" cy="50" r="' + (m === 3 ? 6 : 5) + '" fill="' + INK + '"/><circle cx="36.4" cy="48.2" r="1.7" fill="#fff"/><circle cx="60.4" cy="48.2" r="1.7" fill="#fff"/>') +
      '<path d="M45.8 56h8.4l-4.2 7z" fill="#f2a33a"/>'],
    ['사자', (m) => '<circle cx="50" cy="54" r="36" fill="#c9752a"/>' + mirror('<circle cx="31" cy="33" r="7.5" fill="#f8cf7c"/>') + '<circle cx="50" cy="56" r="24.5" fill="#f8cf7c"/>' +
      '<ellipse cx="50" cy="65" rx="10.5" ry="8" fill="#fff4e0"/><path d="M46.8 60.5h6.4l-3.2 3.6z" fill="#7a4a2a"/>' + feat(m, 10, 52, 66.5, { cheekDx: 8 })],
    ['생쥐', (m) => mirror('<circle cx="27" cy="35" r="15" fill="#c3c9d3"/><circle cx="27" cy="35" r="9" fill="#ffc2cf"/>') + '<circle cx="50" cy="58" r="25" fill="#c3c9d3"/>' +
      mirror('<path d="M37 64l-12-2M37 67l-12 2" stroke="#8b93a3" stroke-width="1.4" stroke-linecap="round"/>') + '<circle cx="50" cy="63" r="2.7" fill="#f27a8f"/>' + feat(m, 10, 55, 67.5, { cheekDx: 6 })],
    ['젖소', (m) => mirror('<path d="M33.5 31q-6.5-4-5.5-11.5q5.5 2 9.5 8.5z" fill="#f1e3c6"/><ellipse cx="20" cy="46" rx="9" ry="5.5" fill="#fff" transform="rotate(-22 20 46)"/>') +
      '<ellipse cx="50" cy="52" rx="27" ry="26" fill="#fff"/><path d="M29.5 35C35 26 46 25.5 48.5 30 50.5 36 45 42.5 37 42.5 32 42.5 27.5 39 29.5 35Z" fill="#3d4251"/>' +
      '<ellipse cx="50" cy="68" rx="17.5" ry="11.5" fill="#ffc2cf"/><ellipse cx="44" cy="66" rx="2" ry="2.6" fill="#d9798d"/><ellipse cx="56" cy="66" rx="2" ry="2.6" fill="#d9798d"/>' +
      feat(m, 12, 51, 71.5, { noCheeks: true })],
    ['햄스터', (m) => mirror('<circle cx="30" cy="33" r="8.5" fill="#e9b777"/><circle cx="30" cy="33" r="4.2" fill="#ffc2cf"/>') + '<ellipse cx="50" cy="57" rx="30" ry="26" fill="#f6cf95"/>' +
      mirror('<ellipse cx="36" cy="66" rx="13" ry="10.5" fill="#fffaf0"/>') + '<circle cx="50" cy="61" r="2.3" fill="#f27a8f"/>' + feat(m, 11, 53, 64.5, { cheekDx: 9, cheekDy: 12 })],
    ['로봇', (m) => '<path d="M50 31V20" stroke="#6b7a90" stroke-width="3" stroke-linecap="round"/><circle cx="50" cy="17" r="4.5" fill="#ff6b6b"/>' + mirror('<rect x="15.5" y="49" width="9" height="15" rx="3" fill="#6b7a90"/>') +
      '<rect x="24" y="30" width="52" height="47" rx="12" fill="#a9bdd2"/><rect x="30.5" y="39" width="39" height="19" rx="9.5" fill="' + INK + '"/>' +
      eye(41, 48.5, m, false, '#5cf2e0').replace(/fill="#fff"/g, 'fill="#eafffb"') + eye(59, 48.5, m, true, '#5cf2e0').replace(/fill="#fff"/g, 'fill="#eafffb"') + mouth(65, m, 50, '#5a6a80')],
    ['유령', (m) => '<path d="M24 84V50C24 33 36 22 50 22S76 33 76 50V84L67.3 77 58.7 84 50 77 41.3 84 32.7 77Z" fill="#fff"/>' + feat(m, 10, 49, 60)],
    ['별', (m) => '<path d="M50 15L60.6 37.6 85.5 40.8 67.2 58 71.9 82.6 50 70.6 28.1 82.6 32.8 58 14.5 40.8 39.4 37.6Z" fill="#ffd24d" stroke="#ffd24d" stroke-width="7" stroke-linejoin="round"/>' + feat(m, 8.5, 49, 57.5, { cheekDx: 6, cheekDy: 6 })],
    ['구름', (m) => '<circle cx="34" cy="59" r="16" fill="#fff"/><circle cx="53" cy="49" r="21" fill="#fff"/><circle cx="70" cy="61" r="14" fill="#fff"/><rect x="34" y="57" width="36" height="18" fill="#fff"/>' + feat(m, 9, 56, 64.5, { cheekDx: 6, cheekDy: 6 })],
    ['식빵', (m) => '<path d="M24 41C18 28 30 20 38 24 44 18 56 18 62 24 70 20 82 28 76 41V78Q76 84 70 84H30Q24 84 24 78Z" fill="#d79b5b"/><path d="M30.5 42.5C27 34 34 28.5 40 31.5 45 26.5 55 26.5 60 31.5 66 28.5 73 34 69.5 42.5V74.5Q69.5 77.5 66.5 77.5H33.5Q30.5 77.5 30.5 74.5Z" fill="#fce8c3"/>' +
      feat(m, 10, 54, 63)],
    ['쿠키', (m) => '<circle cx="50" cy="54" r="30" fill="#e2a865"/><circle cx="35" cy="39" r="3.6" fill="#6b4226"/><circle cx="62" cy="36" r="3" fill="#6b4226"/><circle cx="72" cy="57" r="3.5" fill="#6b4226"/><circle cx="30" cy="63" r="3" fill="#6b4226"/><circle cx="57" cy="76" r="3.3" fill="#6b4226"/><circle cx="43" cy="73" r="2.6" fill="#6b4226"/>' +
      feat(m, 10, 52, 61)],
    ['버섯', (m) => '<path d="M33 56H67V77Q67 87 57 87H43Q33 87 33 77Z" fill="#fff3dc"/><path d="M14 52C14 30 30 18 50 18S86 30 86 52Q86 59 78 59H22Q14 59 14 52Z" fill="#f0624d"/>' +
      '<circle cx="34" cy="35" r="6" fill="#fff"/><circle cx="58" cy="29" r="5" fill="#fff"/><circle cx="71" cy="45" r="5.5" fill="#fff"/><circle cx="47" cy="47" r="4" fill="#fff"/>' + feat(m, 8, 69, 76, { cheekDx: 5, cheekDy: 5 })],
    ['선인장', (m) => '<path d="M36 58H27Q20.5 58 20.5 51.5V45M64 50H73Q79.5 50 79.5 43.5V38" fill="none" stroke="#5fb36a" stroke-width="9" stroke-linecap="round"/><path d="M35 79H65L62.5 92H37.5Z" fill="#d9825b"/>' +
      '<rect x="36" y="21" width="28" height="60" rx="14" fill="#6fc27a"/><circle cx="50" cy="20" r="5.5" fill="#ff8fb3"/><circle cx="50" cy="20" r="2.2" fill="#ffd24d"/>' + feat(m, 7, 45, 53.5, { cheekDx: 4, cheekDy: 6 })],
    ['사과', (m) => '<path d="M50 28q1-9 7-12" fill="none" stroke="#7a4a2a" stroke-width="3.2" stroke-linecap="round"/><path d="M56 19q10-7 16 1q-9 7-16-1z" fill="#6fc27a"/>' +
      '<path d="M50 30C40 22 20 28 20 50 20 70 34 86 44 86 47 86 48 84 50 84S53 86 56 86C66 86 80 70 80 50 80 28 60 22 50 30Z" fill="#f25f5c"/><ellipse cx="33" cy="42" rx="3.6" ry="7" fill="#fff" opacity=".35" transform="rotate(24 33 42)"/>' +
      feat(m, 11, 54, 64, { blush: '#ffd0c7' })],
    ['아보카도', (m) => '<path d="M50 13C38 13 34 30 30 44 26 58 24 66 24 70 24 82 36 90 50 90S76 82 76 70C76 66 74 58 70 44 66 30 62 13 50 13Z" fill="#5a8f3d"/><path d="M50 20C42 20 39 33 36 46 33 58 31 65 31 70 31 78 39 84 50 84S69 78 69 70C69 65 67 58 64 46 61 33 58 20 50 20Z" fill="#dbe98d"/>' +
      '<circle cx="50" cy="68" r="11" fill="#a8683c"/><ellipse cx="46.5" cy="64.5" rx="2.6" ry="3.6" fill="#c98a5c" transform="rotate(30 46.5 64.5)"/>' + feat(m, 7, 41, 49, { cheekDx: 4.5, cheekDy: 5.5 })],
    ['커피잔', (m) => '<path d="M42 24q-4-5 0-10M55 24q-4-5 0-10" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" opacity=".9"/><path d="M72 48h5a10 10 0 010 20h-7" fill="none" stroke="#f1ebe0" stroke-width="6"/>' +
      '<path d="M24 34H74V62C74 76 64 85 49 85S24 76 24 62Z" fill="#fffaf2"/><ellipse cx="49" cy="35" rx="25" ry="5.2" fill="#8a5a3c"/>' + '<g transform="translate(-1 0)">' + feat(m, 9, 56, 64.5) + '</g>'],
    ['행성', (m) => '<g transform="rotate(-18 50 56)"><ellipse cx="50" cy="56" rx="43" ry="13" fill="none" stroke="#ffd24d" stroke-width="5"/></g><circle cx="50" cy="55" r="26" fill="#8c9eff"/><circle cx="36" cy="42" r="4" fill="#a9b6ff"/><circle cx="64" cy="70" r="3" fill="#a9b6ff"/>' +
      feat(m, 9, 50, 57.5) + '<g transform="rotate(-18 50 56)"><path d="M7 56A43 13 0 0093 56" fill="none" stroke="#ffd24d" stroke-width="5" stroke-linecap="round"/></g>'],
    ['아이스크림', (m) => '<path d="M35 57L50 93 65 57Z" fill="#e0a45e"/><path d="M40 69l14 6M45 81l10-5M60 69l-14 6" stroke="#c98b45" stroke-width="1.6" stroke-linecap="round"/>' +
      '<ellipse cx="50" cy="57" rx="23" ry="7" fill="#ff9fb8"/><circle cx="50" cy="42" r="24" fill="#ffb8cb"/><path d="M50 19q1-5 5-7" fill="none" stroke="#7a4a2a" stroke-width="2" stroke-linecap="round"/><circle cx="50" cy="19" r="5" fill="#f25f5c"/>' +
      '<rect x="32" y="30" width="6" height="2.6" rx="1.3" fill="#5cc8f2" transform="rotate(-30 35 31)"/><rect x="63" y="29" width="6" height="2.6" rx="1.3" fill="#ffd24d" transform="rotate(25 66 30)"/><rect x="66" y="47" width="6" height="2.6" rx="1.3" fill="#8c9eff" transform="rotate(-60 69 48)"/>' +
      feat(m, 9, 41, 49.5, { blush: '#ff7d9c' })],
    ['계란프라이', (m) => '<path d="M50 19C66 17 84 30 84 50 84 64 78 70 80 78 72 91 56 84 48 86 34 88 20 85 18 68 16 58 22 52 20 42 18 28 34 21 50 19Z" fill="#fff"/><circle cx="50" cy="52" r="20.5" fill="#ffc83d"/><ellipse cx="41" cy="41" rx="3" ry="5" fill="#fff" opacity=".5" transform="rotate(35 41 41)"/>' +
      feat(m, 8, 50, 58.5, { cheekDx: 5.5, cheekDy: 6, blush: '#ff9a6b' })],
  ];
  const ADJECTIVES = ['용감한', '졸린', '신난', '수줍은', '배고픈', '씩씩한', '느긋한', '엉뚱한', '반짝이는', '포근한', '날쌘', '똑똑한', '명랑한', '조용한', '호기심 많은', '든든한', '상냥한', '장난꾸러기', '부지런한', '행복한', '꼼꼼한', '유쾌한', '차분한', '다정한'];

  // ----- 표정에 딸린 작은 표시: 아쉬움의 땀방울 하나, 환호의 반짝임 두 개 -----
  // 땀방울은 오른쪽 관자놀이에 맺힌다. 캐릭터마다 귀·뿔·무늬의 자리가 달라서 자리를 하나씩 정해 둔다(CHARACTERS와 같은 순서).
  const DROPS = [
    [72.5, 46.5], [68.5, 33.5], [74.5, 48], [71, 49.5], [73, 46], [76, 45.5], [75, 52.5], [70.5, 39.5],
    [71.5, 43], [58.5, 36.5], [74, 44.5], [73.5, 47.5], [71, 39], [78.5, 47], [68.5, 47], [57, 40.5],
    [72, 41.5], [73.5, 46.5], [81.5, 40], [70.5, 38.5], [69.5, 45.5], [71.5, 46], [66.5, 43], [71.5, 44],
    [70.5, 66.5], [69, 36], [72.5, 43.5], [70.5, 31.5], [66.5, 46], [71, 37.5], [73, 39.5], [70.5, 38.5],
  ];
  // 반짝임은 머리 왼쪽 위 빈자리에서 바깥으로 퍼지고, 오른쪽은 좌우 대칭이다. 귀가 그 자리를 차지한 캐릭터만 따로 정한다.
  const SPARK = [17.5, 34];
  const SPARKS = { 5: [16, 39], 9: [36, 22], 15: [39.5, 23] };
  function drop(x, y) {
    return `<path d="M${f(x)} ${f(y - 5.2)}C${f(x + 1.6)} ${f(y - 2.2)} ${f(x + 3.7)} ${f(y - 0.4)} ${f(x + 3.7)} ${f(y + 1.9)}A3.7 3.7 0 01${f(x - 3.7)} ${f(y + 1.9)}C${f(x - 3.7)} ${f(y - 0.4)} ${f(x - 1.6)} ${f(y - 2.2)} ${f(x)} ${f(y - 5.2)}Z" fill="#58b9f0"/>` +
      `<ellipse cx="${f(x - 1.3)}" cy="${f(y + 1.7)}" rx="0.9" ry="1.5" fill="#fff" opacity=".8"/>`;
  }
  // (x, y)에서 머리 가운데(50,55)의 반대쪽으로 퍼지는 짧은 선 세 개. 서로 닿지 않게 떼어 그린다.
  // 원판 위에서는 잉크색, 배경 없이 설 때는 놓인 자리의 글자색(어두운 무대에서는 밝은 색)을 따른다.
  function spark(x, y, color) {
    const base = Math.atan2(y - 55, x - 50);
    let d = '';
    [[-0.6, 4.4, 7.4], [0, 3.8, 8.2], [0.6, 4.4, 7.4]].forEach(([da, r1, r2]) => {
      const cos = Math.cos(base + da), sin = Math.sin(base + da);
      d += `M${f(x + cos * r1)} ${f(y + sin * r1)}L${f(x + cos * r2)} ${f(y + sin * r2)}`;
    });
    return stroke(d, color, 2.2);
  }
  function accents(k, m, bare) {
    if (m === 5) return drop(DROPS[k][0], DROPS[k][1]);
    if (m === 6) {
      const p = SPARKS[k] || SPARK;
      const c = bare ? 'currentColor' : INK;
      return spark(p[0], p[1], c) + spark(100 - p[0], p[1], c);
    }
    return '';
  }

  const MOODS = 7;
  const JOIN_MOODS = 4; // 입장할 때 무작위로 뽑는 표정은 0~3
  const MOOD_NAMES = ['기본', '웃는 눈', '윙크', '반짝', '놀람', '아쉬움', '환호'];
  const rnd = (n) => {
    const a = new Uint32Array(1);
    (g.crypto || g.msCrypto).getRandomValues(a);
    return a[0] % n;
  };
  function parse(code) {
    const m = /^(\d{1,2})-(\d)-(\d)$/.exec(String(code || ''));
    if (!m) return [0, 7, 0];
    return [Number(m[1]) % CHARACTERS.length, Number(m[2]) % BGS.length, Number(m[3]) % MOODS];
  }
  // 캐릭터 그림(SVG 문자열). opts.bare를 주면 배경 사각형 없이 캐릭터만 그린다(장면·시상대·진행자처럼 홀로 서는 자리).
  function markup(code, opts) {
    const [k, b, m] = parse(code);
    const bare = !!(opts && opts.bare);
    return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${bare ? '' : `<rect width="100" height="100" fill="${BGS[b]}"/>`}${CHARACTERS[k][1](m)}${accents(k, m, bare)}</svg>`;
  }
  // 캐릭터의 배경색(원판 색). 참가자 화면에서 장면의 바탕색으로도 쓴다.
  const bg = (code) => BGS[parse(code)[1]];
  // 같은 캐릭터·배경에 표정만 바꾼 코드
  function withMood(code, mood) {
    const [k, b] = parse(code);
    return `${k}-${b}-${((Number(mood) % MOODS) + MOODS) % MOODS}`;
  }
  // 캐릭터 요소 하나. 그림은 이 파일의 상수로만 만들어지므로 innerHTML을 써도 안전하다.
  //  el(code, cls)               → <span class="ava">  자기 색 원판 위의 얼굴 (목록·무리)
  //  el(code, cls, {bare:true})  → <span class="face"> 배경 없이 홀로 서는 캐릭터 (= face(code, cls))
  function el(code, cls, opts) {
    const bare = !!(opts && opts.bare);
    const span = document.createElement('span');
    span.className = (bare ? 'face' : 'ava') + (cls ? ' ' + cls : '');
    span.innerHTML = markup(code, { bare });
    span.dataset.code = String(code || '');
    if (!bare) span.style.backgroundColor = bg(code);
    return span;
  }
  const face = (code, cls) => el(code, cls, { bare: true });
  // not = 지금 얼굴: 다시 뽑았는데 같은 캐릭터가 나오면 눌리지 않은 것처럼 보인다
  const random = (not) => {
    const now = not ? parse(not)[0] : -1;
    const k = now < 0 ? rnd(CHARACTERS.length) : (now + 1 + rnd(CHARACTERS.length - 1)) % CHARACTERS.length;
    return `${k}-${rnd(BGS.length)}-${rnd(JOIN_MOODS)}`;
  };
  const kindName = (code) => CHARACTERS[parse(code)[0]][0];
  const nickname = (code) => `${ADJECTIVES[rnd(ADJECTIVES.length)]} ${kindName(code)}`;

  g.Avatars = { el, face, markup, bg, withMood, parse, random, kindName, nickname, count: CHARACTERS.length, bgs: BGS.length, moods: MOODS, joinMoods: JOIN_MOODS, moodNames: MOOD_NAMES };
})(window);
