'use strict';
/**
 * Uploads a few generated sample webtoons through the admin API so the site can be tried out.
 *   docker compose exec webtoon-contest npm run seed:demo
 * Skips when entries already exist (use --force to add them anyway).
 * The art is abstract shapes only (no text), generated on the fly.
 */
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const PORT = process.env.PORT || 38090;
const BASE = process.env.BASE_URL || `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const FORCE = process.argv.includes('--force');

const W = 800;

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function face(cx, cy, r, skin, hair, mood) {
  const eyeY = cy - r * 0.05;
  const mouth =
    mood === 'happy'
      ? `<path d="M${cx - r * 0.3} ${cy + r * 0.3} Q${cx} ${cy + r * 0.6} ${cx + r * 0.3} ${cy + r * 0.3}" stroke="#1d1d1f" stroke-width="${r * 0.08}" fill="none" stroke-linecap="round"/>`
      : mood === 'shock'
        ? `<ellipse cx="${cx}" cy="${cy + r * 0.4}" rx="${r * 0.14}" ry="${r * 0.2}" fill="#1d1d1f"/>`
        : `<path d="M${cx - r * 0.25} ${cy + r * 0.42} L${cx + r * 0.25} ${cy + r * 0.42}" stroke="#1d1d1f" stroke-width="${r * 0.08}" stroke-linecap="round"/>`;
  return `
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="${skin}"/>
    <path d="M${cx - r} ${cy - r * 0.1} Q${cx - r} ${cy - r * 1.25} ${cx} ${cy - r * 1.1} Q${cx + r} ${cy - r * 1.25} ${cx + r} ${cy - r * 0.1} Q${cx + r * 0.4} ${cy - r * 0.7} ${cx - r} ${cy - r * 0.1}Z" fill="${hair}"/>
    <circle cx="${cx - r * 0.35}" cy="${eyeY}" r="${r * (mood === 'shock' ? 0.13 : 0.09)}" fill="#1d1d1f"/>
    <circle cx="${cx + r * 0.35}" cy="${eyeY}" r="${r * (mood === 'shock' ? 0.13 : 0.09)}" fill="#1d1d1f"/>
    ${mouth}`;
}

function person(cx, baseY, scale, c, mood) {
  const r = 46 * scale;
  return `
    <rect x="${cx - r * 1.1}" y="${baseY - r * 2.6}" width="${r * 2.2}" height="${r * 2.8}" rx="${r * 0.9}" fill="${c.shirt}"/>
    ${face(cx, baseY - r * 3.3, r, c.skin, c.hair, mood)}`;
}

function bubble(x, y, w, h, tailX, tailY, dots) {
  const d = [];
  for (let i = 0; i < dots; i++) d.push(`<circle cx="${x + w / 2 + (i - (dots - 1) / 2) * 26}" cy="${y + h / 2}" r="7" fill="#1d1d1f"/>`);
  return `
    <path d="M${x + w * 0.4} ${y + h * 0.9} L${tailX} ${tailY} L${x + w * 0.6} ${y + h * 0.85}Z" fill="#fff" stroke="#1d1d1f" stroke-width="4" stroke-linejoin="round"/>
    <ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" fill="#fff" stroke="#1d1d1f" stroke-width="4"/>
    <ellipse cx="${x + w / 2}" cy="${y + h / 2 + 6}" rx="${w / 2 - 10}" ry="${h / 2 - 8}" fill="#fff"/>
    ${d.join('')}`;
}

function scene(kind, w, h, c, r) {
  const ground = h * 0.78;
  switch (kind) {
    case 'sky': {
      const gid = `g${c.id}${Math.floor(r() * 1e9)}`;
      return `
        <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.sky2}"/><stop offset="1" stop-color="${c.sky1}"/></linearGradient></defs>
        <rect width="${w}" height="${h}" fill="url(#${gid})"/>
        <circle cx="${w * (0.2 + r() * 0.6)}" cy="${h * 0.28}" r="${40 + r() * 30}" fill="${c.sun}"/>
        <path d="M0 ${h * 0.7} Q${w * 0.25} ${h * 0.5} ${w * 0.5} ${h * 0.68} T${w} ${h * 0.62} V${h} H0Z" fill="${c.hill1}"/>
        <path d="M0 ${h * 0.82} Q${w * 0.3} ${h * 0.68} ${w * 0.65} ${h * 0.8} T${w} ${h * 0.76} V${h} H0Z" fill="${c.hill2}"/>
        ${person(w * 0.68, h * 0.98, 0.9, c, 'happy')}`;
    }
    case 'room':
      return `
        <rect width="${w}" height="${h}" fill="${c.wall}"/>
        <rect x="${w * 0.08}" y="${h * 0.12}" width="${w * 0.32}" height="${h * 0.38}" rx="6" fill="${c.sky2}" stroke="#fff" stroke-width="10"/>
        <line x1="${w * 0.24}" y1="${h * 0.12}" x2="${w * 0.24}" y2="${h * 0.5}" stroke="#fff" stroke-width="8"/>
        <rect x="0" y="${ground}" width="${w}" height="${h - ground}" fill="${c.floor}"/>
        <rect x="${w * 0.45}" y="${ground - 90}" width="${w * 0.45}" height="22" rx="4" fill="${c.desk}"/>
        <rect x="${w * 0.58}" y="${ground - 170}" width="120" height="80" rx="8" fill="#2a2a2c"/>
        ${person(w * 0.3, h * 0.99, 0.95, c, r() > 0.5 ? 'flat' : 'happy')}`;
    case 'closeup':
      return `
        <rect width="${w}" height="${h}" fill="${c.accent}"/>
        ${Array.from({ length: 14 }, (_, i) => `<path d="M${w / 2} ${h / 2} L${w / 2 + Math.cos(i * 0.45) * w} ${h / 2 + Math.sin(i * 0.45) * w} L${w / 2 + Math.cos(i * 0.45 + 0.12) * w} ${h / 2 + Math.sin(i * 0.45 + 0.12) * w}Z" fill="#fff" opacity="0.25"/>`).join('')}
        ${face(w / 2, h * 0.56, Math.min(w, h) * 0.3, c.skin, c.hair, 'shock')}`;
    case 'night':
      return `
        <rect width="${w}" height="${h}" fill="#1b1f3a"/>
        ${Array.from({ length: 40 }, () => `<circle cx="${r() * w}" cy="${r() * h * 0.6}" r="${1 + r() * 2.5}" fill="#fff" opacity="${0.4 + r() * 0.6}"/>`).join('')}
        <circle cx="${w * 0.78}" cy="${h * 0.22}" r="42" fill="#f5f0d6"/><circle cx="${w * 0.75}" cy="${h * 0.2}" r="40" fill="#1b1f3a"/>
        ${Array.from({ length: 6 }, (_, i) => `<rect x="${i * w / 6}" y="${h * (0.45 + r() * 0.2)}" width="${w / 6 - 6}" height="${h}" fill="#2a2f55"/>`).join('')}
        ${Array.from({ length: 18 }, () => `<rect x="${r() * w}" y="${h * (0.55 + r() * 0.35)}" width="12" height="16" fill="#ffd66b" opacity="0.85"/>`).join('')}`;
    default: // talk
      return `
        <rect width="${w}" height="${h}" fill="${c.wall}"/>
        <rect x="0" y="${ground}" width="${w}" height="${h - ground}" fill="${c.floor}"/>
        ${person(w * 0.25, h * 0.99, 0.85, c, 'flat')}
        ${person(w * 0.75, h * 0.99, 0.85, { ...c, shirt: c.shirt2, hair: c.hair2 }, 'happy')}
        ${bubble(w * 0.08, h * 0.08, w * 0.36, h * 0.2, w * 0.24, h * 0.36, 3)}
        ${bubble(w * 0.56, h * 0.14, w * 0.34, h * 0.18, w * 0.72, h * 0.4, 2)}`;
  }
}

function page(c, seed) {
  const r = rng(seed);
  const kinds = ['sky', 'room', 'talk', 'closeup', 'night', 'talk'];
  const n = 2 + Math.floor(r() * 2);
  const heights = Array.from({ length: n }, () => 360 + Math.floor(r() * 260));
  const gap = 70;
  const total = heights.reduce((a, b) => a + b, 0) + gap * (n + 1);
  let y = gap;
  const panels = heights.map((ph) => {
    const pw = W - 80;
    const svg = `<g transform="translate(40 ${y})"><clipPath id="c${y}"><rect width="${pw}" height="${ph}" rx="4"/></clipPath><g clip-path="url(#c${y})">${scene(kinds[Math.floor(r() * kinds.length)], pw, ph, c, r)}</g><rect width="${pw}" height="${ph}" rx="4" fill="none" stroke="#1d1d1f" stroke-width="5"/></g>`;
    y += ph + gap;
    return svg;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${total}" viewBox="0 0 ${W} ${total}"><rect width="${W}" height="${total}" fill="#ffffff"/>${panels.join('')}</svg>`;
}

