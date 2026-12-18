'use strict';
/* global dmTrBall, $, $$, store, settings, saveSettings, SEARCH, fmtTime, fmtSize, esc, toast, ask, confirmBox, player */
// DM-player 浏览器：仿 Chrome 的标签页、地址栏、书签、历史，网页视频一键用 DM-player 播放或交给 DM 下载

const content = $('#content');
const tabsEl = $('#tabs');
let tabs = [];
let active = null;
let seq = 0;
const HELP = 'dm://help';
const NTP = 'dm://newtab', HISTORY = 'dm://history', BOOKMARKS = 'dm://bookmarks', SETTINGS = 'dm://settings', PLAYER = 'dm://player', EXTENSIONS = 'dm://extensions';
const SPECIAL = { [NTP]: '新标签页', [HISTORY]: '历史记录', [BOOKMARKS]: '书签', [SETTINGS]: '设置', [PLAYER]: 'DM 播放器', [EXTENSIONS]: '扩展程序', [HELP]: '使用说明' };
const DEFAULT_SITES = [['百度', 'https://www.baidu.com'], ['哔哩哔哩', 'https://www.bilibili.com'], ['优酷', 'https://www.youku.com'], ['爱奇艺', 'https://www.iqiyi.com'],
  ['腾讯视频', 'https://v.qq.com'], ['抖音', 'https://www.douyin.com'], ['西瓜视频', 'https://www.ixigua.com'], ['必应', 'https://cn.bing.com'], ['知乎', 'https://www.zhihu.com'], ['微博', 'https://weibo.com']];
const TILE_COLORS = ['#4285f4', '#fb7299', '#1f8dff', '#00be06', '#ff6a00', '#111111', '#f04142', '#008373', '#0084ff', '#e6162d', '#7c5cff', '#ff5590'];

// ================= 标签页 =================
function makeTab(url, opts = {}) {
  const t = { id: ++seq, url: url || NTP, title: SPECIAL[url || NTP] || '新标签页', favicon: '', loading: false, sniffed: [], seenAll: [], wcId: null, zoom: 1, pinned: !!opts.pinned };
  const sec = document.createElement('section');
  sec.className = 'page';
  t.el = sec;
  if (t.url === PLAYER) {
    t.el = $('#playerPage');
    t.title = 'DM 播放器';
  } else {
    content.appendChild(sec);
    render(t);
  }
  tabs.splice(opts.index != null ? opts.index : tabs.length, 0, t);
  renderTabs();
  if (!opts.background) activate(t);
  return t;
}

/** 按标签页的地址显示内容：网页用 webview，dm:// 开头的是自带页面 */
function render(t) {
  if (t.url === PLAYER) return;
  if (/^dm:\/\//.test(t.url)) {
    if (t.wv) { t.wv.remove(); t.wv = null; t.wcId = null; }
    t.el.className = 'page' + (t === active ? ' active' : '');
    t.el.innerHTML = '';
    const inner = document.createElement('div');
    inner.className = 'inner';
    t.el.appendChild(inner);
    t.title = SPECIAL[t.url] || '新标签页';
    t.favicon = '';
    if (t.url === HISTORY) renderHistory(inner);
    else if (t.url === BOOKMARKS) renderBookmarks(inner);
    else if (t.url === SETTINGS) renderSettings(inner);
    else if (t.url === EXTENSIONS) renderExtensions(inner); // panels.js
    else if (t.url === HELP) renderHelp(inner); // help.js
    else renderNtp(inner, t);
    renderTabs();
    if (t === active) updateBar();
    return;
  }
  if (!t.wv) {
    t.el.innerHTML = '';
    t.el.className = 'page webpage' + (t === active ? ' active' : '');
    const wv = document.createElement('webview');
    wv.setAttribute('partition', 'persist:browser');
    wv.setAttribute('allowpopups', '');
    wv.setAttribute('webpreferences', 'contextIsolation=yes, javascript=yes');
    wv.src = t.url;
    t.wv = wv;
    hookWebview(t);
    t.el.appendChild(wv);
  } else {
    t.wv.loadURL(t.url).catch(() => {});
  }
}

function hookWebview(t) {
  const wv = t.wv;
  wv.addEventListener('dom-ready', () => {
    if (!t.wcId) { try { t.wcId = wv.getWebContentsId(); if (t === active && window.dmp.extActiveTab) window.dmp.extActiveTab(t.wcId); } catch (_) { /* ignore */ } }
    // 网页里的视频右上角放下载图标：点一下只下载这一个（见 dlbutton.js）
    if (settings.dlIcon !== false && /^https?:/i.test(wv.getURL())) wv.executeJavaScript('(' + dmDlButton.toString() + ')(function(s,d,n){console.log("__DMDL__"+JSON.stringify({s:s,d:d,n:n||""}))})').catch(() => {});
    // 网页右边的“译”悬浮按钮（和沉浸式翻译一样，见 trball.js）
    if (settings.trBall !== false && /^https?:/i.test(wv.getURL())) wv.executeJavaScript('(' + dmTrBall.toString() + ')(function(){console.log("__DMTR__")},' + !!t.trOn + ')').catch(() => {});
    if (t.zoom !== 1) wv.setZoomFactor(t.zoom);
  });
  wv.addEventListener('did-navigate', () => { t.isSeries = false; t.serChecked = false; t.serTries = 0; });
  wv.addEventListener('did-start-loading', () => { t.loading = true; renderTabs(); if (t === active) updateBar(); });
  wv.addEventListener('did-stop-loading', () => { t.loading = false; renderTabs(); if (t === active) updateBar(); scheduleFit(t); });
  wv.addEventListener('did-finish-load', () => scheduleFit(t));
  wv.addEventListener('page-title-updated', (e) => { t.title = e.title; renderTabs(); addHistory(t); });
  wv.addEventListener('page-favicon-updated', (e) => { t.favicon = e.favicons[0] || ''; renderTabs(); });
  wv.addEventListener('did-navigate', (e) => {
    t.url = e.url;
    t.sniffed = [];
    t.seenAll = [];
    t.favicon = '';
    if (t === active) updateBar();
    addHistory(t);
  });
  // 网页不刷新整页就换了网址（例如选集）：地址栏一起更新
  wv.addEventListener('did-navigate-in-page', (e) => { if (!e.isMainFrame) return; t.url = e.url; if (t === active) updateBar(); addHistory(t); });
  wv.addEventListener('console-message', (e) => {
    if (e.message === '__DMTR__') { if (window.__dmpTr) window.__dmpTr.toggleTranslate(t); return; } // 点了网页边上的“译”
    if (typeof e.message !== 'string' || !e.message.startsWith('__DMDL__')) return;
    let m = {};
    try { m = JSON.parse(e.message.slice(8)); } catch (_) { return; }
    downloadThis(t, String(m.s || ''), Number(m.d) || 0, String(m.n || ''));
  });
  wv.addEventListener('found-in-page', (e) => {
    const r = e.result;
    $('#findCount').textContent = r.matches ? `${r.activeMatchOrdinal}/${r.matches}` : '0/0';
  });
  wv.addEventListener('enter-html-full-screen', () => document.body.classList.add('fullscreen'));
  wv.addEventListener('leave-html-full-screen', () => document.body.classList.remove('fullscreen'));
  wv.addEventListener('did-fail-load', (e) => {
    if (e.errorCode === -3 || !e.isMainFrame) return; // -3 = 用户取消
    t.title = '无法访问此网站';
    renderTabs();
  });
}

function activate(t) {
  if (!t) return;
  active = t;
  if (t.wcId && window.dmp.extActiveTab) window.dmp.extActiveTab(t.wcId);
  { const tb = $('#extPins .tr-tb'); if (tb) tb.classList.toggle('on', !!t.trOn); } // 工具栏上的“译”跟着这个标签页变颜色
  for (const x of tabs) x.el.classList.toggle('active', x === t);
  renderTabs();
  updateBar();
  closeFind();
  if (t.url === NTP) setTimeout(() => { const i = t.el.querySelector('.search input'); if (i) i.focus(); }, 30);
  else if (t.wv) t.wv.focus();
  const ti = tabsEl.querySelector(`[data-id="${t.id}"]`);
  if (ti) ti.scrollIntoView({ block: 'nearest' });
}

function closeTab(t) {
  if (t.pinned) return;
  const i = tabs.indexOf(t);
  if (i < 0) return;
  closed.push({ url: t.url, index: i });
  tabs.splice(i, 1);
  t.el.remove();
  if (t === active) activate(tabs[Math.min(i, tabs.length - 1)]);
  renderTabs();
}
const closed = [];

let lastTabDown = { id: 0, at: 0 };

