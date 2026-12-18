'use strict';

const api = window.idw;
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

let tasks = [];
let trash = []; // 已删除的任务
const inTrash = () => filter === 'trash';
let settings = {};
let filter = 'all';
let query = '';
const selected = new Set();
let anchorId = null;
const rows = new Map();

const STATE_TEXT = { queued: '排队中', downloading: '下载中', paused: '已暂停', done: '已完成', error: '出错', deleted: '已删除' };
const CATS = {
  video: 'mp4 mkv avi mov wmv flv webm m4v ts rmvb 3gp',
  audio: 'mp3 flac wav aac m4a ogg wma ape opus',
  archive: 'zip rar 7z tar gz bz2 xz tgz iso cab',
  program: 'exe msi apk dmg pkg deb rpm appimage bat',
  document: 'pdf doc docx xls xlsx ppt pptx txt epub csv md',
  image: 'jpg jpeg png gif webp bmp svg tif tiff',
};
const extOf = (name) => (/\.([a-z0-9]{1,8})$/i.exec(name || '') || [, ''])[1].toLowerCase();
const catOf = (name) => {
  const e = extOf(name);
  for (const [k, v] of Object.entries(CATS)) if (v.split(' ').includes(e)) return k;
  return '';
};

function fmtBytes(n) {
  if (!(n >= 0)) return '未知';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i === 0 ? n : n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2)) + ' ' + u[i];
}
function fmtEta(s) {
  if (!(s >= 0) || !isFinite(s)) return '';
  s = Math.round(s);
  if (s < 60) return `${s} 秒`;
  if (s < 3600) return `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
  if (s < 86400) return `${Math.floor(s / 3600)} 时 ${Math.floor((s % 3600) / 60)} 分`;
  return `${Math.floor(s / 86400)} 天以上`;
}
function fmtDuration(s) {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const p = (x) => String(x).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`;
}
function fmtDate(ms) {
  const d = new Date(ms);
  const p = (x) => String(x).padStart(2, '0');
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return `今天 ${p(d.getHours())}:${p(d.getMinutes())}`;
  return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function matches(t) {
  if (query && !t.filename.toLowerCase().includes(query)) return false;
  if (filter === 'all' || filter === 'trash') return true;
  if (filter === 'active') return t.state === 'downloading' || t.state === 'queued';
  if (filter === 'unfinished') return t.state !== 'done';
  if (filter === 'done') return t.state === 'done';
  if (filter.startsWith('cat:')) return catOf(t.filename) === filter.slice(4);
  return true;
}

// ---------- 列表渲染（按 id 复用行，避免闪烁） ----------
function makeRow(t) {
  const tr = document.createElement('tr');
  tr.dataset.id = t.id;
  tr.innerHTML = `
    <td><div class="fname"><span class="ext"></span><span class="nm"></span></div></td>
    <td class="num sz"></td>
    <td><div class="bar"><i></i><em></em></div></td>
    <td class="num sp"></td>
    <td class="num eta"></td>
    <td><span class="st"></span></td>
    <td class="num muted dt"></td>`;
  return tr;
}

function updateRow(tr, t) {
  const pct =
    t.state === 'done' ? 100
    : t.kind === 'hls' && t.hls && t.hls.total ? (t.hls.done / t.hls.total) * 100
    : t.size > 0 ? Math.min(100, (t.downloaded / t.size) * 100) : 0;
  tr.className = t.state + (selected.has(t.id) ? ' sel' : '');
  const ext = extOf(t.filename);
  const extEl = tr.querySelector('.ext');
  extEl.textContent = ext.slice(0, 4) || '?';
  extEl.className = 'ext ' + catOf(t.filename);
  const nm = tr.querySelector('.nm');
  nm.textContent = t.filename;
  tr.title = t.state === 'error' ? `出错：${t.error}` : t.filename;
  tr.querySelector('.sz').textContent = t.sizeEstimated ? (t.size > 0 ? '约 ' + fmtBytes(t.size) : '视频流') : fmtBytes(t.size);
  tr.querySelector('.bar i').style.width = pct.toFixed(1) + '%';
  tr.querySelector('.bar em').textContent =
    t.size > 0 || (t.kind === 'hls' && t.hls) ? pct.toFixed(1) + '%' : t.downloaded > 0 ? fmtBytes(t.downloaded) : '';
  tr.querySelector('.sp').textContent = t.state === 'downloading' ? fmtBytes(t.speed) + '/s' : '';
  tr.querySelector('.eta').textContent = t.state === 'downloading' ? fmtEta(t.eta) : '';
  const st = tr.querySelector('.st');
  st.textContent = STATE_TEXT[t.state] || t.state;
  st.className = 'st ' + t.state;
  tr.querySelector('.dt').textContent = fmtDate(t.state === 'deleted' ? t.deletedAt : t.createdAt);
  if (t.state === 'deleted') {
    tr.title = `${t.filename}\n删除于 ${fmtDate(t.deletedAt)} · 点“重新下载”可以重新下载`;
    tr.querySelector('.bar i').style.width = '0%';
    tr.querySelector('.bar em').textContent = '';
  }
}

function render() {
  const tbody = $('#list tbody');
  const src = inTrash() ? trash : tasks;
  const visible = src.filter(matches);
  const ids = new Set(visible.map((t) => t.id));
  for (const [id, tr] of rows) if (!ids.has(id)) { tr.remove(); rows.delete(id); }
  let prev = null;
  for (const t of visible) {
    let tr = rows.get(t.id);
    if (!tr) { tr = makeRow(t); rows.set(t.id, tr); }
    updateRow(tr, t);
    const expected = prev ? prev.nextSibling : tbody.firstChild;
    if (expected !== tr) tbody.insertBefore(tr, expected);
    prev = tr;
  }
  for (const id of [...selected]) if (!src.some((t) => t.id === id)) selected.delete(id);
  $('#empty').classList.toggle('show', visible.length === 0);

  const count = (f) => tasks.filter(f).length;
  $('#cnt-all').textContent = tasks.length;
  $('#cnt-active').textContent = count((t) => t.state === 'downloading' || t.state === 'queued');
  $('#cnt-unfinished').textContent = count((t) => t.state !== 'done');
  $('#cnt-done').textContent = count((t) => t.state === 'done');
  $('#cnt-trash').textContent = trash.length;
  const ep = $('#empty').querySelectorAll('p');
  ep[0].textContent = inTrash() ? '“已删除”是空的' : '还没有下载任务';
  ep[1].textContent = inTrash() ? '删除的任务会放到这里，可以重新下载；在这里再删除就永久删除' : '点击“新建任务”，或复制一个下载链接，或在浏览器里点下载';
  for (const c of ['video', 'audio', 'archive', 'program', 'document']) $('#cnt-' + c).textContent = count((t) => catOf(t.filename) === c);

  const downloading = tasks.filter((t) => t.state === 'downloading');
  $('#sbActive').textContent = `${downloading.length} 个任务进行中`;
  $('#sbSpeed').textContent = '↓ ' + fmtBytes(downloading.reduce((a, t) => a + t.speed, 0)) + '/s';
  document.title = downloading.length
    ? `Download Manager · ${fmtBytes(downloading.reduce((a, t) => a + t.speed, 0))}/s`
    : 'Download Manager';
  updateToolbar();
  renderDetail();
}

function selectedTasks() {
  return (inTrash() ? trash : tasks).filter((t) => selected.has(t.id));
}

function updateToolbar() {
  const sel = selectedTasks();
  // 在“已删除”里：开始 → 重新下载，删除 → 永久删除，清除已完成 → 清空已删除
  const tr = inTrash();
  $('#btnStart span').textContent = tr ? '重新下载' : '开始';
  $('#btnStart').title = tr ? '重新下载选中的任务（回到任务列表，从头开始下载）' : '开始';
  $('#btnDelete span').textContent = tr ? '永久删除' : '删除';
  $('#btnClear span').textContent = tr ? '清空已删除' : '清除已完成';
  $('#btnPause').style.display = tr ? 'none' : ''; // .tb 是 flex，hidden 属性不起作用
  const dth = $('#thDate');
  if (dth) dth.textContent = tr ? '删除时间' : '添加时间';
  if (tr) { $('#btnStart').disabled = sel.length === 0; $('#btnDelete').disabled = sel.length === 0; $('#btnClear').disabled = !trash.length; return; }
  $('#btnClear').disabled = false;
  $('#btnStart').disabled = !sel.some((t) => t.state === 'paused' || t.state === 'error');
  $('#btnPause').disabled = !sel.some((t) => t.state === 'downloading' || t.state === 'queued');
  $('#btnDelete').disabled = sel.length === 0;
}

// ---------- 详情：分段进度图 ----------
function renderDetail() {
  const t = inTrash() ? null : (tasks.find((x) => x.id === anchorId && selected.has(x.id)) || selectedTasks()[0]);
  const cv = $('#segCanvas');
  const w = cv.clientWidth;
  const dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(22 * dpr); }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const css = getComputedStyle(document.documentElement);
  ctx.fillStyle = css.getPropertyValue('--bar-bg');
  ctx.fillRect(0, 0, w, 22);
  if (!t) {
    $('#dTitle').textContent = '选择一个任务查看详情';
    $('#dThreads').textContent = '';
    for (const id of ['#dUrl', '#dPath', '#dDone', '#dResume']) $(id).textContent = '—';
    return;
  }
  $('#dTitle').textContent = t.filename;
  if (t.kind === 'dash') {
    const d = t.dash || {};
    $('#dThreads').textContent = `音视频分开下载，自动合并为 MP4${d.height ? ` · ${d.width}x${d.height}` : ''}${d.merging ? ' · 正在合并…' : ''}`;
  } else if (t.kind === 'hls' && t.hls) {
    const map = t.hls.map || '';
    const active = (map.match(/2/g) || []).length;
    $('#dThreads').textContent =
      `HLS 视频流${t.hls.resolution ? ' · ' + t.hls.resolution : ''} · 时长 ${fmtDuration(t.hls.duration)} · 分片 ${t.hls.done}/${t.hls.total}` +
      (t.state === 'downloading' ? ` · ${active} 个连接` : '');
  } else {
    $('#dThreads').textContent =
      t.state === 'downloading' ? `${t.activeThreads} / ${t.threads} 个连接 · ${t.segments.length} 个分段` : `${t.segments.length} 个分段`;
  }
  $('#dUrl').textContent = t.url;
  $('#dUrl').title = t.url;
  $('#dPath').textContent = t.dir + '\\' + t.filename;
  $('#dDone').textContent = `${fmtBytes(t.downloaded)} / ${fmtBytes(t.size)}` + (t.state === 'error' ? `  ·  ${t.error}` : '');
  $('#dResume').textContent = t.kind === 'dash' ? '支持' : t.kind === 'hls' ? '支持（按分片续传）' : t.resumable === true ? '支持' : t.resumable === false ? '不支持（暂停后需重新下载）' : '待检测';

  if (t.state === 'done') {
    ctx.fillStyle = css.getPropertyValue('--ok');
    ctx.fillRect(0, 0, w, 22);
    return;
  }
  if (t.kind === 'dash') {
    if (t.size > 0) {
      ctx.fillStyle = css.getPropertyValue(t.state === 'downloading' ? '--seg-active' : '--seg-done');
      ctx.fillRect(0, 0, (w * Math.min(t.downloaded, t.size)) / t.size, 22);
    }
    return;
  }
  if (t.kind === 'hls') {
    const map = (t.hls && t.hls.map) || '';
    if (!map) return;
    const cw = w / map.length;
    for (let i = 0; i < map.length; i++) {
      if (map[i] === '0') continue;
      ctx.fillStyle = css.getPropertyValue(map[i] === '2' ? '--seg-active' : '--seg-done');
      ctx.fillRect(i * cw, 0, Math.max(cw, 1), 22);
    }
    return;
  }
  if (!(t.size > 0)) return;
  const sx = w / t.size;
  for (const [start, end, pos, active] of t.segments) {
    ctx.fillStyle = css.getPropertyValue(active ? '--seg-active' : '--seg-done');
    ctx.fillRect(start * sx, 0, Math.max(0, (pos - start) * sx), 22);
    if (active) { // 活动连接的位置画一条亮线
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(pos * sx - 1, 4, 2, 14);
    }
    if (end >= 0) { // 分段边界
      ctx.fillStyle = css.getPropertyValue('--panel');
      ctx.fillRect(end * sx, 0, 1, 22);
    }
  }
}

