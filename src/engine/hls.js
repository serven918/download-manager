'use strict';

// HLS（m3u8）视频流下载：选最高画质、多线程下载分片、AES-128 解密、按分片断点续传、合并成 .ts / .mp4
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { buildHeaders } = require('./downloader');
const { netFetch } = require('./net');
const { sleep, nameFromUrl } = require('./util');

const MAX_RETRY = 6;
const IDLE_TIMEOUT = 30000;

function parseAttrs(s) {
  const out = {};
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
  let m;
  while ((m = re.exec(s))) out[m[1]] = m[2].replace(/^"|"$/g, '');
  return out;
}

function parseByteRange(s, fallbackStart) {
  if (!s) return null;
  const [len, off] = s.split('@');
  const start = off != null && off !== '' ? Number(off) : fallbackStart;
  return { start, end: start + Number(len) - 1 };
}

function parsePlaylist(text, baseUrl) {
  if (!/^﻿?#EXTM3U/.test(text.trim())) throw new Error('不是有效的 m3u8 播放列表');
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const variants = [];
  const segments = [];
  let key = null;
  let map = null;
  let mediaSeq = 0;
  let ended = false;
  let inf = null;
  let stream = null;
  let range = null;
  let lastEnd = 0;
  let duration = 0;
  for (const line of lines) {
    if (line.startsWith('#EXT-X-STREAM-INF:')) { stream = parseAttrs(line.slice(18)); continue; }
    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) { mediaSeq = parseInt(line.slice(22), 10) || 0; continue; }
    if (line.startsWith('#EXT-X-KEY:')) {
      const a = parseAttrs(line.slice(11));
      key = !a.METHOD || a.METHOD === 'NONE' ? null : { method: a.METHOD, uri: a.URI ? new URL(a.URI, baseUrl).href : '', iv: a.IV || null };
      continue;
    }
    if (line.startsWith('#EXT-X-MAP:')) {
      const a = parseAttrs(line.slice(11));
      map = { url: new URL(a.URI, baseUrl).href, range: parseByteRange(a.BYTERANGE, 0) };
      continue;
    }
    if (line.startsWith('#EXTINF:')) { inf = parseFloat(line.slice(8)) || 0; continue; }
    if (line.startsWith('#EXT-X-BYTERANGE:')) {
      range = parseByteRange(line.slice(17), lastEnd);
      lastEnd = range.end + 1;
      continue;
    }
    if (line === '#EXT-X-ENDLIST') { ended = true; continue; }
    if (line.startsWith('#')) continue;
    const url = new URL(line, baseUrl).href;
    if (stream) {
      variants.push({ url, bandwidth: Number(stream.BANDWIDTH) || 0, resolution: stream.RESOLUTION || '', codecs: stream.CODECS || '' });
      stream = null;
      continue;
    }
    segments.push({ url, duration: inf || 0, seq: mediaSeq + segments.length, key, range });
    duration += inf || 0;
    inf = null;
    range = null;
  }
  if (variants.length) return { master: true, variants: variants.sort((a, b) => b.bandwidth - a.bandwidth) };
  return { master: false, segments, map, ended, duration };
}

async function fetchText(url, headers, signal) {
  const res = await netFetch(url, { headers: buildHeaders(headers), signal, redirect: 'follow' });
  if (!res.ok) {
    const e = new Error(`获取播放列表失败：HTTP ${res.status}`);
    e.fatal = res.status >= 400 && res.status < 500;
    throw e;
  }
  return { text: await res.text(), url: res.url || url };
}

// 读取播放列表；主列表会自动选最高画质
async function loadMediaPlaylist(url, headers, signal) {
  let r = await fetchText(url, headers, signal);
  let pl = parsePlaylist(r.text, r.url);
  let variant = null;
  if (pl.master) {
    variant = pl.variants[0];
    r = await fetchText(variant.url, headers, signal);
    pl = parsePlaylist(r.text, r.url);
    if (pl.master) throw new Error('播放列表嵌套过深');
  }
  return { pl, mediaUrl: r.url, variant };
}

function hlsBaseName(name) {
  return String(name || 'video').replace(/\.(m3u8|m3u|ts|mp4)$/i, '') || 'video';
}

