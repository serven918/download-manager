'use strict';
// 让 Chrome 扩展在 DM-player 里能跑起来：
// 1) 补上 Electron 没有的扩展接口（右键菜单、图标角标、通知、定时器等），扩展调用时不再出错停掉；
// 2) 自己执行扩展里“拦截规则”（declarativeNetRequest 的规则文件），广告拦截类扩展能真正拦广告。
const fs = require('fs');
const path = require('path');

// ---------- 1) 补接口 ----------
const SHIM = String.raw`/* DM-player：补上 DM-player 没有的扩展接口（cookies、下载、通知、右键菜单、侧边栏、离屏页面、用户脚本等），由 DM-player 执行 */
(function () {
  var B = __DMB__;
  var g = typeof globalThis !== 'undefined' ? globalThis : self;
  var c = g.chrome;
  if (!c || c.__dmCompat) return;
  try { Object.defineProperty(c, '__dmCompat', { value: true }); } catch (e) { return; }
  var EXT = c.runtime && c.runtime.id;
  var isBg = typeof ServiceWorkerGlobalScope !== 'undefined' && g instanceof ServiceWorkerGlobalScope;
  function ev() {
    var ls = [];
    return {
      addListener: function (f) { if (ls.indexOf(f) < 0) ls.push(f); },
      removeListener: function (f) { var i = ls.indexOf(f); if (i >= 0) ls.splice(i, 1); },
      hasListener: function (f) { return ls.indexOf(f) >= 0; },
      hasListeners: function () { return ls.length > 0; },
      _fire: function () { var a = arguments; ls.slice().forEach(function (f) { try { f.apply(null, a); } catch (e) { console.error(e); } }); },
    };
  }
  function done(args, value) {
    var cb = args.length && typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null;
    if (cb) { setTimeout(function () { cb(value); }, 0); return undefined; }
    return Promise.resolve(value);
  }
  var DEF = {
    getAll: [], query: [], getDynamicRules: [], getSessionRules: [], getMatchedRules: { rulesMatchedInfo: [] },
    getAvailableStaticRuleCount: 300000, isRegexSupported: { isSupported: true }, getDisabledRuleIds: [], getEnabledRulesets: [],
    contains: true, request: true, getContexts: [], getBadgeText: '', getTitle: '', getPopup: '', isEnabled: true,
    getUserSettings: { isOnToolbar: true }, hasDocument: false, getPermissionLevel: 'granted',
    get: { value: false, levelOfControl: 'controllable_by_this_extension' },
  };
  var enumProxy = new Proxy({}, { get: function (_, e) { return typeof e === 'string' ? e.toLowerCase() : undefined; } });
  // 没有专门实现的接口：调用不出错（返回空结果），属性、事件、常量都能访问
  function make(target, name) {
    var cache = {};
    return new Proxy(target, {
      get: function (t, k) {
        if (typeof k !== 'string' || k === 'then') return undefined;
        if (Object.prototype.hasOwnProperty.call(t, k) && typeof t !== 'function') return t[k];
        if (cache[k]) return cache[k];
        var v;
        if (/^on[A-Z]/.test(k)) v = evFor(name, k);
        else if (/^[A-Z0-9_]+$/.test(k)) v = 100000;
        else if (/^[A-Z]/.test(k)) v = enumProxy;
        else v = make(function () { return done(arguments, DEF.hasOwnProperty(k) ? DEF[k] : undefined); }, k);
        cache[k] = v;
        return v;
      },
      set: function (t, k, v) { cache[k] = v; return true; },
      // 有的扩展先用 “x in chrome.y” 判断接口在不在，这里也要说“在”
      has: function (t, k) { return k in t || cache.hasOwnProperty(k) || (typeof k === 'string' && k !== 'then'); },
    });
  }
  // ---- 和 DM-player 通信 ----
  function call(api, method, args) {
    if (!B || !EXT) return Promise.resolve(undefined);
    return fetch('http://127.0.0.1:' + B.port + '/call', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DM-Token': B.token }, body: JSON.stringify({ ext: EXT, api: api, method: method, args: args }) })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (j && j.error) throw new Error(j.error); return j ? j.result : undefined; });
  }
  function bridged(api, method, prep) {
    return function () {
      var args = [].slice.call(arguments);
      var cb = args.length && typeof args[args.length - 1] === 'function' ? args.pop() : null;
      var p = Promise.resolve(prep ? prep(args) : args).then(function (a) { return call(api, method, a); });
      if (cb) { p.then(function (v) { cb(v); }, function (e) { console.warn('[DM-player]', api + '.' + method, e.message); cb(); }); return undefined; }
      return p;
    };
  }
  var evs = {};
  function evFor(api, name) { var k = api + '.' + name; return evs[k] || (evs[k] = ev()); }
  var menuClicks = {};
  if (isBg && B && EXT) {
    (function poll() {
      fetch('http://127.0.0.1:' + B.port + '/events?ext=' + EXT + '&token=' + B.token)
        .then(function (r) { return r.json(); })
        .then(function (list) {
          (list || []).forEach(function (e) {
            var api = e.api === 'menus' ? 'contextMenus' : e.api;
            [api, api === 'contextMenus' ? 'menus' : api === 'action' ? 'browserAction' : ''].forEach(function (a) { var x = evs[a + '.' + e.event]; if (a && x) x._fire.apply(null, e.args || []); });
            if (api === 'contextMenus' && e.event === 'onClicked' && e.args && e.args[0]) { var f = menuClicks[e.args[0].menuItemId]; if (f) { try { f.apply(null, e.args); } catch (er) { console.error(er); } } }
          });
          poll();
        }, function () { setTimeout(poll, 3000); });
    })();
  }
  function api(name, methods) {
    var o = {};
    Object.keys(methods).forEach(function (k) { o[k] = methods[k]; });
    return make(o, name);
  }
  function fill(name, methods) {
    if (c[name]) return;
    var v = api(name, methods);
    try { c[name] = v; } catch (e) { /* ignore */ }
    if (c[name] !== v) { try { Object.defineProperty(c, name, { value: v, configurable: true, writable: true }); } catch (e) { /* ignore */ } }
  }
  // 右键菜单：create 同步返回编号，菜单显示在网页右键里
  var menuId = 0;
  var menus = {
    create: function (p, cb) {
      p = Object.assign({}, p || {});
      if (p.id == null) p.id = 'dm' + (++menuId);
      if (typeof p.onclick === 'function') { menuClicks[p.id] = p.onclick; delete p.onclick; }
      call('contextMenus', 'create', [p]).then(function () { if (typeof cb === 'function') cb(); }, function () { if (typeof cb === 'function') cb(); });
      return p.id;
    },
    update: bridged('contextMenus', 'update', function (a) { if (a[1] && typeof a[1].onclick === 'function') { menuClicks[a[0]] = a[1].onclick; a[1] = Object.assign({}, a[1]); delete a[1].onclick; } return a; }),
    remove: bridged('contextMenus', 'remove'),
    removeAll: bridged('contextMenus', 'removeAll'),
  };
  fill('contextMenus', menus);
  fill('menus', menus);
  fill('cookies', { get: bridged('cookies', 'get'), getAll: bridged('cookies', 'getAll'), set: bridged('cookies', 'set'), remove: bridged('cookies', 'remove'), getAllCookieStores: bridged('cookies', 'getAllCookieStores') });
  // 下载：扩展自己生成的文件（blob:）先转成 data: 再交给 DM-player
  function toData(u) {
    return fetch(u).then(function (r) { return r.blob(); }).then(function (b) {
      return b.arrayBuffer().then(function (buf) {
        var bytes = new Uint8Array(buf), bin = '';
        for (var i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
        return 'data:' + (b.type || 'application/octet-stream') + ';base64,' + btoa(bin);
      });
    });
  }
  fill('downloads', {
    download: bridged('downloads', 'download', function (a) {
      var o = Object.assign({}, a[0] || {});
      if (/^blob:/.test(o.url || '')) return toData(o.url).then(function (d) { o.url = d; return [o]; });
      return [o];
    }),
    search: bridged('downloads', 'search'), erase: bridged('downloads', 'erase'),
  });
  fill('notifications', { create: bridged('notifications', 'create'), clear: bridged('notifications', 'clear'), getAll: bridged('notifications', 'getAll') });
  fill('offscreen', { createDocument: bridged('offscreen', 'createDocument'), closeDocument: bridged('offscreen', 'closeDocument'), hasDocument: bridged('offscreen', 'hasDocument') });
  fill('sidePanel', { setOptions: bridged('sidePanel', 'setOptions'), getOptions: bridged('sidePanel', 'getOptions'), setPanelBehavior: bridged('sidePanel', 'setPanelBehavior'), getPanelBehavior: bridged('sidePanel', 'getPanelBehavior'), open: bridged('sidePanel', 'open') });
  fill('userScripts', { register: bridged('userScripts', 'register'), update: bridged('userScripts', 'update'), unregister: bridged('userScripts', 'unregister'), getScripts: bridged('userScripts', 'getScripts'),
    configureWorld: bridged('userScripts', 'configureWorld'), resetWorldConfiguration: bridged('userScripts', 'resetWorldConfiguration'), getWorldConfigurations: bridged('userScripts', 'getWorldConfigurations') });
  // 定时器（alarms）：用普通定时器实现
  var alarmEv = evFor('alarms', 'onAlarm'), alarms = {};
  var alarmApi = {
    onAlarm: alarmEv,
    create: function (name, info) {
      if (typeof name === 'object') { info = name; name = ''; }
      name = name || ''; info = info || {};
      alarmApi.clear(name);
      var first = info.when ? Math.max(0, info.when - Date.now()) : (info.delayInMinutes || info.periodInMinutes || 0) * 60000;
      var period = info.periodInMinutes ? info.periodInMinutes * 60000 : 0;
      var a = { name: name, scheduledTime: Date.now() + first, periodInMinutes: info.periodInMinutes };
      a._t = setTimeout(function tick() {
        alarmEv._fire({ name: a.name, scheduledTime: a.scheduledTime, periodInMinutes: a.periodInMinutes });
        if (period) { a.scheduledTime = Date.now() + period; a._t = setTimeout(tick, period); } else delete alarms[name];
      }, first);
      alarms[name] = a;
      return done([], undefined);
    },
    get: function (name) { var a = alarms[typeof name === 'string' ? name : '']; return done(arguments, a ? { name: a.name, scheduledTime: a.scheduledTime, periodInMinutes: a.periodInMinutes } : undefined); },
    getAll: function () { return done(arguments, Object.keys(alarms).map(function (k) { var a = alarms[k]; return { name: a.name, scheduledTime: a.scheduledTime, periodInMinutes: a.periodInMinutes }; })); },
    clear: function (name) { name = typeof name === 'string' ? name : ''; var a = alarms[name]; if (a) { clearTimeout(a._t); delete alarms[name]; } return done(arguments, !!a); },
    clearAll: function () { Object.keys(alarms).forEach(function (k) { clearTimeout(alarms[k]._t); }); alarms = {}; return done(arguments, true); },
  };
  fill('alarms', alarmApi);
  ['declarativeNetRequest', 'commands', 'action', 'browserAction', 'pageAction', 'permissions', 'webNavigation', 'tts', 'idle', 'privacy', 'proxy',
    'declarativeContent', 'fontSettings', 'history', 'bookmarks', 'search', 'sessions', 'windows', 'identity', 'tabGroups', 'contentSettings',
    'browsingData', 'readingList', 'topSites', 'system', 'debugger', 'pageCapture', 'tabCapture'].forEach(function (k) { fill(k, {}); });
  // 已有的接口里缺的方法也补上
  function put(o, n, v) { try { o[n] = v; } catch (e) { /* ignore */ } if (o[n] !== v) { try { Object.defineProperty(o, n, { value: v, configurable: true, writable: true }); } catch (e) { /* ignore */ } } }
  function stub(o, names) { if (!o) return; names.forEach(function (n) { if (typeof o[n] === 'undefined') put(o, n, /^on[A-Z]/.test(n) ? ev() : function () { return done(arguments, DEF.hasOwnProperty(n) ? DEF[n] : undefined); }); }); }
  if (c.runtime && !c.runtime.getContexts) put(c.runtime, 'getContexts', bridged('runtime', 'getContexts'));
  stub(c.runtime, ['setUninstallURL', 'openOptionsPage', 'requestUpdateCheck', 'onStartup', 'onInstalled', 'onUpdateAvailable', 'onSuspend', 'onConnectExternal', 'onMessageExternal']);
  if (c.runtime && !c.runtime.getPlatformInfo) put(c.runtime, 'getPlatformInfo', function () { return done(arguments, { os: 'win', arch: 'x86-64', nacl_arch: 'x86-64' }); });
  // 标签页：问 DM-player（Electron 会把弹窗自己当成当前网页）
  if (c.tabs && B) {
    ['query', 'get', 'getCurrent', 'create', 'update', 'reload', 'captureVisibleTab'].forEach(function (k) { put(c.tabs, k, bridged('tabs', k)); });
  }
  stub(c.tabs, ['query', 'create', 'remove', 'captureVisibleTab', 'getZoom', 'detectLanguage', 'onActivated', 'onUpdated', 'onRemoved', 'onCreated', 'onReplaced', 'onHighlighted']);
  stub(c.i18n, ['getAcceptLanguages']);
  if (c.storage) {
    if (!c.storage.session && c.storage.local) put(c.storage, 'session', c.storage.local);
    if (!c.storage.managed) put(c.storage, 'managed', make({ get: function () { return done(arguments, {}); } }, 'managed'));
    // Electron 里的 storage.sync 虽然有，一用就报 “sync is not available”，统一换成本地存储
    if (c.storage.local) {
      var syncOk = false;
      try { syncOk = !!(c.storage.sync && c.storage.sync.QUOTA_BYTES && !/Electron/.test(navigator.userAgent)); } catch (e) { syncOk = false; }
      if (!syncOk) put(c.storage, 'sync', c.storage.local);
    }
  }
})();
`;