// ---------- 选择与操作 ----------
$('#list tbody').addEventListener('mousedown', (e) => {
  const tr = e.target.closest('tr');
  if (!tr) return;
  const id = tr.dataset.id;
  if (e.button === 2 && selected.has(id)) return;
  if (e.shiftKey && anchorId) {
    const vis = (inTrash() ? trash : tasks).filter(matches).map((t) => t.id);
    const [a, b] = [vis.indexOf(anchorId), vis.indexOf(id)].sort((x, y) => x - y);
    if (!e.ctrlKey) selected.clear();
    vis.slice(a, b + 1).forEach((x) => selected.add(x));
  } else if (e.ctrlKey) {
    selected.has(id) ? selected.delete(id) : selected.add(id);
    anchorId = id;
  } else {
    selected.clear();
    selected.add(id);
    anchorId = id;
  }
  render();
});
// 鼠标框选：在列表里（任务上或空白处）按住左键拖出一个框，框到的任务全部选中；按住 Ctrl 可在已选基础上追加
const wrapEl = $('#tableWrap');
const marquee = document.createElement('div');
marquee.className = 'marquee';
wrapEl.appendChild(marquee);
let mq = null;
let mqScroll = 0;
let mqRaf = 0;
wrapEl.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || e.shiftKey || e.target.closest('thead')) return;
  const wr = wrapEl.getBoundingClientRect();
  if (e.clientX > wr.left + wrapEl.clientWidth || e.clientY > wr.top + wrapEl.clientHeight) return; // 点在滚动条上
  mq = { x0: e.clientX - wr.left + wrapEl.scrollLeft, y0: e.clientY - wr.top + wrapEl.scrollTop, cx: e.clientX, cy: e.clientY, base: e.ctrlKey ? new Set(selected) : new Set(), moved: false };
});
function updateMarquee() {
  if (!mq) return;
  const wr = wrapEl.getBoundingClientRect();
  const x1 = Math.max(0, Math.min(wrapEl.scrollWidth, mq.cx - wr.left + wrapEl.scrollLeft));
  const y1 = Math.max(0, Math.min(wrapEl.scrollHeight, mq.cy - wr.top + wrapEl.scrollTop));
  if (!mq.moved && Math.abs(x1 - mq.x0) + Math.abs(y1 - mq.y0) < 6) return;
  mq.moved = true;
  const top = Math.min(mq.y0, y1), bottom = Math.max(mq.y0, y1);
  Object.assign(marquee.style, {
    display: 'block', left: Math.min(mq.x0, x1) + 'px', top: top + 'px',
    width: Math.abs(x1 - mq.x0) + 'px', height: (bottom - top) + 'px',
  });
  selected.clear();
  mq.base.forEach((id) => selected.add(id));
  let lastHit = null;
  for (const tr of document.querySelectorAll('#list tbody tr')) {
    const r = tr.getBoundingClientRect();
    const rt = r.top - wr.top + wrapEl.scrollTop;
    const rb = r.bottom - wr.top + wrapEl.scrollTop;
    if (rb > top && rt < bottom) { selected.add(tr.dataset.id); lastHit = tr.dataset.id; }
  }
  if (lastHit) anchorId = lastHit;
  render();
}
document.addEventListener('mousemove', (e) => {
  if (!mq) return;
  if (!(e.buttons & 1)) { endMarquee(); return; }
  mq.cx = e.clientX;
  mq.cy = e.clientY;
  if (!mqRaf) mqRaf = requestAnimationFrame(() => { mqRaf = 0; updateMarquee(); });
  // 拖到列表上下边缘时自动滚动
  const wr = wrapEl.getBoundingClientRect();
  const speed = e.clientY < wr.top + 44 ? -14 : e.clientY > wr.bottom - 20 ? 14 : 0;
  clearInterval(mqScroll);
  if (speed && mq.moved) mqScroll = setInterval(() => { wrapEl.scrollTop += speed; updateMarquee(); }, 30);
});
function endMarquee() {
  clearInterval(mqScroll);
  marquee.style.display = 'none';
  mq = null;
}
document.addEventListener('mouseup', endMarquee);

