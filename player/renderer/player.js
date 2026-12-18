'use strict';
/* global Hls, mpegts, $, $$, store, settings, saveSettings, fmtTime, fmtSize, esc, toast, ask, natural */
// DM-player 播放器：播放列表、多种格式（原生 / m3u8 / flv / ts）、进度条预览、字幕、画面调节、快捷键……

const video = $('#video');
const stage = $('#stage');
const player = (() => {
  let list = store.get('playlist', []);   // [{ url, name, path?, size?, remote?, headers? }]
  let idx = -1;
  let hls = null, mpg = null;
  /** 播放进度按视频原来的地址记：隐藏后（文件挪进隐藏文件夹、地址变了）看过的进度还在 */
  const pk = (it) => (it && (it.origUrl || it.url)) || '';
  /**
   * 再按文件指纹（大小 + 修改时间）记一份：文件在电脑上挪了位置、改了名，进度照样找得到。
   * 列表、影视、音频、隐藏里都用这一份（和安卓 DM 一样）。
   */
  let loadedFor = null; // 现在 <video> 里放的是哪一项（加载好了才算），没加载好不记进度
  const fps = new Map(); // 文件路径 → 指纹
  const fpOf = (it) => (it && it.path ? fps.get(it.path) : null);
  /** 列表上显示的进度：看到 02:08 / 05:56；看完了（离结尾不到 5 秒）显示“看完了 · 07:00”（和安卓 DM 一样） */
  const progLabel = (pos, dur) => (dur && pos >= dur - 5 ? '看完了 · ' + fmtTime(dur) : '看到 ' + fmtTime(pos) + (dur ? ' / ' + fmtTime(dur) : ''));
  const prog = {
    // 先按文件本身（指纹）找：同一个位置以前放过别的视频（删了重下、改成了以前用过的名字），按位置找会拿到那个视频的进度
    // 这个位置记的是不是现在这个文件：记的时候存了文件指纹（pfp），对不上就是换成了别的视频，不用位置上的旧记录
    same: (it) => { const f = fpOf(it), s = store.get('pfp.' + pk(it), null); return !f || !s || s === f; },
    pos: (it) => { const f = fpOf(it); if (prog.same(it) && store.get('pos.' + pk(it), null) != null) return store.get('pos.' + pk(it), 0); return f ? store.get('fpos.' + f, 0) : (prog.same(it) ? store.get('pos.' + pk(it), 0) : 0); },
    dur: (it) => { const f = fpOf(it); if (prog.same(it) && store.get('dur.' + pk(it), null) != null) return store.get('dur.' + pk(it), 0); return f ? store.get('fdur.' + f, 0) : 0; },
    /** 最后一次看的时间（看完了的也算看过） */
    seen: (it) => (prog.same(it) && store.get('seen.' + pk(it), 0)) || (fpOf(it) && store.get('fseen.' + fpOf(it), 0)) || (prog.pos(it) ? 1 : 0),
    markSeen: (it) => { const t = Date.now(); store.set('seen.' + pk(it), t); if (fpOf(it)) { store.set('fseen.' + fpOf(it), t); store.set('pfp.' + pk(it), fpOf(it)); } },
    setPos: (it, v) => { store.set('pos.' + pk(it), v); if (fpOf(it)) { store.set('fpos.' + fpOf(it), v); store.set('pfp.' + pk(it), fpOf(it)); } },
    setDur: (it, v) => { store.set('dur.' + pk(it), v); if (fpOf(it)) store.set('fdur.' + fpOf(it), v); },
    delPos: (it) => { store.del('pos.' + pk(it)); if (fpOf(it)) store.del('fpos.' + fpOf(it)); },
  };
  /** 列表里还没算过指纹的文件：算一下（算好了再画一次列表，进度条就出来了） */
  let fpBusy = false;
  async function refreshFps() {
    if (fpBusy || !window.dmp.fileFps) return;
    const need = list.filter((x) => x.path && !fps.has(x.path)).map((x) => x.path);
    if (!need.length) return;
    fpBusy = true;
    try {
      const got = await window.dmp.fileFps(need);
      let added = 0;
      for (const p of need) { fps.set(p, got[p] || ''); if (got[p]) added++; }
      // 以前只按地址记的进度：补记一份按指纹的
      for (const x of list) {
        const f = fpOf(x);
        if (!f) continue;
        const p = store.get('pos.' + pk(x), 0), d = store.get('dur.' + pk(x), 0);
        if (p && !store.get('fpos.' + f, 0)) store.set('fpos.' + f, p);
        if (d && !store.get('fdur.' + f, 0)) store.set('fdur.' + f, d);
      }
      if (added) renderList();
    } finally { fpBusy = false; }
  }
  fixSeriesOrder(); // 以前存的列表：同一组按集数排好（顺序自动修正）
  // 关窗口缩到托盘（后台运行）时：正在播的视频先暂停
  if (window.dmp.onToBackground) window.dmp.onToBackground(() => { try { if (!video.paused) video.pause(); } catch (_) { /* ignore */ } });
  // 播放画面右上角的时间和电量：每分钟更新；笔记本显示电量，台式机（一直插着电、满电）只显示时间
  (function clock() {
    let bat = null;
    if (navigator.getBattery) navigator.getBattery().then((b) => { bat = b; b.onlevelchange = b.onchargingchange = draw; draw(); }).catch(() => {});
    function draw() {
      const el = document.getElementById('stageClock');
      if (!el) return;
      const d = new Date();
      let t = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      const desktop = !bat || (bat.charging && bat.level >= 1 && bat.dischargingTime === Infinity && bat.chargingTime === 0);
      if (!desktop) t += '  ' + (bat.charging ? '⚡' : '🔋') + Math.round(bat.level * 100) + '%';
      el.textContent = t;
    }
    draw();
    const next = () => setTimeout(() => { draw(); next(); }, 60000 - Date.now() % 60000 + 200);
    next();
  })();
  let abA = null, abB = null;
  let cues = [], subName = '', subDelay = 0;
  let adj = { bright: 100, contrast: 100, sat: 100, hue: 0, rotate: 0, flip: false, zoom: 1, ratio: '' };
  let audioCtx = null, analyser = null, srcNode = null, vizOn = false;
  let shuffleBag = [];
  // 播放列表上面的切换：影视 / 音频 / 隐藏（影视、音频是同一个播放列表按类型分开显示）
  let view = 'list', mainList = null, unlocked = false;
  let selecting = false; // 多选状态：点了“多选”才显示勾选框和“全选 / 反选 / 删除 / 取消”
  let kind = store.get('plKind', 'video') === 'audio' ? 'audio' : 'video';
  const kindOf = (it) => (it && isAudio(it.name || it.path || '') ? 'audio' : 'video');
  const inKind = (it) => view !== 'list' || kindOf(it) === kind;
  /** 上一个 / 下一个只在同一类里走：放视频时是下一个视频，放音乐时是下一首 */
  const order = () => {
    if (view !== 'list') return list.map((_, i) => i);
    const k = list[idx] ? kindOf(list[idx]) : kind;
    return list.map((_, i) => i).filter((i) => kindOf(list[i]) === k);
  };
  let vaultData = { hidden: [] };

  // ================= 打开 / 播放 =================
  const isAudio = (n) => /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|wma|ape|amr)$/i.test(n || '');
  const extOf = (it) => ((it.path || it.url || '').split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';

  async function openFiles(paths, playFirst = true) {
    const items = await window.dmp.expandFiles(paths);
    if (!items.length) return toast('没有可以播放的视频或音频');
    // 只打开一个文件时，把同一个文件夹里的其他视频也放进列表（方便连续看）
    if (items.length === 1 && settings.autoFolder && items[0].path && playFirst) {
      const sib = await window.dmp.siblings(items[0].path);
      if (sib.length > 1) return addItems(sib, true, sib.findIndex((s) => s.path === items[0].path));
    }
    addItems(items, playFirst);
  }

  function addItems(items, playIt, startAt = 0) {
    if (view !== 'list') { backToList(); }
    const first = list.length;
    let target = -1;
    items.forEach((it, i) => {
      const exist = list.findIndex((x) => x.url === it.url);
      if (exist >= 0) { if (i === startAt) target = exist; return; }
      list.push(it);
      if (i === startAt) target = list.length - 1;
    });
    if (target < 0) target = first;
    const want = list[target];
    fixSeriesOrder();
    target = list.indexOf(want);
    saveList();
    renderList();
    if (playIt && list[target]) load(target);
  }

  /**
   * 顺序自动修正：同一组（末世1、末世2…）在列表里的先后按集数排好，播完自动播下一集、上一个 / 下一个也按这个顺序。
   * 每组只在它原来占的那几个位置里重新排，不影响别的视频的位置。
   */
  function fixSeriesOrder() {
    if (!store.get('groupSeries', true) || list.length < 2) return;
    const cur = list[idx];
    for (const g of groupSeries(list.map((x) => x.name))) {
      if (!g.key || g.items.length < 2) continue;
      const slots = [...g.items].sort((a, b) => a - b); // 这一组原来占的位置
      const members = g.items.map((i) => list[i]);      // 已经按集数排好
      slots.forEach((pos, k) => { list[pos] = members[k]; });
    }
    if (cur) idx = list.indexOf(cur);
  }

  async function playUrl({ url, referer, title }) {
    const headers = referer ? await window.dmp.headersFor(url, referer) : null;
    const name = (title || '').trim() || decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || '网络视频');
    addItems([{ url, name, remote: true, headers }], true);
  }

  function destroyEngines() {
    if (hls) { try { hls.destroy(); } catch (_) { /* ignore */ } hls = null; }
    if (mpg) { try { mpg.pause(); mpg.unload(); mpg.detachMediaElement(); mpg.destroy(); } catch (_) { /* ignore */ } mpg = null; }
    video.removeAttribute('src');
    try { video.load(); } catch (_) { /* ignore */ }
  }

  async function load(i) {
    if (i < 0 || i >= list.length) return;
    savePos();
    idx = i;
    const it = list[i];
    loadedFor = null; // 新视频加载好之前不记进度（不然会把上一个视频的位置记到这一个上）
    destroyEngines();
    abA = abB = null;
    cues = []; subName = ''; subDelay = 0;
    $('#subtitle').textContent = '';
    drawAB();
    $('#welcome').hidden = true;
    $('#spinner').hidden = false;
    $('#bigPlay').hidden = true;
    document.title = it.name + ' - DM-player';
    if (it.headers) await window.dmp.setPlayHeaders(it.url, it.headers);
    const ext = extOf(it);
    const audio = isAudio(it.name);
    $('#audioCover').hidden = !audio;
    $('#audioTitle').textContent = it.name;
    try {
      if (ext === 'm3u8' || /mpegurl/i.test(it.type || '')) {
        if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = it.url;
        else {
          hls = new Hls({ maxBufferLength: 60, enableWorker: true });
          hls.on(Hls.Events.ERROR, (_e, d) => { if (d.fatal) fail('视频流加载失败（' + (d.details || d.type) + '）'); });
          hls.loadSource(it.url);
          hls.attachMedia(video);
        }
      } else if (/^(flv|ts|m2ts|mts)$/.test(ext)) {
        // flv / ts：浏览器不能直接播，用 mpegts.js 转换后播放
        mpg = mpegts.createPlayer({ type: ext === 'flv' ? 'flv' : 'mpegts', url: it.url, isLive: false }, { enableWorker: false, lazyLoad: false, autoCleanupSourceBuffer: true });
        mpg.on(mpegts.Events.ERROR, (t, d) => fail('播放失败（' + (d || t) + '）'));
        mpg.attachMediaElement(video);
        mpg.load();
      } else {
        if (/^dmfile:/.test(it.url)) video.crossOrigin = 'anonymous'; else video.removeAttribute('crossorigin');
        video.src = it.url;
      }
    } catch (e) {
      fail(e.message);
      return;
    }
    video.playbackRate = settings.speed || 1;
    if (/^dmfile:/.test(it.url)) video.crossOrigin = 'anonymous'; else video.removeAttribute('crossorigin');
    const pos = settings.resume ? prog.pos(it) : 0;
    video.addEventListener('loadedmetadata', function once() {
      video.removeEventListener('loadedmetadata', once);
      if (list[idx] === it) loadedFor = it;
      if (pos > 5 && video.duration && pos < video.duration - 5) {
        video.currentTime = pos;
        osd('从上次的位置 ' + fmtTime(pos) + ' 继续播放');
      }
    });
    video.play().catch(() => {});
    if (view !== 'hidden') pushRecent(it); // 隐藏的视频不记进“最近播放”
    if (view === 'list' && kindOf(it) !== kind) setKind(kindOf(it)); // 放的是音乐就切到“音频”，放的是视频就切到“影视”
    renderList();
    setupViz(audio && !it.remote);
    if (settings.autoSub && it.path) {
      const sub = await window.dmp.findSubtitle(it.path);
      if (sub) loadSubtitle(sub, true);
    }
    prepThumb(it, ext);
  }

  function fail(msg) {
    $('#spinner').hidden = true;
    const it = list[idx];
    toast(`无法播放“${it ? it.name : ''}”：${msg}。AVI、WMV、RMVB 等老格式暂不支持。`, 4500);
    // 2.5 秒后自动放下一个；这期间你已经点了别的视频就不跳了
    if (settings.autoNext && list.length > 1) setTimeout(() => { if (it && list[idx] === it) next(true); }, 2500);
  }

  video.addEventListener('error', () => {
    if (hls || mpg || !video.getAttribute('src')) return;
    const c = video.error ? video.error.code : 0;
    fail(c === 4 ? '格式或编码不支持' : c === 2 ? '网络错误' : '文件损坏或无法读取');
  });
  video.addEventListener('waiting', () => { $('#spinner').hidden = false; });
  video.addEventListener('playing', () => { $('#spinner').hidden = true; $('#bigPlay').hidden = true; updatePlayIcon(); });
  video.addEventListener('canplay', () => { $('#spinner').hidden = true; });
  video.addEventListener('pause', () => { updatePlayIcon(); if (idx >= 0 && !video.ended) $('#bigPlay').hidden = false; savePos(); });
  video.addEventListener('play', updatePlayIcon);
  video.addEventListener('ended', () => { const it = list[idx]; if (!it || it !== loadedFor) return; /* 上一个视频留下的“播完了”，不是这一个 */ if (video.duration) { prog.setDur(it, Math.floor(video.duration)); prog.setPos(it, Math.floor(video.duration)); } prog.markSeen(it); onEnded(); }); // 看完了：记成看到结尾
  video.addEventListener('timeupdate', () => {
    updateTime();
    if (abA != null && abB != null && video.currentTime >= abB) video.currentTime = abA; // A-B 循环
    showCue();
  });
  video.addEventListener('progress', updateBuffered);
  video.addEventListener('volumechange', () => {
    $('#cVol').value = Math.round(video.volume * 100);
    $('#volPath').setAttribute('d', video.muted || video.volume === 0
      ? 'M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12a9 9 0 0 0-7-8.77v2.06A7 7 0 0 1 19 12zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a9 9 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z'
      : 'M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.47 4.47 0 0 0 16.5 12zM14 3.23v2.06a7 7 0 0 1 0 13.42v2.06A9 9 0 0 0 14 3.23z');
    saveSettings({ volume: video.volume, muted: video.muted });
  });
  video.volume = settings.volume;
  video.muted = settings.muted;

  function onEnded() {
    const m = settings.loopMode;
    if (m === 'one') { video.currentTime = 0; video.play(); return; }
    if (!settings.autoNext && m !== 'list' && m !== 'shuffle') return;
    next(true);
  }
  function next(auto) {
    const o = order();
    if (!o.length) return;
    const m = settings.loopMode;
    if (m === 'shuffle') {
      shuffleBag = shuffleBag.filter((i) => o.includes(i));
      if (!shuffleBag.length) shuffleBag = o.filter((i) => i !== idx).sort(() => Math.random() - 0.5);
      return load(shuffleBag.shift() ?? o[0]);
    }
    const p = o.indexOf(idx);
    if (p + 1 < o.length) return load(o[p + 1]);
    if (m === 'list' || !auto) return load(o[0]);
    if (auto) { toast('播放列表已经播完了'); $('#bigPlay').hidden = false; }
  }
  function prev() { const o = order(); if (!o.length) return; const p = o.indexOf(idx); load(p > 0 ? o[p - 1] : o[o.length - 1]); }
  function togglePlay() {
    if (idx < 0) { if (list.length) return load(0); return openDialog(); }
    if (video.paused) video.play(); else video.pause();
  }
  function stop() { video.pause(); video.currentTime = 0; }
  function updatePlayIcon() { $('#playPath').setAttribute('d', video.paused ? 'M8 5v14l11-7z' : 'M6 19h4V5H6v14zm8-14v14h4V5h-4z'); }

  function savePos() {
    const it = list[idx];
    if (!it || it !== loadedFor || !settings.resume || !video.duration) return;
    const t = video.currentTime;
    // 只看了一两秒也记下来；快看完、看完了的也记着（列表上显示“看完了”，下次从头播）（和安卓 DM 一样）
    if (t >= 1) { prog.markSeen(it); prog.setPos(it, Math.floor(t)); }
    prog.setDur(it, Math.floor(video.duration));
  }
  setInterval(() => { if (!video.paused) savePos(); }, 2000); // 每 2 秒记一次
  window.addEventListener('beforeunload', savePos);

  function pushRecent(it) {
    let r = store.get('recent', []).filter((x) => x.url !== it.url);
    r.unshift({ url: it.url, name: it.name, path: it.path, remote: it.remote, at: Date.now() });
    store.set('recent', r.slice(0, 30));
  }
  $('#recentClear').onclick = async () => {
    if (!(await confirmBox('清除全部最近播放记录？（只清除记录，文件不会删除）', '清除'))) return;
    store.set('recent', []);
    renderRecent();
    toast('已清除最近播放');
  };
  function renderRecent() {
    const box = $('#recentList');
    const r = store.get('recent', []).slice(0, 8);
    $('#recentBox').hidden = !r.length;
    box.innerHTML = '';
    for (const x of r) {
      const d = document.createElement('div');
      const pos = prog.pos(x);
      d.innerHTML = `<span data-no-tr>${esc(x.name)}</span><small>${pos ? progLabel(pos, prog.dur(x)) : ''}</small><button class="rx" title="从最近播放里去掉（不删除文件）">✕</button>`;
      d.onclick = () => addItems([x], true);
      d.querySelector('.rx').onclick = (e) => { e.stopPropagation(); store.set('recent', store.get('recent', []).filter((y) => y.url !== x.url)); renderRecent(); };
      box.appendChild(d);
    }
  }

  // ================= 进度条（拖动、悬停预览缩略图、缓冲） =================
  const seekWrap = $('#seekWrap');
  function updateTime() {
    const d = video.duration || 0, t = video.currentTime || 0;
    $('#cTime').textContent = fmtTime(t) + ' / ' + fmtTime(d);
    if (!seekWrap.classList.contains('dragging')) {
      const p = d ? (t / d) * 100 : 0;
      $('#played').style.width = p + '%';
      $('#knob').style.left = p + '%';
    }
  }
  function updateBuffered() {
    const d = video.duration;
    if (!d || !video.buffered.length) return;
    let end = 0;
    for (let i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= video.currentTime + 1) end = Math.max(end, video.buffered.end(i));
    $('#buffered').style.width = (end / d) * 100 + '%';
  }
  const posAt = (x) => { const r = $('#seekBar').getBoundingClientRect(); return Math.min(1, Math.max(0, (x - r.left) / r.width)); };
  seekWrap.addEventListener('mousedown', (e) => {
    if (!video.duration) return;
    seekWrap.classList.add('dragging');
    const move = (ev) => {
      const p = posAt(ev.clientX);
      $('#played').style.width = p * 100 + '%';
      $('#knob').style.left = p * 100 + '%';
      showPreview(ev.clientX, p);
    };
    const up = (ev) => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      seekWrap.classList.remove('dragging');
      video.currentTime = posAt(ev.clientX) * video.duration;
      $('#seekPreview').hidden = true;
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
    move(e);
  });
  seekWrap.addEventListener('mousemove', (e) => { if (video.duration) showPreview(e.clientX, posAt(e.clientX)); });
  seekWrap.addEventListener('mouseleave', () => { if (!seekWrap.classList.contains('dragging')) $('#seekPreview').hidden = true; });

  // 悬停预览：用一个看不见的视频跳到对应位置截一帧（本地和普通网络视频可以）
  const thumbVideo = document.createElement('video');
  thumbVideo.muted = true;
  thumbVideo.crossOrigin = 'anonymous';
  thumbVideo.preload = 'auto';
  let thumbOk = false, thumbWant = null, thumbBusy = false;
  function prepThumb(it, ext) {
    thumbOk = false;
    thumbVideo.removeAttribute('src');
    if (!settings.showThumb || /^(m3u8|flv|ts|m2ts|mts)$/.test(ext) || isAudio(it.name) || (it.remote && it.headers)) return;
    thumbVideo.src = it.url;
    thumbVideo.onloadeddata = () => { thumbOk = true; };
  }
  thumbVideo.addEventListener('seeked', () => {
    const c = $('#thumb').getContext('2d');
    try { c.drawImage(thumbVideo, 0, 0, 192, 108); } catch (_) { /* ignore */ }
    thumbBusy = false;
    if (thumbWant != null) { const t = thumbWant; thumbWant = null; grabThumb(t); }
  });
  function grabThumb(t) {
    if (thumbBusy) { thumbWant = t; return; }
    thumbBusy = true;
    thumbVideo.currentTime = t;
    setTimeout(() => { thumbBusy = false; }, 800);
  }
  function showPreview(x, p) {
    const t = p * (video.duration || 0);
    const pv = $('#seekPreview');
    pv.hidden = false;
    const r = seekWrap.getBoundingClientRect();
    pv.style.left = Math.min(r.width - 100, Math.max(100, x - r.left)) + 'px';
    $('#seekTime').textContent = fmtTime(t);
    $('#thumb').classList.toggle('none', !thumbOk);
    if (thumbOk) grabThumb(t);
  }

  // ================= 控制栏按钮 =================
  $('#cPlay').onclick = togglePlay;
  $('#bigPlay').onclick = togglePlay;
  $('#cPrev').onclick = prev;
  $('#cNext').onclick = () => next(false);
  $('#cStop').onclick = stop;
  $('#cMute').onclick = () => { video.muted = !video.muted; };
  $('#cVol').oninput = (e) => { video.volume = e.target.value / 100; video.muted = false; };
  $('#cFull').onclick = () => toggleFull();
  $('#cList').onclick = () => togglePlaylist();
  $('#cShot').onclick = screenshot;
  $('#cPip').onclick = pip;
  $('#cTop').onclick = async () => { const on = await window.dmp.alwaysOnTop(!$('#cTop').classList.contains('on')); $('#cTop').classList.toggle('on', on); osd(on ? '窗口置顶：开' : '窗口置顶：关'); };
  $('#cSpeed').onclick = speedMenu;
  $('#cLoop').onclick = cycleLoop;
  $('#cSub').onclick = subMenu;
  $('#cAdjust').onclick = () => { $('#adjustPanel').hidden = !$('#adjustPanel').hidden; };
  $('#adjClose').onclick = () => { $('#adjustPanel').hidden = true; };
  $('#wOpen').onclick = () => openDialog();
  $('#wFolder').onclick = () => openDialog('folder');
  $('#wUrl').onclick = () => askUrl();
  $('#plMore').onclick = plMenu;
  $('#plHide').onclick = () => { togglePlaylist(); toast('播放列表已隐藏，点右下角的列表按钮（或 Ctrl+L）再显示'); };
  $('#plSearch').oninput = renderList;

  async function openDialog(kind, play = true) {
    const items = await window.dmp.openDialog(kind || 'files');
    if (items && items.length) {
      if (items.length === 1 && settings.autoFolder && play) return openFiles([items[0].path]);
      addItems(items, play);
    }
  }
  async function askUrl() {
    const r = await ask('打开网址', [{ key: 'url', label: '视频地址（mp4、m3u8、flv 等）', placeholder: 'https://' }], '播放');
    if (!r || !r.url) return;
    // 没写 http:// 的地址（例如 example.com/a.mp4）自动补上 https://
    const u = /^https?:\/\//i.test(r.url) ? r.url : /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(r.url) ? 'https://' + r.url : null;
    if (u) playUrl({ url: u }); else toast('这不像是一个视频地址');
  }

  const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
  function setSpeed(s) {
    s = Math.min(4, Math.max(0.25, Math.round(s * 100) / 100));
    video.playbackRate = s;
    saveSettings({ speed: s });
    $('#cSpeed').textContent = s.toFixed(s % 1 ? 2 : 1).replace(/0$/, '') + 'x';
    osd('播放速度 ' + s + ' 倍');
  }
  $('#cSpeed').textContent = (settings.speed || 1) + 'x';
  async function speedMenu() {
    const id = await window.dmp.popupMenu(SPEEDS.map((s) => ({ id: 's' + s, label: s + ' 倍' + (s === 1 ? '（正常）' : ''), checked: Math.abs(video.playbackRate - s) < 0.01 })));
    if (id) setSpeed(Number(id.slice(1)));
  }
  const LOOPS = { list: ['列表循环', 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z'],
    one: ['单个循环', 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z'],
    order: ['顺序播放（播完停止）', 'M4 6h12v2H4zm0 5h12v2H4zm0 5h8v2H4zm12 0v-3l5 4-5 4v-3z'],
    shuffle: ['随机播放', 'M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z'] };
  function showLoop() {
    const l = LOOPS[settings.loopMode] || LOOPS.list;
    $('#loopPath').setAttribute('d', l[1]);
    $('#cLoop').title = '播放顺序：' + l[0] + '（L 切换）';
  }
  function cycleLoop() {
    const k = Object.keys(LOOPS);
    const n = k[(k.indexOf(settings.loopMode) + 1) % k.length];
    saveSettings({ loopMode: n });
    shuffleBag = [];
    showLoop();
    osd(LOOPS[n][0]);
  }
  showLoop();

  // ================= 截图、画中画、全屏 =================
  async function screenshot() {
    if (idx < 0 || !video.videoWidth) return toast('现在没有可以截图的画面');
    const c = document.createElement('canvas');
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    const g = c.getContext('2d');
    g.filter = videoFilter();
    try { g.drawImage(video, 0, 0); } catch (_) { return toast('这个视频不允许截图（网站限制）'); }
    let url;
    try { url = c.toDataURL('image/png'); } catch (_) { return toast('这个视频不允许截图（网站限制）'); }
    const f = await window.dmp.saveScreenshot(url, (list[idx].name || 'screenshot').replace(/\.[^.]+$/, '') + '_' + fmtTime(video.currentTime).replace(/:/g, '-'));
    toast('截图已保存：' + f);
  }
  async function pip() {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (video.videoWidth) await video.requestPictureInPicture();
    } catch (_) { toast('现在不能使用画中画'); }
  }
  function toggleFull(on) {
    const want = on == null ? !document.body.classList.contains('fullscreen') : on;
    document.body.classList.toggle('fullscreen', want);
    window.dmp.toggleFullscreen(want);
    if (want) $('#playlist').classList.add('hide');
    else if (store.get('showList', true)) $('#playlist').classList.remove('hide');
  }
  window.dmp.onFullscreen((f) => { if (!f) document.body.classList.remove('fullscreen'); });
  function togglePlaylist() {
    const hide = !$('#playlist').classList.contains('hide');
    $('#playlist').classList.toggle('hide', hide);
    store.set('showList', !hide);
  }
  if (!store.get('showList', true)) $('#playlist').classList.add('hide');

  // ================= 画面调节 =================
  function videoFilter() { return `brightness(${adj.bright}%) contrast(${adj.contrast}%) saturate(${adj.sat}%) hue-rotate(${adj.hue}deg)`; }
  function applyAdjust() {
    video.style.filter = videoFilter();
    const sx = adj.flip ? -adj.zoom : adj.zoom;
    let fit = 'contain';
    if (adj.ratio === 'fill') fit = 'fill';
    else if (adj.ratio === 'cover') fit = 'cover';
    video.style.objectFit = fit;
    let rs = 1;
    if (adj.rotate % 180 && video.videoWidth) {
      const r = stage.getBoundingClientRect();
      rs = Math.min(r.width / r.height, r.height / r.width);
    }
    video.style.transform = `rotate(${adj.rotate}deg) scale(${sx * rs}, ${adj.zoom * rs})`;
    if (adj.ratio && adj.ratio.includes('/')) {
      const [a, b] = adj.ratio.split('/').map(Number);
      const r = stage.getBoundingClientRect();
      let w = r.width, h = (r.width * b) / a;
      if (h > r.height) { h = r.height; w = (h * a) / b; }
      Object.assign(video.style, { width: w + 'px', height: h + 'px', left: (r.width - w) / 2 + 'px', top: (r.height - h) / 2 + 'px', objectFit: 'fill' });
    } else {
      Object.assign(video.style, { width: '100%', height: '100%', left: '0', top: '0' });
    }
  }
  for (const [id, k] of [['aBright', 'bright'], ['aContrast', 'contrast'], ['aSat', 'sat'], ['aHue', 'hue']]) {
    $('#' + id).oninput = (e) => { adj[k] = Number(e.target.value); applyAdjust(); };
  }
  $$('#adjustPanel [data-ratio]').forEach((b) => { b.onclick = () => { adj.ratio = b.dataset.ratio; applyAdjust(); osd('画面比例：' + b.textContent); }; });
  $('#aRotate').onclick = () => { adj.rotate = (adj.rotate + 90) % 360; applyAdjust(); osd('旋转 ' + adj.rotate + '°'); };
  $('#aFlip').onclick = () => { adj.flip = !adj.flip; applyAdjust(); };
  $('#aZoomIn').onclick = () => { adj.zoom = Math.min(3, adj.zoom + 0.1); applyAdjust(); osd('画面 ' + Math.round(adj.zoom * 100) + '%'); };
  $('#aZoomOut').onclick = () => { adj.zoom = Math.max(0.3, adj.zoom - 0.1); applyAdjust(); osd('画面 ' + Math.round(adj.zoom * 100) + '%'); };
  $('#aReset').onclick = () => {
    adj = { bright: 100, contrast: 100, sat: 100, hue: 0, rotate: 0, flip: false, zoom: 1, ratio: '' };
    $('#aBright').value = $('#aContrast').value = $('#aSat').value = 100;
    $('#aHue').value = 0;
    applyAdjust();
  };
  window.addEventListener('resize', applyAdjust);

  // ================= 字幕 =================
  function parseTime(t) {
    const m = /(?:(\d+):)?(\d+):(\d+)[.,](\d+)/.exec(t);
    if (!m) return 0;
    return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number('0.' + m[4]);
  }
  function parseSubs(text, name) {
    const out = [];
    if (/\.(ass|ssa)$/i.test(name)) {
      let fmt = null;
      for (const line of text.split(/\r?\n/)) {
        if (/^Format:/i.test(line) && !fmt) continue;
        if (/^\[Events\]/i.test(line)) { fmt = []; continue; }
        if (fmt && /^Format:/i.test(line)) { fmt = line.slice(7).split(',').map((s) => s.trim().toLowerCase()); continue; }
        if (fmt && /^Dialogue:/i.test(line)) {
          const parts = line.slice(9).split(',');
          const get = (k) => parts[fmt.indexOf(k)];
          const txt = parts.slice(fmt.indexOf('text')).join(',').replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').trim();
          if (txt) out.push({ s: parseTime(get('start')), e: parseTime(get('end')), t: txt });
        }
      }
    } else {
      for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
        const m = /(\d[\d:.,]*\d)\s*-->\s*(\d[\d:.,]*\d)/.exec(block);
        if (!m) continue;
        const txt = block.slice(block.indexOf(m[0]) + m[0].length).replace(/^[^\n]*\n/, '').replace(/<[^>]+>/g, '').trim();
        if (txt) out.push({ s: parseTime(m[1]), e: parseTime(m[2]), t: txt });
      }
    }
    return out.sort((a, b) => a.s - b.s);
  }
  async function loadSubtitle(file, auto) {
    const r = await window.dmp.readSubtitle(file);
    if (!r) return toast('字幕文件读不出来');
    cues = parseSubs(r.text, r.name);
    subName = r.name;
    subDelay = 0;
    if (!auto || cues.length) osd(cues.length ? `已加载字幕：${r.name}（${cues.length} 句）` : '字幕里没有找到内容');
  }
  function showCue() {
    if (!cues.length) return;
    const t = video.currentTime - subDelay;
    const c = cues.find((x) => t >= x.s && t <= x.e);
    const el = $('#subtitle');
    const txt = c ? c.t : '';
    if (el.textContent !== txt) el.textContent = txt;
    el.style.fontSize = Math.round(28 * (settings.subSize / 100) * Math.max(0.6, Math.min(1.6, stage.clientHeight / 600))) + 'px';
    el.style.color = settings.subColor;
  }
  async function subMenu() {
    const id = await window.dmp.popupMenu([
      { id: 'load', label: '加载字幕文件…' },
      { id: 'off', label: cues.length ? `关闭字幕（${subName}）` : '没有字幕', enabled: !!cues.length },
      { type: 'separator' },
      { id: 'later', label: '字幕延后 0.5 秒（X）', enabled: !!cues.length },
      { id: 'earlier', label: '字幕提前 0.5 秒（Z）', enabled: !!cues.length },
      { id: 'reset', label: `字幕时间复位（现在 ${subDelay >= 0 ? '+' : ''}${subDelay.toFixed(1)} 秒）`, enabled: !!cues.length },
      { type: 'separator' },
      { id: 'size', label: '字幕大小', submenu: [80, 100, 120, 150].map((s) => ({ id: 'size' + s, label: s + '%', checked: settings.subSize === s })) },
      { id: 'color', label: '字幕颜色', submenu: [['#ffffff', '白色'], ['#ffe066', '黄色'], ['#7cf3ff', '青色']].map(([c, n]) => ({ id: 'color' + c, label: n, checked: settings.subColor === c })) },
      { id: 'auto', label: '自动加载同名字幕', checked: settings.autoSub },
    ]);
    if (!id) return;
    if (id === 'load') { const f = await window.dmp.openDialog('subtitle'); if (f) loadSubtitle(f); }
    else if (id === 'off') { cues = []; $('#subtitle').textContent = ''; }
    else if (id === 'later') shiftSub(0.5);
    else if (id === 'earlier') shiftSub(-0.5);
    else if (id === 'reset') { subDelay = 0; osd('字幕时间复位'); }
    else if (id.startsWith('size')) saveSettings({ subSize: Number(id.slice(4)) });
    else if (id.startsWith('color')) saveSettings({ subColor: id.slice(5) });
    else if (id === 'auto') saveSettings({ autoSub: !settings.autoSub });
  }
  function shiftSub(d) { if (!cues.length) return; subDelay = Math.round((subDelay + d) * 10) / 10; osd(`字幕时间 ${subDelay >= 0 ? '+' : ''}${subDelay.toFixed(1)} 秒`); }

  // ================= 音频可视化（播放音乐时） =================
  function setupViz(on) {
    const cv = $('#viz');
    cv.hidden = !(on && settings.viz);
    if (!on || !settings.viz) { vizOn = false; return; }
    try {
      if (!audioCtx) {
        audioCtx = new AudioContext();
        srcNode = audioCtx.createMediaElementSource(video);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        srcNode.connect(analyser);
        analyser.connect(audioCtx.destination);
      }
      audioCtx.resume();
    } catch (_) { cv.hidden = true; return; }
    if (vizOn) return;
    vizOn = true;
    const g = cv.getContext('2d');
    const data = new Uint8Array(analyser.frequencyBinCount);
    const draw = () => {
      if (!vizOn || cv.hidden) { vizOn = false; return; }
      cv.width = cv.clientWidth;
      cv.height = cv.clientHeight;
      analyser.getByteFrequencyData(data);
      const n = 64, w = cv.width / n;
      const grad = g.createLinearGradient(0, cv.height, 0, 0);
      grad.addColorStop(0, '#7c5cff');
      grad.addColorStop(1, '#ff5590');
      g.fillStyle = grad;
      for (let i = 0; i < n; i++) {
        const v = data[Math.floor((i * data.length) / n / 1.4)] / 255;
        const h = Math.max(2, v * cv.height * 0.9);
        g.globalAlpha = 0.85;
        g.fillRect(i * w + 2, cv.height - h, w - 4, h);
      }
      requestAnimationFrame(draw);
    };
    draw();
  }

  // ================= 播放列表 =================
  function saveList() { if (view !== 'list') return; store.set('playlist', list.map((x) => ({ url: x.url, name: x.name, path: x.path, size: x.size, remote: x.remote }))); }
  let dragFrom = -1;
  // 单击播放；多选：按住 Ctrl 逐个点、Shift 连选、在空白处或序号上按住鼠标拖出方框圈选
  const sel = new Set(); // 选中项的 url
  let anchor = -1;
  function selClick(i, e) {
    const u = list[i].url;
    // 多选状态（和安卓一样）：点一项就是选中 / 取消选中，不播放
    if (selecting && !e.ctrlKey && !e.metaKey && !e.shiftKey) { if (sel.has(u)) sel.delete(u); else sel.add(u); anchor = i; paintSel(); return; }
    if (e.ctrlKey || e.metaKey) { if (sel.has(u)) sel.delete(u); else sel.add(u); anchor = i; }
    else if (e.shiftKey && anchor >= 0) {
      sel.clear();
      // 按列表上看到的顺序算范围（同名的归成一组后，显示顺序和加进来的顺序不一样；收起的组里的不算）
      const shown = $$('#plItems .pli').map((d) => Number(d.dataset.i));
      const a = shown.indexOf(anchor), b = shown.indexOf(i);
      if (a >= 0 && b >= 0) { for (let k = Math.min(a, b); k <= Math.max(a, b); k++) sel.add(list[shown[k]].url); }
      else for (let k = Math.min(anchor, i); k <= Math.max(anchor, i); k++) if (visible(k)) sel.add(list[k].url);
    } else {
      // 单击（没按 Ctrl / Shift）：播放这一项，取消多选
      sel.clear();
      anchor = i;
      paintSel();
      if (i !== idx) load(i);
      else if (video.paused) video.play().catch(() => {}); // 点的是正在放的这一项：暂停中就接着放
      return;
    }
    paintSel();
  }
  const visible = (k) => { const q = $('#plSearch').value.trim().toLowerCase(); return inKind(list[k]) && (!q || list[k].name.toLowerCase().includes(q)); };
  function paintSel() {
    for (const d of $$('#plItems .pli')) d.classList.toggle('sel', sel.has(list[Number(d.dataset.i)].url));
    for (const d of $$('#plItems .plg')) d.classList.toggle('sel', d.dataset.items.split(',').every((i) => list[Number(i)] && sel.has(list[Number(i)].url)));
    for (const u of [...sel]) if (!list.some((x) => x.url === u)) sel.delete(u);
    const n = sel.size;
    if (n) selecting = true; // 按住 Ctrl / Shift 点或圈选了：自动进入多选
    // 这一条只在多选时出现（点“多选”或选中了东西）
    $('#plSelBar').hidden = !selecting;
    $('#playlist').classList.toggle('selecting', selecting);
    $('#plMulti').classList.toggle('on', selecting);
    $('#plSelBar').classList.toggle('none', n < 1);
    $('#plSelN').textContent = n ? `已选 ${n} 个` : '未选择';
    $('#plSelRemove').disabled = n < 1;
    $('#plSelNone').disabled = n < 1;
    $('#plSelNone').disabled = false; // “取消”：退出多选
    // 按钮跟着切换：列表 → 隐藏、删除；已隐藏 → 恢复、删除
    $('#plSelHide').style.display = view === 'list' ? '' : 'none';
    $('#plSelRestore').style.display = view === 'list' ? 'none' : '';
    $('#plSelHide').disabled = !list.some((x) => sel.has(x.url) && x.path);
    $('#plSelQuick').disabled = !list.some((x) => sel.has(x.url) && x.path);
    $('#plSelRestore').disabled = n < 1;
    $('#plSelRemove').textContent = '删除';
  }
  /** 移除多个；trash=true 时把电脑上的文件也删掉（移到回收站） */
  // ================= 列表 / 已隐藏 =================
  const playingUrl = () => (list[idx] ? list[idx].url : null);
  function stopIf(set) {
    if (list[idx] && set.has(list[idx].url)) { destroyEngines(); idx = -1; showWelcome(); }
  }
  async function refreshVault() {
    try { vaultData = await window.dmp.vaultLists(); } catch (_) { vaultData = { hidden: [] }; }
    paintTabs();
  }
  function backToList() {
    if (view === 'list') return;
    const pu = playingUrl();
    list = mainList || store.get('playlist', []);
    mainList = null;
    view = 'list';
    unlocked = false; // 离开“隐藏”就重新上锁
    idx = list.findIndex((x) => x.url === pu);
    sel.clear();
    paintTabs();
  }
  async function setView(v) {
    if (v === view) return;
    if (v === 'hidden' && !unlocked && await window.dmp.vaultPw('has')) { if (!await unlockHidden()) return; }
    const pu = playingUrl();
    if (view === 'list') mainList = list;
    if (view === 'hidden' && v !== 'hidden') unlocked = false;
    await refreshVault();
    view = v;
    if (v === 'list') { list = mainList || store.get('playlist', []); mainList = null; } else list = vaultData.hidden;
    idx = list.findIndex((x) => x.url === pu);
    sel.clear();
    $('#plSearch').value = '';
    paintTabs();
    renderList();
  }
  async function reloadView() {
    const pu = playingUrl();
    await refreshVault();
    if (view === 'hidden') list = vaultData.hidden;
    idx = list.findIndex((x) => x.url === pu);
    for (const u of [...sel]) if (!list.some((x) => x.url === u)) sel.delete(u);
    renderList();
  }
  /** 恢复出来的放回播放列表（不管现在看的是哪个） */
  function addToMain(items) {
    const base = view === 'list' ? list : (mainList || store.get('playlist', []));
    for (const it of items) if (it && !base.some((x) => x.url === it.url)) base.push(it);
    if (view !== 'list') mainList = base;
    store.set('playlist', base.map((x) => ({ url: x.url, name: x.name, path: x.path, size: x.size, remote: x.remote })));
  }
  function paintTabs() {
    for (const b of $$('#plTabs [data-v]')) b.classList.toggle('on', view === 'list' ? b.dataset.v === kind : b.dataset.v === view);
    const base = view === 'list' ? list : (mainList || store.get('playlist', []));
    const nv = base.filter((x) => kindOf(x) === 'video').length, na = base.length - nv;
    $('#plVidN').textContent = nv || '';
    $('#plAudN').textContent = na || '';
    $('#plHidN').textContent = vaultData.hidden.length ? vaultData.hidden.length : '';
  }
  /** 切到影视 / 音频（同一个播放列表按类型分开显示） */
  function setKind(k) {
    if (kind === k) return;
    kind = k;
    store.set('plKind', k);
    for (const u of [...sel]) { const it = list.find((x) => x.url === u); if (it && kindOf(it) !== k) sel.delete(u); }
    paintTabs();
    renderList();
  }
  $$('#plTabs [data-v]').forEach((b) => {
    b.onclick = async () => {
      const v = b.dataset.v;
      if (v === 'hidden') return setView('hidden');
      if (view !== 'list') { kind = v; store.set('plKind', v); await setView('list'); return; }
      setKind(v);
    };
  });

  /** 删除：“列表”里可以只从列表删除，或连文件一起删除（移到电脑回收站）；“隐藏”里删除就是把文件移到回收站 */
  async function removeMany(urls, withFile, confirmed = false) {
    const set = new Set(urls);
    const items = list.filter((x) => set.has(x.url));
    if (!items.length) return;
    selecting = false; // 做完就退出多选
    if (view === 'hidden') {
      if (!await confirmBox(`删除选中的 ${items.length} 个隐藏的视频？文件会移到电脑的回收站（在回收站里还能找回）。`, '删除')) return;
      stopIf(set);
      const r = await window.dmp.vaultDeleteHidden(items.map((x) => x.vid));
      await reloadView();
      return toast(`已删除 ${r.count} 个（${r.files} 个文件移到了回收站）`);
    }
    if (withFile) {
      const files = items.filter((x) => x.path).map((x) => x.path);
      if (!files.length) return toast('选中的都是网络视频，没有可以删除的文件');
      if (!confirmed && !await confirmBox(`把选中的 ${files.length} 个文件移到回收站？（${items.slice(0, 3).map((x) => x.name).join('、')}${items.length > 3 ? ' 等' : ''}）`, '删除文件')) return;
    }
    const cur = list[idx];
    stopIf(set);
    list = list.filter((x) => !set.has(x.url));
    idx = cur && !set.has(cur.url) ? list.indexOf(cur) : -1;
    for (const u of urls) sel.delete(u);
    saveList();
    renderList();
    if (withFile) {
      const n = await window.dmp.trashFiles(items.filter((x) => x.path).map((x) => x.path));
      toast(`已删除 ${items.length} 个（${n} 个文件移到了回收站，在回收站里可以找回）`);
    } else toast(`已从列表删除 ${items.length} 个（文件还在）`);
  }
  /** 点“删除”：问“只从列表删除”（文件还在）还是“连文件一起删除”（移到回收站） */
  async function askDelete(urls) {
    if (!urls.length) return;
    if (view !== 'list') return removeMany(urls);
    const items = list.filter((x) => urls.includes(x.url));
    const files = items.filter((x) => x.path).length;
    // 网上的视频（没有下载到电脑上）没有文件可删，只能从列表删除，要说清楚
    const web = items.length - files;
    const tip = !files ? (items.length === 1 ? '这是网上的视频，没有存在电脑上，只能从列表删除。' : '这些是网上的视频，没有存在电脑上，只能从列表删除。')
      : '“只从列表删除”文件还在；“连文件一起删除”会把文件移到电脑的回收站。' + (web ? `其中 ${web} 个是网上的视频，没有文件，只从列表删除。` : '');
    const r = await choose(`删除 ${items.length} 个`, tip,
      [{ id: 'list', label: '只从列表删除' }].concat(files ? [{ id: 'file', label: `连文件一起删除（${files} 个）`, danger: true }] : []));
    if (r) removeMany(urls, r.id === 'file', true);
  }
  /** 隐藏：文件挪进隐藏文件夹，电脑文件夹和其他播放器里都看不到 */
  async function hideMany(urls) {
    const set = new Set(urls);
    const items = list.filter((x) => set.has(x.url) && x.path);
    if (!items.length) return toast('网络视频不能隐藏，只能隐藏电脑里的视频文件');
    selecting = false; // 做完就退出多选
    stopIf(set);
    const r = await window.dmp.vaultHide(items.map((x) => ({ name: x.name, path: x.path, size: x.size })));
    const gone = new Set(items.filter((x) => r.done.includes(x.path)).map((x) => x.url));
    const cur = list[idx];
    list = list.filter((x) => !gone.has(x.url));
    idx = cur ? list.indexOf(cur) : -1;
    for (const u of gone) sel.delete(u);
    store.set('recent', store.get('recent', []).filter((x) => !gone.has(x.url))); // “最近播放”里也去掉
    saveList();
    renderList();
    await refreshVault();
    if (typeof renderRecent === 'function' && idx < 0) renderRecent();
    toast(`已隐藏 ${r.ok} 个${r.skipped ? `，${r.skipped} 个没隐藏（文件找不到）` : ''}，在“隐藏”里可以播放和恢复`);
    // 第一次隐藏、还没设密码：问一下要不要设
    if (r.ok && !store.get('askedHidePw', false) && !await window.dmp.vaultPw('has')) {
      store.set('askedHidePw', true);
      const c = await choose('给“隐藏”设个密码？', '设了密码以后，要输入密码才能打开“隐藏”。忘了可以用管理密码清除。', [{ id: 'later', label: '以后再说' }, { id: 'set', label: '设置密码', primary: true }]);
      if (c && c.id === 'set') setHidePw();
    }
  }
  /** 恢复：“隐藏”里的挪回原来的位置，放回播放列表 */
  async function restoreMany(urls) {
    const set = new Set(urls);
    const items = list.filter((x) => set.has(x.url));
    if (!items.length) return;
    selecting = false; // 做完就退出多选
    stopIf(set);
    const back = await window.dmp.vaultUnhide(items.map((x) => x.vid));
    addToMain(back);
    await reloadView();
    toast(`已恢复 ${back.length} 个，放回了播放列表`);
  }

  // ---- 隐藏密码 ----
  async function unlockHidden() {
    for (;;) {
      const r = await choose('输入隐藏密码', '打开“隐藏”需要输入密码（输对了会自动打开）。', [{ id: 'forgot', label: '忘记密码' }, { id: 'ok', label: '打开', primary: true }], [{ key: 'pw', label: '隐藏密码', type: 'password' }],
        { autoOk: async (v) => !!v.pw && v.pw.length >= 4 && await window.dmp.vaultPw('check', v.pw) });
      if (!r) return false;
      if (r.id === 'forgot') { if (await forgotHidePw()) { unlocked = true; return true; } continue; }
      if (await window.dmp.vaultPw('check', r.values.pw)) { unlocked = true; return true; }
      toast('密码不对');
    }
  }
  async function setHidePw() {
    for (;;) {
      const r = await choose('设置隐藏密码', '设了以后，打开“隐藏”要输入密码。忘了可以用管理密码清除。', [{ id: 'ok', label: '保存', primary: true }],
        [{ key: 'p1', label: '新密码（至少 4 位）', type: 'password' }, { key: 'p2', label: '再输一次', type: 'password' }]);
      if (!r) return false;
      if ((r.values.p1 || '').length < 4) { toast('密码至少 4 位'); continue; }
      if (r.values.p1 !== r.values.p2) { toast('两次输入的不一样'); continue; }
      await window.dmp.vaultPw('set', r.values.p1);
      toast('已设置隐藏密码');
      // 管理密码没有默认的：还没设就接着提醒设一个（忘了隐藏密码时用它清除）
      if (!await window.dmp.vaultPw('adminChanged')) {
        const c = await choose('再设一个管理密码？', '忘记隐藏密码时，要用管理密码清除它。管理密码没有默认的，请自己设一个并记好。', [{ id: 'later', label: '以后再说' }, { id: 'set', label: '设置管理密码', primary: true }]);
        if (c && c.id === 'set') await changeAdminPw();
      }
      return true;
    }
  }
  async function forgotHidePw() {
    if (!await window.dmp.vaultPw('adminChanged')) {
      await choose('忘记密码', '还没有设置管理密码，没办法清除隐藏密码。隐藏的视频还在原来文件夹里的“.dmplayer”文件夹中，在文件资源管理器里打开“显示隐藏的项目”可以找到。', [{ id: 'ok', label: '知道了', primary: true }]);
      return false;
    }
    const r = await choose('忘记密码', '输入管理密码后会清除隐藏密码，隐藏的视频不受影响。', [{ id: 'ok', label: '确定', primary: true }], [{ key: 'pw', label: '管理密码', type: 'password' }]);
    if (!r) return false;
    if (!await window.dmp.vaultPw('reset', r.values.pw)) { toast('管理密码不对'); return false; }
    toast('已清除隐藏密码，请设置新密码');
    await setHidePw();
    return true;
  }
  async function changeAdminPw() {
    const has = await window.dmp.vaultPw('adminChanged'); // 还没设过：不用输“现在的管理密码”
    for (;;) {
      const r = await choose(has ? '修改管理密码' : '设置管理密码', '管理密码用来在忘记隐藏密码时清除它。请记好' + (has ? '新的管理密码。' : '，没有默认的。'), [{ id: 'ok', label: '保存', primary: true }],
        (has ? [{ key: 'old', label: '现在的管理密码', type: 'password' }] : []).concat([{ key: 'p1', label: has ? '新的管理密码（至少 6 位）' : '管理密码（至少 6 位）', type: 'password' }, { key: 'p2', label: '再输一次', type: 'password' }]));
      if (!r) return;
      if (r.values.p1 !== r.values.p2) { toast('两次输入的不一样'); continue; }
      const res = await window.dmp.vaultPw('changeAdmin', r.values.old || '', r.values.p1);
      if (!res.ok) { toast(res.error); continue; }
      toast(has ? '管理密码已修改，请记好新密码' : '管理密码已设置，请记好');
      return;
    }
  }
  /** 右上角的锁：设置 / 修改 / 关闭隐藏密码，修改管理密码 */
  $('#plLock').onclick = async () => {
    const has = await window.dmp.vaultPw('has');
    const changed = await window.dmp.vaultPw('adminChanged');
    const id = await window.dmp.popupMenu([
      { id: 'set', label: has ? '修改隐藏密码' : '设置隐藏密码（打开“隐藏”要输入）' },
      { id: 'off', label: '关闭隐藏密码', enabled: has },
      { type: 'separator' },
      { id: 'admin', label: changed ? '修改管理密码' : '设置管理密码（还没有设置）' },
    ]);
    if (id === 'set') {
      if (has) {
        const r = await choose('修改隐藏密码', '', [{ id: 'ok', label: '下一步', primary: true }], [{ key: 'pw', label: '现在的隐藏密码', type: 'password' }]);
        if (!r) return;
        if (!await window.dmp.vaultPw('check', r.values.pw)) return toast('密码不对');
      }
      setHidePw();
    } else if (id === 'off') {
      const r = await choose('关闭隐藏密码', '关闭后打开“隐藏”不再需要密码。', [{ id: 'ok', label: '关闭密码', danger: true }], [{ key: 'pw', label: '现在的隐藏密码', type: 'password' }]);
      if (!r) return;
      if (await window.dmp.vaultPw('clear', r.values.pw)) toast('已关闭隐藏密码'); else toast('密码不对');
    } else if (id === 'admin') changeAdminPw();
  };
  refreshVault();
  $('#plSelRemove').onclick = () => askDelete([...sel]);
  $('#plSelHide').onclick = () => hideMany([...sel]);
  // 快传：把选中的（本机文件）发到手机，和安卓 DM 一样
  $('#plSelQuick').onclick = () => {
    const paths = list.filter((x) => sel.has(x.url) && x.path).map((x) => x.path);
    if (!paths.length) return toast('请先勾选要发的视频（网络视频不能快传）');
    if (window.__dmpQuick) window.__dmpQuick.open(paths);
  };
  $('#plSelRestore').onclick = () => restoreMany([...sel]);
  $('#plSelAll').onclick = () => { list.forEach((x, k) => { if (visible(k)) sel.add(x.url); }); paintSel(); };
  $('#plSelInvert').onclick = () => { list.forEach((x, k) => { if (!visible(k)) return; if (sel.has(x.url)) sel.delete(x.url); else sel.add(x.url); }); paintSel(); };
  // “取消”：退出多选；“多选”：进入 / 退出多选
  const exitSelect = () => { selecting = false; sel.clear(); paintSel(); };
  $('#plSelNone').onclick = exitSelect;
  $('#plMulti').onclick = () => { if (selecting) exitSelect(); else { selecting = true; paintSel(); } };
  // “导入”：导入文件 / 文件夹 / 网址（加进“影视”或“音频”）
  $('#plImport').onclick = async () => {
    const id = await window.dmp.popupMenu([{ id: 'files', label: '导入视频、音频文件…' }, { id: 'folder', label: '导入文件夹…' }, { id: 'url', label: '导入网址…' }]);
    if (id === 'files') openDialog(null, false);
    else if (id === 'folder') openDialog('folder', false);
    else if (id === 'url') askUrl();
  };
  // 圈选：在列表空白处或序号上按住鼠标拖
  (() => {
    const box = $('#plItems');
    let start = null, base = null, rect = null, lastY = 0, timer = 0;
    const update = () => {
      const br = box.getBoundingClientRect();
      const cy = lastY - br.top + box.scrollTop;
      const y1 = Math.max(0, Math.min(start, cy)), y2 = Math.max(start, cy);
      rect.style.top = y1 + 'px';
      rect.style.height = (y2 - y1) + 'px';
      sel.clear();
      for (const u of base) sel.add(u);
      for (const d of $$('.pli', box)) {
        const top = d.offsetTop, bot = top + d.offsetHeight;
        if (bot > y1 && top < y2) sel.add(list[Number(d.dataset.i)].url);
      }
      // 圈到收起的组：整组选上
      for (const d of $$('.plg', box)) {
        const top = d.offsetTop, bot = top + d.offsetHeight;
        if (bot > y1 && top < y2) for (const i of d.dataset.items.split(',')) if (list[Number(i)]) sel.add(list[Number(i)].url);
      }
      paintSel();
    };
    box.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      // 按在某一项上：单击播放、拖动调整顺序；只有在列表空白处按下拖动才是圈选
      if (e.target.closest('.pli, .plg')) return; // 组标题（末世 · 3 个）也算一项，点它不清空已选
      const it = null;
      e.preventDefault();
      const br = box.getBoundingClientRect();
      start = e.clientY - br.top + box.scrollTop;
      base = e.ctrlKey || e.shiftKey ? new Set(sel) : new Set();
      rect = document.createElement('div');
      rect.className = 'marquee';
      box.appendChild(rect);
      lastY = e.clientY;
      let moved = false;
      const mm = (ev) => {
        lastY = ev.clientY;
        if (Math.abs(ev.clientY - e.clientY) > 6) moved = true;
        if (moved) update();
      };
      // 拖到列表上下边缘时自动滚动
      timer = setInterval(() => {
        if (!moved) return;
        const r = box.getBoundingClientRect();
        if (lastY < r.top + 20) { box.scrollTop -= 14; update(); } else if (lastY > r.bottom - 20) { box.scrollTop += 14; update(); }
      }, 40);
      const mu = () => {
        document.removeEventListener('mousemove', mm);
        document.removeEventListener('mouseup', mu);
        clearInterval(timer);
        rect.remove();
        if (!moved) {
          if (it) selClick(Number(it.dataset.i), e); // 只点了一下序号：和点名字一样（单击播放，Ctrl / Shift 多选）
          else if (!e.ctrlKey && !e.shiftKey) { sel.clear(); paintSel(); }
        }
      };
      document.addEventListener('mousemove', mm);
      document.addEventListener('mouseup', mu);
    });
  })();
  /** 连续剧：网页上的集数比这里多就显示“有 N 集新的 🔄”（点了去下载新的）；还在更新的写“更新中”，全了写“已完结” */
  function serBadge(g) {
    const info = window.__dmpSeries && window.__dmpSeries.get(g.key);
    if (!info) return '';
    const more = (info.total || 0) - g.items.length;
    if (more > 0) return `<span class="gnew" data-upd="${esc(g.key)}" title="网页上已经有 ${info.total} 集，点一下下载新出的">有 ${more} 集新的 🔄</span>`;
    if (info.state === 'ended') return '<span class="gst end">已完结</span>';
    if (info.state === 'updating') return '<span class="gst">更新中</span>';
    return '';
  }
  function renderList() {
    const inTab = list.filter(inKind).length; // 当前分类（影视 / 音频 / 隐藏）里有几个
    $('#plCount').textContent = inTab ? ` · ${inTab} 个` : '';
    let shownN = 0;
    const q = $('#plSearch').value.trim().toLowerCase();
    const box = $('#plItems');
    box.innerHTML = '';
    if (!list.some(inKind)) {
      const msg = view === 'hidden' ? '没有隐藏的视频<br>在“列表”里选中视频后点“隐藏”，<br>电脑文件夹和其他播放器里就看不到了'
        : list.length ? (kind === 'audio' ? '没有音频<br>把音乐拖到这里，或点右上角 ＋' : '没有视频<br>把视频拖到这里，或点右上角 ＋')
          : '播放列表是空的<br>把视频拖到这里，或点右上角 ＋';
      box.innerHTML = `<div style="padding:30px 16px;color:#8c8ca0;text-align:center;line-height:2">${msg}</div>`;
    }
    // 按名字归组：“末世1、末世2、末世3”收成一个“末世”，点开才看到每一集（搜索时不归组）
    const vis = [];
    list.forEach((it, i) => { if (inKind(it) && (!q || it.name.toLowerCase().includes(q))) vis.push(i); });
    const groups = q || !store.get('groupSeries', true) ? vis.map((i) => ({ key: '', items: [i] })) : groupSeries(vis.map((i) => list[i].name)).map((g) => ({ key: g.key, items: g.items.map((k) => vis[k]) }));
    const open = new Set(store.get('plOpen', []));
    for (const g of groups) {
      if (!g.key) { box.appendChild(row(g.items[0], ++shownN, false)); continue; }
      const hasCur = g.items.includes(idx);
      const isOpen = hasCur ? !curClosed.has(g.key) : open.has(g.key); // 正在播放的组默认展开，也可以手动收起
      const h = document.createElement('div');
      const allSel = g.items.every((i) => sel.has(list[i].url));
      h.className = 'plg' + (hasCur ? ' cur' : '') + (isOpen ? ' open' : '') + (allSel ? ' sel' : '');
      h.dataset.items = g.items.join(',');
      h.dataset.key = g.key;
      // 左边：数量方块（一组几个一眼看出）；中间：名字、看过几个、看过的进度条；右边：“展开 / 收起”
      h.innerHTML = `<span class="ck" title="选中 / 取消选中这一组"></span><div class="m gline"><div data-no-tr title="${esc(g.key)}">${esc(g.key)}</div><small class="gcnt">${g.items.length} 个视频</small></div>${serBadge(g)}<span class="garr" title="${isOpen ? '收起' : '展开'}">${isOpen ? '－' : '＋'}</span>`; // 不写“展开”两个字（用户要求），点这一行就展开 / 收起，右边小箭头表示
      h.onclick = (e) => {
        const up = e.target.closest('[data-upd]');
        if (up) { e.stopPropagation(); if (window.__dmpSeriesUpdate) window.__dmpSeriesUpdate(up.dataset.upd); return; }
        if (e.target.closest('.ck')) { for (const i of g.items) { if (allSel) sel.delete(list[i].url); else sel.add(list[i].url); } paintSel(); renderList(); return; }
        if (hasCur) { if (isOpen) curClosed.add(g.key); else curClosed.delete(g.key); }
        else { if (isOpen) open.delete(g.key); else open.add(g.key); store.set('plOpen', [...open]); }
        renderList();
      };
      h.oncontextmenu = async (e) => {
        e.preventDefault();
        const id = await window.dmp.popupMenu([{ id: 'rename', label: '整组改名…' }, { id: 'play', label: '播放第一集' }]);
        if (id === 'rename') askRenameGroup(g.key, g.items);
        else if (id === 'play') load(g.items[0]);
      };
      box.appendChild(h);
      shownN += g.items.length;
      if (isOpen) g.items.forEach((i, k) => box.appendChild(row(i, k + 1, true)));
    }
    if (idx < 0) renderRecent();
    paintTabs();
    paintSel();
    updateFold();
    refreshFps();
  }
  const curClosed = new Set(); // 正在播放的组被手动收起了
  /** “隐藏”后面的“收起 / 展开”：有展开的组就全部收起，都收着就全部展开（和安卓 DM 一样） */
  function foldAll() {
    const hs = $$('#plItems .plg');
    if (!hs.length) return toast('列表里没有可以收起的组');
    const anyOpen = hs.some((d) => d.classList.contains('open'));
    const open = new Set(store.get('plOpen', []));
    for (const d of hs) {
      const k = d.dataset.key;
      if (anyOpen) { open.delete(k); if (d.classList.contains('cur')) curClosed.add(k); } else { open.add(k); curClosed.delete(k); }
    }
    store.set('plOpen', [...open]);
    renderList();
  }
  $('#plFold').onclick = foldAll;
  /** 收起 / 展开按钮的字：有展开的组显示“收起”，都收着显示“展开” */
  function updateFold() {
    const hs = $$('#plItems .plg');
    const anyOpen = hs.some((d) => d.classList.contains('open'));
    $('#plFold').textContent = anyOpen ? '收起' : '展开';
    $('#plFold').title = anyOpen ? '收起列表里所有的组' : '展开列表里所有的组';
    $('#plFold').classList.toggle('dim', !hs.length);
  }
  function row(i, num, child) {
      const it = list[i];
      const d = document.createElement('div');
      d.className = 'pli' + (child ? ' child' : '') + (i === idx ? ' cur' : '') + (sel.has(it.url) ? ' sel' : '');
      d.dataset.i = i;
      const pos = prog.pos(it), dur = prog.dur(it);
      const info = view === 'hidden' ? `${fmtSize(it.size)} · 隐藏中${it.missing ? ' · 文件找不到了' : ''}` : (it.remote ? '网络视频' : fmtSize(it.size));
      d.innerHTML = `<span class="ck" title="选中 / 取消选中"></span><span class="n">${i === idx ? (video.paused ? '❚❚' : '▶') : num}</span><div class="m"><div title="${esc(it.name)}" data-no-tr>${esc(it.name)}</div><small>${info}${pos ? ' · ' + progLabel(pos, dur) : prog.seen(it) > 1 ? '<i class="sep"> · </i><span>看过</span>' : ''}</small>${pos && dur ? `<div class="bar"><i style="width:${(pos / dur) * 100}%"></i></div>` : ''}</div>`;
      d.onclick = (e) => {
        // 点左边的勾选框：只选中 / 取消选中这一项，不播放
        if (e.target.closest('.ck')) { if (sel.has(it.url)) sel.delete(it.url); else sel.add(it.url); anchor = i; paintSel(); return; }
        selClick(i, e); // 单击播放，Ctrl 逐个多选，Shift 连选
      };
      // 右键：在多选的项上 → 批量菜单；否则只弹这一项的菜单，不进入“已选”
      d.oncontextmenu = (e) => { e.preventDefault(); if (!sel.has(it.url)) { sel.clear(); paintSel(); } itemMenu(i); };
      d.draggable = view === 'list'; // 只有“列表”能拖动调整顺序
      d.ondragstart = (e) => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; };
      d.ondragover = (e) => {
        if (dragFrom < 0) return;
        e.preventDefault();
        const r = d.getBoundingClientRect();
        d.classList.toggle('drop-before', e.clientY < r.top + r.height / 2);
        d.classList.toggle('drop-after', e.clientY >= r.top + r.height / 2);
      };
      d.ondragleave = () => d.classList.remove('drop-before', 'drop-after');
      d.ondrop = (e) => {
        if (dragFrom < 0) return;
        e.preventDefault();
        e.stopPropagation();
        const after = d.classList.contains('drop-after');
        let to = i + (after ? 1 : 0);
        const curItem = list[idx];
        const dropItem = list[i];
        // 拖动的是选中的项：选中的几项一起移动
        const moving = sel.has(list[dragFrom].url) && sel.size > 1 ? list.filter((x) => sel.has(x.url)) : [list[dragFrom]];
        if (moving.includes(dropItem)) { dragFrom = -1; renderList(); return; }
        list = list.filter((x) => !moving.includes(x));
        to = list.indexOf(dropItem) + (after ? 1 : 0);
        list.splice(to, 0, ...moving);
        idx = list.indexOf(curItem);
        dragFrom = -1;
        saveList();
        renderList();
      };
      return d;
  }
  // ================= 改名（和安卓 DM 播放器一样） =================
  /** 改一个视频的名字（同一个文件夹里；隐藏的只改记录）；看到哪里、最近播放跟着改。成功返回 null，失败返回原因 */
  const CLASH = '已经有同名的文件';
  async function renameAt(i, newName, replace = false) {
    const it = list[i];
    if (!it) return '找不到这个视频';
    const oldKey = pk(it), oldUrl = it.url;
    const playing = i === idx && !!it.path && !it.vid;
    const at = playing ? video.currentTime : 0;
    if (playing) { if (at > 5) store.set('pos.' + oldKey, Math.floor(at)); destroyEngines(); } // Windows 不让给正在打开的文件改名
    const r = it.path || it.vid ? await window.dmp.renameMedia({ path: it.path, vid: it.vid, name: newName, replace }) : { name: newName };
    if (r.error) { if (playing) load(i); return r.clash ? CLASH : r.error; }
    Object.assign(it, r);
    const newKey = pk(it);
    if (newKey !== oldKey) for (const k of ['pos.', 'dur.']) { const v = store.get(k + oldKey, 0); if (v) store.set(k + newKey, v); store.del(k + oldKey); }
    if (it.url !== oldUrl) {
      store.set('recent', store.get('recent', []).map((x) => (x.url === oldUrl ? { ...x, url: it.url, name: it.name } : x)));
      if (sel.delete(oldUrl)) sel.add(it.url);
    }
    if (playing) load(i);
    return null;
  }
  const splitExt = (n) => { const m = /\.[a-z0-9]{1,5}$/i.exec(n || ''); return m ? [n.slice(0, -m[0].length), m[0]] : [n || '', '']; };
  async function askRename(i) {
    const it = list[i];
    const [stem, ext] = splitExt(it.name);
    const r = await ask('改名', [{ key: 'name', label: ext ? `名字（扩展名 ${ext} 不变）` : '名字', value: stem }], '改名');
    if (!r || !(r.name || '').trim() || r.name.trim() === stem) return;
    let err = await renameAt(i, r.name.trim() + ext);
    if (err === CLASH && await askReplace([r.name.trim() + ext], false) === 'replace') { err = await renameAt(i, r.name.trim() + ext, true); if (!err) dropShadowed([list[i]]); }
    toast(err || '已改名');
    if (view === 'list') saveList(); else await reloadView();
    renderList();
  }
  /** 新名字已经有同名文件（多半是重复的旧文件）：问要不要把旧文件移到回收站再改名；返回 'replace' / 'skip' / 取消 */
  async function askReplace(names, canSkip) {
    const shown = names.slice(0, 12).join('\n') + (names.length > 12 ? '\n…' : '');
    const btns = []; // “取消”按钮 choose 自己会加
    if (canSkip) btns.push({ id: 'skip', label: '只改其他的' });
    btns.push({ id: 'replace', label: '旧文件移到回收站并改名', primary: true });
    const r = await choose(`${names.length} 个新名字已经有同名的文件`, `这些同名的文件多半是重复的旧文件。把它们移到回收站（还能找回来），再改名？\n\n${shown}`, btns);
    return r && r.id;
  }
  /** 改名时顶掉的旧文件如果也在列表里，把那一项去掉（不然列表里会有两个同样的） */
  function dropShadowed(renamed) {
    const keep = new Set(renamed), paths = new Set(renamed.filter((x) => x && x.path).map((x) => x.path.toLowerCase()));
    if (!paths.size) return;
    for (let k = list.length - 1; k >= 0; k--) {
      const x = list[k];
      if (keep.has(x) || !x.path || !paths.has(x.path.toLowerCase())) continue;
      if (k === idx) { destroyEngines(); idx = -1; showWelcome(); } else if (k < idx) idx--;
      list.splice(k, 1);
    }
  }
  /** 整组改名：“《西游记》”改成“西游记”，组里的“《西游记》1、2…”都变成“西游记-第1集、西游记-第2集…” */
  async function askRenameGroup(key, items) {
    const r = await ask(`整组改名（${items.length} 个）`, [{ key: 'name', label: '组名（后面自动接 -第1集、-第2集…）', value: key }], '改名');
    const nk = r && (r.name || '').trim();
    if (!nk) return; // 组名不变也照样整理：“小李 - 1”→“小李-第1集”
    let ok = 0;
    const bad = [], clash = [], done = [];
    for (const i of items) {
      const nn = renameInGroup(list[i].name, key, nk);
      if (!nn || nn === list[i].name) continue;
      const err = await renameAt(i, nn);
      if (err === CLASH) clash.push([i, nn]);
      else if (err) bad.push(`${list[i].name}：${err}`); else { ok++; done.push(list[i]); }
    }
    // 新名字已经有同名文件：问一下要不要把旧文件移到回收站再改名
    if (clash.length) {
      const c = await askReplace(clash.map((x) => x[1]), clash.length < ok + clash.length);
      for (const [i, nn] of clash) {
        const err = c === 'replace' ? await renameAt(i, nn, true) : CLASH;
        if (err) bad.push(`${list[i].name}：${err}`); else { ok++; done.push(list[i]); }
      }
    }
    dropShadowed(done);
    const open = new Set(store.get('plOpen', []));
    if (open.delete(key)) { open.add(nk); store.set('plOpen', [...open]); }
    if (curClosed.delete(key)) curClosed.add(nk);
    if (view === 'list') saveList(); else await reloadView();
    renderList();
    if (bad.length) await choose(`有 ${bad.length} 个没改`, bad.join('\n'), [{ id: 'ok', label: '知道了', primary: true }]);
    else toast(`已改名 ${ok} 个`);
  }

  async function itemMenu(i) {
    const it = list[i];
    if (view !== 'list') {
      // 已隐藏：播放、恢复、删除（选中多个时一起）
      const urls = sel.has(it.url) && sel.size > 1 ? [...sel] : [it.url];
      const n = urls.length > 1 ? ` ${urls.length} 个` : '';
      const id = await window.dmp.popupMenu([].concat(view === 'hidden' && urls.length === 1 ? [{ id: 'play', label: '播放' }, { id: 'rename', label: '改名…' }, { id: 'props', label: '属性' }, { type: 'separator' }] : [],
        [{ id: 'restore', label: `恢复${n}（文件挪回原来的位置，放回播放列表）` },
          { id: 'del', label: `删除${n}（文件移到回收站）` }]));
      if (id === 'play') load(i);
      else if (id === 'rename') askRename(i);
      else if (id === 'props') showProps(it);
      else if (id === 'restore') restoreMany(urls);
      else if (id === 'del') removeMany(urls);
      return;
    }
    if (sel.size > 1) {
      const n = sel.size;
      const id2 = await window.dmp.popupMenu([
        { id: 'hide', label: `隐藏所选 ${n} 个`, enabled: list.some((x) => sel.has(x.url) && x.path) },
        { id: 'remove', label: `删除所选 ${n} 个…（Delete）` },
        { type: 'separator' },
        { id: 'all', label: '全选（Ctrl+A）' }, { id: 'none', label: '取消选择' },
      ]);
      if (id2 === 'hide') hideMany([...sel]);
      else if (id2 === 'remove') askDelete([...sel]);
      else if (id2 === 'all') $('#plSelAll').click();
      else if (id2 === 'none') $('#plSelNone').click();
      return;
    }
    const id = await window.dmp.popupMenu([
      { id: 'play', label: '播放' },
      { id: 'restart', label: '从头播放', enabled: !!prog.pos(it) },
      { id: 'folder', label: '在文件夹中显示', enabled: !!it.path },
      { id: 'copy', label: '复制路径 / 地址' },
      { id: 'rename', label: '改名…' },
      { id: 'props', label: '属性' },
      { type: 'separator' },
      { id: 'hide', label: '隐藏（电脑文件夹和其他播放器里看不到）', enabled: !!it.path },
      { id: 'remove', label: '删除…（Delete）' },
      { id: 'others', label: '移除其他所有' },
    ]);
    if (id === 'play') load(i);
    else if (id === 'restart') { prog.delPos(it); load(i); }
    else if (id === 'folder') window.dmp.showItem(it.path);
    else if (id === 'copy') navigator.clipboard.writeText(it.path || it.url);
    else if (id === 'rename') askRename(i);
    else if (id === 'props') showProps(it);
    else if (id === 'hide') hideMany([it.url]);
    else if (id === 'remove') askDelete([it.url]);
    else if (id === 'others') { list = [it]; idx = i === idx ? 0 : -1; saveList(); renderList(); }
  }
  /** 来源：从哪个网站下的（网站名取浏览记录里那个网页的标题最后一段，例如“黄果短剧”）；快传收到的写“快传收到”；其他写“本地文件” */
  function srcOf(it, info) {
    const page = info.referer || info.url;
    if (page) {
      let host = '';
      try { host = new URL(page).host; } catch (_) { /* */ }
      let site = '';
      for (const h of store.get('history', [])) {
        let hh = '';
        try { hh = new URL(h.url).host; } catch (_) { continue; }
        if (hh !== host || !h.title) continue;
        const parts = String(h.title).split(/\s+[|｜\-—–_]\s+/);
        if (parts.length > 1) { site = parts[parts.length - 1].trim(); break; }
      }
      return '网页下载 · ' + (site ? `${site}（${host}）` : host || page);
    }
    if (/DM快传/.test(it.path || '')) return '快传收到';
    if (it.remote || /^https?:/.test(it.url || '')) return '网络视频';
    return '本地文件';
  }
  /** 属性：名字、来源、文件位置、大小、下载地址、视频网页（下载地址和视频网页从电脑 DM 的下载记录里找） */
  async function showProps(it) {
    const info = (await window.dmp.dmTaskInfo(it.name).catch(() => null)) || {};
    const rows = [['名字', it.name], ['来源', srcOf(it, info)], ['文件位置', it.path || it.url], ['大小', it.size ? fmtSize(it.size) : '—'], ['下载地址', info.url || '—'], ['视频网页', info.referer || '—']];
    $('#mTitle').textContent = '属性';
    const body = $('#mBody');
    body.innerHTML = `<div class="props">${rows.map(([k, v]) => `<div class="pr"><span class="pk">${esc(k)}</span><span class="pv" data-no-tr>${esc(v)}</span></div>`).join('')}</div>`;
    const acts = $('#modal .actions');
    const saved = [...acts.children];
    acts.innerHTML = '';
    const close = () => { $('#modal').hidden = true; acts.innerHTML = ''; saved.forEach((c) => acts.appendChild(c)); };
    const btn = (label, fn, primary) => { const b = document.createElement('button'); b.className = 'btn' + (primary ? ' primary' : ''); b.textContent = label; b.onclick = fn; acts.appendChild(b); };
    if (info.url) btn('复制下载地址', () => { navigator.clipboard.writeText(info.url); toast('已复制下载地址'); });
    if (info.referer) {
      btn('复制视频网页', () => { navigator.clipboard.writeText(info.referer); toast('已复制视频网页'); });
      btn('打开视频网页', () => { close(); if (window.makeTab) makeTab(info.referer); }, true);
    }
    btn('关闭', close, !info.referer);
    $('#modal').hidden = false;
  }
  function removeAt(i) {
    if (i === idx) { destroyEngines(); idx = -1; showWelcome(); }
    else if (i < idx) idx--;
    list.splice(i, 1);
    saveList();
    renderList();
  }
  async function plMenu() {
    const id = await window.dmp.popupMenu([
      { id: 'files', label: '添加文件…' }, { id: 'folder', label: '添加文件夹…' }, { id: 'url', label: '添加网址…' },
      { type: 'separator' },
      { id: 'sortName', label: '按文件名排序' }, { id: 'reverse', label: '倒序' },
      { type: 'separator' },
      { id: 'autoFolder', label: '打开一个文件时自动加入同文件夹的视频', checked: settings.autoFolder },
      { id: 'clear', label: '清空播放列表' },
    ]);
    if (id === 'files') openDialog(null, false);
    else if (id === 'folder') openDialog('folder', false);
    else if (id === 'url') askUrl();
    else if (id === 'sortName' || id === 'reverse') {
      const cur = list[idx];
      if (id === 'sortName') list.sort((a, b) => natural(a.name, b.name)); else list.reverse();
      idx = list.indexOf(cur);
      saveList(); renderList();
    } else if (id === 'autoFolder') saveSettings({ autoFolder: !settings.autoFolder });
    else if (id === 'clear') { destroyEngines(); list = []; idx = -1; saveList(); renderList(); showWelcome(); }
  }
  function showWelcome() {
    $('#welcome').hidden = false;
    $('#audioCover').hidden = true;
    $('#viz').hidden = true;
    $('#bigPlay').hidden = true;
    $('#spinner').hidden = true;
    document.title = 'DM-player';
    renderRecent();
  }

  // ================= 屏幕提示 =================
  let osdTimer;
  function osd(text) {
    const o = $('#osd');
    o.textContent = text;
    o.hidden = false;
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => { o.hidden = true; }, 1600);
  }

  // ================= 鼠标：单击暂停、双击全屏、滚轮音量、右键菜单、自动隐藏控制栏 =================
  let clickTimer = null, idleTimer = null;
  function wake() {
    stage.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (!video.paused && !$('#controls').matches(':hover')) stage.classList.add('idle'); }, 2500);
  }
  stage.addEventListener('mousemove', wake);
  stage.addEventListener('mouseleave', () => { if (!video.paused) stage.classList.add('idle'); });
  const onVideoArea = (e) => !e.target.closest('#controls, #welcome, .panel, #bigPlay');
  // 单击：只有点画面中间三分之一（左、中、右分）才暂停 / 播放，左右两边只显示控制栏；双击还是全屏
  // （安卓竖屏按上、中、下分，电脑不用：用户说电脑这里不跟着改）
  stage.addEventListener('click', (e) => {
    if (!onVideoArea(e) || idx < 0) return;
    clearTimeout(clickTimer);
    const r = stage.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (r.width > 0 && (x < r.width / 3 || x > r.width * 2 / 3)) { wake(); return; }
    clickTimer = setTimeout(togglePlay, 220);
  });
  stage.addEventListener('dblclick', (e) => { if (!onVideoArea(e)) return; clearTimeout(clickTimer); toggleFull(); });
  stage.addEventListener('wheel', (e) => {
    if (e.target.closest('#playlist')) return;
    e.preventDefault();
    if (e.ctrlKey) { video.currentTime += e.deltaY < 0 ? settings.seekStep : -settings.seekStep; osd(fmtTime(video.currentTime)); return; }
    video.volume = Math.min(1, Math.max(0, video.volume + (e.deltaY < 0 ? 0.05 : -0.05)));
    video.muted = false;
    osd('音量 ' + Math.round(video.volume * 100) + '%');
  }, { passive: false });
  stage.addEventListener('contextmenu', async (e) => {
    e.preventDefault();
    const has = idx >= 0;
    const id = await window.dmp.popupMenu([
      { id: 'open', label: '打开文件…（Ctrl+O）' }, { id: 'folder', label: '打开文件夹…' }, { id: 'url', label: '打开网址…（Ctrl+U）' },
      { type: 'separator' },
      { id: 'play', label: video.paused ? '播放' : '暂停', enabled: has },
      { id: 'speed', label: '播放速度', enabled: has, submenu: SPEEDS.map((s) => ({ id: 's' + s, label: s + ' 倍', checked: Math.abs(video.playbackRate - s) < 0.01 })) },
      { id: 'ab', label: abA == null ? 'A-B 循环：设置 A 点（R）' : abB == null ? 'A-B 循环：设置 B 点（R）' : '取消 A-B 循环（R）', enabled: has },
      { id: 'shot', label: '截图（S）', enabled: has },
      { id: 'sub', label: '字幕…', enabled: has },
      { id: 'adjust', label: '画面调节…', enabled: has },
      { type: 'separator' },
      { id: 'pip', label: '画中画（P）', enabled: has },
      { id: 'full', label: '全屏（F）' },
      { id: 'list', label: '播放列表（Ctrl+L）' },
      { id: 'info', label: '视频信息', enabled: has },
    ]);
    if (!id) return;
    if (id === 'open') openDialog(); else if (id === 'folder') openDialog('folder'); else if (id === 'url') askUrl();
    else if (id === 'play') togglePlay();
    else if (id.startsWith('s') && /^s[\d.]+$/.test(id)) setSpeed(Number(id.slice(1)));
    else if (id === 'ab') abToggle();
    else if (id === 'shot') screenshot();
    else if (id === 'sub') subMenu();
    else if (id === 'adjust') $('#adjustPanel').hidden = false;
    else if (id === 'pip') pip();
    else if (id === 'full') toggleFull();
    else if (id === 'list') togglePlaylist();
    else if (id === 'info') info();
  });
  function info() {
    const it = list[idx];
    const q = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null;
    toast(`${it.name}\n分辨率 ${video.videoWidth}×${video.videoHeight} · 时长 ${fmtTime(video.duration)}${it.size ? ' · ' + fmtSize(it.size) : ''}${q ? ' · 丢帧 ' + q.droppedVideoFrames : ''}\n${it.path || it.url}`, 6000);
  }
  function abToggle() {
    if (abA == null) { abA = video.currentTime; osd('A 点：' + fmtTime(abA)); }
    else if (abB == null) {
      if (video.currentTime <= abA) return osd('B 点要在 A 点后面');
      abB = video.currentTime;
      osd(`A-B 循环：${fmtTime(abA)} → ${fmtTime(abB)}`);
      video.currentTime = abA;
    } else { abA = abB = null; osd('已取消 A-B 循环'); }
    drawAB();
  }
  function drawAB() {
    const box = $('#abMarks');
    box.innerHTML = '';
    const d = video.duration;
    if (!d || abA == null) return;
    const mk = (t) => { const i = document.createElement('i'); i.style.left = (t / d) * 100 + '%'; box.appendChild(i); };
    mk(abA);
    if (abB != null) {
      mk(abB);
      const r = document.createElement('div');
      r.className = 'ab';
      r.style.left = (abA / d) * 100 + '%';
      r.style.width = ((abB - abA) / d) * 100 + '%';
      box.appendChild(r);
    }
  }

  // ================= 拖文件进来 =================
  for (const el of [stage, $('#playlist')]) {
    el.addEventListener('dragover', (e) => { if (dragFrom >= 0) return; e.preventDefault(); stage.classList.add('dragover'); });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) stage.classList.remove('dragover'); });
    el.addEventListener('drop', (e) => {
      if (dragFrom >= 0) return;
      e.preventDefault();
      stage.classList.remove('dragover');
      const files = [...e.dataTransfer.files].map((f) => window.dmp.pathOf(f)).filter(Boolean);
      const subs = files.filter((f) => /\.(srt|vtt|ass|ssa)$/i.test(f));
      if (subs.length && idx >= 0) loadSubtitle(subs[0]);
      const media = files.filter((f) => !/\.(srt|vtt|ass|ssa)$/i.test(f));
      if (media.length) openFiles(media, idx < 0 || el === stage);
      const url = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
      if (!files.length && /^https?:\/\//.test(url || '')) playUrl({ url: url.trim() });
    });
  }

  // ================= 快捷键 =================
  let holdTimer = null, holding = false, speedBeforeHold = 1;
  function onKey(e) {
    const k = e.key;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && (k === 'a' || k === 'A') && !$('#playlist').classList.contains('hide') && list.length) { e.preventDefault(); $('#plSelAll').click(); return true; } // 全选播放列表
    if (k === 'Escape' && sel.size) { sel.clear(); paintSel(); return true; }
    if (k === ' ' || k === 'k' || k === 'K') { e.preventDefault(); togglePlay(); return true; }
    if (k === 'ArrowRight' && !ctrl) {
      e.preventDefault();
      // 按住右方向键：倍速快进，松开恢复；短按：快进几秒
      if (e.repeat) {
        if (!holding && !video.paused) { holding = true; speedBeforeHold = video.playbackRate; video.playbackRate = Math.max(settings.holdSpeed, speedBeforeHold); osd('▶▶ ' + video.playbackRate + ' 倍速快进中'); }
        return true;
      }
      return true;
    }
    if (k === 'ArrowLeft' && !ctrl) { e.preventDefault(); video.currentTime -= e.shiftKey ? 30 : settings.seekStep; osd('◀◀ ' + fmtTime(video.currentTime)); return true; }
    if (k === 'ArrowUp') { e.preventDefault(); video.volume = Math.min(1, video.volume + 0.05); video.muted = false; osd('音量 ' + Math.round(video.volume * 100) + '%'); return true; }
    if (k === 'ArrowDown') { e.preventDefault(); video.volume = Math.max(0, video.volume - 0.05); osd('音量 ' + Math.round(video.volume * 100) + '%'); return true; }
    if (ctrl && (k === 'o' || k === 'O')) { e.preventDefault(); openDialog(); return true; }
    if (ctrl && (k === 'u' || k === 'U')) { e.preventDefault(); askUrl(); return true; }
    if (ctrl && (k === 'l' || k === 'L')) { e.preventDefault(); togglePlaylist(); return true; }
    if (ctrl) return false;
    switch (k) {
      case 'f': case 'F': case 'Enter': toggleFull(); return true;
      case 'Escape': if (document.body.classList.contains('fullscreen')) { toggleFull(false); return true; } return false;
      case 'm': case 'M': video.muted = !video.muted; osd(video.muted ? '静音' : '取消静音'); return true;
      case '[': setSpeed(video.playbackRate - 0.25); return true;
      case ']': setSpeed(video.playbackRate + 0.25); return true;
      case '\\': case 'Backspace': setSpeed(1); return true;
      case 'PageUp': prev(); return true;
      case 'PageDown': next(false); return true;
      case 's': case 'S': screenshot(); return true;
      case 'p': case 'P': pip(); return true;
      case 'l': case 'L': cycleLoop(); return true;
      case 'r': case 'R': abToggle(); return true;
      case 'z': case 'Z': shiftSub(-0.5); return true;
      case 'x': case 'X': shiftSub(0.5); return true;
      case ',': video.pause(); video.currentTime -= 1 / 30; osd('上一帧'); return true;
      case '.': video.pause(); video.currentTime += 1 / 30; osd('下一帧'); return true;
      case 'Delete':
        // 有选中的就删选中的（Shift+Delete 连文件一起删），没有就移除正在播放的
        if (sel.size) { if (view === 'list') askDelete([...sel]); else removeMany([...sel]); } else if (idx >= 0 && view === 'list') askDelete([list[idx].url]);
        return true;
      default:
        if (/^[0-9]$/.test(k) && video.duration) { video.currentTime = (Number(k) / 10) * video.duration; osd(fmtTime(video.currentTime)); return true; }
    }
    return false;
  }
  function onKeyUp(e) {
    if (e.key !== 'ArrowRight') return false;
    clearTimeout(holdTimer);
    if (holding) { holding = false; video.playbackRate = speedBeforeHold; osd(speedBeforeHold + ' 倍速'); }
    else { video.currentTime += e.shiftKey ? 30 : settings.seekStep; osd('▶▶ ' + fmtTime(video.currentTime)); }
    return true;
  }

  renderList();
  showWelcome();
  applyAdjust();
  /** DM 下载好的：加进播放列表（不播放；正在看“隐藏”时也加进“列表”） */
  function addFromDM(items) {
    if (view === 'list') {
      const before = list.length;
      addItems(items, false);
      return list.length - before;
    }
    const base = mainList || store.get('playlist', []);
    const n0 = base.length;
    addToMain(items);
    return (mainList || store.get('playlist', [])).length - n0;
  }
  return { hiddenNames: () => ((typeof vaultData !== 'undefined' && vaultData && vaultData.hidden) || []).map((x) => x.name || ''), render: () => renderList(), openFiles, addItems, addFromDM, renderRecent, playUrl, onKey, onKeyUp, togglePlay, toggleFull, askRename, askRenameGroup, refreshFps, progressOf: (url) => prog.pos(list.find((x) => x.url === url) || {}), get current() { return list[idx]; } };
})();
window.player = player;
