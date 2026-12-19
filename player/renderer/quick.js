'use strict';
/* global $, esc, fmtSize, toast, player, activate, tabs, choose, confirmBox */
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
    if (fl) fl.hidden = true;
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
      <div class="muted small">同一个 Wi-Fi 里的电脑和手机互相传视频，不经过网络、不限大小。对方开着 DM 就能找到。第一次发给一台设备要配对一次（对方点“接受”），以后直接收，不用点接收。</div>
      <div class="qt-me">本机：<b>${esc(info.name)}</b><span class="muted">　地址 ${esc((info.ips[0] || '127.0.0.1') + ':' + info.port)}</span>${info.udpOk ? '' : '<div class="qt-warn">自动发现用不了：让对方手动填上面的地址</div>'}</div>
      ${preset ? `<div class="qt-preset">要发的：${preset.length} 个文件。点下面设备旁边的“发文件”就发过去</div>` : ''}
      <div class="qt-sec">附近的设备<span class="muted small" id="qtScan">　正在找…</span></div>
      <div class="qt-list" id="qtDevs"></div>
      <button class="dd-link" data-a="showman" id="qtShowMan" hidden>找不到对方？手动填地址</button>
      <div class="qt-manual" id="qtManual" hidden><input id="qtAddr" placeholder="对方快传窗口里写的地址，例如 192.168.1.5:50123"><button class="btn small" data-a="manual">发文件</button></div>
      <div id="qtProg" hidden><div class="qt-ptext"></div><div class="upd-prog"><div class="bar"><i></i></div><span></span></div><div class="qt-ctl" hidden><button class="btn small" data-a="pause">暂停</button><button class="btn small danger" data-a="stop">停止</button></div></div>
      <div class="qt-sec">已配对的设备</div>
      <div class="qt-list" id="qtPairs"></div>
      <div class="qt-sec">收到的文件<span class="grow"></span><button class="dd-link" data-a="dir">打开文件夹</button></div>
      <div class="qt-list" id="qtRecv"></div>
    </div>`;
    $('[data-a=close]', box).onclick = close;
    $('[data-a=dir]', box).onclick = () => window.dmp.qtShowDir();
    // 发送时：暂停 / 继续、停止
    $('[data-a=pause]', box).onclick = async (e) => {
      const b = e.currentTarget, paused = b.textContent === '暂停';
      await window.dmp.qtCtl(paused ? 'pause' : 'resume');
      b.textContent = paused ? '继续' : '暂停';
      if (paused) $('.qt-ptext', box).textContent = '已暂停，点“继续”接着发';
    };
    $('[data-a=stop]', box).onclick = () => window.dmp.qtCtl('stop');
    $('[data-a=showman]', box).onclick = () => { $('#qtManual', box).hidden = false; $('#qtShowMan', box).hidden = true; };
    $('[data-a=manual]', box).onclick = () => {
      const m = /^\s*(\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})\s*$/.exec($('#qtAddr').value);
      if (!m) return toast('地址的样子：192.168.1.5:50123（对方快传窗口里写着）');
      sendTo({ host: m[1], port: Number(m[2]), name: m[1] });
    };
    renderDevices();
    renderRecv();
    renderPairs();
  }
  async function renderPairs() {
    const el = box && $('#qtPairs', box);
    if (!el) return;
    const list = await window.dmp.qtPairs();
    el.innerHTML = list.length ? '' : '<div class="dd-empty">还没有。第一次发文件时会配对，配对过的设备以后直接收</div>';
    for (const p of list) {
      const r = document.createElement('div');
      r.className = 'qt-row';
      r.innerHTML = `<span class="qt-ic">🔗</span><div class="dd-main"><div class="dd-t">${esc(p.name)}</div><div class="dd-u">${new Date(p.at).toLocaleDateString()} 配对</div></div><button class="btn small">取消配对</button>`;
      r.querySelector('button').onclick = async () => { if (await confirmBox(`取消和“${p.name}”的配对？以后它要发文件过来，要重新配对。`, '取消配对')) { await window.dmp.qtUnpair(p.id); renderPairs(); } };
      el.appendChild(r);
    }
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
      r.innerHTML = `<span class="qt-ic">${kindIcon(d.kind)}</span><div class="dd-main"><div class="dd-t">${esc(d.name)}</div><div class="dd-u">${esc(d.host)}</div></div><button class="btn small" data-a="conn">连接</button><button class="btn small primary" data-a="send">发文件</button>`;
      r.querySelector('[data-a=send]').onclick = () => sendTo(d);
      // “连接”：两边都弹出配对码，对方点“接受”就连好（以后发文件直接收）
      r.querySelector('[data-a=conn]').onclick = async () => {
        const h = await window.dmp.qtIsPaired({ host: d.host, port: d.port });
        if (!h.ok) return toast(`连不上 ${d.name}`);
        if (h.paired) return toast(`已经和“${h.name || d.name}”连好了，可以直接发文件`);
        pair(d, h.name, true);
      };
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
  /** 快传窗口没打开时：右下角浮着一条进度（收、发都显示），点一下打开快传窗口 */
  let fl = null;
  function floatProg(text, done, total) {
    if (!fl) {
      fl = document.createElement('div');
      fl.id = 'qtFloat';
      fl.innerHTML = '<div class="qtf-t"></div><div class="upd-prog"><div class="bar"><i></i></div><span></span></div>';
      fl.onclick = () => open();
      document.body.appendChild(fl);
    }
    fl.hidden = !text || (box && !box.hidden);
    if (fl.hidden) return;
    $('.qtf-t', fl).textContent = text;
    $('.upd-prog .bar i', fl).style.width = (total ? Math.round(done / total * 100) : 0) + '%';
    $('.upd-prog span', fl).textContent = total ? `${fmtSize(done)} / ${fmtSize(total)}` : '';
  }
  function showProg(text, done, total) {
    floatProg(text, done, total);
    const p = box && $('#qtProg', box);
    if (!p) return;
    p.hidden = !text;
    $('.qt-ptext', p).textContent = text || '';
    $('.upd-prog .bar i', p).style.width = (total ? Math.round(done / total * 100) : 0) + '%';
    $('.upd-prog span', p).textContent = total ? `${fmtSize(done)} / ${fmtSize(total)}` : '';
    const c = $('.qt-ctl', p);
    c.hidden = !sending || !text;
    if (!sending) $('[data-a=pause]', p).textContent = '暂停';
  }

  async function sendTo(d) {
    if (sending) return toast('正在发送，等发完再发');
    const files = preset || await window.dmp.qtPick();
    if (!files.length) return;
    sending = true;
    showProg(`正在连接 ${d.name}…`, 0, 0);
    try {
      let r = await window.dmp.qtSendFiles({ host: d.host, port: d.port }, files);
      // 还没配对：请对方显示配对码，这边输入，配好了接着发
      if (r.needPair) {
        showProg('', 0, 0);
        if (!await pair(d, r.peer && r.peer.name)) return;
        showProg(`正在连接 ${d.name}…`, 0, 0);
        r = await window.dmp.qtSendFiles({ host: d.host, port: d.port }, files);
      }
      if (r.ok) { toast(`已发给 ${d.name}：${r.sent} 个文件`); if (preset) { preset = null; render(); } }
      else if (r.stopped) toast(`停止了：发完了 ${r.sent} 个，没发完的那个对方会删掉`, 4000);
      else if (r.needPair) toast(`还没和 ${d.name} 配对好`);
      else if (r.refused) toast(`${d.name} 没有接收`);
      else toast('发送失败：' + (r.error || ''), 4000);
    } finally {
      sending = false;
      showProg('', 0, 0);
    }
  }
  /** 和对方连接：对方屏幕上弹出 4 位配对码，这边输入 */
  async function pair(d, peerName, onlyConnect) {
    const who = peerName || d.name;
    const q = await window.dmp.qtPairReq({ host: d.host, port: d.port });
    if (!q.ok) {
      if (q.blocked) toast(`“${who}”刚拒绝过，${Math.max(1, Math.ceil((q.wait || 0) / 60))} 分钟后再试`, 4000);
      else toast('连接失败：' + (q.error || ''), 4000);
      return false;
    }
    let msg = `${onlyConnect ? `和“${who}”连接（只要一次）。` : `第一次发给“${who}”，要先连接（只要一次）。`}“${who}”的屏幕上弹出了 4 位配对码，请输入：`;
    for (;;) {
      const c = await choose('输入配对码', msg, [{ id: 'ok', label: '连接', primary: true }], [{ key: 'code', placeholder: '4 位数字' }]);
      if (!c) return false;
      const r = await window.dmp.qtPairConfirm({ host: d.host, port: d.port }, c.values.code);
      if (r.ok) { toast(`已和“${r.name || who}”连好，以后直接发`); renderPairs(); return true; }
      if (r.wrong) { msg = `配对码不对，请再看一下“${who}”屏幕上的 4 位数字：`; continue; }
      if (r.rejected) toast(`“${who}”拒绝了连接，3 分钟后才能再试`, 4000);
      else toast(r.error ? '连接失败：' + r.error : '配对码错太多次或者超时了，请重新点“连接”', 4000);
      return false;
    }
  }
  /** 配对用的卡片（在最上面）：图标、标题、说明、按钮 */
  function pairCard({ icon, title, text, buttons, code }) {
    const m = document.createElement('div');
    m.className = 'qtpair-mask';
    m.innerHTML = `<div class="qtpair-card"><div class="qtpair-ic">${esc(icon)}</div><h3>${esc(title)}</h3>${code ? `<div class="qtpair-code" data-no-tr>${esc(code)}</div><div class="qtpair-cl">配对码</div>` : ''}<p>${esc(text).replace(/\n/g, '<br>')}</p><div class="qtpair-btns">${buttons.map((b) => `<button class="qtpair-b ${b.cls || ''}" data-id="${b.id}">${esc(b.label)}</button>`).join('')}</div></div>`;
    document.body.appendChild(m);
    let cb = () => {};
    m.querySelectorAll('[data-id]').forEach((b) => { b.onclick = () => cb(b.dataset.id); });
    return { on: (f) => { cb = f; }, close: () => m.remove(), el: m };
  }
  // 别人点了“连接”：在最上面弹出配对码，让对方输入；不认识的点“拒绝”（3 分钟内它不能再来）
  let codeCard = null;
  window.dmp.onQtPairCode((c) => {
    if (codeCard) { codeCard.close(); codeCard = null; }
    if (!c) return;
    codeCard = pairCard({ icon: '📱', title: '快传连接', code: c.code, text: `“${c.from}”想和这台电脑连接。\n在“${c.from}”上输入上面的配对码，连好后它发来的文件直接收。\n不认识的设备请点“拒绝”（3 分钟内它不能再来）。`,
      buttons: [{ id: 'no', label: '拒绝', cls: 'no' }] });
    const me = codeCard;
    me.on(() => { window.dmp.qtPairReject(); me.close(); if (codeCard === me) codeCard = null; toast(`已拒绝“${c.from}”`); });
  });
  window.dmp.onQtPaired((d) => { toast(`已和“${d.from}”配对，以后它发的文件直接收`, 4000); renderPairs(); });
  window.dmp.onQtSendProgress((p) => { if (box && $('[data-a=pause]', box) && $('[data-a=pause]', box).textContent === '继续') return; showProg(`正在发送 ${p.i + 1} / ${p.count}：${p.name}`, p.totalSent, p.total); });
  window.dmp.onQtRecvProgress((p) => showProg(`正在接收（来自 ${p.from}）：${p.name}`, p.got, p.size));
  // 收完：屏幕中间弹出“收到 N 个文件”，列出文件，可以播放 / 打开 / 打开文件夹（用户选的样子）
  let batch = [];
  const MEDIA = /\.(mp4|mkv|avi|mov|wmv|flv|webm|m4v|rmvb|rm|3gp|mpg|mpeg|ts|m2ts|vob|mp3|flac|wav|aac|m4a|ogg|oga|opus|wma|ape|amr|m4b)$/i;
  const icOf = (n) => (MEDIA.test(n) ? (/\.(mp3|flac|wav|aac|m4a|ogg|oga|opus|wma|ape|amr|m4b)$/i.test(n) ? '🎵' : '🎬') : /\.(jpe?g|png|gif|webp|bmp|heic|avif)$/i.test(n) ? '🖼' : /\.(zip|rar|7z|tar|gz)$/i.test(n) ? '🗜' : /\.(apk|exe|msi)$/i.test(n) ? '📦' : '📄');
  let recvCard = null;
  function showRecvCard(from, files) {
    if (recvCard) recvCard.close();
    const media = files.filter((f) => MEDIA.test(f.name));
    const one = files.length === 1;
    const m = document.createElement('div');
    m.className = 'qtpair-mask qtrecv-mask';
    const rows = files.slice(0, 5).map((f) => `<div class="qtrecv-f"><span class="ic">${icOf(f.name)}</span><span class="n" data-no-tr title="${esc(f.name)}">${esc(f.name)}</span><span class="s">${fmtSize(f.size)}</span></div>`).join('')
      + (files.length > 5 ? `<div class="qtrecv-more">还有 ${files.length - 5} 个</div>` : '');
    const main = media.length ? '<button class="qtpair-b yes" data-id="play">▶ 播放</button>' : one ? '<button class="qtpair-b yes" data-id="open">打开</button>' : '';
    m.innerHTML = `<div class="qtpair-card qtrecv-card"><div class="qtpair-ic">📥</div><h3>收到 ${files.length} 个文件</h3><div class="qtrecv-from">来自：<span data-no-tr>${esc(from)}</span></div><div class="qtrecv-list">${rows}</div><div class="qtpair-btns">${main}<button class="qtpair-b" data-id="dir">📂 打开文件夹</button></div><button class="qtrecv-close" data-id="close">关闭</button></div>`;
    document.body.appendChild(m);
    const shut = () => { m.remove(); if (recvCard && recvCard.el === m) recvCard = null; };
    m.querySelectorAll('[data-id]').forEach((b) => { b.onclick = () => {
      const id = b.dataset.id;
      if (id === 'play') { if (box) close(); activate(tabs.find((x) => x.pinned)); player.openFiles(media.map((f) => f.path), true); }
      else if (id === 'open') window.dmp.openPath(files[0].path);
      else if (id === 'dir') { if (one) window.dmp.showItem(files[0].path); else window.dmp.qtShowDir(); }
      shut();
    }; });
    m.addEventListener('click', (e) => { if (e.target === m) shut(); });
    recvCard = { el: m, close: shut };
  }
  window.__dmpQtRecvCard = showRecvCard; // 测试用
  window.dmp.onQtRecvDone((d) => {
    showProg('', 0, 0);
    const files = batch.filter((f) => f.from === d.from);
    batch = batch.filter((f) => f.from !== d.from);
    if (files.length) showRecvCard(d.from, files);
    else toast(`收到 ${d.from} 发来的 ${d.count} 个文件，已加进播放列表（下载\\DM快传）`, 5000);
  });
  window.dmp.onQtFile((f) => {
    batch.push(f);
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
  if ($('#btnQuick')) $('#btnQuick').onclick = () => open(); // 浏览器工具栏上（显眼的位置）
  if ($('#plQuick')) $('#plQuick').onclick = () => open(); // 播放列表顶上
  window.__dmpQuick = { open, close, get recvd() { return recvd; } };
}());
