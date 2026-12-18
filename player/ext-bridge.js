'use strict';
// 扩展功能通道：Electron 没有的扩展接口（cookies、下载、通知、右键菜单、侧边栏、离屏页面、用户脚本），
// 由扩展里的补丁（ext-compat.js 写进去的 dm-compat.js）通过这个本机通道交给 DM-player 执行。
// 只监听 127.0.0.1，每次启动换一个随机口令，网页拿不到口令就用不了。
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Notification, webContents } = require('electron');

let ses = null;
let server = null;
let port = 0;
const token = crypto.randomBytes(24).toString('hex');
let getWin = () => null;
let extName = (id) => id;
let downloadDir = () => app.getPath('downloads');

// ---------- 保存的数据：右键菜单、用户脚本（扩展重启后还在） ----------
const stateFile = () => path.join(app.getPath('userData'), 'ext-bridge.json');
let state = { menus: {}, scripts: {} };
function loadState() { try { state = Object.assign({ menus: {}, scripts: {} }, JSON.parse(fs.readFileSync(stateFile(), 'utf8'))); } catch (_) { /* 第一次 */ } }
let saveTimer = 0;
function saveState() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { fs.writeFileSync(stateFile(), JSON.stringify(state)); } catch (_) { /* ignore */ } }, 300); }

// ---------- 发给扩展的事件（扩展后台一直在等） ----------
const queues = new Map(); // 扩展 id -> [事件]
const waiters = new Map(); // 扩展 id -> [res]
function push(ext, api, event, args) {
  if (!queues.has(ext)) queues.set(ext, []);
  const q = queues.get(ext);
  q.push({ api, event, args });
  if (q.length > 200) q.splice(0, q.length - 200);
  flush(ext);
  // 扩展后台睡着了就叫醒它
  if (ses && ses.serviceWorkers && ses.serviceWorkers.startWorkerForScope) ses.serviceWorkers.startWorkerForScope(`chrome-extension://${ext}/`).catch(() => {});
}
function flush(ext) {
  const ws = waiters.get(ext);
  const q = queues.get(ext);
  if (!ws || !ws.length || !q || !q.length) return;
  const res = ws.shift();
  clearTimeout(res.__t);
  queues.set(ext, []);
  sendJson(res, q);
}
function sendJson(res, obj, code) {
  if (res.writableEnded) return;
  res.writeHead(code || 200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-DM-Token' });
  res.end(JSON.stringify(obj === undefined ? null : obj));
}

function tabOf(wc) {
  if (!wc || wc.isDestroyed()) return null;
  return { id: wc.id, index: 0, windowId: 1, active: true, highlighted: true, selected: true, pinned: false, incognito: false, url: wc.getURL(), title: wc.getTitle(), status: 'complete' };
}
function extPath(ext) {
  const api = ses.extensions && ses.extensions.getExtension ? ses.extensions : ses;
  const e = api.getExtension(ext);
  return e ? e.path : '';
}
function manifestOf(ext) { try { return JSON.parse(fs.readFileSync(path.join(extPath(ext), 'manifest.json'), 'utf8')); } catch (_) { return {}; } }

// ---------- Cookie ----------
function toChromeCookie(c) {
  return { name: c.name, value: c.value, domain: c.domain, hostOnly: !!c.hostOnly, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly,
    sameSite: c.sameSite || 'unspecified', session: !!c.session, expirationDate: c.expirationDate, storeId: '0' };
}
const cookies = {
  async get(d) { const l = await ses.cookies.get({ url: d.url, name: d.name }); return l.length ? toChromeCookie(l[0]) : null; },
  async getAll(d) {
    d = d || {};
    const f = {};
    for (const k of ['url', 'name', 'domain', 'path', 'secure', 'session']) if (d[k] !== undefined) f[k] = d[k];
    return (await ses.cookies.get(f)).map(toChromeCookie);
  },
  async set(d) {
    const o = { url: d.url, name: d.name || '', value: d.value || '' };
    for (const k of ['domain', 'path', 'secure', 'httpOnly', 'expirationDate', 'sameSite']) if (d[k] !== undefined) o[k] = d[k];
    await ses.cookies.set(o);
    return cookies.get({ url: d.url, name: o.name });
  },
  async remove(d) { await ses.cookies.remove(d.url, d.name); return { url: d.url, name: d.name, storeId: '0' }; },
  async getAllCookieStores() { return [{ id: '0', tabIds: webContents.getAllWebContents().filter((w) => w.getType() === 'webview').map((w) => w.id) }]; },
};

// ---------- 下载 ----------
let dlId = 0;
const downloads = {
  async download(d) {
    const id = ++dlId;
    const url = String(d.url || '');
    if (url.startsWith('data:')) {
      // 扩展自己生成的文件（导出的设置、翻译好的文档等）：直接存进下载文件夹
      const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(url);
      if (!m) throw new Error('下载地址不对');
      const buf = m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]));
      const dir = downloadDir();
      fs.mkdirSync(dir, { recursive: true });
      let name = path.basename(String(d.filename || 'download').replace(/[\\/]+/g, '/')).replace(/[<>:"|?*]/g, '_') || 'download';
      let file = path.join(dir, name);
      for (let i = 1; fs.existsSync(file); i++) file = path.join(dir, name.replace(/(\.[^.]*)?$/, ` (${i})$1`));
      fs.writeFileSync(file, buf);
      const w = getWin();
      if (w) w.webContents.send('toast', '扩展保存了文件：' + path.basename(file));
      return id;
    }
    if (!/^https?:/i.test(url)) throw new Error('只支持 http / https 下载');
    ses.downloadURL(url); // 走 DM-player 平时的下载流程（交给 DM 或自己保存）
    return id;
  },
  async search() { return []; },
  async erase() { return []; },
};

