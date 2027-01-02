'use strict';
// 서버 본체: 화면 파일 제공, HTTP API, 참가자 WebSocket.
// 저장에 쓰는 node:sqlite가 22.13부터 들어 있다. 낮은 버전에서는 영어 오류만 나오고 꺼지므로 먼저 알려 준다
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`Node.js 22.13 이상이 필요해요. 지금 설치된 것은 ${process.versions.node} 이에요.`);
  process.exit(1);
}
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { WebSocketServer } = require('ws');
const { rid, sha, cleanText, HttpError, bad, RateLimiter } = require('./util');
const dbOpen = require('./db').open;
const createAuth = require('./auth');
const { Manager, cleanSettings } = require('./live');
const T = require('./types');
const { rawCsv, summaryCsv, resultXlsx } = require('./export');
const { runMaintenance, DEFAULT_RETENTION_DAYS } = require('./maintenance');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PAGES = new Set(['login', 'signup', 'app', 'edit', 'present', 'results', 'remote', 'admin', 'check', 'play']);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2' };
// 글자로 된 파일만 압축해서 보낸다. 글꼴(woff2)과 그림은 이미 압축돼 있어 그대로 보낸다.
// 한 번 압축한 결과는 파일 수정 시각·크기를 열쇠로 메모리에 두고 다시 쓴다(lineseed.css 95KB → brotli 약 8KB).
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.svg', '.json', '.txt']);
const COMPRESS_MIN = 1024;
const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
const zipCache = new Map(); // "경로|방식" → { tag, buf(Promise) }
function pickEncoding(header) {
  const q = {};
  for (const part of String(header || '').toLowerCase().split(',')) {
    const [name, ...params] = part.trim().split(';');
    if (!name) continue;
    const qp = params.map((x) => x.trim()).find((x) => x.startsWith('q='));
    q[name.trim()] = qp ? Number(qp.slice(2)) : 1;
  }
  const ok = (name) => (q[name] !== undefined ? q[name] > 0 : q['*'] !== undefined && q['*'] > 0);
  if (ok('br')) return 'br';
  if (ok('gzip')) return 'gzip';
  return null;
}
function compressed(file, tag, enc, raw) {
  const key = file + '|' + enc;
  const hit = zipCache.get(key);
  if (hit && hit.tag === tag) return hit.buf;
  const buf = enc === 'br'
    ? brotli(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } })
    : gzip(raw, { level: 9 });
  zipCache.set(key, { tag, buf });
  buf.catch(() => zipCache.delete(key));
  return buf;
}
const IMAGE_TYPES = {
  'image/png': (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/jpeg': (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/gif': (b) => b.length > 6 && b.subarray(0, 3).toString('latin1') === 'GIF',
  'image/webp': (b) => b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
};
const MAX_PRESENTATIONS = 200;

function createApp(opts = {}) {
  const env = opts.env || process.env;
  const dataDir = opts.dataDir || env.DATA_DIR || path.join(__dirname, '..', 'data');
  if (!opts.memory) fs.mkdirSync(dataDir, { recursive: true });
  const db = dbOpen(opts.memory ? ':memory:' : path.join(dataDir, 'livepoll.db'));
  const auth = createAuth(db);
  const mgr = new Manager(db, { quizReadyMs: opts.quizReadyMs !== undefined ? opts.quizReadyMs : Number(env.QUIZ_READY_MS || NaN) });
  const trustProxy = env.TRUST_PROXY === '1';
  const log = opts.quiet ? () => {} : (m) => console.log(`[${new Date().toISOString()}] ${m}`);

  const admin = auth.bootstrapAdmin(env);
  if (admin && !opts.quiet) {
    console.log('==============================================');
    console.log(' 관리자 계정을 만들었어요.');
    console.log(`   아이디: ${admin.login}`);
    if (admin.generated) console.log(`   비밀번호: ${admin.password}  (지금만 보여요. 로그인한 뒤 바꿔 주세요)`);
    console.log('==============================================');
  }

  // 주소 하나에서 많은 참가자가 들어올 수 있으므로(회사·통신사 공유 주소) 주소 기준 한도는 넉넉하게 둔다.
  // 틀린 코드는 "서로 다른 코드"의 수만 센다. 사무실에서는 모두가 한 주소를 쓰므로, 지난주 코드를 함께 누른 백 명 때문에
  // 오늘 코드까지 막히면 안 된다. 코드를 하나씩 바꿔 가며 찍어 보는 것은 그대로 막힌다.
  const wrongCode = new RateLimiter(100, 5 * 60 * 1000);
  const wrongSeen = new RateLimiter(1, 5 * 60 * 1000); // 주소+코드마다 처음 한 번만
  const WRONG_LIMIT = '지금은 코드를 확인할 수 없어요. 큰 화면의 QR을 찍어 주세요.';
  const countWrong = (ip, code) => {
    if (!/^\d{6}$/.test(String(code))) return true; // 여섯 자리가 아니면 어떤 코드와도 맞을 수 없다
    if (!wrongCode.peek(ip)) return false;
    return !wrongSeen.hit(`${ip}:${code}`) || wrongCode.hit(ip);
  };
  const playLimiter = new RateLimiter(240, 60 * 1000); // 기기 토큰당
  const authLimiter = new RateLimiter(60, 60 * 1000); // 로그인·가입 요청, 주소당
  const pairLimiter = new RateLimiter(20, 60 * 1000); // 리모컨 연결 요청, 주소당
  // 한 주소에서 새로 참가할 수 있는 기기 수(10분당). 가짜 참가자로 자리를 채우는 것을 막는다.
  const joinLimiter = new RateLimiter(Number(env.JOIN_PER_IP) || 1000, 10 * 60 * 1000);
  const joinSession = (s, token, ip) => {
    if (typeof token === 'string' && !s.byToken.has(sha(token)) && !joinLimiter.hit(ip)) throw new HttpError(429, '이 네트워크에서 들어온 기기가 너무 많아요. 잠시 뒤에 다시 해 주세요.');
    return s.join(token);
  };

  const ipOf = (req) => {
    if (trustProxy && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
    return req.socket.remoteAddress || '';
  };
  const isHttps = (req) => (trustProxy && req.headers['x-forwarded-proto'] === 'https') || !!req.socket.encrypted;
  const sameOrigin = (req) => {
    const o = req.headers.origin;
    if (!o) return true;
    try {
      return new URL(o).host === req.headers.host;
    } catch {
      return false;
    }
  };

  function securityHeaders(req, res) {
    // Host 머리글은 보내는 쪽이 정한다. 주소 모양이 아니면 정책에 끼워 넣지 않는다(정책 문구를 덧붙이는 것을 막는다)
    const host = /^[A-Za-z0-9.-]+(:\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](:\d{1,5})?$/.test(req.headers.host || '') ? req.headers.host : '';
    res.setHeader('Content-Security-Policy', `default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'${host ? ` ws://${host} wss://${host}` : ''}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }
  function sendJson(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  }
  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) {
          reject(new HttpError(413, '보낸 내용이 너무 커요. 줄여서 다시 보내 주세요.'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  // ---------- 경로 등록 ----------
  const routes = [];
  const route = (method, pattern, o, handler) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
    routes.push({ method, re, keys, o, handler });
  };
  const ownPresentation = (user, id) => {
    const p = db.get('SELECT * FROM presentations WHERE id=?', id);
    if (!p || p.owner_id !== user.id) throw new HttpError(404, '발표 자료를 찾지 못했어요.');
    return p;
  };
  const ownSession = (user, id) => {
    const s = mgr.load(id);
    if (!s || s.ownerId !== user.id) throw new HttpError(404, '발표를 찾지 못했어요.');
    return s;
  };
  // 편집 화면이 보는 자료. live = 지금 이 자료로 진행 중인 발표: "발표 이어 하기"를 보여 준다.
  // 저장할 때도 함께 알려 준다: 편집하는 사이에 끝난 발표가 계속 진행 중으로 보이지 않게
  const presOut = (p) => {
    const on = mgr.liveOf(p.id).at(-1);
    return {
      id: p.id, title: p.title, settings: cleanSettings(JSON.parse(p.settings)), slides: JSON.parse(p.slides), updatedAt: p.updated_at,
      live: on ? { id: on.id, code: on.code, startedAt: on.startedAt, joined: on.namedCount() } : null,
    };
  };

  // --- 계정 ---
  route('GET', '/api/me', {}, ({ user }) => {
    if (!user) throw new HttpError(401, '먼저 로그인해 주세요.');
    return { user };
  });
  route('POST', '/api/login', {}, ({ req, res, body, ip }) => {
    if (!authLimiter.hit(ip)) throw new HttpError(429, '요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.');
    const r = auth.login(body.login, body.password, ip);
    res.setHeader('Set-Cookie', auth.cookieFor(r.token, isHttps(req), r.maxAge));
    return { user: r.user };
  });
  route('POST', '/api/logout', {}, ({ req, res }) => {
    auth.logout(req);
    res.setHeader('Set-Cookie', auth.cookieFor('', isHttps(req), 0));
    return { ok: true };
  });
  route('POST', '/api/signup', {}, ({ body, ip }) => {
    if (!authLimiter.hit(ip)) throw new HttpError(429, '요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.');
    auth.signup(body.invite, body.login, body.name, body.password);
    return { ok: true };
  });
  // 가입 화면이 먼저 물어본다: 쓸 수 없는 초대 링크라면 빈 칸 대신 안내를 보여 준다
  route('GET', '/api/invite', {}, ({ query, ip }) => {
    if (!authLimiter.hit(ip)) throw new HttpError(429, '요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.');
    return { ok: true, expiresAt: auth.openInvite(query.get('invite')).expires_at };
  });
  route('POST', '/api/password', { auth: 'user' }, ({ user, body }) => {
    auth.changePassword(user, body.old, body.new);
    return { ok: true };
  });
  // 비밀번호를 잊은 사람: 관리자가 만들어 준 링크로만 다시 정한다. 누구의 계정인지 먼저 보여 준다
  route('GET', '/api/reset', {}, ({ query, ip }) => {
    if (!authLimiter.hit(ip)) throw new HttpError(429, '요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.');
    const u = auth.openReset(query.get('reset'));
    return { login: u.login, name: u.name, expiresAt: u.expires_at };
  });
  route('POST', '/api/reset', {}, ({ body, ip }) => {
    if (!authLimiter.hit(ip)) throw new HttpError(429, '요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.');
    return { login: auth.useReset(body.reset, body.password, ip) };
  });

  // --- 발표 자료 ---
  route('GET', '/api/presentations', { auth: 'user' }, ({ user }) => ({
    presentations: db.all('SELECT id, title, slides, settings, updated_at FROM presentations WHERE owner_id=? ORDER BY updated_at DESC', user.id).map((p) => {
      const slides = JSON.parse(p.slides);
      // 목록의 표지는 실제 슬라이드를 작게 그린 것이라, 그 슬라이드의 설정을 통째로 보낸다.
      // first = 첫 슬라이드, cover = 응답을 받는 첫 슬라이드(없으면 첫 슬라이드).
      const brief = (sl) => (sl ? { id: sl.id, type: sl.type, question: sl.question, config: sl.config } : null);
      return {
        id: p.id, title: p.title, updatedAt: p.updated_at, slideCount: slides.length, theme: cleanSettings(JSON.parse(p.settings)).theme,
        first: brief(slides[0]), cover: brief(slides.find((sl) => sl.type !== 'content') || slides[0]),
      };
    }),
    sessions: db.all(
      'SELECT s.id, s.presentation_id, s.title, s.code, s.status, s.started_at, s.ended_at, (SELECT COUNT(*) FROM participants p WHERE p.session_id = s.id AND p.nickname IS NOT NULL) joined FROM sessions s WHERE s.owner_id=? ORDER BY s.started_at DESC LIMIT 300',
      user.id
    ).map((s) => ({ id: s.id, presentationId: s.presentation_id, title: s.title, code: s.code, status: s.status, startedAt: s.started_at, endedAt: s.ended_at, joined: s.joined })),
  }));
  route('POST', '/api/presentations', { auth: 'user', limit: 512 * 1024 }, ({ user, body }) => {
    if (db.get('SELECT COUNT(*) n FROM presentations WHERE owner_id=?', user.id).n >= MAX_PRESENTATIONS) throw bad(`발표 자료는 ${MAX_PRESENTATIONS}개까지 만들 수 있어요.`);
    const id = rid(9);
    const now = Date.now();
    // 템플릿으로 시작하면 슬라이드와 설정이 함께 온다.
    const slides = Array.isArray(body.slides) && body.slides.length ? T.cleanSlides(body.slides) : T.cleanSlides([{ type: 'choice', question: '', config: { options: ['', ''] } }]);
    db.run('INSERT INTO presentations(id, owner_id, title, settings, slides, created_at, updated_at) VALUES(?,?,?,?,?,?,?)', id, user.id, cleanText(body.title, 80) || '제목 없는 발표', JSON.stringify(cleanSettings(body.settings)), JSON.stringify(slides), now, now);
    return { id };
  });
  route('GET', '/api/presentations/:id', { auth: 'user' }, ({ user, params }) => presOut(ownPresentation(user, params.id)));
  const lastWriter = new Map(); // 자료 id -> {win, at}: 마지막으로 저장한 창. 메모리에만 둔다(서버가 다시 켜지면 한 번 더 물어볼 뿐이다)
  route('PUT', '/api/presentations/:id', { auth: 'user', limit: 512 * 1024 }, ({ user, params, body }) => {
    const p = ownPresentation(user, params.id);
    // base = 화면이 불러온 판의 updatedAt. 그사이 다른 창이 고쳤으면 덮어쓰지 않고 알려 준다. base 없이 보내면 그대로 저장한다
    // win = 편집 창마다 다른 이름. 저장은 됐는데 답만 잃어버린 창이 다시 보낸 것이면(마지막으로 저장한 창이 바로 그 창이면) 그대로 받는다
    const win = typeof body.win === 'string' ? body.win.slice(0, 40) : '';
    const last = lastWriter.get(p.id);
    const again = !!win && !!last && last.win === win && last.at === p.updated_at;
    if (body.base !== undefined && Number(body.base) !== p.updated_at && !again) throw new HttpError(409, '다른 창에서 이 자료를 고쳤어요.', { conflict: true, updatedAt: p.updated_at });
    const slides = T.cleanSlides(body.slides);
    const title = cleanText(body.title, 80) || '제목 없는 발표';
    const at = Math.max(Date.now(), p.updated_at + 1);
    db.run('UPDATE presentations SET title=?, settings=?, slides=?, updated_at=? WHERE id=?', title, JSON.stringify(cleanSettings(body.settings)), JSON.stringify(slides), at, p.id);
    lastWriter.set(p.id, { win, at });
    return presOut(db.get('SELECT * FROM presentations WHERE id=?', p.id));
  });
  route('DELETE', '/api/presentations/:id', { auth: 'user' }, ({ user, params }) => {
    const p = ownPresentation(user, params.id);
    // 이 자료를 열어 둔 편집 창은 새 자료로 다시 저장할 수 있다. 그때까지 그림이 남아 있게, 정리(만든 지 하루가 지난 것부터)를 지금부터 세게 한다
    for (const { config } of JSON.parse(p.slides)) if (config && config.imageId) db.run('UPDATE images SET created_at=? WHERE id=?', Date.now(), config.imageId);
    db.run('DELETE FROM presentations WHERE id=?', p.id);
    lastWriter.delete(p.id);
    db.audit(user.id, 'presentation.delete', `${p.id} ${p.title}`);
    return { ok: true };
  });
  route('POST', '/api/presentations/:id/duplicate', { auth: 'user' }, ({ user, params }) => {
    const p = ownPresentation(user, params.id);
    if (db.get('SELECT COUNT(*) n FROM presentations WHERE owner_id=?', user.id).n >= MAX_PRESENTATIONS) throw bad(`발표 자료는 ${MAX_PRESENTATIONS}개까지 만들 수 있어요.`);
    const id = rid(9);
    const now = Date.now();
    const slides = JSON.parse(p.slides).map((s) => ({ ...s, id: rid(6) }));
    db.run('INSERT INTO presentations(id, owner_id, title, settings, slides, created_at, updated_at) VALUES(?,?,?,?,?,?,?)', id, user.id, (p.title + ' (복사본)').slice(0, 80), p.settings, JSON.stringify(slides), now, now);
    return { id };
  });
  route('POST', '/api/images', { auth: 'user', raw: true, limit: 3 * 1024 * 1024 }, ({ req, user, body }) => {
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const check = IMAGE_TYPES[mime];
    if (!check || !check(body)) throw bad('PNG, JPG, GIF, WebP 이미지만 올릴 수 있어요.');
    const id = rid(12);
    db.run('INSERT INTO images(id, owner_id, mime, data, created_at) VALUES(?,?,?,?,?)', id, user.id, mime, body, Date.now());
    return { id };
  });

  // --- 진행 회차 ---
  route('POST', '/api/presentations/:id/sessions', { auth: 'user' }, ({ user, params, body }) => {
    const p = ownPresentation(user, params.id);
    // 같은 자료로 진행 중인 발표가 있으면 먼저 알려 준다. 발표자가 이어서 할지 새로 시작할지 고른다.
    const running = mgr.liveOf(p.id);
    if (running.length && !(body && body.fresh)) {
      const r = running[running.length - 1];
      return { live: { id: r.id, code: r.code, startedAt: r.startedAt, joined: r.namedCount() } };
    }
    const s = mgr.start(user, p); // 먼저 시작해 본다: 자료에 빠진 것이 있어 시작하지 못하면 진행 중인 발표는 그대로 둔다
    for (const r of running) {
      r.command({ type: 'end' });
      db.audit(user.id, 'session.end', r.id);
    }
    db.audit(user.id, 'session.start', s.id);
    return { id: s.id, code: s.code };
  });
  // 발표 화면 조작은 자료의 주인(로그인) 또는 그 회차에 연결된 휴대폰 리모컨(x-remote-token)이 할 수 있다.
  const hostSession = (req, user, id, past) => {
    const s = mgr.load(id);
    if (s && user && s.ownerId === user.id) return s;
    if (s && s.remoteOk(req.headers['x-remote-token'], past)) return s;
    if (!user && !req.headers['x-remote-token']) throw new HttpError(401, '먼저 로그인해 주세요.');
    throw new HttpError(404, '발표를 찾지 못했어요.');
  };
  route('POST', '/api/host/sessions/:id/remote-key', { auth: 'user' }, ({ user, params }) => {
    const s = ownSession(user, params.id);
    if (s.status !== 'live') throw new HttpError(409, '이미 끝난 발표예요.');
    return { key: s.newRemoteKey() };
  });
  route('POST', '/api/host/sessions/:id/pair', {}, ({ params, body, ip }) => {
    if (!pairLimiter.hit(ip)) throw new HttpError(429, '요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.');
    const s = mgr.load(params.id);
    if (!s) throw new HttpError(404, '발표를 찾지 못했어요.');
    return { token: s.pairRemote(body.key), title: s.title };
  });
  route('GET', '/api/host/sessions/:id/view', {}, ({ req, user, params, query, res }) => {
    const s = hostSession(req, user, params.id, true); // 끝난 발표에서는 끝났다는 것만 알려 준다
    if (s.status !== 'live') return { v: s.v, id: s.id, status: 'ended', title: s.title };
    if (query.get('v') === String(s.v)) {
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      return undefined;
    }
    return s.hostView(query.get('peek') === '1', query.get('pk'));
  });
  route('POST', '/api/host/sessions/:id/command', {}, ({ req, user, params, body, query }) => {
    const s = hostSession(req, user, params.id);
    const late = s.command(body || {});
    if (body.type === 'end') db.audit(s.ownerId, 'session.end', s.id);
    if (s.status !== 'live') return { v: s.v, id: s.id, status: 'ended', title: s.title };
    return Object.assign({ late }, s.hostView(query.get('peek') === '1', query.get('pk')));
  });
  route('GET', '/api/sessions/:id/results', { auth: 'user' }, ({ user, params }) => ownSession(user, params.id).results());
  route('GET', '/api/sessions/:id/export', { auth: 'user' }, ({ user, params, query, res }) => {
    const s = ownSession(user, params.id);
    const kind = ['summary', 'xlsx'].includes(query.get('kind')) ? query.get('kind') : 'raw';
    const protect = query.get('protect') !== '0';
    const body = kind === 'xlsx' ? resultXlsx(s, protect) : kind === 'summary' ? summaryCsv(s) : rawCsv(s, protect);
    db.audit(user.id, 'session.export', `${s.id} ${kind}`);
    const ext = kind === 'xlsx' ? 'xlsx' : 'csv';
    const day = new Date(s.startedAt + 9 * 3600000).toISOString().slice(0, 10).replace(/-/g, ''); // 한국 날짜. 같은 자료를 여러 번 진행해도 파일이 구별된다
    const name = encodeURIComponent(`${s.title}-${day}-${{ xlsx: '결과', summary: '집계', raw: '응답목록' }[kind]}.${ext}`).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    res.writeHead(200, {
      'Content-Type': kind === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="result.${ext}"; filename*=UTF-8''${name}`, 'Cache-Control': 'no-store',
    });
    res.end(body);
    return undefined;
  });
  route('DELETE', '/api/sessions/:id', { auth: 'user' }, ({ user, params }) => {
    const s = ownSession(user, params.id);
    if (s.status === 'live') s.end();
    db.run('DELETE FROM sessions WHERE id=?', s.id);
    db.audit(user.id, 'session.delete', `${s.id} ${s.title}`);
    return { ok: true };
  });

  // --- 참가자 (WebSocket이 안 되는 환경용 HTTPS 경로) ---
  const playSession = (req, params, ip) => {
    const s = mgr.byCode.get(params.code);
    if (!s) {
      const why = mgr.goneFor(params.code);
      if (why.ended) throw new HttpError(410, why.message, { ended: true, title: why.title, theme: why.theme });
      if (!countWrong(ip, params.code)) throw new HttpError(429, WRONG_LIMIT);
      throw new HttpError(404, why.message);
    }
    return s;
  };
  const playJoin = (req, params, ip) => {
    const s = playSession(req, params, ip);
    const token = String(req.headers['x-device-token'] || '');
    if (!playLimiter.hit(sha(token).slice(0, 16))) throw new HttpError(429, '요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.');
    const pid = joinSession(s, token, ip);
    s.touchPoll(pid);
    return { s, pid };
  };
  route('GET', '/api/play/:code', {}, ({ req, params, ip }) => {
    if (!wrongCode.peek(ip)) throw new HttpError(429, WRONG_LIMIT);
    const s = playSession(req, params, ip);
    return { ok: true, title: s.title };
  });
  route('GET', '/api/play/:code/state', {}, ({ req, res, params, query, ip }) => {
    const done = mgr.endedFor(params.code, String(req.headers['x-device-token'] || ''));
    if (done) return done.s.stateFor(done.pid);
    const { s, pid } = playJoin(req, params, ip);
    if (query.get('v') === String(s.pv)) {
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      return undefined;
    }
    return s.stateFor(pid);
  });
  route('POST', '/api/play/:code/answer', {}, ({ req, params, body, ip }) => {
    const { s, pid } = playJoin(req, params, ip);
    return { ok: true, mine: s.answer(pid, body.slideId, body.value, body.once) };
  });
  route('POST', '/api/play/:code/profile', {}, ({ req, params, body, ip }) => {
    const { s, pid } = playJoin(req, params, ip);
    s.setProfile(pid, body.nickname, body.avatar);
    return s.stateFor(pid);
  });
  route('POST', '/api/play/:code/react', {}, ({ req, params, body, ip }) => {
    const { s, pid } = playJoin(req, params, ip);
    s.react(pid, String(body.k));
    return { ok: true };
  });
  // 별점은 발표가 끝난 뒤에 받는다.
  route('POST', '/api/play/:code/rate', {}, ({ req, params, body }) => {
    const done = mgr.endedFor(params.code, String(req.headers['x-device-token'] || ''));
    if (!done) throw new HttpError(404, '별점을 남길 발표를 찾지 못했어요.');
    done.s.rate(done.pid, body.stars);
    return done.s.stateFor(done.pid);
  });
  route('POST', '/api/play/:code/vote', {}, ({ req, params, body, ip }) => {
    const { s, pid } = playJoin(req, params, ip);
    s.vote(pid, String(body.slideId || ''), String(body.id || ''), body.on);
    return s.stateFor(pid);
  });
  route('POST', '/api/play/:code/qna', {}, ({ req, params, body, ip }) => {
    const { s, pid } = playJoin(req, params, ip);
    s.qnaAction(pid, body.action, body.action === 'ask' ? body.text : body.id, body);
    return s.stateFor(pid);
  });

  // --- 관리자 ---
  // 사용 기록은 발표를 id로 적어 둔다. 사람이 읽을 수 있게 제목을 찾아 붙인다(지운 것은 지울 때 함께 적은 제목을 쓴다).
  const auditTitle = (a) => {
    if (!/^(session|presentation)\./.test(a.action)) return undefined;
    const [, id, rest] = /^(\S+)\s*([\s\S]*)$/.exec(a.detail || '') || [];
    if (!id) return undefined;
    if (/\.delete$/.test(a.action)) return rest || undefined;
    const row = a.action.startsWith('session.') ? db.get('SELECT title FROM sessions WHERE id=?', id) : db.get('SELECT title FROM presentations WHERE id=?', id);
    return row ? row.title : undefined;
  };
  route('GET', '/api/admin/overview', { auth: 'admin' }, () => ({
    users: db.all('SELECT id, login, name, role, disabled, created_at FROM users ORDER BY created_at').map((u) => ({ id: u.id, login: u.login, name: u.name, role: u.role, disabled: !!u.disabled, createdAt: u.created_at })),
    live: [...mgr.live.values()].map((s) => ({ id: s.id, title: s.title, code: s.code, owner: (db.get('SELECT login FROM users WHERE id=?', s.ownerId) || {}).login, participants: s.online(), startedAt: s.startedAt })),
    settings: { retentionDays: db.setting('retentionDays', DEFAULT_RETENTION_DAYS), bannedWords: db.setting('bannedWords', []) },
    audit: db.all('SELECT a.at, a.action, a.detail, u.login FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 200').map((a) => ({ at: a.at, action: a.action, detail: a.detail, login: a.login, title: auditTitle(a) })),
  }));
  route('POST', '/api/admin/invites', { auth: 'admin' }, ({ user }) => ({ token: auth.createInvite(user) }));
  route('PUT', '/api/admin/users/:id', { auth: 'admin' }, ({ user, params, body }) => {
    const u = db.get('SELECT * FROM users WHERE id=?', params.id);
    if (!u) throw new HttpError(404, '계정을 찾지 못했어요.');
    if (u.id === user.id) throw bad('내 계정은 여기서 바꿀 수 없어요.');
    if (typeof body.disabled === 'boolean') {
      db.run('UPDATE users SET disabled=? WHERE id=?', body.disabled ? 1 : 0, u.id);
      if (body.disabled) db.run('DELETE FROM auth_sessions WHERE user_id=?', u.id);
    }
    if (body.role === 'admin' || body.role === 'presenter') db.run('UPDATE users SET role=? WHERE id=?', body.role, u.id);
    db.audit(user.id, 'user.update', `${u.login} ${JSON.stringify({ disabled: body.disabled, role: body.role })}`);
    return { ok: true };
  });
  route('POST', '/api/admin/users/:id/reset', { auth: 'admin' }, ({ user, params }) => ({ token: auth.createReset(user, params.id) }));
  route('PUT', '/api/admin/settings', { auth: 'admin', limit: 256 * 1024 }, ({ user, body }) => { // 금칙어는 고친 목록과 고치기 전 목록이 함께 온다
    // 보내지 않은 항목은 지금 값을 그대로 둔다: 기간만 고친 창이 그사이 다른 창에서 넣은 금칙어를 지우지 않게
    const now = { days: db.setting('retentionDays', DEFAULT_RETENTION_DAYS), words: db.setting('bannedWords', []) };
    const days = body.retentionDays === undefined ? now.days : Math.round(Number(body.retentionDays));
    if (!Number.isFinite(days) || days < 1 || days > 3650) throw bad('보존 기간은 1~3650일로 입력해 주세요.');
    const words = body.bannedWords === undefined ? now.words : (Array.isArray(body.bannedWords) ? body.bannedWords : []).map((w) => cleanText(w, 30)).filter(Boolean).slice(0, 1000);
    // wordsWere = 화면이 고치기 시작한 목록. 그사이 목록이 바뀌었으면 덮어쓰지 않고 지금 목록을 알려 준다. 없이 보내면 그대로 저장한다
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (body.wordsWere !== undefined && !same(body.wordsWere, now.words) && !same(words, now.words)) throw new HttpError(409, '그사이 다른 창에서 금칙어를 고쳤어요. 지금 목록을 불러와 확인한 뒤에 저장해 주세요.', { conflict: true, bannedWords: now.words });
    db.setSetting('retentionDays', days);
    db.setSetting('bannedWords', words);
    mgr.loadBanned();
    db.audit(user.id, 'settings.update', `보존 ${days}일, 금칙어 ${words.length}개`);
    return { ok: true };
  });
  route('POST', '/api/admin/sessions/:id/end', { auth: 'admin' }, ({ user, params }) => {
    const s = mgr.live.get(params.id);
    if (!s) throw new HttpError(404, '진행 중인 발표가 아니에요.');
    s.end();
    db.audit(user.id, 'session.end.admin', s.id);
    return { ok: true };
  });

  // --- 사내 접속 시험 ---
  let checkCounter = 0;
  route('GET', '/api/check', {}, () => ({ n: ++checkCounter, now: Date.now() }));

  // ---------- 요청 처리 ----------
  async function serveStatic(req, res, pathname) {
    let rel = pathname;
    if (rel === '/') rel = '/index.html';
    else if (/^\/j\/\d{6}$/.test(rel)) rel = '/play.html';
    else if (PAGES.has(rel.slice(1))) rel = rel + '.html';
    const m = /^\/img\/([A-Za-z0-9_-]{8,32})$/.exec(pathname);
    if (m) {
      const img = db.get('SELECT mime, data FROM images WHERE id=?', m[1]);
      if (!img) return false;
      res.writeHead(200, { 'Content-Type': img.mime, 'Cache-Control': 'private, max-age=86400', 'Content-Length': img.data.length });
      res.end(Buffer.from(img.data));
      return true;
    }
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return false;
    let st;
    try {
      st = await fs.promises.stat(file);
    } catch {
      return false;
    }
    if (!st.isFile()) return false;
    const ext = path.extname(file);
    const tag = `${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}`;
    const canZip = COMPRESSIBLE.has(ext) && st.size >= COMPRESS_MIN;
    const enc = canZip ? pickEncoding(req.headers['accept-encoding']) : null;
    // 압축본과 원본은 서로 다른 표현이므로 ETag도 다르게 준다.
    const etag = `"${tag}${enc ? '-' + enc : ''}"`;
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache', ETag: etag };
    if (COMPRESSIBLE.has(ext)) headers.Vary = 'Accept-Encoding';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      res.end();
      return true;
    }
    let buf = await fs.promises.readFile(file);
    if (enc) {
      try {
        buf = await compressed(file, tag, enc, buf);
        headers['Content-Encoding'] = enc;
      } catch {
        headers.ETag = `"${tag}"`; // 압축에 실패하면 원본을 그대로 보낸다
      }
    }
    headers['Content-Length'] = buf.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : buf);
    return true;
  }

  // 주소를 읽는다. 읽을 수 없는 주소(`//`, `/%zz` …)면 null: 부르는 쪽이 404로 답하거나 연결을 끊는다
  const urlOf = (req) => {
    try {
      const u = new URL(req.url, 'http://x');
      return { pathname: decodeURIComponent(u.pathname), query: u.searchParams };
    } catch {
      return null;
    }
  };
  async function handle(req, res) {
    securityHeaders(req, res);
    const url = urlOf(req);
    if (!url) throw new HttpError(404, '찾는 화면이 없어요.');
    const { pathname } = url;
    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, '받을 수 없는 요청이에요.');
      if (await serveStatic(req, res, pathname)) return;
      throw new HttpError(404, '찾는 화면이 없어요.');
    }
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(pathname);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => (params[k] = m[i + 1]));
      const mutating = req.method !== 'GET';
      if (mutating && !sameOrigin(req)) throw new HttpError(403, '다른 사이트에서 보낸 요청은 받지 않아요.');
      const user = auth.userFromRequest(req);
      if (r.o.auth && !user) throw new HttpError(401, '먼저 로그인해 주세요.');
      if (r.o.auth === 'admin' && user.role !== 'admin') throw new HttpError(403, '관리자만 쓸 수 있어요.');
      if (user && req.loginAging) res.setHeader('Set-Cookie', auth.renew(req, isHttps(req)));
      let body = {};
      if (mutating) {
        const buf = await readBody(req, r.o.limit || 64 * 1024);
        if (r.o.raw) body = buf;
        else {
          if (buf.length && !String(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'JSON 형식으로 보내 주세요.');
          try {
            body = buf.length ? JSON.parse(buf.toString('utf8')) : {};
          } catch {
            throw bad('요청 형식이 맞지 않아요.');
          }
          if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('요청 형식이 맞지 않아요.');
        }
      }
      const out = await r.handler({ req, res, params, query: url.query, body, user, ip: ipOf(req) });
      if (out !== undefined) sendJson(res, 200, out);
      return;
    }
    throw new HttpError(404, '없는 주소예요.');
  }

  // 확장자가 없는 GET 주소는 화면을 보려는 요청으로 본다.
  const wantsPage = (req) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const u = urlOf(req);
    return !u || !path.extname(u.pathname);
  };
  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent) return res.end();
      const status = e.status || 500;
      if (status >= 500) log(`오류: ${req.method} ${req.url} ${e.stack || e}`);
      if (req.url.startsWith('/api/')) sendJson(res, status, { ...(e.status ? e.data : null), error: status >= 500 ? '서버에 문제가 생겼어요. 잠시 뒤에 다시 해 주세요.' : e.message });
      else if (status === 404 && wantsPage(req)) {
        // 사람이 주소창으로 들어온 없는 주소: 안내 화면을 404로 보낸다. (파일 요청에는 아래의 짧은 글)
        fs.promises.readFile(path.join(PUBLIC_DIR, '404.html')).then((buf) => {
          res.writeHead(404, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store', 'Content-Length': buf.length });
          res.end(req.method === 'HEAD' ? undefined : buf);
        }).catch(() => {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('찾는 화면이 없어요.');
        });
      } else {
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(status === 404 ? '찾는 화면이 없어요.' : e.message);
      }
    });
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;

  // ---------- 참가자 WebSocket ----------
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {}); // 연결을 맺는 도중에 끊긴 소켓 때문에 서버가 멈추지 않게 한다
    const u = urlOf(req); // 여기서 난 예외는 아무도 잡지 않아 서버가 꺼진다: 반드시 urlOf로 읽는다
    if (!u || u.pathname !== '/ws' || !sameOrigin(req)) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });
  wss.on('connection', (ws, req) => {
    const ip = ipOf(req);
    const limiter = { count: 0, reset: Date.now() + 10000 };
    let session = null;
    let pid = null;
    ws.isAlive = true;
    ws.on('pong', () => (ws.isAlive = true));
    const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
    ws.on('message', (data) => {
      const t = Date.now();
      if (limiter.reset <= t) {
        limiter.count = 0;
        limiter.reset = t + 10000;
      }
      if (++limiter.count > 40) return send({ type: 'error', message: '요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.' });
      let m;
      try {
        m = JSON.parse(data.toString('utf8'));
      } catch {
        return;
      }
      if (!m || typeof m !== 'object') return;
      try {
        if (m.t === 'ping') return send({ type: 'pong' });
        if (m.t === 'join') {
          if (session) session.detach(pid, ws);
          session = null;
          const s = mgr.byCode.get(String(m.code));
          const done = s ? null : mgr.endedFor(m.code, m.token);
          if (done) return send(done.s.stateFor(done.pid));
          if (!s) {
            const why = mgr.goneFor(m.code);
            if (!why.ended && !countWrong(ip, m.code)) why.message = WRONG_LIMIT;
            return send({ type: 'gone', ...why });
          }
          pid = joinSession(s, m.token, ip);
          session = s;
          s.attach(pid, ws);
          return send(s.stateFor(pid));
        }
        if (!session) return send({ type: 'error', message: '먼저 입장해 주세요.' });
        if (session.status !== 'live') return send(session.stateFor(pid));
        if (m.t === 'answer') return send({ type: 'ack', slideId: m.slideId, mine: session.answer(pid, m.slideId, m.value, m.once) });
        if (m.t === 'profile') {
          session.setProfile(pid, m.nickname, m.avatar);
          return send(session.stateFor(pid));
        }
        if (m.t === 'react') return session.react(pid, String(m.k));
        if (m.t === 'qna') {
          session.qnaAction(pid, m.action, m.action === 'ask' ? m.text : m.id, m);
          if (m.action === 'ask') send({ type: 'ack', for: 'qna', once: m.once });
          return send(session.stateFor(pid));
        }
        if (m.t === 'vote') {
          session.vote(pid, String(m.slideId || ''), String(m.id || ''), m.on);
          return send(session.stateFor(pid));
        }
      } catch (e) {
        if (!e.status) log('WebSocket 처리 오류: ' + (e.stack || e));
        send({ type: 'error', for: m.t, slideId: m.slideId, once: m.once, status: e.status, message: e.status ? e.message : '처리하다가 문제가 생겼어요. 다시 해 주세요.' }); // 무엇의 대답인지 함께 적는다
        // 단계가 바뀌어 거절된 경우 최신 상태를 다시 보낸다.
        if (e.status === 409 && session) send(session.stateFor(pid));
      }
    });
    ws.on('close', () => {
      if (session) session.detach(pid, ws);
    });
    ws.on('error', () => {});
  });
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);
  heartbeat.unref();

  // ---------- 유지보수 ----------
  let daily = null;
  if (!opts.memory) {
    const run = () => {
      try {
        const r = runMaintenance(db, mgr, dataDir, log);
        log(`유지보수 완료: 보존 ${r.retentionDays}일, 삭제 ${r.deleted}건`);
      } catch (e) {
        log('유지보수 실패: ' + e.message);
      }
    };
    daily = setInterval(run, 24 * 3600000);
    daily.unref();
    setTimeout(run, 60000).unref();
  }

  function close() {
    clearInterval(heartbeat);
    clearInterval(daily);
    mgr.stop();
    for (const ws of wss.clients) ws.terminate();
    server.closeAllConnections();
    return new Promise((resolve) => server.close(() => {
      db.close();
      resolve();
    }));
  }
  return { server, db, mgr, auth, close, admin };
}

if (require.main === module) {
  const app = createApp();
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  app.server.listen(port, host, () => console.log(`라이브폴 서버를 시작했어요: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`));
  const stop = () => app.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

module.exports = { createApp };
