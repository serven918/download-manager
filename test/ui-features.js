'use strict';
// 1.3.0 新功能的界面测试（在虚拟显示器里运行真实的 DM）
// node test/run-ui-features.js <截图目录>
const { app, BrowserWindow, clipboard } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const out = process.env.SHOT_DIR;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'idw-feat-'));
app.setPath('userData', path.join(tmp, 'user'));
app.setPath('downloads', path.join(tmp, 'dl'));
fs.mkdirSync(path.join(tmp, 'user', 'data'), { recursive: true });
// 模拟从 1.0.0 升级上来
fs.writeFileSync(path.join(tmp, 'user', 'data', 'settings.json'), JSON.stringify({ lastSeenVersion: '1.0.0' }));
// 假的 Chrome：记录被调用的参数
const pf = path.join(tmp, 'pf');
fs.mkdirSync(path.join(pf, 'Google', 'Chrome', 'Application'), { recursive: true });
const chromeLog = path.join(tmp, 'chrome-args.txt');
fs.writeFileSync(path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'), `#!/bin/sh\necho "$@" >> ${chromeLog}\n`, { mode: 0o755 });
process.env.PROGRAMFILES = pf;

const results = [];
const check = (ok, label) => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${label}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (w, name) => fs.writeFileSync(path.join(out, name), (await w.webContents.capturePage()).toPNG());

const SIZE = 60 * 1024 * 1024;
const chunk = Buffer.alloc(64 * 1024, 3);
http.createServer((req, res) => {
  if (req.url.startsWith('/upd/package.json')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"name":"dm","version":"99.1.0"}'); }
  if (req.url.startsWith('/upd/CHANGELOG.md')) { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('# 更新日志\n\n## 99.1.0（2027-01-02）\n\n- 新功能甲\n- 新功能乙\n\n## 99.0.0（2027-01-01）\n\n- 新功能丙\n\n## 1.0.0（2026-01-01）\n\n- 很旧的\n'); }
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const total = req.url.includes('big') ? SIZE * 10 : req.url.includes('tiny') ? 128 * 1024 : req.url.includes('night') ? 3 * 1024 * 1024 : SIZE;
  const start = m ? +m[1] : 0;
  const end = m && m[2] ? +m[2] : total - 1;
  const named = req.url.startsWith('/download') ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('季度报告.pdf')}` } : {};
  res.writeHead(m ? 206 : 200, {
    'Content-Type': 'application/octet-stream', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', ...named,
    ...(m ? { 'Content-Range': `bytes ${start}-${end}/${total}` } : {}),
  });
  let left = end - start + 1;
  const tick = () => { if (res.destroyed) return; if (left <= 0) return res.end(); const n = Math.min(left, chunk.length); res.write(chunk.subarray(0, n)); left -= n; setTimeout(tick, 30); };
  tick();
}).listen(18998, '127.0.0.1');

process.env.IDW_TEST = '1';
process.env.IDW_UPDATE_RAW = 'http://127.0.0.1:18998/upd'; // 假的 GitHub 更新信息
process.env.IDW_UPDATE_DL = 'http://127.0.0.1:18998/files/upd-tiny'; // 假的新版安装包
process.on('uncaughtException', (e) => console.log('主进程异常:', e && e.stack));
process.on('unhandledRejection', (e) => console.log('主进程未处理的 Promise 错误:', e && (e.stack || e)));
// DM-player 的数据文件夹（测试用临时的）：DM 下载好的视频写进这里的 from-dm.json
process.env.DM_PLAYER_DATA = path.join(tmp, 'dmplayer-data');
fs.mkdirSync(process.env.DM_PLAYER_DATA, { recursive: true });
require(path.join(__dirname, '..', 'src', 'main.js'));
if (process.env.HEARTBEAT) { let n = 0; setInterval(() => console.log('♥', ++n), 500); }

app.whenReady().then(async () => {
  await sleep(2500);
  const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/index.html'));
  const js = (code) => win.webContents.executeJavaScript(code);
  const addWin = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().endsWith('/add.html'));
  const ajs = (code) => addWin().webContents.executeJavaScript(code);
  const addState = async () => {
    const w = addWin();
    if (!w) return { open: false };
    const st = await ajs(`({ urls: document.getElementById('addUrls').value, name: document.getElementById('addName').value, ext: document.getElementById('addExt').textContent, src: document.getElementById('addSource').textContent })`);
    return { open: w.isVisible(), top: w.isAlwaysOnTop(), mainVisible: win.isVisible(), ...st };
  };
  const bringMain = () => { win.show(); win.focus(); };
  const addSubmit = async () => {
    const w = addWin();
    const r = await Promise.race([w.webContents.executeJavaScript(`setTimeout(() => document.getElementById('addNow').click(), 0); 1`).then(() => 'ok'), sleep(3000).then(() => 'timeout')]);
    console.log('  提交结果', r, '窗口已关闭', w.isDestroyed());
    await sleep(1000);
  };

  // 0. 打开软件时悬浮窗同时显示
  const fw0 = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'DM 悬浮窗');
  check(!!fw0 && fw0.isVisible() && win.isVisible(), '打开软件时主窗口和桌面悬浮窗同时显示');

  // 1. 升级后显示更新内容
  const news = await js(`({ open: document.getElementById('newsDialog').open, title: document.getElementById('newsTitle').textContent, n: document.querySelectorAll('#newsBody h3').length })`);
  check(news.open && news.n >= 2, `升级后自动弹出“${news.title}”，列出 ${news.n} 个版本的更新内容`);
  await shot(win, 'f-news.png');
  await js(`document.getElementById('newsDialog').close()`);
  const extbar = await js(`!document.getElementById('extBar').hidden`);
  check(extbar, '扩展没装时主界面顶部显示“立即安装”提醒条');

  // 2. 安装向导（模拟安装程序最后一步）
  app.emit('second-instance', {}, ['DM.exe', '--install-extension']);
  await sleep(2500);
  const guide = BrowserWindow.getAllWindows().find((w) => w.getTitle() === '安装 DM 浏览器扩展');
  const args = fs.existsSync(chromeLog) ? fs.readFileSync(chromeLog, 'utf8') : '';
  const clip = require('electron').clipboard.readText();
  check(!!guide && /--new-window/.test(args) && /chrome:\/\/extensions/.test(args) && /^chrome:\/\/extensions$/.test(clip), `安装向导自动打开 Chrome 扩展页面：用新窗口打开（Chrome 收到参数：${args.trim()}），地址也复制好了（${clip}）`);
  await shot(guide, 'f-guide.png');
  // 扩展报到
  await new Promise((resolve) => http.get({ host: '127.0.0.1', port: 6801, path: '/ping?v=1.3.0', headers: { Origin: 'chrome-extension://abc', 'User-Agent': 'Chrome' } }, (r) => { r.resume(); r.on('end', resolve); }));
  await sleep(800);
  const done = await guide.webContents.executeJavaScript(`!document.getElementById('done').hidden`);
  check(done, '扩展连上后，向导自动显示“安装成功”');
  await shot(guide, 'f-guide-done.png');
  const barGone = await js(`document.getElementById('extBar').hidden`);
  check(barGone, '扩展连上后主界面提醒条自动消失');
  guide.close();

  // 3. 复制下载地址 → 自动弹出新建任务窗口（地址已填好）
  clipboard.writeText('看看这个 http://127.0.0.1:18998/files/tool-setup.zip');
  await sleep(2000);
  win.hide(); // 主窗口藏起来，模拟在浏览器里复制
  await sleep(300);
  clipboard.writeText('再看这个 http://127.0.0.1:18998/files/tool-setup.zip ');
  await sleep(300);
  clipboard.writeText('看看这个 http://127.0.0.1:18998/files/tool-setup.zip');
  await sleep(1800);
  let dlg = await addState();
  check(dlg.open && dlg.top && !dlg.mainVisible && dlg.urls.endsWith('/files/tool-setup.zip') && dlg.src === '来自剪贴板',
    '复制下载地址 → 桌面最前面弹出独立的新建任务窗口（主窗口不用打开），地址已填好');
  check(dlg.name === 'tool-setup' && dlg.ext === '.zip', `文件名里扩展名锁定：可改“${dlg.name}”，扩展名“${dlg.ext}”不可改`);
  await sleep(500);
  const fitOk = await ajs(`({ sh: document.documentElement.scrollHeight, ih: window.innerHeight, btn: document.getElementById('addNow').getBoundingClientRect().bottom })`);
  check(fitOk.sh <= fitOk.ih + 1 && fitOk.btn <= fitOk.ih, `新建窗口按内容自适应高度：内容 ${fitOk.sh}px，窗口 ${fitOk.ih}px，按钮完整可见、没有滚动条`);
  await shot(addWin(), 'f-addwin.png');
  await addSubmit();
  clipboard.writeText('http://127.0.0.1:18998/download?id=42'); // 没有扩展名，智能识别
  await sleep(3500);
  dlg = await addState();
  check(dlg.open && dlg.urls.includes('download?id=42'), '没有扩展名的下载地址也能识别并弹窗');
  await addSubmit();
  clipboard.writeText('http://127.0.0.1:18998/files/tool-setup.zip'); // 重复复制
  await sleep(2000);
  dlg = await addState();
  check(!dlg.open, '同一地址重复复制不再弹窗');

  // 3b. 网页视频即使开了“直接开始”也要弹窗确认，文件名用网页标题
  const vbody = JSON.stringify({ urls: ['http://127.0.0.1:18998/files/v.mp4'], filename: '示例剧集 第3集.mp4', source: 'video', referrer: 'http://x/' });
  await new Promise((resolve) => { const rq = http.request({ host: '127.0.0.1', port: 6801, path: '/add', method: 'POST', headers: { Origin: 'chrome-extension://abc', 'Content-Type': 'application/json' } }, (r) => { r.resume(); r.on('end', resolve); }); rq.end(vbody); });
  await sleep(1200);
  dlg = await addState();
  check(dlg.open && dlg.top && dlg.name === '示例剧集-第3集' && dlg.ext === '.mp4', `下载网页视频时弹出新建窗口，文件名按标题填好：“${dlg.name}”+ 锁定的“${dlg.ext}”`);
  await shot(addWin(), 'f-video-prompt.png');
  await addSubmit();
  await sleep(1700);
  bringMain();
  const names = await js(`[...document.querySelectorAll('#list tbody tr .nm')].map((e) => e.textContent)`);
  console.log('  任务列表：', names.join('、'));

  // 3c. 下载完成通知可点击，点击后询问打开文件 / 文件夹
  const notifyLog = await new Promise((r) => setTimeout(() => r(global.__idwLastNotifyClick), 100));
  check(typeof notifyLog === 'function' && notifyLog.toString().includes('askOpenCompleted'), '下载完成通知带点击动作：询问“打开文件 / 打开所在文件夹”');

  // 3d. 鼠标拖动多选
  await js(`window.idw.add([{ url: 'http://127.0.0.1:18998/files/a1.zip', start: false }, { url: 'http://127.0.0.1:18998/files/a2.zip', start: false }])`);
  await sleep(800);
  const rects = await js(`[...document.querySelectorAll('#list tbody tr')].map((r) => { const b = r.getBoundingClientRect(); return { x: Math.round(b.left + 120), y: Math.round(b.top + b.height / 2) }; })`);
  const r0 = rects[0];
  const rN = rects[rects.length - 1];
  // 从列表下方的空白处按下，往上拖出一个框，盖住所有任务
  const startY = rN.y + 120;
  win.webContents.sendInputEvent({ type: 'mouseDown', x: 700, y: startY, button: 'left', clickCount: 1 });
  for (let i = 1; i <= 8; i++) {
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 700 - i * 60, y: Math.round(startY + ((r0.y - 4 - startY) * i) / 8), modifiers: ['leftButtonDown'] });
    await sleep(60);
  }
  await shot(win, 'f-marquee.png');
  win.webContents.sendInputEvent({ type: 'mouseUp', x: 220, y: r0.y - 4, button: 'left', clickCount: 1 });
  await sleep(400);
  const selCount = await js(`document.querySelectorAll('#list tbody tr.sel').length`);
  check(selCount === rects.length && selCount >= 4, `从空白处按住鼠标框选，一次选中 ${selCount} 个任务`);
  await js(`document.getElementById('btnDelete').click()`);
  await sleep(300);
  const delText = await js(`document.getElementById('delText').textContent`);
  const delTitle = await js(`document.querySelector('#deleteDialog h2').textContent`);
  check(delTitle === `删除 ${selCount} 个`, `删除确认：“${delTitle}”`);
  await js(`document.getElementById('deleteDialog').close()`);

  // 4. 删除框：取消 / 只从列表删除 / 连文件一起删除（N 个）
  await js(`(async () => { const done = (await window.idw.list()).find((t) => t.state === 'done'); const tr = document.querySelector('#list tbody tr[data-id="' + done.id + '"]'); tr.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); })()`);
  await sleep(200);
  await js(`document.getElementById('btnDelete').click()`);
  await sleep(300);
  const dBtns = await js(`[...document.querySelectorAll('#deleteDialog .actions button')].filter(b => getComputedStyle(b).display !== 'none').map(b => b.textContent)`);
  const dRed = await js(`getComputedStyle(document.getElementById('delOk')).backgroundColor`);
  check(JSON.stringify(dBtns) === JSON.stringify(['取消', '只从列表删除', '连文件一起删除（1 个）']) && dRed !== 'rgba(0, 0, 0, 0)', `删除框和 DM-player 一样三个按钮：${dBtns.join(' / ')}（红色 ${dRed}）`);
  await shot(win, 'f-delete.png');
  await js(`document.getElementById('deleteDialog').close()`);

  // 4b. 重命名、属性、修改地址、重新下载
  const doneId = await js(`(async () => (await window.idw.list()).find((t) => t.filename === '季度报告.pdf' && t.state === 'done').id)()`);
  const dlDir = path.join(tmp, 'dl', 'DM');
  await js(`document.querySelector('#list tbody tr[data-id="${doneId}"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F2' });
  await sleep(400);
  const renOpen = await js(`({ open: document.getElementById('renameDialog').open, sel: (() => { const i = document.getElementById('renInput'); return i.value.slice(i.selectionStart, i.selectionEnd); })() })`);
  const renExt = await js(`document.getElementById('renExt').textContent`);
  check(renOpen.open && renOpen.sel === '季度报告' && renExt === '.pdf', `按 F2 打开重命名：只能改“${renOpen.sel}”，扩展名“${renExt}”锁定`);
  await js(`document.getElementById('renInput').value = '2026年第四季度报告'; document.getElementById('renameForm').requestSubmit()`);
  await sleep(800);
  check(fs.existsSync(path.join(dlDir, '2026年第四季度报告.pdf')) && !fs.existsSync(path.join(dlDir, '季度报告.pdf')), '重命名已完成的任务：磁盘上的文件也一起改名');
  // 重名检查
  await js(`window.idw.rename('${doneId}', 'tool-setup.zip').then((r) => window.__ren = r)`);
  await sleep(300);
  const dup = await js(`window.__ren`);
  check(!dup.ok && /同名/.test(dup.error), `改成已有的文件名会被拦下：“${dup.error}”`);
  // 属性
  await js(`document.querySelector('#list tbody tr[data-id="${doneId}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 200 }))`);
  await sleep(200);
  await js(`document.querySelector('#ctx [data-act=props]').click()`);
  await sleep(500);
  const prop = await js(`({ open: document.getElementById('propDialog').open, name: document.getElementById('pName').textContent, size: document.getElementById('pSize').textContent, path: document.getElementById('pPath').textContent })`);
  check(prop.open && prop.name === '2026年第四季度报告.pdf' && prop.size === '60.0 MB', `右键“属性…”显示：${prop.name}，${prop.size}`);
  await shot(win, 'f-props.png');
  await js(`document.querySelector('[data-ptab=link]').click()`);
  await sleep(200);
  const url0 = await js(`document.getElementById('pUrl').value`);
  check(url0.includes('download?id=42'), `属性里能看到下载地址：${url0}`);
  await shot(win, 'f-props-link.png');
  // 修改地址并重新下载
  await js(`document.getElementById('pUrl').value = 'http://127.0.0.1:18998/download?id=43'`);
  await js(`document.getElementById('pRedownload').click()`);
  await sleep(400);
  const red = await js(`({ open: document.getElementById('redownDialog').open, del: document.getElementById('redDelRow').style.display !== 'none' })`);
  check(red.open && red.del, '属性里点“重新下载…”弹出确认，可选择删除旧文件');
  await js(`document.getElementById('redownForm').requestSubmit()`);
  await sleep(6000);
  const after = await js(`(async () => (await window.idw.details('${doneId}')))()`);
  check(after.url.endsWith('id=43') && after.state === 'done' && fs.existsSync(path.join(dlDir, '2026年第四季度报告.pdf')), `修改地址后重新下载完成（新地址 …${after.url.slice(-14)}，状态：${after.state}）`);

  // 4c. 浏览器交来的 .mp3 弹窗（旧设置里开着“直接开始”也会被关掉）
  await js(`window.idw.setSettings({ silentBrowserAdd: false })`);
  const abody = JSON.stringify({ urls: ['http://127.0.0.1:18998/files/song.mp3'], filename: '晴天.mp3', source: 'browser' });
  await new Promise((resolve) => { const rq = http.request({ host: '127.0.0.1', port: 6801, path: '/add', method: 'POST', headers: { Origin: 'chrome-extension://abc', 'Content-Type': 'application/json' } }, (r) => { r.resume(); r.on('end', resolve); }); rq.end(abody); });
  await sleep(1200);
  const adlg = await addState();
  check(adlg.open && adlg.name === '晴天' && adlg.ext === '.mp3', '浏览器交来的音频弹出新建窗口确认');
  addWin().close();
  await sleep(400);

  // 4c1. 图片：从浏览器扩展交来的（source=browser）也弹窗；只有自动接管（source=capture）的普通文件才直接开始
  const post = (o) => new Promise((resolve) => { const rq = http.request({ host: '127.0.0.1', port: 6801, path: '/add', method: 'POST', headers: { Origin: 'chrome-extension://abc', 'Content-Type': 'application/json' } }, (r) => { r.resume(); r.on('end', resolve); }); rq.end(JSON.stringify(o)); });
  await post({ urls: ['http://127.0.0.1:18998/files/cat.png'], filename: 'cat.png', source: 'capture' });
  await sleep(1200);
  const idlg = await addState();
  check(idlg.open && idlg.ext === '.png', '浏览器里下载图片弹出新建任务窗口');
  addWin().close();
  await sleep(400);
  const before = (await js(`window.idw.list()`)).length;
  await post({ urls: ['http://127.0.0.1:18998/files/silent-tiny.zip'], filename: 'silent-tiny.zip', source: 'capture' });
  await sleep(1200);
  const sAdd = await addState();
  check(sAdd.open && /silent-tiny\.zip$/.test(sAdd.urls), '浏览器里点下载普通文件（.zip，例如 GitHub“查看原始数据”）也弹出新建任务窗口');
  const noSilentOpt = await js(`!document.getElementById('sSilent')`);
  check(noSilentOpt, '设置里已经没有“直接开始、不弹窗”的选项');
  // 在新建窗口里点“开始下载”
  await addWin().webContents.executeJavaScript(`setTimeout(() => document.getElementById('addNow').click(), 50); true`).catch(() => {});
  await sleep(800);
  const afterList = await js(`window.idw.list()`);
  check(afterList.length === before + 1 && afterList.some((t) => t.filename === 'silent-tiny.zip'), '在新建窗口点“开始下载”后任务加入列表');
  // 4c2. 左边栏“静默下载”（和安卓 DM 一样）：打开后浏览器交来的普通文件直接开始下载，不弹窗；单个视频、音频还是弹窗起名；关掉恢复弹窗
  await js(`document.getElementById('silentDl').click()`);
  await sleep(400);
  const sdOn = await js(`(async () => (await window.idw.getSettings()).silentDownload)()`);
  const before2 = (await js(`window.idw.list()`)).length;
  await post({ urls: ['http://127.0.0.1:18998/files/tool-setup.zip'], filename: 'silent-tool.zip', source: 'browser' });
  await sleep(1500);
  const sdlg = await addState();
  const list2 = await js(`window.idw.list()`);
  check(sdOn === true && !sdlg.open && list2.length === before2 + 1 && list2.some((t) => t.filename === 'silent-tool.zip'), '左边栏打开“静默下载”：浏览器交来的普通文件直接开始，不弹新建窗口');
  // 静默下载开着：下载完成也不弹通知
  let sdDone = false;
  for (let k = 0; k < 40 && !sdDone; k++) { await sleep(250); sdDone = (await js(`window.idw.list()`)).some((t) => t.filename === 'silent-tool.zip' && t.state === 'done'); }
  const sdNote = (global.__idwNotes || []).filter((n) => n.includes('silent-tool.zip'));
  check(sdDone && sdNote.length === 0, `开着“静默下载”：开始和下载完成都不弹通知（完成了：${sdDone}，通知：${sdNote.length} 个）`);
  // DM-player 里连文件一起删掉的视频：告诉 DM，下载列表里对应的任务也去掉
  {
    const t0 = (await js(`window.idw.list()`)).find((t) => t.filename === 'silent-tool.zip');
    const forget = (body, hdr) => new Promise((resolve) => { const rq = http.request({ host: '127.0.0.1', port: 6801, path: '/forget', method: 'POST', headers: { 'Content-Type': 'application/json', ...hdr } }, (r) => { let d = ''; r.on('data', (c) => { d += c; }); r.on('end', () => resolve({ status: r.statusCode, body: d })); }); rq.end(JSON.stringify(body)); });
    const bad = await forget({ paths: [require('path').join(t0.dir, t0.filename)] }, { Origin: 'http://evil.example' });
    const ok = await forget({ paths: [require('path').join(t0.dir, t0.filename)] }, { 'X-IDW': '1' });
    await sleep(500);
    const gone = !(await js(`window.idw.list()`)).some((t) => t.filename === 'silent-tool.zip');
    check(bad.status === 403 && ok.status === 200 && JSON.parse(ok.body).removed === 1 && gone, `DM-player 连文件删掉视频后告诉 DM：下载列表里的任务也去掉了（网页发来的请求不认：${bad.status}）`);
  }
  const beforeV = (await js(`window.idw.list()`)).length;
  await post({ urls: ['http://127.0.0.1:18998/files/v.mp4'], filename: '静默测试剧.mp4', source: 'video', referrer: 'http://x/' });
  await sleep(1500);
  const sdlg2 = await addState();
  const list3 = await js(`window.idw.list()`);
  check(sdlg2.open && list3.length === beforeV && /静默测试剧-第1集/.test(sdlg2.name || ''), `开着“静默下载”，单个网页视频还是弹出新建窗口起名（名字“${sdlg2.name}”）`);
  const epUi = await ajs(`(() => { const s = document.getElementById('addEp'); const shown = !s.hidden; s.value = 'none'; s.dispatchEvent(new Event('change')); const a = document.getElementById('addName').value; s.value = 'ep'; s.dispatchEvent(new Event('change')); return { shown, none: a, ep: document.getElementById('addName').value }; })()`);
  check(epUi.shown && epUi.none === '静默测试剧' && epUi.ep === '静默测试剧-第1集', `新建窗口名字后面有“第N集 / 无”：选“无”是“${epUi.none}”，选“第N集”是“${epUi.ep}”`);
  const epW = await ajs(`(() => { const n = document.getElementById('addName').getBoundingClientRect(), e = document.getElementById('addEp').getBoundingClientRect(); return { name: Math.round(n.width), ep: Math.round(e.width), over: document.documentElement.scrollWidth > window.innerWidth + 1 }; })()`);
  check(epW.name > 200 && epW.ep < 160 && !epW.over, `“第N集”下拉框不把名字框挤没、窗口没有横向滚动条（名字框 ${epW.name}，下拉框 ${epW.ep}，横向滚动 ${epW.over}）`);
  await ajs(`document.getElementById('addCancel').click()`); // 只看弹不弹窗，不加进列表（后面换语言的检查会把中文文件名当成没翻译）
  await sleep(500);
  await js(`document.getElementById('silentDl').click()`);
  await sleep(400);
  check((await js(`(async () => (await window.idw.getSettings()).silentDownload)()`)) === false, '关掉“静默下载”：恢复弹窗确认');

  // 4c1b. 清除已完成：询问是否删除文件
  bringMain();
  for (let i = 0; i < 30 && !(await js(`window.idw.list()`)).some((t) => t.filename === 'silent-tiny.zip' && t.state === 'done'); i++) await sleep(300);
  const doneTask = (await js(`window.idw.list()`)).find((t) => t.filename === 'silent-tiny.zip' && t.state === 'done');
  const sp = path.join(dlDir, 'silent-tiny.zip');
  await js(`document.getElementById('btnClear').click()`);
  await sleep(300);
  const cdlg = await js(`({ open: document.getElementById('deleteDialog').open, title: document.querySelector('#deleteDialog h2').textContent, text: document.getElementById('delText').textContent })`);
  check(cdlg.open && /清除已完成/.test(cdlg.title), `点“清除已完成”先弹出确认：“${cdlg.text}”，可选“只从列表清除”或“连文件一起删除”`);
  await js(`document.getElementById('delList').click()`);
  await sleep(600);
  const leftDone = (await js(`window.idw.list()`)).filter((t) => t.state === 'done').map((t) => t.filename);
  if (!(doneTask && fs.existsSync(sp) && !leftDone.length)) console.log('DEBUG', !!doneTask, sp, fs.existsSync(sp), leftDone, doneTask && doneTask.dir);
  check(!!doneTask && fs.existsSync(sp) && !leftDone.length, '点“只从列表清除”：只清除列表记录，文件保留在磁盘上');

  // 4c1b2. 选中任务按 D 键删除
  await js(`window.idw.add([{ url: 'http://127.0.0.1:18998/files/press-d.zip' }])`);
  await sleep(800);
  await js(`(() => { const row = [...document.querySelectorAll('#list tbody tr')].find((r) => r.textContent.includes('press-d.zip')); row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); row.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 })); row.click(); })()`);
  await sleep(200);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'D' });
  win.webContents.sendInputEvent({ type: 'char', keyCode: 'd' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'D' });
  await sleep(400);
  const dDel = await js(`({ open: document.getElementById('deleteDialog').open, text: document.getElementById('delText').textContent, key: document.querySelector('#ctx [data-act=delete] .key').textContent })`);
  check(dDel.open && /已删除/.test(dDel.text) && dDel.key === 'Delete / D', `选中任务按 D 键也能删除（右键菜单显示“${dDel.key}”）`);
  await js(`document.getElementById('delList').click()`);
  await sleep(500);

  // 4c1b3. 扩展转交复制的内容（DM 刚被唤起时）
  await new Promise((resolve) => { const rq = http.request({ host: '127.0.0.1', port: 6801, path: '/clip', method: 'POST', headers: { Origin: 'chrome-extension://abc', 'Content-Type': 'application/json' } }, (r) => { r.resume(); r.on('end', resolve); }); rq.end(JSON.stringify({ text: 'http://127.0.0.1:18998/files/copied-before-start.7z' })); });
  await sleep(1500);
  const cl = await addState();
  check(cl.open && cl.urls.endsWith('copied-before-start.7z'), 'DM 被扩展唤起后，之前复制的下载地址弹出新建任务窗口');
  if (addWin()) addWin().close();
  await sleep(400);

  // 4c1d. 主界面 → 关于 DM
  await js(`document.getElementById('btnAbout').click()`);
  await sleep(300);
  const ab = await js(`({ ver: document.getElementById('aboutVer').textContent, items: [...document.querySelectorAll('[data-about]')].map((b) => b.textContent.replace('›', '').trim()) })`);
  check(/^v\d/.test(ab.ver) && ab.items.join('、') === '版本更新内容、用户协议、隐私政策、侵权投诉指引、客服中心' && await js(`document.getElementById('aboutDialog').open`), `主界面工具栏的“关于”打开“关于 DM”：当前版本 ${ab.ver}，${ab.items.join('、')}`);
  await shot(win, 'ui-about.png');
  await js(`document.querySelector('[data-about=privacy]').click()`);
  await sleep(1500);
  const lw = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('legal.html'));
  const lt = lw ? await lw.webContents.executeJavaScript(`({ h: [...document.querySelectorAll('h1')].map((x) => x.textContent), hash: location.hash, ver: document.body.innerText.includes('{{VERSION}}') })`) : null;
  check(lt && lt.h.join('、') === '用户协议、隐私政策、侵权投诉指引、客服中心' && lt.hash === '#privacy' && !lt.ver, '点“隐私政策”打开说明页并跳到对应章节，版本号已填好');
  if (lw) { await shot(lw, 'ui-legal.png'); lw.close(); }
  await js(`document.getElementById('aboutDialog').close()`);
  // 设置里不再有“帮助”（帮助在标题栏“关于”前面）
  await js(`document.getElementById('btnSettings').click()`);
  await sleep(300);
  const tabsNow = await js(`[...document.querySelectorAll('#settingsDialog .tab')].map((b) => b.textContent.trim())`);
  check(!tabsNow.includes('帮助') && !(await js(`!!document.querySelector('[data-help]')`)), `设置里不再有“帮助”（现在的分页：${tabsNow.join('、')}）`);
  await js(`document.getElementById('settingsDialog').close()`);

  // 4c1e. 关于 DM → 检查更新（从 GitHub 读取）
  await js(`document.getElementById('btnAbout').click()`);
  await sleep(300);
  await js(`document.getElementById('btnCheckUpdate').click()`);
  await sleep(2500);
  const ud2 = await js(`({ open: document.getElementById('updateDialog').open, title: document.getElementById('updTitle').textContent, vers: [...document.querySelectorAll('#updNotes h3')].map((x) => x.textContent), items: document.querySelectorAll('#updNotes li').length })`);
  check(ud2.open && ud2.title === '发现新版本 v99.1.0' && ud2.vers.length === 2 && ud2.items === 3, `检查更新：发现新版本，列出比当前新的 ${ud2.vers.length} 个版本的更新内容（${ud2.vers.join('、')}）`);
  await shot(win, 'ui-update.png');
  await js(`document.getElementById('updateDialog').close()`);
  await js(`document.getElementById('aboutDialog').close()`);
  await sleep(300);

  // 4c1e2. 打开软件时发现新版本：强制更新（不能关闭），下载新版安装包后自动打开安装程序
  await global.__startupUpdateCheck();
  await sleep(800);
  const fu = await js(`({ open: document.getElementById('updateDialog').open, title: document.getElementById('updTitle').textContent, later: document.getElementById('updLater').hidden })`);
  await js(`document.getElementById('updateDialog').dispatchEvent(new Event('cancel', { cancelable: true }))`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await sleep(300);
  const stillOpen = await js(`document.getElementById('updateDialog').open`);
  check(fu.open && /需要更新到新版本 v99\.1\.0/.test(fu.title) && fu.later && stillOpen, `打开软件时发现新版本：弹出“${fu.title}”，没有“以后再说”，按 Esc 也关不掉`);
  await shot(win, 'ui-force-update.png');
  await js(`document.getElementById('updGet').click()`);
  for (let i = 0; i < 40 && !global.__installerOpened; i++) await sleep(250);
  const um = await js(`document.getElementById('updMsg').textContent`);
  check(/DM-update[\\/]DM-Setup-99\.1\.0\.exe$/.test(global.__installerOpened || '') && /正在打开安装程序/.test(um), `点“立即更新”：在 DM 里下载新版安装包，下完自动打开安装程序（“${um.slice(0, 16)}…”）`);
  await js(`document.getElementById('updateDialog').close()`).catch(() => {});

  // 4c1f. 完成后关机
  const sNone = await js(`window.idw.shutdownSet(true)`);
  await js(`document.getElementById('btnShutdown').click()`);
  await sleep(300);
  const tst = await js(`(document.getElementById('toast') || {}).textContent || ''`);
  check(!sNone.ok && /没有正在下载/.test(sNone.error) && /没有正在下载/.test(tst), '没有正在下载的任务时不能打开“完成后关机”（底部提示，不会卡住界面）');
  await js(`window.idw.add([{ url: 'http://127.0.0.1:18998/files/night-1.bin' }, { url: 'http://127.0.0.1:18998/files/night-2.bin' }])`);
  await sleep(150);
  await js(`document.getElementById('btnShutdown').click()`);
  await sleep(300);
  const sOn = await js(`({ on: document.getElementById('btnShutdown').classList.contains('on'), t: document.getElementById('btnShutdown').textContent.trim() })`);
  check(sOn.on && /开/.test(sOn.t), `工具栏点“完成后关机”：按钮变红显示“${sOn.t}”`);
  let cw = null;
  for (let i = 0; i < 40 && !cw; i++) { await sleep(250); cw = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('shutdown.html')); }
  check(!!cw && cw.isAlwaysOnTop(), '任务全部下完后弹出关机倒计时窗口（在最前面）');
  if (cw) await shot(cw, 'ui-shutdown.png');
  for (let i = 0; i < 20 && !global.__shutdownCalled; i++) await sleep(250);
  check(global.__shutdownCalled === true, '倒计时结束自动关机');
  global.__shutdownCalled = false;
  // 暂停任务时不关机
  await js(`window.idw.add([{ url: 'http://127.0.0.1:18998/files/big-pause.mkv' }])`);
  await sleep(600);
  await js(`window.idw.shutdownSet(true)`);
  const bigId = (await js(`window.idw.list()`)).find((t) => t.url.endsWith('big-pause.mkv')).id;
  await js(`window.idw.pause(['${bigId}'])`);
  await sleep(1200);
  const sAfter = await js(`window.idw.shutdownGet()`);
  check(!sAfter.armed && !global.__shutdownCalled && !BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().includes('shutdown.html')), '手动暂停了任务：不关机，“完成后关机”自动关闭');
  await js(`window.idw.remove(['${bigId}'], true)`);
  // 设置里勾选“下载全部完成后自动关闭电脑”：不用点按钮，有下载就自动打开，下完自动关机
  await js(`document.getElementById('btnSettings').click()`);
  await sleep(300);
  await js(`document.getElementById('sShutdownAlways').click(); document.querySelector('#settingsForm button[type=submit]').click()`);
  await sleep(500);
  global.__shutdownCalled = false;
  await js(`window.idw.add([{ url: 'http://127.0.0.1:18998/files/night-3.bin' }])`);
  await sleep(500);
  const autoOn = await js(`document.getElementById('btnShutdown').classList.contains('on')`);
  for (let i = 0; i < 40 && !global.__shutdownCalled; i++) await sleep(250);
  check(autoOn && global.__shutdownCalled === true, '设置里勾选“下载全部完成后自动关闭电脑”：开始下载时自动打开，下完倒计时后关机');
  await js(`window.idw.setSettings({ shutdownAlways: false })`);

  // 4c1c. 卸载 DM：设置里的“卸载 DM…”
  const pingExt = () => new Promise((resolve) => { const rq = http.request({ host: '127.0.0.1', port: 6801, path: '/ping?v=1.8.0', headers: { Origin: 'chrome-extension://abc', 'User-Agent': 'Mozilla/5.0 Chrome/158' } }, (r) => { let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => resolve(JSON.parse(b))); }); rq.end(); });
  const p0 = await pingExt();
  await js(`document.getElementById('btnSettings').click()`);
  await sleep(300);
  await js(`document.querySelector('#settingsDialog .tab[data-tab=uninstall]').click()`);
  await sleep(200);
  const upane = await js(`(() => { const b = document.getElementById('sUninstall'); const r = b.getBoundingClientRect(); return { vis: r.width > 0 && r.height > 0, tab: document.querySelector('#settingsDialog .tab[data-tab=uninstall]').textContent }; })()`);
  check(upane.vis && upane.tab === '卸载', '设置里单独有“卸载”一栏，里面有“卸载 DM…”按钮');
  await shot(win, 'ui-settings-uninstall.png');
  await js(`document.getElementById('sUninstall').click()`);
  await sleep(500);
  const ud = await js(`({ open: document.getElementById('uninstallDialog').open, ext: document.getElementById('uExt').checked, purge: document.getElementById('uPurge').checked, note: document.getElementById('uExtNote').textContent })`);
  check(ud.open && ud.ext && !ud.purge && /Chrome/.test(ud.note), `设置里点“卸载 DM…”弹出卸载窗口：默认移除浏览器扩展（${ud.note}）、保留任务记录`);
  await shot(win, 'ui-uninstall.png');
  await js(`document.getElementById('uOk').click()`);
  await sleep(1500);
  const waiting = await js(`document.getElementById('uStatus').textContent`);
  const p1 = await pingExt();
  await sleep(2000);
  const ur = await js(`window.__uninstallResult`);
  check(!p0.bye && p1.bye && /通知 Chrome/.test(waiting) && ur && ur.test.acked.includes('Chrome') && ur.test.args.join(' ') === '/KEEP /APP' && /Uninstall DM\.exe$|^$/.test(ur.test.exe),
    `点“卸载”：先通知扩展自行移除（“${waiting.slice(0, 26)}…”），扩展确认后启动卸载程序（参数 ${ur && ur.test.args.join(' ')}）`);
  await js(`document.getElementById('uninstallDialog').close()`);

  // 4c2. 设置里用鼠标滚轮调数字
  bringMain();
  await js(`document.getElementById('btnSettings').click()`);
  await sleep(300);
  const tb = await js(`(() => { const r = document.getElementById('sThreads').getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2), v: document.getElementById('sThreads').value }; })()`);
  const lb = await js(`(() => { const r = document.getElementById('sLimit').getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) }; })()`);
  win.webContents.sendInputEvent({ type: 'mouseMove', x: tb.x, y: tb.y });
  for (let i = 0; i < 3; i++) { win.webContents.sendInputEvent({ type: 'mouseWheel', x: tb.x, y: tb.y, deltaX: 0, deltaY: 120, canScroll: true }); await sleep(80); }
  win.webContents.sendInputEvent({ type: 'mouseMove', x: lb.x, y: lb.y });
  for (let i = 0; i < 4; i++) { win.webContents.sendInputEvent({ type: 'mouseWheel', x: lb.x, y: lb.y, deltaX: 0, deltaY: 120, canScroll: true }); await sleep(80); }
  await sleep(200);
  const after2 = await js(`({ t: document.getElementById('sThreads').value, l: document.getElementById('sLimit').value })`);
  check(Number(after2.t) === Number(tb.v) + 3 && Number(after2.l) === 1024, `鼠标停在数字框上滚动滚轮：线程数 ${tb.v} → ${after2.t}，限速 空 → ${after2.l} KB/s（每格 256）`);
  await js(`document.getElementById('settingsDialog').close()`);

  // 4d. 设置里允许修改扩展名后，新建窗口里扩展名可以改
  await js(`window.idw.setSettings({ allowExtChange: true })`);
  clipboard.writeText('http://127.0.0.1:18998/files/report-final.docx');
  await sleep(2000);
  const free = await addState();
  check(free.open && free.name === 'report-final.docx' && free.ext === '', `设置“允许修改扩展名”后：文件名整个可改（“${free.name}”）`);
  addWin().close();
  await js(`window.idw.setSettings({ allowExtChange: false })`);
  await sleep(300);

  // 5. 关闭主窗口 → 悬浮窗还在，显示速度
  // 界面风格：设置 → 常规 → 清新
  await js(`openSettings(); document.getElementById('sTheme').value = 'soft'; document.getElementById('settingsForm').requestSubmit()`);
  await sleep(600);
  const th = await js(`({ on: document.body.classList.contains('theme-soft'), saved: settings.theme, bg: getComputedStyle(document.body).getPropertyValue('--bg').trim() })`);
  check(th.on && th.saved === 'soft' && th.bg === '#e2ebe8', `设置 → 常规 → 界面风格选“清新”：整个界面换成灰绿色并记住（${th.bg}）`);
  await shot(win, 'u-theme-soft.png');
  await js(`openSettings()`);
  await sleep(300);
  await shot(win, 'u-theme-soft-settings.png');
  await js(`document.getElementById('sTheme').value = 'classic'; document.getElementById('settingsForm').requestSubmit()`);
  await sleep(400);
  check(!(await js(`document.body.classList.contains('theme-soft')`)), '改回“经典”风格');

  await js(`window.idw.add([{ url: 'http://127.0.0.1:18998/files/big-movie.mkv' }])`);
  await sleep(2500);
  win.close();
  await sleep(2000);
  const fw = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'DM 悬浮窗');
  check(!!fw && fw.isVisible() && !win.isVisible(), '关闭主窗口后悬浮窗仍然显示');
  const txt = await fw.webContents.executeJavaScript(`document.getElementById('speed').textContent + ' | ' + document.getElementById('sub').textContent`);
  check(/↓/.test(txt), `悬浮窗显示实时速度：${txt}`);
  await shot(fw, 'f-float.png');
  // 双击悬浮窗回到主界面
  await fw.webContents.executeJavaScript(`document.getElementById('ball').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await sleep(800);
  check(win.isVisible() && fw.isVisible(), '双击悬浮窗打开主界面（“一直显示”模式下悬浮窗保留）');
  // 不下载时收缩成小图标，鼠标移上去展开
  await js(`window.idw.pauseAll()`);
  for (let i = 0; i < 20 && fw.getBounds().width > 60; i++) await sleep(300);
  const miniW = fw.getBounds().width;
  await fw.webContents.executeJavaScript(`document.getElementById('ball').dispatchEvent(new MouseEvent('mouseenter'))`);
  await sleep(500);
  const fullW = fw.getBounds().width;
  check(miniW === 56 && fullW === 196, `悬浮窗：不下载时收缩成小图标（宽 ${miniW}），鼠标移上去展开（宽 ${fullW}）`);
  await fw.webContents.executeJavaScript(`document.getElementById('ball').dispatchEvent(new MouseEvent('mouseleave'))`);
  await sleep(1200);
  await shot(fw, 'f-float-mini.png');
  // 再关掉 DM 主窗口：悬浮窗重新摆放后仍是小圆图标（以前变成展开宽度的扁椭圆）
  win.close();
  await sleep(1800);
  const fAfter = { w: fw.getBounds().width, h: fw.getBounds().height, mini: await fw.webContents.executeJavaScript(`document.getElementById('ball').classList.contains('mini')`) };
  check(fw.isVisible() && fAfter.mini && fAfter.w === 56 && fAfter.h === 56, `关掉 DM 后悬浮窗还是小圆图标（${fAfter.w}×${fAfter.h}），不会变成扁椭圆`);
  await shot(fw, 'f-float-after-close.png');

  // 标题栏：“关于”在最小化按钮左边（和 DM-player 一样）
  win.show();
  await sleep(500);
  const tbAb = await js(`(() => { const b = document.getElementById('btnAbout'); const r = b.getBoundingClientRect(); const o = navigator.windowControlsOverlay && navigator.windowControlsOverlay.getTitlebarAreaRect(); const ctrl = o && o.width ? Math.round(o.x + o.width) : innerWidth - 140; return { gap: Math.round(ctrl - r.right), inTitle: !!b.closest('#titlebar'), inToolbar: !!b.closest('.toolbar'), text: b.textContent.trim() }; })()`);
  check(tbAb.inTitle && !tbAb.inToolbar && tbAb.text === '关于' && tbAb.gap >= 0 && tbAb.gap <= 12, `“关于”在标题栏右边、紧挨着最小化按钮左边（离窗口按钮 ${tbAb.gap} 像素）`);

  await js(`document.getElementById('btnShare').click()`);
  await sleep(400);
  const shareT = require('electron').clipboard.readText();
  check(/Download Manager/.test(shareT) && /github\.com\/serven918\/download-manager\/tree\/main\/release/.test(shareT), `关于 → 分享软件：复制了介绍和下载地址（${shareT.split('\n').pop()}）`);

  // 已删除：删除的任务放进“已删除”，可以重新下载；在这里再删就永久删除
  // 在“全部任务”里选中一个已完成的，点“删除”并勾上“同时删除已下载完成的文件”
  await js(`document.querySelector('[data-filter=all]').click()`);
  await sleep(200);
  const lst = await js(`window.idw.list()`);
  const victim = lst.find((t) => t.state === 'done' && fs.existsSync(path.join(t.dir, t.filename)));
  const vFile = path.join(victim.dir, victim.filename);
  const hadFile = fs.existsSync(vFile);
  await js(`(() => { const tr = document.querySelector('#list tbody tr[data-id="${victim.id}"]'); tr.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); })()`);
  await sleep(200);
  await js(`document.getElementById('btnDelete').click()`);
  await sleep(300);
  await js(`document.getElementById('delOk').click()`);
  await sleep(800);
  check(hadFile && !fs.existsSync(vFile), `在“全部任务”里点“连文件一起删除”：文件 ${victim.filename} 已删掉`);
  await js(`document.querySelector('[data-filter=trash]').click()`);
  await sleep(300);
  const tv = await js(`({ rows: [...document.querySelectorAll('#list tbody tr')].map(r => r.querySelector('.nm').textContent), cnt: document.getElementById('cnt-trash').textContent, start: document.querySelector('#btnStart span').textContent, del: document.querySelector('#btnDelete span').textContent, clear: document.querySelector('#btnClear span').textContent, pauseHidden: document.getElementById('btnPause').style.display === 'none', dateTh: document.getElementById('thDate').textContent, pct: document.querySelector('#list tbody tr .bar em')?.textContent, st: document.querySelector('#list tbody tr .st')?.textContent })`);
  check(tv.rows.includes(victim.filename) && Number(tv.cnt) >= 1 && tv.start === '重新下载' && tv.del === '永久删除' && tv.clear === '清空已删除' && tv.pauseHidden && tv.st === '已删除' && tv.dateTh === '删除时间' && tv.pct === '',
    `左边“已删除”：删掉的“${victim.filename}”在里面；工具栏变成“${tv.start} / ${tv.del} / ${tv.clear}”`);
  await shot(win, 'm-trash.png');
  await js(`(() => { const tr = [...document.querySelectorAll('#list tbody tr')].find(r => r.querySelector('.nm').textContent === ${JSON.stringify(victim.filename)}); tr.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); tr.dispatchEvent(new MouseEvent('click', { bubbles: true })); })()`);
  await sleep(200);
  await js(`document.getElementById('btnStart').click()`);
  await sleep(800);
  const afterRestore = await js(`({ inList: (window.__tasksNow = null, true), trash: document.getElementById('cnt-trash').textContent })`);
  const lst2 = await js(`window.idw.list()`);
  check(lst2.some((t) => t.url === victim.url && t.state !== 'deleted') && Number(afterRestore.trash) === Number(tv.cnt) - 1, `选中后点“重新下载”：回到任务列表重新下载，“已删除”少了一个（${tv.cnt} → ${afterRestore.trash}）`);
  // 再删一次，然后在“已删除”里永久删除
  const again = lst2.find((t) => t.url === victim.url);
  await js(`window.idw.remove([${JSON.stringify(again.id)}], false)`);
  await sleep(500);
  const n1 = Number(await js(`document.getElementById('cnt-trash').textContent`));
  await js(`(() => { const tr = [...document.querySelectorAll('#list tbody tr')][0]; tr.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); tr.dispatchEvent(new MouseEvent('click', { bubbles: true })); })()`);
  await sleep(200);
  await js(`document.getElementById('btnDelete').click()`);
  await sleep(300);
  const purgeDlg = await js(`({ title: document.querySelector('#deleteDialog h2').textContent, filesHidden: getComputedStyle(document.getElementById('delList')).display === 'none' })`);
  await js(`document.getElementById('delOk').click()`);
  await sleep(500);
  const n2 = Number(await js(`document.getElementById('cnt-trash').textContent`));
  check(purgeDlg.title === '永久删除' && purgeDlg.filesHidden && n2 === n1 - 1, `在“已删除”里删除：弹出“${purgeDlg.title}”确认，删除后数量 ${n1} → ${n2}`);
  await js(`document.querySelector('[data-filter=all]').click()`);
  await sleep(200);

  // 一次交来一批（DM-player 的“全部交给 DM”）：按顺序全部加进列表，文件名照用
  const before3 = (await js(`window.idw.list()`)).length;
  await new Promise((resolve) => { const rq = http.request({ host: '127.0.0.1', port: 6801, path: '/add', method: 'POST', headers: { 'X-IDW': '1', 'Content-Type': 'application/json' } }, (r) => { r.resume(); r.on('end', resolve); });
    rq.end(JSON.stringify({ items: [1, 2, 3].map((i) => ({ url: `http://127.0.0.1:18998/files/batch-${i}.bin`, filename: `DM${i}.bin` })), referrer: 'http://example.com/', source: 'video' })); });
  await sleep(800);
  const after3 = await js(`window.idw.list()`);
  const added3 = after3.slice(0, after3.length - before3).reverse().map((t) => t.filename);
  check(JSON.stringify(added3) === JSON.stringify(['DM1.bin', 'DM2.bin', 'DM3.bin']), `一次交来 3 个（全部交给 DM）：按顺序全部加进列表，文件名 ${added3.join('、')}`);

  // DM-player 全集下载交来的一集（名字已经定好）：直接加进列表，不弹“新建下载”
  const before4 = (await js(`window.idw.list()`)).length;
  const newDlg0 = BrowserWindow.getAllWindows().length;
  await new Promise((resolve) => { const rq = http.request({ host: '127.0.0.1', port: 6801, path: '/add', method: 'POST', headers: { 'X-IDW': '1', 'Content-Type': 'application/json' } }, (r) => { r.resume(); r.on('end', resolve); });
    rq.end(JSON.stringify({ urls: ['http://127.0.0.1:18998/files/ep-7.mp4'], filename: 'series-ep7.mp4', referrer: 'http://example.com/', kind: 'file', source: 'video', named: true })); });
  await sleep(800);
  const after4 = await js(`window.idw.list()`);
  const dlgOpen = await js(`!!(document.getElementById('newDialog') && document.getElementById('newDialog').open)`).catch(() => false);
  check(after4.length === before4 + 1 && after4.some((t) => t.filename === 'series-ep7.mp4') && !dlgOpen && BrowserWindow.getAllWindows().length <= newDlg0, `全集下载交来的一集：直接加进列表（${after4.length - before4} 个，${JSON.stringify(after4.slice(0, 2).map((t) => t.filename))}，窗口 ${newDlg0}→${BrowserWindow.getAllWindows().length}），不弹“新建下载”`);

  // 标题栏“帮助”在“关于”前面
  const hlp = await js(`(() => { const h = document.getElementById('btnHelp'), a = document.getElementById('btnAbout'); return { inTitle: !!h && !!h.closest('#titlebar'), before: !!h && h.getBoundingClientRect().right <= a.getBoundingClientRect().left + 1, text: h && h.textContent.trim() }; })()`);
  const wins0 = BrowserWindow.getAllWindows().length;
  await js(`document.getElementById('btnHelp').click()`);
  await sleep(1200);
  const helpWin = BrowserWindow.getAllWindows().find((w) => /使用说明/.test(w.getTitle()));
  check(hlp.inTitle && hlp.before && hlp.text === '帮助' && !!helpWin, `标题栏“帮助”在“关于”前面，点了打开“${helpWin && helpWin.getTitle()}”`);
  if (helpWin && BrowserWindow.getAllWindows().length > wins0) helpWin.close();
  // 标题栏“我的软件”在“帮助”前面；关于：开发者在版本号后面，右上角 ✕ 关闭
  const tbOrder = await js(`(() => { const a = document.getElementById('btnApps'), h = document.getElementById('btnHelp'); return a.getBoundingClientRect().right <= h.getBoundingClientRect().left + 1; })()`);
  await js(`document.getElementById('btnApps').click()`);
  await sleep(300);
  const apps = await js(`({ open: document.getElementById('appsDialog').open, names: [...document.querySelectorAll('#appsDialog .app-card b')].map(x => x.textContent), dl: document.querySelectorAll('#appsDialog [data-dl]').length })`);
  await shot(win, 'm-apps.png');
  await js(`document.querySelector('#appsDialog .x-close').click()`);
  await sleep(200);
  const appsClosed = !(await js(`document.getElementById('appsDialog').open`));
  check(tbOrder && apps.open && apps.names.length === 3 && apps.dl === 3 && appsClosed, `标题栏“我的软件”在“帮助”前面：${apps.names.join('、')}，每个都有“下载”，右上角 ✕ 关闭`);
  await js(`document.getElementById('btnAbout').click()`);
  await sleep(300);
  const abDev = await js(`({ dev: document.querySelector('#aboutDialog .ver-line .dev')?.textContent, x: !!document.querySelector('#aboutDialog .x-close'), bottomClose: [...document.querySelectorAll('#aboutDialog .actions button')].some(b => b.textContent === '关闭'), devRow: [...document.querySelectorAll('#aboutDialog .about-row .grow')].some(g => g.firstChild && g.firstChild.textContent.trim() === '开发者'), apps: document.querySelectorAll('#aboutDialog .app-card').length })`);
  await shot(win, 'm-about2.png');
  await js(`document.querySelector('#aboutDialog .x-close').click()`);
  await sleep(200);
  check(abDev.dev === '开发者 serven918' && abDev.x && !abDev.bottomClose && !abDev.devRow && abDev.apps === 0 && !(await js(`document.getElementById('aboutDialog').open`)), `关于：“${abDev.dev}”写在版本号后面，右上角 ✕ 关闭（“我的软件”已挪到标题栏）`);
  // 下载好的视频、音频交给 DM-player 播放列表
  const fdm = path.join(process.env.DM_PLAYER_DATA, 'from-dm.json');
  const fdmList = fs.existsSync(fdm) ? JSON.parse(fs.readFileSync(fdm, 'utf8')) : [];
  check(fdmList.length >= 1 && fdmList.every((x) => /\.(mp4|mkv|ts|mp3|m4a|flac|webm)$/i.test(x.name)) && fdmList.some((x) => fs.existsSync(x.path)), `DM 下载好的视频、音频交给 DM-player 播放列表：${fdmList.map((x) => x.name).slice(0, 3).join('、')}（只交视频、音频）`);
  // 已完成任务的文件在电脑上被删掉了：自动放进“已删除”
  const lstM = await js(`window.idw.list()`);
  const vm = lstM.find((t) => t.state === 'done' && fs.existsSync(path.join(t.dir, t.filename)));
  fs.unlinkSync(path.join(vm.dir, vm.filename));
  let movedM = false;
  for (let i = 0; i < 15 && !movedM; i++) { await sleep(400); movedM = !(await js(`window.idw.list()`)).some((t) => t.id === vm.id) && (await js(`window.idw.trashList()`)).some((t) => t.id === vm.id); }
  check(movedM, `已完成任务的文件“${vm.filename}”在电脑上被删掉后：任务自动放进“已删除”`);

  // 开机启动开关
  const asBox = await js(`(() => { const b = document.getElementById('sAutoStart'); return { has: !!b, checked: b && b.checked, label: b && b.parentElement.textContent.trim() }; })()`);
  await js(`window.idw.setSettings({ autoStart: true })`);
  await sleep(300);
  const asOn = global.__autoStart;
  await js(`window.idw.setSettings({ autoStart: false })`);
  await sleep(300);
  check(asBox.has && asBox.checked === false && asOn === true && global.__autoStart === false, `设置里有“${asBox.label.slice(0, 12)}…”开关（默认关）；打开 / 关闭会写入 / 移除系统开机启动项`);
  // 关于：和 DM-player 一样的样式；分享是最显眼的大按钮，点了提示显示在最上面，不被“关于”挡住
  await js(`document.getElementById('btnAbout').click()`);
  await sleep(400);
  const abx = await js(`(() => { const d = document.getElementById('aboutDialog'), b = document.getElementById('btnShare'), rows = d.querySelector('.about-rows'); return { open: d.open, top: !!d.querySelector('.about-top img') && /^v\\d/.test(document.getElementById('aboutVer').textContent), shareFirst: b.getBoundingClientRect().bottom <= rows.getBoundingClientRect().top + 1, big: b.classList.contains('share-big') }; })()`);
  await js(`document.getElementById('btnShare').click()`);
  await sleep(500);
  const abTst = await js(`(() => { const t = document.getElementById('toast'), r = t.getBoundingClientRect(); return { text: t.textContent, y: Math.round(r.top), top: t.matches(':popover-open'), show: t.classList.contains('show') }; })()`);
  check(abx.open && abx.top && abx.shareFirst && abx.big && abTst.top && abTst.show && abTst.y < 120 && /已复制/.test(abTst.text), `关于：和 DM-player 一样居中显示图标和版本，分享是最上面的大按钮；点了提示“${abTst.text}”显示在最上面（离顶部 ${abTst.y} 像素），盖在“关于”上面`);
  await shot(win, 'm-about.png');
  await js(`document.getElementById('aboutDialog').close()`);
  // 导出日志
  const logF = await js(`window.idw.exportLog()`);
  const logT = fs.existsSync(logF) ? fs.readFileSync(logF, 'utf8') : '';
  check(/DM 启动：v/.test(logT) && /开始下载 \[/.test(logT) && /== 现在的任务 ==/.test(logT), `关于 → 导出日志：保存到 ${logF}（含启动、下载记录、当前任务）`);
  // 语言：设置 → 常规 → 语言，换成英文 / 韩文，界面马上换过来；剩下没翻译的中文列出来
  const leftZh = `(() => { const out = new Set(); const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const p = n.parentNode; if (p.closest('script,style,[data-no-tr],#list,#detail .dv')) continue; if (/[\u4e00-\u9fff]/.test(n.nodeValue)) out.add(n.nodeValue.trim()); } document.querySelectorAll('[title],[placeholder]').forEach(e => { for (const a of ['title','placeholder']) { const v = e.getAttribute(a); if (v && /[\u4e00-\u9fff]/.test(v)) out.add(v); } }); return [...out]; })()`;
  for (const [lng, want] of [['en', 'All tasks'], ['ko', '전체 작업']]) {
    await js(`openSettings(); document.getElementById('sLang').value = '${lng}'; document.getElementById('settingsForm').requestSubmit()`);
    await sleep(2500);
    const lg = await js(`({ lang: document.documentElement.lang, all: document.querySelector('[data-filter=all]').textContent, newBtn: document.getElementById('btnAdd').textContent.trim(), left: ${leftZh} })`);
    await shot(win, `lang-${lng}.png`);
    await js(`openSettings()`);
    await sleep(300);
    await shot(win, `lang-${lng}-settings.png`);
    await js(`document.getElementById('settingsDialog').close()`);
    if (lg.left.length) console.log(`  ${lng} 没翻译的：`, JSON.stringify(lg.left));
    check(lg.lang === lng && lg.all.includes(want) && !/[\u4e00-\u9fff]/.test(lg.newBtn) && lg.left.length === 0, `设置 → 语言选 ${lng}：界面马上换成${lng === 'en' ? '英文' : '韩文'}（“${lg.all.trim()}”“${lg.newBtn}”），没有剩下的中文`);
  }
  await js(`openSettings(); document.getElementById('sLang').value = 'auto'; document.getElementById('settingsForm').requestSubmit()`);
  await sleep(2500);
  const lgBack = await js(`document.querySelector('[data-filter=all]').textContent`);
  check(/全部任务/.test(lgBack), '语言改回“自动”：中文系统显示中文');

  console.log(results.every(Boolean) ? '全部通过' : '有失败');
  app.exit(results.every(Boolean) ? 0 : 1);
});
