'use strict';
/* 多平台下载窗口 */
const api = window.idw;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (n) => (n > 0 ? (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB') : '');
let cfg = null;
let lastAuto = '';
let parsing = false;

function label(it) {
  const k = it.kind === 'a' ? '音频' : it.kind === 'v' ? '视频（无声，下载后和音频合成）' : it.kind === 'hls' ? '视频流' : '视频';
  return k + (it.quality && it.kind !== 'a' ? ' · ' + it.quality + 'P' : '') + (it.codec === 'avc' ? ' · H.264' : it.codec === 'hevc' ? ' · H.265/AV1' : '') + (it.size > 0 ? ' · ' + fmt(it.size) : '');
}

async function parse() {
  const text = $('#text').value.trim();
  if (!text) return;
  parsing = true;
  $('#result').hidden = false;
  $('#items').innerHTML = '';
  $('#nameRow').hidden = $('#dlRow').hidden = true;
  $('#title').textContent = '正在解析…';
  $('#ptag').textContent = '';
  $('#ptag').className = 'tag';
  $('#status').textContent = '正在打开作品并播放，找到视频后会列在这里（大约 5～25 秒）';
  $('#parse').disabled = true;
  const r = await api.multiParse(text);
  parsing = false;
  $('#parse').disabled = false;
  if (!r.ok) { $('#title').textContent = '解析失败'; $('#status').textContent = r.error; return; }
  $('#title').textContent = r.title || r.platformName;
  $('#ptag').textContent = r.platformName;
  $('#ptag').className = 'tag ' + (r.platform || '');
  if (!r.items.length) {
    $('#status').textContent = r.platform === 'youtube'
      ? '没有找到能整段下载的视频。YouTube 是边播边分段加载的，DM 没法下载。'
      : '没有找到视频。可以点“显示网页”，在网页里点一下播放后再点“解析”；需要登录才能看的，先在下面登录这个平台。';
    $('#dlRow').hidden = false;
    $('#download').hidden = true;
    return;
  }
  $('#download').hidden = false;
  const picked = r.items.filter((x) => x.picked);
  $('#status').textContent = `找到 ${r.items.length} 个，已经选好推荐的${picked.length === 2 ? '（画面 + 声音，下载后自动合成）' : ''}，也可以自己勾选`;
  $('#items').innerHTML = r.items.map((it) => `<label><input type="checkbox" data-i="${it.i}" ${it.picked ? 'checked' : ''}> ${esc(label(it))}</label>`).join('');
  $('#name').value = r.name;
  $('#nameRow').hidden = $('#dlRow').hidden = false;
  $('#modeNote').textContent = '保存模式：' + (cfg.modes.find((m) => m[0] === cfg.mode) || cfg.modes[0])[1];
}

async function download() {
  const picks = [...document.querySelectorAll('#items input:checked')].map((i) => Number(i.dataset.i));
  const r = await api.multiDownload({ picks, name: $('#name').value });
  if (!r.ok) { $('#status').textContent = r.error; return; }
  $('#result').hidden = true;
  $('#text').value = '';
  renderJobs(await api.multiJobs());
}

function renderJobs(list) {
  $('#jobs').innerHTML = list.length ? list.map((j) => `<div class="job" data-id="${j.id}"><span class="tag ${esc(j.platform)}">${esc(j.platformName)}</span>
    <div><div class="n">${esc(j.name)}</div><div class="s ${j.state}">${esc(j.text)}</div></div>
    <div class="acts">${j.state === 'done' ? '<button class="btn" data-a="open">打开</button><button class="btn" data-a="folder">文件夹</button>' : ''}<button class="btn" data-a="del" title="删除这条记录（文件和下载任务保留）">✕</button></div></div>`).join('')
    : '<div class="muted small">还没有下载。粘贴分享链接，点“解析”试试。</div>';
  for (const row of document.querySelectorAll('.job')) {
    const j = list.find((x) => x.id === row.dataset.id);
    row.onclick = async (e) => {
      const a = e.target.closest('button');
      if (!a) return;
      if (a.dataset.a === 'open') api.multiOpenFile(j.id);
      else if (a.dataset.a === 'folder') api.multiShowFile(j.id);
      else renderJobs(await api.multiRemoveJob(j.id));
    };
  }
}

async function renderLogins() {
  const l = await api.multiLogin();
  $('#logins').innerHTML = l.map((x) => `<div class="lg" data-p="${x.platform}"><span class="tag ${x.platform}">${esc(x.name)}</span>
    <span class="st ${x.on ? 'on' : ''}">${x.on ? '已登录' : '未检测到登录 ›'}</span>${x.on ? '<button class="x" data-a="out">退出登录</button>' : ''}</div>`).join('');
  for (const row of document.querySelectorAll('.lg')) {
    row.onclick = async (e) => {
      if (e.target.closest('[data-a=out]')) { if (confirm('退出这个平台的登录？')) { await api.multiLogout(row.dataset.p); renderLogins(); } return; }
      api.multiOpenLogin(row.dataset.p);
    };
  }
}

async function autoPaste() {
  if (!cfg || !cfg.autoPaste || parsing) return;
  const t = await api.multiClipboard();
  if (!t || t === lastAuto) return;
  lastAuto = t;
  $('#text').value = t;
  parse();
}

function openSettings() {
  $('#sAuto').checked = cfg.autoPaste;
  $('#sAvc').checked = cfg.preferAvc;
  $('#sByPlat').checked = cfg.byPlatform;
  $('#sMode').innerHTML = cfg.modes.map(([v, n]) => `<option value="${v}" ${v === cfg.mode ? 'selected' : ''}>${n}</option>`).join('');
  const opts = [1, 3, 5, 10, 15, 30, 60];
  $('#sCool').innerHTML = cfg.platforms.map(([p, n]) => {
    const cur = Number(cfg.cool[p]) || cfg.defaultCool[p] || 5;
    return `<label>${n}<select data-p="${p}">${opts.map((o) => `<option value="${o}" ${o === cur ? 'selected' : ''}>${o} 分钟</option>`).join('')}</select></label>`;
  }).join('');
  $('#setDlg').showModal();
}

$('#sSave').onclick = async () => {
  const cool = {};
  for (const s of document.querySelectorAll('#sCool select')) cool[s.dataset.p] = Number(s.value);
  await api.multiSetSettings({ multiAutoPaste: $('#sAuto').checked, multiPreferAvc: $('#sAvc').checked, multiByPlatform: $('#sByPlat').checked, multiMode: $('#sMode').value, multiCool: cool });
  cfg = await api.multiSettings();
};
$('#paste').onclick = async () => { const t = await api.multiReadClipboard(); if (t) { $('#text').value = t; parse(); } };
$('#clear').onclick = () => { $('#text').value = ''; $('#result').hidden = true; api.multiCancel(); };
$('#parse').onclick = parse;
$('#download').onclick = download;
$('#showPage').onclick = () => api.multiShowPage();
$('#settingsBtn').onclick = openSettings;
api.onMulti('multi:progress', (d) => { if (parsing) $('#status').textContent = `已经找到 ${d.found} 个，继续检查有没有更清楚的……`; });
api.onMulti('multi:jobs', renderJobs);
api.onMulti('multi:login', renderLogins);
api.onMulti('multi:paste', (t) => { $('#text').value = t; parse(); });
window.addEventListener('focus', () => { renderLogins(); autoPaste(); });

(async () => {
  const s = await api.getSettings();
  document.body.classList.toggle('theme-soft', s.theme === 'soft');
  cfg = await api.multiSettings();
  renderJobs(await api.multiJobs());
  renderLogins();
  autoPaste();
})();
