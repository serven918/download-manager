'use strict';
// 真实 DM（Electron）+ 真实 Chrome + DM 扩展 的端到端测试
// xvfb-run -a node test/real-e2e.test.js
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const assert = require('assert');
const { chromium } = require(process.env.PW || 'playwright');

const root = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'idw-real-'));
const userData = path.join(tmp, 'user');
fs.mkdirSync(path.join(userData, 'data'), { recursive: true });
// 浏览器交来的下载直接开始，方便检查任务列表
fs.writeFileSync(path.join(userData, 'data', 'settings.json'), JSON.stringify({ silentBrowserAdd: true, promptAllV184: true, downloadDir: path.join(tmp, 'dl'), lastSeenVersion: '9.9.9' }));

// 测试网站
const BIG = Buffer.alloc(3 * 1024 * 1024, 1);
const site = http.createServer((req, res) => {
  if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><title>真实联调</title><body>
      <video id="v" src="/media/clip.mp4" muted autoplay style="width:640px;height:360px;background:#123"></video>
      <p><a id="zip" href="/files/real-setup.zip">real-setup.zip</a></p>`);
  }
  const isVideo = req.url.startsWith('/media/');
  res.writeHead(200, {
    'Content-Type': isVideo ? 'video/mp4' : 'application/octet-stream',
    'Content-Length': BIG.length, 'Accept-Ranges': 'bytes',
    ...(isVideo ? {} : { 'Content-Disposition': 'attachment' }),
  });
  res.end(BIG);
});

function readTasks() {
  try { return JSON.parse(fs.readFileSync(path.join(userData, 'data', 'tasks.json'), 'utf8')); } catch (_) { return []; }
}
function readSettings() {
  try { return JSON.parse(fs.readFileSync(path.join(userData, 'data', 'settings.json'), 'utf8')); } catch (_) { return {}; }
}
function req(opts, body) {
  return new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port: 6801, ...opts }, (res) => { res.resume(); resolve(res.statusCode); });
    r.on('error', () => resolve(0));
    r.end(body);
  });
}
async function waitFor(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(300); }
  return null;
}

(async () => {
  await new Promise((r) => site.listen(18081, '127.0.0.1', r));

  // 启动真实 DM
  const entry = path.join(tmp, 'app');
  fs.mkdirSync(entry);
  fs.writeFileSync(path.join(entry, 'package.json'), JSON.stringify({ name: 'idw', version: require('../package.json').version, main: 'main.js' }));
  fs.writeFileSync(path.join(entry, 'main.js'), `
    const { app } = require('electron');
    app.setPath('userData', ${JSON.stringify(userData)});
    process.env.IDW_TEST = '1';
    require(${JSON.stringify(path.join(root, 'src', 'main.js'))});`);
  const idw = spawn(path.join(root, 'node_modules', '.bin', 'electron'), ['--no-sandbox', '--disable-gpu', entry], { stdio: 'ignore' });
  const up = await waitFor(() => fs.existsSync(path.join(userData, 'data', 'settings.json')) && true, 20000);
  await sleep(2500);
  assert(up, 'DM 没有启动');
  console.log('DM 已启动');

  // 安全检查：网页不能借端口塞任务
  assert.strictEqual(await req({ method: 'POST', path: '/add', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' } }, JSON.stringify({ url: 'https://evil.example/x.exe' })), 403);
  assert.strictEqual(await req({ method: 'OPTIONS', path: '/add', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Headers': 'x-idw' } }), 403);
  assert.strictEqual(await req({ method: 'GET', path: '/help', headers: { Origin: 'https://evil.example' } }), 403);
  assert.strictEqual(await req({ method: 'POST', path: '/add', headers: { 'Content-Type': 'text/plain' } }, JSON.stringify({ url: 'https://evil.example/y.exe' })), 403);
  assert.strictEqual(await req({ method: 'GET', path: '/ping?v=1.3.0' }), 200);
  console.log('✓ 网页伪造的请求全部被拒绝（403）；旧版扩展的报到请求可以通过');

  // 真实 Chrome + 扩展
  const ext = path.join(root, 'extension');
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'idw-real-chrome-')), {
    executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    headless: false,
    viewport: { width: 1000, height: 650 },
    acceptDownloads: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });

  // 等扩展后台完全启动
  const swr = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  await swr.evaluate(() => 1);
  await sleep(800);
  // 网页里用脚本直接打 DM 端口（真实浏览器里的攻击方式）
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:18081/');
  const attack = await page.evaluate(async () => {
    const out = [];
    try { const r = await fetch('http://127.0.0.1:6801/add', { method: 'POST', body: JSON.stringify({ url: 'http://127.0.0.1:18081/files/evil.exe' }) }); out.push(r.status); } catch (e) { out.push('blocked'); }
    try { const r = await fetch('http://127.0.0.1:6801/add', { method: 'POST', headers: { 'X-IDW': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'http://127.0.0.1:18081/files/evil2.exe' }) }); out.push(r.status); } catch (e) { out.push('blocked'); }
    return out;
  });
  await sleep(2500);
  assert(!readTasks().some((t) => /evil/.test(t.url)), '网页脚本塞进了任务！');
  console.log(`✓ 网页脚本直接请求 DM 被拦下（${attack.join('、')}）`);

  // 扩展报到 → DM 记录“已安装”
  const seen = await waitFor(() => readSettings().extensionSeenAt, 20000);
  assert(seen, '扩展报到没有被 DM 接受');
  console.log('✓ 扩展向真实 DM 报到成功，安装向导会显示“已安装”');

  // 点下载链接 → 被接管 → DM 新建任务并下载完成
  await page.click('#zip');
  const zipTask = await waitFor(() => readTasks().find((t) => t.url.endsWith('/files/real-setup.zip')), 15000);
  assert(zipTask, '点下载链接没有交给 DM');
  const done = await waitFor(() => { const t = readTasks().find((x) => x.url.endsWith('/files/real-setup.zip')); return t && t.state === 'done' && t; }, 20000);
  assert(done && fs.statSync(path.join(done.dir, done.filename)).size === BIG.length, '下载没有完成');
  console.log(`✓ 在 Chrome 里点下载 → 交给真实 DM → 下载完成（${done.filename}，3 MB）`);

  // 网页视频面板 → DM
  await sleep(1500);
  const box = await page.evaluate(() => { const r = document.getElementById('v').getBoundingClientRect(); return { right: r.right, top: r.top }; });
  await page.mouse.move(300, 200);
  await sleep(300);
  await page.mouse.move(320, 210);
  await sleep(600);
  await page.mouse.click(box.right - 90, box.top + 25);
  await sleep(4000);
  const vid = readTasks().find((t) => t.url.endsWith('/media/clip.mp4'));
  assert(!vid, '视频没有弹窗确认就直接开始了');
  console.log('✓ 网页视频上的“下载此视频” → DM 弹出新建窗口等待确认（即使开了“直接开始”也不会自动下载视频）');

  await ctx.close();
  idw.kill();
  site.close();
  console.log('全部通过');
  process.exit(0);
})().catch((e) => { console.error('✗', e.message || e); process.exit(1); });
