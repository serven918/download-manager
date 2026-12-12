'use strict';

const DEFAULTS = {
  enabled: true,
  showPanel: true,
  hoverButton: true,
  clipLaunch: true,
  hoverOffHosts: [],
  minSizeKB: 0,
  skipTypes: '',
  linkTypes:
    'zip rar 7z tar gz bz2 xz iso exe msi apk dmg pkg deb rpm mp4 mkv avi mov wmv flv webm m4v rmvb rm 3gp mpg mpeg m2ts vob mp3 flac wav aac m4a ogg oga opus wma ape amr m4b pdf doc docx xls xlsx ppt pptx epub torrent bin img',
};
const $ = (id) => document.getElementById(id);

const fmtSize = (n) => {
  if (!(n > 0)) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < 3) { n /= 1024; i++; }
  return n.toFixed(n >= 100 || i === 0 ? 0 : 1) + ' ' + u[i];
};
const fmtDur = (s) => {
  if (!(s > 0)) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), p = (x) => String(x).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`;
};

function renderMedia(tabId, items, alive) {
  const box = $('media');
  box.innerHTML = '';
  const list = items.filter((i) => !i.pending);
  if (!list.length) {
    box.innerHTML = '<p class="empty">还没有检测到视频或音频。播放一下网页里的视频，这里就会出现。</p>';
    return;
  }
  list.sort((a, b) => (a.audio ? 1 : 0) - (b.audio ? 1 : 0) || (b.kind === 'hls') - (a.kind === 'hls') || (b.size || 0) - (a.size || 0));
  for (const it of list) {
    const row = document.createElement('div');
    row.className = 'row';
    const tag = it.kind === 'hls' ? 'HLS' : it.kind === 'dash' ? 'MP4' : (it.ext || 'mp4').toUpperCase().slice(0, 4);
    const cls = it.kind === 'hls' ? '' : it.audio ? 'a' : 'f';
    const title = it.kind === 'dash' ? `视频（音视频分开，下载后自动合并）· ${it.urls.length} 条流` : it.kind === 'hls' ? (it.unsupported || (it.master ? `视频流 · ${it.variants.length} 种画质` : '视频流')) : it.audio ? '音频' : '视频文件';
    const meta = it.kind === 'hls' ? fmtDur(it.duration) : it.kind === 'dash' ? '' : fmtSize(it.size);
    row.innerHTML = `<span class="tag ${cls}"></span><span class="label"><b></b><small></small></span>`;
    row.querySelector('.tag').textContent = tag;
    row.querySelector('b').textContent = title + (meta ? ' · ' + meta : '');
    row.querySelector('small').textContent = it.url;
    row.querySelector('small').title = it.url;
    let select = null;
    if (it.kind === 'hls' && it.master && !it.unsupported) {
      select = document.createElement('select');
      for (const v of it.variants) {
        const o = document.createElement('option');
        o.value = v.url;
        o.textContent = v.height ? `${v.height}p` : v.resolution || `${Math.round(v.bandwidth / 1000)}k`;
        select.appendChild(o);
      }
      row.appendChild(select);
    }
    const btn = document.createElement('button');
    btn.className = 'dl';
    btn.textContent = '下载';
    btn.disabled = !!it.unsupported;
    btn.title = alive ? '' : '会自动启动 Download Manager';
    btn.onclick = async () => {
      btn.disabled = true;
      const res = await chrome.runtime.sendMessage({ type: 'download-media', tabId, item: it, variantUrl: select ? select.value : undefined });
      btn.textContent = res && res.ok ? '已发送' : '失败';
      if (!(res && res.ok)) { btn.disabled = false; btn.title = (res && res.error) || ''; }
    };
    row.appendChild(btn);
    box.appendChild(row);
  }
}

(async () => {
  $('ver').textContent = 'v' + chrome.runtime.getManifest().version;
  const opt = { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
  $('enabled').checked = opt.enabled;
  $('showPanel').checked = opt.showPanel;
  $('minSizeKB').value = opt.minSizeKB;
  $('skipTypes').value = opt.skipTypes;
  $('linkTypes').value = opt.linkTypes;
  $('enabled').onchange = (e) => chrome.storage.local.set({ enabled: e.target.checked });
  $('showPanel').onchange = (e) => chrome.storage.local.set({ showPanel: e.target.checked });
  $('hoverButton').checked = opt.hoverButton;
  $('hoverButton').onchange = (e) => chrome.storage.local.set({ hoverButton: e.target.checked });
  $('clipLaunch').checked = opt.clipLaunch;
  $('clipLaunch').onchange = (e) => chrome.storage.local.set({ clipLaunch: e.target.checked });
  $('minSizeKB').onchange = (e) => chrome.storage.local.set({ minSizeKB: Math.max(0, Number(e.target.value) || 0) });
  $('skipTypes').onchange = (e) => chrome.storage.local.set({ skipTypes: e.target.value.trim().toLowerCase() });
  $('linkTypes').onchange = (e) => chrome.storage.local.set({ linkTypes: e.target.value.trim().toLowerCase() });

  let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const forced = Number(new URLSearchParams(location.search).get('tab')); // 调试用：指定标签页
  if (forced) tab = await chrome.tabs.get(forced).catch(() => ({ id: forced }));
  let host = '';
  try { host = new URL(tab.url).hostname; } catch (_) { /* 无 */ }
  if (host && opt.hoverOffHosts.includes(host)) {
    $('hostOff').hidden = false;
    $('hostOn').onclick = async () => {
      await chrome.storage.local.set({ hoverOffHosts: opt.hoverOffHosts.filter((h) => h !== host) });
      $('hostOff').hidden = true;
    };
  }
  const [alive, items] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'ping' }),
    tab ? chrome.runtime.sendMessage({ type: 'get-media', tabId: tab.id }) : [],
  ]);
  const st = $('status');
  st.className = 'status ' + (alive ? 'on' : 'off');
  st.textContent = alive ? '● DM 运行中' : '● DM 未运行';
  if (!alive) {
    st.style.cursor = 'pointer';
    st.title = '点击启动 Download Manager';
    st.textContent = '● 未运行（点击启动）';
    st.onclick = async () => {
      st.textContent = '启动中…';
      const ok = await chrome.runtime.sendMessage({ type: 'launch' });
      st.className = 'status ' + (ok ? 'on' : 'off');
      st.textContent = ok ? '● DM 运行中' : '● 启动失败';
    };
  }
  renderMedia(tab ? tab.id : -1, items || [], alive);
})();

// 卸载扩展（浏览器会再弹一次确认）
document.getElementById('uninstallExt').onclick = () => {
  chrome.management.uninstallSelf({ showConfirmDialog: true }).catch(() => {});
};
