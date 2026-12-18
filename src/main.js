'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage, clipboard, Notification, screen } = require('electron');
const I18N = require('./renderer/i18n-core');

// ---------- 界面语言：中文是原文；英文、韩文按词典翻译（系统不是中文、韩文的用英文） ----------
const i18n = { lang: 'zh', dict: null, t: (s) => s };
function loadLang(setting) {
  const sys = process.env.DM_LANG || (process.env.IDW_TEST ? 'zh' : app.getLocale());
  const lang = I18N.pick(setting, sys);
  let dict = null;
  if (lang !== 'zh') {
    try { dict = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'locales', lang + '.json'), 'utf8')); } catch (_) { /* 没有词典就用中文 */ }
  }
  Object.assign(i18n, { lang: dict ? lang : 'zh', dict, t: dict ? I18N.make(dict) : (s) => s });
}
const T = (s) => i18n.t(s);
// 主进程里弹的对话框、菜单也翻译
{
  const tMenu = (items) => items.map((it) => (it && typeof it === 'object' ? { ...it, label: it.label && T(it.label), toolTip: it.toolTip && T(it.toolTip), submenu: Array.isArray(it.submenu) ? tMenu(it.submenu) : it.submenu } : it));
  const build = Menu.buildFromTemplate.bind(Menu);
  Menu.buildFromTemplate = (items) => build(tMenu(items));
  const tBox = (o) => (o && typeof o === 'object' && !(o instanceof BrowserWindow) ? { ...o, title: o.title && T(o.title), message: o.message && T(o.message), detail: o.detail && T(o.detail), checkboxLabel: o.checkboxLabel && T(o.checkboxLabel), buttons: o.buttons && o.buttons.map(T) } : o);
  for (const k of ['showMessageBox', 'showMessageBoxSync']) {
    const f = dialog[k].bind(dialog);
    dialog[k] = (a, b) => (b === undefined ? f(tBox(a)) : f(a, tBox(b)));
  }
  const err = dialog.showErrorBox.bind(dialog);
  dialog.showErrorBox = (a, b) => err(T(a), T(b));
}
ipcMain.on('i18n:get', (e) => { e.returnValue = { lang: i18n.lang, dict: i18n.dict }; });
const path = require('path');
const http = require('http');
const fs = require('fs');
const { spawn, execFile } = require('child_process');
const log = require('./logger');
const { Manager } = require('./engine/manager');
const { probeUrl } = require('./engine/downloader');
const { probeHls } = require('./engine/hls');
const { classifyUrl } = require('./engine/linkdetect');
const { friendlyError, netFetch } = require('./engine/net');
const { installElectronNet } = require('./engine/electron-net');

// 浏览器扩展通过 dmdl:// 链接唤起 DM（DM 没运行时）
const PROTOCOL = 'dmdl';
const launchedByLink = (argv) => argv.some((a) => String(a).toLowerCase().startsWith(PROTOCOL + ':'));
// dmdl://show：DM-player 里点“打开 DM 下载器”，要把窗口显示出来（dmdl://launch 是扩展的静默唤起）
const linkWantsShow = (argv) => argv.some((a) => String(a).toLowerCase().startsWith(PROTOCOL + '://show'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
app.setAppUserModelId('com.dm.downloader');

let win = null;
let tray = null;
let manager = null;
let quitting = false;

const ICON = path.join(__dirname, 'assets', 'icon.png');

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 700,
    minWidth: 780,
    minHeight: 480,
    title: 'Download Manager',
    icon: ICON,
    backgroundColor: '#f5f6f8',
    autoHideMenuBar: true,
    // 自绘标题栏（和 DM-player 一样）：右上角系统按钮左边放“关于”
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#ffffff', symbolColor: '#1d2129', height: 34 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    const quiet = (process.argv.includes('--hidden') || launchedByLink(process.argv)) && !linkWantsShow(process.argv);
    if (!quiet) win.show();
    const mode = manager.settings.floatMode;
    if (mode === 'always' || (mode === 'onClose' && quiet)) showFloat();
  });
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
      if (manager.settings.floatMode !== 'never') showFloat();
    }
  });
  // 页面里的链接一律用系统浏览器打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

