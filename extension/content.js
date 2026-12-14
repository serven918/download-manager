'use strict';

// 网页里的“下载此视频”浮动面板、按住 Alt 不接管、收集页面链接
(() => {
  // 扩展更新 / 重新加载后，旧的脚本会失效：新脚本照常运行，旧脚本自行清理
  if (window.__idwAlive && window.__idwAlive()) return;
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (_) { return false; } };
  window.__idwAlive = alive;
  if (window.__idwTeardown) { try { window.__idwTeardown(); } catch (_) { /* ignore */ } }

  const DEFAULT_TYPES =
    'zip rar 7z tar gz bz2 xz iso exe msi apk dmg pkg deb rpm mp4 mkv avi mov wmv flv webm m4v rmvb rm 3gp mpg mpeg m2ts vob mp3 flac wav aac m4a ogg oga opus wma ape amr m4b pdf doc docx xls xlsx ppt pptx epub torrent bin img';
  let items = [];
  let showPanel = true;
  let dismissed = false;
  let target = null;
  let hideTimer = null;
  let menuOpen = false;
  let px = -1;
  let py = -1;
  let rafId = 0;

  const send = (msg) => {
    if (!alive()) { teardown(); return Promise.resolve(null); }
    let p;
    try { p = chrome.runtime.sendMessage(msg); } catch (_) { return Promise.resolve(null); }
    // DM 没在运行时，后台会自动启动它（可能要几秒），先告诉用户正在启动
    if (/^(download-|open-help)/.test(msg.type)) {
      let done = false;
      const t = setTimeout(() => { if (!done) toast('DM 没在运行，正在自动启动 DM…'); }, 900);
      return Promise.resolve(p).finally(() => { done = true; clearTimeout(t); });
    }
    return p;
  };
  let torn = false;
  function teardown() {
    if (torn) return;
    torn = true;
    try { host.remove(); } catch (_) { /* ignore */ }
  }
  window.__idwTeardown = teardown;

  chrome.storage.local.get(['showPanel']).then((r) => { showPanel = r.showPanel !== false; });
  chrome.storage.onChanged.addListener((c) => {
    if (c.showPanel) { showPanel = c.showPanel.newValue !== false; if (!showPanel) hide(true); }
  });

  // ---------- 界面（Shadow DOM，不受网页样式影响） ----------
  const host = document.createElement('idw-panel-host');
  host.style.cssText = 'all: initial; position: fixed; inset: 0 auto auto 0; width: 0; height: 0; z-index: 2147483647;';
  const root = host.attachShadow({ mode: 'closed' });
  if (self.dmI18n) self.dmI18n.dom(root); // 按 DM 的语言翻译按钮和提示
  root.innerHTML = `
  <style>
    :host { all: initial; }
    * { box-sizing: border-box; font-family: "Segoe UI", "Microsoft YaHei UI", "PingFang SC", sans-serif; }
    .panel { position: fixed; display: none; flex-direction: column; align-items: flex-end; gap: 6px; pointer-events: auto; }
    .panel.show { display: flex; }
    .bar { display: flex; align-items: stretch; height: 30px; border-radius: 7px; overflow: hidden;
      box-shadow: 0 4px 14px rgba(0,0,0,.35); background: #1a6ef5; color: #fff; font-size: 13px; }
    .main { display: flex; align-items: center; gap: 7px; padding: 0 10px 0 9px; border: 0; background: transparent; color: inherit;
      cursor: pointer; font-size: 13px; font-weight: 600; white-space: nowrap; }
    .main:hover, .close:hover { background: rgba(255,255,255,.16); }
    .main svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
    .badge { min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: rgba(255,255,255,.25); font-size: 11px; line-height: 18px; text-align: center; }
    .close { width: 26px; border: 0; border-left: 1px solid rgba(255,255,255,.25); background: transparent; color: inherit; cursor: pointer; font-size: 15px; line-height: 1; }
    .menu { display: none; min-width: 260px; max-width: 360px; max-height: 320px; overflow: auto; padding: 5px; border-radius: 9px;
      background: #fff; color: #1d2129; box-shadow: 0 10px 30px rgba(0,0,0,.3); }
    .menu.show { display: block; }
    .item { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border: 0; border-radius: 6px; background: transparent;
      cursor: pointer; text-align: left; font-size: 13px; color: inherit; }
    .item:hover:not(:disabled) { background: #e8f0fe; }
    .item:disabled { cursor: default; opacity: .5; }
    .tag { flex: none; padding: 1px 6px; border-radius: 4px; font-size: 11px; font-weight: 700; color: #fff; background: #1a6ef5; }
    .tag.a { background: #9333ea; } .tag.f { background: #c2410c; }
    .label { flex: 1; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .meta { flex: none; color: #7a808a; font-size: 12px; }
    .head { padding: 4px 10px 6px; font-size: 12px; color: #7a808a; }
    .toast { position: fixed; right: 20px; bottom: 24px; display: none; max-width: 340px; padding: 10px 14px; border-radius: 8px;
      background: rgba(20,24,32,.92); color: #fff; font-size: 13px; box-shadow: 0 6px 20px rgba(0,0,0,.3); pointer-events: none; }
    .toast.show { display: block; }
    /* 悬停按钮：和“下载此视频”同一个样式 */
    .hover { position: fixed; display: none; align-items: stretch; height: 30px; border-radius: 7px; overflow: hidden; pointer-events: auto;
      background: #1a6ef5; color: #fff; font-size: 13px; box-shadow: 0 4px 14px rgba(0,0,0,.35); animation: idwIn .12s ease-out; }
    .hover.show { display: flex; }
    @keyframes idwIn { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: none; } }
    .hover button { border: 0; background: transparent; color: inherit; cursor: pointer; padding: 0; font-size: 13px; }
    .hover button:hover { background: rgba(255,255,255,.16); }
    .hover .go { display: flex; align-items: center; gap: 7px; padding: 0 10px 0 9px; font-weight: 600; white-space: nowrap; }
    .hover .go svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
    .hover .badge { min-width: 18px; height: 18px; padding: 0 6px; border-radius: 9px; background: rgba(255,255,255,.25); font-size: 11px; line-height: 18px; text-align: center; text-transform: uppercase; }
    .hover .sm { width: 26px; border-left: 1px solid rgba(255,255,255,.25); font-weight: 700; line-height: 1; }
    .hover .off { font-size: 15px; font-weight: 400; }
    @media (prefers-color-scheme: dark) {
      .menu { background: #24272d; color: #e6e8eb; } .item:hover:not(:disabled) { background: #2a3a55; }
    }
  </style>
  <div class="panel" part="panel">
    <div class="bar">
      <button class="main" title="用 DM 下载网页里的视频">
        <svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>
        <span>下载此视频</span><span class="badge">1</span>
      </button>
      <button class="close" title="本页不再显示">×</button>
    </div>
    <div class="menu"></div>
  </div>
  <div class="hover">
    <button class="go" title="用 DM 多线程下载"><svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg><span class="txt">使用 DM 下载</span><span class="badge"></span></button>
    <button class="sm help" title="这是什么？">?</button>
    <button class="sm off" title="在本网站隐藏此按钮">×</button>
  </div>
  <div class="toast"></div>`;
  const panel = root.querySelector('.panel');
  const menu = root.querySelector('.menu');
  const badge = root.querySelector('.badge');
  const toastEl = root.querySelector('.toast');

  function attachHost() {
    const parent = document.fullscreenElement || document.documentElement;
    if (host.parentNode !== parent) parent.appendChild(host);
  }
  document.addEventListener('fullscreenchange', attachHost);

  let toastTimer = null;
  function toast(text) {
    attachHost();
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
  }

  // ---------- 按页面主题命名 ----------
  const GENERIC = /^(下载|下載|点击下载|點擊下載|立即下载|download|click here|here|link|链接|播放|play|mp3|mp4)$/i;
  const squash = (t) => String(t || '').replace(/\s+/g, ' ').trim();

  // 去掉标题里的网站名后缀，例如“xxx_哔哩哔哩_bilibili”、“xxx - 某某网”
  function cleanTitle(t) {
    let s = squash(t).replace(/^\(\d+\)\s*/, ''); // 去掉“(3) ”这种未读数
    if (typeof TitleClean !== 'undefined') s = TitleClean.clean(s); // 去掉“短剧视频 在线观看 | 某某短剧”这类字（和 DM-player、安卓一样）
    const parts = s.split(/\s+[-|–—]\s+|\s*_\s*|\s*\|\s*/).filter(Boolean);
    while (parts.length > 1 && parts[parts.length - 1].length <= 24) parts.pop();
    s = parts.length ? parts.join(' - ') : s;
    return s.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  };

  // 找视频上方最像“标题”的元素：离得近、字大、加粗、h1 优先
  function headingNear(anchor) {
    const ar = anchor ? anchor.getBoundingClientRect() : null;
    const sel = 'h1, h2, h3, [class*="title" i], [id*="title" i], [class*="name" i]';
    let best = null;
    let bestScore = -Infinity;
    for (const el of document.querySelectorAll(sel)) {
      if (anchor && (el.contains(anchor) || anchor.contains(el))) continue;
      if (!visible(el)) continue;
      const text = squash(el.innerText);
      if (text.length < 2 || text.length > 100 || / \/ |›|»/.test(text)) continue; // 跳过面包屑
      const r = el.getBoundingClientRect();
      if (r.height > 140) continue;
      const cs = getComputedStyle(el);
      const size = parseFloat(cs.fontSize) || 14;
      let score = size + (parseInt(cs.fontWeight, 10) >= 600 ? 6 : 0) + (el.tagName === 'H1' ? 14 : el.tagName === 'H2' ? 6 : 0);
      if (ar) {
        const gap = ar.top - r.bottom; // 在视频上方多远
        if (gap >= -20 && gap <= 360) score += 40 - gap / 10;
        else if (r.top >= ar.bottom && r.top - ar.bottom <= 200) score += 10 - (r.top - ar.bottom) / 20; // 视频正下方的标题
        else score -= 40;
      }
      if (score > bestScore) { bestScore = score; best = text; }
    }
    return best;
  }

  // 视频、音频按“窗口标题”命名（标签页上看到的名字，去掉网站名）；
  // 播放器附近的标题如果包含窗口标题、且信息更多（例如多了“第3集”），用那个标题
  // 网页告诉浏览器的“正在播放”标题（Chrome 媒体控件里显示的那个，抖音、B 站等都会设置）
  function sessionTitle() {
    try {
      const md = navigator.mediaSession && navigator.mediaSession.metadata;
      return md && md.title ? cleanTitle(md.title) : '';
    } catch (_) {
      return '';
    }
  }

  function pageTopic(anchor) {
    const tabTitle = sessionTitle() || cleanTitle(document.title);
    const heading = cleanTitle(headingNear(anchor) || '');
    const norm = (x) => x.replace(/\s+/g, '');
    if (heading && tabTitle && norm(heading).includes(norm(tabTitle)) && norm(heading).length > norm(tabTitle).length) return heading;
    if (tabTitle) return tabTitle;
    const og = document.querySelector('meta[property="og:title"], meta[name="og:title"], meta[name="twitter:title"]');
    return cleanTitle(heading || (og && og.content) || '');
  }

  // ---------- 资源列表 ----------
  const fmtSize = (n) => {
    if (!(n > 0)) return '';
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (n >= 1024 && i < 3) { n /= 1024; i++; }
    return n.toFixed(n >= 100 || i === 0 ? 0 : 1) + ' ' + u[i];
  };
  const fmtDur = (s) => {
    if (!(s > 0)) return '';
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), p = (x) => String(x).padStart(2, '0');
    return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`;
  };

  // 展开成菜单行：主播放列表的每个画质各占一行
  function rows() {
    const out = [];
    for (const it of items) {
      if (it.pending) continue;
      if (it.kind === 'hls' && it.master && !it.unsupported) {
        for (const v of it.variants) {
          const q = v.height ? `${v.height}p` : v.resolution || `${Math.round(v.bandwidth / 1000)} kbps`;
          out.push({ item: it, variantUrl: v.url, tag: 'HLS', cls: '', label: q, meta: [v.resolution, fmtDur(it.duration)].filter(Boolean).join(' · '), score: 1e12 + v.height * 1e6 + v.bandwidth });
        }
      } else if (it.kind === 'dash') {
        out.push({ item: it, tag: 'MP4', cls: 'f', label: '视频（音视频自动合并）', meta: `${it.urls.length} 条流 · ${fmtSize(it.size)}`, score: 2e12 });
      } else if (it.kind === 'hls') {
        out.push({ item: it, tag: 'HLS', cls: '', label: it.unsupported || '视频流', meta: fmtDur(it.duration), disabled: !!it.unsupported, score: it.unsupported ? 0 : 1e12 });
      } else {
        out.push({
          item: it, tag: (it.ext || 'mp4').toUpperCase().slice(0, 4), cls: it.audio ? 'a' : 'f',
          label: it.audio ? '音频' : '视频文件', meta: fmtSize(it.size), score: (it.audio ? 0 : 1e9) + Math.max(0, it.size),
        });
      }
    }
    return out.sort((a, b) => b.score - a.score);
  }

  function renderMenu() {
    const list = rows();
    badge.textContent = String(list.filter((r) => !r.disabled).length);
    menu.innerHTML = '<div class="head">选择要下载的资源（画质从高到低）</div>';
    for (const r of list) {
      const b = document.createElement('button');
      b.className = 'item';
      b.disabled = !!r.disabled;
      b.innerHTML = `<span class="tag ${r.cls}"></span><span class="label"></span><span class="meta"></span>`;
      b.querySelector('.tag').textContent = r.tag;
      b.querySelector('.label').textContent = r.label;
      b.querySelector('.meta').textContent = r.meta;
      b.addEventListener('click', async (e) => {
        e.stopPropagation();
        menu.classList.remove('show');
        menuOpen = false;
        const res = await send({ type: 'download-media', item: r.item, variantUrl: r.variantUrl, title: window === window.top ? pageTopic(target) : sessionTitle() || cleanTitle(headingNear(target) || '') }); // 在 iframe 里找不到标题时，由后台去问顶层页面
        toast(res && res.ok ? `已发送到 DM：${r.label}` : (res && res.error) || '发送失败');
      });
      menu.appendChild(b);
    }
    return list;
  }

  // ---------- 面板跟随视频 ----------
  function videos() {
    return [...document.querySelectorAll('video')].filter((v) => {
      const r = v.getBoundingClientRect();
      return r.width >= 200 && r.height >= 110 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    });
  }

  function hasDownloadable() {
    return items.some((i) => !i.pending);
  }

  function place() {
    if (!target || !target.isConnected) return hide(true);
    const r = target.getBoundingClientRect();
    const w = panel.offsetWidth || 160;
    panel.style.top = Math.max(4, Math.min(innerHeight - 40, r.top + 10)) + 'px';
    panel.style.left = Math.max(4, Math.min(innerWidth - w - 4, r.right - w - 10)) + 'px';
  }

  function loop() {
    if (!panel.classList.contains('show')) { rafId = 0; return; }
    place();
    rafId = requestAnimationFrame(loop);
  }

  function show(video) {
    if (dismissed || !showPanel || !hasDownloadable()) return;
    attachHost();
    target = video;
    clearTimeout(hideTimer);
    if (!panel.classList.contains('show')) {
      renderMenu();
      panel.classList.add('show');
    }
    place();
    if (!rafId) rafId = requestAnimationFrame(loop);
  }

  function hide(now) {
    clearTimeout(hideTimer);
    const doHide = () => {
      if (menuOpen) return;
      panel.classList.remove('show');
      menu.classList.remove('show');
      target = null;
    };
    if (now) { menuOpen = false; doHide(); } else hideTimer = setTimeout(doHide, 1500);
  }

  const inside = (r, x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  function check() {
    if (dismissed || !showPanel || !hasDownloadable()) return;
    if (panel.classList.contains('show') && inside(panel.getBoundingClientRect(), px, py)) { clearTimeout(hideTimer); return; }
    const v = videos().find((x) => inside(x.getBoundingClientRect(), px, py));
    if (v) show(v);
    else if (panel.classList.contains('show')) hide(false);
  }

  let pending = false;
  document.addEventListener('pointermove', (e) => {
    if (torn) return;
    if (!alive()) { teardown(); return; }
    px = e.clientX;
    py = e.clientY;
    if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; check(); }); }
  }, { capture: true, passive: true });

  root.querySelector('.main').addEventListener('click', (e) => {
    e.stopPropagation();
    const list = renderMenu();
    const usable = list.filter((r) => !r.disabled);
    if (usable.length === 1 && list.length === 1) {
      usable[0] && menu.querySelector('.item').click();
      return;
    }
    menuOpen = !menuOpen;
    menu.classList.toggle('show', menuOpen);
    place();
  });
  root.querySelector('.close').addEventListener('click', (e) => {
    e.stopPropagation();
    dismissed = true;
    hide(true);
    toast('本页不再显示下载面板，刷新页面后恢复');
  });
  document.addEventListener('mousedown', (e) => {
    if (menuOpen && !e.composedPath().includes(host)) { menuOpen = false; menu.classList.remove('show'); }
  }, true);

  function setItems(list) {
    const before = items.filter((i) => !i.pending).length;
    items = list || [];
    if (panel.classList.contains('show')) renderMenu();
    // 第一次发现视频且正在播放：主动弹出几秒
    if (!before && hasDownloadable() && showPanel && !dismissed) {
      const playing = videos().find((v) => !v.paused);
      if (playing) { show(playing); hide(false); hideTimer = setTimeout(() => hide(false), 2500); }
    }
  }

  // ---------- 鼠标悬停在可下载内容上：浮出“使用 DM 下载” ----------
  const hoverEl = root.querySelector('.hover');
  let hoverOn = true;
  let linkTypes = new Set();
  let hoverTarget = null; // { el, url, kind }
  let hoverHideTimer = null;
  const host_ = location.hostname;
  chrome.storage.local.get(['hoverButton', 'hoverOffHosts', 'linkTypes']).then((r) => {
    hoverOn = r.hoverButton !== false && !(r.hoverOffHosts || []).includes(host_);
    linkTypes = new Set(String(r.linkTypes || DEFAULT_TYPES).toLowerCase().split(/\s+/).filter(Boolean));
  });
  chrome.storage.onChanged.addListener((ch) => {
    if (ch.hoverButton || ch.hoverOffHosts) {
      chrome.storage.local.get(['hoverButton', 'hoverOffHosts']).then((r) => {
        hoverOn = r.hoverButton !== false && !(r.hoverOffHosts || []).includes(host_);
        if (!hoverOn) hideHover(true);
      });
    }
    if (ch.linkTypes) linkTypes = new Set(String(ch.linkTypes.newValue || DEFAULT_TYPES).toLowerCase().split(/\s+/).filter(Boolean));
  });

  const extOfUrl = (u) => {
    try { return (/\.([a-z0-9]{1,8})$/i.exec(new URL(u, location.href).pathname) || [, ''])[1].toLowerCase(); } catch (_) { return ''; }
  };

  // 找出鼠标下面能下载的东西
  function downloadableAt(el) {
    if (!el || el === host || !el.closest) return null;
    const a = el.closest('a[href]');
    if (a && /^https?:/i.test(a.href) && (linkTypes.has(extOfUrl(a.href)) || a.hasAttribute('download'))) {
      return { el: a, url: a.href, kind: 'link' };
    }
    const media = el.closest('audio');
    if (media) {
      const src = media.currentSrc || media.src;
      if (/^https?:/i.test(src)) return { el: media, url: src, kind: 'audio' };
    }
    const img = el.tagName === 'IMG' ? el : null;
    if (img) {
      const src = img.currentSrc || img.src;
      const r = img.getBoundingClientRect();
      if (/^https?:/i.test(src) && r.width >= 100 && r.height >= 80 && (img.naturalWidth >= 120 || img.naturalHeight >= 120)) {
        return { el: img, url: src, kind: 'image' };
      }
    }
    return null;
  }

  function placeHover() {
    if (!hoverTarget || !hoverTarget.el.isConnected) return hideHover(true);
    const r = hoverTarget.el.getBoundingClientRect();
    const w = hoverEl.offsetWidth || 150;
    let top;
    let left;
    if (hoverTarget.kind === 'image') {
      // 图片：右上角内侧
      top = r.top + 8;
      left = r.right - w - 8;
    } else {
      // 链接、音频：在上方，放不下就放下方
      top = r.top - 36 >= 2 ? r.top - 36 : r.bottom + 6;
      left = r.left;
    }
    hoverEl.style.top = Math.max(2, Math.min(innerHeight - 34, top)) + 'px';
    hoverEl.style.left = Math.max(2, Math.min(innerWidth - w - 2, left)) + 'px';
  }

  function showHover(t) {
    clearTimeout(hoverHideTimer);
    if (hoverTarget && hoverTarget.el === t.el && hoverEl.classList.contains('show')) return;
    attachHost();
    hoverTarget = t;
    const ext = extOfUrl(t.url);
    const media = /^(mp4|mkv|avi|mov|wmv|flv|webm|m4v|rmvb|rm|3gp|mpg|mpeg)$/.test(ext) ? '视频' : /^(mp3|flac|wav|aac|m4a|ogg|oga|opus|wma|ape|amr|m4b)$/.test(ext) ? '音频' : '';
    // 先翻译好再放进去，按钮宽度才对，位置才不会偏
    const tr = (s) => (self.dmI18n ? self.dmI18n.t(s) : s);
    hoverEl.querySelector('.go .txt').textContent =
      tr(t.kind === 'image' ? '下载此图片' : t.kind === 'audio' ? '下载此音频' : media ? `下载此${media}` : '使用 DM 下载');
    const badge = hoverEl.querySelector('.go .badge');
    badge.textContent = ext ? ext.slice(0, 4) : '';
    badge.style.display = ext ? '' : 'none';
    hoverEl.classList.remove('show');
    void hoverEl.offsetWidth; // 重新播放出现动画
    hoverEl.classList.add('show');
    placeHover();
  }

  function hideHover(now) {
    clearTimeout(hoverHideTimer);
    const go = () => { hoverEl.classList.remove('show'); hoverTarget = null; };
    if (now) go(); else hoverHideTimer = setTimeout(go, 700);
  }

  function checkHover(target) {
    if (!hoverOn) return;
    if (hoverEl.classList.contains('show') && inside(hoverEl.getBoundingClientRect(), px, py)) { clearTimeout(hoverHideTimer); return; }
    const t = downloadableAt(target);
    if (t) showHover(t);
    else if (hoverEl.classList.contains('show')) {
      // 还在原来的元素上（例如链接里的文字）就不隐藏
      if (hoverTarget && inside(hoverTarget.el.getBoundingClientRect(), px, py)) return;
      hideHover(false);
    }
  }

  let hoverPending = null;
  document.addEventListener('pointermove', (e) => {
    if (torn) return;
    const tgt = e.composedPath()[0];
    if (hoverPending) { hoverPending = tgt; return; }
    hoverPending = tgt;
    requestAnimationFrame(() => { const t = hoverPending; hoverPending = null; checkHover(t); });
  }, { capture: true, passive: true });
  addEventListener('scroll', () => { if (hoverEl.classList.contains('show')) placeHover(); }, { capture: true, passive: true });

  hoverEl.querySelector('.go').addEventListener('click', async (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (!hoverTarget) return;
    const t = hoverTarget;
    hideHover(true);
    // 音频、视频按主题命名：链接文字（通常是歌名）优先，其次页面标题
    let filename = '';
    const ext = extOfUrl(t.url);
    const isMedia = t.kind === 'audio' || /^(mp4|mkv|avi|mov|wmv|flv|webm|m4v|rmvb|rm|3gp|mpg|mpeg|mp3|flac|wav|aac|m4a|ogg|oga|opus|wma|ape|amr|m4b)$/.test(ext);
    if (isMedia) {
      // 视频、音频按窗口标题命名；窗口标题为空时才用链接文字
      const linkText = t.kind === 'link' ? cleanTitle(t.el.innerText || t.el.getAttribute('title') || '') : '';
      const name = pageTopic(t.el) || (linkText && !GENERIC.test(linkText) && !/^https?:/i.test(linkText) ? linkText : '');
      if (name) filename = `${name}.${ext || (t.kind === 'audio' ? 'mp3' : 'mp4')}`;
    }
    const res = await send({ type: 'download-url', url: t.url, kind: t.kind, filename });
    toast(res && res.ok ? '已发送到 DM' : (res && res.error) || '发送失败');
  });
  hoverEl.querySelector('.help').addEventListener('click', async (e) => {
    e.stopPropagation();
    e.preventDefault();
    const res = await send({ type: 'open-help', section: 'browser' });
    if (!(res && res.ok)) toast('没能启动 DM，请手动打开 DM 后再试');
  });
  hoverEl.querySelector('.off').addEventListener('click', async (e) => {
    e.stopPropagation();
    e.preventDefault();
    hideHover(true);
    const r = await chrome.storage.local.get('hoverOffHosts');
    const list = new Set(r.hoverOffHosts || []);
    list.add(host_);
    await chrome.storage.local.set({ hoverOffHosts: [...list] });
    toast(`已在 ${host_} 隐藏下载按钮，可在 DM 扩展弹窗里恢复`);
  });

  // ---------- 按住 Alt 点击：这次让浏览器自己下载 ----------
  document.addEventListener('mousedown', (e) => {
    if (e.altKey && e.target && e.target.closest && e.target.closest('a[href]')) send({ type: 'alt-click' });
  }, true);

  // ---------- 收集链接 ----------
  function collectLinks(selectionOnly, types) {
    const exts = new Set(String(types || '').toLowerCase().split(/\s+/).filter(Boolean));
    let anchors = [...document.querySelectorAll('a[href]')];
    if (selectionOnly) {
      const sel = getSelection();
      if (!sel || !sel.rangeCount) return [];
      const ranges = Array.from({ length: sel.rangeCount }, (_, i) => sel.getRangeAt(i));
      anchors = anchors.filter((a) => ranges.some((r) => r.intersectsNode(a)));
    }
    let urls = anchors.map((a) => a.href).filter((u) => /^https?:\/\//i.test(u));
    if (!selectionOnly) {
      urls = urls.filter((u) => {
        try { return exts.has((/\.([a-z0-9]{1,8})$/i.exec(new URL(u).pathname) || [, ''])[1].toLowerCase()); } catch (_) { return false; }
      });
    }
    return [...new Set(urls)];
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === 'media') setItems(msg.items);
    else if (msg.type === 'toast') { if (window === window.top) toast(msg.text); }
    else if (msg.type === 'collect-links') reply(collectLinks(msg.selectionOnly, msg.types));
    else if (msg.type === 'get-title') {
      // 弹窗或右键菜单下载时，用页面里最大的视频附近的标题
      const area = (el) => { const r = el.getBoundingClientRect(); return r.width * r.height; };
      const v = [...document.querySelectorAll('video, audio')].filter(visible).sort((a, b) => area(b) - area(a))[0] ||
        [...document.querySelectorAll('iframe')].filter(visible).sort((a, b) => area(b) - area(a))[0];
      reply(pageTopic(v || null));
    }
    return false;
  });

  send({ type: 'get-media' }).then((list) => { if (Array.isArray(list)) setItems(list); }).catch(() => {});
})();
