'use strict';

const api = window.idw;
const $ = (id) => document.getElementById(id);
const auto = new URLSearchParams(location.search).get('auto') === '1';
let info = null;
let opened = null;

function setConnected(st) {
  if (!st || !st.at) return;
  $('pill').className = 'pill ok';
  $('pill').textContent = `✓ 已安装 v${st.version}`;
  $('done').hidden = false;
  $('doneText').textContent = `DM 下载助手 v${st.version} 已在 ${st.browser || '浏览器'} 里连接。现在去网页上点个下载试试吧。`;
  document.querySelectorAll('.steps li').forEach((li) => li.classList.add('ok'));
  $('msg').textContent = '';
}

async function openBrowser(id) {
  const r = await api.extOpenBrowser(id);
  if (r.ok) {
    opened = r;
    $('s1text').textContent = `已在 ${r.name} 的新窗口里打开扩展页面。地址也已经复制好了：如果打开的不是扩展页面，点浏览器地址栏，按 Ctrl+V 粘贴再按回车。`;
    $('pageAddr').textContent = r.page.replace(/\/$/, '');
  } else {
    $('s1text').textContent = r.error + '。请先安装 Chrome 或 Edge 浏览器。';
  }
  return r;
}

(async () => {
  info = await api.extInfo();
  $('dirPath').textContent = info.dir;
  const box = $('browserBtns');
  if (!info.browsers.length) {
    box.innerHTML = '<span class="muted small">没有找到 Chrome 或 Edge，请先安装浏览器。</span>';
  }
  info.browsers.forEach((b, i) => {
    const btn = document.createElement('button');
    btn.className = 'btn' + (i === 0 ? ' primary' : '');
    btn.textContent = `在 ${b.name} 中打开扩展页面`;
    btn.onclick = () => openBrowser(b.id);
    box.appendChild(btn);
  });
  if (info.browsers[0]) $('pageAddr').textContent = info.browsers[0].page.replace(/\/$/, '');

  if (info.status && info.status.at) setConnected(info.status);
  else if (info.seenAt) {
    $('msg').textContent = '之前装过扩展？浏览器打开着的话，半分钟内会自动显示“已安装”。';
  }

  if (auto && info.seenAt && !(info.status && info.status.at)) {
    // 升级安装：之前装过扩展，不再打扰
    $('msg').textContent = '之前已经装过扩展。升级后重启一次浏览器，扩展就会更新到新版本。';
  } else if (auto && !(info.status && info.status.at) && info.browsers.length) {
    // 从安装程序来：自动打开扩展页面和文件夹
    await openBrowser(info.browsers[0].id);
    setTimeout(() => api.extShowFolder(), 1200);
  }
})();

api.onExtStatus(setConnected);
$('showFolder').onclick = () => api.extShowFolder();
$('copyPath').onclick = async () => {
  await api.copy(info ? info.dir : '');
  $('msg').textContent = '文件夹路径已复制';
};
$('copyAddr').onclick = async () => {
  await api.copy($('pageAddr').textContent);
  $('msg').textContent = '地址已复制，粘贴到浏览器地址栏回车即可';
};
$('helpBtn').onclick = () => api.help('browser');
$('laterBtn').onclick = () => window.close();
$('closeBtn').onclick = () => window.close();
