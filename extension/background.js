importScripts('i18n-core.js', 'locales.js', 'i18n-ext.js', 'titleclean.js'); // 界面语言；网页标题当文件名时去掉“短剧视频 在线观看”这类字（和 DM-player、安卓一样）
'use strict';

// DM 下载助手：接管下载、嗅探网页视频、右键菜单
const APP = 'http://127.0.0.1:6801';
const H = { 'X-IDW': '1' }; // 让 DM 认出是扩展发来的（扩展的 GET 请求不带 Origin）
const DEFAULTS = {
  enabled: true,
  showPanel: true,
  clipLaunch: true,
  minSizeKB: 0,
  skipTypes: '',
  linkTypes:
    'zip rar 7z tar gz bz2 xz iso exe msi apk dmg pkg deb rpm mp4 mkv avi mov wmv flv webm m4v rmvb rm 3gp mpg mpeg m2ts vob mp3 flac wav aac m4a ogg oga opus wma ape amr m4b pdf doc docx xls xlsx ppt pptx epub torrent bin img',
};
const MIN_MEDIA = 1024 * 1024; // 小于 1MB 的音视频多半是广告或预览，不显示
const IGNORE_HOSTS = /(^|\.)(googlevideo\.com|doubleclick\.net|googlesyndication\.com)$/i;

const bypass = new Set();
let bypassUntil = 0; // 按住 Alt 点击后 3 秒内不接管

async function getOptions() {
  return { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
}

// ---------- 与 DM 通信 ----------
let aliveCache = { at: 0, ok: false };
async function appAlive(force) {
  if (!force && Date.now() - aliveCache.at < 3000) return aliveCache.ok;
  let ok = false;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 800);
    const r = await fetch(APP + '/ping', { signal: ctrl.signal, headers: H });
    clearTimeout(t);
    ok = r.ok;
  } catch (_) { ok = false; }
  aliveCache = { at: Date.now(), ok };
  return ok;
}

// DM 没运行时自动唤起：打开一个“正在启动”页面触发 dmdl:// 链接，等 DM 连上后关掉页面
let launching = null;
async function ensureApp() {
  if (await appAlive(true)) return true;
  if (launching) return launching;
  launching = (async () => {
    let cur = null;
    try { [cur] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); } catch (_) { /* ignore */ }
    let tab = null;
    try {
      tab = await chrome.tabs.create({ url: chrome.runtime.getURL('launch.html'), active: true, index: cur ? cur.index + 1 : undefined, openerTabId: cur ? cur.id : undefined });
    } catch (_) { /* ignore */ }
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (await appAlive(true)) {
        if (tab) chrome.tabs.remove(tab.id).catch(() => {});
        if (cur) chrome.tabs.update(cur.id, { active: true }).catch(() => {});
        await new Promise((r) => setTimeout(r, 300));
        return true;
      }
    }
    return false;
  })().finally(() => { launching = null; });
  return launching;
}

