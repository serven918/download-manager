'use strict';
/* global $, $$, store, settings, saveSettings, fmtSize, esc, toast, confirmBox, tabs, active, isWeb, navigate, makeTab, openSpecial,
   bookmarks, setBookmarks, toggleStar, clearData, playSniffed, HISTORY, BOOKMARKS, NTP */
// DM-player 工具栏的下拉面板：历史记录、书签、本页视频和音频、下载；打开 DM；检查更新

// ================= 通用下拉面板 =================
const dd = $('#dropdown');
let ddOwner = null;
function openDropdown(btn, build, width = 380) {
  if (ddOwner === btn && !dd.hidden) return closeDropdown();
  ddOwner = btn;
  dd.innerHTML = '';
  dd.style.width = width + 'px';
  build(dd);
  dd.hidden = false;
  const r = btn.getBoundingClientRect();
  dd.style.top = r.bottom + 4 + 'px';
  dd.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, r.right - width)) + 'px';
  btn.classList.add('open');
  const i = $('input', dd);
  if (i) setTimeout(() => i.focus(), 0);
}
function closeDropdown() {
  dd.hidden = true;
  if (ddOwner) ddOwner.classList.remove('open');
  ddOwner = null;
}
document.addEventListener('mousedown', (e) => { if (!dd.hidden && !dd.contains(e.target) && !(ddOwner && ddOwner.contains(e.target))) closeDropdown(); });
// 点到网页里（webview 的点击不会传到外面）或切到别的窗口时也关掉
document.addEventListener('focusin', (e) => { if (!dd.hidden && e.target.tagName === 'WEBVIEW') closeDropdown(); });
window.addEventListener('blur', () => setTimeout(() => { if (document.activeElement && document.activeElement.tagName === 'WEBVIEW') closeDropdown(); }, 0));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !dd.hidden) closeDropdown(); });

const hostOf = (u) => { try { return new URL(u).hostname; } catch (_) { return ''; } };
const favOf = (u) => { const h = hostOf(u); return h ? `https://${h}/favicon.ico` : ''; };
function when(at) {
  const d = new Date(at), now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return hm;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return '昨天 ' + hm;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
/** 一行网址：图标、标题、网址、右边的时间和删除按钮 */
function linkRow(item, right, onDel) {
  const r = document.createElement('div');
  r.className = 'dd-row';
  r.title = item.title + '\n' + item.url;
  r.innerHTML = `<img class="dd-fav" src="${esc(favOf(item.url))}" alt="" onerror="this.style.visibility='hidden'">
    <div class="dd-main"><div class="dd-t">${esc(item.title || item.url)}</div><div class="dd-u">${esc(hostOf(item.url) || item.url)}</div></div>
    ${right ? `<span class="dd-time">${esc(right)}</span>` : ''}<button class="dd-x" title="删除">✕</button>`;
  r.onclick = (e) => {
    if (e.target.closest('.dd-x')) return;
    closeDropdown();
    if (e.ctrlKey || e.button === 1) makeTab(item.url, { background: true }); else navigate(item.url, active && !active.pinned ? active : null);
  };
  r.onauxclick = (e) => { if (e.button === 1) { closeDropdown(); makeTab(item.url, { background: true }); } };
  $('.dd-x', r).onclick = (e) => { e.stopPropagation(); onDel(); };
  return r;
}

// ================= 历史记录 =================
$('#btnHist').onclick = () => openDropdown($('#btnHist'), (box) => {
  box.innerHTML = `<div class="dd-head"><b>历史记录</b><span class="grow"></span><button class="dd-link" data-a="clear">清除浏览数据</button></div>
    <input class="dd-search" placeholder="搜索历史记录"><div class="dd-list"></div>
    <div class="dd-foot"><button class="dd-link" data-a="all">查看全部历史记录（Ctrl+H）</button></div>`;
  const list = $('.dd-list', box), input = $('.dd-search', box);
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const h = store.get('history', []);
    const rows = h.filter((x) => !q || (x.title + x.url).toLowerCase().includes(q)).slice(0, 60);
    list.innerHTML = rows.length ? '' : '<div class="dd-empty">没有历史记录</div>';
    let group = '';
    for (const x of rows) {
      const g = when(x.at).includes(':') && !when(x.at).startsWith('昨天') ? '今天' : when(x.at).startsWith('昨天') ? '昨天' : '更早';
      if (g !== group) { group = g; const s = document.createElement('div'); s.className = 'dd-group'; s.textContent = g; list.appendChild(s); }
      list.appendChild(linkRow(x, when(x.at), () => {
        store.set('history', store.get('history', []).filter((y) => !(y.url === x.url && y.at === x.at)));
        draw();
      }));
    }
  };
  input.oninput = draw;
  draw();
  $('[data-a=all]', box).onclick = () => { closeDropdown(); openSpecial(HISTORY); };
  $('[data-a=clear]', box).onclick = () => { closeDropdown(); clearData(); };
});

// ================= 书签 =================
$('#btnBm').onclick = () => openDropdown($('#btnBm'), (box) => {
  const web = isWeb(active) && active.wv;
  box.innerHTML = `<div class="dd-head"><b>书签</b><span class="grow"></span>${web ? '<button class="dd-link" data-a="star"></button>' : ''}</div>
    <input class="dd-search" placeholder="搜索书签"><div class="dd-list"></div>
    <div class="dd-foot"><button class="dd-link" data-a="all">书签管理器（Ctrl+Shift+O）</button><span class="grow"></span><button class="dd-link" data-a="import">导入书签…</button></div>`;
  const list = $('.dd-list', box), input = $('.dd-search', box);
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const rows = bookmarks().filter((x) => !q || (x.title + x.url).toLowerCase().includes(q));
    list.innerHTML = rows.length ? '' : `<div class="dd-empty">${q ? '没有找到' : '还没有书签。打开网页后点地址栏里的 ☆ 收藏'}</div>`;
    for (const x of rows) list.appendChild(linkRow(x, '', () => { setBookmarks(bookmarks().filter((y) => y.url !== x.url)); draw(); }));
    const st = $('[data-a=star]', box);
    if (st) st.textContent = bookmarks().some((b) => b.url === active.url) ? '★ 已收藏本页' : '☆ 收藏本页';
  };
  input.oninput = draw;
  draw();
  const st = $('[data-a=star]', box);
  if (st) st.onclick = () => {
    if (!bookmarks().some((b) => b.url === active.url)) { setBookmarks([...bookmarks(), { title: active.title || active.url, url: active.url }]); toast('已添加书签'); }
    else toggleStar();
    draw();
  };
  $('[data-a=all]', box).onclick = () => { closeDropdown(); openSpecial(BOOKMARKS); };
  $('[data-a=import]', box).onclick = () => { closeDropdown(); importBookmarks(); };
});

