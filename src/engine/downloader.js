'use strict';

/** 出错说明：被拒绝、找不到时说清楚原因和怎么办（安卓 DM 的 Http.java 里是同样的话） */
function httpMsg(status) {
  const m = `服务器返回 HTTP ${status}`;
  if (status === 401 || status === 403) return m + '：网站拒绝了下载。下载链接可能已经过期，或者网站只允许在它自己的页面里下载：回到网页重新点一次下载链接试试';
  if (status === 404 || status === 410) return m + '：文件不存在或已被删除';
  return m;
}

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { DEFAULT_UA, parseDisposition, nameFromUrl, sanitizeFilename, ensureExtension, sleep } = require('./util');
const { netFetch, friendlyError } = require('./net');

const MIN_SPLIT = 512 * 1024; // 剩余不足 2×此值的分段不再拆分
const MAX_RETRY = 6;
const IDLE_TIMEOUT = 30000; // 30 秒没有数据就重连

function buildHeaders(taskHeaders, extra) {
  const h = { 'User-Agent': DEFAULT_UA, 'Accept-Encoding': 'identity', ...(taskHeaders || {}), ...(extra || {}) };
  for (const k of Object.keys(h)) if (h[k] == null || h[k] === '') delete h[k];
  return h;
}

// 探测文件信息：大小、是否支持分段、文件名、跳转后的地址
async function probeUrl(url, headers, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await netFetch(url, {
      headers: buildHeaders(headers, { Range: 'bytes=0-' }),
      signal: ctrl.signal,
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(httpMsg(res.status));
    let size = -1;
    let resumable = false;
    if (res.status === 206) {
      const m = /\/(\d+)\s*$/.exec(res.headers.get('content-range') || '');
      if (m) {
        size = Number(m[1]);
        resumable = true;
      }
    } else {
      const cl = res.headers.get('content-length');
      if (cl) size = Number(cl);
      resumable = /bytes/i.test(res.headers.get('accept-ranges') || '') && size > 0;
    }
    if (!(size > 0)) resumable = false;
    const disposition = res.headers.get('content-disposition') || '';
    const filename =
      parseDisposition(disposition) || nameFromUrl(res.url) || nameFromUrl(url) || 'download';
    try { await res.body?.cancel(); } catch (_) { /* ignore */ }
    ctrl.abort();
    return {
      size,
      resumable,
      filename: ensureExtension(sanitizeFilename(filename), res.headers.get('content-type')),
      finalUrl: res.url || url,
      contentType: res.headers.get('content-type') || '',
      attachment: /attachment|filename/i.test(disposition),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 一个下载任务的执行器。直接读写 task 对象（segments / downloaded / size 等），
 * 由 Manager 负责持久化，所以中途退出也能断点续传。
 */
class Download {
  constructor(task, { limiter, onProbed } = {}) {
    this.task = task;
    this.limiter = limiter;
    this.onProbed = onProbed;
    this.controllers = new Set();
    this.stopped = false;
    this.failed = null;
    this.fh = null;
  }

  get partPath() {
    return path.join(this.task.dir, this.task.filename + '.dm');
  }

  async probe() {
    const t = this.task;
    const info = await probeUrl(t.url, t.headers);
    if (/mpegurl/i.test(info.contentType)) {
      const e = new Error('IS_HLS');
      e.code = 'IS_HLS';
      throw e;
    }
    t.size = info.size;
    t.resumable = info.resumable;
    t.finalUrl = info.finalUrl;
    if (!t.userFilename) t.filename = info.filename;
    else t.filename = ensureExtension(t.filename, info.contentType);
    if (this.onProbed) this.onProbed(t); // 由 Manager 处理重名
    t.segments = [{ start: 0, end: t.size > 0 ? t.size - 1 : -1, pos: 0 }];
    t.downloaded = 0;
  }

  run() {
    this.promise = this._run();
    return this.promise;
  }

  async _run() {
    const t = this.task;
    fs.mkdirSync(t.dir, { recursive: true });
    if (!t.segments || !t.segments.length || !(t.size > 0 || t.size === -1)) {
      await this.probe();
    }
    if (this.stopped) return 'paused';

    let exists = fs.existsSync(this.partPath);
    if (!exists || !t.resumable) {
      // 临时文件丢了或不支持续传：从头开始
      t.segments = [{ start: 0, end: t.size > 0 ? t.size - 1 : -1, pos: 0 }];
      if (exists && !t.resumable) { fs.unlinkSync(this.partPath); exists = false; }
    }
    for (const s of t.segments) delete s.active;
    t.downloaded = t.segments.reduce((a, s) => a + (s.pos - s.start), 0);

    this.fh = await fsp.open(this.partPath, exists ? 'r+' : 'w+');
    try {
      if (!exists && t.size > 0 && t.resumable) await this.fh.truncate(t.size);
      if (t.resumable) {
        try {
          await this.runSegmented();
        } catch (e) {
          if (e.code !== 'NORANGE') throw e;
          // 探测时说支持分段，实际不支持：退回单线程
          t.resumable = false;
          this.failed = null;
          await this.runSingle();
        }
      } else {
        await this.runSingle();
      }
    } finally {
      await this.fh.close().catch(() => {});
      this.fh = null;
    }
    if (this.stopped) return 'paused';

    const st = fs.statSync(this.partPath);
    if (t.size > 0 && st.size !== t.size) throw new Error(`文件大小不符（${st.size} / ${t.size}）`);
    if (t.size <= 0) t.size = st.size;
    let finalPath = path.join(t.dir, t.filename);
    if (fs.existsSync(finalPath)) {
      const ext = path.extname(t.filename);
      const base = path.basename(t.filename, ext);
      let i = 1;
      while (fs.existsSync(path.join(t.dir, `${base} (${i})${ext}`))) i++;
      t.filename = `${base} (${i})${ext}`;
      finalPath = path.join(t.dir, t.filename);
    }
    fs.renameSync(this.partPath, finalPath);
    t.downloaded = t.size;
    return 'done';
  }

  // 把剩余最多的分段一分为二，交给空闲线程（动态分段）
  split() {
    let best = null;
    let bestRemain = 0;
    for (const s of this.task.segments) {
      const remain = s.end - s.pos + 1;
      if (remain > bestRemain) { best = s; bestRemain = remain; }
    }
    if (!best || bestRemain < MIN_SPLIT * 2) return null;
    const mid = best.pos + Math.floor(bestRemain / 2);
    const seg = { start: mid, end: best.end, pos: mid };
    best.end = mid - 1;
    this.task.segments.push(seg);
    this.task.segments.sort((a, b) => a.start - b.start);
    return seg;
  }

  async runSegmented() {
    const t = this.task;
    const threads = Math.max(1, Math.min(32, t.threads || 8));
    let nextLane = 0;
    const worker = async () => {
      const lane = nextLane++;
      while (!this.stopped && !this.failed) {
        let seg = t.segments.find((s) => s.pos <= s.end && !s.active);
        if (!seg) seg = this.split();
        if (!seg) return;
        seg.active = true;
        try {
          await this.fetchSegment(seg, lane);
        } catch (e) {
          if (!this.stopped && !this.failed) {
            this.failed = e;
            for (const c of this.controllers) c.abort();
          }
        } finally {
          delete seg.active;
        }
      }
    };
    await Promise.all(Array.from({ length: threads }, worker));
    if (this.failed && !this.stopped) throw this.failed;
  }

  async fetchSegment(seg, lane = 0) {
    let attempts = 0;
    while (seg.pos <= seg.end && !this.stopped && !this.failed) {
      let got = 0;
      try {
        got = await this.streamRange(seg, lane);
      } catch (e) {
        if (this.stopped || this.failed) return;
        if (e.code === 'NORANGE' || e.fatal) throw e;
      }
      if (got > 0) attempts = 0;
      else if (seg.pos <= seg.end) {
        attempts += 1;
        if (attempts > MAX_RETRY) throw new Error('多次重试仍无法连接服务器');
        await sleep(Math.min(8000, 800 * attempts));
      }
    }
  }

  async streamRange(seg, lane = 0) {
    const t = this.task;
    const ctrl = new AbortController();
    this.controllers.add(ctrl);
    let idle = setTimeout(() => ctrl.abort(), IDLE_TIMEOUT);
    const kick = () => { clearTimeout(idle); idle = setTimeout(() => ctrl.abort(), IDLE_TIMEOUT); };
    let read = 0;
    try {
      const res = await netFetch(t.finalUrl || t.url, {
        headers: buildHeaders(t.headers, { Range: `bytes=${seg.pos}-${seg.end}` }),
        signal: ctrl.signal,
        redirect: 'follow',
        lane,
      });
      if (res.status === 200 && seg.pos !== 0) {
        const e = new Error('服务器不支持分段下载');
        e.code = 'NORANGE';
        throw e;
      }
      if (res.status !== 206 && res.status !== 200) {
        const e = new Error(httpMsg(res.status));
        e.fatal = res.status === 404 || res.status === 410 || res.status === 403 || res.status === 401;
        throw e;
      }
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        kick();
        let buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        if (this.limiter) await this.limiter.consume(buf.length);
        // 拆分可能在等待期间缩短了 seg.end，必须在这里重新计算
        const remain = seg.end - seg.pos + 1;
        if (remain <= 0) break;
        if (buf.length > remain) buf = buf.subarray(0, remain);
        const at = seg.pos;
        seg.pos += buf.length; // 先占位，防止拆分点落在正在写的数据里
        t.downloaded += buf.length;
        read += buf.length;
        await this.fh.write(buf, 0, buf.length, at);
        if (seg.pos > seg.end || this.stopped) break;
      }
      reader.cancel().catch(() => {});
      return read;
    } finally {
      clearTimeout(idle);
      this.controllers.delete(ctrl);
      ctrl.abort();
    }
  }

  // 不支持分段时：单连接下载，失败只能从头再来
  async runSingle() {
    const t = this.task;
    let attempts = 0;
    while (!this.stopped) {
      t.downloaded = 0;
      t.segments = [{ start: 0, end: t.size > 0 ? t.size - 1 : -1, pos: 0 }];
      await this.fh.truncate(0);
      try {
        await this.streamAll();
        return;
      } catch (e) {
        if (this.stopped) return;
        if (e.fatal || ++attempts > MAX_RETRY) throw e;
        await sleep(Math.min(8000, 800 * attempts));
      }
    }
  }

  async streamAll() {
    const t = this.task;
    const seg = t.segments[0];
    const ctrl = new AbortController();
    this.controllers.add(ctrl);
    let idle = setTimeout(() => ctrl.abort(), IDLE_TIMEOUT);
    try {
      const res = await netFetch(t.finalUrl || t.url, { headers: buildHeaders(t.headers), signal: ctrl.signal, redirect: 'follow' });
      if (!res.ok) {
        const e = new Error(httpMsg(res.status));
        e.fatal = res.status >= 400 && res.status < 500;
        throw e;
      }
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        clearTimeout(idle);
        idle = setTimeout(() => ctrl.abort(), IDLE_TIMEOUT);
        const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        if (this.limiter) await this.limiter.consume(buf.length);
        const at = seg.pos;
        seg.pos += buf.length;
        t.downloaded += buf.length;
        await this.fh.write(buf, 0, buf.length, at);
        if (this.stopped) { reader.cancel().catch(() => {}); return; }
      }
      if (t.size > 0 && seg.pos < t.size) throw new Error('连接提前断开');
      if (t.size <= 0) seg.end = seg.pos - 1;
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

module.exports = { Download, probeUrl, buildHeaders };