async function cookieHeader(url) {
  try {
    const list = await chrome.cookies.getAll({ url });
    return list.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch (_) {
    return '';
  }
}

async function sendToApp({ urls, filename, referrer, fileSize, kind, source }) {
  const body = {
    urls,
    filename: filename || '',
    referrer: referrer || '',
    fileSize: fileSize > 0 ? fileSize : -1,
    cookies: await cookieHeader(urls[0]),
    userAgent: navigator.userAgent,
    kind: kind || '',
    source: source || 'browser',
  };
  const r = await fetch(APP + '/add', { method: 'POST', headers: { 'Content-Type': 'application/json', ...H }, body: JSON.stringify(body) });
  return r.ok;
}

function extOf(url, name) {
  const src = name || (() => { try { return new URL(url).pathname; } catch (_) { return ''; } })();
  return (/\.([a-z0-9]{1,8})$/i.exec(src) || [, ''])[1].toLowerCase();
}

function safeTitle(t) {
  return TitleClean.clean(String(t || '').replace(/^\(\d+\)\s*/, '')) // 去掉“短剧视频 在线观看 | 某某短剧”这类字
    .replace(/^\(\d+\)\s*/, '')
    .replace(/\s*[-|–—_]\s*(哔哩哔哩|bilibili|YouTube|优酷|腾讯视频|爱奇艺|西瓜视频|抖音|快手|网易云音乐|QQ音乐|酷狗音乐)[^]*$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

async function notifyPage(tabId, text) {
  await sendToFrame(tabId, 0, { type: 'toast', text });
}

// ---------- 接管浏览器下载 ----------
chrome.downloads.onCreated.addListener(async (item) => {
  const url = item.finalUrl || item.url;
  if (!/^https?:\/\//i.test(url)) return; // blob: / data: 交给浏览器
  if (bypass.has(url)) { bypass.delete(url); return; }
  if (Date.now() < bypassUntil) { bypassUntil = 0; return; }
  const opt = await getOptions();
  if (!opt.enabled) return;
  if (opt.minSizeKB > 0 && item.totalBytes > 0 && item.totalBytes < opt.minSizeKB * 1024) return;
  const ext = extOf(url, item.filename);
  if (ext && opt.skipTypes.split(/\s+/).includes(ext)) return;
  if (!(await appAlive(true))) {
    // DM 没开：先暂停浏览器的下载，自动唤起 DM；唤起失败再让浏览器继续下载
    try { await chrome.downloads.pause(item.id); } catch (_) { /* ignore */ }
    if (!(await ensureApp())) {
      try { await chrome.downloads.resume(item.id); } catch (_) { /* ignore */ }
      return;
    }
  }

  try { await chrome.downloads.cancel(item.id); } catch (_) { /* 可能已完成 */ }
  try { await chrome.downloads.erase({ id: item.id }); } catch (_) { /* ignore */ }

  const filename = (item.filename || '').split(/[\\/]/).pop();
  let ok = false;
  try {
    ok = await sendToApp({ urls: [url], filename, referrer: item.referrer, fileSize: item.totalBytes || item.fileSize, mime: item.mime || '', source: 'capture' });
  } catch (_) { ok = false; }
  if (!ok) {
    bypass.add(url);
    chrome.downloads.download({ url });
  }
});

// ---------- 嗅探网页里的音视频 ----------
// tabMedia: tabId -> { items: [...], children: Set(子播放列表 URL) }
const tabMedia = new Map();
const clearedTabs = new Set(); // 醒来后已经因打开新网页而清空的标签页
const restored = chrome.storage.session
  .get('tabMedia')
  .then((r) => {
    // 后台被浏览器休眠后醒来：恢复之前的列表，但不覆盖醒来后已经抓到的、或已被新网页清空的
    for (const [id, v] of Object.entries(r.tabMedia || {})) {
      const tid = Number(id);
      if (!tabMedia.has(tid) && !clearedTabs.has(tid)) tabMedia.set(tid, { items: v.items, children: new Set(v.children) });
    }
  })
  .catch(() => {});

let persistTimer = null;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const obj = {};
    for (const [id, v] of tabMedia) obj[id] = { items: v.items, children: [...v.children] };
    chrome.storage.session.set({ tabMedia: obj }).catch(() => {});
  }, 300);
}

function stateFor(tabId) {
  if (!tabMedia.has(tabId)) tabMedia.set(tabId, { items: [], children: new Set() });
  return tabMedia.get(tabId);
}

function mediaKey(url) {
  try {
    const u = new URL(url);
    for (const p of ['range', 'bytes', 'start', 'end', '_', 't', 'time']) u.searchParams.delete(p);
    return u.origin + u.pathname + u.search;
  } catch (_) {
    return url;
  }
}

function header(headers, name) {
  const h = (headers || []).find((x) => x.name.toLowerCase() === name);
  return h ? h.value : '';
}

function parseAttrs(s) {
  const out = {};
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
  let m;
  while ((m = re.exec(s))) out[m[1]] = m[2].replace(/^"|"$/g, '');
  return out;
}

// 读取 m3u8：主列表拆出各个画质；媒体列表算时长
async function inspectPlaylist(url, depth = 0) {
  if (depth > 1) throw new Error('too deep');
  const r = await fetch(url, { credentials: 'include' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const text = await r.text();
  if (!/^﻿?#EXTM3U/.test(text.trim())) throw new Error('not m3u8');
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const variants = [];
  let pending = null;
  let duration = 0;
  let segments = 0;
  let drm = false;
  for (const line of lines) {
    if (line.startsWith('#EXT-X-STREAM-INF:')) { pending = parseAttrs(line.slice(18)); continue; }
    if (line.startsWith('#EXTINF:')) { duration += parseFloat(line.slice(8)) || 0; continue; }
    if (line.startsWith('#EXT-X-KEY:') || line.startsWith('#EXT-X-SESSION-KEY:')) {
      const a = parseAttrs(line.split(':').slice(1).join(':'));
      if ((a.METHOD && a.METHOD !== 'NONE' && a.METHOD !== 'AES-128') || (a.KEYFORMAT && a.KEYFORMAT !== 'identity')) drm = true;
      continue;
    }
    if (line.startsWith('#')) continue;
    if (pending) {
      const height = Number((pending.RESOLUTION || '').split('x')[1]) || 0;
      variants.push({ url: new URL(line, r.url).href, bandwidth: Number(pending.BANDWIDTH) || 0, resolution: pending.RESOLUTION || '', height });
      pending = null;
    } else {
      segments++;
    }
  }
  if (variants.length) {
    // 主列表没有时长：读最高画质的子列表补上
    try {
      const sub = await inspectPlaylist(variants.sort((x, y) => y.height - x.height || y.bandwidth - x.bandwidth)[0].url, depth + 1);
      duration = sub.duration;
      drm = drm || sub.drm;
      if (sub.live) return { master: true, variants, duration, segments: 0, live: true, drm };
    } catch (_) { /* 忽略 */ }
  }
  return {
    master: variants.length > 0,
    variants: variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth),
    duration: Math.round(duration),
    segments,
    live: !variants.length && !/#EXT-X-ENDLIST/.test(text),
    drm,
  };
}

function updateBadge(tabId) {
  const st = tabMedia.get(tabId);
  const n = st ? st.items.filter((i) => !i.unsupported).length : 0;
  chrome.action.setBadgeText({ tabId, text: n ? String(n) : '' }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#1a6ef5' }).catch(() => {});
}

function broadcast(tabId) {
  const st = tabMedia.get(tabId);
  chrome.tabs.sendMessage(tabId, { type: 'media', items: st ? st.items : [] }).catch(() => {});
  updateBadge(tabId);
  persist();
}

async function onMediaResponse(d) {
  if (d.tabId < 0 || d.statusCode >= 400) return;
  let host = '';
  try { host = new URL(d.url).hostname; } catch (_) { return; }
  if (IGNORE_HOSTS.test(host)) return;
  const ct = header(d.responseHeaders, 'content-type').toLowerCase();
  const pathExt = extOf(d.url);
  const isHls = /mpegurl/.test(ct) || pathExt === 'm3u8';
  const isMedia = /^(video|audio)\//.test(ct) || ['mp4', 'webm', 'm4v', 'mov', 'flv', 'mkv', 'mp3', 'm4a', 'aac', 'ogg', 'oga', 'flac', 'wav'].includes(pathExt);
  // B 站等“音视频分离”（DASH）：播放器按范围请求整条 .m4s 流，视频和音频各一条
  if (pathExt === 'm4s') {
    const cr = /\/(\d+)\s*$/.exec(header(d.responseHeaders, 'content-range'));
    const total = cr ? Number(cr[1]) : 0;
    if (d.statusCode !== 206 || total < 256 * 1024) return; // 整个请求的小分片（其他网站的分段 DASH）不算
    await restored;
    const st = stateFor(d.tabId);
    let item = st.items.find((i) => i.kind === 'dash');
    if (!item) {
      item = { key: 'dash', url: d.url, kind: 'dash', urls: [], sizes: {} };
      st.items.push(item);
    }
    // 同一条流的地址里带着时效参数，按路径去重，保留最新的地址
    let p = d.url;
    try { p = new URL(d.url).pathname; } catch (_) { /* ignore */ }
    const idx = item.urls.findIndex((u) => { try { return new URL(u).pathname === p; } catch (_) { return u === d.url; } });
    if (idx >= 0) item.urls[idx] = d.url;
    else item.urls.push(d.url);
    if (item.urls.length > 8) item.urls = item.urls.slice(-8);
    item.sizes[p] = total;
    item.size = Object.values(item.sizes).reduce((a, x) => a + x, 0);
    item.url = item.urls[0];
    broadcast(d.tabId);
    return;
  }
  if (!isHls && !isMedia) return;
  if (/mp2t|iso.segment|dash/.test(ct) || ['ts', 'mpd'].includes(pathExt)) return; // 视频分片本身不列出
  await restored;
  const opt = await getOptions();
  if (!opt.showPanel && !opt.enabled) return;
  const st = stateFor(d.tabId);
  const key = mediaKey(d.url);
  if (st.items.some((i) => i.key === key) || st.children.has(key)) return;

  if (isHls) {
    const placeholder = { key, url: d.url, kind: 'hls', pending: true };
    st.items.push(placeholder);
    try {
      const info = await inspectPlaylist(d.url);
      Object.assign(placeholder, { pending: false, ...info });
      if (info.master) info.variants.forEach((v) => st.children.add(mediaKey(v.url)));
      // 先抓到了子列表、后抓到主列表：去掉重复的子列表
      st.items = st.items.filter((i) => i === placeholder || !st.children.has(i.key));
      if (info.live) placeholder.unsupported = '直播流，暂不支持';
      else if (info.drm) placeholder.unsupported = '受 DRM 保护，无法下载';
    } catch (_) {
      st.items = st.items.filter((i) => i !== placeholder);
    }
  } else {
    let size = -1;
    const cr = /\/(\d+)\s*$/.exec(header(d.responseHeaders, 'content-range'));
    if (cr) size = Number(cr[1]);
    else if (header(d.responseHeaders, 'content-length')) size = Number(header(d.responseHeaders, 'content-length'));
    if (size > 0 && size < MIN_MEDIA) return;
    if (size < 0 && d.type !== 'media') return;
    const ext = pathExt || (ct.split('/')[1] || 'mp4').replace('mpeg', 'mp3').replace(/;.*/, '');
    st.items.push({ key, url: d.url, kind: 'file', size, ext, audio: ct.startsWith('audio/') || ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'flac', 'wav'].includes(ext) });
  }
  if (st.items.length > 30) st.items = st.items.slice(-30);
  broadcast(d.tabId);
}

chrome.webRequest.onResponseStarted.addListener(
  (d) => { onMediaResponse(d).catch(() => {}); },
  { urls: ['http://*/*', 'https://*/*'], types: ['media', 'xmlhttprequest', 'other', 'object'] },
  ['responseHeaders']
);

// 打开新网页时清空这个标签页的视频列表。用“请求网页本身”这一刻来清：
// 它一定早于网页里的视频请求（以前用 tabs.onUpdated，有时会把刚抓到的视频清掉）
chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    if (d.tabId < 0) return;
    clearedTabs.add(d.tabId);
    tabMedia.delete(d.tabId);
    updateBadge(d.tabId);
    persist();
  },
  { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] }
);
chrome.tabs.onRemoved.addListener((tabId) => { tabMedia.delete(tabId); persist(); });

