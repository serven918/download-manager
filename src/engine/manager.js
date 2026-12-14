'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { Download } = require('./downloader');
const { HlsDownload, hlsBaseName } = require('./hls');
const { DashDownload } = require('./dash');
const { Throttle } = require('./throttle');
const { sanitizeFilename, uniqueFilename, nameFromUrl } = require('./util');
const { friendlyError } = require('./net');

const DEFAULT_SETTINGS = {
  lang: 'auto', // 界面语言：auto 跟随系统 / zh / en / ko
  downloadDir: '',
  threads: 8,
  maxConcurrent: 3,
  speedLimitKB: 0,
  clipboardMonitor: true,
  clipboardAction: 'prompt',
  clipboardSmart: true,
  silentBrowserAdd: false,
  notifyOnComplete: true,
  autoStart: false, // 开机时自动启动（在托盘里，不弹窗口）
  shutdownAlways: false, // 每次下载全部完成后自动关机
  deleteFilesDefault: false,
  allowExtChange: false,
  floatMode: 'always',
  lastSeenVersion: '',
  floatPos: null,
  fileTypes:
    'zip rar 7z tar gz bz2 xz iso exe msi apk dmg pkg deb rpm ' +
    'mp4 mkv avi mov wmv flv webm m4v rmvb rm 3gp mpg mpeg ts m2ts vob ' +
    'mp3 flac wav aac m4a ogg oga opus wma ape amr m4b mid ' +
    'pdf doc docx xls xlsx ppt pptx epub torrent bin img',
  schedule: { enabled: false, start: '02:00', stop: '07:00' },
  extensionPort: 6801,
};

class Manager extends EventEmitter {
  constructor(dataDir, defaultDownloadDir) {
    super();
    this.dataDir = dataDir;
    this.tasksFile = path.join(dataDir, 'tasks.json');
    this.trashFile = path.join(dataDir, 'trash.json'); // 已删除的任务（可以重新下载；在“已删除”里再删就永久删除）
    this.settingsFile = path.join(dataDir, 'settings.json');
    fs.mkdirSync(dataDir, { recursive: true });

    this.settings = { ...DEFAULT_SETTINGS, ...this.readJson(this.settingsFile, {}) };
    this.settings.schedule = { ...DEFAULT_SETTINGS.schedule, ...(this.settings.schedule || {}) };
    if (!this.settings.downloadDir) this.settings.downloadDir = defaultDownloadDir;
    // 1.4.0：复制链接默认弹出新建窗口；悬浮窗默认随软件一起显示
    if (!this.settings.v140) {
      this.settings.clipboardAction = 'prompt';
      this.settings.floatMode = this.settings.floatOnClose === false ? 'never' : 'always';
      delete this.settings.floatOnClose;
      this.settings.v140 = true;
      try { this.writeJson(this.settingsFile, this.settings); } catch (_) { /* ignore */ }
    }
    // 老版本升级：把新增的音视频类型补进用户的捕获列表（不删用户自己加的）
    if (!this.settings.mediaTypesV2) {
      const have = new Set(String(this.settings.fileTypes || '').toLowerCase().split(/\s+/).filter(Boolean));
      const add = DEFAULT_SETTINGS.fileTypes.split(/\s+/).filter((x) => x && !have.has(x));
      this.settings.fileTypes = [...have, ...add].join(' ');
      this.settings.mediaTypesV2 = true;
      try { this.writeJson(this.settingsFile, this.settings); } catch (_) { /* 首次运行时目录可能还没写 */ }
    }
    // 1.8.4：浏览器里点下载一律弹出新建任务窗口，去掉“直接开始”选项（老设置里开着的关掉）
    if (!this.settings.promptAllV184) {
      this.settings.silentBrowserAdd = false;
      this.settings.promptAllV184 = true;
      try { this.writeJson(this.settingsFile, this.settings); } catch (_) { /* ignore */ }
    }

    this.tasks = this.readJson(this.tasksFile, []);
    this.trash = this.readJson(this.trashFile, []);
    if (!Array.isArray(this.trash)) this.trash = [];
    for (const t of this.tasks) {
      if (t.state === 'downloading') t.state = 'queued';
      t.speed = 0;
      t.eta = -1;
    }
    // 改名前（IDW）没下完的临时文件：.idw → .dm
    for (const t of this.tasks) {
      if (t.state === 'done' || !t.dir || !t.filename) continue;
      for (const [o, n] of [['.idw', '.dm'], ['.idw.parts', '.dm.parts']]) {
        const from = path.join(t.dir, t.filename + o);
        const to = path.join(t.dir, t.filename + n);
        try { if (fs.existsSync(from) && !fs.existsSync(to)) fs.renameSync(from, to); } catch (_) { /* ignore */ }
      }
    }
    this.active = new Map();
    this.limiter = new Throttle(this.settings.speedLimitKB * 1024);
    this.dirty = false;
    this.lastSample = new Map();
    this.lastScheduleKey = '';

    this.timer = setInterval(() => this.tick(), 500);
    this.saveTimer = setInterval(() => this.save(), 2000);
    this.scheduleTimer = setInterval(() => this.checkSchedule(), 15000);
    setImmediate(() => this.pump());
  }

