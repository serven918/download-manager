'use strict';
// HLS 引擎测试：node test/hls.test.js
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { Manager } = require('../src/engine/manager');
const { probeHls } = require('../src/engine/hls');

const N = 60;
const plain = Array.from({ length: N }, () => crypto.randomBytes(150000 + Math.floor(Math.random() * 50000)));
const KEY = crypto.randomBytes(16);
const IV2 = crypto.randomBytes(16);
const enc = plain.map((buf, i) => {
  // 前半段用默认 IV（分片序号），后半段用显式 IV
  const iv = i < N / 2 ? (() => { const b = Buffer.alloc(16); b.writeUInt32BE(100 + i, 12); return b; })() : IV2;
  const c = crypto.createCipheriv('aes-128-cbc', KEY, iv);
  return Buffer.concat([c.update(buf), c.final()]);
});
const EXPECT = crypto.createHash('sha256').update(Buffer.concat(plain)).digest('hex');
const INIT = crypto.randomBytes(1000);
const EXPECT_FMP4 = crypto.createHash('sha256').update(Buffer.concat([INIT, ...plain.slice(0, 10)])).digest('hex');
let flakey = false;
let segHits = 0;
let refererSeen = '';

const server = http.createServer((req, res) => {
  const u = req.url;
  if (u === '/master.m3u8') {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
    return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\nlow/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nhigh/index.m3u8\n');
  }
  if (u === '/high/index.m3u8' || u === '/play?id=7') {
    refererSeen = req.headers.referer || '';
    res.writeHead(200, { 'Content-Type': 'application/x-mpegURL' });
    let s = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:100\n#EXT-X-KEY:METHOD=AES-128,URI="/key.bin"\n';
    for (let i = 0; i < N; i++) {
      if (i === N / 2) s += `#EXT-X-KEY:METHOD=AES-128,URI="/key.bin",IV=0x${IV2.toString('hex')}\n`;
      s += `#EXTINF:4.0,\n/high/seg${i}.ts\n`;
    }
    return res.end(s + '#EXT-X-ENDLIST\n');
  }
  if (u === '/low/index.m3u8') { res.writeHead(500); return res.end(); }
  if (u === '/key.bin') { res.writeHead(200); return res.end(KEY); }
  if (u === '/live.m3u8') {
    res.writeHead(200);
    return res.end('#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n/high/seg0.ts\n');
  }
  if (u === '/fmp4.m3u8') {
    res.writeHead(200);
    let s = '#EXTM3U\n#EXT-X-MAP:URI="/init.mp4"\n';
    for (let i = 0; i < 10; i++) s += `#EXTINF:4,\n/plain/seg${i}.m4s\n`;
    return res.end(s + '#EXT-X-ENDLIST\n');
  }
  if (u === '/init.mp4') { res.writeHead(200); return res.end(INIT); }
  let m = /^\/plain\/seg(\d+)\.m4s$/.exec(u);
  if (m) { res.writeHead(200); return res.end(plain[+m[1]]); }
  m = /^\/high\/seg(\d+)\.ts$/.exec(u);
  if (m) {
    segHits++;
    if (flakey && Math.random() < 0.15) return res.destroy();
    res.writeHead(200, { 'Content-Type': 'video/mp2t' });
    // 慢一点，好测暂停
    const buf = enc[+m[1]];
    setTimeout(() => res.end(buf), 40);
    return;
  }
  res.writeHead(404); res.end();
});