// ---------- 通知 ----------
const notifications = {
  async create(id, opt) {
    if (typeof id === 'object') { opt = id; id = ''; }
    id = id || 'n' + Date.now();
    const ext = this.ext;
    if (Notification.isSupported()) {
      const n = new Notification({ title: (opt && opt.title) || extName(ext), body: (opt && opt.message) || '' });
      n.on('click', () => push(ext, 'notifications', 'onClicked', [id]));
      n.on('close', () => push(ext, 'notifications', 'onClosed', [id, true]));
      n.show();
    }
    return id;
  },
  async clear() { return true; },
  async getAll() { return {}; },
};

// ---------- 右键菜单 ----------
const contextMenus = {
  async create(p) { const m = (state.menus[this.ext] = state.menus[this.ext] || {}); m[String(p.id)] = Object.assign({ order: Date.now() + Math.random() }, p); saveState(); return p.id; },
  async update(id, p) { const m = state.menus[this.ext] || {}; if (m[String(id)]) Object.assign(m[String(id)], p); saveState(); },
  async remove(id) {
    const m = state.menus[this.ext] || {};
    const del = (k) => { delete m[k]; for (const x of Object.keys(m)) if (String(m[x].parentId) === k) del(x); };
    del(String(id));
    saveState();
  },
  async removeAll() { state.menus[this.ext] = {}; saveState(); },
};

function patternRe(p) {
  if (p === '<all_urls>') return /^(https?|file|ftp):/i;
  const m = /^(\*|https?|file|ftp|wss?):\/\/([^/]*)(\/.*)?$/.exec(p);
  if (!m) return null;
  const scheme = m[1] === '*' ? 'https?' : m[1];
  const host = m[2] === '*' ? '[^/]*' : m[2].startsWith('*.') ? '(?:[^/]*\\.)?' + m[2].slice(2).replace(/[.]/g, '\\.') : m[2].replace(/[.]/g, '\\.').replace(/\*/g, '[^/]*');
  const p2 = (m[3] || '/*').split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp('^' + scheme + ':\\/\\/' + host + '(?::\\d+)?' + p2 + '$', 'i');
}
function urlMatches(url, patterns, excludes) {
  const ok = (l) => (l || []).some((p) => { const r = patternRe(p); return r && r.test(url); });
  if (patterns && patterns.length && !ok(patterns)) return false;
  if (excludes && excludes.length && ok(excludes)) return false;
  return true;
}

