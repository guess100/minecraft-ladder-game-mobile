'use strict';
// 하루 한 번: 보존 기간이 지난 결과 삭제, 잊힌 진행 종료, 백업.
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_RETENTION_DAYS = 90;
const IDLE_LIVE_DAYS = 14;
const KEEP_BACKUPS = 7;

function runMaintenance(db, mgr, dataDir, log = () => {}) {
  const now = Date.now();
  const days = Math.max(1, Number(db.setting('retentionDays', DEFAULT_RETENTION_DAYS)) || DEFAULT_RETENTION_DAYS);

  // 2주 동안 아무도 손대지 않은 진행은 끝낸다(참가 코드를 계속 붙잡고 있으므로).
  // 시작한 때가 아니라 마지막 움직임으로 잰다: 전날 미리 열어 둔 발표나 코드를 먼저 나눠 준 발표가 한창일 때 끝나면 안 된다.
  for (const s of [...mgr.live.values()]) {
    if (now - s.lastActive > IDLE_LIVE_DAYS * 86400000) {
      s.end();
      db.audit(null, 'session.autoend', s.id);
    }
  }
  const old = db.all("SELECT id FROM sessions WHERE status='ended' AND ended_at < ?", now - days * 86400000);
  for (const r of old) db.run('DELETE FROM sessions WHERE id=?', r.id);
  if (old.length) db.audit(null, 'retention.delete', `${old.length}건`);
  db.run('DELETE FROM auth_sessions WHERE expires_at < ?', now);
  db.run('DELETE FROM invites WHERE expires_at < ?', now - 30 * 86400000);
  db.run('DELETE FROM resets WHERE expires_at < ?', now);
  db.run('DELETE FROM audit_log WHERE at < ?', now - 365 * 86400000);
  // 어느 발표 자료에서도 쓰지 않는 이미지 정리(올린 지, 또는 쓰던 자료를 지운 지 하루가 지난 것만).
  const used = new Set();
  const collect = (json) => {
    for (const m of String(json).matchAll(/"imageId":"([A-Za-z0-9_-]+)"/g)) used.add(m[1]);
  };
  for (const r of db.all('SELECT slides FROM presentations')) collect(r.slides);
  for (const r of db.all('SELECT slides FROM sessions')) collect(r.slides);
  for (const r of db.all('SELECT id FROM images WHERE created_at < ?', now - 86400000)) if (!used.has(r.id)) db.run('DELETE FROM images WHERE id=?', r.id);

  // 백업: 날짜별 파일로 복사하고 최근 7개만 남긴다.
  try {
    const dir = path.join(dataDir, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const name = `livepoll-${new Date(now).toISOString().slice(0, 10)}.db`;
    const file = path.join(dir, name);
    if (fs.existsSync(file)) fs.unlinkSync(file);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const files = fs.readdirSync(dir).filter((f) => /^livepoll-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
    for (const f of files.slice(0, Math.max(0, files.length - KEEP_BACKUPS))) fs.unlinkSync(path.join(dir, f));
  } catch (e) {
    log('백업 실패: ' + e.message);
  }
  return { deleted: old.length, retentionDays: days };
}

module.exports = { runMaintenance, DEFAULT_RETENTION_DAYS };
