'use strict';

// 独立的“新建下载任务”窗口：始终在桌面最前面，复制链接、点“下载此视频”等都会弹出它
const api = window.idw;
const $ = (s) => document.querySelector(s);

let settings = {};
let ctx = { headers: {}, size: -1, kind: undefined };
let probeTimer = null;
let probeSeq = 0;
let nameTouched = false;
let epSuffix = ''; // 名字后面的“-第1集”（选“无”时去掉）
let lockedExt = ''; // 锁定的扩展名（含点），为空表示可以直接改整个文件名

function fmtBytes(n) {
  if (!(n >= 0)) return '未知大小';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i === 0 ? n : n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2)) + ' ' + u[i];
}
function fmtDuration(s) {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), p = (x) => String(x).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`;
}

// ---------- 文件名：扩展名默认锁定 ----------
const splitExt = (name) => {
  const m = /^(.*?)(\.[a-z0-9]{1,8})$/i.exec(name || '');
  return m && m[1] ? [m[1], m[2]] : [name || '', ''];
};
function setName(full) {
  if (settings.allowExtChange) {
    lockedExt = '';
    $('#addName').value = full || '';
  } else {
    const [base, ext] = splitExt(full);
    lockedExt = ext;
    $('#addName').value = base;
  }
  $('#addExt').textContent = lockedExt;
  $('#addExt').style.display = lockedExt ? '' : 'none';
  // 名字是“小李-第1集”这样的（网页视频）：名字后面显示“第N集 / 无”，按上次选的（和安卓 DM 一样）
  const m = /^(.+?)(-第\d+集)$/.exec($('#addName').value);
  epSuffix = m ? m[2] : '';
  $('#addEp').hidden = !m;
  if (m) {
    let mode = 'ep';
    try { mode = localStorage.getItem('dm.epMode') === 'none' ? 'none' : 'ep'; } catch (_) { /* ignore */ }
    $('#addEp').value = mode;
    if (mode === 'none') applyEp(true);
  }
}
/** 选“无”：去掉名字后面的“-第1集”；选“第N集”：加回去 */
function applyEp(none) {
  if (!epSuffix) return;
  const n = $('#addName').value;
  if (none && n.endsWith(epSuffix)) $('#addName').value = n.slice(0, -epSuffix.length);
  else if (!none && !n.endsWith(epSuffix)) $('#addName').value = n + epSuffix;
  nameTouched = true;
}
function getName() {
  const v = $('#addName').value.trim();
  return v ? v + lockedExt : '';
}

// ---------- 打开 / 追加 ----------
function load(payload) {
  const cur = $('#addUrls').value.trim();
  const incoming = payload.urls || [];
  const appending = !!cur && incoming.length > 0;
  ctx = appending ? ctx : { headers: payload.headers || {}, size: payload.size || -1, kind: payload.kind };
  if (!appending && payload.kind === 'dash') {
    // DASH：多条候选流合成一个任务，链接框只显示一条
    ctx.dashUrls = incoming.slice();
    $('#addUrls').value = incoming[0] || '';
    $('#addUrls').readOnly = true;
    nameTouched = !!payload.filename;
    setName((payload.filename || 'video').replace(/\.(m4s|mp4)$/i, '') + '.mp4');
    $('#addSource').textContent = '来自网页视频 / 音频';
    const probe = $('#addProbe');
    probe.className = 'probe ok';
    probe.textContent = `分离式视频（视频和音频分开），检测到 ${incoming.length} 条流：下载最清晰的画质和音频，完成后自动合并为 MP4`;
    $('#addNameRow').style.display = '';
    $('#addCount').textContent = '';
    $('#addNow').focus();
    return;
  }
  $('#addUrls').readOnly = false;
  if (appending) {
    // 窗口已开着：把新链接追加进来
    const all = [...new Set([...cur.split(/\s+/), ...incoming])];
    $('#addUrls').value = all.join('\n');
  } else {
    $('#addUrls').value = incoming.join('\n');
    nameTouched = !!payload.filename;
    let name = payload.filename || '';
    if (name && payload.kind === 'hls' && !/\.(ts|mp4)$/i.test(name)) name += '.ts'; // 视频流保存为 .ts
    setName(name);
  }
  $('#addSource').textContent =
    { browser: '来自浏览器', clipboard: '来自剪贴板', video: '来自网页视频 / 音频', links: '来自网页链接', float: '拖到悬浮窗' }[payload.source] || '';
  onUrlsChanged();
  if (!incoming.length) $('#addUrls').focus();
  else $('#addNow').focus();
}

/** 一个地址：已有 http(s):// 的原样；像 github.com/a/b.exe 这样没写开头的自动补上 https:// */
function normalizeUrl(s) {
  s = String(s || '').trim().replace(/^[<"'(（“]+|[>"')）”,，。;；]+$/g, '');
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return 'https:' + s;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/\S*)?$/i.test(s)) return 'http://' + s;
  if (/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,24}(:\d+)?(\/\S*)?$/i.test(s)) return 'https://' + s;
  return null;
}

function parseUrls() {
  return [...new Set($('#addUrls').value.split(/\s+/).map(normalizeUrl).filter(Boolean))];
}

function onUrlsChanged() {
  if (ctx.kind === 'dash') return;
  const urls = parseUrls();
  $('#addNameRow').style.display = urls.length > 1 ? 'none' : '';
  $('#addCount').textContent = urls.length > 1 ? `共 ${urls.length} 个链接，文件名自动识别` : '';
  const probe = $('#addProbe');
  clearTimeout(probeTimer);
  if (urls.length !== 1) {
    probe.className = 'probe';
    probe.textContent = '';
    return;
  }
  probe.className = 'probe';
  probe.textContent = '正在获取文件信息…';
  const seq = ++probeSeq;
  probeTimer = setTimeout(async () => {
    const r = await api.probe(urls[0], ctx.headers);
    if (seq !== probeSeq) return;
    if (r.ok && r.hls) {
      ctx.kind = 'hls';
      probe.className = r.live ? 'probe err' : 'probe ok';
      probe.textContent = r.live
        ? '这是直播流，暂不支持下载'
        : `HLS 视频流${r.resolution ? ' · ' + r.resolution : ''} · 时长 ${fmtDuration(r.duration)} · ${r.segments} 个分片${r.encrypted ? ' · 已加密（自动解密）' : ''}`;
      const ext = splitExt(r.filename)[1] || '.ts';
      if (!nameTouched) setName(r.filename);
      else if (!settings.allowExtChange) { lockedExt = ext; $('#addExt').textContent = ext; $('#addExt').style.display = ''; }
    } else if (r.ok) {
      probe.className = 'probe ok';
      probe.textContent = `${r.filename} · ${fmtBytes(r.size)} · ${r.resumable ? '支持多线程与断点续传' : '不支持断点续传（将单线程下载）'}`;
      if (!nameTouched) setName(r.filename);
      else if (!settings.allowExtChange && !lockedExt) {
        // 网页标题命名但没有扩展名：用服务器文件的扩展名
        const ext = splitExt(r.filename)[1];
        if (ext) { lockedExt = ext; $('#addExt').textContent = ext; $('#addExt').style.display = ''; }
      }
    } else {
      probe.className = 'probe err';
      probe.textContent = '无法获取文件信息：' + r.error + '（仍可尝试下载）';
    }
  }, 400);
}

$('#addUrls').addEventListener('input', onUrlsChanged);
$('#addName').addEventListener('input', () => { nameTouched = true; });
$('#addEp').addEventListener('change', () => {
  const none = $('#addEp').value === 'none';
  applyEp(none);
  try { localStorage.setItem('dm.epMode', none ? 'none' : 'ep'); } catch (_) { /* ignore */ }
});
$('#addBrowse').onclick = async () => {
  const d = await api.chooseDir($('#addDir').value);
  if (d) $('#addDir').value = d;
};
$('#addCancel').onclick = () => window.close();
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.close(); });

async function submit(start) {
  const urls = parseUrls();
  if (!urls.length) {
    $('#addProbe').className = 'probe err';
    $('#addProbe').textContent = '请输入下载地址，例如 github.com/xxx/file.zip 或 https://…';
    $('#addUrls').focus();
    return;
  }
  const name = urls.length === 1 && nameTouched ? getName() : '';
  if (ctx.kind === 'dash') {
    await api.add([{ url: ctx.dashUrls[0], dashUrls: ctx.dashUrls, kind: 'dash', filename: getName() || undefined,
      dir: $('#addDir').value.trim() || settings.downloadDir, threads: Number($('#addThreads').value), headers: ctx.headers, start }]);
    window.close();
    return;
  }
  const items = urls.map((url) => ({
    url,
    filename: name || undefined,
    dir: $('#addDir').value.trim() || settings.downloadDir,
    threads: Number($('#addThreads').value),
    headers: ctx.headers,
    size: urls.length === 1 ? ctx.size : undefined,
    kind: urls.length === 1 ? ctx.kind : undefined,
    start,
  }));
  await api.add(items);
  window.close();
}
$('#addForm').addEventListener('submit', (e) => { e.preventDefault(); submit(true); });
$('#addLater').onclick = () => submit(false);

// 先读设置（扩展名是否锁定、默认目录），再处理传进来的任务
const ready = api.getSettings().then((s) => {
  settings = s;
  $('#addDir').value = settings.downloadDir || '';
  $('#addThreads').value = String(settings.threads || 8);
});
api.onPromptAdd((p) => ready.then(() => { load(p); fit(); }));

// 窗口高度跟着内容走：多链接时隐藏文件名一行、提示文字换行等都会自动调整
function fit() {
  requestAnimationFrame(() => api.fitWindow(document.getElementById('addForm').getBoundingClientRect().height + 2));
}
new ResizeObserver(fit).observe(document.getElementById('addForm'));
