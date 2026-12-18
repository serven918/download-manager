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
        send(src, isFinite(v.duration) ? v.duration : 0);
      } catch (x) { /* ignore */ }
    };
    b.addEventListener('click', fire, true);
    ['pointerdown', 'mousedown', 'touchstart'].forEach(function (n) { b.addEventListener(n, function (e) { e.stopPropagation(); }, true); });
    (document.body || document.documentElement).appendChild(b);
    return { v: v, b: b };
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
        if (!x.v.isConnected) { x.b.remove(); btns.splice(k, 1); continue; }
        var r = x.v.getBoundingClientRect();
        var cs = getComputedStyle(x.v);
        // 太小的（预览小图、广告角标）和看不见的不显示
        var ok = r.width >= 160 && r.height >= 90 && r.bottom > 50 && r.top < innerHeight - 50 && r.right > 50 && r.left < innerWidth - 50
          && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0' && !document.fullscreenElement;
        x.b.style.display = ok ? 'flex' : 'none';
        if (ok) {
          x.b.style.left = Math.round(Math.min(innerWidth - 92, Math.max(4, r.right - 92))) + 'px'; // 比右上角再往左一格，免得挡住网页自己右上角的按钮
          x.b.style.top = Math.round(Math.min(innerHeight - 46, Math.max(4, r.top + 8))) + 'px';
        }
        if (!x.b.isConnected) (document.body || document.documentElement).appendChild(x.b);
      }
    } catch (e) { /* 网页还没准备好 */ }
  }
  setInterval(update, 600);
  addEventListener('scroll', update, true);
  addEventListener('resize', update);
  update();
}
if (typeof module !== 'undefined' && module.exports) module.exports = dmDlButton;
