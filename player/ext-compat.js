'use strict';
// 让 Chrome 扩展在 DM-player 里能跑起来：
// 1) 补上 Electron 没有的扩展接口（右键菜单、图标角标、通知、定时器等），扩展调用时不再出错停掉；
// 2) 自己执行扩展里“拦截规则”（declarativeNetRequest 的规则文件），广告拦截类扩展能真正拦广告。
const fs = require('fs');
const path = require('path');

// ---------- 1) 补接口 ----------
const SHIM = String.raw`/* DM-player：补上 DM-player 没有的扩展接口 */
(function () {
  var g = typeof globalThis !== 'undefined' ? globalThis : self;
  var c = g.chrome;
  if (!c || c.__dmCompat) return;
  try { Object.defineProperty(c, '__dmCompat', { value: true }); } catch (e) { return; }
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
    getAvailableStaticRuleCount: 300000, isRegexSupported: { isSupported: true }, getDisabledRuleIds: [],
    contains: true, request: true, getContexts: [], getBadgeText: '', getTitle: '', getPopup: '', isEnabled: true,
    getUserSettings: { isOnToolbar: true }, hasDocument: false, getPermissionLevel: 'granted',
  };
  function ns(name, extra) {
    var cache = {};
    return new Proxy(extra || {}, {
      get: function (t, k) {
        if (k in t) return t[k];
        if (typeof k !== 'string' || k === 'then') return undefined;
        if (cache[k]) return cache[k];
        var v;
        if (/^on[A-Z]/.test(k)) v = ev();
        else if (/^[A-Z0-9_]+$/.test(k)) v = 100000;
        else if (/^[A-Z]/.test(k)) v = new Proxy({}, { get: function (_, e) { return typeof e === 'string' ? e.toLowerCase() : undefined; } });
        else v = function () { return done(arguments, DEF.hasOwnProperty(k) ? DEF[k] : undefined); };
        cache[k] = v;
        return v;
      },
      set: function (t, k, v) { t[k] = v; return true; },
    });
  }
  function put(obj, k, v) {
    try { obj[k] = v; } catch (e) { /* ignore */ }
    if (obj[k] !== v) { try { Object.defineProperty(obj, k, { value: v, configurable: true, writable: true }); } catch (e) { /* ignore */ } }
  }
  // 右键菜单：create 要同步返回编号
  var menuId = 0;
  var menus = { create: function (p) { var a = arguments; var id = p && p.id != null ? p.id : ++menuId; var cb = typeof a[a.length - 1] === 'function' ? a[a.length - 1] : null; if (cb) setTimeout(cb, 0); return id; } };
  // 定时器（alarms）：用普通定时器实现
  var alarmEv = ev(), alarms = {};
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
  var extras = { contextMenus: menus, menus: menus, alarms: alarmApi };
  ['contextMenus', 'declarativeNetRequest', 'notifications', 'alarms', 'commands', 'action', 'browserAction', 'pageAction',
    'sidePanel', 'offscreen', 'cookies', 'downloads', 'permissions', 'webNavigation', 'tts', 'idle', 'privacy', 'proxy',
    'declarativeContent', 'fontSettings', 'history', 'bookmarks', 'search', 'sessions', 'windows', 'identity', 'userScripts',
    'tabGroups', 'contentSettings', 'browsingData', 'readingList', 'topSites', 'system', 'debugger', 'pageCapture', 'tabCapture'].forEach(function (k) {
    if (!c[k]) put(c, k, ns(k, extras[k]));
  });
  // 已有的接口里缺的方法也补上
  function fill(o, names) { if (!o) return; names.forEach(function (n) { if (typeof o[n] === 'undefined') put(o, n, /^on[A-Z]/.test(n) ? ev() : function () { return done(arguments, DEF.hasOwnProperty(n) ? DEF[n] : undefined); }); }); }
  fill(c.runtime, ['setUninstallURL', 'openOptionsPage', 'requestUpdateCheck', 'getContexts', 'onStartup', 'onInstalled', 'onUpdateAvailable', 'onSuspend', 'onConnectExternal', 'onMessageExternal']);
  if (c.runtime && !c.runtime.getPlatformInfo) put(c.runtime, 'getPlatformInfo', function () { return done(arguments, { os: 'win', arch: 'x86-64', nacl_arch: 'x86-64' }); });
  fill(c.tabs, ['query', 'create', 'remove', 'captureVisibleTab', 'getZoom', 'detectLanguage', 'onActivated', 'onUpdated', 'onRemoved', 'onCreated', 'onReplaced', 'onHighlighted']);
  fill(c.i18n, ['getAcceptLanguages']);
  if (c.storage) {
    if (!c.storage.session && c.storage.local) put(c.storage, 'session', c.storage.local);
    if (!c.storage.managed) put(c.storage, 'managed', ns('managed', { get: function () { return done(arguments, {}); } }));
    if (!c.storage.sync && c.storage.local) put(c.storage, 'sync', c.storage.local);
  }
})();
`;

function readJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, '')); }

/** 给装进来的扩展打补丁（可以重复调用） */
function patch(root) {
  const mf = path.join(root, 'manifest.json');
  let m;
  try { m = readJson(mf); } catch (_) { return; }
  fs.writeFileSync(path.join(root, 'dm-compat.js'), SHIM);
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

module.exports = { patch, loadRules, unloadRules, ruleCount, check, filterToRegex, SHIM };
