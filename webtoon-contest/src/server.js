'use strict';

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const multer = require('multer');
const { openDb, tx } = require('./db');
const images = require('./images');
const { createAuth, rateLimiter } = require('./auth');

// ---------------------------------------------------------------------------
// Configuration (all optional; see .env.example)
// ---------------------------------------------------------------------------
const PORT = Number(process.env.PORT) || 38090;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const TMP_DIR = path.join(DATA_DIR, 'tmp');
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const IP_LIMIT = !/^(0|false|off|no)$/i.test(process.env.IP_LIMIT || 'on');
const DISPLAY_TZ = process.env.DISPLAY_TZ || 'Asia/Seoul';
const MAX_FILE_MB = Number(process.env.MAX_FILE_MB) || 50;
const MAX_PAGES = Number(process.env.MAX_PAGES) || 300;
const COOKIE_SECURE = /^(1|true|on|yes)$/i.test(process.env.COOKIE_SECURE || '');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.rmSync(TMP_DIR, { recursive: true, force: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

const db = openDb(path.join(DATA_DIR, 'contest.db'));
const auth = createAuth({ dataDir: DATA_DIR });

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
  });
  next();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function parseTrustProxy(v) {
  if (!v) return false;
  if (/^(true|yes|on)$/i.test(v)) return true;
  if (/^\d+$/.test(v)) return Number(v);
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}

function clientIp(req) {
  let ip = req.ip || req.socket.remoteAddress || '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip;
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

const nowIso = () => new Date().toISOString();
const entryDir = (id) => path.join(UPLOAD_DIR, String(id));
const mediaUrl = (id, file) => (file ? `/media/${id}/${encodeURIComponent(file)}` : null);

function readSettings() {
  const s = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) s[r.key] = r.value;
  return s;
}

function publicSettings() {
  const s = readSettings();
  const ends = s.votingEnds ? Date.parse(s.votingEnds) : NaN;
  const expired = Number.isFinite(ends) && Date.now() >= ends;
  const open = s.votingOpen === '1' && !expired;
  return {
    title: s.title,
    subtitle: s.subtitle,
    votingOpen: open,
    votingEnds: Number.isFinite(ends) ? new Date(ends).toISOString() : null,
    closedReason: open ? null : expired ? 'ended' : 'closed',
    showResults: s.showResults === '1',
  };
}

function listEntries({ includeEmpty = false } = {}) {
  const rows = db
    .prepare(`SELECT * FROM entries ${includeEmpty ? '' : 'WHERE page_count > 0'} ORDER BY sort_order, id`)
    .all();
  return rows.map((e, i) => ({
    id: e.id,
    no: i + 1,
    title: e.title,
    author: e.author,
    description: e.description,
    pageCount: e.page_count,
    cover: mediaUrl(e.id, e.cover_file),
    preview: mediaUrl(e.id, e.preview_file),
    updatedAt: e.updated_at,
  }));
}

function voteCounts() {
  const counts = {};
  for (const r of db.prepare('SELECT entry_id, COUNT(*) AS n FROM votes GROUP BY entry_id').all()) {
    counts[r.entry_id] = r.n;
  }
  return counts;
}

function myVote(req) {
  if (!IP_LIMIT) return { voted: false };
  const v = db.prepare('SELECT entry_id, created_at FROM votes WHERE ip = ? ORDER BY id LIMIT 1').get(clientIp(req));
  return v ? { voted: true, entryId: v.entry_id, votedAt: v.created_at } : { voted: false };
}

const cleanText = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim().slice(0, max);
const cleanLine = (v, max) => cleanText(v, max * 2).replace(/\s+/g, ' ').slice(0, max);

function readEntryFields(body) {
  const title = cleanLine(body.title, 80);
  const author = cleanLine(body.author, 60);
  const description = cleanText(body.description, 1000).replace(/\r\n?/g, '\n');
  if (!title) throw httpError(400, '작품 제목을 입력해 주세요.');
  if (!author) throw httpError(400, '작가(이름 또는 팀)를 입력해 주세요.');
  return { title, author, description };
}

