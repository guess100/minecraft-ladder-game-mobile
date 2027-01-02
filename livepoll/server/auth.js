'use strict';
// 발표자 계정: 비밀번호 해시, 로그인 세션, 초대 링크.
const crypto = require('node:crypto');
const { rid, sha, cleanText, HttpError, bad, RateLimiter } = require('./util');

const SESSION_DAYS = 14;
const INVITE_DAYS = 7;
const COOKIE = 'lp_sid';

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  const [kind, salt, hash] = String(stored).split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), want.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(want, got);
}
function checkPasswordRule(pw) {
  if (typeof pw !== 'string' || pw.length < 8 || pw.length > 100) throw bad('비밀번호는 8자 이상으로 정해 주세요.');
}
function checkLogin(login) {
  const v = String(login || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(v)) throw bad('아이디는 영문 소문자·숫자·점·밑줄·하이픈 3~30자로 입력해 주세요.');
  return v;
}

module.exports = function createAuth(db) {
  const failLimiter = new RateLimiter(5, 10 * 60 * 1000); // 아이디+주소당 10분에 5번 실패까지

  function parseCookie(req) {
    const h = req.headers.cookie;
    if (!h) return null;
    for (const part of h.split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    return null;
  }
  function userFromRequest(req) {
    const tok = parseCookie(req);
    if (!tok) return null;
    const row = db.get(
      'SELECT u.id, u.login, u.name, u.role, u.disabled, s.expires_at FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash=?',
      sha(tok)
    );
    if (!row || row.disabled || row.expires_at < Date.now()) return null;
    return { id: row.id, login: row.login, name: row.name, role: row.role };
  }
  function cookieFor(token, secure, maxAgeSec) {
    return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
  }
  function login(loginId, password, ip) {
    const id = String(loginId || '').trim().toLowerCase();
    const key = `${id}|${ip}`;
    if (!failLimiter.peek(key)) throw new HttpError(429, '로그인 시도가 너무 많아요. 10분 뒤에 다시 해 주세요.');
    const u = db.get('SELECT * FROM users WHERE login=?', id);
    const ok = u && !u.disabled && typeof password === 'string' && verifyPassword(password, u.pw_hash);
    if (!ok) {
      failLimiter.hit(key);
      db.audit(u ? u.id : null, 'login.fail', id.slice(0, 30));
      throw new HttpError(401, '아이디나 비밀번호를 다시 확인해 주세요.');
    }
    failLimiter.clear(key);
    const token = rid(32);
    db.run('INSERT INTO auth_sessions(token_hash, user_id, expires_at) VALUES(?,?,?)', sha(token), u.id, Date.now() + SESSION_DAYS * 86400000);
    db.audit(u.id, 'login');
    return { token, maxAge: SESSION_DAYS * 86400, user: { id: u.id, login: u.login, name: u.name, role: u.role } };
  }
  function logout(req) {
    const tok = parseCookie(req);
    if (tok) db.run('DELETE FROM auth_sessions WHERE token_hash=?', sha(tok));
  }
  function createUser(loginId, name, password, role) {
    const id = checkLogin(loginId);
    checkPasswordRule(password);
    const nm = cleanText(name, 30) || id;
    if (db.get('SELECT 1 x FROM users WHERE login=?', id)) throw new HttpError(409, '이미 쓰고 있는 아이디예요. 다른 아이디를 골라 주세요.');
    const uid = rid(9);
    db.run('INSERT INTO users(id, login, name, pw_hash, role, created_at) VALUES(?,?,?,?,?,?)', uid, id, nm, hashPassword(password), role || 'presenter', Date.now());
    return uid;
  }
  function createInvite(user) {
    const token = rid(24);
    db.run('INSERT INTO invites(token_hash, created_by, expires_at) VALUES(?,?,?)', sha(token), user.id, Date.now() + INVITE_DAYS * 86400000);
    db.audit(user.id, 'invite.create');
    return token;
  }
  function openInvite(invite) {
    const row = db.get('SELECT * FROM invites WHERE token_hash=?', sha(String(invite || '')));
    if (!row || row.used_by || row.expires_at < Date.now()) throw new HttpError(403, '초대 링크가 맞지 않거나 기한이 지났어요. 새 링크를 받아 주세요.');
    return row;
  }
  function signup(invite, loginId, name, password) {
    const row = openInvite(invite);
    const uid = createUser(loginId, name, password, 'presenter');
    db.run('UPDATE invites SET used_by=? WHERE token_hash=?', uid, row.token_hash);
    db.audit(uid, 'signup');
    return uid;
  }
  function changePassword(user, oldPw, newPw) {
    const u = db.get('SELECT * FROM users WHERE id=?', user.id);
    if (!u || typeof oldPw !== 'string' || !verifyPassword(oldPw, u.pw_hash)) throw new HttpError(403, '지금 쓰는 비밀번호를 다시 확인해 주세요.');
    checkPasswordRule(newPw);
    db.run('UPDATE users SET pw_hash=? WHERE id=?', hashPassword(newPw), u.id);
    db.run('DELETE FROM auth_sessions WHERE user_id=?', u.id);
    db.audit(u.id, 'password.change');
  }
  // 계정이 하나도 없으면 관리자 계정을 만든다. 만든 비밀번호를 돌려준다.
  function bootstrapAdmin(env) {
    if (db.get('SELECT COUNT(*) n FROM users').n > 0) return null;
    const loginId = env.ADMIN_USER || 'admin';
    const password = env.ADMIN_PASSWORD || rid(9);
    createUser(loginId, '관리자', password, 'admin');
    return { login: loginId, password, generated: !env.ADMIN_PASSWORD };
  }

  return { userFromRequest, cookieFor, login, logout, createUser, createInvite, openInvite, signup, changePassword, bootstrapAdmin, COOKIE };
};
