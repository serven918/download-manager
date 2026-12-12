'use strict';
// DM-player 界面和功能测试（在虚拟显示器里运行真实的 DM-player）
// 运行：SHOT_DIR=/tmp/shots MEDIA_DIR=/tmp/dmpm xvfb-run -a npx electron --no-sandbox test/player-test.js
const { app } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const out = process.env.SHOT_DIR || os.tmpdir();
const media = process.env.MEDIA_DIR;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dmp-test-'));
app.setPath('userData', path.join(tmp, 'user'));
app.setPath('pictures', path.join(tmp, 'pics'));
process.env.DMP_TEST = '1';

const results = [];
const check = (ok, msg) => { results.push(ok); console.log((ok ? '✓ ' : '✗ ') + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 假的 DM：收到交过来的下载
const toDM = [];
http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => { try { toDM.push({ h: req.headers, ...JSON.parse(b) }); } catch (_) { /* ignore */ } res.writeHead(200); res.end('{"ok":true}'); });
}).listen(6801, '127.0.0.1');

// 测试网站：有视频、有下载链接、有广告脚本
const site = http.createServer((req, res) => {
  const u = req.url;
  if (u === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><title>示例剧集 第5集 - 测试站</title><body style="font-family:sans-serif">
      <h2>示例剧集 第5集</h2><video id="v" src="/media/ep5.mp4" controls muted autoplay width="480"></video>
      <p><a id="dl" href="/files/setup.zip">下载 setup.zip</a> · <a id="ep6" href="#ep6" onclick="history.pushState({},'', '/play/ep6');document.title='示例剧集 第6集 - 测试站';return false">第6集</a></p>
      <script src="http://localhost:${site.address().port}/ads/banner.js"></script></body>`);
  }
  if (u.startsWith('/media/')) {
    const buf = fs.readFileSync(path.join(media, '第01集.mp4'));
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    if (m) {
      const s = Number(m[1]), e = m[2] ? Number(m[2]) : buf.length - 1;
      res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${s}-${e}/${buf.length}`, 'Content-Length': e - s + 1, 'Accept-Ranges': 'bytes' });
      return res.end(buf.subarray(s, e + 1));
    }
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': buf.length, 'Accept-Ranges': 'bytes' });
    return res.end(buf);
  }
  if (u.startsWith('/files/')) { res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="setup.zip"' }); return res.end(Buffer.alloc(1024)); }
  if (u.startsWith('/ads/')) { adHits++; res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end('window.__ad=1'); }
  res.writeHead(404); res.end();
}).listen(0, '127.0.0.1');
let adHits = 0;

require(path.join(__dirname, '..', 'player', 'main.js'));