let helpWin = null;
function openHelp(section) {
  const hash = section ? String(section).replace(/[^a-z]/g, '') : '';
  if (helpWin && !helpWin.isDestroyed()) {
    if (hash) helpWin.webContents.executeJavaScript(`location.hash = '#${hash}'`);
    bringToFront(helpWin);
    return;
  }
  helpWin = new BrowserWindow({
    width: 980,
    height: 720,
    minWidth: 640,
    minHeight: 420,
    title: 'Download Manager（DM）使用说明',
    icon: ICON,
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  helpWin.setMenuBarVisibility(false);
  helpWin.loadFile(path.join(__dirname, 'renderer', 'help.html'), hash ? { hash } : undefined);
  helpWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  helpWin.on('closed', () => { helpWin = null; });
}

// ---------- 下载完成后关机 ----------
// 打开后：正在下载 / 排队的任务全部下完（或出错）时，弹出 60 秒倒计时，可取消；到时间自动关机。
// 只生效一次，关机前或取消后自动关闭；手动暂停了任务则不关机。
const powerOff = { armed: false, watching: new Set(), win: null, timer: null, suppress: false };
const isActive = (t) => t.state === 'downloading' || t.state === 'queued';
function broadcastShutdown() {
  const st = { armed: powerOff.armed, counting: !!powerOff.win };
  for (const w of [win, floatWin]) if (w && !w.isDestroyed()) w.webContents.send('shutdown:state', st);
  updateTrayMenu();
}
function setShutdown(on) {
  if (!on) {
    powerOff.armed = false;
    powerOff.watching.clear();
    broadcastShutdown();
    return { ok: true, armed: false };
  }
  const active = manager.tasks.filter(isActive);
  if (!active.length) return { ok: false, armed: false, error: '现在没有正在下载或排队的任务。先开始下载，再打开“完成后关机”。' };
  powerOff.armed = true;
  powerOff.watching = new Set(active.map((t) => t.id));
  broadcastShutdown();
  notify('下载完成后关机', `已打开：${active.length} 个任务全部下完后，电脑将自动关机（关机前有 60 秒可以取消）`);
  return { ok: true, armed: true };
}
function checkShutdown() {
  // 设置里勾了“下载全部完成后自动关闭电脑”：有任务在下载时自动打开（不弹提示）
  if (powerOff.suppress && !manager.tasks.some(isActive)) powerOff.suppress = false; // 这一批下完了，下一批照常自动关机
  if (!powerOff.armed && !powerOff.win && !powerOff.suppress && manager.settings.shutdownAlways && manager.tasks.some(isActive)) {
    powerOff.armed = true;
    powerOff.watching = new Set(manager.tasks.filter(isActive).map((t) => t.id));
    broadcastShutdown();
    return;
  }
  if (!powerOff.armed || powerOff.win) return;
  // 中途新开始的任务也一起等
  for (const t of manager.tasks) if (isActive(t)) powerOff.watching.add(t.id);
  if (manager.tasks.some(isActive)) return;
  const watched = manager.tasks.filter((t) => powerOff.watching.has(t.id));
  if (watched.some((t) => t.state === 'paused')) {
    setShutdown(false);
    if (!manager.settings.shutdownAlways) notify('已取消完成后关机', '有任务被暂停了，所以不会自动关机。');
    return;
  }
  startShutdownCountdown(watched.filter((t) => t.state === 'error').length);
}
function startShutdownCountdown(failed) {
  powerOff.win = new BrowserWindow({
    width: 420, height: 230, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: false, title: '即将关机', icon: ICON, autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  powerOff.win.setMenuBarVisibility(false);
  powerOff.win.setAlwaysOnTop(true, 'screen-saver');
  powerOff.win.loadFile(path.join(__dirname, 'renderer', 'shutdown.html'), { query: { failed: String(failed || 0), seconds: process.env.IDW_TEST ? '3' : '60' } });
  powerOff.win.once('ready-to-show', () => bringToFront(powerOff.win));
  powerOff.win.on('closed', () => {
    powerOff.win = null;
    if (powerOff.armed) setShutdown(false); // 关掉倒计时窗口 = 取消
  });
  broadcastShutdown();
}
function doShutdown() {
  powerOff.armed = false;
  try { manager.save(true); } catch (_) { /* ignore */ }
  if (process.env.IDW_TEST) { global.__shutdownCalled = true; }
  else if (process.platform === 'win32') require('child_process').execFile('shutdown', ['/s', '/t', '0', '/c', 'DM：下载已全部完成，自动关机'], () => {});
  else require('child_process').execFile('shutdown', ['-h', 'now'], () => {});
  if (powerOff.win && !powerOff.win.isDestroyed()) powerOff.win.destroy();
  broadcastShutdown();
}

// ---------- 检查更新（从 GitHub 仓库读取最新版本号和更新内容） ----------
const UPDATE_REPO = 'serven918/download-manager';
const UPDATE_RAW = process.env.IDW_UPDATE_RAW || `https://raw.githubusercontent.com/${UPDATE_REPO}/main`; // 测试时可指向本地服务器
const UPDATE_PAGE = `https://github.com/${UPDATE_REPO}`;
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
async function checkUpdate() {
  const current = app.getVersion();
  const get = async (p) => {
    const r = await netFetch(`${UPDATE_RAW}/${p}?t=${Date.now()}`, { headers: { 'Cache-Control': 'no-cache' } });
    if (r.status === 404) throw new Error('GitHub 上找不到更新信息（仓库可能还是私有的，需要设为公开）');
    if (!r.ok) throw new Error('GitHub 返回 HTTP ' + r.status);
    return r.text();
  };
  try {
    const latest = JSON.parse(await get('package.json')).version;
    const newer = cmpVer(latest, current) > 0;
    let notes = [];
    if (newer) {
      try { notes = parseChangelog(await get('CHANGELOG.md')).filter((e) => cmpVer(e.version, current) > 0); } catch (_) { /* 只显示版本号 */ }
    }
    return {
      ok: true, current, latest, newer, notes,
      exe: `${process.env.IDW_UPDATE_DL || UPDATE_PAGE + '/raw/main/release'}/DM-Setup-${latest}.exe`,
      page: `${UPDATE_PAGE}/tree/main/release`,
    };
  } catch (e) {
    return { ok: false, current, error: /找不到更新|HTTP/.test(e.message) ? e.message : '连接 GitHub 失败：' + friendlyError(e) };
  }
}

// ---------- 打开软件时检查更新：有新版本就强制更新 ----------
// 只有确认 GitHub 上有更新的版本时才会拦住；网络不通、仓库读不到时不影响使用。
let forcedUpdate = null;      // 检查到的新版本信息
let updateTaskId = null;      // 正在下载的新版安装包任务
async function startupUpdateCheck(force) {
  if (!app.isPackaged && !force) return; // 开发、测试时不自动检查（测试里手动调用）
  const r = await checkUpdate();
  // 告诉主界面检测结果（底部状态栏显示几秒）
  const tell = () => { if (win && !win.isDestroyed()) win.webContents.send('update:checked', { ok: r.ok, newer: r.newer, current: r.current, latest: r.latest }); };
  if (win && !win.isDestroyed()) { if (win.webContents.isLoading()) win.webContents.once('did-finish-load', tell); else tell(); }
  if (!r.ok || !r.newer) return;
  forcedUpdate = r;
  showWindow();
  const send = () => { if (win && !win.isDestroyed()) win.webContents.send('update:force', r); };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send); else send();
}
function installUpdate() {
  const info = forcedUpdate;
  if (!info) return { ok: false, error: '没有需要安装的更新' };
  const existing = updateTaskId && manager.find(updateTaskId);
  if (existing && existing.state !== 'error') return { ok: true, id: updateTaskId };
  if (existing) manager.remove([existing.id], true);
  // 清掉上次没装完留下的安装包，避免新文件被改名成“(1)”
  const dir = path.join(app.getPath('temp'), 'DM-update');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  const t = manager.add({ url: info.exe, filename: `DM-Setup-${info.latest}.exe`, dir, threads: 8 });
  updateTaskId = t.id;
  return { ok: true, id: t.id };
}
function onUpdateDownloaded(t) {
  if (!updateTaskId || t.id !== updateTaskId) return false;
  const file = path.join(t.dir, t.filename);
  if (win && !win.isDestroyed()) win.webContents.send('update:ready', { file });
  if (process.env.IDW_TEST) { global.__installerOpened = file; return true; }
  // 运行新版安装程序（安装程序会自动关闭正在运行的 DM），然后退出
  setTimeout(() => {
    shell.openPath(file).then((err) => {
      if (err) { if (win && !win.isDestroyed()) win.webContents.send('update:failed', '无法运行安装程序：' + err); return; }
      setTimeout(() => { quitting = true; app.quit(); }, 1500);
    });
  }, 800);
  return true;
}

// ---------- 关于 DM：用户协议、隐私政策、侵权投诉指引、客服中心 ----------
let legalWin = null;
function openLegal(section) {
  const hash = section ? String(section).replace(/[^a-z]/g, '') : '';
  if (legalWin && !legalWin.isDestroyed()) {
    if (hash) legalWin.webContents.executeJavaScript(`location.hash = '#${hash}'`);
    bringToFront(legalWin);
    return;
  }
  // 把版本号填进页面后放到用户目录再打开（安装目录可能不可写）
  let file = path.join(__dirname, 'renderer', 'legal.html');
  try {
    const html = fs.readFileSync(file, 'utf8').replace(/\{\{VERSION\}\}/g, app.getVersion());
    const out = path.join(app.getPath('userData'), 'legal.html');
    fs.writeFileSync(out, html);
    file = out;
  } catch (_) { /* 用原文件 */ }
  legalWin = new BrowserWindow({
    width: 860, height: 720, minWidth: 520, minHeight: 420,
    title: '关于 Download Manager（DM）', icon: ICON, autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  legalWin.setMenuBarVisibility(false);
  legalWin.loadFile(file, hash ? { hash } : undefined);
  legalWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  legalWin.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) e.preventDefault(); });
  legalWin.on('closed', () => { legalWin = null; });
}

// ---------- 浏览器扩展安装向导 ----------
let guideWin = null;
let extStatus = { at: 0, version: '' };
// 每个浏览器（Chrome / Edge）里的扩展最后一次报到的时间；卸载时据此通知扩展自行移除
const extBrowsers = {};
const uninstall = { bye: false, acked: new Set(), skip: null };

function extensionDir() {
  if (!app.isPackaged) return path.join(__dirname, '..', 'extension');
  // 安装程序把扩展放在固定目录，升级时原地更新，浏览器里不用重新加载
  const fixed = path.join(path.dirname(process.execPath), 'chrome-extension');
  return fs.existsSync(path.join(fixed, 'manifest.json')) ? fixed : path.join(process.resourcesPath, 'extension');
}

function regAppPath(exe) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const keys = [
    `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}`,
    `HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}`,
  ];
  return keys.reduce(
    (p, key) => p.then((found) => found || new Promise((resolve) => {
      execFile('reg', ['query', key, '/ve'], { windowsHide: true }, (err, out) => {
        const m = !err && /REG_SZ\s+(.+\.exe)/i.exec(out || '');
        resolve(m && fs.existsSync(m[1].trim()) ? m[1].trim() : null);
      });
    })),
    Promise.resolve(null)
  );
}

async function findBrowsers() {
  const env = process.env;
  const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean);
  const list = [];
  const defs = [
    { id: 'chrome', name: 'Chrome', exe: 'chrome.exe', sub: ['Google', 'Chrome', 'Application'], page: 'chrome://extensions/' },
    { id: 'edge', name: 'Edge', exe: 'msedge.exe', sub: ['Microsoft', 'Edge', 'Application'], page: 'edge://extensions/' },
  ];
  for (const d of defs) {
    let exe = await regAppPath(d.exe);
    if (!exe) exe = roots.map((r) => path.join(r, ...d.sub, d.exe)).find((p) => fs.existsSync(p)) || null;
    if (exe) list.push({ ...d, path: exe });
  }
  return list;
}

