'use strict';
/* global $, esc, fmtSize, toast, player, activate, tabs */
// ================= 内网快传（和安卓 DM 播放器互相传文件） =================
// 打开窗口时开始等待接收、每 3 秒找一次开着快传的设备；关掉窗口就停止。收到的文件放进“下载\DM快传”，自动加进播放列表。
(function () {
  let box = null, info = null, timer = 0, devices = [], sending = false, scans = 0, preset = null; // preset：播放列表多选带进来的文件
  const recvd = [];
  const kindIcon = (k) => (k === 'phone' ? '📱' : '💻');

  async function open(paths) {
    preset = Array.isArray(paths) && paths.length ? paths : null;
    if (!box) {
      box = document.createElement('div');
      box.id = 'qtBox';
      document.body.appendChild(box);
      box.onclick = (e) => { if (e.target === box) close(); };
    }
    box.hidden = false;
    box.innerHTML = '<div class="qt-card"><div class="qt-head"><b>内网快传</b><span class="grow"></span><button class="ib small" data-a="close" title="关闭">✕</button></div><div class="muted small">正在打开…</div></div>';
    $('[data-a=close]', box).onclick = close;
    try { info = await window.dmp.qtOpen(); } catch (e) { info = null; }
    if (!info) { $('.qt-card .muted', box).textContent = '快传打不开（端口被占用？）'; return; }
    render();
    scan();
    clearInterval(timer);
    timer = setInterval(scan, 3000);
  }
  function close() {
    if (sending) return toast('正在发送，等发完再关');
    clearInterval(timer);
    if (box) box.hidden = true;
    window.dmp.qtClose();
  }
  async function scan() {
    if (!box || box.hidden) return;
    try { devices = await window.dmp.qtFind(); } catch (_) { devices = []; }
    renderDevices();
  }

  function render() {
    box.innerHTML = `<div class="qt-card">
      <div class="qt-head"><b>内网快传</b><span class="grow"></span><button class="ib small" data-a="close" title="关闭">✕</button></div>
      <div class="muted small">同一个 Wi-Fi 里的电脑和手机互相传视频，不经过网络、不限大小。对方开着 DM 就能找到，发过去直接收，不用点接收。</div>
      <div class="qt-me">本机：<b>${esc(info.name)}</b><span class="muted">　地址 ${esc((info.ips[0] || '127.0.0.1') + ':' + info.port)}</span>${info.udpOk ? '' : '<div class="qt-warn">自动发现用不了：让对方手动填上面的地址</div>'}</div>
      ${preset ? `<div class="qt-preset">要发的：${preset.length} 个文件。点下面设备旁边的“发文件”就发过去</div>` : ''}
      <div class="qt-sec">附近的设备<span class="muted small" id="qtScan">　正在找…</span></div>
      <div class="qt-list" id="qtDevs"></div>
      <button class="dd-link" data-a="showman" id="qtShowMan" hidden>找不到对方？手动填地址</button>
      <div class="qt-manual" id="qtManual" hidden><input id="qtAddr" placeholder="对方快传窗口里写的地址，例如 192.168.1.5:50123"><button class="btn small" data-a="manual">发文件</button></div>
      <div id="qtProg" hidden><div class="qt-ptext"></div><div class="upd-prog"><i></i><span></span></div></div>
      <div class="qt-sec">收到的文件<span class="grow"></span><button class="dd-link" data-a="dir">打开文件夹</button></div>
      <div class="qt-list" id="qtRecv"></div>
    </div>`;
    $('[data-a=close]', box).onclick = close;
    $('[data-a=dir]', box).onclick = () => window.dmp.qtShowDir();
    $('[data-a=showman]', box).onclick = () => { $('#qtManual', box).hidden = false; $('#qtShowMan', box).hidden = true; };
    $('[data-a=manual]', box).onclick = () => {
      const m = /^\s*(\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})\s*$/.exec($('#qtAddr').value);
      if (!m) return toast('地址的样子：192.168.1.5:50123（对方快传窗口里写着）');
      sendTo({ host: m[1], port: Number(m[2]), name: m[1] });
    };
    renderDevices();
    renderRecv();
  }
  function renderDevices() {
    const el = box && $('#qtDevs', box);
    if (!el) return;
    $('#qtScan', box).textContent = devices.length ? '' : '　正在找…';
    el.innerHTML = devices.length ? '' : '<div class="dd-empty">还没找到。请在手机上打开 DM，并连同一个 Wi-Fi。</div>';
    // 找了几次还没找到：才显示“手动填地址”
    scans = devices.length ? 0 : scans + 1;
    if ($('#qtShowMan', box) && $('#qtManual', box).hidden) $('#qtShowMan', box).hidden = scans < 3;
    for (const d of devices) {
      const r = document.createElement('div');
      r.className = 'qt-row';
      r.innerHTML = `<span class="qt-ic">${kindIcon(d.kind)}</span><div class="dd-main"><div class="dd-t">${esc(d.name)}</div><div class="dd-u">${esc(d.host)}</div></div><button class="btn small primary">发文件</button>`;
      r.querySelector('button').onclick = () => sendTo(d);
      el.appendChild(r);
    }
  }
  function renderRecv() {
    const el = box && $('#qtRecv', box);
    if (!el) return;
    el.innerHTML = recvd.length ? '' : '<div class="dd-empty">别人发过来的会显示在这里，也会自动加进播放列表</div>';
    for (const f of recvd.slice().reverse()) {
      const r = document.createElement('div');
      r.className = 'qt-row';
      r.innerHTML = `<span class="qt-ic">⬇</span><div class="dd-main"><div class="dd-t" data-no-tr>${esc(f.name)}</div><div class="dd-u">${fmtSize(f.size)} · 来自 ${esc(f.from)}</div></div><button class="btn small">播放</button>`;
      r.querySelector('button').onclick = () => { close(); activate(tabs.find((x) => x.pinned)); player.openFiles([f.path], true); };
      el.appendChild(r);
    }
  }
  function showProg(text, done, total) {
    const p = box && $('#qtProg', box);
    if (!p) return;
    p.hidden = !text;
    $('.qt-ptext', p).textContent = text || '';
    $('.upd-prog i', p).style.width = (total ? Math.round(done / total * 100) : 0) + '%';
    $('.upd-prog span', p).textContent = total ? `${fmtSize(done)} / ${fmtSize(total)}` : '';
  }

  async function sendTo(d) {
    if (sending) return toast('正在发送，等发完再发');
    const files = preset || await window.dmp.qtPick();
    if (!files.length) return;
    sending = true;
    showProg(`正在连接 ${d.name}…`, 0, 0);
    try {
      const r = await window.dmp.qtSendFiles({ host: d.host, port: d.port }, files);
      if (r.ok) { toast(`已发给 ${d.name}：${r.sent} 个文件`); if (preset) { preset = null; render(); } }
      else if (r.refused) toast(`${d.name} 没有接收`);
      else toast('发送失败：' + (r.error || ''), 4000);
    } finally {
      sending = false;
      showProg('', 0, 0);
    }
  }
  window.dmp.onQtSendProgress((p) => showProg(`正在发送 ${p.i + 1} / ${p.count}：${p.name}`, p.totalSent, p.total));
  window.dmp.onQtRecvProgress((p) => showProg(`正在接收（来自 ${p.from}）：${p.name}`, p.got, p.size));
  window.dmp.onQtRecvDone((d) => { showProg('', 0, 0); toast(`收到 ${d.from} 发来的 ${d.count} 个文件，已加进播放列表（下载\\DM快传）`, 5000); });
  window.dmp.onQtFile((f) => {
    recvd.push(f);
    renderRecv();
    player.openFiles([f.path], false); // 加进播放列表，不打断正在看的
  });
  // 对方要发文件过来：问一声
  window.dmp.onQtAsk(async (o) => {
    const total = o.files.reduce((a, f) => a + (f.size || 0), 0);
    const names = o.files.slice(0, 3).map((f) => f.name).join('、') + (o.files.length > 3 ? ` 等 ${o.files.length} 个` : '');
    const yes = await window.confirmBox(`“${o.from}”想发给你 ${o.files.length} 个文件（${fmtSize(total)}）：\n${names}\n\n接收吗？`, '接收');
    window.dmp.qtAnswer(o.id, yes);
  });
  $('#tbQuick').onclick = () => open();
  if ($('#btnQuick')) $('#btnQuick').onclick = () => open(); // 浏览器工具栏上（显眼的位置）
  if ($('#plQuick')) $('#plQuick').onclick = () => open(); // 播放列表顶上
  window.__dmpQuick = { open, close, get recvd() { return recvd; } };
}());