/** Serializes image processing so two uploads never race on the same folder. */
let mediaChain = Promise.resolve();
function withMediaLock(fn) {
  const run = mediaChain.then(fn, fn);
  mediaChain = run.catch(() => {});
  return run;
}

function removeTmp(files) {
  for (const f of files) if (f && f.path) fs.rmSync(f.path, { force: true });
}

async function saveMedia(id, { pages = [], cover = null, removeCover = false }) {
  const dir = entryDir(id);
  const cur = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
  if (!cur) throw httpError(404, '작품을 찾을 수 없습니다.');
  try {
    let pageRows = null;
    let preview = cur.preview_file;
    let coverFile = cur.cover_file;
    if (pages.length) {
      pageRows = await images.storePages(pages, dir);
      preview = await images.buildPreview(pageRows, dir);
    }
    if (cover) coverFile = await images.storeCover(cover, dir);
    else if (removeCover) coverFile = null;

    tx(db, () => {
      if (pageRows) {
        db.prepare('DELETE FROM pages WHERE entry_id = ?').run(id);
        const ins = db.prepare('INSERT INTO pages (entry_id, idx, file, width, height) VALUES (?, ?, ?, ?, ?)');
        pageRows.forEach((p, i) => ins.run(id, i, p.file, p.width, p.height));
      }
      db.prepare(
        'UPDATE entries SET page_count = (SELECT COUNT(*) FROM pages WHERE entry_id = ?), preview_file = ?, cover_file = ?, updated_at = ? WHERE id = ?',
      ).run(id, preview, coverFile, nowIso(), id);
    });
  } finally {
    // Whatever happened, keep only the files the database points at.
    const row = db.prepare('SELECT preview_file, cover_file FROM entries WHERE id = ?').get(id);
    if (row) {
      const files = db.prepare('SELECT file FROM pages WHERE entry_id = ?').all(id).map((r) => r.file);
      images.prune(dir, [row.preview_file, row.cover_file, ...files]);
    }
  }
}

function normalizeOrder() {
  const ids = db.prepare('SELECT id FROM entries ORDER BY sort_order, id').all().map((r) => r.id);
  const upd = db.prepare('UPDATE entries SET sort_order = ? WHERE id = ?');
  ids.forEach((id, i) => upd.run(i + 1, id));
  return ids;
}

function formatLocal(iso) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: DISPLAY_TZ,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(new Date(iso));
}

function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // keep spreadsheet apps from running formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function sendCsv(res, filename, header, rows) {
  const body = '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Cache-Control': 'no-store',
  });
  res.send(body);
}

// ---------------------------------------------------------------------------
// Pages & static files
// ---------------------------------------------------------------------------
const sendPage = (file) => (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, file));
};
app.get('/', sendPage('index.html'));
app.get('/entry/:id', sendPage('entry.html'));
app.get('/admin', sendPage('admin.html'));
app.get('/healthz', (req, res) => res.json({ ok: true }));

app.use(
  '/media',
  express.static(UPLOAD_DIR, { index: false, dotfiles: 'deny', immutable: true, maxAge: '365d', fallthrough: false }),
);
app.use(express.static(PUBLIC_DIR, { index: false, maxAge: 0 }));

// ---------------------------------------------------------------------------
// Public API: view entries, vote
// ---------------------------------------------------------------------------
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

app.get('/api/state', (req, res) => {
  const settings = publicSettings();
  const entries = listEntries();
  let results = null;
  if (settings.showResults) {
    const counts = voteCounts();
    results = {
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      counts: Object.fromEntries(entries.map((e) => [e.id, counts[e.id] || 0])),
    };
  }
  res.json({ settings, entries, me: myVote(req), results, ipLimit: IP_LIMIT });
});