// 页面主题：问顶层页面要（视频可能在 iframe 里），拿不到再用标签页标题
async function topicFor(tabId, tab) {
  try {
    const t = await chrome.tabs.sendMessage(tabId, { type: 'get-title' }, { frameId: 0 });
    if (t) return safeTitle(t);
  } catch (_) { /* 页面没有内容脚本 */ }
  return safeTitle(tab && tab.title);
}

async function downloadMedia(tabId, item, variantUrl, givenTitle) {
  if (!(await ensureApp())) return { ok: false, error: '没能启动 Download Manager，请手动打开后再试' };
  let tab = null;
  try { tab = await chrome.tabs.get(tabId); } catch (_) { /* ignore */ }
  const title = safeTitle(givenTitle) || (await topicFor(tabId, tab)) || 'video';
  const url = variantUrl || item.url;
  const filename = item.kind === 'hls' || item.kind === 'dash' ? title : `${title}.${item.ext || 'mp4'}`;
  const ok = await sendToApp({
    urls: item.kind === 'dash' ? item.urls : [url],
    filename,
    referrer: tab ? tab.url : '',
    fileSize: item.kind === 'dash' ? -1 : item.size,
    kind: item.kind === 'hls' || item.kind === 'dash' ? item.kind : '',
    source: 'video',
  }).catch(() => false);
  return ok ? { ok: true } : { ok: false, error: '发送到 DM 失败' };
}