// 内容脚本用的小补丁
const CS_SHIM = `(function () {
  try {
    var c = (typeof chrome !== 'undefined' && chrome) || null;
    if (!c || !c.storage || !c.storage.local || c.__dmCs) return;
    c.__dmCs = true;
    if (/Electron/.test(navigator.userAgent)) Object.defineProperty(c.storage, 'sync', { value: c.storage.local, configurable: true, writable: true });
    if (!c.storage.session) Object.defineProperty(c.storage, 'session', { value: c.storage.local, configurable: true, writable: true });
  } catch (e) { /* ignore */ }
})();
`;

let bridge = null; // { port, token }：DM-player 的扩展功能通道，每次启动不同
function setBridge(b) { bridge = b; }

function readJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, '')); }

/** 给装进来的扩展打补丁（可以重复调用） */
function patch(root) {
  const mf = path.join(root, 'manifest.json');
  let m;
  try { m = readJson(mf); } catch (_) { return; }
  fs.writeFileSync(path.join(root, 'dm-compat.js'), SHIM.replace('__DMB__', JSON.stringify(bridge)));
  const infoFile = path.join(root, 'dm-compat.json');
  let info = {};
  try { info = readJson(infoFile); } catch (_) { /* 第一次 */ }
  const bg = m.background || {};
  let changed = false;
  // 后台：先加载补丁再加载扩展自己的后台脚本
  if (bg.service_worker) {
    const orig = bg.service_worker === 'dm-bg.js' ? info.sw : bg.service_worker;
    if (orig) {
      const rel = String(orig).replace(/^\/+/, '');
      const code = bg.type === 'module'
        ? `import './dm-compat.js';\nimport './${rel}';\n`
        : `importScripts('dm-compat.js', ${JSON.stringify(rel)});\n`;
      fs.writeFileSync(path.join(root, 'dm-bg.js'), code);
      info.sw = orig;
      if (bg.service_worker !== 'dm-bg.js') { bg.service_worker = 'dm-bg.js'; changed = true; }
    }
  } else if (Array.isArray(bg.scripts) && bg.scripts[0] !== 'dm-compat.js') {
    bg.scripts.unshift('dm-compat.js');
    changed = true;
  }
  // 拦截规则由 DM-player 自己执行：把 declarativeNetRequest 权限拿掉。
  // Electron 自带的这部分不完整，扩展带着它会让 DM-player 自己的网络请求（检查更新、下载视频）全部失败。
  const DNR = /^declarativeNetRequest/;
  for (const k of ['permissions', 'optional_permissions']) {
    if (Array.isArray(m[k]) && m[k].some((x) => DNR.test(x))) { m[k] = m[k].filter((x) => !DNR.test(x)); changed = true; }
  }
  if (m.declarative_net_request) { info.dnr = m.declarative_net_request; delete m.declarative_net_request; changed = true; }
  // 网页里的内容脚本：最先加载一个小补丁（只把用不了的 storage.sync 换成本地存储，不接 DM 的通道）
  fs.writeFileSync(path.join(root, 'dm-cs.js'), CS_SHIM);
  if (Array.isArray(m.content_scripts)) {
    for (const cs of m.content_scripts) {
      if (Array.isArray(cs.js) && cs.js.length && cs.js[0] !== 'dm-cs.js' && cs.world !== 'MAIN') { cs.js.unshift('dm-cs.js'); changed = true; }
    }
  }
  if (changed) { m.background = bg; if (!Object.keys(bg).length) delete m.background; fs.writeFileSync(mf, JSON.stringify(m, null, 2)); }
  fs.writeFileSync(infoFile, JSON.stringify(info));
  // 扩展自己的网页（弹窗、设置页、后台页）：最先加载补丁
  const walk = (d, depth) => {
    let names = [];
    try { names = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of names) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < 4 && e.name !== '_locales' && e.name !== 'node_modules') walk(p, depth + 1); continue; }
      if (!/\.html?$/i.test(e.name)) continue;
      let s = fs.readFileSync(p, 'utf8');
      if (s.includes('/dm-compat.js')) continue;
      const tag = '<script src="/dm-compat.js"></script>';
      s = /<head[^>]*>/i.test(s) ? s.replace(/<head[^>]*>/i, (h) => h + tag) : tag + s;
      fs.writeFileSync(p, s);
    }
  };
  walk(root, 0);
}

