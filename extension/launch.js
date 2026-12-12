'use strict';
// 用 dmdl:// 链接唤起电脑上的 Download Manager。后台脚本检测到 DM 启动后会关掉这个页面
function launch() {
  location.href = 'dmdl://launch';
}
setTimeout(launch, 300);
setTimeout(() => { document.getElementById('again').hidden = false; }, 4000);
document.getElementById('go').onclick = launch;
setTimeout(() => {
  document.getElementById('title').textContent = '还没有连上 Download Manager';
  document.getElementById('fail').hidden = false;
}, 20000);
document.getElementById('retry').onclick = launch;