async function probeHls(url, headers) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const { pl, variant } = await loadMediaPlaylist(url, headers, ctrl.signal);
    return {
      hls: true,
      live: !pl.ended,
      segments: pl.segments.length,
      duration: pl.duration,
      resolution: variant ? variant.resolution : '',
      encrypted: pl.segments.some((s) => s.key),
      filename: hlsBaseName(nameFromUrl(url)) + (pl.map ? '.mp4' : '.ts'),
      size: -1,
      resumable: true,
    };
  } finally {
    clearTimeout(timer);
  }
}

class HlsDownload {
  constructor(task, { limiter, onProbed } = {}) {
    this.task = task;
    this.limiter = limiter;
    this.onProbed = onProbed;
    this.controllers = new Set();
    this.keys = new Map();
    this.stopped = false;
    this.failed = null;
  }

  get partsDir() {
    return path.join(this.task.dir, this.task.filename + '.dm.parts');
  }

  segPath(i) {
    return path.join(this.partsDir, String(i).padStart(6, '0') + '.seg');
  }

  run() {
    this.promise = this._run();
    return this.promise;
  }

  async resolve() {
    const t = this.task;
    const ctrl = new AbortController();
    this.controllers.add(ctrl);
    try {
      const { pl, mediaUrl, variant } = await loadMediaPlaylist(t.url, t.headers, ctrl.signal);
      if (!pl.ended) {
        const e = new Error('这是直播流，暂不支持下载');
        e.fatal = true;
        throw e;
      }
      if (!pl.segments.length) throw new Error('播放列表里没有视频分片');
      const bad = pl.segments.find((s) => s.key && s.key.method !== 'AES-128');
      if (bad) {
        const e = new Error(`视频使用了 ${bad.key.method} 加密（DRM 保护），无法下载`);
        e.fatal = true;
        throw e;
      }
      const prev = t.hls;
      if (prev && prev.total && prev.total !== pl.segments.length) {
        // 播放列表变了，旧分片作废
        await fsp.rm(this.partsDir, { recursive: true, force: true });
      }
      if (!prev) {
        const ext = pl.map ? '.mp4' : '.ts';
        t.filename = hlsBaseName(t.filename) + ext;
        if (this.onProbed) this.onProbed(t);
      }
      t.hls = {
        total: pl.segments.length,
        duration: Math.round(pl.duration),
        resolution: variant ? variant.resolution : (prev && prev.resolution) || '',
        encrypted: pl.segments.some((s) => s.key),
        done: 0,
      };
      t.finalUrl = mediaUrl;
      t.resumable = true;
      t.size = -1;
      this.pl = pl;
    } finally {
      this.controllers.delete(ctrl);
    }
  }

  async _run() {
    const t = this.task;
    fs.mkdirSync(t.dir, { recursive: true });
    await this.resolve();
    if (this.stopped) return 'paused';
    fs.mkdirSync(this.partsDir, { recursive: true });

    const segs = this.pl.segments;
    this.done = new Uint8Array(segs.length); // 0 未下 1 完成 2 下载中
    let bytes = 0;
    for (let i = 0; i < segs.length; i++) {
      try {
        const st = fs.statSync(this.segPath(i));
        this.done[i] = 1;
        bytes += st.size;
      } catch (_) { /* 未下载 */ }
    }
    t.downloaded = bytes;
    t.hls.done = this.done.reduce((a, v) => a + (v === 1 ? 1 : 0), 0);
    t.hlsMap = this.done;

    if (this.pl.map) {
      const initPath = path.join(this.partsDir, 'init.seg');
      if (!fs.existsSync(initPath)) {
        const buf = await this.fetchWithRetry({ url: this.pl.map.url, range: this.pl.map.range, key: null });
        if (this.stopped) return 'paused';
        await fsp.writeFile(initPath, buf);
      }
    }

    let cursor = 0;
    const threads = Math.max(1, Math.min(32, t.threads || 8));
    let nextLane = 0;
    const worker = async () => {
      const lane = nextLane++;
      while (!this.stopped && !this.failed) {
        while (cursor < segs.length && this.done[cursor] !== 0) cursor++;
        if (cursor >= segs.length) return;
        const i = cursor++;
        this.done[i] = 2;
        try {
          const buf = await this.fetchWithRetry(segs[i], lane);
          if (this.stopped) { this.done[i] = 0; return; }
          const tmp = this.segPath(i) + '.tmp';
          await fsp.writeFile(tmp, buf);
          await fsp.rename(tmp, this.segPath(i));
          this.done[i] = 1;
          t.hls.done += 1;
        } catch (e) {
          this.done[i] = 0;
          if (!this.stopped && !this.failed) {
            this.failed = e;
            for (const c of this.controllers) c.abort();
          }
        }
      }
    };
    await Promise.all(Array.from({ length: threads }, worker));
    if (this.stopped) return 'paused';
    if (this.failed) throw this.failed;

    // 合并
    let finalName = t.filename;
    const ext = path.extname(finalName);
    const base = path.basename(finalName, ext);
    for (let n = 1; fs.existsSync(path.join(t.dir, finalName)); n++) finalName = `${base} (${n})${ext}`;
    const out = await fsp.open(path.join(t.dir, finalName + '.merging'), 'w');
    try {
      const list = (this.pl.map ? [path.join(this.partsDir, 'init.seg')] : []).concat(segs.map((_, i) => this.segPath(i)));
      for (const f of list) await out.write(await fsp.readFile(f));
    } finally {
      await out.close();
    }
    fs.renameSync(path.join(t.dir, finalName + '.merging'), path.join(t.dir, finalName));
    await fsp.rm(this.partsDir, { recursive: true, force: true });
    t.filename = finalName;
    t.size = fs.statSync(path.join(t.dir, finalName)).size;
    t.downloaded = t.size;
    delete t.hlsMap;
    return 'done';
  }