$('#tableWrap').addEventListener('mousedown', (e) => {
  if (!e.target.closest('tr') && !e.target.closest('thead')) { selected.clear(); render(); }
});
$('#list tbody').addEventListener('dblclick', (e) => {
  const tr = e.target.closest('tr');
  if (!tr) return;
  if (inTrash()) { restoreFromTrash([tr.dataset.id]); return; }
  const t = tasks.find((x) => x.id === tr.dataset.id);
  if (!t) return;
  if (t.state === 'done') api.openFile(t.id);
  else if (t.state === 'downloading' || t.state === 'queued') api.pause(t.id);
  else api.start(t.id);
});

const ids = () => [...selected];
$('#btnAdd').onclick = () => api.newTask();
$('#btnStart').onclick = () => (inTrash() ? restoreFromTrash(ids()) : api.start(ids()));
async function restoreFromTrash(list) {
  if (!list.length) return;
  await api.trashRestore(list);
  selected.clear();
  toast(list.length === 1 ? '已重新开始下载，任务回到“全部任务”' : `已重新开始下载 ${list.length} 个任务，回到“全部任务”`);
}
$('#btnPause').onclick = () => api.pause(ids());
$('#btnDelete').onclick = () => askDelete(ids());
$('#btnStartAll').onclick = () => api.startAll();
$('#btnPauseAll').onclick = () => api.pauseAll();
$('#btnClear').onclick = () => (inTrash() ? askEmptyTrash() : askClearCompleted());
$('#btnSettings').onclick = openSettings;
$('#btnAbout').onclick = () => $('#aboutDialog').showModal(); // 主界面上的“关于 DM”
$('#btnHelp').onclick = () => api.help();
$('#btnApps').onclick = () => $('#appsDialog').showModal(); // 标题栏“我的软件”
// 关于 → 我的软件：打开下载页（GitHub 上放安装包的页面，里面总是最新版）
document.querySelectorAll('[data-dl]').forEach((b) => { b.onclick = () => { api.openUpdatePage('https://github.com/serven918/download-manager/tree/main/release'); toast('已在浏览器里打开下载页'); }; }); // 标题栏“帮助”：打开使用说明
document.querySelectorAll('[data-help]').forEach((b) => { b.onclick = () => api.help(b.dataset.help || undefined); }); // 设置 → 帮助
$('#newsAll').onclick = () => { $('#newsDialog').close(); api.help('changelog'); };
$('#sbVersion').onclick = () => api.help('changelog');
$('#sbVersion').title = '查看版本更新内容';
$('#emptyHelp').onclick = (e) => { e.preventDefault(); api.help('start'); };
$('#sExtHelp').onclick = () => api.help('browser');
$('#sExtGuide').onclick = () => { $('#settingsDialog').close(); api.extGuide(); };
$('#extBarInstall').onclick = () => api.extGuide();
$('#extBarClose').onclick = async () => {
  $('#extBar').hidden = true;
  settings = await api.setSettings({ extBannerDismissed: true });
};
let extConnected = null;
function renderExtState() {
  $('#extBar').hidden = !!(extConnected || settings.extensionSeenAt || settings.extBannerDismissed);
  $('#sExtState').textContent = extConnected
    ? `✓ 扩展已连接（v${extConnected.version}，${extConnected.browser || '浏览器'}）`
    : settings.extensionSeenAt ? '扩展装过，但目前没有连接（浏览器可能没打开）' : '扩展还没有安装';
}
api.onExtStatus((st) => { extConnected = st && st.at ? st : null; renderExtState(); });
$('#search').oninput = (e) => { query = e.target.value.trim().toLowerCase(); render(); };
$$('.filter').forEach((b) =>
  b.addEventListener('click', () => {
    $$('.filter').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    filter = b.dataset.filter;
    render();
  })
);

const ctxMenu = $('#ctx');
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') ctxMenu.classList.remove('show');
  if (e.key === 'F1') { e.preventDefault(); api.help(); return; }
  if (e.target.matches('input, textarea, select') || document.querySelector('dialog[open]')) return;
  const plainD = e.key.toLowerCase() === 'd' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
  if ((e.key === 'Delete' || plainD) && selected.size) { e.preventDefault(); ctxMenu.classList.remove('show'); askDelete(ids()); }
  else if (e.key === 'F2' && selected.size === 1) { e.preventDefault(); openRename(ids()[0]); }
  else if (e.altKey && e.key === 'Enter' && selected.size === 1) { e.preventDefault(); openProps(ids()[0]); }
  else if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); api.newTask(); }
  else if (e.ctrlKey && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    (inTrash() ? trash : tasks).filter(matches).forEach((t) => selected.add(t.id));
    render();
  }
});

