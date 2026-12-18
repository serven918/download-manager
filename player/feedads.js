// 信息流里的广告帖子（Instagram、Facebook、Threads 等）：帖子顶部账号名旁边写着“광고 / Sponsored / 广告 / 赞助内容”的整条隐藏。
// 电脑 DM-player 和安卓 DM 浏览器用同一份（android/assets/feedads.js 是它的副本）；打开广告拦截时注入网页。
(function () {
  if (window.__dmFeedAds) return;
  window.__dmFeedAds = 1;
  var LABEL = /^(광고|스폰서|Sponsored|Sponsorisé|Gesponsert|Patrocinado|Patrocinada|Sponsorizzato|Gesponsord|Sponsrad|Reklam|Реклама|広告|スポンサー|广告|廣告|赞助|贊助|赞助内容|贊助內容|โฆษณา|Iklan|Bersponsor|Được tài trợ|Quảng cáo|Ad|Promoted)$/i;
  var CARD = 'article, [role="article"], div[data-pagelet^="FeedUnit"]';
  function hide(el) { el.style.setProperty('display', 'none', 'important'); el.setAttribute('data-dm-ad', '1'); }
  function check(card) {
    if (card.hasAttribute('data-dm-ad') || card.hasAttribute('data-dm-ok')) return;
    var top = card.getBoundingClientRect().top;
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
    if ((card.textContent || '').length > 40 && card.getBoundingClientRect().height > 200) card.setAttribute('data-dm-ok', '1');
  }
  function scan() {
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