/** 按住“DM 播放器”标签移动窗口：移动超过 4 像素才开始（只点一下就是切到播放器） */
function startWindowDrag(e) {
  const sx = e.screenX, sy = e.screenY;
  let started = false, raf = 0;
  const move = (ev) => {
    if (!started) {
      if (Math.abs(ev.screenX - sx) < 4 && Math.abs(ev.screenY - sy) < 4) return;
      started = true;
      lastTabDown = { id: 0, at: 0 };
      window.dmp.windowDragStart();
    }
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; window.dmp.windowDragMove(); });
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    if (started) window.dmp.windowDragEnd();
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
}
function renderTabs() {
  tabsEl.innerHTML = '';
  for (const t of tabs) {
    const d = document.createElement('div');
    d.className = 'tab' + (t === active ? ' active' : '') + (t.pinned ? ' pinned' : '');
    d.dataset.id = t.id;
    d.title = t.title + (t.url && !t.pinned ? '\n' + t.url : '');
    let fav;
    if (t.loading) fav = '<span class="fav spin"></span>';
    else if (t.pinned) fav = '<img class="fav" src="assets/icon.png" alt="">';
    else if (t.favicon) fav = `<img class="fav" src="${esc(t.favicon)}" alt="" onerror="this.style.visibility='hidden'">`;
    else fav = '<svg class="fav" viewBox="0 0 24 24" style="fill:#5f6368"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.93 6h-2.95a15.65 15.65 0 0 0-1.38-3.56A8.03 8.03 0 0 1 18.92 8zM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96zM4.26 14C4.1 13.36 4 12.69 4 12s.1-1.36.26-2h3.38c-.08.66-.14 1.32-.14 2s.06 1.34.14 2H4.26zm.82 2h2.95c.32 1.25.78 2.45 1.38 3.56A7.99 7.99 0 0 1 5.08 16zm2.95-8H5.08a7.99 7.99 0 0 1 4.33-3.56A15.65 15.65 0 0 0 8.03 8zM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96zM14.34 14H9.66c-.09-.66-.16-1.32-.16-2s.07-1.35.16-2h4.68c.09.65.16 1.32.16 2s-.07 1.34-.16 2zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8.03 8.03 0 0 1-4.33 3.56zM16.36 14c.08-.66.14-1.32.14-2s-.06-1.34-.14-2h3.38c.16.64.26 1.31.26 2s-.1 1.36-.26 2h-3.38z"/></svg>';
    d.innerHTML = `${fav}<span class="t">${esc(t.title || '新标签页')}</span>${t.pinned ? '' : '<button class="x" title="关闭标签页 (Ctrl+W)">✕</button>'}`;
    d.onmousedown = (e) => {
      if (e.button === 1) { e.preventDefault(); closeTab(t); return; }
      if (e.button !== 0 || e.target.closest('.x')) return;
      // 双击关闭：按下第一下就会重画标签栏，浏览器认不出双击，所以自己算两次按下的间隔
      const now = Date.now();
      const dbl = lastTabDown.id === t.id && now - lastTabDown.at < 450;
      if (dbl && !t.pinned) { lastTabDown = { id: 0, at: 0 }; closeTab(t); return; }
      if (dbl && t.pinned) { lastTabDown = { id: 0, at: 0 }; window.dmp.toggleMaximize(); return; } // 双击“DM 播放器”：最大化 / 还原
      lastTabDown = { id: t.id, at: now };
      activate(t);
      if (t.pinned) startWindowDrag(e); // 按住“DM 播放器”拖动：移动整个窗口
    };
    const x = d.querySelector('.x');
    if (x) x.onclick = (e) => { e.stopPropagation(); closeTab(t); };
    d.oncontextmenu = (e) => { e.preventDefault(); tabMenu(t); };
    // 按住拖动调整网页标签的顺序；“DM 播放器”标签按住拖动是移动整个窗口
    d.draggable = !t.pinned;
    d.ondragstart = (e) => { e.dataTransfer.setData('dmp/tab', String(t.id)); d.classList.add('dragging'); };
    d.ondragend = () => d.classList.remove('dragging');
    d.ondragover = (e) => { if ([...e.dataTransfer.types].includes('dmp/tab')) e.preventDefault(); };
    d.ondrop = (e) => {
      const id = Number(e.dataTransfer.getData('dmp/tab'));
      const from = tabs.findIndex((x) => x.id === id);
      let to = tabs.indexOf(t);
      if (from < 0 || from === to) return;
      const [m] = tabs.splice(from, 1);
      tabs.splice(to, 0, m);
      renderTabs();
    };
    tabsEl.appendChild(d);
  }
}

async function tabMenu(t) {
  const id = await window.dmp.popupMenu([
    { id: 'new', label: '在右侧新建标签页' },
    { id: 'reload', label: '重新加载', enabled: !!t.wv },
    { id: 'dup', label: '复制标签页', enabled: !t.pinned },
    { type: 'separator' },
    { id: 'close', label: '关闭', enabled: !t.pinned },
    { id: 'others', label: '关闭其他标签页' },
    { id: 'right', label: '关闭右侧标签页' },
    { id: 'reopen', label: '重新打开关闭的标签页（Ctrl+Shift+T）', enabled: closed.length > 0 },
  ]);
  if (id === 'new') makeTab(NTP, { index: tabs.indexOf(t) + 1 });
  else if (id === 'reload' && t.wv) t.wv.reload();
  else if (id === 'dup') makeTab(t.url, { index: tabs.indexOf(t) + 1 });
  else if (id === 'close') closeTab(t);
  else if (id === 'others') tabs.filter((x) => x !== t && !x.pinned).forEach(closeTab);
  else if (id === 'right') tabs.slice(tabs.indexOf(t) + 1).filter((x) => !x.pinned).forEach(closeTab);
  else if (id === 'reopen') reopen();
}
function reopen() { const c = closed.pop(); if (c) makeTab(c.url, { index: Math.min(c.index, tabs.length) }); }

// ================= 工具栏、地址栏 =================
function isWeb(t) { return t && !/^dm:\/\//.test(t.url); }
function updateBar() {
  const t = active;
  if (!t) return;
  const web = isWeb(t) && t.wv;
  let canBack = false, canFwd = false;
  try { canBack = web && t.wv.canGoBack(); canFwd = web && t.wv.canGoForward(); } catch (_) { /* webview 还没准备好 */ }
  $('#btnBack').disabled = !canBack;
  $('#btnFwd').disabled = !canFwd;
  $('#btnReload').disabled = !web;
  $('#reloadPath').setAttribute('d', t.loading
    ? 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z'
    : 'M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4z');
  $('#btnReload').title = t.loading ? '停止加载 (Esc)' : '重新加载 (F5)';
  // 正在地址栏里打字时不覆盖；否则地址栏始终显示当前网址（选集时也跟着变）
  if (!addrEditing) $('#address').value = t.url === NTP || t.url === PLAYER ? '' : t.url;
  $('#address').placeholder = `在${SEARCH[settings.search][0]}中搜索，或输入网址`;
  $('#secure').textContent = /^https:/.test(t.url) ? '🔒' : /^http:/.test(t.url) ? '⚠' : '';
  $('#secure').title = /^https:/.test(t.url) ? '连接是安全的' : /^http:/.test(t.url) ? '连接不安全' : '';
  $('#btnStar').hidden = !web;
  const on = web && bookmarks().some((b) => b.url === t.url);
  $('#btnStar').classList.toggle('on', on);
  $('#starPath').setAttribute('d', on
    ? 'M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z'
    : 'M22 9.24l-7.19-.62L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27 18.18 21l-1.63-7.03L22 9.24zM12 15.4l-3.76 2.27 1-4.28-3.32-2.88 4.38-.38L12 6.1l1.71 4.04 4.38.38-3.32 2.88 1 4.28L12 15.4z');
  $('#btnStar').title = on ? '修改书签（Ctrl+D）' : '为此标签页添加书签（Ctrl+D）';
  $('#zoomBadge').hidden = !web || t.zoom === 1;
  $('#zoomBadge').textContent = Math.round(t.zoom * 100) + '%';
  updateSniff();
  updateShield();
}

function toUrl(text) {
  const s = text.trim();
  if (!s) return null;
  // Chrome / Edge 的内部页面网址：换成 DM-player 自己的页面
  const inner = /^(chrome|edge|about):\/{0,2}([a-z-]+)/i.exec(s);
  if (inner) return { extensions: EXTENSIONS, history: HISTORY, bookmarks: BOOKMARKS, settings: SETTINGS, newtab: NTP, downloads: 'dm://downloads' }[inner[2].toLowerCase()] || NTP;
  if (/^(https?|file|view-source):/i.test(s) || /^dm:\/\//i.test(s)) return s;
  if (/^localhost(:\d+)?(\/|$)/i.test(s) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/|$)/.test(s)) return 'http://' + s;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(s) && !/\s/.test(s)) return 'https://' + s;
  return SEARCH[settings.search][1] + encodeURIComponent(s);
}
function navigate(text, t = active) {
  const url = toUrl(text);
  if (!url) return;
  if (url === PLAYER) return activate(tabs.find((x) => x.pinned));
  if (url === 'dm://downloads') { $('#btnDl').click(); return; } // chrome://downloads：打开下载面板
  if (!t || t.pinned) t = makeTab(url);
  else { t.url = url; t.sniffed = []; t.seenAll = []; render(t); }
  if (t === active) updateBar();
}