// ---------- 2) 拦截规则 ----------
const TYPE = { mainFrame: 'main_frame', subFrame: 'sub_frame', stylesheet: 'stylesheet', script: 'script', image: 'image', font: 'font',
  object: 'object', xhr: 'xmlhttprequest', ping: 'ping', cspReport: 'csp_report', media: 'media', webSocket: 'websocket', other: 'other' };

function filterToRegex(f) {
  let s = String(f);
  let start = '', end = '';
  if (s.startsWith('||')) { start = '^[a-z][a-z0-9+.-]*:\\/\\/(?:[^/?#]*\\.)?'; s = s.slice(2); } else if (s.startsWith('|')) { start = '^'; s = s.slice(1); }
  if (s.endsWith('|')) { end = '$'; s = s.slice(0, -1); }
  const body = s.split('').map((ch) => {
    if (ch === '*') return '.*';
    if (ch === '^') return '(?:[^a-zA-Z0-9_.%-]|$)';
    return ch.replace(/[.+?${}()|[\]\\/]/g, '\\$&');
  }).join('');
  return start + body + end;
}
function hostMatches(host, list) {
  if (!host || !list) return false;
  return list.some((d) => host === d || host.endsWith('.' + d));
}
function registrable(h) { const p = String(h || '').split('.'); return p.slice(-2).join('.'); }