// ---------- 右键菜单 ----------
// 安装、浏览器启动、语言加载好时都会建菜单，几次可能同时发生：排队一次一次地建，
// 不然两次 removeAll 之后都去 create，同名菜单会报 “Cannot create item with duplicate id”
let menuQueue = Promise.resolve();
function createMenus() {
  const T = (s) => menuT(s);
  const ignore = () => void chrome.runtime.lastError; // 读一下 lastError，扩展“错误”页就不会记 Unchecked runtime.lastError
  menuQueue = menuQueue.then(() => new Promise((done) => {
    chrome.contextMenus.removeAll(() => {
      ignore();
      const items = [
        { id: 'idw-link', title: T('使用 DM 下载'), contexts: ['link'] },
        { id: 'idw-media', title: T('使用 DM 下载此视频 / 音频'), contexts: ['video', 'audio'] },
        { id: 'idw-image', title: T('使用 DM 下载图片'), contexts: ['image'] },
        { id: 'idw-selection', title: T('使用 DM 下载选中区域的所有链接'), contexts: ['selection'] },
        { id: 'idw-all', title: T('使用 DM 下载本页所有文件链接'), contexts: ['page', 'frame'] },
      ];
      items.forEach((m, i) => chrome.contextMenus.create(m, () => { ignore(); if (i === items.length - 1) done(); }));
    });
  })).catch(() => {});
}
chrome.runtime.onInstalled.addListener(createMenus);
// 右键菜单的语言：跟着 DM 的语言
let menuT = (s) => s;
self.dmI18n.ready.then((r) => { menuT = r.t; createMenus(); });
chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }).catch(() => []);
  for (const t of tabs) {
    chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['i18n-core.js', 'locales.js', 'i18n-ext.js', 'content.js'] }).catch(() => {});
  }
});
chrome.runtime.onStartup.addListener(createMenus);

