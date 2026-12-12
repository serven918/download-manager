'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function parseDisposition(header) {
  if (!header) return null;
  let m = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(header);
  if (m) {
    try {
      return decodeURIComponent(m[2].trim().replace(/^"|"$/g, ''));
    } catch (_) { /* 继续尝试普通 filename */ }
  }
  m = /filename\s*=\s*"([^"]+)"/i.exec(header) || /filename\s*=\s*([^;]+)/i.exec(header);
  if (m) {
    const raw = m[1].trim();
    // 有些服务器直接把 UTF-8 字节塞进 latin1 头里
    try {
      const fixed = Buffer.from(raw, 'latin1').toString('utf8');
      if (!fixed.includes('�')) return fixed;
    } catch (_) { /* ignore */ }
    return raw;
  }
  return null;
}

function nameFromUrl(u) {
  try {
    const p = new URL(u).pathname;
    const last = p.split('/').filter(Boolean).pop() || '';
    return decodeURIComponent(last) || null;
  } catch (_) {
    return null;
  }
}

function sanitizeFilename(name) {
  let n = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim();
  if (!n) n = 'download';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) n = '_' + n;
  if (n.length > 200) {
    const ext = path.extname(n).slice(0, 20);
    n = n.slice(0, 200 - ext.length) + ext;
  }
  return n;
}

// 找一个不与现有文件、临时文件、其他任务冲突的文件名
function uniqueFilename(dir, name, reserved = new Set()) {
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  let candidate = name;
  let i = 0;
  const taken = (c) =>
    fs.existsSync(path.join(dir, c)) ||
    fs.existsSync(path.join(dir, c + '.dm')) ||
    reserved.has(path.join(dir, c).toLowerCase());
  while (taken(candidate)) {
    i += 1;
    candidate = `${base} (${i})${ext}`;
  }
  return candidate;
}

// 服务器没给扩展名时，按文件类型补上
const MIME_EXT = {
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/x-flv': 'flv', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi', 'video/x-ms-wmv': 'wmv', 'video/mp2t': 'ts', 'video/3gpp': '3gp', 'video/mpeg': 'mpg',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg',
  'audio/opus': 'opus', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/webm': 'weba',
  'application/pdf': 'pdf', 'application/zip': 'zip', 'application/x-zip-compressed': 'zip', 'application/x-rar-compressed': 'rar',
  'application/vnd.rar': 'rar', 'application/x-7z-compressed': '7z', 'application/gzip': 'gz', 'application/x-gzip': 'gz',
  'application/vnd.android.package-archive': 'apk', 'application/x-msdownload': 'exe', 'application/x-msi': 'msi',
  'application/x-iso9660-image': 'iso', 'application/epub+zip': 'epub', 'application/x-bittorrent': 'torrent',
  'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp', 'image/avif': 'avif',
  'text/csv': 'csv', 'text/plain': 'txt', 'application/json': 'json', 'text/html': 'html', 'application/xhtml+xml': 'html',
};
function ensureExtension(name, contentType) {
  if (/\.[a-z0-9]{1,8}$/i.test(name)) return name;
  const ext = MIME_EXT[String(contentType || '').split(';')[0].trim().toLowerCase()];
  return ext ? `${name}.${ext}` : name;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { DEFAULT_UA, parseDisposition, nameFromUrl, sanitizeFilename, uniqueFilename, ensureExtension, MIME_EXT, sleep };