function cover(c) {
  const w = 900;
  const h = 1200;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" fill="${c.accent}"/>
    <circle cx="${w * 0.5}" cy="${h * 0.42}" r="${w * 0.36}" fill="${c.sun}" opacity="0.9"/>
    <path d="M0 ${h * 0.72} Q${w * 0.3} ${h * 0.6} ${w * 0.6} ${h * 0.72} T${w} ${h * 0.68} V${h} H0Z" fill="${c.hill1}"/>
    ${person(w * 0.5, h * 0.98, 2.2, c, 'happy')}
  </svg>`;
}

const DEMOS = [
  {
    title: '야근 요정',
    author: '개발팀 김하늘',
    description: '모두가 퇴근한 사무실, 밤 11시가 되면 모니터 뒤에서 작은 요정이 나타난다. 버그를 고쳐 주는 대신 간식을 요구하는데…',
    pages: 6,
    withCover: true,
    c: { id: 1, sky1: '#cfe3ff', sky2: '#9cc4f5', sun: '#ffd66b', hill1: '#8fc79a', hill2: '#5fa872', wall: '#eef1f6', floor: '#c9b79c', desk: '#8a6e4b', skin: '#ffd9b8', hair: '#3b2a20', hair2: '#9b5b2f', shirt: '#4a6fa5', shirt2: '#d9534f', accent: '#5b7fd1' },
  },
  {
    title: '월요일의 고양이',
    author: '디자인팀 박서연',
    description: '출근길마다 마주치는 회색 고양이. 오늘따라 나를 따라 사무실까지 들어와 버렸다.',
    pages: 5,
    withCover: false,
    c: { id: 2, sky1: '#ffe4d1', sky2: '#ffc3a0', sun: '#ff9f68', hill1: '#d4a5a5', hill2: '#b07d7d', wall: '#fbf3ea', floor: '#d8c3a5', desk: '#7a5c45', skin: '#f6d2b5', hair: '#6b4f3a', hair2: '#1d1d1f', shirt: '#7aa37a', shirt2: '#e0a458', accent: '#f08a5d' },
  },
  {
    title: '회의실 B의 비밀',
    author: '영업팀 이준호',
    description: '예약하지 않았는데 항상 사용 중인 회의실 B. 문틈으로 들려오는 웃음소리의 정체를 밝혀라.',
    pages: 7,
    withCover: true,
    c: { id: 3, sky1: '#d9f2ef', sky2: '#a6dcd5', sun: '#fff3b0', hill1: '#6fb7a8', hill2: '#3d8c7d', wall: '#e8eef0', floor: '#9fb3b8', desk: '#4d5d63', skin: '#ffdcc2', hair: '#2b2b2b', hair2: '#7a4b2a', shirt: '#2f4858', shirt2: '#c06c84', accent: '#33658a' },
  },
  {
    title: '점심 메뉴 대작전',
    author: '인사팀 최유나',
    description: '매일 11시 58분, 팀 채팅방에서 벌어지는 치열한 점심 메뉴 토론. 오늘의 승자는?',
    pages: 5,
    withCover: false,
    c: { id: 4, sky1: '#fff6cc', sky2: '#ffe28a', sun: '#ffb703', hill1: '#9bc53d', hill2: '#5c8001', wall: '#fffaf0', floor: '#e9c46a', desk: '#a1683a', skin: '#ffd6b0', hair: '#5a3825', hair2: '#d88c51', shirt: '#e76f51', shirt2: '#2a9d8f', accent: '#f4a261' },
  },
];

async function main() {
  let password = (process.env.ADMIN_PASSWORD || '').trim();
  if (!password) {
    const f = path.join(DATA_DIR, 'admin-password.txt');
    if (fs.existsSync(f)) password = fs.readFileSync(f, 'utf8').trim();
  }
  if (!password) throw new Error('관리자 비밀번호를 찾을 수 없습니다. ADMIN_PASSWORD 환경변수를 지정해 주세요.');

  const login = await fetch(`${BASE}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!login.ok) throw new Error(`관리자 로그인 실패 (${login.status})`);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const headers = { cookie, 'x-requested-with': 'webtoon-contest' };

  const overview = await (await fetch(`${BASE}/api/admin/overview`, { headers })).json();
  if (overview.entries.length && !FORCE) {
    console.log(`이미 작품 ${overview.entries.length}편이 있어 샘플을 추가하지 않았습니다. (추가하려면 --force)`);
    return;
  }

  for (const d of DEMOS) {
    const fd = new FormData();
    fd.append('title', d.title);
    fd.append('author', d.author);
    fd.append('description', d.description);
    for (let i = 0; i < d.pages; i++) {
      const buf = await sharp(Buffer.from(page(d.c, d.c.id * 100 + i))).jpeg({ quality: 86 }).toBuffer();
      fd.append('pages', new Blob([buf], { type: 'image/jpeg' }), `${String(i + 1).padStart(2, '0')}.jpg`);
    }
    if (d.withCover) {
      const buf = await sharp(Buffer.from(cover(d.c))).jpeg({ quality: 86 }).toBuffer();
      fd.append('cover', new Blob([buf], { type: 'image/jpeg' }), 'cover.jpg');
    }
    const res = await fetch(`${BASE}/api/admin/entries`, { method: 'POST', headers, body: fd });
    const body = await res.json();
    if (!res.ok) throw new Error(`${d.title}: ${body.message}`);
    console.log(`등록: ${d.title} (id ${body.id})`);
  }
  console.log('샘플 작품 등록 완료. 관리자 화면에서 언제든 삭제할 수 있습니다.');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
