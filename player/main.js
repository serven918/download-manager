'use strict';
// DM-player（DM 播放器）：全能视频播放器 + 仿 Chrome 的浏览器。和 DM 下载器是两个独立的软件。
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, protocol, session, webContents, clipboard, nativeImage, screen, Tray } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { pathToFileURL, fileURLToPath } = require('url');
const adblock = require('./adblock');
const mdl = require('./media-dl');
const exts = require('./extensions');
const extBridge = require('./ext-bridge');
const log = require('./logger');
const vault = require('./vault');
const os = require('os');
const { spawn, execFile } = require('child_process');
const I18N = require('./renderer/i18n-core');

// ---------- 界面语言：中文是原文；英文、韩文按词典翻译（系统不是中文、韩文的用英文）。选的语言存在 lang.json ----------
const i18n = { lang: 'zh', dict: null, t: (s) => s, setting: 'auto', loaded: false };
const langFile = () => path.join(app.getPath('userData'), 'lang.json');
function loadLang() {
  try { i18n.setting = JSON.parse(fs.readFileSync(langFile(), 'utf8')).lang || 'auto'; } catch (_) { i18n.setting = 'auto'; }
  const sys = process.env.DM_LANG || (process.env.DMP_TEST ? 'zh' : app.getLocale());
  const lang = I18N.pick(i18n.setting, sys);
  let dict = null;
  if (lang !== 'zh') { try { dict = JSON.parse(fs.readFileSync(path.join(__dirname, 'locales', lang + '.json'), 'utf8')); } catch (_) { /* 没有词典就用中文 */ } }
  Object.assign(i18n, { lang: dict ? lang : 'zh', dict, t: dict ? I18N.make(dict) : (s) => s, loaded: true });
}
const T = (s) => i18n.t(s);
{
  const tMenu = (items) => items.map((it) => (it && typeof it === 'object' ? { ...it, label: it.label && T(it.label), toolTip: it.toolTip && T(it.toolTip), submenu: Array.isArray(it.submenu) ? tMenu(it.submenu) : it.submenu } : it));
  const build = Menu.buildFromTemplate.bind(Menu);
  Menu.buildFromTemplate = (items) => build(tMenu(items));
  const tBox = (o) => (o && typeof o === 'object' && !(o instanceof BrowserWindow) ? { ...o, title: o.title && T(o.title), message: o.message && T(o.message), detail: o.detail && T(o.detail), checkboxLabel: o.checkboxLabel && T(o.checkboxLabel), buttons: o.buttons && o.buttons.map(T), filters: o.filters && o.filters.map((f) => ({ ...f, name: T(f.name) })) } : o);
  for (const k of ['showMessageBox', 'showMessageBoxSync', 'showOpenDialog', 'showOpenDialogSync', 'showSaveDialog', 'showSaveDialogSync']) {
    const f = dialog[k].bind(dialog);
    dialog[k] = (a, b) => (b === undefined ? f(tBox(a)) : f(a, tBox(b)));
  }
}
ipcMain.on('i18n:get', (e) => { if (!i18n.loaded) loadLang(); e.returnValue = { lang: i18n.lang, dict: i18n.dict, setting: i18n.setting }; });
ipcMain.handle('i18n:set', (e, l) => {
  try { fs.writeFileSync(langFile(), JSON.stringify({ lang: ['zh', 'en', 'ko'].includes(l) ? l : 'auto' })); } catch (_) { /* ignore */ }
  const before = i18n.lang;
  loadLang();
  if (i18n.lang !== before) setTimeout(() => { try { e.sender.reload(); } catch (_) { /* ignore */ } }, 100);
  return i18n.lang;
});

const ICON = path.join(__dirname, 'renderer', 'assets', 'icon.png');
const PARTITION = 'persist:browser';
const MEDIA_EXT = /\.(mp4|m4v|mkv|webm|mov|avi|wmv|flv|ts|m2ts|mts|3gp|mpg|mpeg|ogv|m3u8|mp3|m4a|aac|flac|wav|ogg|oga|opus|wma|ape|amr)$/i;
const SUB_EXT = /\.(srt|vtt|ass|ssa)$/i;

app.setName('DM-player');
// 卸载时安装程序会这样运行一次：把隐藏的视频全部放回原来的位置、取消隐藏，然后退出（不打开窗口）
const RESTORE_ONLY = process.argv.includes('--restore-hidden');
if (RESTORE_ONLY) {
  app.whenReady().then(() => {
    try { const back = require('./vault').restoreAll(); require('./logger').init(app, 'DM-player'); require('./logger').w(`卸载前放回隐藏的视频 ${back.length} 个`); } catch (_) { /* ignore */ }
    app.exit(0);
  });
} else if (!app.requestSingleInstanceLock()) { app.quit(); }

// 本地文件用 dmfile:// 打开：支持拖动进度条（按范围读取），flv / ts / m3u8 播放库也能读
protocol.registerSchemesAsPrivileged([
  { scheme: 'dmfile', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } },
]);

let win = null;
let settings = { adblock: true, sendToDM: true, adAllow: [] };
const pendingFiles = [];
const playHeaders = new Map(); // 在播放器里播放网页视频时需要带的请求头（来源页、Cookie）

function filesFromArgs(argv) {
  return argv.slice(1).filter((a) => !a.startsWith('-') && fs.existsSync(a) && (MEDIA_EXT.test(a) || SUB_EXT.test(a) || fs.statSync(a).isDirectory()));
}

// ---------- DM 下载好的视频、音频：自动加入播放列表 ----------
// DM 下载完成时写进 from-dm.json；这里打开时读一次，开着时每 2 秒看一次
const fromDMFile = () => path.join(app.getPath('userData'), 'from-dm.json');
function checkFromDM() {
  if (!win || win.isDestroyed() || win.webContents.isLoading()) return;
  let list = [];
  try { list = JSON.parse(fs.readFileSync(fromDMFile(), 'utf8')); } catch (_) { return; }
  if (!Array.isArray(list) || !list.length) return;
  try { fs.writeFileSync(fromDMFile(), '[]'); } catch (_) { /* ignore */ }
  const items = list.filter((x) => x && x.path && fs.existsSync(x.path)).map((x) => mediaInfo(x.path));
  if (items.length) { win.webContents.send('from-dm', items); log.w(`DM 下载好的 ${items.length} 个加入播放列表`); }
}
setInterval(checkFromDM, 2000);