const addr = $('#address');
let sugIdx = -1;
let addrEditing = false;
addr.addEventListener('focus', () => { $('#omnibox').classList.add('focus'); setTimeout(() => addr.select(), 0); });
addr.addEventListener('blur', () => { addrEditing = false; $('#omnibox').classList.remove('focus'); setTimeout(() => { $('#suggest').hidden = true; }, 150); updateBar(); });
addr.addEventListener('input', () => { addrEditing = true; suggest(); });
addr.addEventListener('keydown', (e) => {
  const items = $$('#suggest div');
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!items.length) return;
    e.preventDefault();
    sugIdx = (sugIdx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items.forEach((x, i) => x.classList.toggle('sel', i === sugIdx));
    addr.value = items[sugIdx].dataset.fill;
  } else if (e.key === 'Enter') {
    $('#suggest').hidden = true;
    addrEditing = false;
    navigate(addr.value);
    addr.blur();
    if (active && active.wv) setTimeout(() => active.wv.focus(), 50); // 回车后焦点交给网页
  } else if (e.key === 'Escape') {
    addr.blur();
  }
});
function suggest() {
  const q = addr.value.trim().toLowerCase();
  const box = $('#suggest');
  sugIdx = -1;
  if (!q) { box.hidden = true; return; }
  const seen = new Set();
  const rows = [];
  for (const b of bookmarks()) if ((b.title + b.url).toLowerCase().includes(q) && !seen.has(b.url)) { seen.add(b.url); rows.push(['★', b.title, b.url]); }
  for (const h of store.get('history', [])) {
    if (rows.length >= 7) break;
    if ((h.title + h.url).toLowerCase().includes(q) && !seen.has(h.url)) { seen.add(h.url); rows.push(['🕘', h.title, h.url]); }
  }
  box.innerHTML = `<div data-fill="${esc(addr.value)}">🔍 <span>${esc(addr.value)}</span> <small>— ${SEARCH[settings.search][0]}搜索</small></div>` +
    rows.slice(0, 7).map(([ic, t, u]) => `<div data-fill="${esc(u)}">${ic} <span>${esc(t || u)}</span> <small>${esc(u)}</small></div>`).join('');
  box.hidden = false;
  $$('div', box).forEach((d) => { d.onmousedown = (e) => { e.preventDefault(); box.hidden = true; navigate(d.dataset.fill); addr.blur(); }; });
}

$('#btnBack').onclick = () => active.wv && active.wv.goBack();
$('#btnFwd').onclick = () => active.wv && active.wv.goForward();
$('#btnReload').onclick = () => { if (!active.wv) return; if (active.loading) active.wv.stop(); else active.wv.reload(); };
$('#btnHome').onclick = goHome;
$('#newTab').onclick = () => makeTab(NTP);
function goHome() {
  const home = settings.home === 'url' && settings.homeUrl ? settings.homeUrl : NTP;
  navigate(home, active && !active.pinned ? active : null);
}

// ================= 书签 =================
function bookmarks() { return store.get('bookmarks', []); }
/** 每个书签最后一次改动的时间（加、改名、删除都记），同步时以最后一次改动为准，删掉的不会又冒出来 */
function bmMeta() { return store.get('bookmarksMeta', {}); }
function setBookmarks(b, fromSync) {
  if (!fromSync) {
    const old = new Map(bookmarks().map((x) => [x.url, x])), now = new Map(b.map((x) => [x.url, x]));
    const meta = bmMeta(), t = Date.now();
    for (const u of old.keys()) if (!now.has(u)) meta[u] = { t, del: 1 };
    for (const [u, x] of now) { const o = old.get(u); if (!o || o.title !== x.title) meta[u] = { t }; }
    store.set('bookmarksMeta', meta);
  }
  store.set('bookmarks', b); renderBookmarksBar(); updateBar(); refreshSpecial();
}

// ---------- 书签局域网同步（和手机上的 DM 浏览器） ----------
async function syncBookmarks() {
  let info;
  try { info = await window.dmp.bmSyncStart(); } catch (e) { toast('无法开始同步：' + (e.message || e)); return; }
  const waiting = choose('同步书签（和手机）', '', [{ id: 'ok', label: '完成', primary: true }]);
  const addr = info.ips.map((ip) => `${ip}:${info.port}`).join('  或  ') || '（没有找到这台电脑的 Wi-Fi 地址）';
  $('#mBody').innerHTML = `<div class="bmsync"><p>手机和这台电脑连同一个 Wi-Fi，打开手机 DM 浏览器的“书签”，点“同步”就会自动连上，不用输入。手机找不到时再输入配对码：</p>`
    + `<div class="bm-code" data-no-tr>${info.code}</div>`
    + `<p class="m-text">手机找不到电脑时，在手机上填这个地址：<b data-no-tr>${esc(addr)}</b></p>`
    + `<p class="bm-status">等待手机连接…</p>`
    + `<p class="m-text small">第一次同步后手机和电脑会互相记住（配对），以后只要电脑开着 DM-player（缩在右下角也行），手机点“同步”就直接同步，这个窗口不用再打开。两边的书签会合并到一起，删掉的两边一起删。数据只在你家的 Wi-Fi 里直接传，不经过任何服务器。第一次用时 Windows 可能会问是否允许 DM-player 访问网络，请选“允许”。</p>`
    + '<div class="bm-pairs"></div></div>';
  drawPairs(info.pairs);
  await waiting;
  window.dmp.bmSyncStop();
  if ($('.page.active .bm-pairline')) renderPairLine($('.page.active'));
}
/** 同步窗口里：已经配对的手机，每个可以取消配对 */
function drawPairs(pairs) {
  const box = document.querySelector('#mBody .bm-pairs');
  if (!box) return;
  box.innerHTML = pairs && pairs.length ? '<p class="m-text"><b>已配对的手机</b>（点“同步”就直接同步）：</p>' : '';
  for (const p of pairs || []) {
    const r = document.createElement('div');
    r.className = 'bm-pair';
    r.innerHTML = `<span data-no-tr>${esc(p.name || '手机')}</span><small>${new Date(p.at).toLocaleDateString()}</small><button class="btn small">取消配对</button>`;
    r.querySelector('button').onclick = async () => { drawPairs(await window.dmp.bmSyncUnpair(p.id)); toast('已取消配对：这台手机以后要重新输入配对码'); };
    box.appendChild(r);
  }
}
/** 书签页上的一行：已和几台手机配对 · 取消配对 */
async function renderPairLine(el) {
  const line = $('.bm-pairline', el);
  if (!line) return;
  const pairs = await window.dmp.bmSyncPairs();
  line.hidden = !pairs.length;
  line.innerHTML = pairs.length ? `已和 ${pairs.length} 台手机配对（<span data-no-tr>${esc(pairs.map((p) => p.name).join('、'))}</span>）：电脑开着 DM-player，手机点“同步”就直接同步 · <a href="#" data-a="unpair">取消配对</a>` : '';
  const u = $('[data-a=unpair]', line);
  if (u) u.onclick = async (e) => {
    e.preventDefault();
    const c = await choose('取消配对', '取消后，手机要重新输入配对码才能同步。', [{ id: 'ok', label: '全部取消配对', danger: true }]);
    if (!c) return;
    await window.dmp.bmSyncUnpair();
    toast('已取消配对');
    renderPairLine(el);
  };
}
if (window.dmp && window.dmp.onBmSync) window.dmp.onBmSync((x) => {
  const st = document.querySelector('#mBody .bm-status');
  if (x.type === 'found' && st) st.textContent = '已找到手机，正在同步…';
  else if (x.type === 'paired') { if (x.pairs) drawPairs(x.pairs); const pl = document.querySelector('.page.active .bm-pairline'); if (pl) renderPairLine(document.querySelector('.page.active')); }
  else if (x.type === 'too-many' && st) { st.textContent = '配对码错太多次，已停止等待。请关闭后重新开始'; st.classList.add('err'); }
  else if (x.type === 'merged') {
    // 合并结果里没有网站小图标，用本机原来的
    const icons = new Map(bookmarks().map((b) => [b.url, b.icon]));
    setBookmarks(x.data.items.map((b) => (icons.get(b.url) ? { ...b, icon: icons.get(b.url) } : b)), true);
    store.set('bookmarksMeta', x.data.meta);
    if (st) { st.textContent = `已同步：现在两边都是 ${x.data.items.length} 个书签，可以点“完成”了；以后手机点“同步”就直接同步`; st.classList.add('ok'); }
    toast(`书签已同步（${x.data.items.length} 个）`);
  }
});
async function toggleStar() {
  const t = active;
  if (!isWeb(t)) return;
  const b = bookmarks();
  const i = b.findIndex((x) => x.url === t.url);
  if (i >= 0) {
    const r = await ask('修改书签', [{ key: 'title', label: '名称', value: b[i].title }, { key: 'url', label: '网址', value: b[i].url }], '保存');
    if (r === null) return;
    b[i].title = r.title || r.url;
    b[i].url = r.url || b[i].url;
    setBookmarks(b);
  } else {
    b.unshift({ title: t.title || t.url, url: t.url, icon: t.favicon });
    setBookmarks(b);
    toast('已添加书签（再点 ☆ 可以修改，右键书签栏可以删除）');
  }
}
$('#btnStar').onclick = toggleStar;
function renderBookmarksBar() {
  const bar = $('#bookmarksBar');
  bar.innerHTML = '';
  const b = settings.showBookmarksBar ? bookmarks() : [];
  document.body.classList.toggle('has-bm', b.length > 0);
  for (const x of b.slice(0, 40)) {
    const btn = document.createElement('button');
    btn.title = x.title + '\n' + x.url;
    btn.innerHTML = `${x.icon ? `<img src="${esc(x.icon)}" alt="" onerror="this.remove()">` : ''}<span data-no-tr>${esc(x.title)}</span>`;
    btn.onclick = (e) => { if (e.ctrlKey) makeTab(x.url, { background: true }); else navigate(x.url, active.pinned ? null : active); };
    btn.onauxclick = (e) => { if (e.button === 1) makeTab(x.url, { background: true }); };
    btn.oncontextmenu = (e) => { e.preventDefault(); bookmarkMenu(x); };
    bar.appendChild(btn);
  }
  fitBookmarksBar();
}
/** 书签栏放不下的不再挤成一两个字：藏起来，最右边显示 »，点开是书签下拉列表 */
function fitBookmarksBar() {
  const bar = $('#bookmarksBar');
  const old = $('.bm-more', bar);
  if (old) old.remove();
  const btns = [...bar.querySelectorAll('button')];
  if (!btns.length) return;
  btns.forEach((b) => { b.hidden = false; });
  const room = bar.clientWidth - 40;
  let hiddenN = 0;
  for (const b of btns) if (b.offsetLeft + b.offsetWidth > room) { b.hidden = true; hiddenN++; }
  if (!hiddenN) return;
  const more = document.createElement('button');
  more.className = 'bm-more';
  more.title = `还有 ${hiddenN} 个书签`;
  more.textContent = '»';
  more.onclick = openBmDrop;
  bar.appendChild(more);
}
window.addEventListener('resize', () => { clearTimeout(fitBookmarksBar.t); fitBookmarksBar.t = setTimeout(fitBookmarksBar, 120); });
async function bookmarkMenu(x) {
  const id = await window.dmp.popupMenu([
    { id: 'open', label: '打开' }, { id: 'tab', label: '在新标签页中打开' },
    { type: 'separator' }, { id: 'edit', label: '修改…' }, { id: 'del', label: '删除' },
    { type: 'separator' }, { id: 'manage', label: '书签管理器' },
  ]);
  const b = bookmarks();
  const i = b.findIndex((y) => y.url === x.url);
  if (id === 'open') navigate(x.url, active.pinned ? null : active);
  else if (id === 'tab') makeTab(x.url, { background: true });
  else if (id === 'edit' && i >= 0) {
    const r = await ask('修改书签', [{ key: 'title', label: '名称', value: x.title }, { key: 'url', label: '网址', value: x.url }], '保存');
    if (r) { b[i] = { ...b[i], title: r.title || r.url, url: r.url || x.url }; setBookmarks(b); }
  } else if (id === 'del' && i >= 0) { b.splice(i, 1); setBookmarks(b); toast('已删除书签'); }
  else if (id === 'manage') openSpecial(BOOKMARKS);
}

