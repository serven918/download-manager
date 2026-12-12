'use strict';
// 下载完成后关机：倒计时窗口
const q = new URLSearchParams(location.search);
let left = Number(q.get('seconds')) || 60;
const failed = Number(q.get('failed')) || 0;
const sec = document.getElementById('sec');
if (failed) {
  const f = document.getElementById('fail');
  f.hidden = false;
  f.textContent = `其中 ${failed} 个任务下载失败，可以开机后在 DM 里重试。`;
}
sec.textContent = left;
const timer = setInterval(() => {
  left -= 1;
  sec.textContent = Math.max(0, left);
  if (left <= 0) { clearInterval(timer); window.idw.shutdownNow(); }
}, 1000);
document.getElementById('cancel').onclick = () => { clearInterval(timer); window.idw.shutdownCancel(); };
document.getElementById('now').onclick = () => { clearInterval(timer); window.idw.shutdownNow(); };
