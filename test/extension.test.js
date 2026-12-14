'use strict';
// 浏览器扩展端到端测试：xvfb-run node test/extension.test.js <截图目录>
// 用一个假的 DM（只记录收到的请求）和一个测试视频网站
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { chromium } = require(process.env.PW || 'playwright');

const out = process.argv[2] || '/tmp/shots';
const received = [];
const pings = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 假的 DM
const app = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': req.headers.origin || '*', 'Access-Control-Allow-Headers': 'Content-Type' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (req.url.startsWith('/ping')) {
    const v = new URL(req.url, 'http://x').searchParams.get('v');
    if (v) pings.push(v);
    res.writeHead(200, cors);
    return res.end(JSON.stringify({ app: 'idw', bye: !!(v && global.__bye) }));
  }
  if (req.url.startsWith('/help')) { received.push({ help: req.url }); res.writeHead(200, cors); return res.end('{"ok":true}'); }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => { received.push({ origin: req.headers.origin, path: req.url, ...JSON.parse(body) }); res.writeHead(200, cors); res.end('{"ok":true}'); });
});

// 测试网站
const BIG = Buffer.alloc(3 * 1024 * 1024, 1);
const site = http.createServer((req, res) => {
  const u = req.url;
  if (u === '/' || u === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': 'session=abc123' });
    return res.end(`<!doctype html><title>示例剧集 - 示例站</title>
      <body style="margin:0;font-family:sans-serif;background:#eee">
      <div style="margin:8px 12px;font-size:13px;color:#888">首页 / 短剧 / 示例剧集 / 第 3 集</div>
      <div class="player-title" style="margin:0 12px 8px;font-size:22px;font-weight:700">示例剧集 <span style="font-size:13px">第3集</span></div>
      <div style="position:relative;margin:0 12px;width:800px;height:450px;background:#000">
        <video id="v" src="/media/movie.mp4" muted autoplay loop style="width:800px;height:450px;background:#123"></video>
      </div>
      <img id="pic" src="/img/photo.png" style="position:absolute;left:840px;top:60px;width:240px;height:180px">
      <p style="margin:12px">
        <a id="zip" href="/files/setup.zip">setup.zip</a> ·
        <a id="rawexe" href="/raw/main/release/DM-Setup-1.8.3.exe">查看原始数据</a> ·
        <a href="/files/manual.pdf">manual.pdf</a> ·
        <a href="/about.html">关于我们</a> ·
        <a id="song" href="/music/track01.mp3">晴天</a> ·
        <span id="sel"><a href="/about.html">选中区域里的普通链接</a></span>
      </p>
      <p style="margin:12px" id="plain">朋友发来的地址 http://127.0.0.1:18080/files/plain-text.zip 请查收</p>
      <script>fetch('/hls/master.m3u8').then(r=>r.text()).then(()=>fetch('/hls/720/index.m3u8'));</script>`);
  }
  if (u === '/bili') {
    // 模拟 B 站：窗口标题带网站名，媒体会话里是视频名；视频、音频是两条 .m4s，播放器按范围请求
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><title>示例番剧 第1话_哔哩哔哩_bilibili</title><body style="margin:0;background:#fff">
      <video id="v" muted autoplay style="width:720px;height:405px;margin:20px;background:#000"></video>
      <script>
        navigator.mediaSession.metadata = new MediaMetadata({ title: '示例番剧 第1话 4K修复版' });
        fetch('/upos/video-1080.m4s?deadline=1', { headers: { Range: 'bytes=0-1023' } });
        fetch('/upos/audio-30280.m4s?deadline=1', { headers: { Range: 'bytes=0-1023' } });
        fetch('/upos/video-1080.m4s?deadline=2', { headers: { Range: 'bytes=1024-2047' } });
      </script></body>`);
  }
  if (u.startsWith('/upos/')) {
    const total = 5 * 1024 * 1024;
    const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || '');
    const s = m ? +m[1] : 0;
    const e = m ? +m[2] : total - 1;
    res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${s}-${e}/${total}`, 'Content-Length': e - s + 1 });
    return res.end(Buffer.alloc(e - s + 1));
  }
  if (u === '/dy') {
    // 模拟短视频网站：播放器上方的大标题是网站名，真正的视频名在窗口标题里
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><title>LC80陆地巡洋舰，它的实力放心 - 抖音</title><body style="margin:0;background:#111;color:#fff">
      <h1 style="margin:10px 12px;font-size:26px">抖音精选</h1>
      <video id="v" src="/media/dy.mp4" muted autoplay loop style="width:700px;height:400px;margin-left:12px;background:#222"></video></body>`);
  }
  if (u === '/img/photo.png') {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    return res.end(fs.readFileSync(path.join(__dirname, 'fixtures', 'photo.png')));
  }
  if (u === '/media/movie.mp4' || u === '/media/dy.mp4') {
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': BIG.length, 'Accept-Ranges': 'bytes' });
    return res.end(BIG);
  }
  if (u === '/hls/master.m3u8') {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
    return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=1280x720\n720/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\n1080/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=640x360\n360/index.m3u8\n');
  }
  if (/^\/hls\/\d+\/index\.m3u8$/.test(u)) {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
    let s = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n';
    for (let i = 0; i < 100; i++) s += '#EXTINF:6,\nseg' + i + '.ts\n';
    return res.end(s + '#EXT-X-ENDLIST\n');
  }
  if (u.startsWith('/raw/')) {
    // 像 GitHub 的“查看原始数据”：跳转到另一个域名的临时地址
    res.writeHead(302, { Location: 'http://localhost:18080/objects' + u.slice(4) + '?token=abc' });
    return res.end();
  }
  if (u.startsWith('/objects/')) {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': BIG.length });
    return res.end(BIG);
  }
  if (u.startsWith('/files/')) {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment', 'Content-Length': BIG.length });
    return res.end(BIG);
  }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('ok');
});

(async () => {
  await new Promise((r) => app.listen(6801, '127.0.0.1', r));
  await new Promise((r) => site.listen(18080, '127.0.0.1', r));
  const ext = path.join(__dirname, '..', 'extension');
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'idw-chrome-')), {
    executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    headless: false,
    viewport: { width: 1100, height: 700 },
    acceptDownloads: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--lang=zh-CN'],
  });
  let sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  const extId = sw.url().split('/')[2];
  console.log('扩展已加载', extId);

  // 等扩展后台完全启动（刚装好的一瞬间打开网页，Chrome 会丢掉最早的网络事件）
  await sw.evaluate(() => typeof handleMenu);
  // 测试里的网页按钮按中文检查（扩展跟着 DM 的语言，这里设成中文）
  await sw.evaluate((l) => new Promise((r) => chrome.storage.local.set({ dmLang: l }, r)), process.env.EXT_LANG || 'zh');
  await sleep(800);
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:18080/');
  await sleep(2500);

  // 1. 嗅探
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'http://127.0.0.1:18080/*' }))[0].id);
  let flat = [];
  for (let i = 0; i < 40; i++) {
    const st = await sw.evaluate(async () => (await chrome.storage.session.get('tabMedia')).tabMedia || {});
    flat = (st[tabId] && st[tabId].items) || [];
    if (flat.some((x) => x.kind === 'file') && flat.some((x) => x.kind === 'hls' && !x.pending)) break;
    await sleep(250);
  }
  const hls = flat.find((i) => i.kind === 'hls');
  const mp4 = flat.find((i) => i.kind === 'file');
  assert(mp4 && mp4.size === BIG.length, '没有嗅探到 mp4：' + JSON.stringify(flat.map((i) => [i.kind, i.url.slice(-25), i.pending, i.size])));
  assert(hls && hls.master && hls.variants.length === 3, '没有嗅探到 HLS 主列表：' + JSON.stringify(flat.map((i) => [i.kind, i.url.slice(-25), i.pending, i.master])));
  assert.strictEqual(flat.filter((i) => i.kind === 'hls').length, 1, '子播放列表没有去重');
  assert.strictEqual(hls.variants[0].height, 1080);
  assert.strictEqual(hls.duration, 600);
  console.log(`✓ 嗅探到 mp4（${(mp4.size / 1048576).toFixed(0)} MB）和 HLS（3 种画质，${hls.duration / 60} 分钟），子播放列表已去重`);
  const badge = await sw.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId);
  assert.strictEqual(badge, '2');
  console.log('✓ 扩展图标角标显示 2');

  // 2. 悬停视频出现面板，选 1080p 下载
  await page.mouse.move(400, 250);
  await sleep(400);
  await page.mouse.move(420, 260);
  await sleep(500);
  await page.screenshot({ path: path.join(out, 'ext-panel.png') });
  // 面板在视频右上角：视频右边缘 x=812，顶部 y≈52
  const box = await page.evaluate(() => { const r = document.getElementById('v').getBoundingClientRect(); return { right: r.right, top: r.top }; });
  await page.mouse.move(box.right - 90, box.top + 25);
  await page.mouse.click(box.right - 90, box.top + 25);
  await sleep(500);
  await page.screenshot({ path: path.join(out, 'ext-menu.png') });
  // 菜单第一行（最高画质）
  await page.mouse.click(box.right - 150, box.top + 90);
  await sleep(800);
  const sent = received.find((r) => r.source === 'video');
  assert(sent, '点击后没有发送到 DM');
  assert.strictEqual(sent.kind, 'hls');
  assert(sent.urls[0].endsWith('/hls/1080/index.m3u8'), sent.urls[0]);
  assert.strictEqual(sent.filename, '示例剧集 第3集');
  assert.strictEqual(sent.referrer, 'http://127.0.0.1:18080/');
  assert(/session=abc123/.test(sent.cookies));
  assert(sent.origin.startsWith('chrome-extension://'));
  console.log(`✓ 视频上的面板 → 选最高画质 → 发送给 DM：1080p 视频流，命名“${sent.filename}”（窗口标题“示例剧集”+ 播放器上方的集数），带 Cookie 和来源页`);
  await page.screenshot({ path: path.join(out, 'ext-toast.png') });

  // 3. 接管下载
  received.length = 0;
  await page.click('#zip');
  await sleep(1500);
  const zip = received.find((r) => r.urls[0].endsWith('/files/setup.zip'));
  assert(zip, '没有接管下载');
  const chromeDl = await sw.evaluate(() => new Promise((r) => chrome.downloads.search({}, r)));
  assert(!chromeDl.some((d) => d.url.endsWith('setup.zip') && d.state !== 'interrupted'), '浏览器下载没有被取消');
  console.log('✓ 点击下载链接：浏览器下载被取消，转交给 DM');

  // 3b. 跳转到别的域名后才下载的 exe（GitHub“查看原始数据”）
  received.length = 0;
  await page.click('#rawexe');
  for (let i = 0; i < 20 && !received.some((r) => r.urls && /DM-Setup-1\.8\.3\.exe/.test(r.urls[0])); i++) await sleep(250);
  const rawGot = received.find((r) => r.urls && /DM-Setup-1\.8\.3\.exe/.test(r.urls[0]));
  const rawDl = await sw.evaluate(() => new Promise((r) => chrome.downloads.search({}, r)));
  assert(rawGot && !rawDl.some((d) => /Setup/.test(d.finalUrl) && d.state === 'complete'), '跳转后下载的 exe 没有被接管');
  console.log('✓ 点“查看原始数据”这类跳转到别的域名再下载的 exe：同样转交给 DM');

  // 4. Alt+点击不接管
  received.length = 0;
  const dlPromise = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await page.click('#zip', { modifiers: ['Alt'] });
  await sleep(1500);
  const native = await dlPromise;
  assert.strictEqual(received.length, 0, 'Alt 点击仍被接管');
  console.log(`✓ 按住 Alt 点击：不接管${native ? '，浏览器自己下载' : ''}`);

  // 5. 收集链接
  const all = await sw.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'collect-links', selectionOnly: false, types: 'zip pdf' }, { frameId: 0 }), tabId);
  assert.deepStrictEqual(all.map((u) => u.split('/').pop()).sort(), ['manual.pdf', 'setup.zip']);
  await page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('sel')); getSelection().removeAllRanges(); getSelection().addRange(r); });
  const sel = await sw.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'collect-links', selectionOnly: true, types: '' }, { frameId: 0 }), tabId);
  assert.deepStrictEqual(sel.map((u) => u.split('/').pop()), ['about.html']);
  console.log('✓ “下载本页所有文件链接”只收集文件（2 个）；“选中区域的链接”收集选中的全部链接');

  // 6. 悬停按钮：文件链接
  const ver = require('../extension/manifest.json').version;
  assert(pings.includes(ver), '扩展没有向 DM 报到');
  console.log(`✓ 扩展启动后向 DM 报到（v${ver}），安装向导可据此显示“已安装”`);
  await page.evaluate(() => getSelection().removeAllRanges());
  received.length = 0;
  const zr = await page.evaluate(() => { const r = document.getElementById('zip').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; });
  await page.mouse.move(zr.l + zr.w / 2, zr.t + zr.h / 2);
  await sleep(500);
  await page.screenshot({ path: path.join(out, 'ext-hover-link.png') });
  await page.mouse.move(zr.l + 40, zr.t - 21);
  await sleep(150);
  await page.mouse.click(zr.l + 40, zr.t - 21);
  await sleep(900);
  assert(received.some((r) => r.urls && r.urls[0].endsWith('/files/setup.zip')), '悬停按钮没把链接发给 DM');
  console.log('✓ 鼠标移到文件链接上 → 浮出“使用 DM 下载” → 点击后发送给 DM');

  // 6b. 音频链接按链接文字（歌名）命名
  received.length = 0;
  const sr = await page.evaluate(() => { const r = document.getElementById('song').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; });
  await page.mouse.move(600, 600);
  await sleep(900);
  await page.mouse.move(sr.l + sr.w / 2, sr.t + sr.h / 2);
  await sleep(500);
  await page.screenshot({ path: path.join(out, 'ext-hover-audio.png') });
  await page.mouse.move(sr.l + 40, sr.t - 21);
  await sleep(150);
  await page.mouse.click(sr.l + 40, sr.t - 21);
  await sleep(900);
  const song = received.find((r) => r.urls && r.urls[0].endsWith('/music/track01.mp3'));
  assert(song, '音频链接悬停按钮无效');
  assert(song.filename.startsWith('示例剧集') && song.filename.endsWith('.mp3'), song.filename);
  console.log(`✓ 音频链接 → 浮出“下载此音频” → 按窗口标题命名“${song.filename}”`);

  // 7. 悬停按钮：图片
  received.length = 0;
  const ir = await page.evaluate(() => { const r = document.getElementById('pic').getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; });
  await page.mouse.move(600, 600);
  await sleep(900);
  await page.mouse.move((ir.l + ir.r) / 2, (ir.t + ir.b) / 2);
  await sleep(500);
  await page.screenshot({ path: path.join(out, 'ext-hover-img.png') });
  await page.mouse.move(ir.r - 8 - 52 - 50, ir.t + 23);
  await sleep(150);
  await page.mouse.click(ir.r - 8 - 52 - 50, ir.t + 23);
  await sleep(900);
  assert(received.some((r) => r.urls && r.urls[0].endsWith('/img/photo.png')), '图片悬停按钮无效');
  console.log('✓ 鼠标移到图片上 → 右上角浮出“使用 DM 下载图片” → 点击后发送给 DM');

  // 8. ? 打开说明，× 在本站隐藏
  received.length = 0;
  await page.mouse.move(600, 600);
  await sleep(900);
  await page.mouse.move((ir.l + ir.r) / 2, (ir.t + ir.b) / 2);
  await sleep(500);
  await page.mouse.move(ir.r - 8 - 39, ir.t + 23);
  await page.mouse.click(ir.r - 8 - 39, ir.t + 23);
  await sleep(600);
  assert(received.some((r) => r.help), '? 没有打开说明');
  await page.mouse.move(ir.r - 8 - 13, ir.t + 23);
  await page.mouse.click(ir.r - 8 - 13, ir.t + 23);
  await sleep(600);
  const off = await sw.evaluate(async () => (await chrome.storage.local.get('hoverOffHosts')).hoverOffHosts || []);
  assert(off.includes('127.0.0.1'), '× 没有在本站隐藏');
  received.length = 0;
  await page.mouse.move(zr.l + zr.w / 2, zr.t + zr.h / 2);
  await sleep(500);
  await page.mouse.click(zr.l + 40, zr.t - 21);
  await sleep(500);
  assert(!received.some((r) => r.urls), '隐藏后按钮仍然出现');
  console.log('✓ “?” 打开 DM 使用说明；“×” 在本网站隐藏悬停按钮');

  // 8b. 选中区域里是纯文字网址：右键“下载选中区域”也能识别
  received.length = 0;
  const plainText = await page.evaluate(() => document.getElementById('plain').innerText);
  await sw.evaluate(({ id, text }) => handleMenu({ menuItemId: 'idw-selection', selectionText: text, frameId: 0, pageUrl: 'http://127.0.0.1:18080/' }, { id }), { id: tabId, text: plainText });
  await sleep(800);
  assert(received.some((r) => r.urls && r.urls.some((u) => u.endsWith('/files/plain-text.zip'))), '选中的纯文字网址没识别');
  console.log('✓ 右键“下载选中区域”：选中的是纯文字网址也能识别');

  // 8c. 短视频网站：播放器上方大标题是网站名 → 用窗口标题命名
  received.length = 0;
  const dy = await ctx.newPage();
  await dy.goto('http://127.0.0.1:18080/dy');
  await sleep(2500);
  const dbox = await dy.evaluate(() => { const r = document.getElementById('v').getBoundingClientRect(); return { right: r.right, top: r.top }; });
  await dy.mouse.move(300, 250);
  await sleep(300);
  await dy.mouse.move(320, 260);
  await sleep(600);
  await dy.mouse.click(dbox.right - 90, dbox.top + 25);
  await sleep(1000);
  const dsent = received.find((r) => r.source === 'video');
  assert(dsent && dsent.filename === 'LC80陆地巡洋舰，它的实力放心.mp4', dsent && dsent.filename);
  console.log(`✓ 短视频页：按窗口标题命名“${dsent.filename}”（没有用播放器上方的网站名“抖音精选”）`);
  await dy.close();

  // 8e. B 站式音视频分离：面板显示“音视频自动合并”，按媒体会话标题命名
  received.length = 0;
  const bili = await ctx.newPage();
  await bili.goto('http://127.0.0.1:18080/bili');
  await sleep(2500);
  const bbox = await bili.evaluate(() => { const r = document.getElementById('v').getBoundingClientRect(); return { right: r.right, top: r.top }; });
  await bili.mouse.move(300, 250);
  await sleep(300);
  await bili.mouse.move(320, 260);
  await sleep(700);
  await bili.mouse.click(bbox.right - 90, bbox.top + 25); // 打开菜单
  await sleep(600);
  await bili.screenshot({ path: path.join(out, 'ext-bili.png') });
  await bili.mouse.click(bbox.right - 150, bbox.top + 90); // 第一行
  await sleep(1000);
  const bsent = received.find((r) => r.source === 'video');
  assert(bsent, 'B 站式视频没有发给 DM');
  assert.strictEqual(bsent.kind, 'dash');
  assert.strictEqual(bsent.urls.length, 2, JSON.stringify(bsent.urls));
  assert(bsent.urls.some((u) => u.includes('deadline=2')), '没有保留最新的地址');
  assert.strictEqual(bsent.filename, '示例番剧 第1话 4K修复版');
  assert.strictEqual(bsent.referrer, 'http://127.0.0.1:18080/bili');
  console.log(`✓ B 站式音视频分离：面板显示“视频（音视频自动合并）”，把 2 条流一起交给 DM，按正在播放的标题命名“${bsent.filename}”`);
  await bili.close();

  // 8d. 网页里没有扩展脚本（相当于扩展更新后没刷新的旧网页）：右键菜单会自动注入后照常工作
  {
    const ext2 = fs.mkdtempSync(path.join(os.tmpdir(), 'idw-ext-noinject-'));
    fs.cpSync(path.join(__dirname, '..', 'extension'), ext2, { recursive: true });
    const man = JSON.parse(fs.readFileSync(path.join(ext2, 'manifest.json'), 'utf8'));
    delete man.content_scripts; // 不自动注入
    fs.writeFileSync(path.join(ext2, 'manifest.json'), JSON.stringify(man));
    const ctx2 = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'idw-chrome2-')), {
      executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: false,
      args: [`--disable-extensions-except=${ext2}`, `--load-extension=${ext2}`, '--no-sandbox', '--lang=zh-CN'],
    });
    const sw2 = ctx2.serviceWorkers()[0] || (await ctx2.waitForEvent('serviceworker'));
    const p2 = await ctx2.newPage();
    await p2.goto('http://127.0.0.1:18080/');
    await sleep(1000);
    received.length = 0;
    const t2 = await sw2.evaluate(async () => (await chrome.tabs.query({ url: 'http://127.0.0.1:18080/' }))[0].id);
    await sw2.evaluate((id) => handleMenu({ menuItemId: 'idw-all', frameId: 0, pageUrl: 'http://127.0.0.1:18080/' }, { id }), t2);
    await sleep(1200);
    assert(received.some((r) => r.source === 'links' && r.urls.length >= 2), '没有扩展脚本的网页右键菜单失效');
    console.log('✓ 网页里没有扩展脚本时（扩展更新后没刷新的网页），右键“下载本页所有文件链接”自动注入后照常工作');
    await ctx2.close();
  }

  // 9. DM 没运行时：点下载 → 自动打开“正在启动”页面唤起 DM → DM 启动后自动继续
  await new Promise((r) => app.close(r));
  app.closeAllConnections && app.closeAllConnections();
  await sleep(3500);
  received.length = 0;
  const launchPage = ctx.waitForEvent('page', { predicate: (p) => p.url().includes('launch.html'), timeout: 10000 });
  const zr2 = await page.evaluate(() => { const r = document.getElementById('zip').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; });
  await page.bringToFront();
  const clickAt = new Date().toISOString();
  await page.click('#zip');
  const lp = await launchPage;
  await sleep(800);
  await lp.screenshot({ path: path.join(out, 'ext-launch.png') });
  // 模拟 DM 被唤起：两秒后开始监听
  await sleep(2000);
  await new Promise((r) => app.listen(6801, '127.0.0.1', r));
  for (let i = 0; i < 40 && !received.some((r) => r.urls && r.urls[0].endsWith('/files/setup.zip')); i++) await sleep(250);
  assert(received.some((r) => r.urls && r.urls[0].endsWith('/files/setup.zip') && r.source === 'capture'), 'DM 启动后下载没有交过去');
  await sleep(600);
  assert(lp.isClosed(), '“正在启动”页面没有自动关闭');
  const chromeDl2 = await sw.evaluate(() => new Promise((r) => chrome.downloads.search({}, r)));
  assert(!chromeDl2.some((d) => d.url.endsWith('setup.zip') && d.startTime > clickAt && d.state === 'complete'), '浏览器自己也下载了');
  console.log('✓ DM 没运行时点下载：浏览器下载先暂停 → 自动打开“正在启动 Download Manager”页面唤起 DM → DM 启动后下载交给 DM，页面自动关闭');
  void zr2;

  // 9b. DM 没运行时点“下载此视频”：同样自动唤起
  await new Promise((r) => app.close(r));
  app.closeAllConnections && app.closeAllConnections();
  await sleep(3500);
  received.length = 0;
  const launch2 = ctx.waitForEvent('page', { predicate: (p) => p.url().includes('launch.html'), timeout: 10000 });
  await page.bringToFront();
  await page.mouse.move(400, 250);
  await sleep(300);
  await page.mouse.move(420, 260);
  await sleep(600);
  const vb = await page.evaluate(() => { const r = document.getElementById('v').getBoundingClientRect(); return { right: r.right, top: r.top }; });
  await page.mouse.click(vb.right - 90, vb.top + 25);
  await sleep(500);
  await page.mouse.click(vb.right - 150, vb.top + 90);
  await launch2;
  await sleep(1500);
  await new Promise((r) => app.listen(6801, '127.0.0.1', r));
  for (let i = 0; i < 40 && !received.some((r) => r.source === 'video'); i++) await sleep(250);
  assert(received.some((r) => r.source === 'video'), '视频下载没有在 DM 启动后送达');
  console.log('✓ DM 没运行时点“下载此视频”：同样自动唤起 DM，启动后自动送达');

  // 10. 弹出页截图
  const pop = await ctx.newPage();
  await pop.setViewportSize({ width: 340, height: 600 });
  await pop.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
  await sleep(1200);
  await pop.screenshot({ path: path.join(out, 'ext-popup.png'), fullPage: true });

  // 10b. DM 没运行时复制下载地址：扩展自动唤起 DM，并把复制的地址转交给 DM
  await new Promise((r) => app.close(r));
  app.closeAllConnections && app.closeAllConnections();
  await sleep(3500);
  received.length = 0;
  const launch3 = ctx.waitForEvent('page', { predicate: (p) => p.url().includes('launch.html'), timeout: 10000 });
  // 先复制一个普通网页地址：不应唤起
  await sw.evaluate(async () => { await chrome.offscreen.hasDocument(); });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: `http://127.0.0.1:18080` });
  await page.bringToFront();
  await page.evaluate(() => navigator.clipboard.writeText('https://example.com/news/today'));
  await sleep(2500);
  const pagesNow = ctx.pages().filter((p) => p.url().includes('launch.html')).length;
  assert(pagesNow === 0, '复制普通网页地址也唤起了 DM');
  await page.evaluate((u) => navigator.clipboard.writeText(u), `http://127.0.0.1:18080/files/copy-me.zip`);
  await launch3;
  await sleep(1500);
  await new Promise((r) => app.listen(6801, '127.0.0.1', r));
  for (let i = 0; i < 40 && !received.some((r) => r.path === '/clip'); i++) await sleep(250);
  const clip = received.find((r) => r.path === '/clip');
  assert(clip && /copy-me\.zip/.test(clip.text), 'DM 启动后没有收到复制的地址');
  console.log('✓ DM 没运行时复制下载地址：扩展自动唤起 DM，并把复制的地址交给 DM 弹出新建任务（复制普通网页地址不会唤起）');

  // 11. DM 卸载时（“同时移除浏览器扩展”）：扩展报到时收到 bye，自行移除
  global.__bye = true;
  await sw.evaluate(() => hello()).catch(() => {});
  let gone = false;
  for (let i = 0; i < 20 && !gone; i++) {
    await sleep(300);
    const probe = await ctx.newPage();
    try { await probe.goto(`chrome-extension://${extId}/popup.html`, { timeout: 3000 }); gone = !(await probe.evaluate(() => !!(window.chrome && chrome.runtime && chrome.runtime.id)).catch(() => false)); }
    catch (_) { gone = true; }
    await probe.close();
  }
  assert(gone, '卸载 DM 时扩展没有自行移除');
  console.log('✓ 卸载 DM 并勾选“移除浏览器扩展”：扩展下次报到时收到通知，自行从浏览器里移除');

  await ctx.close();
  site.close();
  console.log('全部通过');
  process.exit(0);
})().catch(async (e) => { console.error('✗', e); process.exit(1); });