/** 网页右键时，加上扩展的菜单项 */
function menuItems(wc, p) {
  const out = [];
  const ctx = new Set(['all']);
  if (p.selectionText) ctx.add('selection');
  if (p.linkURL) ctx.add('link');
  if (p.isEditable) ctx.add('editable');
  if (p.mediaType === 'image') ctx.add('image');
  if (p.mediaType === 'video') ctx.add('video');
  if (p.mediaType === 'audio') ctx.add('audio');
  if (p.frameURL) ctx.add('frame');
  if (!p.selectionText && !p.linkURL && !p.isEditable && !['image', 'video', 'audio'].includes(p.mediaType)) ctx.add('page');
  const pageUrl = wc.getURL();
  for (const ext of Object.keys(state.menus)) {
    if (!extPath(ext)) continue; // 扩展没加载（关掉或删掉了）
    const items = Object.values(state.menus[ext]).filter((x) => x.visible !== false).sort((a, b) => a.order - b.order);
    const fits = (x) => (x.contexts || ['page']).some((c) => ctx.has(c)) && urlMatches(pageUrl, x.documentUrlPatterns)
      && (!x.targetUrlPatterns || urlMatches(p.linkURL || p.srcURL || '', x.targetUrlPatterns));
    const info = (x) => ({ menuItemId: x.id, parentMenuItemId: x.parentId, selectionText: p.selectionText || undefined, linkUrl: p.linkURL || undefined, srcUrl: p.srcURL || undefined,
      pageUrl, frameUrl: p.frameURL || undefined, mediaType: p.mediaType && p.mediaType !== 'none' ? p.mediaType : undefined, editable: !!p.isEditable, checked: x.checked });
    const build = (parent) => items.filter((x) => String(x.parentId || '') === String(parent || '') && fits(x)).map((x) => {
      if (x.type === 'separator') return { type: 'separator' };
      const sel = (p.selectionText || '').trim();
      const label = String(x.title || '').replace(/%s/g, sel.length > 24 ? sel.slice(0, 24) + '…' : sel);
      const kids = build(x.id);
      const item = { label, enabled: x.enabled !== false };
      if (kids.length) item.submenu = kids;
      else {
        if (x.type === 'checkbox' || x.type === 'radio') { item.type = x.type; item.checked = !!x.checked; }
        item.click = () => { if (x.type === 'checkbox') x.checked = !x.checked; push(ext, 'contextMenus', 'onClicked', [info(x), tabOf(wc)]); };
      }
      return item;
    });
    const top = build('');
    if (!top.length) continue;
    // 和 Chrome 一样：一个扩展有多项时收进以扩展名命名的子菜单
    if (top.length === 1 && !top[0].submenu) out.push(top[0]);
    else out.push({ label: extName(ext), submenu: top });
  }
  return out;
}

// ---------- 侧边栏、离屏页面 ----------
const panels = new Map(); // 扩展 id -> { path, win }
function sidePath(ext) {
  const p = panels.get(ext);
  if (p && p.path) return p.path;
  return (manifestOf(ext).side_panel || {}).default_path || '';
}
function openSidePanel(ext) {
  const rel = sidePath(ext);
  if (!rel) return false;
  const p = panels.get(ext) || {};
  panels.set(ext, p);
  if (p.win && !p.win.isDestroyed()) { p.win.show(); p.win.focus(); return true; }
  const main = getWin();
  const b = main ? main.getBounds() : { x: 100, y: 100, width: 1200, height: 800 };
  p.win = new BrowserWindow({ x: b.x + b.width - 420, y: b.y + 80, width: 400, height: Math.max(500, b.height - 100), title: extName(ext), autoHideMenuBar: true,
    parent: main || undefined, webPreferences: { session: ses, sandbox: true } });
  p.win.loadURL(`chrome-extension://${ext}/${String(rel).replace(/^\//, '')}`);
  return true;
}
const sidePanel = {
  async setOptions(o) { const p = panels.get(this.ext) || {}; if (o && o.path) p.path = o.path; panels.set(this.ext, p); },
  async getOptions() { return { path: sidePath(this.ext), enabled: true }; },
  async setPanelBehavior(o) { const p = panels.get(this.ext) || {}; p.onAction = !!(o && o.openPanelOnActionClick); panels.set(this.ext, p); },
  async getPanelBehavior() { const p = panels.get(this.ext) || {}; return { openPanelOnActionClick: !!p.onAction }; },
  async open() { openSidePanel(this.ext); },
};
const offscreenWins = new Map();
const offscreen = {
  async createDocument(o) {
    const old = offscreenWins.get(this.ext);
    if (old && !old.isDestroyed()) throw new Error('Only a single offscreen document may be created.');
    const w = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { session: ses, sandbox: true, backgroundThrottling: false } });
    offscreenWins.set(this.ext, w);
    w.__url = `chrome-extension://${this.ext}/${String(o.url || '').replace(/^\//, '')}`;
    await w.loadURL(w.__url).catch(() => {});
  },
  async closeDocument() { const w = offscreenWins.get(this.ext); if (w && !w.isDestroyed()) w.destroy(); offscreenWins.delete(this.ext); },
  async hasDocument() { const w = offscreenWins.get(this.ext); return !!(w && !w.isDestroyed()); },
};
const runtime = {
  async getContexts(f) {
    const out = [];
    const w = offscreenWins.get(this.ext);
    if (w && !w.isDestroyed() && (!f || !f.contextTypes || f.contextTypes.includes('OFFSCREEN_DOCUMENT'))) {
      out.push({ contextType: 'OFFSCREEN_DOCUMENT', documentUrl: w.__url, documentOrigin: `chrome-extension://${this.ext}`, contextId: 'offscreen', tabId: -1, windowId: -1, frameId: 0, incognito: false });
    }
    return out;
  },
};