app.get('/api/entries/:id', (req, res) => {
  const id = Number(req.params.id);
  const entries = listEntries();
  const i = entries.findIndex((e) => e.id === id);
  if (i < 0) return res.status(404).json({ error: 'not_found', message: '작품을 찾을 수 없습니다.' });
  const pages = db
    .prepare('SELECT file, width, height FROM pages WHERE entry_id = ? ORDER BY idx')
    .all(id)
    .map((p) => ({ url: mediaUrl(id, p.file), width: p.width, height: p.height }));
  res.json({
    settings: publicSettings(),
    entry: { ...entries[i], pages },
    prev: entries[i - 1] ? { id: entries[i - 1].id, title: entries[i - 1].title } : null,
    next: entries[i + 1] ? { id: entries[i + 1].id, title: entries[i + 1].title } : null,
    total: entries.length,
    me: myVote(req),
  });
});

const voteLimiter = rateLimiter({ limit: 20, windowMs: 10 * 60 * 1000 });

app.post('/api/votes', express.json({ limit: '10kb' }), (req, res) => {
  const ip = clientIp(req);
  if (!voteLimiter(ip)) {
    return res.status(429).json({ error: 'rate_limited', message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
  }
  const settings = publicSettings();
  if (!settings.votingOpen) {
    return res.status(403).json({
      error: 'closed',
      message: settings.closedReason === 'ended' ? '투표가 마감되었습니다.' : '지금은 투표 기간이 아닙니다.',
    });
  }

  const body = req.body || {};
  const entryId = Number(body.entryId);
  const name = cleanLine(body.name, 30);
  const employeeId = cleanLine(body.employeeId, 40).replace(/\s+/g, '').toUpperCase();
  if (!name) return res.status(400).json({ error: 'invalid', field: 'name', message: '이름을 입력해 주세요.' });
  if (!/^[0-9A-Z_-]{2,20}$/.test(employeeId)) {
    return res.status(400).json({ error: 'invalid', field: 'employeeId', message: '사번을 정확히 입력해 주세요. (영문·숫자 2~20자)' });
  }
  const entry = db.prepare('SELECT id, title FROM entries WHERE id = ? AND page_count > 0').get(entryId);
  if (!entry) return res.status(404).json({ error: 'not_found', message: '작품을 찾을 수 없습니다.' });

  // Synchronous check + insert: Node runs this handler to completion, so there is no race.
  if (IP_LIMIT) {
    const prev = db.prepare('SELECT entry_id, created_at FROM votes WHERE ip = ? LIMIT 1').get(ip);
    if (prev) {
      return res.status(409).json({
        error: 'duplicate_ip',
        message: '이 PC(IP)에서는 이미 투표했습니다. 투표는 한 번만 할 수 있어요.',
        me: { voted: true, entryId: prev.entry_id, votedAt: prev.created_at },
      });
    }
  }
  if (db.prepare('SELECT 1 FROM votes WHERE employee_id = ?').get(employeeId)) {
    return res.status(409).json({ error: 'duplicate_employee', field: 'employeeId', message: '이미 투표에 참여한 사번입니다.' });
  }

  const votedAt = nowIso();
  try {
    db.prepare('INSERT INTO votes (entry_id, name, employee_id, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      entry.id, name, employeeId, ip, cleanLine(req.get('user-agent'), 300), votedAt,
    );
  } catch (err) {
    if (/UNIQUE/i.test(err.message)) {
      return res.status(409).json({ error: 'duplicate_employee', field: 'employeeId', message: '이미 투표에 참여한 사번입니다.' });
    }
    throw err;
  }
  res.status(201).json({ ok: true, entryId: entry.id, title: entry.title, votedAt });
});

// ---------------------------------------------------------------------------
// Admin API — every route below requires the admin session
// ---------------------------------------------------------------------------
const loginLimiter = rateLimiter({ limit: 10, windowMs: 10 * 60 * 1000 });

app.post('/api/admin/login', express.json({ limit: '10kb' }), (req, res) => {
  if (!loginLimiter(clientIp(req))) {
    return res.status(429).json({ error: 'rate_limited', message: '로그인 시도가 너무 많습니다. 10분 뒤에 다시 시도해 주세요.' });
  }
  if (!auth.checkPassword(req.body && req.body.password)) {
    return res.status(401).json({ error: 'wrong_password', message: '비밀번호가 올바르지 않습니다.' });
  }
  auth.issue(res, COOKIE_SECURE || req.secure);
  res.json({ ok: true });
});

app.post('/api/admin/logout', (req, res) => {
  auth.clear(res);
  res.json({ ok: true });
});

app.get('/api/admin/session', (req, res) => res.json({ admin: auth.isAdmin(req) }));

const admin = express.Router();
admin.use(auth.requireAdmin);

const upload = multer({
  dest: TMP_DIR,
  defParamCharset: 'utf8',
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: MAX_PAGES + 1, fields: 20, fieldSize: 64 * 1024 },
  fileFilter(req, file, cb) {
    if (images.MIME_EXT[file.mimetype]) return cb(null, true);
    cb(httpError(400, `이미지 파일(JPG, PNG, WEBP, GIF)만 올릴 수 있습니다: ${file.originalname}`));
  },
});
const entryUpload = upload.fields([
  { name: 'pages', maxCount: MAX_PAGES },
  { name: 'cover', maxCount: 1 },
]);

admin.get('/overview', (req, res) => {
  const counts = voteCounts();
  const entries = listEntries({ includeEmpty: true }).map((e) => ({ ...e, votes: counts[e.id] || 0 }));
  const titles = Object.fromEntries(entries.map((e) => [e.id, e]));
  const votes = db
    .prepare('SELECT id, entry_id, name, employee_id, ip, created_at FROM votes ORDER BY id DESC')
    .all()
    .map((v) => ({
      id: v.id,
      entryId: v.entry_id,
      entryNo: titles[v.entry_id] ? titles[v.entry_id].no : null,
      entryTitle: titles[v.entry_id] ? titles[v.entry_id].title : '(삭제된 작품)',
      name: v.name,
      employeeId: v.employee_id,
      ip: v.ip,
      createdAt: v.created_at,
    }));
  const s = readSettings();
  res.json({
    settings: {
      title: s.title,
      subtitle: s.subtitle,
      votingOpen: s.votingOpen === '1',
      votingEnds: s.votingEnds || null,
      showResults: s.showResults === '1',
    },
    status: publicSettings(),
    entries,
    votes,
    totalVotes: votes.length,
    uniqueIps: new Set(votes.map((v) => v.ip)).size,
    yourIp: clientIp(req),
    ipLimit: IP_LIMIT,
    imageProcessing: images.hasSharp(),
    limits: { maxFileMb: MAX_FILE_MB, maxPages: MAX_PAGES },
  });
});

admin.put('/settings', express.json({ limit: '20kb' }), (req, res) => {
  const b = req.body || {};
  const title = cleanLine(b.title, 80);
  const subtitle = cleanText(b.subtitle, 300).replace(/\s*\n\s*/g, ' ');
  if (!title) throw httpError(400, '공모전 제목을 입력해 주세요.');
  let votingEnds = '';
  if (b.votingEnds) {
    const t = Date.parse(b.votingEnds);
    if (!Number.isFinite(t)) throw httpError(400, '마감 일시 형식이 올바르지 않습니다.');
    votingEnds = new Date(t).toISOString();
  }
  const set = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  tx(db, () => {
    set.run('title', title);
    set.run('subtitle', subtitle);
    set.run('votingOpen', b.votingOpen ? '1' : '0');
    set.run('votingEnds', votingEnds);
    set.run('showResults', b.showResults ? '1' : '0');
  });
  res.json({ ok: true, status: publicSettings() });
});

admin.get('/entries/:id', (req, res) => {
  const id = Number(req.params.id);
  const e = listEntries({ includeEmpty: true }).find((x) => x.id === id);
  if (!e) throw httpError(404, '작품을 찾을 수 없습니다.');
  const pages = db
    .prepare('SELECT file, width, height FROM pages WHERE entry_id = ? ORDER BY idx')
    .all(id)
    .map((p) => ({ url: mediaUrl(id, p.file), width: p.width, height: p.height }));
  res.json({ entry: { ...e, pages } });
});

admin.post('/entries', entryUpload, async (req, res, next) => {
  const pages = (req.files && req.files.pages) || [];
  const cover = req.files && req.files.cover ? req.files.cover[0] : null;
  try {
    const fields = readEntryFields(req.body || {});
    if (!pages.length) throw httpError(400, '원고 이미지를 1장 이상 올려 주세요.');
    const now = nowIso();
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM entries').get().m;
    const id = Number(
      db.prepare('INSERT INTO entries (title, author, description, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(fields.title, fields.author, fields.description, maxOrder + 1, now, now).lastInsertRowid,
    );
    try {
      await withMediaLock(() => saveMedia(id, { pages, cover }));
    } catch (err) {
      db.prepare('DELETE FROM entries WHERE id = ?').run(id);
      fs.rmSync(entryDir(id), { recursive: true, force: true });
      throw err;
    }
    res.status(201).json({ ok: true, id });
  } catch (err) {
    next(err);
  } finally {
    removeTmp([...pages, cover]);
  }
});

admin.put('/entries/:id', entryUpload, async (req, res, next) => {
  const pages = (req.files && req.files.pages) || [];
  const cover = req.files && req.files.cover ? req.files.cover[0] : null;
  try {
    const id = Number(req.params.id);
    if (!db.prepare('SELECT 1 FROM entries WHERE id = ?').get(id)) throw httpError(404, '작품을 찾을 수 없습니다.');
    const fields = readEntryFields(req.body || {});
    db.prepare('UPDATE entries SET title = ?, author = ?, description = ?, updated_at = ? WHERE id = ?').run(
      fields.title, fields.author, fields.description, nowIso(), id,
    );
    const removeCover = /^(1|true|on)$/i.test(String((req.body && req.body.removeCover) || ''));
    if (pages.length || cover || removeCover) {
      await withMediaLock(() => saveMedia(id, { pages, cover, removeCover }));
    }
    res.json({ ok: true, id });
  } catch (err) {
    next(err);
  } finally {
    removeTmp([...pages, cover]);
  }
});

admin.post('/entries/:id/move', express.json({ limit: '1kb' }), (req, res) => {
  const id = Number(req.params.id);
  const dir = Number(req.body && req.body.dir) < 0 ? -1 : 1;
  tx(db, () => {
    const ids = normalizeOrder();
    const i = ids.indexOf(id);
    if (i < 0) throw httpError(404, '작품을 찾을 수 없습니다.');
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    const upd = db.prepare('UPDATE entries SET sort_order = ? WHERE id = ?');
    upd.run(j + 1, ids[i]);
    upd.run(i + 1, ids[j]);
  });
  res.json({ ok: true });
});

admin.delete('/entries/:id', (req, res) => {
  const id = Number(req.params.id);
  const info = db.prepare('DELETE FROM entries WHERE id = ?').run(id); // pages & votes cascade
  if (!info.changes) throw httpError(404, '작품을 찾을 수 없습니다.');
  fs.rmSync(entryDir(id), { recursive: true, force: true });
  normalizeOrder();
  res.json({ ok: true });
});

admin.delete('/votes/:id', (req, res) => {
  const info = db.prepare('DELETE FROM votes WHERE id = ?').run(Number(req.params.id));
  if (!info.changes) throw httpError(404, '투표 기록을 찾을 수 없습니다.');
  res.json({ ok: true });
});

admin.post('/votes/reset', express.json({ limit: '1kb' }), (req, res) => {
  if (!req.body || req.body.confirm !== '초기화') throw httpError(400, '확인 문구가 일치하지 않습니다.');
  const info = db.prepare('DELETE FROM votes').run();
  res.json({ ok: true, deleted: info.changes });
});

admin.get('/votes.csv', (req, res) => {
  const entries = Object.fromEntries(listEntries({ includeEmpty: true }).map((e) => [e.id, e]));
  const rows = db
    .prepare('SELECT * FROM votes ORDER BY id')
    .all()
    .map((v, i) => {
      const e = entries[v.entry_id] || {};
      return [i + 1, formatLocal(v.created_at), v.name, v.employee_id, e.no ?? '', e.title ?? '', e.author ?? '', v.ip];
    });
  sendCsv(res, `투표명단_${formatLocal(nowIso()).slice(0, 10)}.csv`, ['번호', `투표시각(${DISPLAY_TZ})`, '이름', '사번', '작품번호', '작품명', '작가', 'IP'], rows);
});

admin.get('/results.csv', (req, res) => {
  const counts = voteCounts();
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const ranked = listEntries({ includeEmpty: true })
    .map((e) => ({ ...e, votes: counts[e.id] || 0 }))
    .sort((a, b) => b.votes - a.votes || a.no - b.no);
  let rank = 0;
  let last = null;
  const rows = ranked.map((e, i) => {
    if (e.votes !== last) { rank = i + 1; last = e.votes; }
    return [rank, e.no, e.title, e.author, e.votes, total ? ((e.votes / total) * 100).toFixed(1) + '%' : '0%'];
  });
  sendCsv(res, `투표결과_${formatLocal(nowIso()).slice(0, 10)}.csv`, ['순위', '작품번호', '작품명', '작가', '득표수', '득표율'], rows);
});

app.use('/api/admin', admin);

app.use('/api', (req, res) => res.status(404).json({ error: 'not_found', message: '요청한 API가 없습니다.' }));

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  let status = err.status || err.statusCode || 500;
  let message = err.message;
  if (err instanceof multer.MulterError) {
    status = 400;
    message = {
      LIMIT_FILE_SIZE: `파일 하나의 크기는 ${MAX_FILE_MB}MB 이하여야 합니다. (${err.field || ''})`,
      LIMIT_FILE_COUNT: `한 번에 올릴 수 있는 이미지는 최대 ${MAX_PAGES}장입니다.`,
      LIMIT_UNEXPECTED_FILE: '허용되지 않은 파일 필드입니다.',
    }[err.code] || '파일 업로드에 실패했습니다.';
  } else if (err.type === 'entity.parse.failed') {
    message = '요청 형식이 올바르지 않습니다.';
  } else if (err.type === 'entity.too.large') {
    message = '요청이 너무 큽니다.';
  }
  if (status >= 500) {
    console.error(err);
    message = '서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
  }
  if (res.headersSent) return;
  if (req.path.startsWith('/api/')) return res.status(status).json({ error: 'error', message });
  res.status(status).type('text').send(status === 404 ? 'Not Found' : message);
});

const server = app.listen(PORT, HOST, () => {
  console.log(`[webtoon-contest] http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT} 에서 실행 중`);
  console.log(`[webtoon-contest] 데이터 폴더: ${DATA_DIR} · IP 중복 방지: ${IP_LIMIT ? '켜짐' : '꺼짐'} · 이미지 처리: ${images.hasSharp() ? 'sharp' : '원본 사용'}`);
});
server.requestTimeout = 15 * 60 * 1000; // large uploads on slow networks

function shutdown() {
  server.close(() => {
    try { db.close(); } catch { /* already closed */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
