'use strict';
// DM-player 自己的下载：网页里的视频、音频（普通文件和 m3u8 视频流），以及下载新版安装包
const { net, session } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * DM-player 自己发请求用的独立网络通道（不装扩展）。
 * 浏览器会话里装了申请 webRequest 权限的扩展（油小猴、AdGuard 等）后，Electron 从程序里发到这个会话的请求会全部失败（net::ERR_FAILED），
 * 所以检查更新、下载视频都走这个通道，需要登录信息时把浏览器里的 cookie 带上。
 */
let plainSes = null;
function plain() {
  if (!plainSes) plainSes = session.fromPartition('dmp-net'); // 不以 persist: 开头：只在内存里，不留数据
  return plainSes;
}
async function withBrowserCookies(ses, url, headers) {
  const h = Object.assign({}, headers || {});
  const has = (k) => Object.keys(h).some((x) => x.toLowerCase() === k && h[x]);
  if (ses && !has('cookie')) {
    try { const c = (await ses.cookies.get({ url })).map((x) => `${x.name}=${x.value}`).join('; '); if (c) h.Cookie = c; } catch (_) { /* ignore */ }
  }
  if (ses && !has('user-agent')) { try { h['User-Agent'] = ses.getUserAgent(); } catch (_) { /* ignore */ } }
  return h;
}

/** 发请求（系统代理、证书和浏览器一样）。onData 有值时边下边交出数据，否则返回整个内容 */
async function request(ses, url, headers, onData, signal) {
  headers = await withBrowserCookies(ses, url, headers);
  return new Promise((resolve, reject) => {
    const req = net.request({ url, session: plain(), redirect: 'follow' });
    for (const [k, v] of Object.entries(headers || {})) if (v) { try { req.setHeader(k, v); } catch (_) { /* 有些头不让改 */ } }
    const abort = () => { try { req.abort(); } catch (_) { /* ignore */ } reject(new Error('已取消')); };
    if (signal) { if (signal.aborted) return abort(); signal.addEventListener('abort', abort, { once: true }); }
    req.on('response', (res) => {
      if (res.statusCode >= 400) { res.resume && res.resume(); return reject(new Error('服务器返回 HTTP ' + res.statusCode)); }
      const h = (k) => { const v = res.headers[k]; return Array.isArray(v) ? v[0] : v; };
      const total = Number(h('content-length')) || 0;
      const chunks = [];
      res.on('data', (c) => { if (onData) onData(c, total); else chunks.push(c); });
      res.on('end', () => resolve(onData ? { total } : Buffer.concat(chunks)));
      res.on('error', reject);
      res.on('aborted', () => reject(new Error('连接中断')));
    });
    req.on('error', reject);
    req.end();
  });
}

const safeName = (s) => String(s || '').replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'video';

/** 同名文件已存在时改成 “名字 (2).mp4” */
function uniquePath(dir, name) {
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name);
  for (let i = 2; fs.existsSync(p) || fs.existsSync(p + '.part'); i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}

// ---------- m3u8 ----------
function parseM3u8(text, base) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim());
  const abs = (u) => new URL(u, base).href;
  // 主列表：选码率最高的
  if (lines.some((l) => l.startsWith('#EXT-X-STREAM-INF'))) {
    let best = null;
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
      const bw = Number((/BANDWIDTH=(\d+)/.exec(lines[i]) || [])[1]) || 0;
      let j = i + 1;
      while (j < lines.length && (!lines[j] || lines[j].startsWith('#'))) j++;
      if (j < lines.length && (!best || bw > best.bw)) best = { bw, url: abs(lines[j]) };
    }
    return { master: best && best.url };
  }
  const segs = [];
  let key = null, map = null, seq = Number((/#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(text) || [])[1]) || 0, dur = 0;
  for (const l of lines) {
    if (l.startsWith('#EXT-X-KEY')) {
      const m = /METHOD=([^,]+)/.exec(l), u = /URI="([^"]+)"/.exec(l), iv = /IV=0x([0-9a-f]+)/i.exec(l);
      key = m && m[1] !== 'NONE' ? { method: m[1], uri: u ? abs(u[1]) : null, iv: iv ? iv[1] : null } : null;
    } else if (l.startsWith('#EXT-X-MAP')) {
      const u = /URI="([^"]+)"/.exec(l);
      if (u) map = abs(u[1]);
    } else if (l.startsWith('#EXTINF')) {
      dur += parseFloat(l.slice(8)) || 0;
    } else if (l && !l.startsWith('#')) {
      segs.push({ url: abs(l), key, seq: seq++ });
    }
  }
  return { segs, map, duration: dur, live: !/#EXT-X-ENDLIST/.test(text) };
}

/**
 * 下载一个视频或音频。job = { url, referer, cookie, ua, dir, name, isHls }
 * 进度通过 job.onProgress({ done, total, speed }) 告诉界面；job.signal 用来取消
 */