// 右键菜单
$('#list tbody').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!selected.size || inTrash()) return; // 已删除里用工具栏的“重新下载 / 永久删除”
  const sel = selectedTasks();
  const one = sel.length === 1 ? sel[0] : null;
  ctxMenu.querySelector('[data-act=open]').disabled = !(one && one.state === 'done');
  ctxMenu.querySelector('[data-act=folder]').disabled = !one;
  ctxMenu.querySelector('[data-act=start]').disabled = !sel.some((t) => ['paused', 'error'].includes(t.state));
  ctxMenu.querySelector('[data-act=pause]').disabled = !sel.some((t) => ['downloading', 'queued'].includes(t.state));
  ctxMenu.querySelector('[data-act=redownload]').disabled = !one;
  ctxMenu.querySelector('[data-act=copy]').disabled = !one;
  ctxMenu.querySelector('[data-act=rename]').disabled = !one;
  ctxMenu.querySelector('[data-act=props]').disabled = !one;
  ctxMenu.classList.add('show');
  const r = ctxMenu.getBoundingClientRect();
  ctxMenu.style.left = Math.min(e.clientX, innerWidth - r.width - 4) + 'px';
  ctxMenu.style.top = Math.min(e.clientY, innerHeight - r.height - 4) + 'px';
});
document.addEventListener('mousedown', (e) => { if (!ctxMenu.contains(e.target)) ctxMenu.classList.remove('show'); });
ctxMenu.addEventListener('click', (e) => {
  const act = e.target.dataset.act;
  if (!act) return;
  ctxMenu.classList.remove('show');
  const sel = ids();
  const one = selectedTasks()[0];
  ({
    open: () => api.openFile(one.id),
    folder: () => api.openFolder(one.id),
    start: () => api.start(sel),
    pause: () => api.pause(sel),
    redownload: () => askRedownload(one.id),
    copy: () => api.copy(one.url),
    delete: () => askDelete(sel),
    rename: () => openRename(one.id),
    props: () => openProps(one.id),
  })[act]();
});

// ---------- 删除确认 ----------
let pendingDelete = [];
let clearMode = false;
function askClearCompleted() {
  const n = tasks.filter((t) => t.state === 'done').length;
  if (!n) return;
  clearMode = true;
  trashMode = '';
  delButtons(n, '只从列表清除');
  $('#deleteDialog h2').textContent = `清除已完成 ${n} 个`;
  $('#delText').textContent = '“只从列表清除”文件还在；“连文件一起删除”会把下载好的文件从电脑上删掉。';
  $('#deleteDialog').showModal();
}
let trashMode = ''; // 'purge' 永久删除选中 / 'empty' 清空已删除
function askEmptyTrash() {
  if (!trash.length) return;
  trashMode = 'empty';
  clearMode = false;
  $('#deleteDialog h2').textContent = '清空已删除';
  $('#delText').textContent = `永久删除“已删除”里的全部 ${trash.length} 个任务？删除后不能再重新下载（已下载的文件不受影响）。`;
  $('#delList').style.display = 'none';
  $('#delOk').style.display = '';
  $('#delOk').textContent = '永久删除';
  $('#deleteDialog').showModal();
}
function askDelete(list) {
  if (!list.length) return;
  clearMode = false;
  trashMode = '';
  if (inTrash()) {
    trashMode = 'purge';
    pendingDelete = list;
    $('#deleteDialog h2').textContent = '永久删除';
    $('#delText').textContent = (list.length === 1 ? `永久删除“${trash.find((t) => t.id === list[0])?.filename}”？` : `永久删除选中的 ${list.length} 个任务？`) + '删除后不能再重新下载（已下载的文件不受影响）。';
    $('#delList').style.display = 'none';
    $('#delOk').style.display = '';
    $('#delOk').textContent = '永久删除';
    $('#deleteDialog').showModal();
    return;
  }
  pendingDelete = list;
  const n = list.length;
  const files = tasks.filter((t) => list.includes(t.id) && t.state === 'done').length;
  delButtons(files, '只从列表删除');
  $('#deleteDialog h2').textContent = `删除 ${n} 个`;
  $('#delText').textContent = (n === 1 ? `“${tasks.find((t) => t.id === list[0])?.filename}”：` : '') + (files ? '“只从列表删除”文件还在；“连文件一起删除”会把下载好的文件从电脑上删掉。' : '') + '删除后可以在左边“已删除”里重新下载。';
  $('#deleteDialog').showModal();
}
/** 删除框的按钮：取消 / 只从列表删除 / 连文件一起删除（N 个）；没有下载好的文件就不显示第三个 */
function delButtons(files, listLabel) {
  $('#delList').style.display = '';
  $('#delList').textContent = listLabel;
  $('#delOk').textContent = `连文件一起删除（${files} 个）`;
  $('#delOk').style.display = files ? '' : 'none';
}
$('#delCancel').onclick = () => $('#deleteDialog').close();
$('#deleteDialog form').addEventListener('submit', async (e) => {
  if (trashMode) {
    if (trashMode === 'empty') api.trashEmpty(); else api.trashPurge(pendingDelete);
    trashMode = '';
    selected.clear();
    return;
  }
  const del = !!(e.submitter && e.submitter.id === 'delOk');
  if (clearMode) api.clearCompleted(del);
  else api.remove(pendingDelete, del);
  selected.clear();
});

// ---------- 重命名 ----------
let renameId = null;
let renExt = '';
function openRename(id) {
  const t = tasks.find((x) => x.id === id);
  if (!t) return;
  renameId = id;
  const inp = $('#renInput');
  const m = /^(.*?)(\.[a-z0-9]{1,8})$/i.exec(t.filename);
  renExt = !settings.allowExtChange && m && m[1] ? m[2] : '';
  inp.value = renExt ? m[1] : t.filename;
  $('#renExt').textContent = renExt;
  $('#renExt').style.display = renExt ? '' : 'none';
  $('#renErr').textContent = '';
  $('#renNote').textContent = t.state === 'done' ? '会同时重命名磁盘上已下载的文件。' : t.state === 'downloading' ? '正在下载的任务需要先暂停。' : '下载完成后的文件会使用新名字。';
  $('#renameDialog').showModal();
  // 默认只选中文件名，不选扩展名
  const dot = renExt ? inp.value.length : t.filename.lastIndexOf('.');
  inp.focus();
  inp.setSelectionRange(0, dot > 0 ? dot : inp.value.length);
}
$('#renCancel').onclick = () => $('#renameDialog').close();
$('#renameForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const base = $('#renInput').value.trim();
  const r = await api.rename(renameId, base ? base + renExt : '');
  if (r.ok) $('#renameDialog').close();
  else $('#renErr').textContent = r.error;
});