// 向 DM 报到（DM 的安装向导据此显示“已安装”）
function hello() {
  fetch(`${APP}/ping?v=${chrome.runtime.getManifest().version}`, { headers: H })
    .then((r) => r.json())
    .then((j) => {
      // 用户在 DM 里选择了“卸载 DM 并移除浏览器扩展”：扩展自行移除
      if (j && j.bye) chrome.management.uninstallSelf({ showConfirmDialog: false }).catch(() => {});
      // DM 换了语言：记下来，右键菜单马上换，网页上的按钮下次打开网页时换
      if (j && j.lang) chrome.storage.local.get('dmLang', (o) => {
        if (o.dmLang === j.lang) return;
        chrome.storage.local.set({ dmLang: j.lang });
        const L = self.DM_LOCALES || {};
        menuT = j.lang !== 'zh' && L[j.lang] ? self.DMI18N.make(L[j.lang]) : (s) => s;
        createMenus();
      });
    })
    .catch(() => {});
}
// ---------- 复制下载地址时自动启动 DM ----------
// DM 运行时由 DM 自己监听剪贴板；DM 没运行时由这里接手：发现复制了下载地址 → 唤起 DM → 把复制的内容转交给 DM
const CLIP_EXTRA = 'm3u8 jpg jpeg png gif webp bmp avif';
async function ensureClipWatch() {
  const opt = await getOptions();
  if (!chrome.offscreen) return;
  let has = false;
  try { has = await chrome.offscreen.hasDocument(); } catch (_) { /* 旧版浏览器 */ }
  if (opt.clipLaunch && !has) {
    await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['CLIPBOARD'], justification: 'DM 没运行时，复制下载地址自动启动 DM' }).catch(() => {});
  } else if (!opt.clipLaunch && has) {
    await chrome.offscreen.closeDocument().catch(() => {});
  }
}
function downloadableUrls(text, linkTypes) {
  const types = new Set(`${linkTypes} ${CLIP_EXTRA}`.toLowerCase().split(/[\s,;]+/).filter(Boolean));
  return urlsInText(text).filter((u) => {
    try { const m = /\.([a-z0-9]{1,8})$/i.exec(new URL(u).pathname); return !!m && types.has(m[1].toLowerCase()); } catch (_) { return false; }
  });
}
async function onClipText(text) {
  const opt = await getOptions();
  if (!opt.clipLaunch || !downloadableUrls(text, opt.linkTypes).length) return;
  if (await appAlive(true)) return; // DM 在运行，它自己会处理
  if (!(await ensureApp())) return;
  await fetch(APP + '/clip', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) }).catch(() => {});
}
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'clip-text' && sender.id === chrome.runtime.id && !sender.tab) onClipText(msg.text).catch(() => {});
});
chrome.storage.onChanged.addListener((ch) => { if (ch.clipLaunch) ensureClipWatch(); });
chrome.runtime.onInstalled.addListener(ensureClipWatch);
chrome.runtime.onStartup.addListener(ensureClipWatch);
ensureClipWatch();

