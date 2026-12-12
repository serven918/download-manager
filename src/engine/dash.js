'use strict';

// DASH 视频（B 站等）：视频、音频是两个单独的 .m4s 文件。
// 先读每条流的开头判断是视频还是音频、清晰度多少，挑最好的视频 + 音频，
// 各自多线程下载（可断点续传），最后合并成一个 MP4。
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { Download, buildHeaders } = require('./downloader');
const { netFetch } = require('./net');
const { probeHead, muxAV } = require('./mp4mux');
const { sleep } = require('./util');

const HEAD_BYTES = 256 * 1024;

async function probeStream(url, headers) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await netFetch(url, { headers: buildHeaders(headers, { Range: `bytes=0-${HEAD_BYTES - 1}` }), signal: ctrl.signal, redirect: 'follow' });
      if (!res.ok) {
        const e = new Error(`HTTP ${res.status}`);
        e.status = res.status;
        throw e;
      }
      let size = -1;
      const m = /\/(\d+)\s*$/.exec(res.headers.get('content-range') || '');
      if (m) size = Number(m[1]);
      else if (res.headers.get('content-length')) size = Number(res.headers.get('content-length'));
      const buf = Buffer.from(await res.arrayBuffer());
      const info = probeHead(buf);
      return info ? { url, size, ...info } : null;
    } catch (e) {
      if (e.status === 403 || e.status === 404 || e.status === 410) return { url, error: e.message };
      if (attempt === 2) return { url, error: e.message };
      await sleep(800);
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

class DashDownload {
  constructor(task, { limiter, onProbed } = {}) {
    this.task = task;
    this.limiter = limiter;
    this.onProbed = onProbed;
    this.subs = [];
    this.stopped = false;
  }

  get partsDir() {
    return path.join(this.task.dir, this.task.filename + '.dm.parts');
  }

  run() {
    this.promise = this._run();
    return this.promise;
  }

  // 从候选流里挑出最清晰的视频和音频
  async pick() {
    const t = this.task;
    const urls = (t.dash && t.dash.urls) || [t.url];
    const infos = (await Promise.all(urls.map((u) => probeStream(u, t.headers)))).filter(Boolean);
    const ok = infos.filter((i) => !i.error);
    if (!ok.length) {
      const err = infos.find((i) => i.error);
      const e = new Error(err ? `无法读取视频：${err.error}（链接可能已过期，请回网页刷新后重新下载）` : '没有找到可下载的音视频流');
      e.fatal = true;
      throw e;
    }
    const videos = ok.filter((i) => i.handler === 'vide').sort((a, b) => b.width * b.height - a.width * a.height || b.size - a.size);
    const audios = ok.filter((i) => i.handler === 'soun').sort((a, b) => b.size - a.size);
    if (!videos.length && !audios.length) {
      const e = new Error('没有找到视频或音频轨道');
      e.fatal = true;
      throw e;
    }
    const tracks = {};
    if (videos[0]) tracks.video = { url: videos[0].url, size: videos[0].size, width: videos[0].width, height: videos[0].height, fragmented: videos[0].fragmented };
    if (audios[0]) tracks.audio = { url: audios[0].url, size: audios[0].size, fragmented: audios[0].fragmented };
    t.dash = { ...(t.dash || {}), urls, tracks, sub: {} };
    if (!/\.mp4$/i.test(t.filename) && !t.userFilename) t.filename = t.filename.replace(/\.[a-z0-9]{1,8}$/i, '') + '.mp4';
    if (this.onProbed) this.onProbed(t);
  }

  async _run() {
    const t = this.task;
    fs.mkdirSync(t.dir, { recursive: true });
    if (!t.dash || !t.dash.tracks) await this.pick();
    if (this.stopped) return 'paused';
    fs.mkdirSync(this.partsDir, { recursive: true });

    const tracks = t.dash.tracks;
    const kinds = Object.keys(tracks); // video / audio
    const threads = Math.max(2, t.threads || 8);
    // 线程按大小分给视频和音频
    const total = kinds.reduce((a, k) => a + Math.max(1, tracks[k].size), 0);
    for (const k of kinds) {
      if (!t.dash.sub[k]) {
        t.dash.sub[k] = {
          url: tracks[k].url, dir: this.partsDir, filename: `${k}.m4s`, userFilename: true,
          threads: Math.max(1, Math.round((threads * Math.max(1, tracks[k].size)) / total)),
          headers: t.headers, segments: [], downloaded: 0, size: undefined, done: false,
        };
      }
    }
    t.size = kinds.reduce((a, k) => a + (tracks[k].size > 0 ? tracks[k].size : 0), 0) || -1;
    t.resumable = true;

    const update = () => { t.downloaded = kinds.reduce((a, k) => a + (t.dash.sub[k].done ? Math.max(0, t.dash.sub[k].size || 0) : t.dash.sub[k].downloaded || 0), 0); };
    update();
    const timer = setInterval(update, 300);
    try {
      const results = await Promise.all(kinds.map(async (k) => {
        const sub = t.dash.sub[k];
        if (sub.done && fs.existsSync(path.join(this.partsDir, sub.filename))) return 'done';
        sub.done = false;
        const d = new Download(sub, { limiter: this.limiter });
        this.subs.push(d);
        const r = await d.run();
        if (r === 'done') sub.done = true;
        return r;
      }));
      update();
      if (this.stopped || results.some((r) => r !== 'done')) return 'paused';
    } catch (e) {
      for (const d of this.subs) d.stop();
      throw e;
    } finally {
      clearInterval(timer);
    }

    // 合并
    let finalName = t.filename;
    const ext = path.extname(finalName);
    const base = path.basename(finalName, ext);
    for (let n = 1; fs.existsSync(path.join(t.dir, finalName)); n++) finalName = `${base} (${n})${ext}`;
    const out = path.join(t.dir, finalName + '.merging');
    const vFile = tracks.video && path.join(this.partsDir, t.dash.sub.video.filename);
    const aFile = tracks.audio && path.join(this.partsDir, t.dash.sub.audio.filename);
    if (vFile && aFile) {
      t.merging = true;
      try {
        await muxAV(vFile, aFile, out);
      } catch (e) {
        throw new Error('合并音视频失败：' + e.message);
      } finally {
        t.merging = false;
      }
    } else {
      // 只有一条流：直接改名
      fs.renameSync(vFile || aFile, out);
    }
    fs.renameSync(out, path.join(t.dir, finalName));
    await fsp.rm(this.partsDir, { recursive: true, force: true });
    t.filename = finalName;
    t.size = fs.statSync(path.join(t.dir, finalName)).size;
    t.downloaded = t.size;
    return 'done';
  }

  async stop() {
    this.stopped = true;
    await Promise.all(this.subs.map((d) => d.stop()));
    if (this.promise) await this.promise.catch(() => {});
  }
}

module.exports = { DashDownload, probeStream };