const waitFor = (m, id, pred, ms = 60000) =>
  new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('timeout')), ms);
    const h = (list) => { const t = list.find((x) => x.id === id); if (t && pred(t)) { clearTimeout(to); m.off('update', h); resolve(t); } };
    m.on('update', h);
  });
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'idw-hls-'));
  const dl = path.join(tmp, 'dl');

  const p = await probeHls(`${base}/master.m3u8`);
  assert.strictEqual(p.resolution, '1920x1080');
  assert.strictEqual(p.segments, N);
  assert.strictEqual(p.encrypted, true);
  console.log(`✓ 识别主播放列表，自动选最高画质 ${p.resolution}，${p.segments} 个分片，时长 ${p.duration}s，已加密`);

  let m = new Manager(path.join(tmp, 'data'), dl);
  const a = m.add({ url: `${base}/master.m3u8`, filename: '测试视频', threads: 8, headers: { Referer: 'https://example.com/page' } });
  let t = await waitFor(m, a.id, (x) => ['done', 'error'].includes(x.state));
  assert.strictEqual(t.state, 'done', t.error);
  assert.strictEqual(t.filename, '测试视频.ts');
  assert.strictEqual(sha(path.join(dl, t.filename)), EXPECT);
  assert.strictEqual(refererSeen, 'https://example.com/page');
  assert(!fs.existsSync(path.join(dl, '测试视频.ts.dm.parts')));
  console.log('✓ 8 线程下载 + AES-128 解密（默认 IV 与显式 IV）+ 合并，校验通过；来源页请求头已带上');

  // 暂停 → 重启程序 → 续传，且已下的分片不重复下载
  m.updateSettings({ speedLimitKB: 1500 });
  const b = m.add({ url: `${base}/high/index.m3u8`, filename: 'resume.ts', threads: 4 });
  await waitFor(m, b.id, (x) => x.hls && x.hls.done >= 20);
  await m.pause(b.id);
  const doneBefore = m.find(b.id).hls.done;
  await m.shutdown();
  segHits = 0;
  m = new Manager(path.join(tmp, 'data'), dl);
  m.updateSettings({ speedLimitKB: 0 });
  m.start(b.id);
  t = await waitFor(m, b.id, (x) => ['done', 'error'].includes(x.state));
  assert.strictEqual(t.state, 'done', t.error);
  assert.strictEqual(sha(path.join(dl, 'resume.ts')), EXPECT);
  assert(segHits <= N - doneBefore + 4, `重复下载了分片：${segHits}`);
  console.log(`✓ 暂停于 ${doneBefore}/${N} 分片，重启后只下剩下的 ${segHits} 个，校验通过`);

  // 随机断线
  flakey = true;
  const c = m.add({ url: `${base}/high/index.m3u8`, filename: 'flakey', threads: 8 });
  t = await waitFor(m, c.id, (x) => ['done', 'error'].includes(x.state), 120000);
  flakey = false;
  assert.strictEqual(t.state, 'done', t.error);
  assert.strictEqual(sha(path.join(dl, 'flakey.ts')), EXPECT);
  console.log('✓ 15% 分片随机断线，自动重试后校验通过');

  // 没有 .m3u8 扩展名，靠 Content-Type 识别
  const d = m.add({ url: `${base}/play?id=7`, threads: 8 });
  t = await waitFor(m, d.id, (x) => ['done', 'error'].includes(x.state));
  assert.strictEqual(t.state, 'done', t.error);
  assert.strictEqual(t.kind, 'hls');
  assert.strictEqual(sha(path.join(dl, t.filename)), EXPECT);
  console.log(`✓ 无扩展名的链接按 Content-Type 自动识别为视频流（保存为 ${t.filename}）`);

  // fMP4 → .mp4
  const e = m.add({ url: `${base}/fmp4.m3u8`, filename: 'clip' });
  t = await waitFor(m, e.id, (x) => ['done', 'error'].includes(x.state));
  assert.strictEqual(t.filename, 'clip.mp4');
  assert.strictEqual(sha(path.join(dl, 'clip.mp4')), EXPECT_FMP4);
  console.log('✓ fMP4 视频流（EXT-X-MAP）合并为 .mp4，校验通过');

  // 直播流
  const f = m.add({ url: `${base}/live.m3u8` });
  t = await waitFor(m, f.id, (x) => ['done', 'error'].includes(x.state));
  assert.strictEqual(t.state, 'error');
  console.log(`✓ 直播流给出明确提示：“${t.error}”`);

  await m.shutdown();
  server.close();
  console.log('全部通过');
  process.exit(0);
})().catch((e) => { console.error('✗', e); process.exit(1); });