// ---------- 标签页：告诉扩展“当前网页”是哪个（Electron 自己会把弹窗当成当前网页） ----------
let activeTabId = -1;
function setActiveTab(id) { if (typeof id === 'number' && id >= 0) activeTabId = id; }
function pageTabs() {
  const all = webContents.getAllWebContents().filter((wc) => { try { return !wc.isDestroyed() && /^(https?|file):/.test(wc.getURL()) && wc.getType() !== 'backgroundPage' && !(getWin() && getWin().webContents === wc); } catch (_) { return false; } });
  const act = all.find((wc) => wc.id === activeTabId) || all.find((wc) => wc.getType() === 'webview' && wc.isFocused()) || all[all.length - 1];
  return all.map((wc, i) => Object.assign(tabOf(wc), { index: i, active: wc === act, highlighted: wc === act, selected: wc === act, status: wc.isLoading() ? 'loading' : 'complete', favIconUrl: '' }));
}
const tabs = {
  async query(q) {
    q = q || {};
    let list = pageTabs();
    if (q.active === true || q.highlighted === true || q.lastFocusedWindow === true && q.active !== false) list = list.filter((t) => t.active);
    if (q.active === false) list = list.filter((t) => !t.active);
    if (q.url) list = list.filter((t) => urlMatches(t.url, [].concat(q.url)));
    if (q.status) list = list.filter((t) => t.status === q.status);
    if (q.title) { const re = patternRe(String(q.title)); list = list.filter((t) => re.test(t.title)); }
    return list;
  },
  async get(id) { const t = pageTabs().find((x) => x.id === id); if (!t) throw new Error(`No tab with id: ${id}.`); return t; },
  async getCurrent() { return undefined; },
  async create(o) { o = o || {}; const w = getWin(); if (w && !w.isDestroyed() && o.url) w.webContents.send('ext-open-tab', String(o.url)); return { id: -1, url: o.url || '', active: true, index: 0, windowId: 1 }; },
  async update(id, o) { o = o || {}; const t = id == null ? pageTabs().find((x) => x.active) : pageTabs().find((x) => x.id === id); if (t && o.url) { try { webContents.fromId(t.id).loadURL(o.url); } catch (_) { /* ignore */ } } return t; },
  async reload(id) { const t = id == null ? pageTabs().find((x) => x.active) : pageTabs().find((x) => x.id === id); if (t) { try { webContents.fromId(t.id).reload(); } catch (_) { /* ignore */ } } },
  async captureVisibleTab() { const t = pageTabs().find((x) => x.active); if (!t) return ''; const img = await webContents.fromId(t.id).capturePage(); return 'data:image/png;base64,' + img.toPNG().toString('base64'); },
};

// ---------- 用户脚本（userScripts） ----------
const userScripts = {
  async register(list) {
    const m = (state.scripts[this.ext] = state.scripts[this.ext] || {});
    for (const s of list || []) { if (m[s.id]) throw new Error(`用户脚本“${s.id}”已经注册过了`); m[s.id] = s; }
    saveState();
  },
  async update(list) { const m = state.scripts[this.ext] || {}; for (const s of list || []) if (m[s.id]) Object.assign(m[s.id], s); saveState(); },
  async unregister(f) { const m = state.scripts[this.ext] || {}; for (const k of Object.keys(m)) if (!f || !f.ids || f.ids.includes(k)) delete m[k]; saveState(); },
  async getScripts(f) { return Object.values(state.scripts[this.ext] || {}).filter((s) => !f || !f.ids || f.ids.includes(s.id)); },
  async configureWorld() {},
  async resetWorldConfiguration() {},
  async getWorldConfigurations() { return []; },
};