function compile(rule) {
  const a = rule.action || {};
  if (!['block', 'allow', 'allowAllRequests', 'upgradeScheme'].includes(a.type)) return null;
  const c = rule.condition || {};
  const r = { type: a.type, prio: rule.priority || 1, c };
  try {
    if (c.regexFilter) r.re = new RegExp(c.regexFilter, c.isUrlFilterCaseSensitive ? '' : 'i');
    else if (c.urlFilter) {
      r.re = new RegExp(filterToRegex(c.urlFilter), c.isUrlFilterCaseSensitive ? '' : 'i');
      // 先用里面最长的一段普通文字快速筛一下
      const lit = String(c.urlFilter).replace(/^\|\|?/, '').split(/[*^|]/).sort((x, y) => y.length - x.length)[0] || '';
      if (lit.length >= 3) r.lit = c.isUrlFilterCaseSensitive ? lit : lit.toLowerCase();
      const dm = /^\|\|([a-z0-9.-]+)(?:\^|\/|$)/i.exec(c.urlFilter);
      if (dm) r.domain = dm[1].toLowerCase();
    }
  } catch (_) { return null; }
  if (!r.domain && c.requestDomains && c.requestDomains.length && !c.urlFilter && !c.regexFilter) r.domains = c.requestDomains;
  return r;
}