chrome.runtime.onInstalled.addListener(hello);
chrome.runtime.onStartup.addListener(hello);
chrome.alarms.create('idw-hello', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'idw-hello') { hello(); ensureClipWatch(); } });
hello();

// 给标签页的某个框架发消息；扩展更新后旧网页里没有内容脚本，就先注入再发
async function sendToFrame(tabId, frameId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg, { frameId: frameId || 0 });
  } catch (_) {
    try {
      await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId || 0] }, files: ['i18n-core.js', 'locales.js', 'i18n-ext.js', 'content.js'] });
      return await chrome.tabs.sendMessage(tabId, msg, { frameId: frameId || 0 });
    } catch (e) {
      return undefined;
    }
  }
}

// 从选中的文字里找出网址（选中的可能是纯文字地址，不是链接）
function urlsInText(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/https?:\/\/[^\s"'<>，。、；）)\]】]+/gi)) out.push(m[0].replace(/[.,;:!?]+$/, ''));
  return out;
}

chrome.contextMenus.onClicked.addListener((info, tab) => { handleMenu(info, tab).catch(() => {}); });
async function handleMenu(info, tab) {
  const tabId = tab ? tab.id : -1;
  if (!(await ensureApp())) {
    if (tabId >= 0) notifyPage(tabId, '没能启动 Download Manager，请手动打开后再试');
    return;
  }
  const referrer = info.pageUrl || (tab && tab.url) || '';
  if (info.menuItemId === 'idw-link' || info.menuItemId === 'idw-image') {
    const url = info.linkUrl || info.srcUrl;
    if (url && /^https?:/i.test(url)) sendToApp({ urls: [url], referrer });
    return;
  }
  if (info.menuItemId === 'idw-media') {
    const src = info.srcUrl || '';
    if (/^https?:/i.test(src)) {
      const topic = (await topicFor(tabId, tab)) || 'video';
      sendToApp({ urls: [src], referrer, kind: /\.m3u8(\?|$)/i.test(src) ? 'hls' : '', source: 'video', filename: topic + (/\.m3u8/i.test(src) ? '' : '.' + (extOf(src) || 'mp4')) });
      return;
    }
    // blob: 视频地址拿不到，用嗅探到的最佳资源
    await restored;
    const st = tabMedia.get(tabId);
    const best = st && st.items.filter((i) => !i.unsupported && !i.pending && !i.audio).sort((a, b) => (b.size || 0) - (a.size || 0))[0];
    if (best) downloadMedia(tabId, best, best.variants && best.variants[0] && best.variants[0].url);
    else notifyPage(tabId, '没有检测到可下载的视频，请先播放一下视频再试');
    return;
  }
  if (info.menuItemId === 'idw-selection' || info.menuItemId === 'idw-all') {
    const opt = await getOptions();
    const selectionOnly = info.menuItemId === 'idw-selection';
    const fromPage = await sendToFrame(tabId, info.frameId, { type: 'collect-links', selectionOnly, types: opt.linkTypes });
    const fromText = selectionOnly ? urlsInText(info.selectionText) : [];
    const urls = [...new Set([...(Array.isArray(fromPage) ? fromPage : []), ...fromText])];
    if (urls.length) await sendToApp({ urls, referrer, source: 'links' });
    else notifyPage(tabId, selectionOnly ? '选中区域里没有链接或网址' : '本页没有找到可下载的文件链接');
  }
}

// ---------- 快捷键 ----------
chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'toggle-capture') return;
  const { enabled = true } = await chrome.storage.local.get('enabled');
  await chrome.storage.local.set({ enabled: !enabled });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) notifyPage(tab.id, !enabled ? 'DM 已开启接管下载' : 'DM 已暂停接管下载');
});