// ---------- 后台运行：关窗口时缩到右下角托盘（书签可以随时和手机同步）；开机自动在后台启动 ----------
const BG_START = process.argv.includes('--background'); // 开机自动启动时：只在托盘里，不弹窗口
const bgFile = () => path.join(app.getPath('userData'), 'background.json');
let bgCfg = null, tray = null, quitting = false;
function bgSettings() {
  if (!bgCfg) {
    try { bgCfg = JSON.parse(fs.readFileSync(bgFile(), 'utf8')); } catch (_) { bgCfg = {}; }
    if (bgCfg.closeToTray == null) bgCfg.closeToTray = !process.env.DMP_TEST; // 默认关窗口缩到托盘（自动测试里直接关）
    if (bgCfg.autoStart == null) bgCfg.autoStart = false;
  }
  return bgCfg;
}
function saveBg(patch) {
  Object.assign(bgSettings(), patch);
  try { fs.writeFileSync(bgFile(), JSON.stringify(bgCfg)); } catch (_) { /* ignore */ }
  if ('autoStart' in patch && app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!bgCfg.autoStart, args: ['--background'] });
  if (bgCfg.closeToTray) ensureTray();
  return bgCfg;
}
function showWin() { if (!win || win.isDestroyed()) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
function ensureTray() {
  if (tray) return;
  try {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.setToolTip('DM-player');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '显示 DM-player', click: showWin },
      { type: 'separator' },
      { label: '退出 DM-player', click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on('click', showWin);
    tray.on('double-click', showWin);
  } catch (e) { log.w('托盘图标打不开', e.message); }
}
ipcMain.handle('bg-get', () => ({ ...bgSettings() }));
ipcMain.handle('bg-set', (_e, patch) => ({ ...saveBg(patch || {}) }));
ipcMain.handle('app-quit', () => { quitting = true; app.quit(); });
app.on('before-quit', () => { quitting = true; });

function createWindow() {
  win = new BrowserWindow({
    show: !BG_START,
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    title: 'DM-player',
    icon: ICON,
    backgroundColor: '#dee1e6',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#dee1e6', symbolColor: '#3c4043', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      autoplayPolicy: 'no-user-gesture-required',
      // 播放器窗口只加载 DM-player 自己的界面：关掉跨域限制，网络视频（m3u8 等）才能正常加载、截图。
      // 浏览器标签页里的网页（webview）不受影响，安全限制照常
      webSecurity: false,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  if (process.env.DMP_TEST) global.__dmpWin = win;
  win.webContents.on('did-finish-load', () => {
    const files = pendingFiles.splice(0);
    if (files.length) win.webContents.send('open-files', files);
    checkFromDM();
  });
  if (bgSettings().closeToTray || BG_START) ensureTray();
  // 关窗口：缩到右下角托盘继续在后台运行（设置里可以改成直接退出）
  win.on('close', (e) => {
    if (quitting || !bgSettings().closeToTray) return;
    e.preventDefault();
    try { win.webContents.send('to-background'); } catch (_) { /* ignore */ }
    if (win.isFullScreen()) win.setFullScreen(false);
    win.hide();
    ensureTray();
    if (!bgCfg.toldTray && tray && tray.displayBalloon) {
      try { tray.displayBalloon({ title: T('DM-player 还在后台运行'), content: T('手机书签可以随时同步。右下角图标右键“退出 DM-player”才会真正退出'), iconType: 'info' }); } catch (_) { /* ignore */ }
      saveBg({ toldTray: true });
    }
    log.w('关窗口：缩到托盘，在后台运行');
  });
  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false));
  // 外面的链接不要在主窗口里打开
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) win.webContents.send('open-tab', url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

// ---------- 本地文件协议（按范围读取，进度条可以随便拖） ----------
const MIME = {
  mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg',
  ts: 'video/mp2t', m2ts: 'video/mp2t', mts: 'video/mp2t', flv: 'video/x-flv', m3u8: 'application/vnd.apple.mpegurl',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  srt: 'text/plain; charset=utf-8', vtt: 'text/vtt; charset=utf-8', ass: 'text/plain; charset=utf-8', ssa: 'text/plain; charset=utf-8',
};
function registerFileProtocol() {
  protocol.handle('dmfile', async (req) => {
    let file;
    try {
      const u = new URL(req.url);
      file = decodeURIComponent(u.pathname);
      if (process.platform === 'win32') file = (u.host ? u.host + ':' : '') + file.replace(/\//g, '\\');
      else if (u.host) file = '/' + u.host + file;
    } catch (_) { return new Response('bad url', { status: 400 }); }
    let st;
    try { st = fs.statSync(file); } catch (_) { return new Response('not found', { status: 404 }); }
    const type = MIME[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream';
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
    const toWeb = (s) => new ReadableStream({
      start(c) {
        s.on('data', (d) => c.enqueue(new Uint8Array(d)));
        s.on('end', () => c.close());
        s.on('error', (e) => c.error(e));
      },
      cancel() { s.destroy(); },
    });
    const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]));
      let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
      end = Math.min(end, st.size - 1);
      if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
      return new Response(toWeb(fs.createReadStream(file, { start, end })), {
        status: 206, headers: { ...head, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': String(end - start + 1) },
      });
    }
    return new Response(toWeb(fs.createReadStream(file)), { status: 200, headers: { ...head, 'Content-Length': String(st.size) } });
  });
}
function toDmUrl(file) {
  const u = pathToFileURL(file).href; // file:///C:/a/b.mp4
  return 'dmfile://' + u.slice('file:///'.length).replace(/^([A-Za-z]):/, '$1');
}

// ---------- 浏览器：广告拦截、视频检测、下载交给 DM、右键菜单 ----------
function pageHostOf(details) {
  try {
    const wc = details.webContentsId != null ? webContents.fromId(details.webContentsId) : null;
    return wc ? new URL(wc.getURL()).hostname : '';
  } catch (_) { return ''; }
}
function adAllowed(host) {
  return (settings.adAllow || []).some((h) => host === h || host.endsWith('.' + h));
}
const blockedCount = new Map(); // webContentsId -> 本页拦截数

function setupBrowserSession() {
  const ses = session.fromPartition(PARTITION);
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(['fullscreen', 'clipboard-sanitized-write', 'pointerLock'].includes(perm)));
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, cb) => {
    // 扩展的拦截规则（例如 AdGuard 的广告规则）
    let pageUrl = '';
    try { const wc = details.webContentsId != null ? webContents.fromId(details.webContentsId) : null; pageUrl = details.resourceType === 'mainFrame' ? '' : (wc ? wc.getURL() : '') || details.referrer || ''; } catch (_) { /* ignore */ }
    const extHit = isInstagram((() => { try { return new URL(pageUrl).hostname; } catch (_) { return ''; } })()) ? null : require('./ext-compat').check(details.url, pageUrl, details.resourceType); // Instagram 不用扩展的拦截规则
    if (extHit === 'block') {
      blockedCount.set(details.webContentsId, (blockedCount.get(details.webContentsId) || 0) + 1);
      return cb({ cancel: true });
    }
    if (extHit === 'upgrade') return cb({ redirectURL: details.url.replace(/^http:/, 'https:') });
    if (details.resourceType !== 'mainFrame' && settings.adblock) {
      const host = pageHostOf(details);
      // Instagram 不拦它的请求（拦了它会一直重试、重画，网页一闪一闪），广告只用专门的办法去掉
      if (!isInstagram(host) && !adAllowed(host) && adblock.isAd(details.url, host)) {
        blockedCount.set(details.webContentsId, (blockedCount.get(details.webContentsId) || 0) + 1);
        return cb({ cancel: true });
      }
    }
    cb({});
  });
  function dropRange(u) {
    if (!/[?&](bytestart|byteend)=/.test(u)) return u;
    let r = u, prev;
    do { prev = r; r = r.replace(/([?&])(bytestart|byteend)=\d*&?/, '$1'); } while (r !== prev);
    return r.replace(/[?&]+$/, '').replace('?&', '?');
  }
  // 视频检测：按地址扩展名或返回的类型
  ses.webRequest.onResponseStarted({ urls: ['http://*/*', 'https://*/*'] }, (d) => {
    if (d.resourceType === 'mainFrame') { sniffTracker.reset(d.webContentsId); return; } // 打开了新网页
    if (!win) return;
    sniffTracker.request(d.webContentsId, d.url); // 记下网页在下载哪个视频流的分片（“清除重新检测”用）
    const ct = String((d.responseHeaders && (d.responseHeaders['content-type'] || d.responseHeaders['Content-Type']) || [''])[0]).toLowerCase();
    const pathOnly = d.url.split(/[?#]/)[0];
    const isSeg = /\.(ts|m4s|key)$/i.test(pathOnly) || /mp2t/.test(ct);
    const isMedia = !isSeg && (/\.(m3u8|mp4|m4v|webm|flv|mkv|mov|mp3|m4a|aac|flac|ogg)$/i.test(pathOnly) || /mpegurl|^video\/(?!mp2t)|^audio\//.test(ct));
    if (!isMedia) return;
    const len = Number((d.responseHeaders && (d.responseHeaders['content-length'] || d.responseHeaders['Content-Length']) || ['0'])[0]);
    const isAudio = /^audio\//.test(ct) || /\.(mp3|m4a|aac|flac|ogg)$/i.test(pathOnly);
    if (!/mpegurl|m3u8/.test(ct + pathOnly) && len > 0 && len < (isAudio ? 50 : 300) * 1024) return; // 太小的多半是广告、提示音或预览
    let referer = '';
    try { referer = webContents.fromId(d.webContentsId).getURL(); } catch (_) { /* ignore */ }
    // Instagram、Facebook 把一个视频分成很多段来读（bytestart / byteend）：同一个视频只算一个，下载时下整个文件（和安卓 DM 一样）
    const url = dropRange(d.url);
    win.webContents.send('sniffed', { wcId: d.webContentsId, url, type: ct, size: url === d.url ? len : 0, referer });
    if (sniffTracker.media(d.webContentsId, d.url)) readPlaylist(ses, d.webContentsId, d.url, referer);
  });
  // 下载：交给 DM（DM 没开会自动唤起）；不想用 DM 或 DM 不在时用自己保存
  ses.on('will-download', (e, item, wc) => {
    const url = item.getURL();
    // 网页里下载的 Chrome 扩展（.crx，例如 crxsoso.com）：下载后问一声就直接装进 DM-player
    if (/\.crx$/i.test(item.getFilename()) || /x-chrome-extension/i.test(item.getMimeType()) || /\.crx([?#]|$)/i.test(url)) {
      const tmp = path.join(app.getPath('temp'), 'dmp-ext-' + Date.now() + '.crx');
      const name = item.getFilename();
      item.setSavePath(tmp);
      item.once('done', async (_ev, state) => {
        if (state !== 'completed') { if (win) win.webContents.send('toast', '扩展下载失败：' + name); return; }
        const r = process.env.DMP_TEST ? { response: 0 } : await dialog.showMessageBox(win, {
          type: 'question', title: '安装扩展程序', message: `把扩展程序“${name.replace(/\.crx$/i, '')}”装进 DM-player？`,
          detail: '只安装你信任的扩展：扩展可以读取和修改你打开的网页。', buttons: ['安装', '取消'], defaultId: 0, cancelId: 1,
        });
        if (r.response !== 0) { fs.rm(tmp, { force: true }, () => {}); return; }
        const res = await exts.installCrxFile(tmp).catch((err) => ({ ok: false, error: err.message }));
        fs.rm(tmp, { force: true }, () => {});
        if (win) {
          win.webContents.send('toast', res.ok ? `已安装扩展“${res.name}”，刷新网页后生效` : '安装失败：' + res.error);
          win.webContents.send('ext-changed');
        }
      });
      return;
    }
    if (!settings.sendToDM || selfDownload.has(url)) {
      selfDownload.delete(url);
      item.setSaveDialogOptions({ title: '保存文件', defaultPath: path.join(app.getPath('downloads'), item.getFilename()) });
      return;
    }
    // 取消之前先记下文件名：取消后下载项就失效了，再读会出错（以前因此提示不显示，DM 没开时也没改用自己下载）
    const fname = item.getFilename();
    e.preventDefault();
    const referer = wc ? wc.getURL() : '';
    sendToDM({ url, filename: fname, referer, ses }).then((ok) => {
      if (win) win.webContents.send('toast', ok ? `已交给 DM 下载：${fname}` : 'DM 没有打开，改用 DM-player 自己下载');
      if (!ok && wc) { selfDownload.add(url); wc.downloadURL(url); }
    });
  });
}
const selfDownload = new Set();

// 交给 DM 下载：POST 到 DM 的本机端口（DM 只接受本机、带 X-IDW 标记的请求）
function postToDM(body) {
  return new Promise((resolve) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port: 6801, path: '/add', method: 'POST', timeout: 2500, headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, 'X-IDW': '1' } }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.end(data);
  });
}
async function sendToDM({ url, urls, filename, referer, ses, kind, named }) {
  let cookies = '';
  try { cookies = (await (ses || session.fromPartition(PARTITION)).cookies.get({ url })).map((c) => `${c.name}=${c.value}`).join('; '); } catch (_) { /* ignore */ }
  // urls：画面和声音分开的视频（kind=dash）两个文件一起交给 DM，DM 下完合成一个有声音的视频
  const body = { urls: Array.isArray(urls) && urls.length ? urls : [url], filename: filename || '', referrer: referer || '', cookies, userAgent: session.fromPartition(PARTITION).getUserAgent(), kind: kind || '', source: kind ? 'video' : 'browser' };
  if (named) body.named = true; // 全集下载：名字已经定好了，DM 直接加进下载列表，不再弹“新建下载”（和安卓 DM 一样）
  if (await postToDM(body)) { log.w('交给 DM 下载', log.host(url), filename || ''); return true; }
  // DM 没在运行：先唤起（不弹窗口），最多等 15 秒
  if (!(await launchDM(false))) { log.w('交给 DM 失败：打不开 DM', log.host(url)); return false; }
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await postToDM(body)) { log.w('交给 DM 下载（先打开了 DM）', log.host(url), filename || ''); return true; }
  }
  log.w('交给 DM 失败：DM 打开后 15 秒内没有响应', log.host(url));
  return false;
}

