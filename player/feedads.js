// 信息流里的广告帖子（Instagram、Facebook、Threads 等）：帖子顶部账号名旁边写着“광고 / Sponsored / 广告 / 赞助内容”的整条隐藏。
// 电脑 DM-player 和安卓 DM 浏览器用同一份（android/assets/feedads.js 是它的副本）；打开广告拦截时注入网页。
(function () {
  if (window.__dmFeedAds) return;
  window.__dmFeedAds = 1;
  var LABEL = /^(광고|스폰서|Sponsored|Sponsorisé|Gesponsert|Patrocinado|Patrocinada|Sponsorizzato|Gesponsord|Sponsrad|Reklam|Реклама|広告|スポンサー|广告|廣告|赞助|贊助|赞助内容|贊助內容|โฆษณา|Iklan|Bersponsor|Được tài trợ|Quảng cáo|Ad|Promoted)$/i;
  var CARD = 'article, [role="article"], div[data-pagelet^="FeedUnit"]';
  // 查过的帖子记在这里，不往网页上写记号（Instagram 的网页一被改动就重画，往下翻几个视频后会一闪一闪）
  var done = new WeakSet();
  var IG = /(^|\.)instagram\.com$/i.test(location.hostname) || !!window.__dmIgFeedTest; // __dmIgFeedTest：自动测试用
  function hide(el) {
    done.add(el);
    // Instagram：只让广告看不见，不改它占的高度。它的列表是边滑边算高度的，广告一下子变没了，
    // 后面的帖子会跳来跳去、视频一闪一闪（往下翻到第一个广告，一般是第五、六个帖子时开始）
    // 还在屏幕下面没刷到的：整条去掉（还没看到，去掉不会跳）；已经在屏幕上或者上面的：只变成看不见，等刷过去以后再说
    if (IG && el.getBoundingClientRect().top < innerHeight + 50) { el.style.setProperty('visibility', 'hidden', 'important'); promo(el); promoted.push(el); return; }
    el.style.setProperty('display', 'none', 'important');
  }
  // Instagram 广告留下的空白：放作者自己软件的介绍（用户要求），背景颜色每次随机，点一下打开下载页
  var PROMO_URL = 'https://github.com/serven918/download-manager/tree/main/release';
  var promoted = [];
  // 介绍不放进 Instagram 的网页里（放进去它会重画、去掉，再放再去，网页一闪一闪）：
  // 放在网页最外面一层自己的浮层上，跟着广告的位置走
  var layer = null;
  function promo(card) {
    if (card.__dmPromo) return;
    if (!layer) {
      layer = document.createElement('div');
      layer.setAttribute('data-dm-promo-layer', '1');
      layer.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483000;pointer-events:none;';
      document.documentElement.appendChild(layer);
    }
    var hue = Math.floor(Math.random() * 360);
    var d = document.createElement('div');
    d.setAttribute('data-dm-promo', '1');
    d.setAttribute('translate', 'no');
    d.className = 'notranslate';
    d.style.cssText = 'position:fixed;display:none;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;cursor:pointer;pointer-events:auto;overflow:hidden;contain:strict;'
      + 'background:linear-gradient(160deg,hsl(' + hue + ',75%,94%),hsl(' + ((hue + 40) % 360) + ',70%,86%));font-family:system-ui,-apple-system,sans-serif;color:#1f2937;';
    var row = function (ic, name, sub) {
      return '<div style="display:flex;align-items:center;gap:12px;padding:9px 0;border-top:1px solid #eef0f4"><span style="font-size:24px;width:32px;text-align:center">' + ic + '</span>'
        + '<span style="text-align:left"><b style="font-size:15px">' + name + '</b><br><span style="font-size:12.5px;color:#6b7280">' + sub + '</span></span></div>';
    };
    d.innerHTML = '<div style="width:100%;max-width:360px;background:#fff;border-radius:18px;padding:18px 18px 16px;box-shadow:0 8px 28px rgba(0,0,0,.12)">'
      + '<div style="font-size:17px;font-weight:800;margin-bottom:8px">我的软件</div>'
      + row('📱', '安卓 DM', '下载 + 浏览器 + 播放器')
      + row('💻', '电脑 DM', '视频、文件高速下载')
      + row('▶', 'DM-player', '全能播放器 + 浏览器')
      + '<div style="margin-top:12px;text-align:center"><span style="display:inline-block;padding:9px 28px;border-radius:999px;color:#fff;font-weight:700;font-size:14px;background:hsl(' + hue + ',70%,45%)">去下载</span></div></div>';
    d.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      var w = null;
      try { w = window.open(PROMO_URL, '_blank'); } catch (x) { /* */ }
      if (!w) location.href = PROMO_URL;
    }, true);
    layer.appendChild(d);
    card.__dmPromo = d;
    place();
  }
  /** 介绍跟着广告的位置（滑动时一帧最多挪一次；只在位置变了时才改） */
  var placing = false;
  function place() {
    if (placing) return;
    placing = true;
    requestAnimationFrame(function () {
      placing = false;
      for (var k = promoted.length - 1; k >= 0; k--) {
        var c = promoted[k], d = c.__dmPromo;
        if (!d) continue;
        if (!c.isConnected) { d.remove(); promoted.splice(k, 1); continue; }
        var r = c.getBoundingClientRect();
        var show = r.height > 50 && r.bottom > 0 && r.top < innerHeight;
        var v = show ? Math.round(r.left) + ',' + Math.round(r.top) + ',' + Math.round(r.width) + ',' + Math.round(r.height) : 'none';
        if (d.__pos === v) continue;
        d.__pos = v;
        if (!show) { d.style.display = 'none'; continue; }
        d.style.left = Math.round(r.left) + 'px'; d.style.top = Math.round(r.top) + 'px';
        d.style.width = Math.round(r.width) + 'px'; d.style.height = Math.round(r.height) + 'px';
        d.style.display = 'flex';
      }
    });
  }
  if (IG) { addEventListener('scroll', place, { passive: true, capture: true }); addEventListener('resize', place); }
  function check(card) {
    if (done.has(card)) return;
    var top = card.getBoundingClientRect().top;
    if (top > innerHeight * 3 || card.getBoundingClientRect().bottom < -innerHeight) return; // 离屏幕远的等滑到附近再看（少算一点，不卡）
    var els = card.querySelectorAll('span, a, div, h2, h3');
    for (var i = 0; i < els.length && i < 400; i++) {
      var e = els[i];
      if (e.children.length > 1) continue;
      var t = (e.textContent || '').trim();
      if (!t || t.length > 20 || !LABEL.test(t)) continue;
      var r = e.getBoundingClientRect();
      if (!r.height || r.top - top > 180) continue; // 只看帖子顶部（账号名那一行），正文里出现“广告”两个字不算
      hide(card);
      return;
    }
    // 加载完、有内容了还没有标签的帖子：不再反复检查
    if ((card.textContent || '').length > 40 && card.getBoundingClientRect().height > 200) done.add(card);
  }
  function scan() {
    if (IG) place();
    var cards = document.querySelectorAll(CARD);
    for (var i = 0; i < cards.length; i++) {
      // 只看最外层的帖子
      if (cards[i].parentElement && cards[i].parentElement.closest(CARD)) continue;
      check(cards[i]);
    }
  }
  var t = 0;
  function later() { if (!t) t = setTimeout(function () { t = 0; scan(); }, 300); }
  scan();
  new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true });
  addEventListener('scroll', later, { passive: true });
})();

// YouTube 视频前面、中间插的广告：自动跳过（静音快进到广告结尾，能点“跳过”就点），广告完了恢复声音
(function () {
  if (window.__dmYtAd || !/(^|\.)youtube\.com$/i.test(location.hostname)) return;
  window.__dmYtAd = 1;
  var muted = false;
  setInterval(function () {
    try {
      var p = document.querySelector('#movie_player, .html5-video-player');
      var v = p && p.querySelector('video');
      if (!v) return;
      if (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting')) {
        if (!v.muted) { v.muted = true; muted = true; }
        if (isFinite(v.duration) && v.duration > 0 && v.currentTime < v.duration - 0.3) v.currentTime = v.duration - 0.1;
        var sk = document.querySelector('.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, button[class*="skip-button"], [id^="skip-button"] button');
        if (sk) sk.click();
      } else if (muted) { v.muted = false; muted = false; }
    } catch (e) { /* ignore */ }
  }, 400);
})();