async function download(ses, job) {
  const headers = { Referer: job.referer || '', Cookie: job.cookie || '', 'User-Agent': job.ua || '' };
  fs.mkdirSync(job.dir, { recursive: true });
  const report = mkReporter(job);
  if (job.isHls) return downloadHls(ses, job, headers, report);
  const file = uniquePath(job.dir, safeName(job.name));
  const part = file + '.part';
  const out = fs.createWriteStream(part);
  let done = 0;
  try {
    await request(ses, job.url, headers, (c, total) => { out.write(c); done += c.length; report(done, total); }, job.signal);
    await new Promise((r) => out.end(r));
    fs.renameSync(part, file);
    report(done, done, true);
    return file;
  } catch (e) {
    out.destroy();
    try { fs.unlinkSync(part); } catch (_) { /* ignore */ }
    throw e;
  }
}

async function downloadHls(ses, job, headers, report) {
  let url = job.url;
  let pl = parseM3u8((await request(ses, url, headers, null, job.signal)).toString('utf8'), url);
  if (pl.master) { url = pl.master; pl = parseM3u8((await request(ses, url, headers, null, job.signal)).toString('utf8'), url); }
  if (!pl.segs || !pl.segs.length) throw new Error('这个视频流里没有找到分段');
  if (pl.live) throw new Error('这是直播流，没法下载完整视频');
  const ext = pl.map ? '.mp4' : '.ts'; // fMP4 分段拼起来就是 mp4；普通分段是 ts（DM-player 和大多数播放器都能播）
  const file = uniquePath(job.dir, safeName(job.name).replace(/\.(m3u8|mp4|ts)$/i, '') + ext);
  const part = file + '.part';
  const fd = fs.openSync(part, 'w');
  const keys = new Map();
  const getKey = async (k) => {
    if (!keys.has(k.uri)) keys.set(k.uri, await request(ses, k.uri, headers, null, job.signal));
    return keys.get(k.uri);
  };
  try {
    if (pl.map) fs.writeSync(fd, await request(ses, pl.map, headers, null, job.signal));
    const n = pl.segs.length;
    const results = new Array(n);
    let next = 0, written = 0, bytes = 0;
    const fetchSeg = async (i) => {
      const s = pl.segs[i];
      for (let attempt = 0; ; attempt++) {
        try {
          let data = await request(ses, s.url, headers, null, job.signal);
          if (s.key && s.key.method === 'AES-128' && s.key.uri) {
            const iv = Buffer.alloc(16);
            if (s.key.iv) Buffer.from(s.key.iv.padStart(32, '0'), 'hex').copy(iv);
            else iv.writeUInt32BE(s.seq, 12);
            const d = crypto.createDecipheriv('aes-128-cbc', await getKey(s.key), iv);
            data = Buffer.concat([d.update(data), d.final()]);
          }
          return data;
        } catch (e) {
          if (job.signal && job.signal.aborted) throw e;
          if (attempt >= 3) throw new Error(`第 ${i + 1} 段下载失败：${e.message}`);
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        }
      }
    };
    const worker = async () => {
      while (next < n) {
        const i = next++;
        results[i] = await fetchSeg(i);
        bytes += results[i].length;
        // 按顺序写入文件，写完就释放内存
        while (written < n && results[written]) { fs.writeSync(fd, results[written]); results[written] = true; written++; }
        report(bytes, 0, false, written, n);
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, n) }, worker));
    fs.closeSync(fd);
    fs.renameSync(part, file);
    report(bytes, bytes, true, n, n);
    return file;
  } catch (e) {
    try { fs.closeSync(fd); } catch (_) { /* ignore */ }
    try { fs.unlinkSync(part); } catch (_) { /* ignore */ }
    throw e;
  }
}

function mkReporter(job) {
  let last = 0, lastBytes = 0, lastAt = Date.now(), speed = 0;
  return (done, total, final, seg, segs) => {
    const now = Date.now();
    if (!final && now - last < 300) return;
    if (now - lastAt >= 1000) { speed = (done - lastBytes) * 1000 / (now - lastAt); lastBytes = done; lastAt = now; }
    last = now;
    if (job.onProgress) job.onProgress({ done, total, speed, seg, segs });
  };
}

// ---------- 检查更新：读 GitHub 仓库里的版本号和更新说明 ----------
function cmpVer(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}
function parseChangelog(text) {
  const out = [];
  for (const block of String(text).split(/^## /m).slice(1)) {
    const [head, ...lines] = block.split(/\r?\n/);
    const m = /^(\d+\.\d+\.\d+)\s*[（(]([^）)]*)[）)]/.exec(head.trim());
    if (m) out.push({ version: m[1], date: m[2], items: lines.filter((l) => /^\s*-\s+/.test(l)).map((l) => l.replace(/^\s*-\s+/, '').trim()) });
  }
  return out;
}

module.exports = { request, download, parseM3u8, safeName, uniquePath, cmpVer, parseChangelog };