  readJson(file, fallback) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (_) {
      return fallback;
    }
  }

  writeJson(file, data) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
    fs.renameSync(tmp, file);
  }

  save(force = false) {
    if (!this.dirty && !force && this.active.size === 0) return;
    this.dirty = false;
    const clean = this.tasks.map(({ speed, eta, hlsMap, ...rest }) => ({
      ...rest,
      segments: (rest.segments || []).map(({ start, end, pos }) => ({ start, end, pos })),
    }));
    try { this.writeJson(this.tasksFile, clean); } catch (e) { console.error('保存任务失败', e); }
  }

  getSettings() {
    return { ...this.settings };
  }

  updateSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    if (patch.schedule) this.settings.schedule = { ...this.settings.schedule, ...patch.schedule };
    this.settings.threads = Math.max(1, Math.min(32, Number(this.settings.threads) || 8));
    this.settings.maxConcurrent = Math.max(1, Math.min(10, Number(this.settings.maxConcurrent) || 3));
    this.settings.speedLimitKB = Math.max(0, Number(this.settings.speedLimitKB) || 0);
    this.limiter.setRate(this.settings.speedLimitKB * 1024);
    this.writeJson(this.settingsFile, this.settings);
    this.pump();
    this.emit('settings', this.getSettings());
    return this.getSettings();
  }

  reservedPaths(except) {
    const set = new Set();
    for (const t of this.tasks) {
      if (t !== except && t.state !== 'done' && t.filename) set.add(path.join(t.dir, t.filename).toLowerCase());
    }
    return set;
  }

  add({ url, filename, dir, threads, headers, start = true, size, resumable, kind, dashUrls }) {
    if (!/^https?:\/\//i.test(url || '')) throw new Error('只支持 http / https 链接');
    const task = {
      id: crypto.randomUUID(),
      url,
      finalUrl: null,
      dir: dir || this.settings.downloadDir,
      filename: sanitizeFilename(filename || nameFromUrl(url) || 'download'),
      userFilename: !!filename,
      threads: Number(threads) || this.settings.threads,
      headers: headers || {},
      size: undefined,
      resumable: resumable ?? null,
      downloaded: 0,
      segments: [],
      kind: kind === 'dash' ? 'dash' : kind === 'hls' || /\.m3u8(\?|#|$)/i.test(url) ? 'hls' : 'file',
      state: start ? 'queued' : 'paused',
      error: '',
      createdAt: Date.now(),
      completedAt: 0,
      speed: 0,
      eta: -1,
    };
    if (size > 0) task.sizeHint = size;
    if (task.kind === 'hls') task.filename = hlsBaseName(task.filename) + '.ts';
    if (task.kind === 'dash') {
      task.dash = { urls: [...new Set([url, ...(dashUrls || [])])].filter((u) => /^https?:\/\//i.test(u)) };
      task.filename = task.filename.replace(/\.(m4s|mp4|m4v|m4a)$/i, '') + '.mp4';
    }
    task.filename = uniqueFilename(task.dir, task.filename, this.reservedPaths());
    this.tasks.unshift(task);
    this.dirty = true;
    this.pump();
    this.emitUpdate();
    return task;
  }

  find(id) {
    return this.tasks.find((t) => t.id === id);
  }

  start(ids) {
    for (const id of [].concat(ids)) {
      const t = this.find(id);
      if (t && ['paused', 'error'].includes(t.state)) {
        t.state = 'queued';
        t.error = '';
      }
    }
    this.dirty = true;
    this.pump();
    this.emitUpdate();
  }

  async pause(ids) {
    const jobs = [];
    for (const id of [].concat(ids)) {
      const t = this.find(id);
      if (!t) continue;
      if (t.state === 'queued') t.state = 'paused';
      const d = this.active.get(id);
      if (d) {
        t._pauseTo = 'paused';
        jobs.push(d.stop());
      }
    }
    await Promise.all(jobs);
    this.dirty = true;
    this.emitUpdate();
  }

  startAll() {
    this.start(this.tasks.filter((t) => t.state !== 'done').map((t) => t.id));
  }

  async pauseAll() {
    await this.pause(this.tasks.filter((t) => t.state === 'downloading' || t.state === 'queued').map((t) => t.id));
  }

  async remove(ids, deleteFiles = false) {
    ids = [].concat(ids);
    this.emit('log', `删除任务 ${ids.join(',')} 同时删文件=${!!deleteFiles}`);
    await this.pause(ids);
    for (const id of ids) {
      const t = this.find(id);
      if (!t) continue;
      const part = path.join(t.dir, t.filename + '.dm');
      try { if (fs.existsSync(part)) fs.unlinkSync(part); } catch (_) { /* ignore */ }
      try { fs.rmSync(path.join(t.dir, t.filename + '.dm.parts'), { recursive: true, force: true }); } catch (_) { /* ignore */ }
      if (deleteFiles && t.state === 'done') {
        try { fs.unlinkSync(path.join(t.dir, t.filename)); } catch (_) { /* ignore */ }
      }
      this.tasks = this.tasks.filter((x) => x.id !== id);
      this.toTrash(t);
    }
    this.dirty = true;
    this.save(true);
    this.saveTrash();
    this.emitUpdate();
  }

  /** 已完成的任务，文件在电脑上被删掉了：自动放进“已删除”，返回挪了几个 */
  trashMissing() {
    const gone = this.tasks.filter((t) => t.state === 'done' && t.dir && t.filename && !fs.existsSync(path.join(t.dir, t.filename)));
    if (!gone.length) return 0;
    for (const t of gone) { this.toTrash(t); this.emit('log', `文件已被删除，任务放进已删除 [${t.id}] ${t.filename}`, t); }
    const ids = new Set(gone.map((t) => t.id));
    this.tasks = this.tasks.filter((t) => !ids.has(t.id));
    this.dirty = true;
    this.save(true);
    this.saveTrash();
    this.emitUpdate();
    return gone.length;
  }

  // ---------- 已删除 ----------
  /** 删除的任务放进“已删除”（只留重新下载需要的信息，最多 500 个） */
  toTrash(t) {
    const keep = { id: t.id, url: t.url, dir: t.dir, filename: t.filename, kind: t.kind || 'file', headers: t.headers, threads: t.threads,
      size: t.size > 0 ? t.size : t.sizeHint || -1, wasState: t.state, createdAt: t.createdAt, deletedAt: Date.now() };
    if (t.dash && t.dash.urls) keep.dash = { urls: t.dash.urls };
    this.trash = [keep, ...this.trash.filter((x) => x.id !== t.id)].slice(0, 500);
  }
  saveTrash() {
    try { this.writeJson(this.trashFile, this.trash); } catch (_) { /* ignore */ }
    this.emit('trash', this.trashSnapshot());
  }
  trashSnapshot() {
    return this.trash.map((x) => ({ id: x.id, url: x.url, dir: x.dir, filename: x.filename, kind: x.kind, size: x.size, downloaded: 0,
      state: 'deleted', wasState: x.wasState, createdAt: x.createdAt, deletedAt: x.deletedAt, speed: 0, eta: -1 }));
  }
  /** 从“已删除”里重新下载：回到任务列表，从头开始下载（同名文件还在时自动改名） */
  restoreFromTrash(ids) {
    ids = [].concat(ids);
    const back = [];
    for (const id of ids) {
      const x = this.trash.find((y) => y.id === id);
      if (!x) continue;
      this.trash = this.trash.filter((y) => y.id !== id);
      const t = { id: this.tasks.some((y) => y.id === x.id) ? crypto.randomUUID() : x.id, url: x.url, dir: x.dir, filename: x.filename, kind: x.kind, headers: x.headers, threads: x.threads,
        state: 'queued', segments: [], downloaded: 0, error: '', createdAt: Date.now(), completedAt: 0, speed: 0, eta: -1 };
      if (x.dash) t.dash = x.dash;
      if (fs.existsSync(path.join(t.dir, t.filename))) t.filename = uniqueFilename(t.dir, t.filename, this.reservedPaths(t));
      this.tasks.unshift(t);
      back.push(t.id);
      this.emit('log', `从已删除里重新下载 [${t.id}] ${t.filename}`, t);
    }
    this.dirty = true;
    this.save(true);
    this.saveTrash();
    this.pump();
    this.emitUpdate();
    return back;
  }
  /** 在“已删除”里再删：永久删除（只删记录，已下载的文件不动） */
  purgeTrash(ids) {
    const set = new Set([].concat(ids));
    this.trash = this.trash.filter((x) => !set.has(x.id));
    this.emit('log', `永久删除 ${set.size} 个已删除的任务`);
    this.saveTrash();
  }
  emptyTrash() {
    this.emit('log', `清空已删除（${this.trash.length} 个）`);
    this.trash = [];
    this.saveTrash();
  }

  // 重命名：已完成的改磁盘上的文件；没完成的连临时文件一起改
  async rename(id, newName) {
    const t = this.find(id);
    if (!t) throw new Error('任务不存在');
    const name = sanitizeFilename(String(newName || '').trim());
    if (!String(newName || '').trim()) throw new Error('文件名不能为空');
    if (name === t.filename) return t;
    if (this.active.has(id)) throw new Error('正在下载的任务请先暂停，再重命名');
    const target = path.join(t.dir, name);
    if (fs.existsSync(target) || fs.existsSync(target + '.dm') || this.reservedPaths(t).has(target.toLowerCase())) {
      throw new Error('该文件夹里已经有同名文件');
    }
    if (t.state === 'done') {
      const old = path.join(t.dir, t.filename);
      if (fs.existsSync(old)) fs.renameSync(old, target);
    } else {
      for (const suffix of ['.dm', '.dm.parts']) {
        const old = path.join(t.dir, t.filename + suffix);
        if (fs.existsSync(old)) fs.renameSync(old, target + suffix);
      }
    }
    t.filename = name;
    t.userFilename = true;
    this.dirty = true;
    this.save(true);
    this.emitUpdate();
    return t;
  }

  // 修改下载地址（链接过期时换新地址）
  setUrl(id, url) {
    const t = this.find(id);
    if (!t) throw new Error('任务不存在');
    url = String(url || '').trim();
    if (!/^https?:\/\/\S+$/i.test(url)) throw new Error('下载地址必须以 http:// 或 https:// 开头');
    if (url === t.url) return;
    if (this.active.has(id)) throw new Error('正在下载的任务请先暂停，再修改地址');
    t.url = url;
    t.finalUrl = null;
    if (t.kind === 'dash') t.dash = { urls: [url] };
    if (/\.m3u8(\?|#|$)/i.test(url)) t.kind = 'hls';
    this.dirty = true;
    this.save(true);
    this.emitUpdate();
  }

  // 重新下载：清掉进度从头开始；deleteFile=true 时先删掉已下载完成的文件
  async restart(id, { deleteFile = false } = {}) {
    const t = this.find(id);
    if (!t) return;
    await this.pause(id);
    try { fs.rmSync(path.join(t.dir, t.filename + '.dm'), { force: true }); } catch (_) { /* ignore */ }
    try { fs.rmSync(path.join(t.dir, t.filename + '.dm.parts'), { recursive: true, force: true }); } catch (_) { /* ignore */ }
    const finalPath = path.join(t.dir, t.filename);
    if (t.state === 'done' && fs.existsSync(finalPath)) {
      if (deleteFile) fs.rmSync(finalPath, { force: true });
      else t.filename = uniqueFilename(t.dir, t.filename, this.reservedPaths(t));
    }
    Object.assign(t, {
      state: 'queued', segments: [], downloaded: 0, size: undefined, finalUrl: null, resumable: null,
      error: '', completedAt: 0, speed: 0, eta: -1,
    });
    delete t.hls;
    delete t.hlsMap;
    if (t.dash) t.dash = { urls: t.dash.urls };
    this.dirty = true;
    this.save(true);
    this.pump();
    this.emitUpdate();
  }

  // 属性窗口用的详细信息
  details(id) {
    const t = this.find(id);
    if (!t) return null;
    const snap = this.snapshot().find((x) => x.id === id);
    const h = t.headers || {};
    const full = path.join(t.dir, t.filename);
    return {
      ...snap,
      finalUrl: t.finalUrl || '',
      referer: h.Referer || h.referer || '',
      hasCookie: !!(h.Cookie || h.cookie),
      userAgent: h['User-Agent'] || '',
      fullPath: full,
      fileExists: t.state === 'done' ? fs.existsSync(full) : fs.existsSync(full + '.dm') || fs.existsSync(full + '.dm.parts'),
    };
  }

  clearCompleted(deleteFiles = false) {
    if (deleteFiles) {
      for (const t of this.tasks) {
        if (t.state !== 'done') continue;
        try { fs.unlinkSync(path.join(t.dir, t.filename)); } catch (_) { /* 已被移走 */ }
      }
    }
    for (const t of this.tasks) if (t.state === 'done') this.toTrash(t);
    this.tasks = this.tasks.filter((t) => t.state !== 'done');
    this.dirty = true;
    this.save(true);
    this.saveTrash();
    this.emitUpdate();
  }

  pump() {
    if (this.closing) return;
    let running = this.active.size;
    // 先排的先下：列表是新的在前，所以倒序遍历
    for (let i = this.tasks.length - 1; i >= 0 && running < this.settings.maxConcurrent; i--) {
      const t = this.tasks[i];
      if (t.state === 'queued' && !this.active.has(t.id)) {
        this.launch(t);
        running++;
      }
    }
  }

  launch(task) {
    task.state = 'downloading';
    task.error = '';
    delete task._pauseTo;
    const Engine = task.kind === 'hls' ? HlsDownload : task.kind === 'dash' ? DashDownload : Download;
    const d = new Engine(task, {
      limiter: this.limiter,
      onProbed: (t) => {
        t.filename = uniqueFilename(t.dir, t.filename, this.reservedPaths(t));
        this.dirty = true;
      },
    });
    this.active.set(task.id, d);
    this.lastSample.set(task.id, { bytes: task.downloaded, time: Date.now() });
    this.emit('log', `开始下载 [${task.id}] ${task.filename} 类型=${task.kind} 已下=${task.downloaded} 大小=${task.size}`, task);
    d.run()
      .then((result) => {
        this.emit('log', `下载结束 [${task.id}] ${task.filename} 结果=${result}`, task);
        if (result === 'done') {
          task.state = 'done';
          task.completedAt = Date.now();
          this.emit('completed', task);
        } else {
          task.state = task._pauseTo || 'paused';
        }
      })
      .catch((e) => {
        if (e && e.code === 'IS_HLS') {
          // 链接其实是 m3u8 视频流，换 HLS 引擎重来
          task.kind = 'hls';
          task.segments = [];
          task.filename = hlsBaseName(task.filename) + '.ts';
          task._pauseTo = 'queued';
          task.state = 'queued';
          return;
        }
        task.state = 'error';
        task.error = friendlyError(e);
        this.emit('log', `下载出错 [${task.id}] ${task.filename}：${task.error}（${e && (e.code || e.message)}）`, task);
      })
      .finally(() => {
        delete task._pauseTo;
        task.speed = 0;
        task.eta = -1;
        this.active.delete(task.id);
        this.dirty = true;
        this.save(true);
        this.pump();
        this.emitUpdate();
        if (this.active.size === 0 && !this.tasks.some((t) => t.state === 'queued')) this.emit('idle');
      });
  }

  tick() {
    const now = Date.now();
    for (const [id] of this.active) {
      const t = this.find(id);
      if (!t) continue;
      const s = this.lastSample.get(id) || { bytes: t.downloaded, time: now };
      const dt = (now - s.time) / 1000;
      if (dt > 0) {
        const inst = Math.max(0, (t.downloaded - s.bytes) / dt);
        t.speed = t.speed ? t.speed * 0.7 + inst * 0.3 : inst;
        const total = t.kind === 'hls' ? this.hlsEstimate(t) : t.size;
        t.eta = total > 0 && t.speed > 1 ? Math.max(0, total - t.downloaded) / t.speed : -1;
      }
      this.lastSample.set(id, { bytes: t.downloaded, time: now });
    }
    if (this.active.size) this.emitUpdate();
  }

  hlsEstimate(t) {
    const h = t.hls;
    if (!h || !h.total) return -1;
    if (t.state === 'done') return t.size;
    if (!h.done) return -1;
    return Math.round((t.downloaded / Math.max(h.done, 1)) * h.total);
  }

  snapshot() {
    return this.tasks.map((t) => ({
      kind: t.kind || 'file',
      dash: t.dash && t.dash.tracks
        ? { width: t.dash.tracks.video ? t.dash.tracks.video.width : 0, height: t.dash.tracks.video ? t.dash.tracks.video.height : 0, audio: !!t.dash.tracks.audio, streams: (t.dash.urls || []).length, merging: !!t.merging }
        : t.kind === 'dash' ? { streams: ((t.dash && t.dash.urls) || []).length } : null,
      hls: t.hls ? { ...t.hls, map: t.hlsMap ? Array.from(t.hlsMap).join('') : '' } : null,
      sizeEstimated: t.kind === 'hls' && t.state !== 'done',
      id: t.id,
      url: t.url,
      dir: t.dir,
      filename: t.filename,
      size: t.kind === 'hls' && t.state !== 'done' ? this.hlsEstimate(t) : t.size > 0 ? t.size : t.sizeHint || -1,
      downloaded: t.downloaded,
      state: t.state,
      error: t.error,
      speed: Math.round(t.speed || 0),
      eta: t.eta,
      threads: t.threads,
      resumable: t.resumable,
      createdAt: t.createdAt,
      completedAt: t.completedAt,
      activeThreads: (t.segments || []).filter((s) => s.active).length,
      segments: (t.segments || []).map((s) => [s.start, s.end, s.pos, s.active ? 1 : 0]),
    }));
  }

  emitUpdate() {
    this.emit('update', this.snapshot());
  }

  checkSchedule() {
    const sc = this.settings.schedule;
    if (!sc || !sc.enabled) return;
    const d = new Date();
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const key = `${d.toDateString()} ${hhmm}`;
    if (key === this.lastScheduleKey) return;
    if (hhmm === sc.start) {
      this.lastScheduleKey = key;
      this.startAll();
      this.emit('schedule', 'start');
    } else if (hhmm === sc.stop) {
      this.lastScheduleKey = key;
      this.pauseAll();
      this.emit('schedule', 'stop');
    }
  }

  async shutdown() {
    this.closing = true;
    clearInterval(this.timer);
    clearInterval(this.saveTimer);
    clearInterval(this.scheduleTimer);
    const ids = [...this.active.keys()];
    for (const id of ids) {
      const t = this.find(id);
      if (t) t._pauseTo = 'queued'; // 下次启动自动继续
    }
    await Promise.all([...this.active.values()].map((d) => d.stop()));
    this.save(true);
  }
}

module.exports = { Manager, DEFAULT_SETTINGS };