// ================= 历史记录 =================
function addHistory(t) {
  if (!isWeb(t) || !/^https?:/.test(t.url)) return;
  const h = store.get('history', []);
  if (h[0] && h[0].url === t.url) { h[0].title = t.title; h[0].at = Date.now(); }
  else h.unshift({ url: t.url, title: t.title || t.url, at: Date.now() });
  store.set('history', h.slice(0, 3000));
}
function openSpecial(url) {
  const t = tabs.find((x) => x.url === url);
  if (t) { render(t); activate(t); } else makeTab(url);
}
function refreshSpecial() { for (const t of tabs) if ([NTP, HISTORY, BOOKMARKS].includes(t.url)) render(t); }

function renderHistory(el) {
  el.innerHTML = '<div class="listpage"><h2>历史记录</h2><div class="bar"><input placeholder="搜索历史记录"><button class="btn">清除浏览数据…</button></div><div class="list"></div></div>';
  const input = $('input', el), list = $('.list', el);
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const h = store.get('history', []).filter((x) => !q || (x.title + x.url).toLowerCase().includes(q)).slice(0, 500);
    let day = '';
    list.innerHTML = '';
    if (!h.length) list.innerHTML = '<p class="muted">没有历史记录</p>';
    for (const x of h) {
      const d = new Date(x.at);
      const ds = d.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
      if (ds !== day) { day = ds; list.insertAdjacentHTML('beforeend', `<div class="day">${esc(ds)}</div>`); }
      const row = document.createElement('div');
      row.className = 'item';
      row.innerHTML = `<span class="tm">${d.toTimeString().slice(0, 5)}</span><a>${esc(x.title || x.url)}</a><small>${esc(x.url.replace(/^https?:\/\//, '').split('/')[0])}</small><button class="ib small" title="从历史记录中删除">✕</button>`;
      $('a', row).onclick = (e) => (e.ctrlKey ? makeTab(x.url, { background: true }) : navigate(x.url, active));
      $('button', row).onclick = () => { store.set('history', store.get('history', []).filter((y) => !(y.url === x.url && y.at === x.at))); draw(); };
      list.appendChild(row);
    }
  };
  input.oninput = draw;
  $('.btn', el).onclick = clearData;
  draw();
}
/** 书签首字圆标的颜色（按网站固定） */
const BM_COLORS = ['#3d7efb', '#2f9e7e', '#e07a2e', '#8b5cf6', '#e5484d', '#0ea5b7', '#b7791f', '#64748b'];
function bmHost(u) { try { return new URL(u).host.replace(/^www\./, ''); } catch (_) { return u; } }
function bmAvatar(x) {
  const host = bmHost(x.url);
  const src = (x.title && x.title !== x.url ? x.title : host).trim();
  let h = 0; for (const c of host) h = (h * 31 + c.charCodeAt(0)) | 0;
  return `<span class="bm-av" style="background:${BM_COLORS[Math.abs(h) % BM_COLORS.length]}">${esc((Array.from(src)[0] || '?').toUpperCase())}</span>`;
}
/**
 * 书签管理：每行 图标、名字、网址，点整行打开（Ctrl 点在后台新标签页打开）；
 * “批量删除”勾选后一起删；每行右边可以改名、删除。和安卓 DM 浏览器的书签窗口一样。
 */
function renderBookmarks(el) {
  el.innerHTML = '<div class="listpage bmpage"><h2>书签 <small class="bm-n"></small></h2><div class="bar"><input placeholder="搜索书签"><button class="btn" data-a="add">添加书签…</button><button class="btn" data-a="import">导入书签…</button><button class="btn" data-a="export" title="存成 Chrome、Edge 都能导入的书签文件（.html）">导出书签…</button><button class="btn" data-a="sync" title="和手机上的 DM 浏览器同步书签（连同一个 Wi-Fi）">和手机同步…</button><button class="btn danger" data-a="multi">批量删除</button></div>'
    + '<p class="bm-pairline muted small" hidden></p><div class="bm-selbar" hidden><span class="bm-seln"></span><span class="grow"></span><button class="btn" data-a="all">全选</button><button class="btn danger" data-a="del">删除</button><button class="btn" data-a="cancel">取消</button></div><div class="list"></div></div>';
  $('[data-a=import]', el).onclick = importBookmarks;
  $('[data-a=export]', el).onclick = exportBookmarks;
  $('[data-a=sync]', el).onclick = syncBookmarks;
  renderPairLine(el);
  const input = $('input', el), list = $('.list', el);
  let selecting = false;
  const sel = new Set();
  let shown = [];
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const all = bookmarks();
    for (const u of [...sel]) if (!all.some((x) => x.url === u)) sel.delete(u);
    shown = all.filter((x) => !q || (x.title + x.url).toLowerCase().includes(q));
    $('.bm-n', el).textContent = all.length ? `${all.length} 个` : '';
    $('.bm-selbar', el).hidden = !selecting;
    $('[data-a=multi]', el).hidden = selecting || !all.length;
    $('.bm-seln', el).textContent = `已选 ${sel.size} 个`;
    $('[data-a=all]', el).textContent = shown.length && shown.every((x) => sel.has(x.url)) ? '全不选' : '全选';
    $('[data-a=del]', el).textContent = sel.size ? `删除（${sel.size} 个）` : '删除';
    $('[data-a=del]', el).disabled = !sel.size;
    list.classList.toggle('selecting', selecting);
    list.innerHTML = shown.length ? '' : `<p class="muted">${all.length ? '没有找到' : '还没有书签。打开网页后点地址栏里的 ☆ 就能加入书签。'}</p>`;
    for (const x of shown) {
      const row = document.createElement('div');
      row.className = 'item bm-item' + (sel.has(x.url) ? ' sel' : '');
      row.title = x.title + '\n' + x.url;
      row.innerHTML = `<span class="ck"></span>${x.icon ? `<img class="bm-ic" src="${esc(x.icon)}" alt="" onerror="this.outerHTML=this.dataset.av" data-av="${esc(bmAvatar(x))}">` : bmAvatar(x)}`
        + `<div class="bm-text"><a data-no-tr>${esc(x.title || x.url)}</a><small data-no-tr>${esc(bmHost(x.url))}</small></div>`
        + '<button class="ib small" data-a="edit" title="改名">✎</button><button class="ib small" data-a="rm" title="删除">✕</button>';
      row.onclick = (e) => {
        const b = e.target.closest('button');
        if (selecting) { if (sel.has(x.url)) sel.delete(x.url); else sel.add(x.url); draw(); return; }
        if (b && b.dataset.a === 'edit') { editBm(x); return; }
        if (b && b.dataset.a === 'rm') { setBookmarks(bookmarks().filter((y) => y.url !== x.url)); toast('已删除书签'); return; }
        if (e.ctrlKey) makeTab(x.url, { background: true }); else navigate(x.url, active);
      };
      row.onauxclick = (e) => { if (e.button === 1 && !selecting) makeTab(x.url, { background: true }); };
      list.appendChild(row);
    }
  };
  async function editBm(x) {
    const r = await ask('修改书签', [{ key: 'title', label: '名称', value: x.title }, { key: 'url', label: '网址', value: x.url }], '保存');
    if (!r) return;
    const all = bookmarks();
    const i = all.findIndex((y) => y.url === x.url);
    if (i >= 0) { all[i] = { ...all[i], title: r.title || r.url, url: r.url || x.url }; setBookmarks(all); }
  }
  $('[data-a=multi]', el).onclick = () => { selecting = true; sel.clear(); draw(); };
  $('[data-a=cancel]', el).onclick = () => { selecting = false; sel.clear(); draw(); };
  $('[data-a=all]', el).onclick = () => { const on = shown.every((x) => sel.has(x.url)); for (const x of shown) { if (on) sel.delete(x.url); else sel.add(x.url); } draw(); };
  $('[data-a=del]', el).onclick = async () => {
    if (!sel.size) return;
    const n = sel.size;
    const c = await choose('删除书签', `删除选中的 ${n} 个书签？`, [{ id: 'ok', label: '删除', danger: true }]);
    if (!c) return;
    setBookmarks(bookmarks().filter((y) => !sel.has(y.url)));
    sel.clear(); selecting = false;
    toast(`已删除 ${n} 个书签`);
    draw();
  };
  input.oninput = draw;
  $('[data-a=add]', el).onclick = async () => {
    const r = await ask('添加书签', [{ key: 'title', label: '名称' }, { key: 'url', label: '网址', placeholder: 'https://' }], '添加');
    if (r && r.url) { const u = toUrl(r.url); setBookmarks([{ title: r.title || u, url: u }, ...bookmarks()]); }
  };
  el._redraw = draw;
  draw();
}

