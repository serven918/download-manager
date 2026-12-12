'use strict';
// 引擎自测：node test/engine.test.js
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { Manager } = require('../src/engine/manager');
const { Download } = require('../src/engine/downloader');
const { Throttle } = require('../src/engine/throttle');

const SIZE = 24 * 1024 * 1024 + 12345;
const DATA = crypto.randomBytes(SIZE);
const SHA = crypto.createHash('sha256').update(DATA).digest('hex');
let maxParallel = 0;
let parallel = 0;

function sendSlow(res, buf, flakey) {
  // 分块慢慢发，模拟真实网络；flakey 时随机断开
  let off = 0;
  parallel++; maxParallel = Math.max(maxParallel, parallel);
  const done = () => { parallel--; };
  res.on('close', done);
  const step = () => {
    if (res.destroyed) return;
    if (off >= buf.length) return res.end();
    if (flakey && Math.random() < 0.03) return res.destroy();
    const chunk = buf.subarray(off, off + 256 * 1024);
    off += chunk.length;
    res.write(chunk);
    setTimeout(step, 2);
  };
  step();
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const flakey = u.pathname.includes('flakey');
  if (u.pathname.startsWith('/norange')) {
    res.writeHead(200, { 'Content-Length': SIZE, 'Content-Disposition': 'attachment; filename="plain.bin"' });
    return sendSlow(res, DATA, false);
  }
  const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  if (!range) {
    res.writeHead(200, { 'Content-Length': SIZE, 'Accept-Ranges': 'bytes' });
    return sendSlow(res, DATA, flakey);
  }
  const start = +range[1];
  const end = range[2] ? +range[2] : SIZE - 1;
  res.writeHead(206, {
    'Content-Range': `bytes ${start}-${end}/${SIZE}`,
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
    'Content-Disposition': "attachment; filename*=UTF-8''%E6%B5%8B%E8%AF%95%E6%96%87%E4%BB%B6.bin",
  });
  sendSlow(res, DATA.subarray(start, end + 1), flakey);
});

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const waitFor = (m, pred, ms = 60000) =>
  new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('timeout')), ms);
    const h = (list) => { if (pred(list)) { clearTimeout(to); m.off('update', h); resolve(list); } };
    m.on('update', h);
  });

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'idw-'));
  const m = new Manager(path.join(tmp, 'data'), path.join(tmp, 'dl'));

  // 1. 多线程 + 中文文件名
  let t0 = Date.now();
  const a = m.add({ url: `${base}/file.bin`, threads: 8 });
  let snap = await waitFor(m, (l) => l.find((x) => x.id === a.id).state === 'done');
  let s = snap.find((x) => x.id === a.id);
  assert.strictEqual(s.filename, '测试文件.bin');
  assert.strictEqual(sha(path.join(tmp, 'dl', s.filename)), SHA);
  console.log(`✓ 8 线程下载，校验通过，分段数 ${s.segments.length}，最大并发连接 ${maxParallel}，用时 ${Date.now() - t0}ms`);

  // 1b. 32 线程真的能开 32 个连接
  maxParallel = 0;
  m.updateSettings({ speedLimitKB: 20000 });
  const a32 = m.add({ url: `${base}/file32.bin`, filename: 't32.bin', threads: 32 });
  snap = await waitFor(m, (l) => l.find((x) => x.id === a32.id).state === 'done');
  m.updateSettings({ speedLimitKB: 0 });
  assert.strictEqual(sha(path.join(tmp, 'dl', 't32.bin')), SHA);
  assert(maxParallel > 12, `32 线程只开了 ${maxParallel} 个连接（应远超浏览器单站 6 个的限制）`);
  console.log(`✓ 32 线程下载，最大并发连接 ${maxParallel}，校验通过`);

  // 2. 暂停后续传
  maxParallel = 0;
  m.updateSettings({ speedLimitKB: 8192 });
  const b = m.add({ url: `${base}/file2.bin`, filename: 'resume.bin', threads: 6 });
  await waitFor(m, (l) => { const x = l.find((y) => y.id === b.id); return x.downloaded > SIZE * 0.3; });
  await m.pause(b.id);
  const partBytes = m.find(b.id).downloaded;
  assert.strictEqual(m.find(b.id).state, 'paused');
  // 模拟重启：新 Manager 从磁盘读任务
  await m.shutdown();
  const m2 = new Manager(path.join(tmp, 'data'), path.join(tmp, 'dl'));
  m2.updateSettings({ speedLimitKB: 0 });
  assert.strictEqual(m2.find(b.id).downloaded, partBytes);
  m2.start(b.id);
  snap = await waitFor(m2, (l) => l.find((x) => x.id === b.id).state === 'done');
  assert.strictEqual(sha(path.join(tmp, 'dl', 'resume.bin')), SHA);
  console.log(`✓ 暂停于 ${(partBytes / SIZE * 100).toFixed(0)}%，重启程序后续传完成，校验通过`);

  // 3. 不稳定连接（随机断线）自动重连
  const c = m2.add({ url: `${base}/flakey.bin`, filename: 'flakey.bin', threads: 8 });
  snap = await waitFor(m2, (l) => ['done', 'error'].includes(l.find((x) => x.id === c.id).state), 120000);
  assert.strictEqual(snap.find((x) => x.id === c.id).state, 'done', snap.find((x) => x.id === c.id).error);
  assert.strictEqual(sha(path.join(tmp, 'dl', 'flakey.bin')), SHA);
  console.log('✓ 随机断线自动重连，校验通过');

  // 4. 不支持分段的服务器 → 单线程
  const d = m2.add({ url: `${base}/norange` });
  snap = await waitFor(m2, (l) => l.find((x) => x.id === d.id).state === 'done');
  s = snap.find((x) => x.id === d.id);
  assert.strictEqual(s.resumable, false);
  assert.strictEqual(sha(path.join(tmp, 'dl', 'plain.bin')), SHA);
  console.log('✓ 不支持分段的服务器自动用单线程，校验通过');

  // 5. 重名文件自动改名
  const e = m2.add({ url: `${base}/file.bin` });
  snap = await waitFor(m2, (l) => l.find((x) => x.id === e.id).state === 'done');
  assert.strictEqual(snap.find((x) => x.id === e.id).filename, '测试文件 (1).bin');
  console.log('✓ 重名文件自动改名为 测试文件 (1).bin');

  // 6. 限速
  const task = { url: `${base}/limit.bin`, dir: path.join(tmp, 'dl'), filename: 'limit.bin', threads: 4, headers: {} };
  const dl = new Download(task, { limiter: new Throttle(4 * 1024 * 1024) });
  t0 = Date.now();
  dl.run();
  await new Promise((r) => setTimeout(r, 3000));
  const rate = task.downloaded / ((Date.now() - t0) / 1000);
  await dl.stop();
  console.log(`✓ 限速 4 MB/s，实测 ${(rate / 1048576).toFixed(2)} MB/s`);
  assert(rate < 5.5 * 1048576);

  await m2.shutdown();
  server.close();
  console.log('全部通过');
  process.exit(0);
})().catch((e) => { console.error('✗', e); process.exit(1); });