/** 一次交一批给 DM（“全部交给 DM”）：DM 按顺序全部加进下载列表。DM 没开就先打开 */
async function sendBatchToDM({ items, referer }) {
  const ses = session.fromPartition(PARTITION);
  let cookies = '';
  try { cookies = (await ses.cookies.get({ url: items[0].url })).map((c) => `${c.name}=${c.value}`).join('; '); } catch (_) { /* ignore */ }
  const body = { items: items.map((x) => ({ url: x.url, filename: x.filename, kind: x.kind })), referrer: referer || '', cookies, userAgent: ses.getUserAgent(), source: 'video' };
  const done = (how) => { log.w(`一次交给 DM ${items.length} 个${how}`, log.host(items[0].url), items[0].filename); return true; };
  if (await postToDM(body)) return done('');
  if (!(await launchDM(false))) { log.w('全部交给 DM 失败：打不开 DM'); return false; }
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await postToDM(body)) return done('（先打开了 DM）');
  }
  log.w('全部交给 DM 失败：DM 打开后 15 秒内没有响应');
  return false;
}
ipcMain.handle('send-batch-to-dm', (_e, o) => sendBatchToDM(o || {}));

// ---------- 打开 DM 下载器 ----------
function postShow() {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: 6801, path: '/show', method: 'POST', timeout: 1500, headers: { 'X-IDW': '1', 'Content-Length': 0 } }, (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.end();
  });
}
/** 找 DM 装在哪里：注册表里的安装位置，或默认位置 */
function findDMExe() {
  return new Promise((resolve) => {
    const cands = [path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'DM', 'DM.exe')];
    if (process.platform !== 'win32') return resolve(null);
    execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\DM', '/v', 'InstallLocation'], { windowsHide: true }, (err, out) => {
      const m = !err && /InstallLocation\s+REG_\w+\s+(.+)/.exec(String(out));
      if (m) cands.unshift(path.join(m[1].trim().replace(/^"|"$/g, ''), 'DM.exe'));
      resolve(cands.find((c) => fs.existsSync(c)) || null);
    });
  });
}
/** 打开 DM。show=true 时把 DM 窗口显示出来；返回 'shown' | 'started' | 'missing' */
async function launchDM(show) {
  if (show && await postShow()) return 'shown'; // DM 已经在托盘里运行
  const exe = await findDMExe();
  if (exe) {
    try { spawn(exe, show ? [] : ['--hidden'], { detached: true, stdio: 'ignore', windowsHide: false }).unref(); return 'started'; } catch (_) { /* 改用链接 */ }
  }
  try { await shell.openExternal(show ? 'dmdl://show' : 'dmdl://launch'); return 'started'; } catch (_) { return 'missing'; }
}
// 按住“DM 播放器”标签拖动整个窗口（位置用主进程里的鼠标坐标算，缩放比例不同的屏幕也准）
let winDrag = null;
ipcMain.on('win-drag', (_e, what) => {
  if (!win || win.isDestroyed()) return;
  if (process.env.DMP_TEST) (global.__dmpWinDrag = global.__dmpWinDrag || []).push(what); // 测试用：记下收到的指令
  const p = screen.getCursorScreenPoint();
  if (what === 'max') { if (win.isMaximized()) win.unmaximize(); else win.maximize(); return; }
  if (what === 'start') {
    if (win.isMaximized() || win.isFullScreen()) {
      // 最大化时拖动：先还原，窗口跟着鼠标（鼠标在窗口里的横向位置按比例保持）
      const b = win.getBounds();
      const ratio = (p.x - b.x) / Math.max(1, b.width);
      if (win.isFullScreen()) win.setFullScreen(false);
      win.unmaximize();
      const nb = win.getBounds();
      win.setPosition(Math.round(p.x - nb.width * ratio), Math.round(p.y - 18));
    }
    const b = win.getBounds();
    winDrag = { dx: p.x - b.x, dy: p.y - b.y };
  } else if (what === 'move' && winDrag) {
    win.setPosition(Math.round(p.x - winDrag.dx), Math.round(p.y - winDrag.dy));
  } else if (what === 'end') winDrag = null;
});
// ---------- 导入书签：Chrome / Edge 本地的书签文件，或浏览器导出的 .html 书签文件 ----------
function bookmarkFiles() {
  const local = process.env.LOCALAPPDATA || path.join(require('os').homedir(), 'AppData', 'Local');
  const roots = [['Chrome', path.join(local, 'Google', 'Chrome', 'User Data')], ['Edge', path.join(local, 'Microsoft', 'Edge', 'User Data')]];
  if (process.env.DMP_CHROME_DIR) roots.unshift(['Chrome', process.env.DMP_CHROME_DIR]); // 测试用
  const out = [];
  for (const [browser, root] of roots) {
    let profs = [];
    try { profs = fs.readdirSync(root).filter((p) => p === 'Default' || /^Profile \d+$/.test(p)); } catch (_) { continue; }
    for (const p of profs) { const f = path.join(root, p, 'Bookmarks'); if (fs.existsSync(f)) out.push({ browser, profile: p, file: f }); }
  }
  return out;
}
function flattenChrome(node, out, folder) {
  if (!node) return;
  if (node.type === 'url' && /^https?:/i.test(node.url || '')) out.push({ title: node.name || node.url, url: node.url, folder });
  for (const c of node.children || []) flattenChrome(c, out, node.type === 'folder' && node.name ? node.name : folder);
}
function readChromeBookmarks(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = [];
  for (const r of Object.values(j.roots || {})) flattenChrome(r, out, '');
  return out;
}
/** 浏览器“导出书签”得到的 .html 文件（Netscape 书签格式） */
function readHtmlBookmarks(file) {
  const html = fs.readFileSync(file, 'utf8');
  const out = [];
  const re = /<A\s[^>]*HREF="([^"]+)"[^>]*>([\s\S]*?)<\/A>/gi;
  let m;
  const dec = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
  while ((m = re.exec(html))) if (/^https?:/i.test(m[1])) out.push({ title: dec(m[2]) || m[1], url: dec(m[1]) });
  return out;
}
ipcMain.handle('bm-sources', () => bookmarkFiles().map((x) => {
  let n = 0;
  try { n = readChromeBookmarks(x.file).length; } catch (_) { /* ignore */ }
  return { ...x, count: n };
}).filter((x) => x.count > 0));
ipcMain.handle('bm-read', (_e, file) => {
  // 只读上面列出来的浏览器书签文件
  if (!bookmarkFiles().some((x) => x.file === file)) return [];
  try { return readChromeBookmarks(file); } catch (_) { return []; }
});
ipcMain.handle('bm-read-html', async () => {
  const r = await dialog.showOpenDialog(win, { title: '选择导出的书签文件', properties: ['openFile'], filters: [{ name: '书签文件', extensions: ['html', 'htm', 'json'] }] });
  if (r.canceled) return null;
  const f = r.filePaths[0];
  try { return /\.json$/i.test(f) ? readChromeBookmarks(f) : readHtmlBookmarks(f); } catch (e) { return { error: e.message }; }
});
ipcMain.handle('set-overlay', (_e, o) => { try { win.setTitleBarOverlay({ color: o.color, symbolColor: o.symbolColor, height: 40 }); } catch (_) { /* 不是 Windows */ } });
ipcMain.handle('open-dm', async () => {
  if (await postShow()) return 'shown';
  const exe = await findDMExe();
  if (!exe && process.platform === 'win32') {
    // 没装 DM：链接也打不开（Windows 会弹“找不到应用”），直接告诉界面
    return 'missing';
  }
  return launchDM(true);
});