// ---------- 消息 ----------
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = msg.tabId != null ? msg.tabId : sender.tab ? sender.tab.id : -1;
  if (msg === 'ping' || msg.type === 'ping') {
    appAlive(true).then(reply);
    return true;
  }
  if (msg.type === 'get-media') {
    restored.then(() => reply((tabMedia.get(tabId) || { items: [] }).items));
    return true;
  }
  if (msg.type === 'download-media') {
    downloadMedia(tabId, msg.item, msg.variantUrl, msg.title).then(reply);
    return true;
  }
  if (msg.type === 'download-url') {
    (async () => {
      if (!/^https?:\/\//i.test(msg.url || '')) return { ok: false, error: '这个地址无法下载' };
      if (!(await ensureApp())) return { ok: false, error: '没能启动 Download Manager，请手动打开后再试' };
      const ok = await sendToApp({
        urls: [msg.url],
        filename: msg.filename || '',
        referrer: sender.tab ? sender.tab.url : '',
        source: msg.kind === 'audio' || msg.filename ? 'video' : 'browser',
      }).catch(() => false);
      return ok ? { ok: true } : { ok: false, error: '发送到 DM 失败' };
    })().then(reply);
    return true;
  }
  if (msg.type === 'open-help') {
    ensureApp()
      .then((up) => (up ? fetch(APP + '/help?s=' + encodeURIComponent(msg.section || 'browser'), { headers: H }) : null))
      .then((r) => reply({ ok: !!(r && r.ok) }))
      .catch(() => reply({ ok: false }));
    return true;
  }
  if (msg.type === 'launch') {
    ensureApp().then(reply);
    return true;
  }
  if (msg.type === 'alt-click') {
    bypassUntil = Date.now() + 3000;
    return false;
  }
  return false;
});