/** 在最前面的 Chrome / Edge 窗口里按 Ctrl+L，输入扩展页地址并回车（只对浏览器窗口这样做，其他程序在最前面就什么都不做） */
// 用粘贴不用打字：中文输入法会把 : 和 / 变成中文标点（edge：、、extensions）
function typeIntoBrowser(b) {
  const proc = b.id === 'edge' ? 'msedge' : 'chrome';
  const url = b.page.replace(/\/$/, '');
  const ps = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public class DmFg { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); }
"@
$h = [DmFg]::GetForegroundWindow(); $p = 0; [DmFg]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null
$n = (Get-Process -Id $p).ProcessName
if ($n -eq '${proc}') { $s = New-Object -ComObject WScript.Shell; Set-Clipboard -Value '${url}'; $s.SendKeys('^l'); Start-Sleep -Milliseconds 200; $s.SendKeys('^v'); Start-Sleep -Milliseconds 150; $s.SendKeys('{ENTER}'); 'pasted' } else { 'skip:' + $n }`;
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true, timeout: 15000 }, (err, out) => {
    log.w('在浏览器地址栏输入扩展页地址：', err ? '失败 ' + err.message : String(out || '').trim());
  });
}

async function openBrowserExtensions(id) {
  const all = await findBrowsers();
  const b = all.find((x) => x.id === id) || all[0];
  if (!b) { log.w('打开浏览器扩展页面：没有找到 Chrome 或 Edge'); return { ok: false, error: '没有找到 Chrome 或 Edge' }; }
  // 浏览器已经开着时，常常不理会从外面传进来的 chrome:// 地址：用新窗口打开，同时把地址复制好，没打开就粘贴进地址栏
  clipboard.writeText(b.page.replace(/\/$/, ''));
  try {
    spawn(b.path, ['--new-window', b.page], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
    log.w(`打开浏览器扩展页面：${b.name}（${b.path}）${b.page}`);
    // 浏览器开着时常常不理会传进来的扩展页地址：等新窗口出来后，如果最前面的是 Chrome / Edge，就替你在地址栏输入地址并回车
    if (process.platform === 'win32') setTimeout(() => typeIntoBrowser(b), 2000);
  } catch (e) {
    log.w('打开浏览器扩展页面失败', b.path, e.message);
    return { ok: false, error: `打不开 ${b.name}：${e.message}` };
  }
  return { ok: true, name: b.name, page: b.page, copied: true };
}

function showExtensionFolder() {
  const dir = extensionDir();
  shell.showItemInFolder(dir); // 资源管理器里选中这个文件夹，直接拖进浏览器即可
  return dir;
}

function openExtensionGuide(auto) {
  if (guideWin && !guideWin.isDestroyed()) {
    bringToFront(guideWin);
  } else {
    guideWin = new BrowserWindow({
      width: 740,
      height: 780,
      minWidth: 600,
      minHeight: 520,
      title: '安装 DM 浏览器扩展',
      icon: ICON,
      autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    guideWin.setMenuBarVisibility(false);
    guideWin.loadFile(path.join(__dirname, 'renderer', 'extension-guide.html'), auto ? { query: { auto: '1' } } : undefined);
    guideWin.on('closed', () => { guideWin = null; });
  }
}

function broadcastExtStatus() {
  for (const w of [win, guideWin]) if (w && !w.isDestroyed()) w.webContents.send('ext:status', extStatus);
}

// ---------- 桌面悬浮窗 ----------
let floatWin = null;
const FLOAT_W = 196;
const FLOAT_H = 56;

const floatMini = { on: false, right: true, want: false }; // on：窗口现在是不是收缩的；want：悬浮窗里的图标要不要收缩（不显示时也记着）
/** 按 want 收缩 / 展开悬浮窗窗口（窗口不显示时只记下，显示时再摆） */
function applyFloatMini() {
  if (!floatVisible() || floatMini.want === floatMini.on) return;
  const on = floatMini.want;
  const b = floatWin.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  if (on) floatMini.right = b.x + b.width / 2 > wa.x + wa.width / 2;
  const dx = floatMini.right ? FLOAT_W - FLOAT_H : 0;
  floatWin.setBounds({ x: on ? b.x + dx : b.x - dx, y: b.y, width: on ? FLOAT_H : FLOAT_W, height: FLOAT_H });
  floatMini.on = on;
}
function floatBounds() {
  const saved = manager.settings.floatPos;
  if (saved) {
    // 确认保存的位置还在某个显示器里（换过显示器时防止跑到屏幕外）
    const d = screen.getDisplayMatching({ x: saved.x, y: saved.y, width: FLOAT_W, height: FLOAT_H }).workArea;
    const x = Math.min(Math.max(saved.x, d.x), d.x + d.width - FLOAT_W);
    const y = Math.min(Math.max(saved.y, d.y), d.y + d.height - FLOAT_H);
    return { x, y, width: FLOAT_W, height: FLOAT_H };
  }
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: wa.x + wa.width - FLOAT_W - 24, y: wa.y + wa.height - FLOAT_H - 90, width: FLOAT_W, height: FLOAT_H };
}

function createFloat() {
  floatWin = new BrowserWindow({
    ...floatBounds(),
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    title: 'DM 悬浮窗',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  floatWin.setAlwaysOnTop(true, 'floating');
  floatWin.setVisibleOnAllWorkspaces(true);
  floatWin.loadFile(path.join(__dirname, 'renderer', 'float.html'));
  floatWin.on('closed', () => { floatWin = null; floatMini.on = false; floatMini.want = false; });
}

function showFloat() {
  if (!floatWin || floatWin.isDestroyed()) createFloat();
  // 重新显示时先按展开的大小摆好，再按悬浮窗现在的状态收缩（以前关掉 DM 后窗口是展开的大小、图标却是收缩的圆，变成扁椭圆）
  floatWin.setBounds(floatBounds());
  floatMini.on = false;
  const shown = () => { floatWin.showInactive(); applyFloatMini(); };
  if (floatWin.webContents.isLoading()) floatWin.once('ready-to-show', shown);
  else shown();
  updateTrayMenu();
}

function hideFloat() {
  if (floatWin && !floatWin.isDestroyed()) floatWin.hide();
  updateTrayMenu();
}

const floatVisible = () => !!(floatWin && !floatWin.isDestroyed() && floatWin.isVisible());

function floatContextMenu() {
  Menu.buildFromTemplate([
    { label: '打开主界面', click: showWindow },
    { label: '新建任务…', click: () => promptAdd({ urls: [] }) },
    { type: 'separator' },
    { label: '全部开始', click: () => manager.startAll() },
    { label: '全部暂停', click: () => manager.pauseAll() },
    { type: 'separator' },
    { label: '隐藏悬浮窗', click: hideFloat },
    {
      label: '悬浮窗显示方式',
      submenu: [
        { label: '一直显示', type: 'radio', checked: manager.settings.floatMode === 'always', click: () => manager.updateSettings({ floatMode: 'always' }) },
        { label: '仅在关闭主窗口时显示', type: 'radio', checked: manager.settings.floatMode === 'onClose', click: () => manager.updateSettings({ floatMode: 'onClose' }) },
        { label: '不显示', type: 'radio', checked: manager.settings.floatMode === 'never', click: () => manager.updateSettings({ floatMode: 'never' }) },
      ],
    },
    { type: 'separator' },
    { label: '退出 DM', click: () => { quitting = true; app.quit(); } },
  ]).popup({ window: floatWin });
}

function showWindow() {
  if (!win) return;
  bringToFront(win);
  if (manager.settings.floatMode === 'onClose') hideFloat(); // “一直显示”模式下悬浮窗保持
}

// 把窗口真正放到桌面最前面（Windows 会阻止后台程序抢焦点，先置顶再取消）
function bringToFront(w) {
  if (!w || w.isDestroyed()) return;
  if (w.isMinimized()) w.restore();
  const wasTop = w.isAlwaysOnTop();
  w.setAlwaysOnTop(true, 'screen-saver');
  w.show();
  w.moveTop();
  w.focus();
  if (!w.isFocused()) w.flashFrame(true); // Windows 不让抢焦点时，任务栏按钮闪烁提醒
  w.once('focus', () => { if (!w.isDestroyed()) w.flashFrame(false); });
  setTimeout(() => {
    if (w.isDestroyed()) return;
    if (w === addWin) w.setAlwaysOnTop(true, 'screen-saver');
    else if (wasTop) w.setAlwaysOnTop(true, 'floating');
    else w.setAlwaysOnTop(false);
  }, 400);
}

// 新建任务：独立的小窗口，始终在桌面最前面，出现在鼠标所在的屏幕中间
let addWin = null;
function openAddWindow(payload) {
  if (addWin && !addWin.isDestroyed()) {
    addWin.webContents.send('prompt-add', payload); // 已打开：追加链接
    bringToFront(addWin);
    return;
  }
  const W = 580;
  const H = 450;
  const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  addWin = new BrowserWindow({
    width: W,
    height: H,
    useContentSize: true,
    x: Math.round(wa.x + (wa.width - W) / 2),
    y: Math.round(wa.y + (wa.height - H) / 2),
    minWidth: 480,
    minHeight: 400,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    title: '新建下载任务',
    icon: ICON,
    autoHideMenuBar: true,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  addWin.setMenuBarVisibility(false);
  // 新建任务窗口始终在桌面最前面（最高层级，悬浮窗、其他置顶窗口、全屏视频也盖不住它）
  addWin.setAlwaysOnTop(true, 'screen-saver');
  addWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  addWin.on('blur', () => { if (addWin && !addWin.isDestroyed()) { addWin.setAlwaysOnTop(true, 'screen-saver'); addWin.moveTop(); } });
  addWin.loadFile(path.join(__dirname, 'renderer', 'add.html'));
  addWin.webContents.once('did-finish-load', () => addWin.webContents.send('prompt-add', payload));
  addWin.once('ready-to-show', () => bringToFront(addWin));
  addWin.on('closed', () => { addWin = null; });
}

function promptAdd(payload) {
  openAddWindow(payload || { urls: [] });
}

function updateTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开主界面', click: showWindow },
      { label: '新建任务…', click: () => promptAdd({ urls: [] }) },
      { type: 'separator' },
      { label: '全部开始', click: () => manager.startAll() },
      { label: '全部暂停', click: () => manager.pauseAll() },
      { label: floatVisible() ? '隐藏桌面悬浮窗' : '显示桌面悬浮窗', click: () => (floatVisible() ? hideFloat() : showFloat()) },
      { label: '下载完成后关机', type: 'checkbox', checked: powerOff.armed, click: (it) => { const r = setShutdown(it.checked); if (!r.ok) { notify('下载完成后关机', r.error); updateTrayMenu(); } } },
      { label: '安装浏览器扩展…', click: () => openExtensionGuide(false) },
      { label: '使用说明', click: () => openHelp() },
      { label: '卸载 DM…', click: askUninstall },
      { type: 'separator' },
      { label: '退出', click: () => { quitting = true; app.quit(); } },
    ])
  );
}

// —— 卸载 ——
function uninstallerPath() {
  const p = path.join(path.dirname(process.execPath), 'Uninstall DM.exe');
  return fs.existsSync(p) ? p : '';
}

async function runUninstall(sender, { purge = false, deleteFiles = false, removeExtension = true } = {}) {
  const exe = uninstallerPath();
  if (!exe && !process.env.IDW_TEST) return { ok: false, error: '没有找到卸载程序（当前不是安装版）。请直接删除 DM 所在的文件夹。' };
  const say = (text) => { try { if (!sender.isDestroyed()) sender.send('uninstall:status', text); } catch (_) { /* ignore */ } };
  // 1. 停下所有下载；需要的话删除已下载的文件
  say('正在停止下载…');
  await manager.pauseAll();
  if (deleteFiles) {
    say('正在删除已下载的文件…');
    await manager.remove(manager.tasks.map((t) => t.id), true);
  }
  // 2. 通知 Chrome / Edge 里的扩展自行移除（扩展每 30 秒报到一次，最多等 35 秒，可跳过）
  const browsers = Object.keys(extBrowsers).filter((b) => Date.now() - extBrowsers[b] < 3 * 60 * 1000);
  if (removeExtension && browsers.length) {
    uninstall.bye = true;
    uninstall.acked.clear();
    const t0 = Date.now();
    await new Promise((resolve) => {
      uninstall.skip = resolve;
      const tick = () => {
        const left = browsers.filter((b) => !uninstall.acked.has(b));
        if (!left.length || Date.now() - t0 > 35000) return resolve();
        say(`正在通知 ${left.join('、')} 移除“DM 下载助手”扩展…（最多 ${Math.max(1, Math.ceil((35000 - (Date.now() - t0)) / 1000))} 秒）`);
        setTimeout(tick, 500);
      };
      tick();
    });
    uninstall.skip = null;
    await new Promise((r) => setTimeout(r, 800));
  }
  // 3. 启动卸载程序，退出 DM
  say('正在启动卸载程序…');
  const args = [purge ? '/PURGE' : '/KEEP', '/APP'];
  if (process.env.IDW_TEST) {
    global.__uninstallCall = { exe, args, acked: [...uninstall.acked], deleteFiles };
    return { ok: true, test: global.__uninstallCall };
  }
  try {
    require('child_process').spawn(exe, args, { detached: true, stdio: 'ignore' }).unref();
  } catch (err) {
    uninstall.bye = false;
    return { ok: false, error: '无法启动卸载程序：' + err.message };
  }
  setTimeout(() => { quitting = true; app.quit(); }, 300);
  return { ok: true };
}

function askUninstall() {
  showWindow();
  if (win && !win.isDestroyed()) win.webContents.send('ui:uninstall');
}

function createTray() {
  // 托盘图标：16px 单独绘制的清晰版，高分屏用 32px
  const trayImg = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray16.png'));
  try { trayImg.addRepresentation({ scaleFactor: 2, buffer: fs.readFileSync(path.join(__dirname, 'assets', 'tray32.png')) }); } catch (_) { /* ignore */ }
  tray = new Tray(trayImg);
  tray.setToolTip(`Download Manager (DM) ${app.getVersion()}`);
  updateTrayMenu();
  tray.on('click', showWindow);
}

// ---------- 剪贴板监听 ----------
let lastClip = '';
const recentClips = new Map(); // url -> 时间，防止重复新建
function startClipboardWatch() {
  lastClip = clipboard.readText().trim();
  setInterval(() => {
    const text = clipboard.readText().trim();
    if (text === lastClip) return;
    lastClip = text;
    handleClipText(text).catch(() => {});
  }, 1000);
}

// 处理一段复制的文字：DM 自己监听到的，或 DM 没运行时浏览器扩展替它记下、唤起 DM 后转交过来的
async function handleClipText(text) {
  {
    text = String(text || '').trim();
    const s = manager.settings;
    if (!s.clipboardMonitor || !text || text.length > 20000) return;
    const now = Date.now();
    for (const [u, t] of recentClips) if (now - t > 10 * 60 * 1000) recentClips.delete(u);
    const candidates = [...new Set(text.split(/\s+/).filter((u) => /^https?:\/\/\S+$/i.test(u)))]
      .slice(0, 200)
      .filter((u) => !recentClips.has(u) && !manager.tasks.some((t) => t.url === u && t.state !== 'done'));
    if (!candidates.length) return;
    // 有扩展名的直接判断；没有的才去问服务器（最多 5 个）
    const results = [];
    let probes = 0;
    for (const u of candidates) {
      const needsProbe = !/\.[a-z0-9]{1,8}$/i.test((() => { try { return new URL(u).pathname; } catch (_) { return ''; } })());
      if (needsProbe && ++probes > 5) continue;
      const r = await classifyUrl(u, s);
      if (r) results.push(r);
    }
    if (!results.length) return;
    results.forEach((r) => recentClips.set(r.url, now));
    if (s.clipboardAction === 'auto') {
      const added = results.map((r) => manager.add({ url: r.url, kind: r.kind }));
      notify(
        '已自动新建下载',
        added.length === 1 ? added[0].filename : `${added.length} 个文件：${added.slice(0, 3).map((t) => t.filename).join('、')}${added.length > 3 ? ' 等' : ''}`
      );
    } else {
      promptAdd({ urls: results.map((r) => r.url), kind: results.length === 1 ? results[0].kind : undefined, source: 'clipboard' });
    }
  }
}

// ---------- 浏览器扩展通信（仅本机，且只接受扩展发来的请求） ----------
function startExtensionServer() {
  const port = manager.settings.extensionPort || 6801;
  const server = http.createServer((req, res) => {
    const origin = req.headers.origin || '';
    // 谁能调用：
    //  - 带扩展 Origin 的请求（POST 时 Chrome 会带）
    //  - 不带 Origin、但带 X-IDW 头的请求（扩展的 GET 请求 Chrome 不带 Origin；网页加自定义头必须先预检，预检会被拒绝）
    //  - /ping 只是“在不在线”，无副作用，不带 Origin 也放行（兼容 1.3.0 及以前的扩展）
    //  - 带网页 Origin 的一律拒绝
    const extOrigin = /^(chrome|moz|edge)-extension:\/\//.test(origin);
    const pathOnly = (req.url || '').split('?')[0];
    const fromExtension =
      extOrigin || (!origin && (req.headers['x-idw'] === '1' || (req.method === 'GET' && pathOnly === '/ping')));
    const cors = extOrigin
      ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Content-Type, X-IDW' }
      : {};
    if (req.method === 'OPTIONS') { res.writeHead(extOrigin ? 204 : 403, cors); return res.end(); }
    if (!fromExtension) { res.writeHead(403); return res.end('forbidden'); }
    if (req.method === 'GET' && req.url.startsWith('/ping')) {
      const v = new URL(req.url, 'http://x').searchParams.get('v');
      if (v) {
        // 扩展报到：记下来，安装向导据此显示“已安装”
        const first = !extStatus.at;
        extStatus = { at: Date.now(), version: v, browser: /Edg\//.test(req.headers['user-agent'] || '') ? 'Edge' : 'Chrome' };
        if (!manager.settings.extensionSeenAt) manager.updateSettings({ extensionSeenAt: Date.now() });
        if (first || guideWin) broadcastExtStatus();
      }
      const br = /Edg\//.test(req.headers['user-agent'] || '') ? 'Edge' : 'Chrome';
      if (v) extBrowsers[br] = Date.now();
      let bye = false;
      if (v && uninstall.bye) { bye = true; uninstall.acked.add(br); }
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ app: 'idw', version: app.getVersion(), bye, lang: i18n.lang }));
    }
    if (req.method === 'POST' && req.url.startsWith('/clip')) {
      // DM 没运行时用户复制了下载地址：扩展唤起 DM 后把复制的内容转交过来
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 100000) req.destroy(); });
      req.on('end', () => {
        let text = '';
        try { text = String(JSON.parse(body).text || ''); } catch (_) { /* ignore */ }
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
        // 记下当前剪贴板，DM 自己的监听不会再处理同一段内容；重复地址由 handleClipText 去重
        lastClip = clipboard.readText().trim();
        handleClipText(text).catch(() => {});
      });
      return;
    }
    if (req.method === 'POST' && pathOnly === '/forget') {
      // DM-player 里连文件一起删掉的视频：下载列表里对应的任务也去掉（文件已经删了，这里不再删文件）
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
      req.on('end', async () => {
        let n = 0;
        try {
          const want = new Set((JSON.parse(body).paths || []).map((p) => path.resolve(String(p)).toLowerCase()));
          const ids = manager.tasks.filter((t) => want.has(path.resolve(t.dir, t.filename).toLowerCase())).map((t) => t.id);
          if (ids.length) { await manager.remove(ids, false); n = ids.length; log.w(`DM-player 删除了文件：下载列表里的任务也去掉 ${n} 个`); }
        } catch (_) { /* ignore */ }
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, removed: n }));
      });
      return;
    }
    if (req.method === 'POST' && pathOnly === '/show') {
      // DM-player 的“打开 DM 下载器”：DM 已经在托盘里运行时，把主窗口显示到最前面
      showWindow();
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      return res.end('{"ok":true}');
    }
    if (req.method === 'GET' && req.url.startsWith('/help')) {
      // 扩展里点 ? 打开使用说明的对应章节
      const section = new URL(req.url, 'http://x').searchParams.get('s') || 'browser';
      openHelp(section);
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      return res.end('{"ok":true}');
    }
    if (req.method === 'POST' && req.url === '/add') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
      req.on('end', () => {
        try {
          const d = JSON.parse(body);
          // 一次交一批（DM-player 的“全部交给 DM”）：每个带编好号的文件名，按顺序直接加进下载列表
          if (Array.isArray(d.items)) {
            const headers = {};
            if (d.referrer) headers.Referer = d.referrer;
            if (d.cookies) headers.Cookie = d.cookies;
            if (d.userAgent) headers['User-Agent'] = d.userAgent;
            const items = d.items.filter((x) => x && /^https?:\/\//i.test(x.url || '')).slice(0, 500);
            if (!items.length) throw new Error('bad url');
            for (const x of items) {
              const kind = x.kind === 'hls' ? 'hls' : undefined;
              const t = manager.add({ url: x.url, filename: String(x.filename || '').slice(0, 200) || undefined, headers, kind });
              log.w(`一次交来一批：新建任务 [${t.id}] ${t.filename} 网站=${log.host(t.url)}`);
            }
            showWindow();
            notify('已添加下载', `${items.length} 个文件，按顺序下载`);
            res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, added: items.length }));
            return;
          }
          const urls = (Array.isArray(d.urls) ? d.urls : [d.url]).filter((u) => /^https?:\/\//i.test(u || '')).slice(0, 2000);
          if (!urls.length) throw new Error('bad url');
          // DM-player 全集下载交来的每一集：名字已经在 DM-player 里定好了，直接加进下载列表，不弹“新建下载”（和安卓 DM 一样）
          if (d.named === true && urls.length === 1 && d.filename) {
            const headers = {};
            if (d.referrer) headers.Referer = d.referrer;
            if (d.cookies) headers.Cookie = d.cookies;
            if (d.userAgent) headers['User-Agent'] = d.userAgent;
            const t = manager.add({ url: urls[0], filename: String(d.filename).slice(0, 200), headers, kind: d.kind === 'hls' ? 'hls' : undefined });
            log.w(`全集下载：新建任务 [${t.id}] ${t.filename} 网站=${log.host(t.url)}`);
            res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, id: t.id }));
            return;
          }
          const headers = {};
          if (d.referrer) headers.Referer = d.referrer;
          if (d.cookies) headers.Cookie = d.cookies;
          if (d.userAgent) headers['User-Agent'] = d.userAgent;
          const kind = d.kind === 'hls' || d.kind === 'dash' ? d.kind : undefined;
          let filename = urls.length === 1 || kind === 'dash' ? String(d.filename || '').slice(0, 200) : '';
          // 网页视频（扩展用网页标题起名）：小李-第1集、小李-第2集…，已经有的接着编号（和安卓 DM 一样，src/nameseq.js）
          if (d.source === 'video' && filename) filename = numberedName(filename);
          const payload = { urls, filename, headers, size: d.fileSize || -1, kind, source: d.source || 'browser' };
          // 浏览器里的下载默认弹出新建任务窗口确认；左边栏打开“静默下载”（和安卓 DM 一样）就直接开始下载（silentBrowserAdd 只留给自动化测试）
          const MEDIA = /\.(mp4|mkv|avi|mov|wmv|flv|webm|m4v|rmvb|rm|3gp|mpg|mpeg|ts|m2ts|vob|m3u8|mp3|flac|wav|aac|m4a|ogg|oga|opus|wma|ape|amr|m4b|jpe?g|png|gif|webp|bmp|svg|ico|tiff?|avif|heic)(\?|#|$)/i;
          const isMedia = /^image\//i.test(payload.mime || '') || payload.source === 'video' || payload.source === 'links' || kind === 'hls' || kind === 'dash' || MEDIA.test(filename || '') || urls.some((u) => { try { return MEDIA.test(new URL(u).pathname); } catch (_) { return false; } });
          // 单个视频、音频（网页视频）开着静默下载也弹出新建窗口，让你确认名字再下载（和安卓 DM 一样）；普通文件、一次好几个的照样直接下载
          const AV = /\.(mp4|mkv|avi|mov|wmv|flv|webm|m4v|rmvb|rm|3gp|mpg|mpeg|ts|m2ts|vob|m3u8|mp3|flac|wav|aac|m4a|ogg|oga|opus|wma|ape|amr|m4b)(\?|#|$)/i;
          // 画面、声音分开的视频（kind=dash，urls 里是画面和声音两个文件）也是一个视频
          const askName = kind === 'dash' || (urls.length === 1 && (payload.source === 'video' || kind === 'hls' || AV.test(filename || '') || AV.test(urls[0])));
          if ((manager.settings.silentDownload && !askName) || (manager.settings.silentBrowserAdd && payload.source === 'capture' && !isMedia)) {
            let last;
            for (const url of urls) last = manager.add({ url, filename: filename || undefined, headers, size: urls.length === 1 ? d.fileSize : undefined, kind });
            log.w(`静默下载：直接开始 ${urls.length} 个（${payload.source}）${last ? '：' + last.filename : ''}`); // 静默：开始、完成都不弹通知
          } else {
            promptAdd(payload);
          }
          res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
          res.end('{"ok":true}');
        } catch (e) {
          res.writeHead(400, cors);
          res.end('{"ok":false}');
        }
      });
      return;
    }
    res.writeHead(404, cors);
    res.end();
  });
  server.on('error', (e) => console.error('扩展通信端口启动失败：', e.message));
  server.listen(port, '127.0.0.1');
}

/** 视频起名接着编号：DM 的下载列表、下载文件夹里已经有“小李5”“小李 - 5”或“小李第5集”，新的就叫小李-第6集 */
function numberedName(fn) {
  const m = /\.(mp4|mkv|webm|flv|mov|m4v|ts|avi|wmv|mp3|m4a|aac|flac|ogg|opus|wav)$/i.exec(fn);
  const ext = m ? m[0] : '', stem = ext ? fn.slice(0, -ext.length) : fn;
  const names = manager.tasks.map((t) => t.filename || '');
  try { names.push(...fs.readdirSync(manager.settings.downloadDir)); } catch (_) { /* 文件夹还没有 */ }
  return require('./nameseq').single(stem, names) + ext;
}

const activeNotes = new Set(); // 保留引用，防止通知被回收后点击无反应
function notify(title, body, onClick) {
  if (process.env.IDW_TEST) {
    // 自动化测试环境没有通知服务：打印出来，并把点击动作留给测试调用
    console.log('[通知]', title, '-', body);
    global.__idwLastNotifyClick = onClick || showWindow;
    (global.__idwNotes = global.__idwNotes || []).push(title + '|' + body);
    return;
  }
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: T(title), body: T(body), icon: ICON });
  activeNotes.add(n);
  n.on('click', () => { activeNotes.delete(n); (onClick || showWindow)(); });
  n.on('close', () => activeNotes.delete(n));
  n.show();
}

// 点击“下载完成”通知：问要打开文件还是文件夹
async function askOpenCompleted(task) {
  const file = path.join(task.dir, task.filename);
  if (!fs.existsSync(file)) {
    await dialog.showMessageBox({ type: 'warning', title: 'DM', message: '文件已不在原来的位置', detail: `${file}\n\n可能已被移动或删除。`, buttons: ['知道了'] });
    return;
  }
  const sizeMB = (fs.statSync(file).size / 1048576).toFixed(1);
  const { response } = await dialog.showMessageBox({
    type: 'info',
    title: '下载完成',
    message: task.filename,
    detail: `大小：${sizeMB} MB\n位置：${task.dir}`,
    buttons: ['打开文件', '打开所在文件夹', '关闭'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
    icon: ICON,
  });
  if (response === 0) {
    const err = await shell.openPath(file);
    if (err) dialog.showMessageBox({ type: 'warning', title: 'DM', message: '无法打开文件', detail: err, buttons: ['知道了'] });
  } else if (response === 1) {
    shell.showItemInFolder(file);
  }
}

// ---------- IPC ----------
function registerIpc() {
  ipcMain.handle('tasks:list', () => manager.snapshot());
  // 已删除：重新下载、永久删除、清空
  ipcMain.handle('trash:list', () => manager.trashSnapshot());
  ipcMain.handle('trash:restore', (_e, ids) => manager.restoreFromTrash(ids));
  ipcMain.handle('trash:purge', (_e, ids) => manager.purgeTrash(ids));
  ipcMain.handle('trash:empty', () => manager.emptyTrash());
  ipcMain.handle('app:newTask', () => openAddWindow({ urls: [] }));
  // 窗口按内容调整高度（不同电脑字体、缩放不同，固定高度会被截断）
  ipcMain.on('win:fit', (e, contentHeight) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!w || w.isDestroyed() || w.isMaximized()) return;
    const wa = screen.getDisplayMatching(w.getBounds()).workArea;
    const [cw] = w.getContentSize();
    const h = Math.min(Math.ceil(contentHeight), wa.height - 40);
    w.setContentSize(cw, h);
    const b = w.getBounds();
    if (b.y + b.height > wa.y + wa.height) w.setPosition(b.x, Math.max(wa.y, wa.y + wa.height - b.height));
  });
  ipcMain.handle('tasks:add', (_e, items) => {
    const added = [];
    for (const it of [].concat(items)) {
      try { const t = manager.add(it); added.push(t.id); log.w(`新建任务 [${t.id}] ${t.filename} 网站=${log.host(t.url)} 来源=${it.source || ''}`); } catch (e) { log.w('新建任务失败', log.host(it && (it.url || (it.urls || [])[0])), e.message); throw e; }
    }
    return added;
  });
  ipcMain.handle('tasks:start', (_e, ids) => manager.start(ids));
  ipcMain.handle('tasks:pause', (_e, ids) => manager.pause(ids));
  ipcMain.handle('tasks:startAll', () => manager.startAll());
  ipcMain.handle('tasks:pauseAll', () => manager.pauseAll());
  ipcMain.handle('tasks:remove', (_e, ids, deleteFiles) => manager.remove(ids, deleteFiles));
  ipcMain.handle('tasks:clearCompleted', (_e, deleteFiles) => manager.clearCompleted(!!deleteFiles));
  ipcMain.handle('tasks:redownload', (_e, id, opts) => manager.restart(id, opts || {}));
  ipcMain.handle('tasks:rename', async (_e, id, name) => {
    try { return { ok: true, filename: (await manager.rename(id, name)).filename }; } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('tasks:details', (_e, id) => manager.details(id));
  ipcMain.handle('tasks:setUrl', (_e, id, url) => {
    try { manager.setUrl(id, url); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('tasks:openFile', (_e, id) => {
    const t = manager.find(id);
    if (t && t.state === 'done') return shell.openPath(path.join(t.dir, t.filename));
  });
  ipcMain.handle('tasks:openFolder', (_e, id) => {
    const t = manager.find(id);
    if (!t) return shell.openPath(manager.settings.downloadDir);
    if (t.state === 'done') shell.showItemInFolder(path.join(t.dir, t.filename));
    else shell.openPath(t.dir);
  });
  ipcMain.handle('url:probe', async (_e, url, headers) => {
    try {
      if (/\.m3u8(\?|#|$)/i.test(url)) return { ok: true, ...(await probeHls(url, headers)) };
      const info = await probeUrl(url, headers, 12000);
      if (/mpegurl/i.test(info.contentType)) return { ok: true, ...(await probeHls(url, headers)) };
      return { ok: true, ...info };
    } catch (e) {
      return { ok: false, error: friendlyError(e) };
    }
  });
  ipcMain.handle('app:changelog', () => {
    // 读取 CHANGELOG.md，拆成 [{ version, date, items }]
    let text = '';
    try { text = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8'); } catch (_) { return []; }
    const out = [];
    for (const block of text.split(/^## /m).slice(1)) {
      const [head, ...lines] = block.split(/\r?\n/);
      const m = /^(\d+\.\d+\.\d+)\s*[（(]([^）)]*)[）)]/.exec(head.trim());
      if (!m) continue;
      out.push({ version: m[1], date: m[2], items: lines.filter((l) => /^\s*-\s+/.test(l)).map((l) => l.replace(/^\s*-\s+/, '').trim()) });
    }
    return out;
  });
  ipcMain.handle('app:help', (_e, section) => openHelp(section));
  ipcMain.handle('app:legal', (_e, section) => openLegal(section));
  ipcMain.handle('app:checkUpdate', async () => {
    const r = await checkUpdate();
    log.w('检查更新：', r.ok ? (r.newer ? '有新版本 v' + r.latest : '已是最新') : '失败 ' + r.error);
    if (r.ok && r.newer) forcedUpdate = r;
    return r;
  });
  ipcMain.handle('update:install', () => installUpdate());
  ipcMain.handle('update:state', () => ({ info: forcedUpdate, id: updateTaskId }));
  ipcMain.handle('app:downloadUpdate', (_e, info) => {
    // 新版安装包交给 DM 自己下载（弹出新建任务窗口）
    if (info && /^https:\/\/github\.com\/serven918\/download-manager\//.test(info.exe)) promptAdd({ urls: [info.exe], filename: `DM-Setup-${info.latest}.exe`, source: 'update' });
  });
  ipcMain.handle('app:openUpdatePage', (_e, url) => { if (/^https:\/\/github\.com\/serven918\/download-manager/.test(url)) shell.openExternal(url); });
  ipcMain.handle('shutdown:set', (_e, on) => {
    // 设置里开着“每次自动关机”时，手动关掉只对这一批下载有效
    if (!on && manager.settings.shutdownAlways) powerOff.suppress = true;
    if (on) powerOff.suppress = false;
    return setShutdown(!!on);
  });
  ipcMain.handle('shutdown:get', () => ({ armed: powerOff.armed, counting: !!powerOff.win }));
  ipcMain.handle('shutdown:now', () => doShutdown());
  ipcMain.handle('shutdown:cancel', () => { if (manager.settings.shutdownAlways) powerOff.suppress = true; setShutdown(false); if (powerOff.win && !powerOff.win.isDestroyed()) powerOff.win.close(); });
  ipcMain.handle('app:version', () => app.getVersion());
  // 标题栏右上角系统按钮的颜色跟着风格变
  ipcMain.handle('app:setOverlay', (_e, o) => {
    if (!win || win.isDestroyed() || !o) return;
    const ok = (c) => /^#[0-9a-f]{6}$/i.test(c);
    if (ok(o.color) && ok(o.symbolColor)) { try { win.setTitleBarOverlay({ color: o.color, symbolColor: o.symbolColor, height: 34 }); } catch (_) { /* 系统不支持 */ } }
  });
  // 导出日志：存到“下载”文件夹并打开所在位置
  ipcMain.handle('app:exportLog', () => {
    const tasks = manager.tasks.map((t) => `[${t.id}] ${t.filename} 状态=${t.state} 类型=${t.kind} 已下=${t.downloaded} 大小=${t.size} 网站=${log.host(t.url)}${t.error ? ' 错误=' + t.error : ''}`).join('\n');
    const f = log.exportTo(app.getPath('downloads'), '== 现在的任务 ==\n' + (tasks || '（没有任务）'));
    if (!process.env.IDW_TEST) shell.showItemInFolder(f);
    return f;
  });
  // 上传日志：只在用户点了才传，传到用户自己设置的 GitHub 私有仓库的 dm-logs 分支（见 logupload.js，和 DM-player、安卓 DM 一样）
  const logup = require('./logupload');
  if (process.env.DM_LOGUP_API) logup.setApi(process.env.DM_LOGUP_API);
  const logStore = logup.store(app.getPath('userData'), require('electron').safeStorage, [path.join(app.getPath('appData'), 'DM-player')]);
  // “上传日志的设置”开着时，等手机 DM 把密钥发过来（手机上点“发给电脑”），收到就自动填好；关了就停。不收文件。
  let keyRx = null;
  ipcMain.handle('app:logupWait', async (e, on) => {
    if (!on) { if (keyRx) { const r = keyRx; keyRx = null; (await r.catch(() => null))?.stop?.(); } return; }
    if (keyRx) return;
    const qt = require('./quicktransfer');
    keyRx = qt.start({
      name: require('os').hostname() + ' · DM', kind: 'pc', dir: app.getPath('temp'), log: (...a) => log.w(...a),
      ask: () => false,
      onKey: (k) => {
        if (!logup.looksLikeToken(k.token)) return false;
        logStore.set({ token: k.token, from: k.from });
        log.w('上传日志：收到', k.from, '发来的密钥');
        try { e.sender.send('app:logupKey', { from: k.from }); } catch (_) { /* */ }
        return true;
      },
    }).catch((err) => { log.w('等手机发密钥：打不开', err.message); keyRx = null; return null; });
  });
  ipcMain.handle('app:logupConfig', () => logStore.get());
  ipcMain.handle('app:logupSet', (_e, o) => logStore.set(o || {}));
  ipcMain.handle('app:logupUpload', async () => {
    const tg = logStore.target();
    if (!tg) return { needSetup: true };
    const p = logup.pathFor('pc', require('os').hostname());
    try {
      const tasks = manager.tasks.map((t) => `[${t.id}] ${t.filename} 状态=${t.state} 类型=${t.kind} 已下=${t.downloaded} 大小=${t.size} 网站=${log.host(t.url)}${t.error ? ' 错误=' + t.error : ''}`).join('\n');
      const f = log.exportTo(app.getPath('temp'), '== 现在的任务 ==\n' + (tasks || '（没有任务）'));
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
  ipcMain.handle('app:uninstallInfo', () => {
    const done = manager.tasks.filter((t) => t.state === 'done' && fs.existsSync(path.join(t.dir, t.filename)));
    const recent = Object.keys(extBrowsers).filter((b) => Date.now() - extBrowsers[b] < 3 * 60 * 1000);
    return { uninstaller: uninstallerPath(), packaged: app.isPackaged, doneFiles: done.length, browsers: recent };
  });
  ipcMain.handle('app:uninstallSkip', () => { if (uninstall.skip) uninstall.skip(); });
  ipcMain.handle('app:uninstall', (e, opts) => runUninstall(e.sender, opts || {}));
  ipcMain.handle('settings:get', () => manager.getSettings());
  ipcMain.handle('settings:set', (_e, patch) => manager.updateSettings(patch));
  ipcMain.handle('dialog:chooseDir', async (_e, current) => {
    const r = await dialog.showOpenDialog(win, { defaultPath: current, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('clipboard:write', (_e, text) => {
    lastClip = String(text).trim(); // DM 自己复制的，不触发剪贴板监听
    clipboard.writeText(String(text));
  });
  ipcMain.handle('app:openExtensionFolder', () => shell.openPath(extensionDir()));
  ipcMain.on('float:move', (_e, dx, dy) => {
    if (!floatVisible()) return;
    const [x, y] = floatWin.getPosition();
    floatWin.setPosition(Math.round(x + dx), Math.round(y + dy));
  });
  ipcMain.handle('float:moved', () => {
    if (!floatVisible()) return;
    const [x, y] = floatWin.getPosition();
    // 收缩时靠右收的：保存展开时的位置
    manager.updateSettings({ floatPos: { x: floatMini.on && floatMini.right ? x - (FLOAT_W - FLOAT_H) : x, y } });
  });
  // 不下载时收缩成只有图标的小圆块；靠屏幕右边时向右收，靠左时向左收
  ipcMain.handle('float:mini', (_e, on) => { floatMini.want = !!on; applyFloatMini(); });
  ipcMain.handle('float:openMain', () => showWindow());
  ipcMain.handle('float:menu', () => floatContextMenu());
  ipcMain.handle('float:drop', (_e, urls) => promptAdd({ urls: [].concat(urls).slice(0, 500), source: 'float' }));
  ipcMain.handle('ext:guide', () => openExtensionGuide(false));
  ipcMain.handle('ext:info', async () => ({
    dir: extensionDir(),
    browsers: (await findBrowsers()).map(({ id, name, page }) => ({ id, name, page })),
    status: extStatus,
    seenAt: manager.settings.extensionSeenAt || 0,
  }));
  ipcMain.handle('ext:openBrowser', (_e, id) => openBrowserExtensions(id));
  ipcMain.handle('ext:showFolder', () => showExtensionFolder());
}

// 从 IDW 改名为 DM：第一次启动时把旧的任务列表和设置搬过来
function migrateFromIDW() {
  try {
    const newData = path.join(app.getPath('userData'), 'data');
    const oldData = path.join(app.getPath('appData'), 'IDW', 'data');
    if (!fs.existsSync(path.join(newData, 'settings.json')) && !fs.existsSync(path.join(newData, 'tasks.json')) && fs.existsSync(oldData)) {
      fs.mkdirSync(newData, { recursive: true });
      for (const f of fs.readdirSync(oldData)) fs.copyFileSync(path.join(oldData, f), path.join(newData, f));
    }
  } catch (e) {
    console.error('迁移旧数据失败', e);
  }
}

/**
 * 下载好的视频、音频交给 DM-player：写进 DM-player 数据文件夹里的 from-dm.json，
 * DM-player 打开时 / 开着时读走并加入播放列表（DM-player 设置里可以关掉）。电脑上没装过 DM-player 就不写。
 */
const PLAYER_MEDIA = /\.(mp4|mkv|avi|mov|wmv|flv|webm|m4v|ts|m2ts|3gp|mpg|mpeg|rmvb|mp3|flac|wav|aac|m4a|ogg|opus|wma|ape)$/i;
function sendToPlayerList(t) {
  try {
    if (!PLAYER_MEDIA.test(t.filename || '')) return;
    const dir = process.env.DM_PLAYER_DATA || path.join(app.getPath('appData'), 'DM-player');
    if (!fs.existsSync(dir)) return;
    const f = path.join(dir, 'from-dm.json');
    let list = [];
    try { list = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { /* 还没有 */ }
    if (!Array.isArray(list)) list = [];
    list.push({ path: path.join(t.dir, t.filename), name: t.filename, at: Date.now() });
    fs.writeFileSync(f, JSON.stringify(list.slice(-500)));
    log.w('交给 DM-player 播放列表：' + t.filename);
  } catch (e) { log.w('交给 DM-player 播放列表失败', e.message); }
}

/** 开机启动：写进系统的开机启动项；开机启动时带 --hidden，只在托盘里，不弹窗口 */
let lastAutoStart = null;
function applyAutoStart(on) {
  on = !!on;
  if (on === lastAutoStart) return;
  lastAutoStart = on;
  log.w('开机启动：' + (on ? '打开' : '关闭'));
  if (process.env.IDW_TEST) { global.__autoStart = on; return; }
  if (!app.isPackaged) return; // 开发时不改系统设置
  try { app.setLoginItemSettings({ openAtLogin: on, path: process.execPath, args: ['--hidden'] }); } catch (e) { log.w('设置开机启动失败', e); }
}

app.whenReady().then(() => {
  log.init(app, 'DM');
  migrateFromIDW();
  // 注册 dmdl:// 唤起链接（安装程序也会写，这里再保证一次）
  if (app.isPackaged) {
    try { app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, ['--hidden']); } catch (_) { /* ignore */ }
  }
  installElectronNet(); // 下载走 Chromium 网络栈：系统代理、系统证书
  manager = new Manager(path.join(app.getPath('userData'), 'data'), path.join(app.getPath('downloads'), 'DM'));
  loadLang(manager.settings.lang);
  // 已完成任务的文件在电脑上被删掉了：自动放进“已删除”（打开时、回到窗口时、每 30 秒查一次）
  const checkMissing = () => {
    const n = manager.trashMissing();
    if (n && win && !win.isDestroyed()) win.webContents.send('toast', n === 1 ? '有 1 个下载好的文件在电脑上被删掉了，任务已放进“已删除”' : `有 ${n} 个下载好的文件在电脑上被删掉了，任务已放进“已删除”`);
  };
  setTimeout(checkMissing, 3000);
  setInterval(checkMissing, process.env.IDW_TEST ? 1500 : 30000);
  app.on('browser-window-focus', checkMissing);
  manager.on('trash', (list) => { if (win && !win.isDestroyed()) win.webContents.send('trash:update', list); });
  manager.on('log', (msg, t) => log.w(msg + (t ? ' 网站=' + log.host(t.url) : '')));
  manager.on('update', (list) => {
    checkShutdown();
    if (win && !win.isDestroyed()) win.webContents.send('tasks:update', list);
    if (floatVisible()) floatWin.webContents.send('tasks:update', list);
  });
  applyAutoStart(manager.settings.autoStart);
  let lastFloatMode = manager.settings.floatMode;
  manager.on('settings', (s) => {
    applyAutoStart(s.autoStart);
    // 换了语言：所有窗口重新打开页面，托盘菜单重建
    const before = i18n.lang;
    loadLang(s.lang);
    if (i18n.lang !== before) {
      BrowserWindow.getAllWindows().forEach((w) => { if (!w.isDestroyed()) w.webContents.reload(); });
      try { updateTrayMenu(); } catch (_) { /* 托盘还没建好 */ }
    }
    if (s.floatMode === lastFloatMode) return; // 只在悬浮窗模式改变时处理
    lastFloatMode = s.floatMode;
    if (s.floatMode === 'never') hideFloat();
    else if (s.floatMode === 'always' && !floatVisible()) showFloat();
    else if (s.floatMode === 'onClose' && win && win.isVisible()) hideFloat();
  });
  manager.on('completed', (t) => {
    if (onUpdateDownloaded(t)) return;
    sendToPlayerList(t);
    // 静默下载开着：下载完成也不弹通知（和安卓 DM 一样）
    if (manager.settings.notifyOnComplete && !manager.settings.silentDownload) notify('下载完成', `${t.filename}\n点击这里打开文件或文件夹`, () => askOpenCompleted({ dir: t.dir, filename: t.filename }));
  });
  manager.on('schedule', (what) => notify('定时任务', what === 'start' ? '已开始全部下载' : '已暂停全部下载'));

  registerIpc();
  createWindow();
  createTray();
  startClipboardWatch();
  startExtensionServer();
  if (process.argv.includes('--install-extension')) openExtensionGuide(true);
  setTimeout(() => startupUpdateCheck().catch(() => {}), 4000); // 打开软件就检测版本
  setInterval(() => { if (!forcedUpdate) startupUpdateCheck().catch(() => {}); }, 12 * 3600 * 1000); // 常驻托盘时每 12 小时再查一次
  if (process.env.IDW_TEST) global.__startupUpdateCheck = () => startupUpdateCheck(true);
});

app.on('second-instance', (_e, argv) => {
  if (argv.includes('--install-extension')) openExtensionGuide(true);
  else if (linkWantsShow(argv)) showWindow();
  else if (launchedByLink(argv)) { /* 浏览器扩展唤起：已经在运行，什么都不用做 */ }
  else showWindow();
});
app.on('window-all-closed', (e) => e.preventDefault());

let shuttingDown = false;
app.on('before-quit', (e) => {
  quitting = true;
  if (shuttingDown || !manager) return;
  e.preventDefault();
  shuttingDown = true;
  manager.shutdown().finally(() => app.exit(0));
});
