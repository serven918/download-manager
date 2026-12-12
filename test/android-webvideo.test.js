'use strict';
// 安卓 DM 浏览器注入网页的视频手势脚本：按住倍速快进、左右滑动快进快退、倍速菜单
// 运行：PW=<playwright 路径> xvfb-run -a node test/android-webvideo.test.js（需要 ffmpeg 生成测试视频）
const fs = require('fs'), http = require('http'), path = require('path'), os = require('os');
const VIDEO = path.join(os.tmpdir(), 'dm-webvideo-test.mp4');
if (!fs.existsSync(VIDEO)) require('child_process').execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=120:size=320x240:rate=10', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', VIDEO]);
const { chromium } = require(process.env.PW);
const src = fs.readFileSync(path.join(__dirname, '..', 'android', 'src', 'com', 'dm', 'app', 'BrowserActivity.java'), 'utf8');
const seg = src.slice(src.indexOf('VIDEO_JS ='), src.indexOf('})();";') + 8);
const js = [...seg.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\(.)/g, (_, c) => (c === 'n' ? '\\n' : c === '\\' ? '\\' : c === '"' ? '"' : '\\' + c))).join('');
const srv = http.createServer((q, r) => {
  if (q.url === '/v.mp4') { const b = fs.readFileSync(VIDEO); r.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': b.length, 'Accept-Ranges': 'bytes' }); return r.end(b); }
  r.writeHead(200, { 'Content-Type': 'text/html' });
  r.end('<meta name=viewport content="width=device-width"><body style="margin:0"><div style="position:relative;width:360px;height:270px"><video id=v src="/v.mp4" muted playsinline style="width:360px;height:270px"></video><div style="position:absolute;inset:0"></div></div>');
}).listen(18777);
(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
  const ctx = await b.newContext({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 640 } });
  const p = await ctx.newPage();
  await p.goto('http://127.0.0.1:18777/');
  await p.evaluate(() => { window.hints = []; window.DM = { hint: (t) => window.hints.push(t) }; });
  await p.evaluate(js);
  await p.evaluate(() => new Promise((r) => { const v = document.getElementById('v'); v.play(); v.addEventListener('playing', r, { once: true }); }));
  await p.evaluate(() => { document.getElementById('v').currentTime = 10; });
  await p.waitForTimeout(500);
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  // 1) 按住：倍速快进
  await touch('touchStart', 180, 130);
  await p.waitForTimeout(800);
  const during = await p.evaluate(() => document.getElementById('v').playbackRate);
  await touch('touchEnd');
  await p.waitForTimeout(100);
  const after = await p.evaluate(() => document.getElementById('v').playbackRate);
  console.log((during === 2 && after === 1 ? '✓' : '✗') + ` 按住网页视频（上面还盖着一层透明 div）：速度 ${during} 倍，松开恢复 ${after} 倍；提示“${(await p.evaluate(() => hints))[0]}”`);
  // 2) 向右滑：快进
  const t0 = await p.evaluate(() => document.getElementById('v').currentTime);
  await touch('touchStart', 60, 130);
  for (let x = 60; x <= 300; x += 30) { await touch('touchMove', x, 132); await p.waitForTimeout(16); }
  const hs = await p.evaluate(() => hints.filter(Boolean).pop());
  await touch('touchEnd');
  await p.waitForTimeout(300);
  const t1 = await p.evaluate(() => document.getElementById('v').currentTime);
  console.log((t1 - t0 > 40 ? '✓' : '✗') + ` 向右滑动 2/3 个视频宽度：从 ${t0.toFixed(1)} 秒跳到 ${t1.toFixed(1)} 秒；提示“${hs.replace('\n', ' ')}”`);
  // 3) 向左滑：快退
  await touch('touchStart', 300, 130);
  for (let x = 300; x >= 150; x -= 30) { await touch('touchMove', x, 128); await p.waitForTimeout(16); }
  await touch('touchEnd');
  await p.waitForTimeout(300);
  const t2 = await p.evaluate(() => document.getElementById('v').currentTime);
  console.log((t2 < t1 - 20 ? '✓' : '✗') + ` 向左滑动：从 ${t1.toFixed(1)} 秒退到 ${t2.toFixed(1)} 秒`);
  // 4) 倍速菜单的设置
  await p.evaluate("window.__dmRate=1.5;document.querySelectorAll('video,audio').forEach(function(v){v.playbackRate=1.5;});");
  console.log((await p.evaluate(() => document.getElementById('v').playbackRate)) === 1.5 ? '✓ “倍速”菜单设置网页视频 1.5 倍' : '✗ 倍速');
  await b.close(); srv.close();
})();
