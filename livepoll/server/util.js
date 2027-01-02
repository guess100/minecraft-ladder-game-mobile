'use strict';
const crypto = require('node:crypto');

const rid = (bytes = 9) => crypto.randomBytes(bytes).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// 제어 문자와 보이지 않는 문자를 지우고 공백을 하나로 줄인다.
const CTRL = /[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029\u202a-\u202e\ufeff]/g;
function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  return s.replace(CTRL, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
function cleanMultiline(s, max) {
  if (typeof s !== 'string') return '';
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u2028\u2029\u202a-\u202e\ufeff]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

class HttpError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    this.data = data; // 화면이 알아야 할 덧붙임(예: { ended: true }). 오류 JSON에 함께 실린다
  }
}
const bad = (m) => new HttpError(400, m);

// 고정 구간 요청 제한. hit()이 false면 한도를 넘은 것.
class RateLimiter {
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.map = new Map();
    this.timer = setInterval(() => this.sweep(), Math.max(windowMs, 10000));
    this.timer.unref();
  }
  hit(key, cost = 1) {
    const t = Date.now();
    let e = this.map.get(key);
    if (!e || e.reset <= t) {
      e = { count: 0, reset: t + this.windowMs };
      this.map.set(key, e);
    }
    e.count += cost;
    return e.count <= this.limit;
  }
  peek(key) {
    const e = this.map.get(key);
    return !e || e.reset <= Date.now() || e.count < this.limit;
  }
  clear(key) {
    this.map.delete(key);
  }
  sweep() {
    const t = Date.now();
    for (const [k, e] of this.map) if (e.reset <= t) this.map.delete(k);
  }
}

module.exports = { rid, sha, cleanText, cleanMultiline, HttpError, bad, RateLimiter };