class Rules {
  constructor() { this.byDomain = new Map(); this.generic = []; this.count = 0; }
  add(rule) {
    const r = compile(rule);
    if (!r) return;
    this.count++;
    const keys = r.domain ? [r.domain] : r.domains || null;
    if (keys) for (const k of keys) { const k2 = String(k).toLowerCase(); if (!this.byDomain.has(k2)) this.byDomain.set(k2, []); this.byDomain.get(k2).push(r); }
    else this.generic.push(r);
  }
  candidates(host) {
    const out = [];
    const parts = host.split('.');
    for (let i = 0; i < parts.length - 1; i++) { const l = this.byDomain.get(parts.slice(i).join('.')); if (l) out.push(...l); }
    return out.concat(this.generic);
  }
}

function ruleHits(r, url, lower, host, init, type) {
  const c = r.c;
  if (r.lit && !(c.isUrlFilterCaseSensitive ? url : lower).includes(r.lit)) return false;
  if (r.re && !r.re.test(url)) return false;
  if (c.requestDomains && !hostMatches(host, c.requestDomains)) return false;
  if (c.excludedRequestDomains && hostMatches(host, c.excludedRequestDomains)) return false;
  const inc = c.initiatorDomains || c.domains, exc = c.excludedInitiatorDomains || c.excludedDomains;
  if (inc && !hostMatches(init, inc)) return false;
  if (exc && hostMatches(init, exc)) return false;
  if (c.resourceTypes) { if (!c.resourceTypes.includes(type)) return false; } else if (type === 'main_frame' && r.type !== 'allowAllRequests') return false;
  if (c.excludedResourceTypes && c.excludedResourceTypes.includes(type)) return false;
  if (c.domainType && init) { const third = registrable(init) !== registrable(host); if ((c.domainType === 'thirdParty') !== third) return false; }
  if (c.requestMethods && !c.requestMethods.includes('get')) return false;
  return true;
}

