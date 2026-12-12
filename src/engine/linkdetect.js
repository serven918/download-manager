'use strict';

// 判断一个复制的地址是不是“能下载的地址”
const path = require('path');
const { probeUrl } = require('./downloader');

// 明显是网页的扩展名，不当作下载
const PAGE_EXTS = new Set('html htm shtml xhtml php asp aspx jsp jspx cgi pl do action cfm json xml js css map txt md'.split(' '));
const DOWNLOAD_TYPES =
  /^(application\/(octet-stream|zip|x-|vnd\.|pdf|msword|gzip|java-archive|epub)|video\/|audio\/|image\/(?!svg))/i;

function extOf(url) {
  try {
    return path.posix.extname(new URL(url).pathname).slice(1).toLowerCase();
  } catch (_) {
    return '';
  }
}

/**
 * @returns {Promise<null | { url, kind }>} 能下载时返回任务信息，否则 null
 */
async function classifyUrl(url, settings, probe = probeUrl) {
  if (!/^https?:\/\/\S+$/i.test(url)) return null;
  let host = '';
  try { host = new URL(url).hostname; } catch (_) { return null; }
  if (!host) return null;
  const ext = extOf(url);
  if (ext === 'm3u8') return { url, kind: 'hls' };
  const types = new Set(String(settings.fileTypes || '').toLowerCase().split(/[\s,;]+/).filter(Boolean));
  if (types.has(ext)) return { url, kind: 'file' };
  if (PAGE_EXTS.has(ext) || !settings.clipboardSmart) return null;
  // 没有扩展名（例如 download?id=123）：问一下服务器是不是文件
  try {
    const info = await probe(url, {}, 6000);
    if (/mpegurl/i.test(info.contentType)) return { url, kind: 'hls' };
    if (info.attachment) return { url, kind: 'file' };
    if (DOWNLOAD_TYPES.test(info.contentType || '')) return { url, kind: 'file' };
  } catch (_) { /* 访问失败就当不是 */ }
  return null;
}

module.exports = { classifyUrl, extOf };