// ================= 新标签页 =================
function sites() { return store.get('sites', DEFAULT_SITES.map(([title, url]) => ({ title, url }))); }
function renderNtp(el, t) {
  el.innerHTML = `<div class="ntp"><img class="logo" src="assets/icon.png" alt=""><h1>DM-player</h1>
    <div class="search"><input placeholder="在${esc(SEARCH[settings.search][0])}中搜索，或输入网址"></div>
    <div class="tiles"></div>
    <div class="ntp-hint">网页里的视频会被自动检测到：点右上角的 <b>视频</b> 按钮，用 DM-player 播放或交给 DM 下载。<br>
    右键常用网站可以修改或删除 · Ctrl+T 新建标签页 · Ctrl+L 跳到地址栏 · 第一个标签页是播放器</div></div>`;
  const input = $('input', el);
  input.onkeydown = (e) => { if (e.key === 'Enter') navigate(input.value, t); };
  const box = $('.tiles', el);
  const list = sites();
  list.forEach((s, i) => {
    const a = document.createElement('a');
    a.className = 'tile';
    a.innerHTML = `<b style="background:${TILE_COLORS[i % TILE_COLORS.length]}">${esc((s.title || '?').slice(0, 1))}</b><span>${esc(s.title)}</span>`;
    a.onclick = (e) => (e.ctrlKey ? makeTab(s.url, { background: true }) : navigate(s.url, t));
    a.oncontextmenu = async (e) => {
      e.preventDefault();
      const id = await window.dmp.popupMenu([{ id: 'edit', label: '修改…' }, { id: 'del', label: '删除' }, { id: 'tab', label: '在新标签页中打开' }]);
      const all = sites();
      if (id === 'edit') {
        const r = await ask('修改快捷方式', [{ key: 'title', label: '名称', value: s.title }, { key: 'url', label: '网址', value: s.url }], '保存');
        if (r) { all[i] = { title: r.title || r.url, url: toUrl(r.url) || s.url }; store.set('sites', all); refreshSpecial(); }
      } else if (id === 'del') { all.splice(i, 1); store.set('sites', all); refreshSpecial(); }
      else if (id === 'tab') makeTab(s.url, { background: true });
    };
    box.appendChild(a);
  });
  if (list.length < 15) {
    const add = document.createElement('a');
    add.className = 'tile add';
    add.innerHTML = '<b>＋</b><span>添加快捷方式</span>';
    add.onclick = async () => {
      // 先选：手动输入网址，还是从书签里选
      const how = await window.dmp.popupMenu([{ id: 'url', label: '添加网址…' }, { id: 'bm', label: `从书签里添加…（${bookmarks().length} 个书签）`, enabled: bookmarks().length > 0 }]);
      if (how === 'bm') return pickBookmarksForSites();
      if (how !== 'url') return;
      const r = await ask('添加快捷方式', [{ key: 'title', label: '名称' }, { key: 'url', label: '网址', placeholder: 'https://' }], '添加');
      if (r && r.url) { const all = sites(); all.push({ title: r.title || r.url, url: toUrl(r.url) }); store.set('sites', all); refreshSpecial(); }
    };
    box.appendChild(add);
  }
}

/** 导入书签：从电脑上的 Chrome / Edge，或者浏览器导出的书签文件（.html） */
/** 书签 → Chrome 的书签文件格式（Netscape Bookmark File），Chrome、Edge、Firefox 和安卓 DM 都能导入 */
function bookmarksHtml(list) {
  const h = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const now = Math.floor(Date.now() / 1000);
  return '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<!-- This is an automatically generated file. -->\n'
    + '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n'
    + `    <DT><H3 ADD_DATE="${now}">DM 书签</H3>\n    <DL><p>\n`
    + list.map((x) => `        <DT><A HREF="${h(x.url)}" ADD_DATE="${now}">${h(x.title || x.url)}</A>\n`).join('')
    + '    </DL><p>\n</DL><p>\n';
}
async function exportBookmarks() {
  const b = bookmarks();
  if (!b.length) return toast('还没有书签');
  const d = new Date(), p2 = (n) => String(n).padStart(2, '0');
  const file = await window.dmp.exportBookmarks(bookmarksHtml(b), `DM书签-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}.html`);
  if (file) toast(`已导出 ${b.length} 个书签：${file}`, 4000);
}
async function importBookmarks(pick) {
  const src = await window.dmp.bmSources();
  const items = src.map((x, i) => ({ id: 'b' + i, label: `从 ${x.browser}${x.profile === 'Default' ? '' : '（' + x.profile + '）'} 导入（${x.count} 个书签）` }));
  items.push({ type: 'separator' }, { id: 'html', label: '从书签文件导入（.html，浏览器“导出书签”得到的）…' });
  const id = typeof pick === 'string' ? pick : await window.dmp.popupMenu(items);
  if (!id) return;
  let list;
  if (id === 'html') {
    list = await window.dmp.bmReadHtml();
    if (!list) return;
    if (list.error) return toast('读不了这个文件：' + list.error);
  } else list = await window.dmp.bmRead(src[Number(id.slice(1))].file);
  const have = new Set(bookmarks().map((b) => b.url));
  const fresh = [];
  for (const b of list) if (!have.has(b.url)) { have.add(b.url); fresh.push({ title: b.title, url: b.url }); }
  if (!fresh.length) return toast(list.length ? `${list.length} 个书签都已经有了` : '没有找到书签');
  setBookmarks([...bookmarks(), ...fresh]);
  toast(`已导入 ${fresh.length} 个书签${list.length > fresh.length ? `（${list.length - fresh.length} 个已经有了，跳过）` : ''}`, 3500);
}

/** 从书签里选几个加到新标签页的快捷方式（已经有的标出来） */
function pickBookmarksForSites() {
  const bms = bookmarks();
  const have = new Set(sites().map((s) => s.url));
  let box = $('#extImport');
  if (!box) { box = document.createElement('div'); box.id = 'extImport'; document.body.appendChild(box); }
  box.innerHTML = `<div class="upd-card"><h3 style="margin:0 0 4px">从书签里添加快捷方式</h3><div class="muted small">勾选要放到新标签页上的网站（最多 15 个快捷方式）</div>
    <div class="imp-list">${bms.map((b, i) => `<label class="imp-row"><input type="checkbox" data-i="${i}" ${have.has(b.url) ? 'disabled checked' : ''}><img src="https://${esc((() => { try { return new URL(b.url).hostname; } catch (_) { return ''; } })())}/favicon.ico" alt="" onerror="this.style.visibility='hidden'"><div class="dd-main"><div class="dd-t">${esc(b.title || b.url)}</div><div class="dd-u">${have.has(b.url) ? '已在快捷方式里' : esc(b.url)}</div></div></label>`).join('')}</div>
    <div class="actions"><button class="btn" data-a="cancel">取消</button><button class="btn primary" data-a="ok">添加</button></div></div>`;
  box.hidden = false;
  $('[data-a=cancel]', box).onclick = () => { box.hidden = true; };
  $('[data-a=ok]', box).onclick = () => {
    const all = sites();
    let n = 0;
    for (const i of $$('input:checked:not(:disabled)', box)) {
      const b = bms[Number(i.dataset.i)];
      if (all.length >= 15) break;
      all.push({ title: (b.title || b.url).replace(/\s*[-_|–—]\s*[^-_|–—]*$/, '').slice(0, 20) || b.url, url: b.url });
      n++;
    }
    box.hidden = true;
    if (!n) return;
    store.set('sites', all);
    refreshSpecial();
    toast(`已添加 ${n} 个快捷方式`);
  };
}

