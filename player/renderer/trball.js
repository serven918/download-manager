/**
 * 网页右边的“译”悬浮按钮（和沉浸式翻译一样）：点一下打开双语翻译，再点一下恢复原文；可以上下拖动换位置。
 * 电脑 DM-player 和安卓 DM 浏览器共用这一份（安卓在 android/assets/trball.js，内容一样）。
 * 用法：dmTrBall(send, on)：send() 由软件提供，点按钮时调用；on 是现在开没开。软件之后用 window.__dmTrBallSet(true/false) 改颜色。
 */
function dmTrBall(send, on) {
  if (window.__dmTrBall) { if (window.__dmTrBallSet) window.__dmTrBallSet(!!on); return; }
  window.__dmTrBall = 1;
  var b = document.createElement('div');
  b.setAttribute('role', 'button');
  b.setAttribute('aria-label', 'DM translate');
  b.setAttribute('data-dm-tr', '1');
  b.translate = false;
  b.setAttribute('translate', 'no');
  b.className = 'notranslate';
  var top = 62;
  try { var sv = Number(localStorage.getItem('__dmTrBallTop')); if (sv > 5 && sv < 95) top = sv; } catch (e) { /* 有的网页不让用 */ }
  b.style.cssText = 'position:fixed;z-index:2147483646;right:0;width:40px;height:36px;border-radius:18px 0 0 18px;'
    + 'display:flex;align-items:center;justify-content:center;font:bold 16px/1 sans-serif;color:#fff;cursor:pointer;'
    + 'box-shadow:0 2px 8px rgba(0,0,0,.25);user-select:none;-webkit-user-select:none;touch-action:none;opacity:.88;transition:background .2s';
  b.textContent = '译';
  var painted = null;
  function paint(v) { if (painted === v) return; painted = v; b.style.background = v ? '#16a34a' : 'rgba(60,64,72,.78)'; b.title = v ? '双语翻译已打开：点一下恢复原文' : '双语翻译：点一下每段下面显示中文'; }
  function place() { b.style.top = 'calc(' + top + '% - 18px)'; }
  paint(!!on);
  place();
  window.__dmTrBallSet = function (v) { paint(!!v); };
  // 按住上下拖：换位置；没怎么动就算点了一下
  var sy = 0, st = 0, moved = false, down = false;
  function pt(e) { return e.touches && e.touches[0] ? e.touches[0].clientY : e.clientY; }
  function start(e) { down = true; moved = false; sy = pt(e); st = top; e.stopPropagation(); }
  function move(e) {
    if (!down) return;
    var dy = pt(e) - sy;
    if (Math.abs(dy) > 6) moved = true;
    if (!moved) return;
    top = Math.min(92, Math.max(8, st + dy / innerHeight * 100));
    place();
    e.preventDefault();
  }
  function end(e) {
    if (!down) return;
    down = false;
    e.stopPropagation();
    if (moved) { try { localStorage.setItem('__dmTrBallTop', String(Math.round(top))); } catch (x) { /* ignore */ } return; }
    try { send(); } catch (x) { /* ignore */ }
  }
  b.addEventListener('touchstart', start, { passive: true });
  b.addEventListener('touchmove', move, { passive: false });
  b.addEventListener('touchend', function (e) { e.preventDefault(); end(e); });
  b.addEventListener('mousedown', start);
  document.addEventListener('mousemove', move, true);
  document.addEventListener('mouseup', end, true);
  b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); }, true);
  function keep() {
    // 全屏看视频时藏起来；网页把它删了就放回去
    var d = document.fullscreenElement || document.webkitFullscreenElement ? 'none' : 'flex';
    if (b.style.display !== d) b.style.display = d; // 没变化就不动网页（翻译扩展会盯着网页变化，一直改会让网页一闪一闪）
    if (!b.isConnected && (document.body || document.documentElement)) (document.body || document.documentElement).appendChild(b);
  }
  keep();
  setInterval(keep, 1000);
  document.addEventListener('fullscreenchange', keep);
}
if (typeof module !== 'undefined' && module.exports) module.exports = dmTrBall;
