'use strict';
// DM-player 浏览器的扩展程序：加载已解压的扩展、从 Chrome / Edge 导入、从 Chrome 网上应用店或 .crx 文件安装
// 扩展装在 用户数据/extensions/<id>，列表记在 extensions.json；打开软件时自动加载启用的扩展
const { app, net, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const os = require('os');

let ses = null;
// DM-player 的内核（Electron）支持的扩展功能；用到其他功能的扩展可能打不开或不起作用（例如 AdGuard 的规则拦截）
const compat = require('./ext-compat');
// contextMenus 等由 ext-compat 补上（不会出错），declarativeNetRequest 的拦截规则由 DM-player 执行
// cookies、downloads、notifications、offscreen、sidePanel、userScripts、privacy 由 ext-bridge 实现
const SUPPORTED = new Set(['cookies', 'downloads', 'downloads.open', 'downloads.shelf', 'downloads.ui', 'notifications', 'offscreen', 'sidePanel', 'userScripts', 'privacy', 'menus', 'unlimitedStorage', 'background', 'declarativeNetRequest', 'declarativeNetRequestWithHostAccess', 'declarativeNetRequestFeedback', 'contextMenus', 'alarms', 'storage', 'unlimitedStorage', 'tabs', 'activeTab', 'scripting', 'webRequest', 'webRequestBlocking', 'management', 'i18n', 'runtime', 'extension', 'webNavigation']);
const dir = () => path.join(app.getPath('userData'), 'extensions');
const listFile = () => path.join(app.getPath('userData'), 'extensions.json');
let list = []; // [{ id(安装目录名), path, enabled, from }]
const loaded = new Map(); // 安装目录名 -> Electron 扩展对象

const api = () => (ses.extensions && ses.extensions.loadExtension ? ses.extensions : ses); // Electron 36 起用 ses.extensions
function save() { fs.writeFileSync(listFile(), JSON.stringify(list, null, 2)); }

/** 读扩展的 manifest，把 __MSG_xxx__ 换成中文（或默认语言）的文字 */
function readManifest(p) {
  const m = JSON.parse(fs.readFileSync(path.join(p, 'manifest.json'), 'utf8').replace(/^﻿/, ''));
  const locs = [];
  for (const l of ['zh_CN', 'zh', m.default_locale, 'en']) if (l && fs.existsSync(path.join(p, '_locales', l, 'messages.json'))) locs.push(l);
  const msgs = {};
  for (const l of locs.reverse()) {
    try { Object.assign(msgs, ...Object.entries(JSON.parse(fs.readFileSync(path.join(p, '_locales', l, 'messages.json'), 'utf8').replace(/^﻿/, ''))).map(([k, v]) => ({ [k.toLowerCase()]: v.message }))); } catch (_) { /* ignore */ }
  }
  const t = (s) => String(s || '').replace(/__MSG_(\w+)__/g, (_m, k) => msgs[k.toLowerCase()] || k);
  return { ...m, name: t(m.name), description: t(m.description), short_name: t(m.short_name) };
}
function iconOf(p, m) {
  const icons = m.icons || (m.action || m.browser_action || {}).default_icon || {};
  if (typeof icons === 'string') return path.join(p, icons);
  const best = Object.keys(icons).map(Number).sort((a, b) => Math.abs(a - 48) - Math.abs(b - 48))[0];
  return best ? path.join(p, icons[best]) : '';
}

async function loadOne(item) {
  if (loaded.has(item.id)) return loaded.get(item.id);
  // 装在 DM-player 里的扩展：补上缺的接口，读它的拦截规则
  if (path.resolve(item.path).startsWith(path.resolve(dir()))) { try { compat.patch(item.path); } catch (_) { /* ignore */ } }
  const ext = await api().loadExtension(item.path, { allowFileAccess: true });
  loaded.set(item.id, ext);
  compat.loadRules(item.id, item.path).catch(() => {});
  return ext;
}
async function unloadOne(item) {
  compat.unloadRules(item.id);
  const ext = loaded.get(item.id);
  if (!ext) return;
  try { api().removeExtension(ext.id); } catch (_) { /* ignore */ }
  loaded.delete(item.id);
}

async function init(session) {
  ses = session;
  try { list = JSON.parse(fs.readFileSync(listFile(), 'utf8')); } catch (_) { list = []; }
  list = list.filter((x) => fs.existsSync(path.join(x.path, 'manifest.json')));
  // 以前同一个扩展可能装了两份（文件夹名是随机的）：同名同版本的只留最新装的那个
  const seen = new Set();
  for (const it of [...list].reverse()) {
    let sig = it.id;
    try { const mm = readManifest(it.path); sig = (mm.key || mm.name) + '@' + mm.version; } catch (_) { /* ignore */ }
    if (seen.has(sig)) { list = list.filter((x) => x !== it); try { fs.rmSync(it.path, { recursive: true, force: true }); } catch (_) { /* ignore */ } }
    else seen.add(sig);
  }
  for (const it of list) if (it.enabled) { try { await loadOne(it); } catch (e) { it.error = e.message; require('./logger').w('加载扩展失败', it.id, e.message); } }
}

/** 给界面看的列表 */
function info() {
  return list.map((it) => {
    let m = {};
    try { m = readManifest(it.path); } catch (_) { /* ignore */ }
    const ext = loaded.get(it.id);
    const act = m.action || m.browser_action || m.page_action || {};
    const icon = iconOf(it.path, m);
    let iconData = '';
    try { if (icon && fs.existsSync(icon)) iconData = 'data:image/png;base64,' + fs.readFileSync(icon).toString('base64'); } catch (_) { /* ignore */ }
    const opt = (m.options_ui && m.options_ui.page) || m.options_page || '';
    const unsupported = [...new Set([...(m.permissions || []), ...(m.optional_permissions || [])].filter((p) => typeof p === 'string' && !SUPPORTED.has(p) && !/[:/*]/.test(p)))];
    return {
      key: it.id, id: ext ? ext.id : '', name: m.name || it.id, version: m.version || '', description: m.description || '', mv: m.manifest_version,
      enabled: !!it.enabled, rules: compat.ruleCount(it.id), from: it.from || '', icon: iconData, popup: act.default_popup || '', sidePanel: (m.side_panel || {}).default_path || '', options: opt, error: it.error || '', path: it.path, unsupported,
    };
  });
}

/** 把一个扩展文件夹复制进来并加载 */
/**
 * 扩展的 ID：和 Chrome 一样由 manifest 里的公钥算出来（同一个扩展每次都一样）；
 * 没有公钥时用名字算。同一个扩展再装一次会替换旧的，不会出现两份。
 */
function extId(m) {
  const src = m.key ? Buffer.from(String(m.key), 'base64') : Buffer.from('dm-player:' + (m.name || 'ext'));
  const hex = require('crypto').createHash('sha256').update(src).digest('hex').slice(0, 32);
  return hex.replace(/[0-9a-f]/g, (c) => String.fromCharCode(97 + parseInt(c, 16))); // 0-f → a-p
}

/** 扩展的文件可能在压缩包里的一层子文件夹里：找到 manifest.json 所在的文件夹 */
function findRoot(dir, depth = 0) {
  if (fs.existsSync(path.join(dir, 'manifest.json'))) return dir;
  if (depth >= 2) return null;
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    try { if (fs.statSync(p).isDirectory()) { const r = findRoot(p, depth + 1); if (r) return r; } } catch (_) { /* ignore */ }
  }
  return null;
}

async function install(src, from, key) {
  src = findRoot(src);
  if (!src) throw new Error('里面没有 manifest.json，不是扩展程序');
  const m = readManifest(src);
  // 文件夹名只用英文和数字：路径里有中文时，加载扩展会报“找不到文件夹”
  key = extId(m); // 同一个扩展不管从哪装，文件夹都一样：再装就是替换
  const dest = path.join(dir(), key);
  // 已装过同一个（同一个来源 id）：先卸掉旧的
  const old = list.find((x) => x.id === key);
  if (old) { await unloadOne(old); list = list.filter((x) => x !== old); }
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dir(), { recursive: true });
  if (path.resolve(src) !== path.resolve(dest)) fs.cpSync(src, dest, { recursive: true });
  if (!fs.existsSync(path.join(dest, 'manifest.json'))) throw new Error('复制扩展文件失败，请重试');
  // Chrome 打包时留下的签名文件夹，Electron 不需要
  fs.rmSync(path.join(dest, '_metadata'), { recursive: true, force: true });
  const item = { id: key, path: dest, enabled: true, from };
  list.push(item);
  try { await loadOne(item); } catch (e) { item.error = e.message; }
  save();
  require('./logger').w(`安装扩展 ${m.name} v${m.version} 来自 ${from}`, item.error ? '加载失败：' + item.error : '成功');
  return { ok: !item.error, name: m.name, error: item.error };
}

async function setEnabled(key, on) {
  const it = list.find((x) => x.id === key);
  if (!it) return;
  it.enabled = !!on;
  it.error = '';
  if (on) { try { await loadOne(it); } catch (e) { it.error = e.message; } } else await unloadOne(it);
  save();
}
async function remove(key) {
  const it = list.find((x) => x.id === key);
  if (!it) return;
  await unloadOne(it);
  list = list.filter((x) => x !== it);
  if (it.path.startsWith(dir())) fs.rmSync(it.path, { recursive: true, force: true });
  save();
}

// ---------- 从 Chrome / Edge 导入 ----------
function browserProfiles() {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const roots = process.platform === 'win32'
    ? [['Chrome', path.join(local, 'Google', 'Chrome', 'User Data')], ['Edge', path.join(local, 'Microsoft', 'Edge', 'User Data')]]
    : process.platform === 'darwin'
      ? [['Chrome', path.join(os.homedir(), 'Library', 'Application Support', 'Google', 'Chrome')], ['Edge', path.join(os.homedir(), 'Library', 'Application Support', 'Microsoft Edge')]]
      : [['Chrome', path.join(os.homedir(), '.config', 'google-chrome')], ['Edge', path.join(os.homedir(), '.config', 'microsoft-edge')]];
  if (process.env.DMP_CHROME_DIR) roots.unshift(['Chrome', process.env.DMP_CHROME_DIR]); // 测试用
  const out = [];
  for (const [browser, root] of roots) {
    let profs = [];
    try { profs = fs.readdirSync(root).filter((p) => p === 'Default' || /^Profile \d+$/.test(p)); } catch (_) { continue; }
    for (const p of profs) out.push({ browser, profile: p, dir: path.join(root, p, 'Extensions') });
  }
  return out;
}
/** 列出 Chrome / Edge 里装的扩展（每个取最新版本的文件夹） */
function scanBrowsers() {
  const found = [];
  const seen = new Set();
  for (const pr of browserProfiles()) {
    let ids = [];
    try { ids = fs.readdirSync(pr.dir); } catch (_) { continue; }
    for (const id of ids) {
      if (seen.has(id) || id === 'Temp') continue;
      let vers = [];
      try { vers = fs.readdirSync(path.join(pr.dir, id)).filter((v) => fs.existsSync(path.join(pr.dir, id, v, 'manifest.json'))); } catch (_) { continue; }
      if (!vers.length) continue;
      vers.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      const p = path.join(pr.dir, id, vers[0]);
      let m;
      try { m = readManifest(p); } catch (_) { continue; }
      if (m.theme || /^(Chrome Web Store Payments|Google 文档|Google Docs|Google Drive|Google 云端硬盘|Google Sheets|Google Slides|YouTube|Gmail)/i.test(m.name || '')) continue; // 自带的应用和主题跳过
      seen.add(id);
      const icon = iconOf(p, m);
      let iconData = '';
      try { if (icon && fs.existsSync(icon)) iconData = 'data:image/png;base64,' + fs.readFileSync(icon).toString('base64'); } catch (_) { /* ignore */ }
      found.push({ id, path: p, name: m.name, version: m.version, description: m.description, browser: pr.browser, icon: iconData, installed: list.some((x) => x.id === id) });
    }
  }
  return found;
}
async function importFromBrowser(items) {
  const res = [];
  for (const it of items) res.push({ name: it.name, ...(await install(it.path, it.browser, it.id).catch((e) => ({ ok: false, error: e.message }))) });
  return res;
}

// ---------- .crx 文件 / Chrome 网上应用店 ----------
/** 解开 zip（crx 去掉文件头就是 zip） */
function unzip(buf, dest) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('不是有效的扩展程序文件');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('扩展程序文件已损坏');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    const target = path.join(dest, name);
    if (!path.resolve(target).startsWith(path.resolve(dest))) continue; // 防止解到外面去
    if (name.endsWith('/')) { fs.mkdirSync(target, { recursive: true }); continue; }
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + csize);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, method === 8 ? zlib.inflateRawSync(data) : data);
  }
}
function crxToZip(buf) {
  if (buf.toString('latin1', 0, 4) !== 'Cr24') return buf; // 本来就是 zip
  const ver = buf.readUInt32LE(4);
  if (ver === 3) return buf.subarray(12 + buf.readUInt32LE(8));
  return buf.subarray(16 + buf.readUInt32LE(8) + buf.readUInt32LE(12)); // crx2
}
async function installCrxBuffer(buf, from, key) {
  const tmp = path.join(app.getPath('temp'), 'dmp-crx-' + Date.now());
  try {
    unzip(crxToZip(buf), tmp);
    // 离线包（.zip）里面装的是一个 .crx：再解一层
    if (!findRoot(tmp)) {
      const inner = fs.readdirSync(tmp).find((n) => /\.crx$/i.test(n));
      if (inner) return await installCrxBuffer(fs.readFileSync(path.join(tmp, inner)), from, key);
    }
    return await install(tmp, from, key);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
async function installCrxFile(file) { return installCrxBuffer(fs.readFileSync(file), '.crx 文件'); }

function fetchBuf(url) {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, session: require('electron').session.fromPartition('dmp-net'), redirect: 'follow' }); // 不走装了扩展的浏览器会话（会失败）
    req.on('response', (res) => {
      if (res.statusCode >= 400) return reject(new Error('HTTP ' + res.statusCode));
      const c = [];
      res.on('data', (d) => c.push(d));
      res.on('end', () => resolve(Buffer.concat(c)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}
/** 从 Chrome 网上应用店安装：可以填扩展的网址或 32 位 id */
async function installFromStore(text) {
  const m = /([a-p]{32})/.exec(String(text || ''));
  if (!m) return { ok: false, error: '没找到扩展的 ID。请粘贴 Chrome 网上应用店里扩展页面的网址' };
  const id = m[1];
  const base = process.env.DMP_CRX_URL || 'https://clients2.google.com/service/update2/crx';
  const url = `${base}?response=redirect&prodversion=${process.versions.chrome}&acceptformat=crx2,crx3&x=id%3D${id}%26uc`;
  let buf;
  try { buf = await fetchBuf(url); } catch (e) { return { ok: false, error: '连不上 Google（国内网络常见）。可以点“去 crxsoso.com 找扩展”，在网页里点下载 .crx，DM-player 会自动安装' }; }
  if (buf.length < 100) return { ok: false, error: '网上应用店没有返回这个扩展' };
  return installCrxBuffer(buf, 'Chrome 网上应用店', id);
}

// ---------- 点扩展图标：弹出它的小窗口 ----------
let popupWin = null;
function openPopup(parent, key, x, y) {
  const it = info().find((e) => e.key === key);
  if (!it || !it.id || !it.popup) return false;
  if (popupWin && !popupWin.isDestroyed()) popupWin.close();
  popupWin = new BrowserWindow({
    parent, x: Math.round(x), y: Math.round(y), width: 25, height: 25, show: false, frame: false, resizable: false, skipTaskbar: true,
    backgroundColor: '#ffffff', webPreferences: { session: ses, sandbox: true, enablePreferredSizeMode: true },
  });
  const w = popupWin;
  w.loadURL(`chrome-extension://${it.id}/${it.popup.replace(/^\//, '')}`);
  // 和 Chrome 一样按弹窗内容的大小调整窗口（最大 800×600）
  const right = x + 360;
  const fit = (size) => {
    if (w.isDestroyed() || !size) return;
    const nw = Math.min(800, Math.max(25, size.width)), nh = Math.min(600, Math.max(25, size.height));
    w.setBounds({ x: Math.round(Math.max(0, right - nw)), y: Math.round(y), width: nw, height: nh });
  };
  w.webContents.on('preferred-size-changed', (_e, size) => fit(size));
  w.webContents.on('did-finish-load', () => setTimeout(() => { if (!w.isDestroyed()) w.show(); }, 60));
  w.on('blur', () => { if (!w.isDestroyed()) w.close(); });
  return true;
}

module.exports = { init, info, install, setEnabled, remove, scanBrowsers, importFromBrowser, installCrxFile, installFromStore, openPopup, unzip, crxToZip };
