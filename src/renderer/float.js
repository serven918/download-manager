'use strict';

const api = window.idw;
const ball = document.getElementById('ball');

function fmtSpeed(n) {
  const u = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
  let i = 0;
  while (n >= 1024 && i < 3) { n /= 1024; i++; }
  return (i === 0 ? Math.round(n) : n.toFixed(n >= 100 ? 0 : 1)) + ' ' + u[i];
}

// 任务状态
function render(list) {
  const active = list.filter((t) => t.state === 'downloading');
  const queued = list.filter((t) => t.state === 'queued').length;
  const speed = active.reduce((a, t) => a + t.speed, 0);
  let total = 0;
  let done = 0;
  for (const t of active) {
    if (t.size > 0) { total += t.size; done += Math.min(t.downloaded, t.size); }
  }
  const pct = total > 0 ? (done / total) * 100 : 0;
  ball.classList.toggle('idle', active.length === 0);
  idle = active.length === 0;
  updateMini();
  if (active.length) {
    document.getElementById('speed').textContent = '↓ ' + fmtSpeed(speed);
    document.getElementById('sub').textContent =
      `${active.length} 个下载中${queued ? ` · ${queued} 个排队` : ''}${total > 0 ? ` · ${pct.toFixed(0)}%` : ''}`;
    document.getElementById('bar').style.width = pct.toFixed(1) + '%';
  } else {
    document.getElementById('speed').textContent = 'DM';
    document.getElementById('sub').textContent = queued ? `${queued} 个任务排队中` : '拖链接到这里下载';
  }
}
// 不下载时收缩成小圆块；鼠标移上去、拖链接过来时展开
let idle = true, hover = false, dragOver = false, miniTimer = 0;
function updateMini() {
  const want = idle && !hover && !dragOver;
  clearTimeout(miniTimer);
  const apply = () => { ball.classList.toggle('mini', want); api.floatMini(want); };
  if (want) miniTimer = setTimeout(apply, 800); else apply(); // 收起稍等一下，展开立刻
}
ball.addEventListener('mouseenter', () => { hover = true; updateMini(); });
ball.addEventListener('mouseleave', () => { hover = false; updateMini(); });
document.addEventListener('dragenter', () => { dragOver = true; updateMini(); });
document.addEventListener('drop', () => { dragOver = false; setTimeout(updateMini, 1500); });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) { dragOver = false; updateMini(); } });

api.onUpdate(render);
api.list().then(render);

// 拖动悬浮窗（不用系统拖动区域，这样右键、双击、拖放链接都能用）
let drag = null;
ball.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  drag = { x: e.screenX, y: e.screenY, moved: false };
});
window.addEventListener('mousemove', (e) => {
  if (!drag) return;
  const dx = e.screenX - drag.x;
  const dy = e.screenY - drag.y;
  if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
  drag.moved = true;
  drag.x = e.screenX;
  drag.y = e.screenY;
  api.floatMove(dx, dy);
});
window.addEventListener('mouseup', () => {
  if (drag && drag.moved) api.floatMoved();
  drag = null;
});
ball.addEventListener('dblclick', () => api.floatOpenMain());
ball.addEventListener('contextmenu', (e) => { e.preventDefault(); api.floatMenu(); });

// 拖放链接
ball.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; ball.classList.add('over'); });
ball.addEventListener('dragleave', () => ball.classList.remove('over'));
ball.addEventListener('drop', (e) => {
  e.preventDefault();
  ball.classList.remove('over');
  const text = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || '';
  const urls = [...new Set(text.split(/\s+/).filter((u) => /^https?:\/\//i.test(u)))];
  if (urls.length) api.floatDrop(urls);
});
