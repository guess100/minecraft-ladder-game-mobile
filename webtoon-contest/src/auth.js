'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const COOKIE = 'wc_admin';
const SESSION_HOURS = 12;

/**
 * Admin authentication: one shared password (ADMIN_PASSWORD) and an
 * HMAC-signed, HttpOnly session cookie. Every write API is behind requireAdmin.
 */
function createAuth({ dataDir, log = console.log }) {
  let password = (process.env.ADMIN_PASSWORD || '').trim();
  if (!password) {
    const file = path.join(dataDir, 'admin-password.txt');
    if (fs.existsSync(file)) {
      password = fs.readFileSync(file, 'utf8').trim();
    } else {
      password = crypto.randomBytes(9).toString('base64url');
      fs.writeFileSync(file, password + '\n', { mode: 0o600 });
    }
    log(`[admin] ADMIN_PASSWORD 환경변수가 없어 자동 생성된 비밀번호를 사용합니다: ${password}`);
    log(`[admin] (저장 위치: ${file})`);
  }

  // Secret for signing cookies. Persisted so sessions survive restarts.
  let secret = process.env.SESSION_SECRET;
  if (!secret) {
    const file = path.join(dataDir, '.session-secret');
    if (fs.existsSync(file)) secret = fs.readFileSync(file, 'utf8').trim();
    else {
      secret = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(file, secret, { mode: 0o600 });
    }
  }
  // Changing the password invalidates every existing session.
  const key = crypto.createHmac('sha256', secret).update('admin:' + password).digest();

  const sign = (payload) => crypto.createHmac('sha256', key).update(payload).digest('base64url');

  function checkPassword(input) {
    const a = crypto.createHash('sha256').update(String(input || '')).digest();
    const b = crypto.createHash('sha256').update(password).digest();
    return crypto.timingSafeEqual(a, b);
  }

  function issue(res, secure) {
    const exp = Date.now() + SESSION_HOURS * 3600 * 1000;
    const payload = String(exp);
    res.cookie(COOKIE, `${payload}.${sign(payload)}`, {
      httpOnly: true,
      sameSite: 'strict',
      secure: Boolean(secure),
      maxAge: SESSION_HOURS * 3600 * 1000,
      path: '/',
    });
  }

  function clear(res) {
    res.clearCookie(COOKIE, { path: '/' });
  }

  function isAdmin(req) {
    const raw = parseCookies(req.headers.cookie)[COOKIE];
    if (!raw) return false;
    const dot = raw.lastIndexOf('.');
    if (dot < 1) return false;
    const payload = raw.slice(0, dot);
    const sig = Buffer.from(raw.slice(dot + 1));
    const expected = Buffer.from(sign(payload));
    if (sig.length !== expected.length || !crypto.timingSafeEqual(sig, expected)) return false;
    return Number(payload) > Date.now();
  }

  function requireAdmin(req, res, next) {
    if (!isAdmin(req)) return res.status(401).json({ error: 'unauthorized', message: '관리자 로그인이 필요합니다.' });
    // Simple CSRF guard on top of SameSite=Strict: state-changing admin calls
    // must come from our own scripts (custom header can't be sent cross-site without CORS).
    if (req.method !== 'GET' && req.get('x-requested-with') !== 'webtoon-contest') {
      return res.status(403).json({ error: 'forbidden', message: '잘못된 요청입니다.' });
    }
    next();
  }

  return { checkPassword, issue, clear, isAdmin, requireAdmin };
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

/** Tiny in-memory limiter: max `limit` hits per `windowMs` per key. */
function rateLimiter({ limit, windowMs }) {
  const hits = new Map();
  return function hit(key) {
    const now = Date.now();
    const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
    arr.push(now);
    hits.set(key, arr);
    if (hits.size > 5000) {
      for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    }
    return arr.length <= limit;
  };
}

module.exports = { createAuth, rateLimiter };
