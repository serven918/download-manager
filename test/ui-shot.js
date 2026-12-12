'use strict';
// 开发用：在虚拟显示器里启动 DM，加几个演示任务并截图
// xvfb-run electron test/ui-shot.js <输出目录>
const { app, BrowserWindow } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const out = process.argv[process.argv.length - 1];
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'idw-ui-')));
app.setPath('downloads', fs.mkdtempSync(path.join(os.tmpdir(), 'idw-dl-')));

const SIZE = 180 * 1024 * 1024;
const chunk = Buffer.alloc(64 * 1024, 7);
http.createServer((req, res) => {
  if (req.url === '/hls/master.m3u8') {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
    return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nhi.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=854x480\nlo.m3u8\n');
  }
  if (req.url === '/hls/hi.m3u8') {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
    let pl = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n';
    for (let i = 0; i < 300; i++) pl += '#EXTINF:6,\nseg' + i + '.ts\n';
    return res.end(pl + '#EXT-X-ENDLIST\n');
  }
  if (/^\/hls\/seg\d+\.ts$/.test(req.url)) {
    res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': 1024 * 1024 });
    let left = 1024 * 1024;
    const t = () => { if (res.destroyed) return; if (left <= 0) return res.end(); const n = Math.min(left, chunk.length); res.write(chunk.subarray(0, n)); left -= n; setTimeout(t, 60); };
    return t();
  }
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const start = m ? +m[1] : 0;
  const end = m && m[2] ? +m[2] : SIZE - 1;
  const name = decodeURIComponent(req.url.slice(1));
  res.writeHead(m ? 206 : 200, {
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
    ...(m ? { 'Content-Range': `bytes ${start}-${end}/${SIZE}` } : {}),
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
  });
  let left = end - start + 1;
  const tick = () => {
    if (res.destroyed) return;
    if (left <= 0) return res.end();
    const n = Math.min(left, chunk.length);
    res.write(chunk.subarray(0, n));
    left -= n;
    setTimeout(tick, 40);
  };
  tick();
}).listen(18999, '127.0.0.1');

require('../src/main.js');

const { ipcMain } = require('electron');
app.whenReady().then(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const win = BrowserWindow.getAllWindows()[0];
  win.show();
  // 通过渲染进程的 API 添加任务，走和用户一样的路径
  await win.webContents.executeJavaScript(`
    (async () => {
      await window.idw.add([
        { url: 'http://127.0.0.1:18999/Ubuntu-24.04-desktop-amd64.iso', threads: 8 },
        { url: 'http://127.0.0.1:18999/纪录片 第一集 1080p.mp4', threads: 16 },
        { url: 'http://127.0.0.1:18999/项目资料.zip', threads: 4, start: false },
        { url: 'http://127.0.0.1:18999/podcast-ep42.mp3', threads: 4 },
      ]);
    })()`);
  await new Promise((r) => setTimeout(r, 3500));
  await win.webContents.executeJavaScript(`document.querySelector('#list tbody tr:nth-child(3)').dispatchEvent(new MouseEvent('mousedown', {bubbles:true}))`);
  await new Promise((r) => setTimeout(r, 1200));
  fs.writeFileSync(path.join(out, 'main.png'), (await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript(`document.querySelector('#btnAdd').click(); document.querySelector('#addUrls').value='http://127.0.0.1:18999/setup-x64.exe'; document.querySelector('#addUrls').dispatchEvent(new Event('input'))`);
  await new Promise((r) => setTimeout(r, 1500));
  fs.writeFileSync(path.join(out, 'add.png'), (await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript(`document.querySelector('#addDialog').close(); document.querySelector('#btnSettings').click()`);
  await new Promise((r) => setTimeout(r, 500));
  fs.writeFileSync(path.join(out, 'settings.png'), (await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript(`document.querySelector('#settingsDialog').close(); window.idw.help()`);
  await new Promise((r) => setTimeout(r, 1500));
  const hw = BrowserWindow.getAllWindows().find((w) => w !== win);
  fs.writeFileSync(path.join(out, 'help.png'), (await hw.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript(`window.idw.help('browser')`);
  await new Promise((r) => setTimeout(r, 1200));
  fs.writeFileSync(path.join(out, 'help2.png'), (await hw.webContents.capturePage()).toPNG());
  await hw.webContents.executeJavaScript(`const f=document.getElementById('find'); f.value='限速'; f.dispatchEvent(new Event('input'))`);
  await new Promise((r) => setTimeout(r, 500));
  fs.writeFileSync(path.join(out, 'help3.png'), (await hw.webContents.capturePage()).toPNG());
  // 模拟浏览器扩展发来的网页视频
  hw.close();
  await win.webContents.executeJavaScript(`document.querySelectorAll('dialog[open]').forEach(d=>d.close())`);
  const body = JSON.stringify({ urls: ['http://127.0.0.1:18999/hls/master.m3u8'], filename: '我的测试视频 - 示例站', referrer: 'http://127.0.0.1:18999/page', kind: 'hls', source: 'video', fileSize: -1 });
  const st = await new Promise((resolve) => {
    const rq = http.request({ host: '127.0.0.1', port: 6801, path: '/add', method: 'POST', headers: { Origin: 'chrome-extension://abcdefg', 'Content-Type': 'application/json' } }, (r) => resolve(r.statusCode));
    rq.end(body);
  });
  const st2 = await new Promise((resolve) => {
    const rq = http.request({ host: '127.0.0.1', port: 6801, path: '/add', method: 'POST', headers: { Origin: 'https://evil.example' } }, (r) => resolve(r.statusCode));
    rq.end(body);
  });
  console.log('扩展请求', st, '网页伪造请求', st2);
  await new Promise((r) => setTimeout(r, 1800));
  fs.writeFileSync(path.join(out, 'add-hls.png'), (await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript(`document.querySelector('#addNow').click()`);
  await new Promise((r) => setTimeout(r, 6000));
  await win.webContents.executeJavaScript(`[...document.querySelectorAll('#list tbody tr')].find(r=>r.textContent.includes('我的测试视频')).dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))`);
  await new Promise((r) => setTimeout(r, 1000));
  fs.writeFileSync(path.join(out, 'main-hls.png'), (await win.webContents.capturePage()).toPNG());
  const logs = await win.webContents.executeJavaScript('document.querySelectorAll("#list tbody tr").length');
  console.log('rows', logs);
  app.exit(0);
});
