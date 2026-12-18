/**
 * 网页里的视频右上角放一个下载图标（电脑 DM-player 和安卓 DM 浏览器共用这一份；安卓用的是 android/assets/dlbutton.js，内容一样）。
 * 点一下：把这个视频的地址和时长交给软件，软件按时长认出是检测到的哪一个，只下载这一个。
 * 用法：在网页里运行这个函数，send(地址, 时长秒数) 由软件提供。
 */
function dmDlButton(send) {
  if (window.__dmdl) return;
  window.__dmdl = 1;
  // YouTube 的视频 DM 不下载，不放下载图标（免得点了也下不了）
  if (/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i.test(location.hostname)) return;
  var NS = 'http://www.w3.org/2000/svg';
  var btns = [];
  function make(v) {
    var b = document.createElement('div');
    b.setAttribute('role', 'button');
    b.setAttribute('aria-label', 'DM download');
    b.setAttribute('translate', 'no');
    b.className = 'notranslate';
    b.style.cssText = 'position:fixed;z-index:2147483647;width:38px;height:38px;border-radius:19px;background:rgba(0,0,0,.55);'
      + 'box-shadow:0 1px 4px rgba(0,0,0,.35);cursor:pointer;display:none;align-items:center;justify-content:center;'
      + '-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none;pointer-events:auto';
    // 下载箭头（和 Instagram 等常见的下载图标一样）
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '22');
    svg.setAttribute('height', '22');
    var p = document.createElementNS(NS, 'path');
    p.setAttribute('d', 'M12 3v11m0 0l-4.5-4.5M12 14l4.5-4.5M5 19h14');
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', '#fff');
    p.setAttribute('stroke-width', '2.4');
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(p);
    b.appendChild(svg);
    var fire = function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      try {
        var src = v.currentSrc || v.src || '';
        if (!/^https?:/i.test(src)) src = '';
        send(src, isFinite(v.duration) ? v.duration : 0, nameHint(v));
      } catch (x) { /* ignore */ }
    };
    b.addEventListener('click', fire, true);
    ['pointerdown', 'mousedown', 'touchstart'].forEach(function (n) { b.addEventListener(n, function (e) { e.stopPropagation(); }, true); });
    (document.body || document.documentElement).appendChild(b);
    return { v: v, b: b, ib: null };
  }
  // Instagram：下载图标放在帖子下面那一排（保存图标的左边），和点赞、评论、分享放在一起，不盖在视频上
  var IG = /(^|\.)instagram\.com$/i.test(location.hostname) || !!window.__dmIgTest; // __dmIgTest：自动测试用
  // Instagram 帖子下面那一排的“收藏/保存”图标（各种语言；中文网页叫“收藏”，收藏后变成“移除”）
  var SAVE = 'svg[aria-label="Save"],svg[aria-label="Remove"],svg[aria-label="저장"],svg[aria-label="삭제"],svg[aria-label="保存"],svg[aria-label="取消保存"],svg[aria-label="移除"],svg[aria-label="儲存"],svg[aria-label="收藏"],svg[aria-label="取消收藏"],svg[aria-label="已收藏"],svg[aria-label="Salvar"],svg[aria-label="Remover"],svg[aria-label="Guardar"],svg[aria-label="Quitar"],svg[aria-label="Eliminar"],svg[aria-label="Enregistrer"],svg[aria-label="Retirer"],svg[aria-label="Speichern"],svg[aria-label="Entfernen"],svg[aria-label="Salva"],svg[aria-label="Rimuovi"],svg[aria-label="Сохранить"],svg[aria-label="Удалить"],svg[aria-label="Kaydet"],svg[aria-label="Kaldır"],svg[aria-label="Simpan"],svg[aria-label="Hapus"],svg[aria-label="Lưu"],svg[aria-label="Gỡ"],svg[aria-label="บันทึก"],svg[aria-label="ลบ"],svg[aria-label="保存済み"],svg[aria-label="削除"]';
  // 不插进 Instagram 自己的页面里（它的页面是程序一直在重画的，插进去会让它出错、变白），而是浮在保存图标左边
  function igSave(x) {
    if (!IG) return null;
    if (x.sb && x.sb.isConnected && x.sbArt && x.sbArt.contains(x.v)) return x.sb; // 找过了就不再找
    var art = x.v.closest('article');
    if (!art) return null;
    var sv = art.querySelector(SAVE);
    if (!sv) return null;
    x.sbArt = art;
    x.sb = sv.closest('[role=button],button,a') || sv;
    return x.sb;
  }
  function igInline(x) {
    var sb = igSave(x);
    if (!sb) { if (x.ib) set(x.ib, 'display', 'none'); return null; }
    if (!x.ib) {
      var ib = document.createElement('div');
      ib.setAttribute('role', 'button');
      ib.setAttribute('aria-label', 'DM download');
      ib.setAttribute('data-dm-dl', '1');
      ib.setAttribute('translate', 'no');
      ib.className = 'notranslate';
      ib.style.cssText = 'position:fixed;z-index:2147483646;display:none;align-items:center;justify-content:center;width:40px;height:40px;cursor:pointer;-webkit-tap-highlight-color:transparent;color:inherit';
      var svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '24');
      svg.setAttribute('height', '24');
      var p = document.createElementNS(NS, 'path');
      p.setAttribute('d', 'M12 3v11m0 0l-4.5-4.5M12 14l4.5-4.5M5 19h14');
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', '2');
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(p);
      ib.appendChild(svg);
      var v = x.v;
      ib.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        try { var src = v.currentSrc || v.src || ''; if (!/^https?:/i.test(src)) src = ''; send(src, isFinite(v.duration) ? v.duration : 0, nameHint(v)); } catch (y) { /* ignore */ }
      }, true);
      ['pointerdown', 'mousedown', 'touchstart'].forEach(function (n) { ib.addEventListener(n, function (e) { e.stopPropagation(); }, true); });
      x.ib = ib;
    }
    var r = sb.getBoundingClientRect();
    var on = r.width > 0 && r.bottom > 0 && r.top < innerHeight;
    set(x.ib, 'display', on ? 'flex' : 'none');
    if (on) {
      set(x.ib, 'left', Math.round(r.left - 44) + 'px');
      set(x.ib, 'top', Math.round(r.top + r.height / 2 - 20) + 'px');
      var c = getComputedStyle(sb).color;
      if (c && x.ib.style.color !== c) x.ib.style.color = c;
    }
    if (!x.ib.isConnected) (document.body || document.documentElement).appendChild(x.ib);
    return x.ib;
  }
  /**
   * TikTok、抖音这种一页很多视频的：用这个视频的作者和说明起名（例如“@小李 - 今天去海边”），
   * 不用网页标题（网页标题是“推荐 热门视频”这种，每个视频都一样）。别的网站返回空，还是用网页标题。
   */
  function nameHint(v) {
    if (!/(^|\.)(tiktok|douyin)\.com$/i.test(location.hostname) && !window.__dmTtTest) return '';
    var txt = function (el) { return el ? (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() : ''; };
    for (var p = v.parentElement, k = 0; p && p !== document.body && k < 12; p = p.parentElement, k++) {
      var d = p.querySelector('[data-e2e="video-desc"],[data-e2e="browse-video-desc"],[data-e2e*="desc"]');
      var a = p.querySelector('[data-e2e="video-author-uniqueid"],[data-e2e="browse-username"],[data-e2e*="author-uniqueid"],[data-e2e*="username"]');
      var al = a ? null : p.querySelector('a[href^="/@"]');
      var author = txt(a) || (al ? decodeURIComponent((al.getAttribute('href').match(/^\/@([^/?#]+)/) || [])[1] || '') : '');
      var desc = txt(d).replace(/(^|\s)#\S+/g, ' ').replace(/\s+/g, ' ').trim(); // 去掉 #话题
      if (author || desc) {
        if (author && author.charAt(0) !== '@') author = '@' + author;
        if (desc.length > 40) desc = desc.slice(0, 40).trim();
        return author && desc ? author + ' - ' + desc : author || desc;
      }
    }
    return '';
  }
  function set(el, k, v) { if (el.style[k] !== v) el.style[k] = v; }
  /** 这个点上最上面的（不算 DM 自己的按钮）是不是视频或者视频播放器里的东西 */
  function onVideo(x, px, py) {
    var list = document.elementsFromPoint ? document.elementsFromPoint(px, py) : [document.elementFromPoint(px, py)];
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (!el || el === x.b || el === x.ib || (el.closest && el.closest('[aria-label="DM download"],[data-dm-tr]'))) continue;
      return el === x.v || el.contains(x.v) || player(x.v).contains(el);
    }
    return true;
  }
  /** 视频的播放器外框：往上找，外框和视频差不多大（播放器的控制条、遮罩都在里面）；太大的（整页）不算 */
  function player(v) {
    var r = v.getBoundingClientRect(), p = v;
    while (p.parentElement && p.parentElement !== document.body && p.parentElement !== document.documentElement) {
      var q = p.parentElement.getBoundingClientRect();
      if (q.width > r.width * 1.25 + 40 || q.height > r.height * 1.25 + 40) break;
      p = p.parentElement;
    }
    return p;
  }
  function freeY(x, px, y, maxY) {
    for (var k = 0; k < 12 && y <= maxY; k++) {
      if (onVideo(x, px, y + 2) && onVideo(x, px, y + 36)) return y; // 图标上下两头都要在视频上
      y += 24;
    }
    return y > maxY ? Math.max(4, maxY) : y;
  }
  function update() {
    try {
      var vids = document.querySelectorAll('video');
      for (var i = 0; i < vids.length; i++) {
        var v = vids[i], have = false;
        for (var j = 0; j < btns.length; j++) if (btns[j].v === v) { have = true; break; }
        if (!have) btns.push(make(v));
      }
      for (var k = btns.length - 1; k >= 0; k--) {
        var x = btns[k];
        if (!x.v.isConnected) { x.b.remove(); if (x.ib) x.ib.remove(); btns.splice(k, 1); continue; }
        var r = x.v.getBoundingClientRect();
        // 离屏幕远的视频（Instagram 往下翻，上面翻过的都还留着）：直接藏起来，不再去量、去找，
        // 不然翻到第五、六个视频以后每次滑动要算很多东西，网页会卡、一闪一闪
        if (r.bottom < -300 || r.top > innerHeight + 300) { set(x.b, 'display', 'none'); if (x.ib) set(x.ib, 'display', 'none'); continue; }
        if (igInline(x)) { set(x.b, 'display', 'none'); continue; } // Instagram 帖子：图标在下面那一排
        var cs = getComputedStyle(x.v);
        // 太小的（预览小图、广告角标）和看不见的不显示
        var ok = r.width >= 160 && r.height >= 90 && r.bottom > 50 && r.top < innerHeight - 50 && r.right > 50 && r.left < innerWidth - 50
          && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0' && !document.fullscreenElement;
        // 没变化就不动网页：翻译扩展等会盯着网页的变化，一直改会让它们反复重来，网页看起来一闪一闪
        set(x.b, 'display', ok ? 'flex' : 'none');
        if (ok) {
          var bx = Math.round(Math.min(innerWidth - 92, Math.max(4, r.right - 92))); // 比右上角再往左一格，免得挡住网页自己右上角的按钮
          var by = Math.round(Math.min(innerHeight - 46, Math.max(4, r.top + 8)));
          // 视频上半截被网站顶栏（搜索框那一条）盖着时：往下挪，直到真的落在视频画面上
          // （只在视频位置变了时才重新找，找一次要问网页好几次“这里最上面是什么”）
          var fk = bx + ',' + Math.round(r.top) + ',' + Math.round(r.bottom);
          if (x.fk !== fk) { x.fk = fk; x.fy = freeY(x, bx + 19, by, Math.min(r.bottom - 60, innerHeight - 46)); }
          by = x.fy;
          set(x.b, 'left', bx + 'px');
          set(x.b, 'top', by + 'px');
        }
        if (!x.b.isConnected) (document.body || document.documentElement).appendChild(x.b);
      }
    } catch (e) { /* 网页还没准备好 */ }
  }
  setInterval(update, 600);
  // 滑动时一帧最多更新一次（滑动事件一秒能来几十次）
  var queued = false;
  addEventListener('scroll', function () { if (queued) return; queued = true; requestAnimationFrame(function () { queued = false; update(); }); }, true);
  addEventListener('resize', update);
  update();
}
if (typeof module !== 'undefined' && module.exports) module.exports = dmDlButton;