// ================= 设置页 =================
function renderSettings(el) {
  const sel = (key, opts) => `<select data-k="${key}">${opts.map(([v, n]) => `<option value="${v}"${String(settings[key]) === String(v) ? ' selected' : ''}>${n}</option>`).join('')}</select>`;
  const sw = (key) => `<label class="switch"><input type="checkbox" data-k="${key}"${settings[key] ? ' checked' : ''}><i></i></label>`;
  const row = (l, s, c) => `<div class="set-row"><div class="l">${l}${s ? `<small>${s}</small>` : ''}</div>${c}</div>`;
  el.innerHTML = `<div class="listpage"><h2>设置</h2>
  <div class="set-group"><h3>主题与外观</h3>
    ${row('<span data-no-tr>语言 / Language / 언어</span>', '', `<select id="setLang"><option value="auto">自动（跟随系统）</option><option value="zh" data-no-tr>中文</option><option value="en" data-no-tr>English</option><option value="ko" data-no-tr>한국어</option></select>`)}
    ${row('界面风格', '经典：仿 Chrome 的灰白色；清新：灰绿底色、大圆角、半透明卡片', sel('theme', [['classic', '经典'], ['soft', '清新']]))}
  </div>
  <div class="set-group"><h3>播放器</h3>
    ${row('记住播放位置', '下次打开同一个视频，从上次看到的地方继续', sw('resume'))}
    ${row('自动播放下一个', '播完自动播放列表里的下一个', sw('autoNext'))}
    ${row('打开一个文件时自动加入同文件夹的视频', '方便连续看剧集', sw('autoFolder'))}
    ${row('DM 下载好的视频、音频自动加入播放列表', 'DM（Download Manager）下载完成后自动加进来，不会自动播放', sw('autoFromDM'))}
    ${row('自动加载同名字幕', '视频旁边有同名的 .srt / .ass / .vtt 字幕时自动加载', sw('autoSub'))}
    ${row('进度条悬停时显示画面预览', '', sw('showThumb'))}
    ${row('播放音乐时显示频谱动画', '', sw('viz'))}
    ${row('快进 / 快退一次的秒数', '方向键 ← →', sel('seekStep', [[3, '3 秒'], [5, '5 秒'], [10, '10 秒'], [15, '15 秒'], [30, '30 秒']]))}
    ${row('按住 → 键时的快进速度', '松开恢复原来的速度', sel('holdSpeed', [[1.5, '1.5 倍'], [2, '2 倍'], [3, '3 倍'], [4, '4 倍']]))}
  </div>
  <div class="set-group"><h3>浏览器</h3>
    ${row('搜索引擎', '在地址栏输入文字时用它搜索', sel('search', Object.entries(SEARCH).map(([k, v]) => [k, v[0]])))}
    ${row('窗口变窄时网页按比例缩小', '网页比窗口宽时自动缩小到刚好放得下，不用左右拖；手动缩放（Ctrl + / -）后不再自动调整', sw('fitWidth'))}
    ${row('主页', '点工具栏的主页按钮时打开', sel('home', [['ntp', '新标签页'], ['url', '自定义网址']]))}
    ${row('自定义主页网址', '', `<input type="text" data-k="homeUrl" value="${esc(settings.homeUrl)}" placeholder="https://" style="width:260px">`)}
    ${row('显示书签栏', '', sw('showBookmarksBar'))}
    ${row('网页里的视频右上角显示下载图标', '点一下只下载这一个视频（和安卓 DM 一样）', sw('dlIcon'))}
    ${row('文件名过滤词', '下载时用网页标题起名，去掉这些字，可以自己添加（和安卓 DM 一样）：<span class="tjunk" data-no-tr></span>', '<button class="btn" data-act="tjadd">添加…</button> <button class="btn" data-act="tjunk">修改…</button>')}
    ${row('屏蔽广告', '拦截广告、弹窗广告和跟踪统计，隐藏广告位', sw('adblock'))}
    ${row('下载交给 DM', '在网页里点下载时交给 DM 多线程下载（DM 没开会自动打开）；关闭则由 DM-player 自己保存', sw('sendToDM'))}
    ${row('视频、音频保存位置', '<span class="dldir"></span>', '<button class="btn" data-act="dldir">更改…</button>')}
  </div>
  <div class="set-group"><h3>后台运行</h3>
    ${row('关窗口时缩到右下角，在后台运行', '手机书签可以随时和电脑同步；右下角图标右键“退出 DM-player”才会真正退出', '<label class="switch"><input type="checkbox" data-bg="closeToTray"><i></i></label>')}
    ${row('开机自动在后台启动', '开机后只在右下角，不弹窗口；配对过的手机随时能同步书签', '<label class="switch"><input type="checkbox" data-bg="autoStart"><i></i></label>')}
    ${row('退出 DM-player', '', '<button class="btn" data-act="quit">退出</button>')}
  </div>
  <div class="set-group"><h3>隐私和安全</h3>
    ${row('清除浏览数据', 'Cookie、缓存、历史记录', '<button class="btn" data-act="clear">清除…</button>')}
    ${row('不屏蔽广告的网站', (settings.adAllow || []).join('、') || '没有', '<button class="btn" data-act="allow">管理…</button>')}
  </div>
  <p class="muted" style="text-align:center;margin:18px 0 0;font-size:12px">版本、检查更新和上传日志在窗口右上角的“关于”里（最小化按钮左边）</p></div>`;
  // 语言：存在主进程里，换了以后整个窗口重新打开页面
  { const r = window.dmp.i18n ? window.dmp.i18n() : null; const s = $('#setLang', el); s.value = (r && r.setting) || 'auto'; s.onchange = () => window.dmp.setLang(s.value); }
  $$('[data-k]', el).forEach((i) => {
    i.onchange = () => {
      const k = i.dataset.k;
      let v = i.type === 'checkbox' ? i.checked : i.value;
      if (typeof DEFAULTS_NUM[k] === 'number') v = Number(v);
      saveSettings({ [k]: v });
      if (k === 'showBookmarksBar') renderBookmarksBar();
      if (k === 'theme') applyTheme();
      updateBar();
    };
  });
  $('[data-act=clear]', el).onclick = clearData;
  // 后台运行（存在主进程里）
  window.dmp.bgGet().then((bg) => {
    $$('[data-bg]', el).forEach((i) => {
      i.checked = !!bg[i.dataset.bg];
      i.onchange = async () => { await window.dmp.bgSet({ [i.dataset.bg]: i.checked }); toast('已保存'); };
    });
  });
  $('[data-act=quit]', el).onclick = () => window.dmp.appQuit();
  // 文件名去掉的字（titleclean.js）：空着就用默认的
  // 一个词都没有（刚装好时）显示“无过滤词”
  const showJunk = () => { const ws = TitleClean.words(settings.titleJunk), sp = $('.tjunk', el); sp.toggleAttribute('data-no-tr', ws.length > 0); sp.textContent = ws.length ? ws.join('、') : '无过滤词'; };
  showJunk();
  $('[data-act=tjunk]', el).onclick = async () => {
    const r = await choose('文件名过滤词', '用网页标题给下载的视频起名时，去掉这些字。标题后面用 | - _ 隔开的一段里有这些字的，整段去掉（例如“| 某某短剧”）。词和词之间用逗号隔开，例如：原创，在线',
      [{ id: 'reset', label: '恢复默认' }, { id: 'ok', label: '保存', primary: true }], [{ key: 'w', label: '', value: TitleClean.words(settings.titleJunk).join('，') }]);
    if (!r) return;
    const v = r.id === 'reset' ? '' : (r.values.w || '').trim();
    saveSettings({ titleJunk: v });
    TitleClean.setWords(v);
    showJunk();
    toast(r.id === 'reset' ? '已恢复默认' : '已保存');
  };
  // 添加一个过滤词：只输一个词，加到最后
  $('[data-act=tjadd]', el).onclick = async () => {
    const r = await ask('添加文件名过滤词', [{ key: 'w', label: '要去掉的字，用逗号隔开，例如 原创，在线', value: '' }], '添加');
    if (!r || !(r.w || '').trim()) return;
    // 一次可以加好几个：原创，在线（中文逗号、英文逗号、顿号都行）
    const cur = TitleClean.words(settings.titleJunk);
    const add = TitleClean.words(r.w).filter((w) => !cur.includes(w));
    if (!add.length) { toast('已经有了：' + TitleClean.words(r.w).join('、')); return; }
    const v = [...cur, ...add].join('，');
    saveSettings({ titleJunk: v });
    TitleClean.setWords(v);
    showJunk();
    toast('已添加：' + add.join('、'));
  };
  const showDir = async () => { $('.dldir', el).textContent = settings.downloadDir || await window.dmp.defaultDlDir(); };
  showDir();
  $('[data-act=dldir]', el).onclick = async () => { const d = await window.dmp.pickDir(); if (d) { saveSettings({ downloadDir: d }); showDir(); } };
  $('[data-act=allow]', el).onclick = async () => {
    const r = await ask('不屏蔽广告的网站', [{ key: 'list', label: '每个网站之间用逗号分开，例如 example.com', value: (settings.adAllow || []).join(', ') }], '保存');
    if (r) { saveSettings({ adAllow: r.list.split(/[,，\s]+/).filter(Boolean) }); render(active); }
  };
}
const DEFAULTS_NUM = { seekStep: 5, holdSpeed: 2 };