  async getKey(uri) {
    if (this.keys.has(uri)) return this.keys.get(uri);
    const ctrl = new AbortController();
    this.controllers.add(ctrl);
    try {
      const res = await netFetch(uri, { headers: buildHeaders(this.task.headers), signal: ctrl.signal });
      if (!res.ok) throw new Error(`获取解密密钥失败：HTTP ${res.status}`);
      const key = Buffer.from(await res.arrayBuffer());
      if (key.length !== 16) {
        const e = new Error('解密密钥格式不对，可能受 DRM 保护');
        e.fatal = true;
        throw e;
      }
      this.keys.set(uri, key);
      return key;
    } finally {
      this.controllers.delete(ctrl);
    }
  }

  async fetchWithRetry(seg, lane = 0) {
    let attempts = 0;
    while (true) {
      try {
        let buf = await this.fetchBuffer(seg, lane);
        if (seg.key) {
          const key = await this.getKey(seg.key.uri);
          let iv;
          if (seg.key.iv) iv = Buffer.from(seg.key.iv.replace(/^0x/i, '').padStart(32, '0'), 'hex');
          else { iv = Buffer.alloc(16); iv.writeUInt32BE(seg.seq >>> 0, 12); }
          const d = crypto.createDecipheriv('aes-128-cbc', key, iv);
          buf = Buffer.concat([d.update(buf), d.final()]);
        }
        return buf;
      } catch (e) {
        if (this.stopped || this.failed) throw e;
        if (e.fatal || ++attempts > MAX_RETRY) throw e;
        await sleep(Math.min(8000, 800 * attempts));
      }
    }
  }

  async fetchBuffer(seg, lane = 0) {
    const t = this.task;
    const ctrl = new AbortController();
    this.controllers.add(ctrl);
    let idle = setTimeout(() => ctrl.abort(), IDLE_TIMEOUT);
    let got = 0;
    try {
      const extra = seg.range ? { Range: `bytes=${seg.range.start}-${seg.range.end}` } : {};
      const res = await netFetch(seg.url, { headers: buildHeaders(t.headers, extra), signal: ctrl.signal, redirect: 'follow', lane });
      if (!res.ok) {
        const e = new Error(`下载分片失败：HTTP ${res.status}`);
        e.fatal = res.status === 401 || res.status === 403 || res.status === 404 || res.status === 410;
        throw e;
      }
      const chunks = [];
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        clearTimeout(idle);
        idle = setTimeout(() => ctrl.abort(), IDLE_TIMEOUT);
        if (this.limiter) await this.limiter.consume(value.byteLength);
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        got += value.byteLength;
        t.downloaded += value.byteLength;
        if (this.stopped) { reader.cancel().catch(() => {}); throw new Error('stopped'); }
      }
      if (got === 0) throw new Error('分片为空');
      return Buffer.concat(chunks);
    } catch (e) {
      t.downloaded -= got; // 没下完的分片不计入
      throw e;
    } finally {
      clearTimeout(idle);
      this.controllers.delete(ctrl);
      ctrl.abort();
    }
  }

  async stop() {
    this.stopped = true;
    for (const c of this.controllers) c.abort();
    if (this.promise) await this.promise.catch(() => {});
  }
}

module.exports = { HlsDownload, parsePlaylist, probeHls, hlsBaseName };