// ---------- 属性 ----------
let propId = null;
async function openProps(id) {
  const d = await api.details(id);
  if (!d) return;
  propId = id;
  const ext = extOf(d.filename);
  $('#pExt').textContent = ext.slice(0, 4) || '?';
  $('#pExt').className = 'ext ' + catOf(d.filename);
  $('#pName').textContent = d.filename;
  $('#pState').textContent = STATE_TEXT[d.state] || d.state;
  $('#pState').className = 'st ' + d.state;
  $('#pPath').textContent = d.fullPath;
  $('#pSize').textContent = d.sizeEstimated ? (d.size > 0 ? '约 ' + fmtBytes(d.size) : '视频流（下载中估算）') : fmtBytes(d.size);
  const pct = d.state === 'done' ? 100 : d.kind === 'hls' && d.hls && d.hls.total ? (d.hls.done / d.hls.total) * 100 : d.size > 0 ? (d.downloaded / d.size) * 100 : 0;
  $('#pDone').textContent = `${fmtBytes(d.downloaded)}（${pct.toFixed(1)}%）` + (d.state === 'done' && !d.fileExists ? ' · 文件已被移动或删除' : '');
  $('#pKind').textContent = d.kind === 'dash'
    ? `DASH 视频（视频、音频分开下载后自动合并为 MP4）${d.dash && d.dash.height ? ' · ' + d.dash.width + 'x' + d.dash.height : ''}`
    : d.kind === 'hls'
    ? `HLS 视频流${d.hls ? `${d.hls.resolution ? ' · ' + d.hls.resolution : ''} · 时长 ${fmtDuration(d.hls.duration)} · ${d.hls.total} 个分片` : ''}`
    : '普通文件';
  $('#pThreads').textContent = d.threads;
  $('#pResume').textContent = d.kind === 'dash' ? '支持' : d.kind === 'hls' ? '支持（按分片续传）' : d.resumable === true ? '支持' : d.resumable === false ? '不支持' : '待检测';
  const fullDate = (ms) => (ms ? new Date(ms).toLocaleString('zh-CN', { hour12: false }) : '—');
  $('#pCreated').textContent = fullDate(d.createdAt);
  $('#pCompleted').textContent = fullDate(d.completedAt);
  $('#pErrRow').style.display = d.error ? '' : 'none';
  $('#pErr').textContent = d.error || '';
  $('#pUrl').value = d.url;
  $('#pUrl').readOnly = d.state === 'downloading';
  $('#pUrlMsg').textContent = d.state === 'downloading' ? '正在下载，暂停后才能修改地址' : '';
  $('#pUrlMsg').className = 'probe';
  $('#pFinalRow').style.display = d.finalUrl && d.finalUrl !== d.url ? '' : 'none';
  $('#pFinal').textContent = d.finalUrl;
  $('#pRef').textContent = d.referer || '—';
  $('#pCookie').textContent = d.hasCookie ? '有（来自浏览器，需要登录的下载也能续传）' : '无';
  document.querySelectorAll('[data-ptab]').forEach((b) => b.classList.toggle('active', b.dataset.ptab === 'info'));
  document.querySelectorAll('[data-ppane]').forEach((p) => p.classList.toggle('active', p.dataset.ppane === 'info'));
  $('#propDialog').showModal();
}
document.querySelectorAll('[data-ptab]').forEach((b) =>
  b.addEventListener('click', () => {
    document.querySelectorAll('[data-ptab]').forEach((x) => x.classList.toggle('active', x === b));
    document.querySelectorAll('[data-ppane]').forEach((p) => p.classList.toggle('active', p.dataset.ppane === b.dataset.ptab));
  })
);
$('#pClose').onclick = () => $('#propDialog').close();
$('#pOpenDir').onclick = () => api.openFolder(propId);
$('#pCopyUrl').onclick = async () => {
  await api.copy($('#pUrl').value.trim());
  $('#pUrlMsg').className = 'probe ok';
  $('#pUrlMsg').textContent = '已复制';
};
$('#propForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const t = tasks.find((x) => x.id === propId);
  const url = $('#pUrl').value.trim();
  if (t && url !== t.url) {
    const r = await api.setUrl(propId, url);
    if (!r.ok) {
      document.querySelector('[data-ptab=link]').click();
      $('#pUrlMsg').className = 'probe err';
      $('#pUrlMsg').textContent = r.error;
      return;
    }
  }
  $('#propDialog').close();
});
$('#pRedownload').onclick = async () => {
  // 先保存可能改过的地址，再问是否重新下载
  const t = tasks.find((x) => x.id === propId);
  const url = $('#pUrl').value.trim();
  if (t && url !== t.url && t.state !== 'downloading') {
    const r = await api.setUrl(propId, url);
    if (!r.ok) { $('#pUrlMsg').className = 'probe err'; $('#pUrlMsg').textContent = r.error; return; }
  }
  $('#propDialog').close();
  askRedownload(propId);
};

// ---------- 重新下载 ----------
let redownId = null;
function askRedownload(id) {
  const t = tasks.find((x) => x.id === id);
  if (!t) return;
  redownId = id;
  $('#redText').textContent = `从头重新下载“${t.filename}”？已下载的进度会清空。`;
  $('#redDelRow').style.display = t.state === 'done' ? '' : 'none';
  $('#redDel').checked = true;
  $('#redownDialog').showModal();
}
$('#redCancel').onclick = () => $('#redownDialog').close();
$('#redownForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#redownDialog').close();
  await api.redownload(redownId, { deleteFile: $('#redDel').checked });
});