async function clearData() {
  const id = await window.dmp.popupMenu([
    { id: 'history', label: '清除历史记录' },
    { id: 'cache', label: '清除缓存的图片和文件' },
    { id: 'all', label: '清除 Cookie 和网站数据（网站登录会退出）' },
  ]);
  if (id === 'history') { store.set('history', []); refreshSpecial(); toast('已清除历史记录'); }
  else if (id === 'cache') { await window.dmp.clearBrowserData('cache'); toast('已清除缓存'); }
  else if (id === 'all' && await confirmBox('清除所有 Cookie 和网站数据？网站登录会退出。', '清除')) { await window.dmp.clearBrowserData('all'); toast('已清除 Cookie 和网站数据'); }
}

// ================= 视频检测 =================
window.dmp.onSniffed((s) => {
  if (window.__epSniff && window.__epSniff(s)) return; // 全集下载在后台打开的网页
  const t = tabs.find((x) => x.wcId === s.wcId);
  if (!t) return;
  // seenAll：这个网页加载过的全部（清除后也留着，“清除重新检测”从里面挑正在播放的）
  if (!t.seenAll) t.seenAll = [];
  if (!t.seenAll.some((x) => x.url === s.url)) { t.seenAll.push(s); if (t.seenAll.length > 200) t.seenAll.shift(); }
  if (t.sniffed.some((x) => x.url === s.url)) return;
  t.sniffed.push(s);
  if (t.sniffed.length > 60) t.sniffed.shift();
  if (t === active) updateSniff();
});
function updateSniff() {
  const n = active && isWeb(active) ? active.sniffed.length : 0;
  // 连续剧网页（网页上列着选集）：按钮写“全集下载”，其他网页写“视频”
  $('#sniffLabel').textContent = n && active.isSeries ? '全集下载' : '视频';
  if (n && active && !active.serChecked && window.__dmpSeriesCheck) window.__dmpSeriesCheck(active);
  $('#sniffCount').textContent = n ? String(n) : '';
  $('#btnSniff').classList.toggle('has', n > 0);
}
// 点“视频”按钮：见 panels.js 的下拉面板
function playSniffed(s, title) {
  const pt = tabs.find((x) => x.pinned);
  activate(pt);
  player.playUrl({ url: s.url, referer: s.referer, title: title + (/m3u8|mpegurl/i.test(s.url + s.type) ? '' : '') });
}
window.dmp.onPlayUrl((o) => { activate(tabs.find((x) => x.pinned)); player.playUrl(o); });

// ================= 广告拦截按钮 =================
async function updateShield() {
  const b = $('#btnShield');
  const host = isWeb(active) ? (() => { try { return new URL(active.url).hostname; } catch (_) { return ''; } })() : '';
  const allowed = host && (settings.adAllow || []).some((h) => host === h || host.endsWith('.' + h));
  b.classList.toggle('off', !settings.adblock || allowed);
  const n = active && active.wcId ? await window.dmp.blockedCount(active.wcId) : 0;
  $('#shieldCount').textContent = n ? (n > 99 ? '99+' : String(n)) : '';
  b.title = !settings.adblock ? '广告拦截已关闭' : allowed ? '这个网站不屏蔽广告' : `广告拦截已开启${n ? `：本页已拦截 ${n} 个` : ''}`;
}
setInterval(updateShield, 2000);
$('#btnShield').onclick = async () => {
  const host = isWeb(active) ? new URL(active.url).hostname : '';
  const allowed = host && (settings.adAllow || []).includes(host);
  const id = await window.dmp.popupMenu([
    { id: 'toggle', label: '屏蔽广告', checked: settings.adblock },
    { id: 'site', label: allowed ? `在 ${host} 恢复屏蔽广告` : `${host || '这个网站'} 不屏蔽广告`, enabled: !!host && settings.adblock },
  ]);
  if (id === 'toggle') saveSettings({ adblock: !settings.adblock });
  else if (id === 'site') saveSettings({ adAllow: allowed ? settings.adAllow.filter((h) => h !== host) : [...(settings.adAllow || []), host] });
  else return;
  if (active.wv) active.wv.reload();
  updateShield();
};

// ================= ⋮ 菜单里的“书签”：下拉列表选书签 =================
let bmdSel = 0;
function bmdItems() {
  const q = $('#bmdSearch').value.trim().toLowerCase();
  return bookmarks().filter((x) => !q || (x.title || '').toLowerCase().includes(q) || (x.url || '').toLowerCase().includes(q));
}
function renderBmDrop() {
  const list = bmdItems();
  const box = $('#bmdList');
  if (bmdSel >= list.length) bmdSel = Math.max(0, list.length - 1);
  box.innerHTML = list.length ? '' : `<div class="bmd-empty">${bookmarks().length ? '没有找到' : '还没有书签：点地址栏里的 ☆ 就能加入书签'}</div>`;
  list.forEach((x, i) => {
    const d = document.createElement('div');
    d.className = 'bmd-item' + (i === bmdSel ? ' sel' : '');
    d.title = x.title + '\n' + x.url;
    let host = x.url;
    try { host = new URL(x.url).host; } catch (_) { /* 不是正常网址就原样显示 */ }
    const letter = esc(((x.title || host || '?').trim()[0] || '?').toUpperCase());
    d.innerHTML = `${x.icon ? `<img src="${esc(x.icon)}" alt="" onerror="this.style.visibility='hidden'">` : `<span class="bmd-dot">${letter}</span>`}`
      + `<div class="bmd-text"><span class="bmd-name" data-no-tr>${esc(x.title || host)}</span><span class="bmd-url" data-no-tr>${esc(host)}</span></div>`;
    d.onclick = (e) => { closeBmDrop(); if (e.ctrlKey) makeTab(x.url, { background: true }); else navigate(x.url, active.pinned ? null : active); };
    d.onauxclick = (e) => { if (e.button === 1) { makeTab(x.url, { background: true }); } };
    d.oncontextmenu = (e) => { e.preventDefault(); closeBmDrop(); bookmarkMenu(x); };
    box.appendChild(d);
  });
}
function openBmDrop() {
  $('#bmdSearch').value = '';
  bmdSel = 0;
  renderBmDrop();
  $('#bmDrop').hidden = false;
  setTimeout(() => $('#bmdSearch').focus(), 0);
}
function closeBmDrop() { $('#bmDrop').hidden = true; }
$('#bmdSearch').oninput = () => { bmdSel = 0; renderBmDrop(); };
$('#bmdSearch').onkeydown = (e) => {
  const list = bmdItems();
  if (e.key === 'Escape') closeBmDrop();
  else if (e.key === 'ArrowDown') { bmdSel = Math.min(list.length - 1, bmdSel + 1); renderBmDrop(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { bmdSel = Math.max(0, bmdSel - 1); renderBmDrop(); e.preventDefault(); }
  else if (e.key === 'Enter' && list[bmdSel]) { closeBmDrop(); navigate(list[bmdSel].url, active.pinned ? null : active); }
};
$('#bmdClose').onclick = closeBmDrop;
$('#bmdManage').onclick = () => { closeBmDrop(); openSpecial(BOOKMARKS); };
$('#bmdAdd').onclick = () => {
  if (!isWeb(active) || !active.url) { toast('先打开一个网页'); return; }
  const b = bookmarks();
  if (b.some((y) => y.url === active.url)) { toast('已经在书签里了'); return; }
  b.unshift({ title: active.title || active.url, url: active.url, icon: active.favicon });
  setBookmarks(b);
  toast('已加入书签');
  renderBmDrop();
};
// 点面板外面关闭
document.addEventListener('mousedown', (e) => { if (!$('#bmDrop').hidden && !e.target.closest('#bmDrop')) closeBmDrop(); }, true);

// ================= 菜单 =================
$('#btnMenu').onclick = async () => {
  const web = isWeb(active) && active.wv;
  const id = await window.dmp.popupMenu([
    { id: 'new', label: '新建标签页（Ctrl+T）' },
    { id: 'player', label: 'DM 播放器' },
    { id: 'open', label: '打开视频文件…（Ctrl+O）' },
    { type: 'separator' },
    { id: 'history', label: '历史记录（Ctrl+H）' },
    { id: 'bmlist', label: '★ 书签…' },
    { id: 'bookmarks', label: '书签管理器（Ctrl+Shift+O）' },
    { id: 'bar', label: '显示书签栏（Ctrl+Shift+B）', checked: settings.showBookmarksBar },
    { id: 'dm', label: '打开 DM 下载器（Ctrl+J）' },
    { id: 'ext', label: '扩展程序（chrome://extensions）' },
    { type: 'separator' },
    { id: 'zoom', label: `缩放（${Math.round((active.zoom || 1) * 100)}%）`, enabled: !!web, submenu: [{ id: 'zin', label: '放大（Ctrl +）' }, { id: 'zout', label: '缩小（Ctrl -）' }, { id: 'z0', label: '重置（Ctrl 0）' }] },
    { id: 'find', label: '查找…（Ctrl+F）', enabled: !!web },
    { id: 'print', label: '打印…', enabled: !!web },
    { id: 'full', label: '全屏（F11）' },
    { id: 'dev', label: '开发者工具（F12）', enabled: !!web },
    { type: 'separator' },
    { id: 'settings', label: '设置' },
    { id: 'clear', label: '清除浏览数据…' },
  ]);
  if (!id) return;
  const act = {
    new: () => makeTab(NTP), player: () => activate(tabs.find((x) => x.pinned)), open: () => { activate(tabs.find((x) => x.pinned)); window.dmp.openDialog('files').then((r) => r.length && player.addItems(r, true)); },
    history: () => openSpecial(HISTORY), bmlist: openBmDrop, bookmarks: () => openSpecial(BOOKMARKS), bar: () => { saveSettings({ showBookmarksBar: !settings.showBookmarksBar }); renderBookmarksBar(); },
    dm: openDM, ext: () => openSpecial(EXTENSIONS), zin: () => zoom(1), zout: () => zoom(-1), z0: () => zoom(0), find: openFind,
    print: () => active.wv.print(), full: () => window.dmp.toggleFullscreen(), dev: () => active.wv.openDevTools(), settings: () => openSpecial(SETTINGS), clear: clearData,
  }[id];
  if (act) act();
};
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
/**
 * 窗口比网页窄时，网页按比例缩小到刚好放得下（不用左右拖）；窗口变宽时恢复。
 * 手动缩放过（Ctrl + / -）的标签页不自动调整。设置里可以关掉。
 */
async function fitWidth(t) {
  if (!t || !t.wv || t.manualZoom || !settings.fitWidth || !isWeb(t)) return;
  try {
    const w = t.wv.clientWidth || $('#content').clientWidth; // 网页刚开始加载时网页框量出来是 0，用外面的区域
    if (!w) return;
    const z = t.zoom || 1;
    const sw = await t.wv.executeJavaScript('Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0)', true);
    const need = sw * z; // 网页实际需要的宽度（屏幕像素）
    let nz = need > w + 8 ? Math.max(0.5, Math.floor(w / sw * 100) / 100) : 1; // 网页宽度是 CSS 像素，和缩放无关
    // 页面在缩小后可能按新宽度重新排版，宽度会变：只有确实放不下才缩小，放得下就回到 100%
    if (nz >= 0.98) nz = 1;
    if (Math.abs(nz - z) < 0.02) return;
    t.zoom = nz;
    t.wv.setZoomFactor(nz);
    if (t === active) updateBar();
  } catch (_) { /* 页面还没好 */ }
}
/** 网页排版要一点时间：加载完后隔几次再量（图片、字体加载后宽度会变） */
function scheduleFit(t) { for (const ms of [200, 800, 2000, 4000]) setTimeout(() => fitWidth(t), ms); }
// 当前标签每 2 秒再量一次：网页后来才变宽（图片、广告位加载完）也能跟上
setInterval(() => { if (active && active.wv && !active.manualZoom && settings.fitWidth && !document.hidden) fitWidth(active); }, 2000);
let fitTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => {
    for (const t of tabs) if (t.wv && !t.manualZoom && t.zoom !== 1) { t.zoom = 1; t.wv.setZoomFactor(1); } // 先回到 100% 再量
    setTimeout(() => { for (const t of tabs) fitWidth(t); }, 300);
  }, 250);
});

