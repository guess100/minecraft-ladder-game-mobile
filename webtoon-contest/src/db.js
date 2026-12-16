'use strict';

const { DatabaseSync } = require('node:sqlite');

const DEFAULT_SETTINGS = {
  title: '2026 사내 웹툰 공모전',
  subtitle: '동료들이 직접 그리고 쓴 이야기를 감상하고, 가장 마음에 드는 작품에 한 표를 주세요.',
  votingOpen: '1',
  votingEnds: '',
  showResults: '0',
};

function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS entries (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      title        TEXT NOT NULL,
      author       TEXT NOT NULL,
      description  TEXT NOT NULL DEFAULT '',
      sort_order   INTEGER NOT NULL DEFAULT 0,
      page_count   INTEGER NOT NULL DEFAULT 0,
      preview_file TEXT,
      cover_file   TEXT,
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pages (
      entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      idx      INTEGER NOT NULL,
      file     TEXT NOT NULL,
      width    INTEGER,
      height   INTEGER,
      PRIMARY KEY (entry_id, idx)
    );

    CREATE TABLE IF NOT EXISTS votes (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id    INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      name        TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      ip          TEXT NOT NULL,
      user_agent  TEXT NOT NULL DEFAULT '',
      created_at  TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS votes_employee ON votes(employee_id);
    CREATE INDEX IF NOT EXISTS votes_ip ON votes(ip);
    CREATE INDEX IF NOT EXISTS votes_entry ON votes(entry_id);
  `);

  const insertDefault = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insertDefault.run(k, v);
  return db;
}

/** Runs fn inside a transaction; fn must be synchronous. */
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { openDb, tx, DEFAULT_SETTINGS };