let sets = []; // [{ key, rules }]

/** 读扩展里启用的拦截规则文件（异步，不卡界面） */
async function loadRules(key, root) {
  sets = sets.filter((s) => s.key !== key);
  let m;
  try { m = readJson(path.join(root, 'manifest.json')); } catch (_) { return 0; }
  let dnr = m.declarative_net_request;
  if (!dnr) { try { dnr = readJson(path.join(root, 'dm-compat.json')).dnr; } catch (_) { /* 没有 */ } }
  const res = ((dnr || {}).rule_resources || []).filter((x) => x && x.enabled && x.path);
  if (!res.length) return 0;
  const rules = new Rules();
  for (const x of res) {
    try {
      const arr = JSON.parse((await fs.promises.readFile(path.join(root, String(x.path).replace(/^\/+/, '')), 'utf8')).replace(/^﻿/, ''));
      if (Array.isArray(arr)) for (const r of arr) rules.add(r);
    } catch (_) { /* 坏文件跳过 */ }
    await new Promise((r) => setImmediate(r));
  }
  sets.push({ key, rules });
  return rules.count;
}
function unloadRules(key) { sets = sets.filter((s) => s.key !== key); }
function ruleCount(key) { const s = sets.find((x) => x.key === key); return s ? s.rules.count : 0; }

/**
 * 按扩展的规则判断一个请求：返回 'block'、'upgrade' 或 null
 * @param pageUrl 发起请求的网页地址
 */
function check(url, pageUrl, resourceType) {
  if (!sets.length) return null;
  let host = '', init = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch (_) { return null; }
  try { init = pageUrl ? new URL(pageUrl).hostname.toLowerCase() : ''; } catch (_) { /* ignore */ }
  const type = TYPE[resourceType] || 'other';
  const lower = url.toLowerCase();
  let pageLower = '';
  try { pageLower = String(pageUrl || '').toLowerCase(); } catch (_) { /* ignore */ }
  let best = null;
  for (const s of sets) {
    // 整个网页被放行（allowAllRequests）
    if (pageUrl && type !== 'main_frame') {
      for (const r of s.rules.candidates(init)) {
        if (r.type === 'allowAllRequests' && ruleHits(r, pageUrl, pageLower, init, init, 'main_frame')) { if (!best || r.prio >= best.prio) best = { type: 'allow', prio: r.prio }; }
      }
    }
    for (const r of s.rules.candidates(host)) {
      if (r.type === 'allowAllRequests') continue;
      if (!ruleHits(r, url, lower, host, init, type)) continue;
      // 同样优先级：放行 > 拦截 > 升级 https
      const rank = { allow: 3, block: 2, upgradeScheme: 1 }[r.type];
      if (!best || r.prio > best.prio || (r.prio === best.prio && rank > ({ allow: 3, block: 2, upgradeScheme: 1 }[best.type] || 0))) best = { type: r.type, prio: r.prio };
    }
  }
  if (!best) return null;
  if (best.type === 'block') return 'block';
  if (best.type === 'upgradeScheme' && url.startsWith('http:')) return 'upgrade';
  return null;
}

module.exports = { setBridge, patch, loadRules, unloadRules, ruleCount, check, filterToRegex, SHIM };