// ---------- DM-player 自己下载网页里的视频、音频 ----------
const mediaJobs = new Map(); // id -> { ctrl, file }
let jobSeq = 0;
ipcMain.handle('media-download', async (_e, o) => {
  const id = ++jobSeq;
  const ses = session.fromPartition(PARTITION);
  const dir = settings.downloadDir || path.join(app.getPath('downloads'), 'DM-player');
  const ctrl = new AbortController();
  const job = { url: o.url, referer: o.referer, ua: ses.getUserAgent(), dir, name: o.name, isHls: !!o.isHls, signal: ctrl.signal };
  try { job.cookie = (await ses.cookies.get({ url: o.url })).map((c) => `${c.name}=${c.value}`).join('; '); } catch (_) { /* ignore */ }
  const send = (state) => { if (win && !win.isDestroyed()) win.webContents.send('media-dl', { id, name: o.name, url: o.url, ...state }); };
  job.onProgress = (p) => send({ state: 'running', ...p });
  mediaJobs.set(id, { ctrl });
  send({ state: 'running', done: 0 });
  log.w('DM-player 自己下载', log.host(job.url), job.name, job.isHls ? '(视频流)' : '');
  mdl.download(ses, job).then((file) => {
    mediaJobs.get(id).file = file;
    log.w('下载完成', path.basename(file));
    send({ state: 'done', file, name: path.basename(file) });
  }).catch((e) => { if (!ctrl.signal.aborted) log.w('下载出错', log.host(job.url), e.message); send({ state: ctrl.signal.aborted ? 'canceled' : 'error', error: e.message }); });
  return id;
});
ipcMain.handle('media-cancel', (_e, id) => { const j = mediaJobs.get(id); if (j) j.ctrl.abort(); });
ipcMain.handle('open-path', (_e, p) => shell.openPath(p));
ipcMain.handle('trash-files', async (_e, files) => {
  let n = 0;
  for (const f of files || []) { try { if (fs.existsSync(f)) { await shell.trashItem(f); n++; } } catch (_) { /* ignore */ } }
  forgetInDM(files);
  return n;
});
/** 连文件一起删掉的视频：告诉 DM 下载器把下载列表里对应的任务也去掉（和安卓 DM 一样；DM 没开着就算了） */
function forgetInDM(paths) {
  paths = (paths || []).filter(Boolean);
  if (!paths.length) return;
  const data = Buffer.from(JSON.stringify({ paths }));
  const req = http.request({ host: '127.0.0.1', port: 6801, path: '/forget', method: 'POST', timeout: 2500, headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, 'X-IDW': '1' } }, (res) => { res.resume(); });
  req.on('error', () => {});
  req.on('timeout', () => req.destroy());
  req.end(data);
}
ipcMain.handle('pick-dir', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('default-dl-dir', () => path.join(app.getPath('downloads'), 'DM-player'));
/** 已经用过的文件名（下载起名接着编号用）：DM-player 的下载文件夹、电脑 DM 的下载文件夹、隐藏的视频 */
/** 文件指纹：大小 + 修改时间（秒）。播放进度按它再记一份：文件挪了位置、改了名也找得到（和安卓 DM 一样） */
ipcMain.handle('file-fps', (_e, paths) => {
  const out = {};
  for (const p of (paths || []).slice(0, 5000)) { try { const st = fs.statSync(p); if (st.isFile()) out[p] = st.size + ':' + Math.floor(st.mtimeMs / 1000); } catch (_) { /* 文件不在了 */ } }
  return out;
});
ipcMain.handle('existing-names', (_e, dir) => {
  const out = [];
  for (const d of [dir, path.join(app.getPath('downloads'), 'DM')]) { try { if (d) out.push(...fs.readdirSync(d)); } catch (_) { /* 没有这个文件夹 */ } }
  try { for (const h of vault.lists().hidden) { out.push(h.name); out.push(path.basename(h.orig)); } } catch (_) { /* 没有隐藏的 */ }
  return out;
});

// ---------- 扩展程序（chrome://extensions） ----------
ipcMain.handle('ext-list', () => exts.info());
// 点了没有弹出窗口的扩展图标：打开它的侧边栏（有的话），并通知扩展
ipcMain.handle('ext-action', (_e, id, wcId) => extBridge.actionClicked(id, wcId));
ipcMain.handle('ext-enable', (_e, key, on) => exts.setEnabled(key, on));
ipcMain.handle('ext-remove', (_e, key) => exts.remove(key));
ipcMain.handle('ext-scan', () => exts.scanBrowsers());
ipcMain.handle('ext-import', (_e, items) => exts.importFromBrowser(items || []));
ipcMain.handle('ext-store', (_e, text) => exts.installFromStore(text));
ipcMain.handle('ext-load-unpacked', async () => {
  const r = await dialog.showOpenDialog(win, { title: '选择扩展程序的文件夹（里面有 manifest.json）', properties: ['openDirectory'] });
  if (r.canceled) return null;
  if (!fs.existsSync(path.join(r.filePaths[0], 'manifest.json'))) return { ok: false, error: '这个文件夹里没有 manifest.json，不是扩展程序' };
  return exts.install(r.filePaths[0], '已解压的文件夹').catch((e) => ({ ok: false, error: e.message }));
});
ipcMain.handle('ext-install-crx', async () => {
  const r = await dialog.showOpenDialog(win, { title: '选择扩展程序文件', properties: ['openFile'], filters: [{ name: '扩展程序', extensions: ['crx', 'zip'] }] });
  if (r.canceled) return null;
  return exts.installCrxFile(r.filePaths[0]).catch((e) => ({ ok: false, error: e.message }));
});
ipcMain.handle('translate', (_e, texts, to) => require('./translate').translate(texts, to)); // 双语翻译
ipcMain.on('ext-active-tab', (_e, id) => extBridge.setActiveTab(id));
ipcMain.handle('ext-popup', (_e, key, x, y, wcId) => {
  extBridge.setActiveTab(wcId);
  const b = win.getContentBounds();
  return exts.openPopup(win, key, b.x + x, b.y + y);
});

// ---------- 检查更新（GitHub 仓库 serven918/download-manager） ----------
const updRaw = () => process.env.DMP_UPDATE_RAW || 'https://raw.githubusercontent.com/serven918/download-manager/main'; // 测试时指向本地
const updDl = () => process.env.DMP_UPDATE_DL || 'https://github.com/serven918/download-manager/raw/main/release';
async function checkUpdate() {
  const ses = session.fromPartition(PARTITION);
  const current = app.getVersion();
  const get = async (p) => (await mdl.request(ses, `${updRaw()}/${p}?t=${Date.now()}`, { 'Cache-Control': 'no-cache' })).toString('utf8');
  try {
    const latest = JSON.parse(await get('player/package.json')).version;
    const newer = mdl.cmpVer(latest, current) > 0;
    let notes = [];
    if (newer) { try { notes = mdl.parseChangelog(await get('player/CHANGELOG.md')).filter((e) => mdl.cmpVer(e.version, current) > 0); } catch (_) { /* 只显示版本号 */ } }
    return { ok: true, current, latest, newer, notes, exe: `${updDl()}/DM-player-Setup-${latest}.exe` };
  } catch (e) {
    return { ok: false, current, error: /HTTP 404/.test(e.message) ? 'GitHub 上找不到更新信息' : '连接 GitHub 失败：' + e.message };
  }
}
ipcMain.handle('check-update', async () => {
  const r = await checkUpdate();
  log.w('检查更新：', r.ok ? (r.newer ? '有新版本 v' + r.latest : '已是最新') : '失败 ' + r.error);
  return r;
});
let updating = null;
ipcMain.handle('install-update', async (_e, info) => {
  if (updating) return { ok: false, error: '正在下载新版本' };
  const ses = session.fromPartition(PARTITION);
  const dir = path.join(app.getPath('temp'), 'DM-player-update');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  updating = new AbortController();
  try {
    const file = await mdl.download(ses, { url: info.exe, dir, name: path.basename(info.exe), signal: updating.signal,
      onProgress: (p) => { if (win && !win.isDestroyed()) win.webContents.send('update-progress', p); } });
    if (process.env.DMP_TEST) return { ok: true, file };
    spawn(file, [], { detached: true, stdio: 'ignore' }).unref(); // 运行安装程序，覆盖安装后会重新打开
    setTimeout(() => app.quit(), 800);
    return { ok: true, file };
  } catch (e) {
    return { ok: false, error: e.message };
  } finally { updating = null; }
});

// 网页里的右键菜单、快捷键、新窗口
const FEED_ADS_JS = fs.readFileSync(path.join(__dirname, 'feedads.js'), 'utf8'); // 和安卓 DM 同一份
const isInstagram = (host) => /(^|\.)instagram\.com$/i.test(String(host || ''));
const APP_NAG_JS = fs.readFileSync(path.join(__dirname, 'appnag.js'), 'utf8'); // TikTok、抖音网页里催你“打开 App”的弹窗（和安卓 DM 同一份）
const epWorkers = new Set(); // 全集下载在后台打开的网页：不弹新标签页
ipcMain.on('ep-worker', (_e, id, on) => { if (on) epWorkers.add(id); else epWorkers.delete(id); });
app.on('web-contents-created', (_e, wc) => {
  if (wc.getType() !== 'webview') return;
  wc.setWindowOpenHandler(({ url, disposition }) => {
    if (epWorkers.has(wc.id)) return { action: 'deny' };
    if (win && /^https?:/.test(url)) win.webContents.send('open-tab', url, disposition !== 'foreground-tab' && disposition !== 'new-window' ? 'background' : 'foreground');
    return { action: 'deny' };
  });
  wc.on('did-start-navigation', (_ev, _u, inPage, isMain) => { if (isMain && !inPage) blockedCount.set(wc.id, 0); });
  wc.on('dom-ready', () => {
    extBridge.injectUserScripts(wc); // 扩展注册的用户脚本（例如 AdGuard 的去广告脚本）
    const host = (() => { try { return new URL(wc.getURL()).hostname; } catch (_) { return ''; } })();
    wc.executeJavaScript((process.env.DMP_TEST ? 'window.__dmNagAll=1;' : '') + APP_NAG_JS, true).catch(() => {});
    if (settings.adblock && !adAllowed(host)) {
      if (!isInstagram(host)) { // Instagram 不用通用的去广告（会把它的东西也藏掉、让它重画）
        wc.insertCSS(adblock.CSS).catch(() => {});
        wc.executeJavaScript(adblock.CLEAN_JS, true).catch(() => {}); // 去掉浮动的“下载 APP”之类的推广
      }
      wc.executeJavaScript(FEED_ADS_JS, true).catch(() => {}); // Instagram 等信息流里标着“광고 / Sponsored / 广告”的帖子
      // （不再改 Instagram 读来的数据：改了以后它的列表往下刷会停住，下面全是白的）
    }
  });
  // 网页里按的快捷键（Ctrl+T、Ctrl+W、F5、F12…）交给浏览器外壳处理
  wc.on('before-input-event', (ev, input) => {
    if (input.type !== 'keyDown' || !win) return;
    const k = input.key.toLowerCase();
    const ctrl = input.control || input.meta;
    const combo = (ctrl ? 'ctrl+' : '') + (input.shift ? 'shift+' : '') + (input.alt ? 'alt+' : '') + k;
    const handled = ['ctrl+t', 'ctrl+w', 'ctrl+shift+t', 'ctrl+l', 'ctrl+f', 'ctrl+r', 'f5', 'ctrl+f5', 'f12', 'ctrl+tab', 'ctrl+shift+tab', 'alt+arrowleft', 'alt+arrowright',
      'ctrl+h', 'ctrl+d', 'ctrl+=', 'ctrl++', 'ctrl+shift++', 'ctrl+-', 'ctrl+0', 'f11', 'ctrl+j', 'ctrl+n', 'escape', 'ctrl+o', 'ctrl+shift+b', 'f6', 'alt+home'];
    if (handled.includes(combo) || (ctrl && /^[1-9]$/.test(k))) {
      if (combo === 'escape') { win.webContents.send('shortcut', combo); return; } // Esc 也给网页（退出全屏等）
      ev.preventDefault();
      win.webContents.send('shortcut', combo);
    }
  });
  wc.on('context-menu', (_ev, p) => {
    const t = [];
    const send = (...a) => win && win.webContents.send(...a);
    if (p.linkURL) {
      t.push({ label: '在新标签页中打开链接', click: () => send('open-tab', p.linkURL, 'background') });
      t.push({ label: '复制链接地址', click: () => clipboard.writeText(p.linkURL) });
      t.push({ label: '用 DM 下载链接', click: () => sendToDM({ url: p.linkURL, referer: wc.getURL() }).then((ok) => send('toast', ok ? '已交给 DM 下载' : '没能连上 DM')) });
      if (MEDIA_EXT.test(p.linkURL.split(/[?#]/)[0])) t.push({ label: '用 DM-player 播放', click: () => send('play-url', { url: p.linkURL, referer: wc.getURL(), title: p.linkText }) });
      t.push({ type: 'separator' });
    }
    if (p.mediaType === 'video' || p.mediaType === 'audio') {
      if (/^https?:/.test(p.srcURL)) {
        t.push({ label: '用 DM-player 播放此视频', click: () => send('play-url', { url: p.srcURL, referer: wc.getURL(), title: wc.getTitle() }) });
        t.push({ label: '用 DM 下载此视频', click: () => sendToDM({ url: p.srcURL, referer: wc.getURL(), filename: wc.getTitle() + '.mp4', kind: 'file' }).then((ok) => send('toast', ok ? '已交给 DM 下载' : '没能连上 DM')) });
      }
      t.push({ label: '画中画', click: () => wc.executeJavaScript('(document.elementFromPoint(' + p.x + ',' + p.y + ')||{}).closest&&document.elementFromPoint(' + p.x + ',' + p.y + ').closest("video")?.requestPictureInPicture()', true).catch(() => {}) });
      t.push({ type: 'separator' });
    }
    if (p.mediaType === 'image' && p.srcURL) {
      t.push({ label: '在新标签页中打开图片', click: () => send('open-tab', p.srcURL, 'background') });
      t.push({ label: '复制图片', click: () => wc.copyImageAt(p.x, p.y) });
      t.push({ label: '复制图片地址', click: () => clipboard.writeText(p.srcURL) });
      t.push({ label: '用 DM 下载图片', click: () => sendToDM({ url: p.srcURL, referer: wc.getURL() }).then((ok) => send('toast', ok ? '已交给 DM 下载' : '没能连上 DM')) });
      t.push({ type: 'separator' });
    }
    if (p.selectionText) {
      const s = p.selectionText.trim().slice(0, 60);
      t.push({ label: '复制', role: 'copy' });
      t.push({ label: `搜索“${s.length > 18 ? s.slice(0, 18) + '…' : s}”`, click: () => send('search', p.selectionText.trim()) });
      t.push({ type: 'separator' });
    }
    if (p.isEditable) {
      t.push({ label: '撤销', role: 'undo' }, { label: '剪切', role: 'cut' }, { label: '复制', role: 'copy' }, { label: '粘贴', role: 'paste' }, { label: '全选', role: 'selectAll' }, { type: 'separator' });
    }
    // 扩展加的右键菜单（例如“翻译这段文字”）
    const extItems = extBridge.menuItems(wc, p);
    if (extItems.length) t.push(...extItems, { type: 'separator' });
    t.push({ label: '后退', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() });
    t.push({ label: '前进', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() });
    t.push({ label: '重新加载', click: () => wc.reload() });
    t.push({ type: 'separator' });
    t.push({ label: '打印…', click: () => wc.print() });
    t.push({ label: '查看网页源代码', click: () => send('open-tab', 'view-source:' + wc.getURL(), 'foreground') });
    t.push({ label: '检查', click: () => { wc.inspectElement(p.x, p.y); } });
    Menu.buildFromTemplate(t).popup({ window: win });
  });
});

// ---------- 给渲染进程用的接口 ----------
function scanFolder(dir) {
  const out = [];
  const walk = (d, depth) => {
    let list;
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const f of list) {
      const p = path.join(d, f.name);
      if (f.isDirectory() && f.name === vault.DIR) continue; // 隐藏 / 已删除的视频放在这里，不要扫进来
      if (f.isDirectory() && depth < 2) walk(p, depth + 1);
      else if (f.isFile() && MEDIA_EXT.test(f.name)) out.push(p);
    }
  };
  walk(dir, 0);
  return out.sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
}
function mediaInfo(file) {
  let size = 0;
  try { size = fs.statSync(file).size; } catch (_) { /* ignore */ }
  return { path: file, url: toDmUrl(file), name: path.basename(file), size };
}

ipcMain.handle('open-dialog', async (_e, kind) => {
  if (kind === 'folder') {
    const r = await dialog.showOpenDialog(win, { title: '打开文件夹', properties: ['openDirectory'] });
    return r.canceled ? [] : scanFolder(r.filePaths[0]).map(mediaInfo);
  }
  if (kind === 'subtitle') {
    const r = await dialog.showOpenDialog(win, { title: '加载字幕', properties: ['openFile'], filters: [{ name: '字幕', extensions: ['srt', 'vtt', 'ass', 'ssa'] }] });
    return r.canceled ? null : r.filePaths[0];
  }
  const r = await dialog.showOpenDialog(win, {
    title: '打开视频 / 音频',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: '视频和音频', extensions: ['mp4', 'm4v', 'mkv', 'webm', 'mov', 'ts', 'm2ts', 'flv', 'm3u8', 'avi', 'wmv', '3gp', 'mpg', 'mpeg', 'ogv', 'mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'opus'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  });
  return r.canceled ? [] : r.filePaths.map(mediaInfo);
});
// 打开一个文件时，把同一个文件夹里的其他视频也放进播放列表
ipcMain.handle('expand-files', (_e, files) => {
  const out = [];
  for (const f of files) {
    try {
      if (fs.statSync(f).isDirectory()) { out.push(...scanFolder(f).map(mediaInfo)); continue; }
    } catch (_) { continue; }
    if (MEDIA_EXT.test(f)) out.push(mediaInfo(f));
  }
  return out;
});
// ---------- 隐藏视频 / 隐藏密码 ----------
ipcMain.handle('vault-lists', () => {
  const l = vault.lists();
  return { hidden: l.hidden.map((h) => ({ ...mediaInfo(h.path), name: h.name, vid: h.id, orig: h.orig, origUrl: toDmUrl(h.orig), missing: h.missing })) }; // origUrl：播放进度按原来的地址记
});
/** 播放列表里改名：同一个文件夹里改文件名（隐藏的只改记录）；成功返回新的 { path, url, name, origUrl }，失败返回 { error } */
/** 导出书签：存成 Chrome / Edge 都能导入的书签文件（.html） */
ipcMain.handle('export-bookmarks', async (_e, html, defName) => {
  const r = await dialog.showSaveDialog(win, { title: '导出书签', defaultPath: path.join(app.getPath('documents'), defName), filters: [{ name: '书签文件', extensions: ['html'] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, html, 'utf8');
  log.w('导出书签：', r.filePath);
  return r.filePath;
});
ipcMain.handle('rename-media', async (_e, { path: p, vid, name, replace }) => {
  const n = String(name || '').trim().replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_');
  if (!n) return { error: '名字不能为空' };
  try {
    if (vid) {
      const orig = vault.renameHidden(vid, n);
      if (!orig) return { error: '找不到这个隐藏的视频' };
      log.w('隐藏的视频改名：', n);
      return { name: n, origUrl: toDmUrl(orig) };
    }
    const to = path.join(path.dirname(p), n);
    if (to.toLowerCase() !== p.toLowerCase() && fs.existsSync(to)) {
      if (!replace) return { error: '已经有同名的文件', clash: true };
      // 用户同意了：同名的旧文件移到回收站（还能找回来），再改名
      await shell.trashItem(to);
      log.w('改名前把同名的旧文件移到回收站：', to);
    }
    fs.renameSync(p, to);
    log.w('改名：', path.basename(p), '→', n);
    return { ...mediaInfo(to) };
  } catch (e) { return { error: e.code === 'EBUSY' || e.code === 'EPERM' ? '文件正在使用，先停止播放再改名' : e.message }; }
});
ipcMain.handle('vault-hide', (_e, items) => { const r = vault.hide(items); log.w(`隐藏视频 ${r.ok} 个，跳过 ${r.skipped} 个`); return r; });
ipcMain.handle('vault-unhide', (_e, ids) => { const back = vault.unhide(ids); log.w(`恢复隐藏的视频 ${back.length} 个`); return back.map(mediaInfo); });
ipcMain.handle('vault-delete-hidden', async (_e, ids) => { const r = await vault.deleteHidden(ids); forgetInDM(r.origs); log.w(`删除隐藏的视频 ${r.count} 个（${r.files} 个文件移到回收站）`); return r; });
// ---------- 内网快传（和安卓 DM 播放器互相传文件，见 quicktransfer.js） ----------
const qt = require('./quicktransfer');
let qtSvc = null, qtSender = null, qtAskN = 0, qtStarting = null;
const qtAsks = new Map();
const qtSend = (ch, x) => { const w = qtSender && !qtSender.isDestroyed() ? qtSender : (win && !win.isDestroyed() ? win.webContents : null); try { if (w) w.send(ch, x); } catch (_) { /* 窗口关了 */ } };
const qtName = () => require('os').hostname() || '电脑';
const qtDir = () => path.join(app.getPath('downloads'), 'DM快传');
// DM-player 开着（缩到托盘也算）就一直能收：不用先打开“快传”窗口，也不用点“接收”，收到后提示并加进播放列表（用户要求）
let qtPairStore = null;
ipcMain.handle('qt-pair-reject', () => { if (qtSvc) qtSvc.rejectPair(); });
const qtPairs = () => qtPairStore || (qtPairStore = qt.pairStore(path.join(app.getPath('userData'), 'qt-pairs.json')));
async function ensureQt() {
  if (qtSvc) return qtSvc;
  if (!qtStarting) {
    qtStarting = qt.start({
      name: qtName(), kind: 'pc', dir: qtDir(), log: (...a) => log.w(...a),
      ask: () => true, // 配对过的直接收（没配对的在 quicktransfer 里就拒了）
      pairs: qtPairs(),
      // 对方点了“连接”：把窗口拿到最前面，弹出 4 位配对码（null = 收起）
      onPairCode: (c) => {
        if (c) try { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); win.flashFrame(true); } } catch (_) { /* */ }
        else try { if (win) win.flashFrame(false); } catch (_) { /* */ }
        qtSend('qt-pair-code', c);
      },
      onPaired: (d) => qtSend('qt-paired', d),
      onProgress: (p) => qtSend('qt-recv-progress', p),
      onFile: (f) => qtSend('qt-file', f),
      // 收完：窗口没在前面就在任务栏闪一下，提醒去看“收到 N 个文件”的弹窗
      onDone: (d) => { try { if (win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true); } catch (_) { /* */ } qtSend('qt-recv-done', d); },
    }).then((s) => { qtSvc = s; return s; }).finally(() => { qtStarting = null; });
  }
  return qtStarting;
}
app.whenReady().then(() => { if (!RESTORE_ONLY) setTimeout(() => ensureQt().then(() => { if (!qtSender && win) qtSender = win.webContents; }).catch((e) => log.w('快传打不开', e.message)), 2000); });
ipcMain.handle('qt-open', async (e) => {
  qtSender = e.sender;
  const s = await ensureQt();
  return { name: qtName(), port: s.port, ips: qt.lanIPs(), udpOk: s.udpOk, dir: qtDir() };
});
ipcMain.handle('qt-answer', (_e, id, yes) => { const r = qtAsks.get(id); qtAsks.delete(id); if (r) r(!!yes); });
ipcMain.handle('qt-close', () => { /* 关掉窗口也一直能收，不停 */ });
ipcMain.handle('qt-find', async () => (await qt.find({ timeout: 1200 })).filter((d) => !(d.self && qtSvc && d.port === qtSvc.port)));
ipcMain.handle('qt-pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: '选择要发给对方的文件', properties: ['openFile', 'multiSelections'],
    filters: [{ name: '视频和音频', extensions: ['mp4', 'm4v', 'mkv', 'webm', 'mov', 'avi', 'wmv', 'flv', 'ts', 'mpg', 'mpeg', '3gp', 'mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'opus', 'srt', 'ass', 'vtt'] }, { name: '所有文件', extensions: ['*'] }] });
  return r.canceled ? [] : r.filePaths;
});
let qtCtl = {}; // 正在发送：暂停、停止
ipcMain.handle('qt-ctl', (_e, act) => { if (act === 'pause') qtCtl.paused = true; else if (act === 'resume') qtCtl.paused = false; else if (act === 'stop') qtCtl.stopped = true; return { paused: !!qtCtl.paused }; });
ipcMain.handle('qt-send', async (e, target, files) => {
  qtCtl = {};
  try {
    const r = await qt.send({ host: target.host, port: target.port, files, from: qtName(), pairs: qtPairs(), ctl: qtCtl, onProgress: (p) => { try { e.sender.send('qt-send-progress', p); } catch (_) { /* */ } } });
    log.w('快传：发给', target.host, r.ok ? `${r.sent} 个文件` : r.stopped ? `停止了（发完 ${r.sent} 个）` : r.needPair ? '还没配对' : '对方没接收');
    return r;
  } catch (err) {
    log.w('快传：发送失败', err.message);
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('qt-pair-req', async (_e, target) => {
  try { return await qt.pairRequest({ host: target.host, port: target.port, pairs: qtPairs(), name: qtName() }); } catch (err) { return { ok: false, error: err.message }; }
});
ipcMain.handle('qt-pair-confirm', async (_e, target, code) => {
  try { const r = await qt.pairConfirm({ host: target.host, port: target.port, pairs: qtPairs(), name: qtName(), code }); if (r.ok) log.w('快传：和', r.name, '连好了'); return r; } catch (err) { return { ok: false, error: err.message }; }
});
// 电脑 DM 的下载记录里每个文件是从哪个网页下的（以前全集下载的剧没记网页：用它来查有没有新出的集）
ipcMain.handle('dm-task-sources', () => {
  try {
    const f = path.join(app.getPath('appData'), 'DM', 'data', 'tasks.json');
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const list = Array.isArray(j) ? j : (j.tasks || []);
    const ref = (t) => String(t.referer || (t.headers && (t.headers.Referer || t.headers.referer)) || '');
    return list.filter((t) => t && t.filename && /^https?:/.test(ref(t))).map((t) => ({ filename: String(t.filename), referer: ref(t) }));
  } catch (_) { return []; }
});
// 属性：这个文件在电脑 DM 的下载记录里的下载地址和视频网页
ipcMain.handle('dm-task-info', (_e, filename) => {
  try {
    const f = path.join(app.getPath('appData'), 'DM', 'data', 'tasks.json');
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const list = Array.isArray(j) ? j : (j.tasks || []);
    const base = String(filename || '').toLowerCase();
    const t = list.find((x) => x && String(x.filename || '').toLowerCase() === base);
    if (!t) return null;
    const h = t.headers || {};
    return { url: String(t.url || ''), referer: String(t.referer || h.Referer || h.referer || ''), dir: String(t.dir || '') };
  } catch (_) { return null; }
});
ipcMain.handle('qt-is-paired', async (_e, target) => {
  try { const h = await qt.hello(target); return { ok: true, paired: !!(h.id && qtPairs().get(h.id)), name: h.name }; } catch (err) { return { ok: false, error: err.message }; }
});
ipcMain.handle('qt-pairs', () => qtPairs().list());
ipcMain.handle('qt-unpair', (_e, id) => { qtPairs().remove(id); return qtPairs().list(); });
ipcMain.handle('qt-show-dir', () => { fs.mkdirSync(qtDir(), { recursive: true }); shell.openPath(qtDir()); });

// ---------- 书签局域网同步（和安卓 DM 浏览器） ----------
const bmsync = require('./bmsync');
// 书签同步服务：配对过的手机随时能同步（DM-player 开着就行，缩在托盘里也行）；点“和手机同步…”时再打开配对码
const pairFile = () => path.join(app.getPath('userData'), 'bm-pairs.json');
let pairData = null;
function pairStore() {
  if (!pairData) {
    try { pairData = JSON.parse(fs.readFileSync(pairFile(), 'utf8')); } catch (_) { pairData = {}; }
    if (!pairData.pcId) pairData.pcId = require('crypto').randomBytes(8).toString('hex');
    if (!pairData.pairs || typeof pairData.pairs !== 'object') pairData.pairs = {};
  }
  return pairData;
}
const savePairs = () => { try { fs.writeFileSync(pairFile(), JSON.stringify(pairStore())); } catch (_) { /* ignore */ } };
const pairsApi = {
  get pcId() { return pairStore().pcId; },
  get pcName() { return require('os').hostname(); },
  get: (id) => pairStore().pairs[id] || null,
  add: (id, info) => {
    const key = require('crypto').randomBytes(32).toString('hex');
    pairStore().pairs[id] = { key, name: (info && info.name) || '手机', at: Date.now() };
    savePairs();
    return key;
  },
};
const pairList = () => Object.entries(pairStore().pairs).map(([id, p]) => ({ id, name: p.name, at: p.at }));
let bmSvc = null, bmSender = null;
const bmSend = (x) => { const w = bmSender && !bmSender.isDestroyed() ? bmSender : (win && !win.isDestroyed() ? win.webContents : null); try { if (w) w.send('bmsync', x); } catch (_) { /* 窗口关了 */ } };
/** 电脑现在的书签：直接问页面（窗口缩在托盘里也还在） */
async function bmCurrent() {
  try { if (win && !win.isDestroyed()) return await win.webContents.executeJavaScript('({ items: bookmarks().map((b) => ({ title: b.title, url: b.url })), meta: bmMeta() })', true); } catch (_) { /* 页面还没好 */ }
  return { items: [], meta: {} };
}
async function ensureBmSvc() {
  if (bmSvc) return bmSvc;
  bmSvc = await bmsync.start({
    getData: bmCurrent,
    onMerged: (m) => bmSend({ type: 'merged', data: m }),
    onStatus: (type, from) => { bmSend({ type, from, pairs: pairList() }); },
    log: (...a) => log.w(...a),
    pairs: pairsApi,
    codeOff: true,
  });
  return bmSvc;
}
/** 没有配对的手机、也没在等配对码：同步服务关掉 */
function maybeStopBmSvc() { if (bmSvc && !bmSvc.code && !pairList().length) { bmSvc.stop(); bmSvc = null; log.w('书签同步：没有配对的手机，停止等待'); } }
ipcMain.handle('bmsync-start', async (e) => {
  bmSender = e.sender;
  const s = await ensureBmSvc();
  s.openCode();
  log.w('书签同步：打开配对码');
  return { code: s.code, port: s.port, ips: bmsync.lanIPs(), udpOk: s.udpOk, pairs: pairList() };
});
ipcMain.handle('bmsync-stop', () => { if (bmSvc) { bmSvc.closeCode(); log.w('书签同步：关掉配对码'); maybeStopBmSvc(); } });
ipcMain.handle('bmsync-pairs', () => pairList());
ipcMain.handle('bmsync-unpair', (_e, id) => {
  if (id) delete pairStore().pairs[id]; else pairStore().pairs = {};
  savePairs();
  log.w('书签同步：取消配对', id || '全部');
  maybeStopBmSvc();
  return pairList();
});
// 打开软件时：有配对过的手机就开始等（手机点“同步”直接同步）
app.whenReady().then(() => { if (!RESTORE_ONLY && pairList().length) setTimeout(() => ensureBmSvc().catch((e) => log.w('书签同步服务打不开', e.message)), 3000); });

// ---------- 本页的视频和音频：读视频流的时长、画质；“清除重新检测”挑出正在播放的那一个（player/redetect.js） ----------
const sniffTracker = new (require('./redetect').Tracker)();
/** 读一个视频流（带网站的登录信息和来源页），记下分片地址、时长、画质；总列表再读一下最清晰的画质拿时长 */
async function readPlaylist(ses, wcId, url, referer) {
  const get = async (u) => {
    const r = await ses.fetch(u, { headers: referer ? { Referer: referer } : {} });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const t = await r.text();
    return t.length > 4 * 1024 * 1024 ? t.slice(0, 4 * 1024 * 1024) : t;
  };
  try {
    const info = sniffTracker.playlist(wcId, url, await get(url));
    if (info && info.master && info.variants[0]) sniffTracker.variantRead(wcId, url, info.variants[0], await get(info.variants[0]));
  } catch (e) { log.w('读视频流失败（不影响使用）', url.slice(0, 120), e.message); }
}
ipcMain.handle('sniff-redetect', (_e, wcId, urls) => sniffTracker.pick(wcId, urls || []));
// 时长、画质：m3u8 检测到时已经读过；mp4 现在读一下文件开头（Instagram 等：认出点下载图标的是哪一个视频）
ipcMain.handle('sniff-info', async (_e, wcId, urls) => {
  urls = urls || [];
  const have = sniffTracker.infos(wcId, urls);
  const need = urls.filter((u) => !have[u] && /\.(mp4|m4v|m4a|mov)$/i.test(u.split(/[?#]/)[0])).slice(0, 40);
  if (need.length) {
    const ses = session.fromPartition('persist:browser');
    let referer = '';
    try { referer = webContents.fromId(wcId).getURL(); } catch (_) { /* ignore */ }
    let i = 0;
    const worker = async () => {
      while (i < need.length) {
        const u = need[i++];
        try {
          const ctrl = new AbortController();
          const tm = setTimeout(() => ctrl.abort(), 6000);
          const r = await ses.fetch(u, { headers: { Range: 'bytes=0-131071', ...(referer ? { Referer: referer } : {}) }, signal: ctrl.signal });
          const buf = Buffer.from(await r.arrayBuffer()).subarray(0, 131072);
          clearTimeout(tm);
          if (r.ok) sniffTracker.mp4(wcId, u, require('./redetect').parseMp4Head(buf));
        } catch (_) { /* 读不到就不知道时长 */ }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }
  return sniffTracker.infos(wcId, urls);
});

ipcMain.handle('vault-pw', (_e, op, a, b) => {
  if (op === 'has') return vault.hasPw();
  if (op === 'check') return vault.checkPw(a);
  if (op === 'set') { vault.setPw(a); return true; }
  if (op === 'clear') { if (!vault.checkPw(a)) return false; vault.clearPw(); return true; }
  if (op === 'reset') return vault.resetPwWithAdmin(a);
  if (op === 'adminChanged') return vault.adminChanged();
  if (op === 'changeAdmin') return vault.changeAdmin(a, b);
  return null;
});
ipcMain.handle('siblings', (_e, file) => {
  try { return scanFolder(path.dirname(file)).filter((p) => path.dirname(p) === path.dirname(file)).map(mediaInfo); } catch (_) { return []; }
});
ipcMain.handle('read-subtitle', (_e, file) => {
  try {
    const buf = fs.readFileSync(file);
    let text = buf.toString('utf8');
    if (text.includes('\uFFFD')) { try { text = new TextDecoder('gbk').decode(buf); } catch (_) { /* 保持 utf8 */ } }
    return { name: path.basename(file), text };
  } catch (_) { return null; }
});
// 自动找同名字幕：a.mp4 → a.srt / a.zh.srt / a.chs.ass …
ipcMain.handle('find-subtitle', (_e, file) => {
  try {
    const dir = path.dirname(file), base = path.basename(file, path.extname(file)).toLowerCase();
    const cand = fs.readdirSync(dir).filter((f) => SUB_EXT.test(f) && f.toLowerCase().startsWith(base));
    cand.sort((a, b) => (/(zh|chs|chi|cn|简)/i.test(b) ? 1 : 0) - (/(zh|chs|chi|cn|简)/i.test(a) ? 1 : 0));
    return cand.length ? path.join(dir, cand[0]) : null;
  } catch (_) { return null; }
});
ipcMain.handle('save-screenshot', (_e, dataUrl, name) => {
  const dir = path.join(app.getPath('pictures'), 'DM-player');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${(name || 'screenshot').replace(/[<>:"/\\|?*]+/g, '_').slice(0, 80)}_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.png`);
  fs.writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return file;
});
ipcMain.handle('show-item', (_e, p) => shell.showItemInFolder(p));
ipcMain.handle('open-external', (_e, url) => { if (/^(https?|dmdl):/.test(url)) shell.openExternal(url); });
ipcMain.handle('settings', (_e, s) => { settings = { ...settings, ...s }; });
ipcMain.handle('blocked-count', (_e, wcId) => blockedCount.get(wcId) || 0);
ipcMain.handle('send-to-dm', (_e, o) => sendToDM(o || {}));
ipcMain.handle('set-play-headers', (_e, url, headers) => { playHeaders.set(url, headers || {}); });
ipcMain.handle('always-on-top', (_e, on) => { win.setAlwaysOnTop(!!on, 'floating'); return win.isAlwaysOnTop(); });
ipcMain.handle('toggle-fullscreen', (_e, on) => { win.setFullScreen(on == null ? !win.isFullScreen() : !!on); return win.isFullScreen(); });
ipcMain.handle('version', () => app.getVersion());
// 版本更新内容：读软件里带的 CHANGELOG.md（“关于”里看每个版本改了什么）
ipcMain.handle('changelog', () => { try { return mdl.parseChangelog(fs.readFileSync(path.join(__dirname, 'CHANGELOG.md'), 'utf8')).slice(0, 40); } catch (_) { return []; } });
// 导出日志：存到“下载”文件夹并打开所在位置
ipcMain.handle('export-log', () => {
  const ex = exts.info().map((x) => `${x.name} v${x.version} ${x.enabled ? '开' : '关'}${x.error ? ' 加载失败：' + x.error : ''}${x.rules ? ' 拦截规则 ' + x.rules + ' 条' : ''}`).join('\n');
  const f = log.exportTo(app.getPath('downloads'), '== 扩展程序 ==\n' + (ex || '（没有）'));
  if (!process.env.DMP_TEST) shell.showItemInFolder(f);
  return f;
});

// 上传日志：只在用户点了才传，传到用户自己设置的 GitHub 私有仓库的 dm-logs 分支（见 logupload.js）
const logup = require('./logupload');
if (process.env.DM_LOGUP_API) logup.setApi(process.env.DM_LOGUP_API);
let logStore = null;
const logStoreOf = () => logStore || (logStore = logup.store(app.getPath('userData'), require('electron').safeStorage, [path.join(app.getPath('appData'), 'DM')]));
let logupWaiting = false; // “上传日志的设置”开着
ipcMain.handle('note', (_e, ...a) => { log.w(...a.map((x) => String(x).slice(0, 300))); });
ipcMain.handle('logup-wait', (_e, on) => { logupWaiting = !!on; ensureQt().catch(() => {}); });
ipcMain.handle('logup-config', () => logStoreOf().get());
ipcMain.handle('logup-set', (_e, o) => logStoreOf().set(o || {}));
ipcMain.handle('logup-upload', async () => {
  const tg = logStoreOf().target();
  if (!tg) return { needSetup: true };
  const p = logup.pathFor('player', require('os').hostname());
  try {
    const f = log.exportTo(app.getPath('temp'), '== 扩展程序 ==\n' + (exts.info().map((x) => `${x.name} v${x.version} ${x.enabled ? '开' : '关'}`).join('\n') || '（没有）'));
    const data = fs.readFileSync(f);
    fs.rm(f, { force: true }, () => {});
    log.w('上传日志：', p);
    await logup.upload({ repo: tg.repo, token: tg.token, branch: tg.branch, filePath: p, data });
    return { ok: true, path: p, builtin: tg.builtin };
  } catch (e) {
    log.w('上传日志失败：', e.message);
    return { ok: false, error: e.message };
  }
});
ipcMain.handle('clear-browser-data', async (_e, what) => {
  const ses = session.fromPartition(PARTITION);
  if (what === 'cache') await ses.clearCache();
  else await ses.clearStorageData();
});
ipcMain.handle('webview-zoom-menu', () => {});
ipcMain.handle('popup-menu', (_e, items) => new Promise((resolve) => {
  // 渲染进程传来的菜单（播放器右键菜单等）
  const build = (list) => list.map((it) => it.type === 'separator' ? { type: 'separator' } : {
    label: it.label, type: it.checked != null ? 'checkbox' : 'normal', checked: !!it.checked, enabled: it.enabled !== false,
    submenu: it.submenu ? build(it.submenu) : undefined,
    click: it.submenu ? undefined : () => resolve(it.id),
  });
  // Windows 上菜单关闭的回调可能比点击先到：多等一会儿，免得点了菜单项没反应
  Menu.buildFromTemplate(build(items)).popup({ window: win, callback: () => setTimeout(() => resolve(null), 500) });
}));

// 播放网页视频：给播放器的请求带上来源页、Cookie（很多视频网站要求）
function setupPlayHeaders() {
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (d, cb) => {
    let h = null;
    for (const [u, hd] of playHeaders) { if (d.url === u || d.url.startsWith(u.split('?')[0].replace(/[^/]*$/, ''))) { h = hd; break; } }
    if (h) {
      const rh = { ...d.requestHeaders };
      if (h.referer) rh.Referer = h.referer;
      if (h.cookie) rh.Cookie = h.cookie;
      if (h.ua) rh['User-Agent'] = h.ua;
      return cb({ requestHeaders: rh });
    }
    cb({});
  });
}
ipcMain.handle('headers-for', async (_e, url, referer) => {
  const ses = session.fromPartition(PARTITION);
  let cookie = '';
  try { cookie = (await ses.cookies.get({ url })).map((c) => `${c.name}=${c.value}`).join('; '); } catch (_) { /* ignore */ }
  return { referer, cookie, ua: ses.getUserAgent() };
});

app.on('second-instance', (_e, argv) => {
  const files = filesFromArgs(argv);
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (files.length) win.webContents.send('open-files', files);
  }
});
app.on('open-file', (e, f) => { e.preventDefault(); if (win) win.webContents.send('open-files', [f]); else pendingFiles.push(f); });

app.whenReady().then(() => {
  if (RESTORE_ONLY) return;
  log.init(app, 'DM-player');
  loadLang();
  Menu.setApplicationMenu(null);
  pendingFiles.push(...filesFromArgs(process.argv));
  registerFileProtocol();
  setupBrowserSession();
  setupPlayHeaders();
  // 先加载扩展程序，再打开窗口（网页打开时扩展已经就绪）
  // 扩展功能通道（cookies、下载、通知、右键菜单、侧边栏等）要在加载扩展之前开好
  const bses = session.fromPartition(PARTITION);
  extBridge.start(bses, {
    getWin: () => win,
    extName: (id) => { const x = exts.info().find((e) => e.id === id); return x ? x.name : '扩展'; },
    downloadDir: () => settings.downloadDir || path.join(app.getPath('downloads'), 'DM-player'),
  }).then((b) => require('./ext-compat').setBridge(b)).catch((e) => console.error('扩展功能通道打不开', e))
    .then(() => exts.init(bses)).catch((e) => console.error('加载扩展失败', e)).finally(() => createWindow());
});
app.on('window-all-closed', () => app.quit());

module.exports = { toDmUrl, scanFolder };
void nativeImage; void fileURLToPath;

// 打开软件时检查更新：有新版本就提醒并更新（网络不通时不影响使用）
app.whenReady().then(() => {
  if (RESTORE_ONLY) return;
  if (!app.isPackaged && !process.env.DMP_TEST_UPDATE) return;
  setTimeout(async () => {
    const r = await checkUpdate();
    if (r.ok && r.newer && win && !win.isDestroyed()) win.webContents.send('update-available', r);
  }, process.env.DMP_TEST_UPDATE ? 1500 : 5000);
});
