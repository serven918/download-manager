/* 去掉 TikTok、抖音网页里催你“打开 App”的弹窗（例如“모든 앱 경험을 해보세요 / TikTok 열기”）。
   电脑 DM-player 和安卓 DM 用同一份（安卓在 android/assets/appnag.js）。 */
(function () {
  if (window.__dmNag) return;
  window.__dmNag = 1;
  var host = location.hostname;
  if (!window.__dmNagAll && !/(^|\.)(tiktok\.com|douyin\.com|iesdouyin\.com)$/i.test(host)) return;
  // 弹窗里的按钮文字（各种语言的“打开 TikTok / 打开抖音”）
  var BTN = /^(tiktok\s*열기|open\s*tiktok|打开\s*tiktok|在\s*tiktok\s*(中|里)?打开|用\s*tiktok\s*打开|tiktok\s*を開く|abrir\s*(o\s*)?tiktok|tiktok\s*(öffnen|ouvrir|openen)|打开抖音(app)?|在抖音(中|里)?打开|抖音内打开)$/i;
  function fixed(el) { var p = getComputedStyle(el).position; return p === 'fixed' || p === 'sticky'; }
  function hide(el) { el.style.setProperty('display', 'none', 'important'); el.setAttribute('data-dm-nag', '1'); }
  function clean() {
    try {
      var hit = false;
      var els = document.querySelectorAll('button,a,[role=button],div,span');
      for (var i = 0; i < els.length; i++) {
        var b = els[i];
        if (b.children.length > 2) continue;
        var tx = (b.textContent || '').replace(/\s+/g, ' ').trim();
        if (tx.length > 30 || !BTN.test(tx)) continue;
        // 往外找：最外面那层固定在屏幕上的框（里面不能有视频，免得把播放器也藏了）
        var cand = null;
        for (var p = b; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
          if (p !== b && p.querySelector('video')) break;
          if (fixed(p) || p.getAttribute('role') === 'dialog' || p.getAttribute('aria-modal') === 'true') cand = p;
        }
        if (cand && !cand.getAttribute('data-dm-nag')) { hide(cand); hit = true; }
      }
      if (hit) {
        // 弹窗后面的半透明遮罩：铺满屏幕、没有视频、没有字
        var all = document.querySelectorAll('body *');
        for (var j = 0; j < all.length; j++) {
          var m = all[j];
          if (m.getAttribute('data-dm-nag') || !fixed(m) || m.querySelector('video')) continue;
          var r = m.getBoundingClientRect();
          if (r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.8 && !(m.textContent || '').trim()) hide(m);
        }
        // 弹窗锁住的滚动放开
        [document.documentElement, document.body].forEach(function (x) { if (x && getComputedStyle(x).overflow === 'hidden') x.style.setProperty('overflow', 'auto', 'important'); });
      }
    } catch (e) { /* 网页还没准备好 */ }
  }
  clean();
  var t = 0;
  new MutationObserver(function () { if (!t) t = setTimeout(function () { t = 0; clean(); }, 300); }).observe(document.documentElement, { childList: true, subtree: true });
})();