// ================= 本页的视频和音频 =================
const AUDIO_EXT = /^(mp3|m4a|aac|flac|ogg|oga|opus|wav|wma)$/i;
function mediaInfo(s) {
  const p = s.url.split(/[?#]/)[0];
  let ext = ((p.match(/\.([a-z0-9]{2,5})$/i) || [])[1] || '').toLowerCase();
  const hls = /m3u8|mpegurl/i.test(ext + s.type);
  if (hls) ext = 'm3u8';
  if (!ext) ext = /^audio\//.test(s.type) ? (s.type.split('/')[1] || 'mp3').replace('mpeg', 'mp3') : 'mp4';
  const audio = AUDIO_EXT.test(ext) || /^audio\//.test(s.type);
  let name = '';
  try { name = decodeURIComponent(p.split('/').pop() || ''); } catch (_) { name = p.split('/').pop() || ''; }
  return { ext, hls, audio, name, kind: hls ? '视频流' : audio ? '音频' : '视频' };
}
/** 网页标题当文件名用：去掉“短剧视频 在线观看 | 某某短剧”这类字（titleclean.js，和安卓一样） */
function pageTitle(t) { return TitleClean.clean(t.title || '') || '视频'; }
/** 已经用过的文件名：下载文件夹（DM-player、电脑 DM）里的、隐藏的、播放列表里的，加上这次已经起过的（同时下好几个不撞号） */
const reservedNames = new Set();
async function usedNames() {
  let names = [];
  try { names = await window.dmp.existingNames(settings.downloadDir || await window.dmp.defaultDlDir()); } catch (_) { /* 读不到就只看播放列表 */ }
  return [...names, ...store.get('playlist', []).map((x) => x.name), ...reservedNames];
}
/** 视频起名：网页标题（去掉“短剧视频 在线观看”这类字）+ 集数，小李-第1集、小李-第2集…；已经有“小李5”就从第6集接着编（nameseq.js，和安卓一样） */
async function saveName(t, s, m) {
  const name = NameSeq.single(pageTitle(t), await usedNames()) + '.' + (m.hls ? 'mp4' : m.ext);
  reservedNames.add(name);
  return name;
}
/** DM-player 自己下载（不需要 DM） */
async function downloadMedia(t, s, _i, name) {
  const m = mediaInfo(s);
  const n = name || await saveName(t, s, m);
  await window.dmp.mediaDownload({ url: s.url, referer: s.referer || t.url, name: n, isHls: m.hls });
  toast(`开始下载：${n}`);
}
async function downloadWithDM(t, s, i) {
  const m = mediaInfo(s);
  const name = await saveName(t, s, m);
  const ok = await window.dmp.sendToDM({ url: s.url, referer: s.referer || t.url, filename: name, kind: m.hls ? 'hls' : 'file' });
  if (ok) return toast('已交给 DM 下载：' + name);
  toast('没能连上 DM，改用 DM-player 自己下载', 3200);
  downloadMedia(t, s, i, name);
}

/**
 * 网页里视频右上角的下载图标：只下载这一个视频。
 * 地址是 http 的直接用；不是的（网页用视频流放的），按时长在检测到的里面认出是哪一个；认不出来就打开列表让你选。
 */
async function downloadThis(t, src, dur) {
  if (!t || !isWeb(t)) return;
  let s = src ? t.sniffed.find((x) => x.url === src) || (t.seenAll || []).find((x) => x.url === src) || { url: src, type: '', size: 0, referer: t.url } : null;
  if (!s) {
    const raw = [...t.sniffed];
    if (!raw.length) return toast('还没有检测到这个视频的地址，先在网页里点播放，再点下载图标', 3600);
    if (raw.length > 1) toast('正在识别是哪个视频…');
    const infos = await window.dmp.sniffInfo(t.wcId, raw.map((x) => x.url));
    const items = DMRedetect.arrange(raw, infos, dur);
    const hit = items.find((x) => x.playing) || (items.length === 1 ? items[0] : null);
    if (!hit) {
      if (t === active) { toast('认不出是哪一个，请在列表里选', 3200); openDropdown($('#btnSniff'), (box) => drawSniff(box), 460); }
      return;
    }
    s = hit.s;
  }
  downloadWithDM(t, s, 0);
}

/** 网页里正在播放的视频有多长（秒），用来认出列表里哪个是它 */
async function playingSeconds(t) {
  try {
    return await t.wv.executeJavaScript("(function(){var b=0;document.querySelectorAll('video,audio').forEach(function(v){if(isFinite(v.duration)&&v.duration>0&&(!v.paused||b===0))b=v.duration;});return b;})()", true) || 0;
  } catch (_) { return 0; }
}

/**
 * “视频”按钮的下拉：本页的视频和音频（和安卓 DM 浏览器的“本页检测到”一样）
 * 按检测到的先后排；同一个视频的总列表和画质只留一项；说明里有“正在播放”、画质、时长、“可能是广告”；
 * “清除重新检测”：清空列表，不用重新播放，马上找出网页里正在播放的那一个。
 */
$('#btnSniff').onclick = () => openDropdown($('#btnSniff'), (box) => drawSniff(box), 460);
async function drawSniff(box) {
  const t = active;
  const raw = t && isWeb(t) ? [...t.sniffed] : [];
  const infos = raw.length ? await window.dmp.sniffInfo(t.wcId, raw.map((s) => s.url)) : {};
  const sec = raw.length ? await playingSeconds(t) : 0;
  if (ddOwner !== $('#btnSniff') || dd.hidden || t !== active) return; // 等的时候关掉了
  const items = DMRedetect.arrange(raw, infos, sec);
  const list = items.map((x) => x.s);
  box.innerHTML = `<div class="dd-head"><b>本页的视频和音频${list.length > 1 ? '（全集）' : ''}</b><span class="grow"></span><span class="muted">${list.length ? list.length + ' 个' : ''}</span>
    ${t && isWeb(t) && (t.seenAll || []).length ? '<button class="btn small" data-a="redetect" title="清空列表，马上重新找出网页里正在播放的视频（不用重新播放）">清除重新检测</button>' : ''}
    ${list.length > 1 ? '<button class="btn small" data-all="dm" title="列表从上到下就是第 1 集到第 N 集，一次交给 DM 按顺序下载；已经下过的集跳过">全集下载</button>' : ''}</div><div class="dd-list media"></div>
    <div class="dd-foot muted small">“DM 下载”只下这一个（网页里视频右上角的下载图标也是）；“全集下载”按第 1 集到第 N 集的顺序下载，已经下过的集跳过</div>`;
  const el = $('.dd-list', box);
  box.querySelectorAll('[data-all]').forEach((b) => { b.onclick = () => { closeDropdown(); downloadAll(t, list); }; });
  const rd = $('[data-a=redetect]', box);
  if (rd) rd.onclick = () => redetectSniff(t, box);
  if (!list.length) {
    el.innerHTML = '<div class="dd-empty">这个网页还没有检测到视频或音频。<br>在网页里点播放后，这里会自动出现。</div>';
    return;
  }
  items.slice(0, 100).forEach((it, i) => {
    const s = it.s;
    const m = mediaInfo(s);
    const r = document.createElement('div');
    r.className = 'dd-media' + (it.playing ? ' playing' : '');
    r.title = s.url;
    r.dataset.ext = m.ext;
    // 地址里没有正常文件名的（一串编号）用网页标题显示
    const name = !m.name || /^[0-9a-f_-]{12,}(\.\w+)?$/i.test(m.name) || !/\.\w{2,5}$/.test(m.name) ? pageTitle(t) : m.name;
    const lab = DMRedetect.label(it).map((x) => `<span>${esc(x)}</span>`).join(' · '); // 一段一段翻译
    r.innerHTML = `${list.length > 1 ? `<span class="epn" title="第 ${i + 1} 集">${i + 1}</span>` : ''}<span class="kind ${m.audio ? 'a' : m.hls ? 'h' : 'v'}">${m.kind}</span>
      <div class="dd-main"><div class="dd-t" data-no-tr>${esc(name)}</div><div class="dd-u">${lab ? `<span class="lab">${lab}</span> · ` : ''}${m.ext.toUpperCase()}${s.size ? ' · ' + fmtSize(s.size) : ''} · <span data-no-tr>${esc(hostOf(s.url))}</span></div></div>
      <div class="acts"><button data-a="play" title="用 DM-player 播放">▶</button><button data-a="dm" class="pri" title="交给 DM 多线程下载">DM 下载</button><button data-a="copy" title="复制地址">复制</button></div>`;
    r.onclick = (e) => {
      const a = e.target.closest('button');
      if (!a) return;
      const n = list.length > 1 ? i : 0;
      if (a.dataset.a === 'play') { closeDropdown(); playSniffed(s, pageTitle(t)); }
      else if (a.dataset.a === 'dm') downloadWithDM(t, s, n);
      else navigator.clipboard.writeText(s.url).then(() => toast('已复制地址'));
    };
    el.appendChild(r);
  });
}
/** 清除重新检测：从这个网页加载过的里面挑出正在播放的（看网页在下载哪个视频流的分片），再加上网页里正在播放的视频地址 */
async function redetectSniff(t, box) {
  const seen = t.seenAll || [];
  const picked = await window.dmp.sniffRedetect(t.wcId, seen.map((s) => s.url));
  t.sniffed = seen.filter((s) => picked.includes(s.url));
  try {
    const srcs = await t.wv.executeJavaScript("[...document.querySelectorAll('video,audio')].filter(function(v){return !v.paused||(v.played&&v.played.length)}).map(function(v){return v.currentSrc||v.src}).filter(function(u){return /^https?:/i.test(u)})", true);
    for (const u of srcs || []) if (!t.sniffed.some((x) => x.url === u)) t.sniffed.push(seen.find((x) => x.url === u) || { url: u, type: '', size: 0, referer: t.url });
  } catch (_) { /* 网页还没好 */ }
  updateSniff();
  toast(t.sniffed.length ? `已清除，重新检测到 ${t.sniffed.length} 个视频` : '已清除，网页里现在没有在播放的视频，播放后会自动检测到', 3200);
  drawSniff(box);
}

/**
 * 全集下载：列表从上到下就是第 1 集到第 N 集，一次交给 DM 按顺序下载。
 * 已经下过的集（全部 + 隐藏里有“名字-第3集”这样的）跳过，只下没下过的（例如连续剧更新到第 4 集，前 3 集不再下）。
 * 名字后面选“无”就是“名字1、名字2…”。
 */
async function downloadAll(t, list) {
  const def = pageTitle(t) || '视频';
  const used = await usedNames();
  const clean = (v) => (v || '').trim().replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_') || def;
  const plan = (body) => NameSeq.series(clean(body.querySelector('[data-key=name]').value), list.length, used, body.querySelector('[data-key=ep]').value === 'none');
  // 下面的提示跟着名字和“第N集 / 无”变：哪些集已经下过（跳过），要下哪些
  const preview = (body) => {
    const sr = plan(body), todo = sr.filter((x) => x.name), skip = sr.filter((x) => !x.name).map((x) => x.ep);
    let h = body.querySelector('.ep-hint');
    if (!h) { h = document.createElement('p'); h.className = 'm-text ep-hint'; body.appendChild(h); }
    h.textContent = skip.length ? `第 ${eps(skip)} 集已经下过，跳过；` : '';
    h.append(todo.length ? `按顺序下载 ${todo.length} 集：` : '全部都已经下过了');
    const sp = document.createElement('span');
    sp.dataset.noTr = ''; // 文件名不翻译
    sp.textContent = todo.slice(0, 3).map((x) => x.name).join('、') + (todo.length > 3 ? '…' : '');
    h.appendChild(sp);
  };
  const r = await ask(`全集下载（${list.length} 集）`, [
    { key: 'name', label: '文件名（第几集按列表从上到下：第 1 集到第 ' + list.length + ' 集）', value: def, onChange: (b) => { if (b.querySelector('[data-key=ep]')) preview(b); } },
    { key: 'ep', label: '名字后面', value: settings.epMode === 'none' ? 'none' : 'ep', options: [{ value: 'ep', label: '第N集（名字-第1集、名字-第2集…）' }, { value: 'none', label: '无（名字1、名字2…）' }], onChange: preview },
  ], '交给 DM');
  if (!r) return;
  const none = r.ep === 'none';
  saveSettings({ epMode: none ? 'none' : 'ep' }); // 记住这次选的
  const sr = NameSeq.series(clean(r.name), list.length, await usedNames(), none);
  const items = [];
  list.forEach((s, i) => { if (!sr[i].name) return; const m = mediaInfo(s); items.push({ url: s.url, filename: `${sr[i].name}.${m.hls ? 'mp4' : m.ext}`, kind: m.hls ? 'hls' : 'file' }); });
  if (!items.length) return toast(`全部 ${list.length} 集都已经下过了`, 3200);
  for (const x of items) reservedNames.add(x.filename);
  const skipped = list.length - items.length;
  toast('正在交给 DM…');
  const ok = await window.dmp.sendBatchToDM({ items, referer: (list[0] && list[0].referer) || t.url });
  toast(ok ? `已交给 DM ${items.length} 集，按顺序下载${skipped ? `（跳过已经下过的 ${skipped} 集）` : ''}` : '没能连上 DM，请先打开 DM 再试', 4000);
}
/** [1,2,3,5] → “1~3、5” */
function eps(a) {
  const out = [];
  for (let i = 0; i < a.length; i++) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; out.push(j > i ? `${a[i]}~${a[j]}` : String(a[i])); i = j; }
  return out.join('、');
}
const dlWaiters = new Map();
function waitDl(id) {
  const d = dls.get(id);
  if (d && d.state && d.state !== 'running') return Promise.resolve(d.state);
  return new Promise((resolve) => dlWaiters.set(id, resolve));
}

// ================= 下载 =================
const dls = new Map(); // id -> 下载状态
window.dmp.onMediaDl((d) => {
  const old = dls.get(d.id) || {};
  dls.set(d.id, { ...old, ...d });
  if (d.state && d.state !== 'running' && dlWaiters.has(d.id)) { dlWaiters.get(d.id)(d.state); dlWaiters.delete(d.id); }
  if (d.state === 'done' && old.state !== 'done') toast(`下载完成：${d.name}`, 3500);
  if (d.state === 'error') toast(`下载失败：${d.error}`, 4000);
  updateDlButton();
  if (ddOwner === $('#btnDl') && !dd.hidden) drawDownloads();
});
function updateDlButton() {
  const running = [...dls.values()].filter((d) => d.state === 'running').length;
  $('#dlCount').textContent = running ? String(running) : '';
  $('#btnDl').classList.toggle('busy', running > 0);
}
function drawDownloads() {
  const el = $('.dd-list', dd);
  if (!el) return;
  const items = [...dls.values()].reverse();
  el.innerHTML = items.length ? '' : '<div class="dd-empty">还没有下载。点工具栏的“视频”按钮，可以下载网页里的视频和音频。</div>';
  for (const d of items) {
    const r = document.createElement('div');
    r.className = 'dd-dl ' + d.state;
    let pct = d.total ? d.done / d.total : d.segs ? d.seg / d.segs : 0;
    if (d.state === 'done') pct = 1;
    const info = d.state === 'done' ? '已完成' + (d.done ? ' · ' + fmtSize(d.done) : '')
      : d.state === 'error' ? '失败：' + d.error : d.state === 'canceled' ? '已取消'
        : `${fmtSize(d.done || 0)}${d.total ? ' / ' + fmtSize(d.total) : ''}${d.segs ? ` · 第 ${d.seg}/${d.segs} 段` : ''}${d.speed ? ' · ' + fmtSize(d.speed) + '/s' : ''}`;
    r.innerHTML = `<div class="dd-main"><div class="dd-t">${esc(d.name)}</div><div class="bar"><i style="width:${Math.round(pct * 100)}%"></i></div><div class="dd-u">${esc(info)}</div></div>
      <div class="acts">${d.state === 'running' ? '<button data-a="cancel">取消</button>' : ''}${d.state === 'done' ? '<button data-a="open" class="pri">打开</button><button data-a="folder">文件夹</button>' : ''}${d.state !== 'running' ? '<button data-a="del" title="从列表里去掉">✕</button>' : ''}</div>`;
    r.onclick = (e) => {
      const a = e.target.closest('button');
      if (!a) return;
      if (a.dataset.a === 'cancel') window.dmp.mediaCancel(d.id);
      else if (a.dataset.a === 'open') { closeDropdown(); playFile(d.file); }
      else if (a.dataset.a === 'folder') window.dmp.showItem(d.file);
      else { dls.delete(d.id); drawDownloads(); updateDlButton(); }
    };
    el.appendChild(r);
  }
}
function playFile(f) {
  activate(tabs.find((x) => x.pinned)); // eslint-disable-line no-undef
  player.addItems([f], true); // eslint-disable-line no-undef
}
$('#btnDl').onclick = () => openDropdown($('#btnDl'), (box) => {
  box.innerHTML = `<div class="dd-head"><b>下载</b><span class="grow"></span><button class="dd-link" data-a="clear">清除已完成</button></div><div class="dd-list"></div>
    <div class="dd-foot"><button class="dd-link" data-a="dir">打开下载文件夹</button><span class="grow"></span><button class="dd-link" data-a="dm">打开 DM 下载器</button></div>`;
  drawDownloads();
  $('[data-a=clear]', box).onclick = () => { for (const [k, d] of dls) if (d.state !== 'running') dls.delete(k); drawDownloads(); updateDlButton(); };
  $('[data-a=dir]', box).onclick = async () => window.dmp.openPath(settings.downloadDir || await window.dmp.defaultDlDir());
  $('[data-a=dm]', box).onclick = () => { closeDropdown(); openDM(); };
}, 420);

// ================= 打开 DM 下载器 =================
async function openDM() {
  toast('正在打开 DM…');
  const r = await window.dmp.openDM();
  if (r === 'shown' || r === 'started') return toast(r === 'shown' ? '已打开 DM 下载器' : '正在启动 DM 下载器…');
  if (await confirmBox('这台电脑上没有找到 DM 下载器。要去下载安装 DM 吗？', '去下载')) {
    makeTab('https://github.com/serven918/download-manager/tree/main/release');
  }
}

// ================= 检查更新 =================
let updInfo = null;
function showUpdate(r, forced) {
  updInfo = r;
  let box = $('#updBox');
  if (!box) { box = document.createElement('div'); box.id = 'updBox'; document.body.appendChild(box); }
  const notes = (r.notes || []).map((e) => `<div class="ver">v${esc(e.version)} <small>${esc(e.date)}</small></div><ul>${e.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`).join('');
  box.innerHTML = `<div class="upd-card"><div class="upd-top"><img src="assets/icon.png" alt=""><div><h3>发现新版本 v${esc(r.latest)}</h3><div class="muted">当前版本 v${esc(r.current)}</div></div></div>
    <div class="upd-notes">${notes || '<div class="muted">新版本已发布</div>'}</div>
    <div class="upd-prog" hidden><div class="bar"><i></i></div><span></span></div>
    <div class="actions">${forced ? '' : '<button class="btn" data-a="later">以后再说</button>'}<button class="btn primary" data-a="go">立即更新</button></div></div>`;
  box.hidden = false;
  box.onclick = null; // 更新提示不能点旁边关掉
  const later = $('[data-a=later]', box);
  if (later) later.onclick = () => { box.hidden = true; };
  $('[data-a=go]', box).onclick = async (e) => {
    e.currentTarget.disabled = true;
    e.currentTarget.textContent = '正在下载…';
    if (later) later.hidden = true;
    $('.upd-prog', box).hidden = false;
    updDone = false;
    const res = await window.dmp.installUpdate(r);
    updDone = true; // 之后迟到的进度消息不再覆盖结果
    if (!res.ok) {
      $('.upd-prog span', box).textContent = '更新失败：' + res.error;
      e.target.disabled = false;
      e.target.textContent = '重试';
    } else {
      $('.upd-prog span', box).textContent = '下载完成，正在安装新版本…';
    }
  };
}
/** 关于 DM-player（标题栏右边，最小化按钮左边）：版本、简介、检查更新 */
async function showAbout() {
  let box = $('#updBox');
  if (!box) { box = document.createElement('div'); box.id = 'updBox'; document.body.appendChild(box); }
  const v = await window.dmp.version();
  box.innerHTML = `<div class="upd-card about-card"><img class="logo" src="assets/icon.png" alt="">
    <button class="x-close" data-a="close" title="关闭">✕</button>
    <h3>DM-player</h3><div class="ver-line"><span class="ver-pill">v${esc(v)}</span><span class="dev">开发者 serven918</span></div>
    <p class="intro">视频播放器 + 浏览器。DM（Download Manager）的姊妹软件，<br>网页里的视频可以直接播放、交给 DM 多线程下载。</p>
    <button class="share-big" data-a="share"><svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg><span><b>分享 DM-player 给朋友</b><small>复制介绍和下载地址，粘贴到微信、QQ 发出去</small></span></button>
    <div class="about-rows">
      <div class="about-row"><div class="grow">检查更新<span class="sub updmsg">打开软件时会自动检查，也可以立即检查</span></div><button class="btn primary" data-a="update">检查更新</button></div>
      <div class="about-row"><div class="grow">导出日志<span class="sub">遇到问题时导出发给开发者（只存在这台电脑上，不会自动上传）</span></div><button class="btn" data-a="log">导出日志</button></div>
    </div>
    </div>`;
  box.hidden = false;
  box.onclick = (e) => { if (e.target === box) box.hidden = true; };
  $('[data-a=close]', box).onclick = () => { box.hidden = true; };
  $('[data-a=share]', box).onclick = async () => {
    const text = 'DM-player：视频播放器 + 浏览器，网页里的视频可以直接播放，也能交给 DM 多线程下载。\n'
      + 'DM-player、电脑版 DM、安卓版都可以在这里下载：\nhttps://github.com/serven918/download-manager/tree/main/release';
    try { await navigator.clipboard.writeText(text); toast('已复制分享内容，粘贴到微信、QQ 发给朋友就行'); } catch (e) { toast('复制失败：' + e.message); }
  };

  $('[data-a=log]', box).onclick = async () => { try { toast('日志已保存到：' + await window.dmp.exportLog()); } catch (e) { toast('导出日志失败：' + e.message); } };
  $('[data-a=update]', box).onclick = async (e) => {
    const btn = e.currentTarget, msg = $('.updmsg', box);
    btn.disabled = true; btn.textContent = '正在检查…';
    const r = await window.dmp.checkUpdate();
    btn.disabled = false; btn.textContent = '检查更新';
    msg.classList.toggle('err', !r.ok);
    if (!r.ok) { msg.textContent = r.error; return; }
    if (!r.newer) { msg.textContent = `已是最新版本（v${r.current}）`; toast('已是最新版本'); return; }
    msg.textContent = `发现新版本 v${r.latest}`;
    showUpdate(r, false);
  };
}
/** 我的软件（标题栏“帮助”前面）：介绍三款软件，点“下载”在 DM-player 的浏览器里打开下载页 */
function showApps() {
  let box = $('#updBox');
  if (!box) { box = document.createElement('div'); box.id = 'updBox'; document.body.appendChild(box); }
  box.innerHTML = `<div class="upd-card about-card apps-card"><button class="x-close" data-a="close" title="关闭">✕</button>
    <h3>我的软件</h3><p class="intro">都是 serven918 开发的，免费无广告，下载页里总是最新版。</p>
    <div class="about-apps">
      <div class="app-card"><img src="assets/icon.png" alt=""><div class="grow"><b>DM-player 播放器</b><small>视频播放器 + 浏览器：常见格式都能放，网页视频直接播放、交给 DM 下载，可以隐藏视频</small></div><button class="btn" data-dl="player">下载</button></div>
      <div class="app-card"><span class="app-ico dm">↓</span><div class="grow"><b>Download Manager（DM）电脑版</b><small>多线程下载器：网页视频一键下载、断点续传、m3u8 视频流、桌面悬浮窗、浏览器扩展</small></div><button class="btn" data-dl="dm">下载</button></div>
      <div class="app-card"><span class="app-ico android">A</span><div class="grow"><b>DM 安卓版</b><small>手机上的下载器 + 浏览器 + 播放器：网页视频下载、广告拦截、隐藏视频</small></div><button class="btn" data-dl="android">下载</button></div>
    </div></div>`;
  box.hidden = false;
  box.onclick = (e) => { if (e.target === box) box.hidden = true; };
  $('[data-a=close]', box).onclick = () => { box.hidden = true; };
  box.querySelectorAll('[data-dl]').forEach((b) => { b.onclick = () => { box.hidden = true; makeTab('https://github.com/serven918/download-manager/tree/main/release'); }; });
}
$('#tbApps').onclick = () => showApps();
$('#tbAbout').onclick = () => showAbout();
$('#tbHelp').onclick = () => openSpecial(HELP); // 使用说明

let updDone = false;
window.dmp.onUpdateProgress((p) => {
  const box = $('#updBox');
  if (!box || updDone) return;
  const pct = p.total ? Math.round(p.done / p.total * 100) : 0;
  $('.upd-prog i', box).style.width = pct + '%';
  $('.upd-prog span', box).textContent = `${fmtSize(p.done)}${p.total ? ' / ' + fmtSize(p.total) : ''}${p.speed ? ' · ' + fmtSize(p.speed) + '/s' : ''}`;
});
// 打开软件时发现新版本：提醒并更新（和 DM 一样，需要先更新才能继续用）
window.dmp.onUpdateAvailable((r) => showUpdate(r, true));
window.__dmpPanels = { openDropdown, closeDropdown, dls, showUpdate, showAbout, showApps, downloadAll, downloadMedia, openDM, mediaInfo, get updInfo() { return updInfo; } };
void NTP;

// ================= 扩展程序 =================
/* global EXTENSIONS, render */
const DM_EXT_ICON = 'assets/icon.png';
$('#btnExt').onclick = () => openDropdown($('#btnExt'), async (box) => {
  box.innerHTML = `<div class="dd-head"><b>扩展程序</b></div><div class="dd-list ext"></div>
    <div class="dd-foot"><button class="dd-link" data-a="manage">管理扩展程序</button><span class="grow"></span><button class="dd-link" data-a="import">从 Chrome 导入</button></div>`;
  $('[data-a=manage]', box).onclick = () => { closeDropdown(); openSpecial(EXTENSIONS); };
  $('[data-a=import]', box).onclick = () => { closeDropdown(); openSpecial(EXTENSIONS); setTimeout(importFromChrome, 200); };
  const el = $('.dd-list', box);
  const list = (await window.dmp.extList()).filter((x) => x.enabled);
  renderExtPins();
  // 内置的 DM 扩展功能
  const dmRow = document.createElement('div');
  dmRow.className = 'dd-row';
  dmRow.innerHTML = `<img class="dd-fav big" src="${DM_EXT_ICON}" alt=""><div class="dd-main"><div class="dd-t">DM 下载助手（内置）</div><div class="dd-u">${settings.sendToDM ? '网页下载交给 DM · 检测视频音频' : '已关闭“下载交给 DM”'}</div></div>`;
  dmRow.onclick = () => { closeDropdown(); openSpecial(EXTENSIONS); };
  el.appendChild(dmRow);
  for (const x of list) {
    const r = document.createElement('div');
    r.className = 'dd-row';
    r.title = x.description;
    r.innerHTML = `<img class="dd-fav big" src="${x.icon || DM_EXT_ICON}" alt=""><div class="dd-main"><div class="dd-t">${esc(x.name)}</div><div class="dd-u">${x.error ? '加载失败' : isAdBlocker(x) && x.unsupported.length && !x.rules ? '⚠ 拦截功能可能用不了' : x.popup ? '点一下打开' + (x.unsupported && x.unsupported.length ? '（部分功能可能用不了）' : '') : x.sidePanel ? '点一下打开侧边栏' : x.options ? '点一下打开选项' : '在网页里自动运行'}</div></div>`;
    r.onclick = () => { closeDropdown(); runExt(x, $('#btnExt')); };
    // 和 Chrome 一样：图钉 = 固定到工具栏
    const pin = document.createElement('button');
    pin.className = 'ib small ext-pin' + (extPinned(x) ? ' on' : '');
    pin.title = extPinned(x) ? '从工具栏取消固定' : '固定到工具栏';
    pin.innerHTML = PIN_SVG;
    pin.onclick = (e) => { e.stopPropagation(); setExtPinned(x, !extPinned(x)); pin.classList.toggle('on', extPinned(x)); pin.title = extPinned(x) ? '从工具栏取消固定' : '固定到工具栏'; };
    r.appendChild(pin);
    el.appendChild(r);
  }
  if (!list.length) {
    const e = document.createElement('div');
    e.className = 'dd-empty';
    e.innerHTML = '还没有安装其他扩展程序。<br>可以把 Chrome 里装好的扩展导入进来。';
    el.appendChild(e);
  }
}, 340);

/** 点扩展：有弹窗就弹出（在 anchor 下面），没有就打开侧边栏 / 选项 */
async function runExt(x, anchor) {
  const rr = (anchor || $('#btnExt')).getBoundingClientRect();
  if (x.popup && await window.dmp.extPopup(x.key, Math.max(rr.right, 360) - 360, rr.bottom + 4, active && active.wcId)) return;
  if (x.id && await window.dmp.extAction(x.id, active && active.wcId)) return; // 打开了侧边栏
  if (x.sidePanel || x.actionOnly) { toast(`已通知“${x.name}”`); return; }
  if (x.options && x.id) makeTab(`chrome-extension://${x.id}/${x.options.replace(/^\//, '')}`);
  else toast(`“${x.name}”没有弹出窗口，它会在网页里自动运行`);
}
// ---- 固定到工具栏：设置里记着每个扩展显不显示；没设置过的，有弹出窗口的默认显示 ----
const PIN_SVG = '<svg viewBox="0 0 24 24"><path d="M16 9V4h1V2H7v2h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z"/></svg>';
function extPinned(x) { const m = settings.extPinned || {}; return Object.prototype.hasOwnProperty.call(m, x.key) ? !!m[x.key] : !!x.popup; }
function setExtPinned(x, on) { saveSettings({ extPinned: Object.assign({}, settings.extPinned || {}, { [x.key]: !!on }) }); renderExtPins(); }
async function renderExtPins() {
  const box = $('#extPins');
  if (!box) return;
  let list = [];
  try { list = (await window.dmp.extList()).filter((x) => x.enabled && !x.error && extPinned(x)); } catch (_) { /* ignore */ }
  box.innerHTML = '';
  for (const x of list) {
    const b = document.createElement('button');
    b.className = 'ib ext-tb';
    b.title = x.name;
    b.dataset.noTr = '1';
    b.innerHTML = `<img src="${x.icon || DM_EXT_ICON}" alt="">`;
    b.onclick = () => runExt(x, b);
    b.oncontextmenu = (e) => { e.preventDefault(); setExtPinned(x, false); toast(`已从工具栏取消固定“${x.name}”，可以在扩展程序里重新固定`); };
    box.appendChild(b);
  }
}
renderExtPins();

/** 广告拦截类扩展：拦截靠 DM-player 不支持的 declarativeNetRequest，基本用不了 */
function isAdBlocker(x) { return /广告|拦截|ad ?block|adguard|ublock|ghostery|privacy badger/i.test(x.name + ' ' + x.description); }
/** 扩展用到了 DM-player 不支持的浏览器功能时的说明：广告拦截类说清楚用不了，其他的只说部分功能 */
function extWarn(x) {
  const ok = x.rules ? `<div class="ext-ok">✓ 已启用它的 ${x.rules} 条拦截规则</div>` : '';
  if (!x.unsupported || !x.unsupported.length) return ok;
  const list = esc(x.unsupported.slice(0, 4).join('、')) + (x.unsupported.length > 4 ? ' 等' : '');
  if (isAdBlocker(x) && !x.rules) return `<div class="ext-warn">⚠ 拦截广告的功能可能用不了：它用到的 ${list} DM-player 不支持。去广告也可以用工具栏的盾牌（DM-player 自带广告拦截）。</div>`;
  return ok + `<div class="ext-warn">少数功能可能用不了：DM-player 不支持它用到的 ${list}。</div>`;
}

/** chrome://extensions 页面 */
async function renderExtensions(el) {
  el.innerHTML = `<div class="listpage extpage"><h2>扩展程序</h2>
    <div class="ext-actions">
      <button class="btn primary" data-a="import">从 Chrome / Edge 导入</button>
      <button class="btn" data-a="unpacked">加载已解压的扩展程序</button>
      <button class="btn" data-a="crx">安装 .crx / .zip 文件</button>
      <button class="btn" data-a="crxsoso">去 crxsoso.com 找扩展</button>
    </div>
    <p class="muted small">国内打不开 Chrome 网上应用店时：点“去 crxsoso.com 找扩展”，在扩展页面点下载 .crx（或离线包 .zip 后用“安装 .crx / .zip 文件”），DM-player 会问你是否安装。<br>DM-player 的浏览器和 Chrome 用同一个内核，大部分扩展（广告拦截、翻译、脚本、主题网页工具等）可以直接用；少数依赖 Chrome 专有功能的扩展可能只能用一部分。</p>
    <div class="ext-grid"></div></div>`;
  $('[data-a=import]', el).onclick = importFromChrome;
  $('[data-a=unpacked]', el).onclick = async () => report(await window.dmp.extLoadUnpacked());
  $('[data-a=crx]', el).onclick = async () => report(await window.dmp.extInstallCrx());
  // 国内打不开 Chrome 网上应用店：在扩展网站上点下载 .crx，DM-player 会自动安装
  $('[data-a=crxsoso]', el).onclick = () => makeTab('https://www.crxsoso.com/');
  const grid = $('.ext-grid', el);
  const card = (icon, name, ver, desc, extra, body) => {
    const c = document.createElement('div');
    c.className = 'ext-card';
    c.innerHTML = `<div class="ext-top"><img src="${icon}" alt=""><div><div class="ext-name">${esc(name)} <small>${esc(ver)}</small></div><div class="ext-desc">${esc(desc)}</div>${extra}</div></div><div class="ext-bottom">${body}</div>`;
    grid.appendChild(c);
    return c;
  };
  // 内置：DM 下载助手（就是 DM 的浏览器扩展功能，已经做进 DM-player 里了）
  const dm = card(DM_EXT_ICON, 'DM 下载助手', '内置', '和 DM 的 Chrome 扩展一样：网页里的下载自动交给 DM 多线程下载，检测网页里的视频和音频，右键“用 DM 下载”', '<div class="ext-src">DM-player 自带</div>',
    `<button class="dd-link" data-a="opendm">打开 DM 下载器</button><span class="grow"></span><label class="switch" title="网页下载交给 DM"><input type="checkbox" ${settings.sendToDM ? 'checked' : ''}><i></i></label>`);
  $('input', dm).onchange = (e) => { saveSettings({ sendToDM: e.target.checked }); toast(e.target.checked ? '网页下载会交给 DM' : '网页下载由 DM-player 自己保存'); };
  $('[data-a=opendm]', dm).onclick = openDM;
  for (const x of await window.dmp.extList()) {
    const c = card(x.icon || DM_EXT_ICON, x.name, x.version, x.description,
      `<div class="ext-src">${x.from ? '来自 ' + esc(x.from) : ''}${x.mv ? ' · Manifest V' + x.mv : ''}${x.error ? `<span class="err"> · 加载失败：${esc(x.error)}</span>` : ''}</div>`
        + extWarn(x),
      `${x.options && x.id && x.enabled ? '<button class="dd-link" data-a="opt">选项</button>' : ''}<button class="dd-link" data-a="del">移除</button><span class="grow"></span><label class="ext-pinlbl" title="在地址栏右边的工具栏上显示这个扩展的图标"><input type="checkbox" data-a="pin" ${extPinned(x) ? 'checked' : ''}> 显示在工具栏</label><label class="switch" title="启用"><input type="checkbox" data-a="on" ${x.enabled ? 'checked' : ''}><i></i></label>`);
    if (!x.enabled) c.classList.add('off');
    $('[data-a=pin]', c).onchange = (e) => { setExtPinned(x, e.target.checked); toast(e.target.checked ? `“${x.name}”会显示在工具栏上` : `“${x.name}”不再显示在工具栏上`); };
    $('[data-a=on]', c).onchange = async (e) => { await window.dmp.extEnable(x.key, e.target.checked); toast(e.target.checked ? `已启用“${x.name}”，刷新网页后生效` : `已停用“${x.name}”`); renderExtensions(el); renderExtPins(); };
    $('[data-a=del]', c).onclick = async () => { if (await confirmBox(`移除扩展程序“${x.name}”？`, '移除')) { await window.dmp.extRemove(x.key); renderExtensions(el); renderExtPins(); } };
    const o = $('[data-a=opt]', c);
    if (o) o.onclick = () => makeTab(`chrome-extension://${x.id}/${x.options.replace(/^\//, '')}`);
  }
}
function report(r) {
  if (!r) return;
  if (r.ok) toast(`已安装“${r.name}”，刷新网页后生效`, 3500); else toast('安装失败：' + r.error, 5000);
  refreshExtPage();
}
function refreshExtPage() { for (const t of tabs) if (t.url === EXTENSIONS) render(t); renderExtPins(); }
window.dmp.onExtOpenTab((u) => { if (/^(https?|chrome-extension):/i.test(u)) makeTab(u); }); // 扩展要求打开新标签页
window.dmp.onExtChanged(refreshExtPage); // 从网页里下载 .crx 装好后刷新扩展程序页面
/** 从 Chrome / Edge 导入：列出已装的扩展，勾选后导入 */
async function importFromChrome() {
  const found = await window.dmp.extScan();
  if (!found.length) return toast('这台电脑的 Chrome / Edge 里没有找到扩展程序', 4000);
  let box = $('#extImport');
  if (!box) { box = document.createElement('div'); box.id = 'extImport'; document.body.appendChild(box); }
  box.innerHTML = `<div class="upd-card"><h3 style="margin:0 0 4px">从 Chrome / Edge 导入扩展程序</h3><div class="muted small">找到 ${found.length} 个，勾选要导入的（导入后 Chrome 里的扩展不受影响）</div>
    <div class="imp-list">${found.map((f, i) => `<label class="imp-row"><input type="checkbox" data-i="${i}" ${f.installed ? 'disabled' : 'checked'}><img src="${f.icon || DM_EXT_ICON}" alt=""><div class="dd-main"><div class="dd-t">${esc(f.name)} <small class="muted">${esc(f.version)}</small></div><div class="dd-u">${f.installed ? '已导入' : esc(f.browser) + (f.description ? ' · ' + esc(f.description) : '')}</div></div></label>`).join('')}</div>
    <div class="actions"><button class="btn" data-a="cancel">取消</button><button class="btn primary" data-a="ok">导入</button></div></div>`;
  box.hidden = false;
  $('[data-a=cancel]', box).onclick = () => { box.hidden = true; };
  $('[data-a=ok]', box).onclick = async (e) => {
    const pick = $$('input:checked:not(:disabled)', box).map((i) => found[Number(i.dataset.i)]);
    if (!pick.length) { box.hidden = true; return; }
    e.target.disabled = true;
    e.target.textContent = '正在导入…';
    const res = await window.dmp.extImport(pick);
    box.hidden = true;
    const bad = res.filter((r) => !r.ok);
    toast(`已导入 ${res.length - bad.length} 个扩展程序${bad.length ? `，${bad.length} 个加载失败（${bad.map((b) => b.name).join('、')}）` : ''}，刷新网页后生效`, 5000);
    refreshExtPage();
  };
}
window.__dmpExt = { importFromChrome, renderExtensions };
