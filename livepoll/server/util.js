'use strict';
const crypto = require('node:crypto');

const rid = (bytes = 9) => crypto.randomBytes(bytes).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// 제어 문자와 보이지 않는 문자를 지우고 공백을 하나로 줄인다.
const CTRL = /[\u0000-\u001f\u007f\u200b\u200c\u200e\u200f\u2028\u2029\u202a-\u202e\ufeff]/g;
// 이어 붙이는 글자(U+200D)는 그림 글자 사이에서만 남긴다: 가족이나 직업 그림이 낱개로 흩어지지 않게.
// 글자 사이에 숨으면 똑같아 보이는 이름이 둘 생기거나 금칙어를 피해 갈 수 있어 지운다.
const JOINER = /(?<![\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])\u200d|\u200d(?!\p{Extended_Pictographic})/gu;
// 길이를 자르다 그림 글자가 반으로 갈렸으면 남은 반쪽과 이음표를 버린다
const cut = (s, max) => (s.length <= max ? s : s.slice(0, max).replace(/[\ud800-\udbff]$/, '').replace(/\u200d$/, '').trimEnd());
function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  return cut(s.replace(CTRL, ' ').replace(JOINER, ' ').replace(/\s+/g, ' ').trim(), max);
}
function cleanMultiline(s, max) {
  if (typeof s !== 'string') return '';
  return cut(s
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b\u200c\u200e\u200f\u2028\u2029\u202a-\u202e\ufeff]/g, ' ')
    .replace(JOINER, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim(), max);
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