// ---------- 设置 ----------
function openSettings() {
  const s = settings;
  $('#sDir').value = s.downloadDir;
  $('#sThreads').value = s.threads;
  $('#sConcurrent').value = s.maxConcurrent;
  $('#sLimit').value = s.speedLimitKB || '';
  $('#sAutoStart').checked = !!s.autoStart;
  $('#sNotify').checked = s.notifyOnComplete;
  $('#sShutdownAlways').checked = !!s.shutdownAlways;
  $('#sAllowExt').checked = !!s.allowExtChange;
  $('#sFloatMode').value = s.floatMode || 'always';
  $('#sTheme').value = s.theme === 'soft' ? 'soft' : 'classic';
  $('#sLang').value = ['zh', 'en', 'ko'].includes(s.lang) ? s.lang : 'auto';
  $('#sClip').checked = s.clipboardMonitor;
  $(s.clipboardAction === 'auto' ? '#sClipAuto' : '#sClipPrompt').checked = true;
  $('#sClipSmart').checked = s.clipboardSmart !== false;
  $('#sTypes').value = s.fileTypes;
  $('#sSchedOn').checked = s.schedule.enabled;
  $('#sSchedStart').value = s.schedule.start;
  $('#sSchedStop').value = s.schedule.stop;
  $('#sPort').textContent = s.extensionPort;
  renderExtState();
  // 每次打开设置都从“常规”开始
  $$('#settingsDialog .tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === 'general'));
  $$('#settingsDialog .pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === 'general'));
  $('#settingsDialog').showModal();
}
$$('#settingsDialog .tab').forEach((tab) =>
  tab.addEventListener('click', () => {
    $$('#settingsDialog .tab').forEach((x) => x.classList.toggle('active', x === tab));
    $$('#settingsDialog .pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === tab.dataset.tab));
  })
);
$('#sBrowse').onclick = async () => {
  const d = await api.chooseDir($('#sDir').value);
  if (d) $('#sDir').value = d;
};
$('#sOpenExt').onclick = () => api.openExtensionFolder();
$('#sCancel').onclick = () => $('#settingsDialog').close();
$('#settingsForm').addEventListener('submit', async () => {
  settings = await api.setSettings({
    downloadDir: $('#sDir').value.trim() || settings.downloadDir,
    threads: Number($('#sThreads').value),
    maxConcurrent: Number($('#sConcurrent').value),
    speedLimitKB: Number($('#sLimit').value) || 0,
    autoStart: $('#sAutoStart').checked,
    notifyOnComplete: $('#sNotify').checked,
    shutdownAlways: $('#sShutdownAlways').checked,
    allowExtChange: $('#sAllowExt').checked,
    floatMode: $('#sFloatMode').value,
    theme: $('#sTheme').value,
    lang: $('#sLang').value,
    clipboardMonitor: $('#sClip').checked,
    clipboardAction: $('#sClipAuto').checked ? 'auto' : 'prompt',
    clipboardSmart: $('#sClipSmart').checked,
    fileTypes: $('#sTypes').value.trim(),
    schedule: { enabled: $('#sSchedOn').checked, start: $('#sSchedStart').value || '02:00', stop: $('#sSchedStop').value || '07:00' },
  });
  renderStatus();
  applyTheme();
});

/** 界面风格：经典 / 清新（选了马上生效，不用重启） */
function applyTheme() { document.body.classList.toggle('theme-soft', settings.theme === 'soft'); syncOverlay(); }
$('#sTheme').addEventListener('change', (e) => { document.body.classList.toggle('theme-soft', e.target.value === 'soft'); syncOverlay(); }); // 选的时候先预览
/** 右上角系统按钮（最小化、最大化、关闭）的底色和图标颜色跟着标题栏 */
function syncOverlay() {
  const hex = (c) => { const m = String(c).match(/\d+(\.\d+)?/g); return m && m.length >= 3 ? '#' + m.slice(0, 3).map((x) => Math.round(+x).toString(16).padStart(2, '0')).join('') : null; };
  const tb = getComputedStyle($('#titlebar'));
  const transparent = /rgba\(.*,\s*0\)|transparent/.test(tb.backgroundColor);
  const color = transparent ? '#e6eeec' : hex(tb.backgroundColor);
  const symbolColor = hex(getComputedStyle(document.body).color);
  if (color && symbolColor && api.setOverlay) api.setOverlay({ color, symbolColor });
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncOverlay);

function renderStatus() {
  $('#sbLimit').textContent = settings.speedLimitKB ? `限速 ${fmtBytes(settings.speedLimitKB * 1024)}/s` : '';
  $('#sbClip').textContent = settings.clipboardMonitor ? (settings.clipboardAction === 'auto' ? '剪贴板监听：直接下载' : '剪贴板监听：弹窗新建') : '';
  $('#sbSchedule').textContent = settings.schedule?.enabled ? `定时 ${settings.schedule.start}–${settings.schedule.stop}` : '';
}

// ---------- 启动 ----------
api.onUpdate((list) => { tasks = list; render(); updProgress(list); });
api.onTrash((list) => { trash = list; render(); });
if (api.onToast) api.onToast((t) => toast(t));
api.trashList().then((l) => { trash = l; render(); });
window.addEventListener('resize', renderDetail);
(async () => {
  const ver = await api.version();
  $('#sbVersion').textContent = 'v' + ver;
  $('#setVersion').textContent = 'DM v' + ver;
  settings = await api.getSettings();
  applyTheme();
  // 静默下载开关（和安卓 DM 一样）
  const sd = $('#silentDl');
  sd.checked = !!settings.silentDownload;
  sd.onchange = async () => {
    settings = await api.setSettings({ silentDownload: sd.checked });
    toast(sd.checked ? '已打开静默下载：浏览器里点下载直接开始下载，下载完成也不弹通知（下载视频还是会先问名字）' : '已关闭静默下载：下载前会弹出新建任务窗口确认');
  };
  tasks = await api.list();
  renderStatus();
  render();
  // 升级后第一次打开：显示这次更新了什么
  const cmpVer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
  if (settings.lastSeenVersion && cmpVer(ver, settings.lastSeenVersion) > 0) {
    const all = await api.changelog();
    const fresh = all.filter((v) => cmpVer(v.version, settings.lastSeenVersion) > 0 && cmpVer(v.version, ver) <= 0);
    if (fresh.length) {
      $('#newsTitle').textContent = `DM 已更新到 v${ver}`;
      const body = $('#newsBody');
      body.innerHTML = '';
      for (const v of fresh) {
        const h = document.createElement('h3');
        h.textContent = 'v' + v.version;
        const d = document.createElement('small');
        d.textContent = v.date;
        h.appendChild(d);
        const ul = document.createElement('ul');
        v.items.forEach((it) => { const li = document.createElement('li'); li.textContent = it; ul.appendChild(li); });
        body.append(h, ul);
      }
      $('#newsDialog').showModal();
    }
  }
  if (settings.lastSeenVersion !== ver) settings = await api.setSettings({ lastSeenVersion: ver });
  const ei = await api.extInfo();
  extConnected = ei.status && ei.status.at ? ei.status : null;
  renderExtState();
})();

// —— 卸载 DM ——
const uDlg = $('#uninstallDialog');
let uRunning = false;
async function askUninstall() {
  const info = await api.uninstallInfo();
  if (!info.uninstaller && info.packaged) {
    alert('没有找到卸载程序（当前不是安装版）。\n请直接删除 DM 所在的文件夹即可。');
    return;
  }
  $('#uExt').checked = true;
  $('#uPurge').checked = false;
  $('#uFiles').checked = false;
  $('#uWarn').hidden = true;
  $('#uExtNote').textContent = info.browsers.length ? `（检测到：${info.browsers.join('、')}）` : '（最近没有检测到扩展连接，可能需要到浏览器里手动移除）';
  $('#uFilesNote').textContent = info.doneFiles ? `（${info.doneFiles} 个文件）` : '（没有已下载的文件）';
  $('#uFiles').disabled = !info.doneFiles;
  $('#uStatus').textContent = '';
  $('#uSkip').hidden = true;
  for (const el of uDlg.querySelectorAll('input,#uOk,#uCancel')) el.disabled = el.id === 'uFiles' ? !info.doneFiles : false;
  if ($('#settingsDialog').open) $('#settingsDialog').close();
  uDlg.showModal();
}
$('#uFiles').onchange = () => { $('#uWarn').hidden = !$('#uFiles').checked; };
$('#uCancel').onclick = () => { if (!uRunning) uDlg.close(); };
uDlg.addEventListener('cancel', (e) => { if (uRunning) e.preventDefault(); });
$('#uSkip').onclick = () => api.uninstallSkip();
$('#sUninstall').onclick = askUninstall;
api.onUninstallAsk(askUninstall);
api.onUninstallStatus((text) => {
  $('#uStatus').textContent = text;
  $('#uSkip').hidden = !/通知/.test(text);
});
$('#uninstallForm').onsubmit = async (e) => {
  e.preventDefault();
  if (uRunning) return;
  uRunning = true;
  for (const el of uDlg.querySelectorAll('input,#uOk,#uCancel')) el.disabled = true;
  const r = await api.uninstall({ purge: $('#uPurge').checked, deleteFiles: $('#uFiles').checked, removeExtension: $('#uExt').checked });
  uRunning = false;
  if (!r || !r.ok) {
    $('#uStatus').textContent = (r && r.error) || '卸载失败';
    $('#uSkip').hidden = true;
    for (const el of uDlg.querySelectorAll('input,#uOk,#uCancel')) el.disabled = false;
    return;
  }
  window.__uninstallResult = r;
};

// —— 设置 → 关于 DM ——
api.version().then((v) => { const el = document.getElementById('aboutVer'); if (el) el.textContent = 'v' + v; });
document.querySelectorAll('[data-about]').forEach((b) => {
  b.onclick = () => (b.dataset.about === 'changelog' ? api.help('changelog') : api.legal(b.dataset.about));
});

// —— 下载完成后关机 ——
function renderShutdown(st) {
  const b = document.getElementById('btnShutdown');
  b.classList.toggle('on', !!(st && st.armed));
  b.querySelector('span').textContent = st && st.armed ? '完成后关机：开' : '完成后关机';
}
document.getElementById('btnShutdown').onclick = async () => {
  const on = !document.getElementById('btnShutdown').classList.contains('on');
  const r = await api.shutdownSet(on);
  if (!r.ok) toast(r.error);
  renderShutdown(r);
};
api.onShutdownState(renderShutdown);
api.shutdownGet().then(renderShutdown);

// —— 检查更新 ——
let updInfo = null;
// 分享软件：复制介绍和下载地址
document.getElementById('btnShare').onclick = async () => {
  const text = 'Download Manager（DM）：多线程下载器，网页里的视频、文件一键下载，可以断点续传。\n'
    + '电脑版、DM-player（播放器 + 浏览器）、安卓版都可以在这里下载：\n%s';
  await api.copy(text.replace('%s', SHARE_LINK));
  toast('已复制分享内容，粘贴到微信、QQ 发给朋友就行');
};
const SHARE_LINK = 'https://github.com/serven918/download-manager/tree/main/release';
document.getElementById('btnExportLog').onclick = async () => {
  try { const f = await api.exportLog(); toast('日志已保存到：' + f); } catch (e) { toast('导出日志失败：' + e.message); }
};
// ---- 上传日志（点了才传，传到用户自己的 GitHub 私有仓库的 dm-logs 分支；和 DM-player、安卓 DM 一样） ----
// 用 DM 自己的对话框（<dialog>，在“关于”窗口上面也看得见）；上传时显示“正在上传…”，完了明确告诉结果
const logupDlg = () => document.getElementById('logupDialog');
function logupShow(mode, text) {
  const setup = mode === 'setup';
  document.getElementById('logupTitle').textContent = setup ? '上传日志的设置' : mode === 'agree' ? '上传日志' : mode === 'busy' ? '正在上传日志…' : mode === 'ok' ? '上传好了' : '没有上传';
  document.getElementById('logupSetup').hidden = !setup;
  document.getElementById('logupClear').hidden = !setup;
  document.getElementById('logupCancel').hidden = mode === 'busy' || mode === 'ok';
  const ok = document.getElementById('logupOk');
  ok.hidden = mode === 'busy';
  ok.textContent = setup ? '保存' : mode === 'agree' ? '上传' : mode === 'fail' ? '改设置' : '知道了';
  const msg = document.getElementById('logupMsg');
  msg.textContent = text || '';
  msg.className = 'small-note' + (mode === 'fail' ? ' err' : '');
  if (!logupDlg().open) logupDlg().showModal();
}
async function uploadLog(agreed) {
  // 没填自己的密钥：日志交给开发者。第一次先说清楚传什么、给谁
  const cfg = await api.logupConfig();
  if (cfg.builtin && !cfg.agreed && !agreed) return logupShow('agree', '日志会交给开发者，用来查出问题在哪里。\n日志里有电脑型号、下载任务的文件名和网站名，没有密码。\n只在你点“上传日志”时才传。');
  if (agreed) await api.logupSet({ agreed: true });
  logupShow('busy', cfg.builtin ? '正在把日志交给开发者，稍等…' : '正在把日志传到你的 GitHub 仓库，稍等…');
  const r = await api.logupUpload();
  if (r.needSetup) return logUploadSetup(true);
  if (r.ok) return logupShow('ok', r.builtin ? `日志已经交给开发者（${r.path.split('/').pop()}）。` : `日志已上传：${r.path.split('/').pop()}\n\n跟 Claude 说“检查日志”，它会去仓库里拿最新的日志找出错的地方。`);
  logupShow('fail', '上传失败：' + r.error);
}
let logupThen = false;
async function logUploadSetup(then) {
  logupThen = !!then;
  const cfg = await api.logupConfig();
  document.getElementById('logupRepo').value = cfg.repo;
  document.getElementById('logupToken').value = '';
  document.getElementById('logupToken').placeholder = cfg.own ? '已经填过；不改就留空' : 'github_pat_ 开头';
  logupShow('setup', cfg.builtin ? '现在不用填：日志会交给开发者。想传到自己的仓库，再填自己的密钥。' : cfg.hasToken ? (cfg.from ? `已经有密钥（${cfg.from} 发来的）` : '已经有密钥') : '还没有密钥，等手机发过来…');
  api.logupWait(true);
}
document.getElementById('logupCancel').onclick = () => logupDlg().close();
// 关掉窗口就不再等手机发密钥
logupDlg().addEventListener('close', () => api.logupWait(false));
api.onLogupKey((d) => {
  const msg = document.getElementById('logupMsg');
  document.getElementById('logupToken').placeholder = '已经填过；不改就留空';
  if (logupDlg().open && !document.getElementById('logupSetup').hidden) { msg.textContent = `已收到 ${d.from} 发来的密钥，已经填好了`; msg.className = 'small-note ok'; }
  else toast(`已收到 ${d.from} 发来的上传日志密钥`);
});
document.getElementById('logupClear').onclick = async () => { await api.logupSet({ clear: true }); logupDlg().close(); toast('已清除密钥'); };
document.getElementById('logupForm').onsubmit = async (e) => {
  e.preventDefault();
  const mode = document.getElementById('logupOk').textContent;
  if (mode === '知道了') return logupDlg().close();
  if (mode === '上传') return uploadLog(true);
  if (mode === '改设置') return logUploadSetup(true);
  const repo = document.getElementById('logupRepo').value.trim(), token = document.getElementById('logupToken').value.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { document.getElementById('logupMsg').textContent = '仓库要写成“用户名/仓库名”'; return; }
  const c = await api.logupSet({ repo, token });
  if (!c.hasToken) { document.getElementById('logupMsg').textContent = '还没有填密钥'; return; }
  if (logupThen) uploadLog(false); else { logupDlg().close(); toast('已保存'); }
};
document.getElementById('btnLogUp').onclick = () => uploadLog(false);
document.getElementById('btnLogSet').onclick = () => logUploadSetup(null);
window.__dmLogup = { uploadLog, logUploadSetup };
document.getElementById('btnCheckUpdate').onclick = async () => {
  const st = document.getElementById('updStatus');
  const btn = document.getElementById('btnCheckUpdate');
  st.className = 'muted upd-status';
  st.textContent = '正在从 GitHub 检查更新…';
  btn.disabled = true;
  const r = await api.checkUpdate();
  btn.disabled = false;
  if (!r.ok) { st.className = 'upd-status err'; st.textContent = '检查失败：' + r.error; return; }
  if (!r.newer) { st.className = 'upd-status ok'; st.textContent = `已经是最新版本（v${r.current}）`; return; }
  st.className = 'upd-status ok';
  st.textContent = `发现新版本 v${r.latest}`;
  updInfo = r;
  document.getElementById('updTitle').textContent = `发现新版本 v${r.latest}`;
  document.getElementById('updSub').textContent = `当前版本 v${r.current}，下面是新版本的更新内容：`;
  const box = document.getElementById('updNotes');
  box.innerHTML = '';
  for (const e of r.notes.length ? r.notes : [{ version: r.latest, date: '', items: ['（没有找到更新说明）'] }]) {
    const h = document.createElement('h3');
    h.textContent = `v${e.version}${e.date ? '（' + e.date + '）' : ''}`;
    const ul = document.createElement('ul');
    for (const it of e.items) { const li = document.createElement('li'); li.textContent = it; ul.appendChild(li); }
    box.append(h, ul);
  }
  document.getElementById('settingsDialog').close();
  showUpdate(r, false);
};

// 显示更新窗口。forced = true：打开软件时发现新版本，必须更新（不能关闭）
let updForced = false, updTaskId = null;
function showUpdate(r, forced) {
  updInfo = r;
  updForced = forced;
  document.getElementById('updTitle').textContent = forced ? `需要更新到新版本 v${r.latest}` : `发现新版本 v${r.latest}`;
  document.getElementById('updSub').textContent = forced
    ? `当前版本 v${r.current} 已不是最新，请更新后继续使用。新版本的更新内容：`
    : `当前版本 v${r.current}，下面是新版本的更新内容：`;
  const box = document.getElementById('updNotes');
  box.innerHTML = '';
  for (const e of r.notes && r.notes.length ? r.notes : [{ version: r.latest, date: '', items: ['（没有找到更新说明）'] }]) {
    const h = document.createElement('h3');
    h.textContent = `v${e.version}${e.date ? '（' + e.date + '）' : ''}`;
    const ul = document.createElement('ul');
    for (const it of e.items) { const li = document.createElement('li'); li.textContent = it; ul.appendChild(li); }
    box.append(h, ul);
  }
  document.getElementById('updLater').hidden = forced;
  document.getElementById('updGet').textContent = '立即更新';
  document.getElementById('updGet').disabled = false;
  document.getElementById('updProgBox').hidden = true;
  for (const d of document.querySelectorAll('dialog[open]')) if (d.id !== 'updateDialog') d.close();
  const dlg = document.getElementById('updateDialog');
  if (!dlg.open) dlg.showModal();
}
document.getElementById('updateDialog').addEventListener('cancel', (e) => { if (updForced || updTaskId) e.preventDefault(); });
api.onForceUpdate((r) => showUpdate(r, true));
document.getElementById('updLater').onclick = () => document.getElementById('updateDialog').close();
document.getElementById('updPage').onclick = () => updInfo && api.openUpdatePage(updInfo.page);
document.getElementById('updateForm').onsubmit = async (e) => {
  e.preventDefault();
  if (!updInfo) return;
  // 新版安装包在 DM 里直接下载，下完自动打开安装程序
  const r = await api.installUpdate();
  if (!r.ok) { document.getElementById('updMsg').textContent = r.error; return; }
  updTaskId = r.id;
  document.getElementById('updLater').hidden = true;
  document.getElementById('updGet').disabled = true;
  document.getElementById('updGet').textContent = '正在下载…';
  document.getElementById('updProgBox').hidden = false;
  document.getElementById('updMsg').textContent = '正在下载新版安装包…';
};
function updProgress(list) {
  if (!updTaskId) return;
  const t = list.find((x) => x.id === updTaskId);
  if (!t) return;
  const pct = t.size > 0 ? Math.floor((t.downloaded / t.size) * 100) : 0;
  document.getElementById('updProg').style.width = pct + '%';
  if (t.state === 'error') {
    document.getElementById('updMsg').textContent = '下载失败：' + (t.error || '') + '。可以点“重试”，或点“在 GitHub 查看”手动下载。';
    document.getElementById('updGet').disabled = false;
    document.getElementById('updGet').textContent = '重试';
    updTaskId = null;
  } else if (t.state !== 'done') {
    document.getElementById('updMsg').textContent = `正在下载新版安装包… ${pct}%${t.speed ? '（' + (t.speed / 1048576).toFixed(1) + ' MB/s）' : ''}`;
  }
}
api.onUpdateReady(() => {
  document.getElementById('updProg').style.width = '100%';
  document.getElementById('updMsg').textContent = '下载完成，正在打开安装程序…安装时 DM 会自动关闭，装好后再打开就是新版本。';
  document.getElementById('updGet').textContent = '正在安装…';
});
api.onUpdateFailed((m) => {
  document.getElementById('updMsg').textContent = m + '。可以点“在 GitHub 查看”手动下载安装。';
  document.getElementById('updGet').disabled = false;
  document.getElementById('updGet').textContent = '重试';
  updTaskId = null;
});

// 不打断操作的提示条（几秒后自动消失）
function toast(text) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('popover', 'manual'); document.body.appendChild(el); }
  el.textContent = text;
  // 放到最顶层：“关于”这类窗口打开时也看得见
  try { if (el.matches(':popover-open')) el.hidePopover(); el.showPopover(); } catch (_) { /* 不支持 popover 时照常显示 */ }
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 4000);
}

// 打开软件时自动检测版本的结果：底部状态栏显示几秒
api.onUpdateChecked((r) => {
  const el = document.getElementById('sbVersion');
  if (!el || !r) return;
  const old = el.textContent;
  el.textContent = !r.ok ? '无法检查更新（连不上 GitHub）' : r.newer ? `发现新版本 v${r.latest}` : `已是最新版本 v${r.current}`;
  el.style.color = r.ok && !r.newer ? 'var(--ok)' : '';
  setTimeout(() => { el.textContent = old; el.style.color = ''; }, 8000);
});