app.whenReady().then(async () => {
  await sleep(2500);
  const win = global.__dmpWin;
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const shot = async (name) => fs.writeFileSync(path.join(out, name), (await win.webContents.capturePage()).toPNG());
  try {
    // 1. 启动：第一个标签页是播放器
    const t0 = await js(`({ tabs: [...document.querySelectorAll('.tab')].map((t) => t.textContent.trim()), welcome: !document.getElementById('welcome').hidden })`);
    check(t0.tabs.length === 1 && /DM 播放器/.test(t0.tabs[0]) && t0.welcome, `启动后第一个标签页是“DM 播放器”，显示欢迎页`);
    await shot('p-welcome.png');

    // 2. 打开一个视频：同文件夹的其他视频自动加入播放列表，同名字幕自动加载
    win.webContents.send('open-files', [path.join(media, '第01集.mp4')]);
    await sleep(3500);
    const p1 = await js(`({ n: document.querySelectorAll('.pli').length, cur: document.querySelector('.pli.cur .m div')?.textContent, t: document.getElementById('video').currentTime, sub: document.getElementById('subtitle').textContent, w: document.getElementById('video').videoWidth })`);
    check(p1.n === 4 && p1.cur === '第01集.mp4', `打开“第01集.mp4”：同文件夹的 ${p1.n} 个视频 / 音频自动加入播放列表`);
    check(p1.t > 0.5 && p1.w === 640, `mp4 正常播放（已播到 ${p1.t.toFixed(1)} 秒，画面 ${p1.w} 宽）`);
    check(/字幕/.test(p1.sub), `自动加载同名字幕：“${p1.sub}”`);
    await shot('p-playing.png');

    // 3. 快捷键：空格暂停、→ 快进、] 加速
    await js(`document.getElementById('video').pause()`);
    const tA = await js(`document.getElementById('video').currentTime`);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Right' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Right' });
    win.webContents.sendInputEvent({ type: 'char', keyCode: ']' });
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: ']' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: ']' });
    await sleep(400);
    const k = await js(`({ t: document.getElementById('video').currentTime, r: document.getElementById('video').playbackRate, s: document.getElementById('cSpeed').textContent })`);
    check(k.t - tA > 4 && k.r === 1.25, `→ 键快进 ${(k.t - tA).toFixed(0)} 秒，] 键加速到 ${k.r} 倍（按钮显示 ${k.s}）`);
    await js(`document.getElementById('video').playbackRate = 1`);

    // 4. 进度条悬停：显示时间和画面缩略图
    const r = await js(`(() => { const b = document.getElementById('seekBar').getBoundingClientRect(); return { x: b.left + b.width * 0.6, y: b.top + 2 }; })()`);
    await js(`document.getElementById('stage').classList.remove('idle')`);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(r.x), y: Math.round(r.y) });
    await sleep(1500);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(r.x) + 3, y: Math.round(r.y) });
    await sleep(1200);
    const pv = await js(`(() => { const c = document.getElementById('thumb'); const d = c.getContext('2d').getImageData(0, 0, 192, 108).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i+1] + d[i+2]; return { shown: !document.getElementById('seekPreview').hidden, time: document.getElementById('seekTime').textContent, bright: s }; })()`);
    check(pv.shown && /00:1[12]/.test(pv.time) && pv.bright > 100000, `鼠标停在进度条上：显示 ${pv.time} 和那一刻的画面缩略图`);
    await shot('p-preview.png');

    // 5. 其他格式：ts、flv、m3u8、mp3
    for (const [file, label] of [['第02集.ts', 'TS'], ['第03集.flv', 'FLV'], ['hls/index.m3u8', 'M3U8 视频流'], ['歌曲.mp3', 'MP3']]) {
      win.webContents.send('open-files', [path.join(media, file)]);
      await sleep(4000);
      const st = await js(`({ t: document.getElementById('video').currentTime, err: document.getElementById('video').error && document.getElementById('video').error.code, cur: document.querySelector('.pli.cur .m div')?.textContent })`);
      check(st.t > 0.5 && !st.err, `${label} 正常播放（“${st.cur}”已播到 ${st.t.toFixed(1)} 秒）`);
      if (label === 'MP3') await shot('p-audio.png');
    }

    // 6. 截图
    win.webContents.send('open-files', [path.join(media, '第01集.mp4')]);
    await sleep(2500);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'S' });
    win.webContents.sendInputEvent({ type: 'char', keyCode: 's' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'S' });
    await sleep(1500);
    const pics = fs.existsSync(path.join(tmp, 'pics', 'DM-player')) ? fs.readdirSync(path.join(tmp, 'pics', 'DM-player')) : [];
    check(pics.length === 1 && /\.png$/.test(pics[0]), `按 S 截图：保存到“图片/DM-player/${pics[0] || ''}”`);

    // 7. 浏览器：新标签页 → 打开网站
    await js(`document.getElementById('newTab').click()`);
    await sleep(600);
    const ntp = await js(`({ tabs: document.querySelectorAll('.tab').length, tiles: document.querySelectorAll('.page.active .tile').length })`);
    check(ntp.tabs === 2 && ntp.tiles >= 10, `新建标签页：显示 ${ntp.tiles - 1} 个常用网站快捷方式`);
    await shot('b-ntp.png');
    const url = `http://127.0.0.1:${site.address().port}/`;
    await js(`(() => { const a = document.getElementById('address'); a.focus(); a.value = ${JSON.stringify(url)}; a.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    await sleep(5000);
    const pg = await js(`({ title: document.querySelector('.tab.active .t').textContent, addr: document.getElementById('address').value, sniff: document.getElementById('sniffCount').textContent })`);
    check(/第5集/.test(pg.title) && pg.addr === url, `打开网站：标签页标题“${pg.title}”，地址栏 ${pg.addr}`);
    check(pg.sniff === '1', `自动检测到网页里的视频，工具栏“视频”按钮显示 ${pg.sniff}`);
    const blocked = await js(`window.dmp.blockedCount(document.querySelector('.page.active webview').getWebContentsId())`);
    check(blocked >= 1 && adHits === 0, `广告拦截：网页里的第三方广告脚本被拦下（拦截 ${blocked} 个，广告服务器收到 ${adHits} 次请求）`);
    await shot('b-page.png');

    // 8. 选集（网页不刷新只换网址）：地址栏、标题一起变
    await js(`document.querySelector('.page.active webview').executeJavaScript("document.getElementById('ep6').click()")`);
    await sleep(1200);
    const ep = await js(`({ addr: document.getElementById('address').value, title: document.querySelector('.tab.active .t').textContent})`);
    check(/\/play\/ep6$/.test(ep.addr) && /第6集/.test(ep.title), `网页里点“第6集”：地址栏变成 …${ep.addr.slice(-9)}，标签页标题变成“${ep.title}”`);

    // 9. 书签：点 ☆ 加入书签，书签栏出现
    await js(`document.getElementById('btnStar').click()`);
    await sleep(400);
    const bm = await js(`({ on: document.getElementById('btnStar').classList.contains('on'), bar: [...document.querySelectorAll('#bookmarksBar button')].map((b) => b.textContent) })`);
    check(bm.on && bm.bar.length === 1 && /第6集/.test(bm.bar[0]), `点地址栏的 ☆：变成实心，书签栏出现“${bm.bar[0]}”`);

    // 10. 网页里点下载：交给 DM
    await js(`document.querySelector('.page.active webview').executeJavaScript("document.getElementById('dl').click()")`);
    for (let i = 0; i < 20 && !toDM.length; i++) await sleep(250);
    const d = toDM[0] || {};
    check(d.urls && /\/files\/setup\.zip$/.test(d.urls[0]) && d.h['x-idw'] === '1' && /127\.0\.0\.1/.test(d.referrer || ''), `网页里点下载链接：交给 DM 下载（${d.urls ? d.urls[0].split('/').pop() : '没收到'}，带上来源页）`);

    // 11. 检测到的视频：在 DM-player 里播放（切到播放器标签页）
    await js(`(() => { const t = [...document.querySelectorAll('.tab')]; })()`);
    await js(`playSniffed(active.sniffed[0], '示例剧集 第5集')`);
    await sleep(3500);
    const ps = await js(`({ playerActive: document.getElementById('playerPage').classList.contains('active'), cur: document.querySelector('.pli.cur .m div')?.textContent, t: document.getElementById('video').currentTime })`);
    check(ps.playerActive && /示例剧集/.test(ps.cur) && ps.t > 0.5, `网页视频“用 DM-player 播放”：切到播放器标签页播放“${ps.cur}”（${ps.t.toFixed(1)} 秒）`);
    await shot('p-web-video.png');

    // 12. 历史记录页
    await js(`openSpecial('dm://history')`);
    await sleep(500);
    const hi = await js(`document.querySelectorAll('.page.active .item').length`);
    check(hi >= 2, `历史记录页列出 ${hi} 条访问记录`);
    await shot('b-history.png');
    await js(`openSpecial('dm://settings')`);
    await sleep(400);
    await shot('b-settings.png');
  } catch (e) {
    console.log('测试出错：', e && e.stack);
    results.push(false);
  }
  console.log(results.every(Boolean) ? '全部通过' : '有失败');
  app.exit(results.every(Boolean) ? 0 : 1);
});
