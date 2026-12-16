'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

let sharp = null;
try {
  sharp = require('sharp');
  sharp.cache(false);
  sharp.concurrency(1);
} catch (err) {
  console.warn('[images] sharp를 불러오지 못해 미리보기 이미지 생성 없이 원본만 사용합니다:', err.message);
}

const PREVIEW_WIDTH = 480;
const PREVIEW_MAX_HEIGHT = 2400;
const COVER_WIDTH = 900;
const PIXEL_LIMIT = 1_000_000_000; // tall webtoon strips can be huge

const MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const FORMAT_EXT = { jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' };

const naturalCompare = (a, b) => a.localeCompare(b, 'ko', { numeric: true, sensitivity: 'base' });

function token() {
  return Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
}

function moveFile(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    fs.copyFileSync(src, dest);
    fs.unlinkSync(src);
  }
}

/** Reads size/format; throws a user-facing error when the file is not a readable image. */
async function inspect(file) {
  if (!sharp) return { width: null, height: null, ext: MIME_EXT[file.mimetype] || 'jpg' };
  try {
    const meta = await sharp(file.path, { limitInputPixels: PIXEL_LIMIT }).metadata();
    const ext = FORMAT_EXT[meta.format];
    if (!ext) throw new Error('unsupported');
    const height = meta.pageHeight && meta.pages > 1 ? meta.pageHeight : meta.height;
    return { width: meta.width, height, ext };
  } catch {
    const e = new Error(`이미지 파일을 읽을 수 없습니다: ${file.originalname}`);
    e.status = 400;
    throw e;
  }
}

/**
 * Moves uploaded page images into the entry folder (sorted by file name)
 * and returns [{file, width, height}] in reading order.
 */
async function storePages(files, entryDir) {
  fs.mkdirSync(entryDir, { recursive: true });
  const sorted = [...files].sort((a, b) => naturalCompare(a.originalname, b.originalname));
  const ver = token();
  const out = [];
  for (let i = 0; i < sorted.length; i++) {
    const f = sorted[i];
    const info = await inspect(f);
    const name = `p-${ver}-${String(i + 1).padStart(3, '0')}.${info.ext}`;
    moveFile(f.path, path.join(entryDir, name));
    out.push({ file: name, width: info.width, height: info.height });
  }
  return out;
}

/**
 * Builds a narrow vertical strip from the first pages. The gallery card shows the
 * top of it and slowly pans down on hover — the "preview before you click".
 */
async function buildPreview(pages, entryDir) {
  if (!sharp || !pages.length) return pages[0] ? pages[0].file : null;
  const parts = [];
  let total = 0;
  for (const p of pages) {
    if (total >= PREVIEW_MAX_HEIGHT) break;
    if (!p.width || !p.height) continue;
    const scaledH = Math.max(1, Math.round((p.height * PREVIEW_WIDTH) / p.width));
    const take = Math.min(scaledH, PREVIEW_MAX_HEIGHT - total);
    const buf = await sharp(path.join(entryDir, p.file), { limitInputPixels: PIXEL_LIMIT })
      .flatten({ background: '#ffffff' })
      .resize({ width: PREVIEW_WIDTH, height: scaledH, fit: 'fill' })
      .extract({ left: 0, top: 0, width: PREVIEW_WIDTH, height: take })
      .png()
      .toBuffer();
    parts.push({ input: buf, top: total, left: 0 });
    total += take;
  }
  if (!parts.length) return pages[0].file;
  const name = `preview-${token()}.jpg`;
  await sharp({ create: { width: PREVIEW_WIDTH, height: total, channels: 3, background: '#ffffff' } })
    .composite(parts)
    .jpeg({ quality: 80, mozjpeg: true })
    .toFile(path.join(entryDir, name));
  return name;
}

/** Stores an optional cover image (resized for the gallery). */
async function storeCover(file, entryDir) {
  fs.mkdirSync(entryDir, { recursive: true });
  const info = await inspect(file);
  if (!sharp) {
    const name = `cover-${token()}.${info.ext}`;
    moveFile(file.path, path.join(entryDir, name));
    return name;
  }
  const name = `cover-${token()}.jpg`;
  await sharp(file.path, { limitInputPixels: PIXEL_LIMIT })
    .flatten({ background: '#ffffff' })
    .resize({ width: COVER_WIDTH, withoutEnlargement: true })
    .jpeg({ quality: 84, mozjpeg: true })
    .toFile(path.join(entryDir, name));
  fs.rmSync(file.path, { force: true });
  return name;
}

/** Deletes files in entryDir that are no longer referenced. */
function prune(entryDir, keep) {
  if (!fs.existsSync(entryDir)) return;
  const keepSet = new Set(keep.filter(Boolean));
  for (const name of fs.readdirSync(entryDir)) {
    if (!keepSet.has(name)) fs.rmSync(path.join(entryDir, name), { force: true, recursive: true });
  }
}

module.exports = { storePages, buildPreview, storeCover, prune, MIME_EXT, hasSharp: () => Boolean(sharp) };