function zoom(d) {
  const t = active;
  if (!t || !t.wv) return;
  t.manualZoom = d !== 0; // 手动缩放后不再自动调整；Ctrl+0 恢复自动
  let i = ZOOMS.indexOf(t.zoom);
  if (i < 0) i = 7;
  t.zoom = d === 0 ? 1 : ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + d))];
  t.wv.setZoomFactor(t.zoom);
  updateBar();
}

// ================= 网页内查找 =================
function openFind() {
  if (!active || !active.wv) return;
  $('#findBar').hidden = false;
  $('#findInput').focus();
  $('#findInput').select();
}
function closeFind() {
  if ($('#findBar').hidden) return;
  $('#findBar').hidden = true;
  for (const t of tabs) if (t.wv) { try { t.wv.stopFindInPage('clearSelection'); } catch (_) { /* ignore */ } }
}
$('#findInput').oninput = () => { const q = $('#findInput').value; if (q) active.wv.findInPage(q); else { active.wv.stopFindInPage('clearSelection'); $('#findCount').textContent = ''; } };
$('#findInput').onkeydown = (e) => {
  if (e.key === 'Enter' && $('#findInput').value) active.wv.findInPage($('#findInput').value, { forward: !e.shiftKey, findNext: true });
  if (e.key === 'Escape') closeFind();
};
$('#findNext').onclick = () => $('#findInput').value && active.wv.findInPage($('#findInput').value, { findNext: true });
$('#findPrev').onclick = () => $('#findInput').value && active.wv.findInPage($('#findInput').value, { forward: false, findNext: true });
$('#findClose').onclick = closeFind;

// ================= 快捷键 =================
function shortcut(combo) {
  const t = active;
  const map = {
    'ctrl+t': () => makeTab(NTP), 'ctrl+n': () => makeTab(NTP), 'ctrl+w': () => (t.pinned ? null : closeTab(t)), 'ctrl+shift+t': reopen,
    'ctrl+l': () => { addr.focus(); addr.select(); }, f6: () => { addr.focus(); addr.select(); }, 'ctrl+f': openFind,
    'ctrl+r': () => t.wv && t.wv.reload(), f5: () => t.wv && t.wv.reload(), 'ctrl+f5': () => t.wv && t.wv.reloadIgnoringCache(),
    f12: () => t.wv && (t.wv.isDevToolsOpened() ? t.wv.closeDevTools() : t.wv.openDevTools()),
    'ctrl+tab': () => activate(tabs[(tabs.indexOf(t) + 1) % tabs.length]), 'ctrl+shift+tab': () => activate(tabs[(tabs.indexOf(t) - 1 + tabs.length) % tabs.length]),
    'alt+arrowleft': () => t.wv && t.wv.canGoBack() && t.wv.goBack(), 'alt+arrowright': () => t.wv && t.wv.canGoForward() && t.wv.goForward(),
    'ctrl+h': () => openSpecial(HISTORY), 'ctrl+shift+o': () => openSpecial(BOOKMARKS), 'ctrl+d': toggleStar, 'ctrl+shift+b': () => { saveSettings({ showBookmarksBar: !settings.showBookmarksBar }); renderBookmarksBar(); },
    'ctrl+=': () => zoom(1), 'ctrl++': () => zoom(1), 'ctrl+shift++': () => zoom(1), 'ctrl+-': () => zoom(-1), 'ctrl+0': () => zoom(0),
    f11: () => window.dmp.toggleFullscreen(), 'ctrl+j': openDM, 'alt+home': goHome,
    escape: () => { if (!$('#findBar').hidden) closeFind(); else if (t.loading && t.wv) t.wv.stop(); },
  };
  if (/^ctrl\+[1-9]$/.test(combo)) { const n = Number(combo.slice(5)); activate(n === 9 ? tabs[tabs.length - 1] : tabs[n - 1] || t); return true; }
  if (map[combo]) { map[combo](); return true; }
  return false;
}
window.dmp.onShortcut(shortcut);
window.dmp.onToast((m) => toast(m));
window.dmp.onSearch((q) => makeTab(toUrl(q), { index: tabs.indexOf(active) + 1 }));
window.dmp.onOpenTab((url, how) => makeTab(url, { index: tabs.indexOf(active) + 1, background: how === 'background' }));
// DM 下载好的视频、音频：自动加入播放列表（设置里可以关掉）
window.dmp.onFromDM((items) => {
  if (settings.autoFromDM === false) return;
  const n = player.addFromDM(items);
  if (n) toast(n === 1 ? `DM 下载好的“${items[items.length - 1].name}”已加入播放列表` : `DM 下载好的 ${n} 个视频、音频已加入播放列表`, 3500);
});
window.dmp.onOpenFiles((files) => { activate(tabs.find((x) => x.pinned)); player.openFiles(files); });

document.addEventListener('keydown', (e) => {
  const typing = e.target.closest('input, textarea, select, [contenteditable]');
  const k = e.key.toLowerCase();
  const combo = (e.ctrlKey || e.metaKey ? 'ctrl+' : '') + (e.shiftKey ? 'shift+' : '') + (e.altKey ? 'alt+' : '') + k;
  // 播放器标签页：先交给播放器（空格暂停、方向键快进等）
  if (active && active.pinned && !typing && $('#modal').hidden && player.onKey(e)) return;
  if (!typing || /^(ctrl\+|f\d|alt\+)/.test(combo)) { if (shortcut(combo)) e.preventDefault(); }
});
document.addEventListener('keyup', (e) => {
  const typing = e.target.closest('input, textarea, select');
  if (active && active.pinned && !typing) player.onKeyUp(e);
});

// ================= 启动 =================
makeTab(PLAYER, { pinned: true });
renderBookmarksBar();
updateBar();