/** 网页加载时运行扩展注册的用户脚本 */
function injectUserScripts(wc) {
  if (!ses || wc.isDestroyed()) return;
  const frames = (() => { try { return wc.mainFrame.framesInSubtree; } catch (_) { return [wc.mainFrame]; } })();
  for (const ext of Object.keys(state.scripts)) {
    const root = extPath(ext);
    if (!root) continue;
    for (const s of Object.values(state.scripts[ext])) {
      const code = (s.js || []).map((j) => { if (j.code) return j.code; try { return fs.readFileSync(path.join(root, String(j.file).replace(/^\//, '')), 'utf8'); } catch (_) { return ''; } }).join('\n;\n');
      if (!code.trim()) continue;
      for (const f of frames) {
        if (!f || (f !== wc.mainFrame && !s.allFrames)) continue;
        let url = '';
        try { url = f.url; } catch (_) { continue; }
        if (!urlMatches(url, s.matches, s.excludeMatches)) continue;
        if (f === wc.mainFrame && s.world !== 'MAIN') wc.executeJavaScriptInIsolatedWorld(1100, [{ code }]).catch(() => {});
        else f.executeJavaScript(code).catch(() => {});
      }
    }
  }
}

// 只需要按名字设置的（隐私设置等）：记下来就行
const privacy = { async get() { return { value: false, levelOfControl: 'controllable_by_this_extension' }; }, async set() {}, async clear() {} };

const APIS = { tabs, cookies, downloads, notifications, contextMenus, menus: contextMenus, sidePanel, offscreen, userScripts, runtime, privacy };

async function handle(body) {
  const ext = String(body.ext || '');
  if (!/^[a-p]{32}$/.test(ext) || !extPath(ext)) throw new Error('未知的扩展');
  const api = APIS[body.api];
  const fn = api && api[body.method];
  if (typeof fn !== 'function') return undefined;
  return fn.apply({ ext }, Array.isArray(body.args) ? body.args : []);
}

function start(session, opts) {
  ses = session;
  if (opts) { getWin = opts.getWin || getWin; extName = opts.extName || extName; downloadDir = opts.downloadDir || downloadDir; }
  loadState();
  ses.cookies.on('changed', (_e, c, cause, removed) => {
    for (const ext of queues.keys()) push(ext, 'cookies', 'onChanged', [{ cookie: toChromeCookie(c), cause, removed }]);
  });
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      if (req.method === 'OPTIONS') return sendJson(res, null, 204);
      if (req.headers['x-dm-token'] !== token && !String(req.url).includes('token=' + token)) return sendJson(res, { error: '没有权限' }, 403);
      const origin = String(req.headers.origin || '');
      if (origin && !origin.startsWith('chrome-extension://')) return sendJson(res, { error: '没有权限' }, 403);
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/events') {
        // 扩展后台来取事件：没有就等着（最多 25 秒）
        const ext = u.searchParams.get('ext') || '';
        if (!queues.has(ext)) queues.set(ext, []);
        if (!waiters.has(ext)) waiters.set(ext, []);
        waiters.get(ext).push(res);
        res.__t = setTimeout(() => { const l = waiters.get(ext) || []; const i = l.indexOf(res); if (i >= 0) l.splice(i, 1); sendJson(res, []); }, 25000);
        req.on('close', () => { clearTimeout(res.__t); const l = waiters.get(ext) || []; const i = l.indexOf(res); if (i >= 0) l.splice(i, 1); });
        return flush(ext);
      }
      let b = '';
      req.on('data', (c) => { b += c; if (b.length > 64 * 1024 * 1024) req.destroy(); });
      req.on('end', async () => {
        let body = {};
        try { body = JSON.parse(b || '{}'); sendJson(res, { result: await handle(body) }); } catch (e) {
          require('./logger').w(`扩展功能出错 ${extName(body.ext)} ${body.api}.${body.method}：`, e.message || String(e));
          sendJson(res, { error: e.message || String(e) });
        }
      });
    });
    server.listen(0, '127.0.0.1', () => { port = server.address().port; resolve({ port, token }); });
  });
}

/** 扩展图标被点（没有弹窗的扩展）：打开侧边栏，并通知扩展 */
function actionClicked(ext, wcId) {
  setActiveTab(wcId);
  const p = panels.get(ext) || {};
  const opened = (p.onAction || !(manifestOf(ext).action || {}).default_popup) && openSidePanel(ext);
  let wc = null;
  try { wc = wcId != null ? webContents.fromId(wcId) : null; } catch (_) { /* ignore */ }
  push(ext, 'action', 'onClicked', [tabOf(wc) || { id: -1, url: '' }]);
  return opened;
}

module.exports = { setActiveTab, start, info: () => ({ port, token }), menuItems, injectUserScripts, actionClicked, push, patternRe, urlMatches, _state: () => state };
