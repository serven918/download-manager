'use strict';
// 复制地址识别测试：node test/linkdetect.test.js
const http = require('http');
const assert = require('assert');
const { classifyUrl } = require('../src/engine/linkdetect');
const { DEFAULT_SETTINGS } = require('../src/engine/manager');

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/download?id=')) {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="report.bin"', 'Content-Length': 100 });
    return res.end(Buffer.alloc(100));
  }
  if (req.url === '/get/song') { res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': 10 }); return res.end(Buffer.alloc(10)); }
  if (req.url === '/get/video') { res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': 10 }); return res.end(Buffer.alloc(10)); }
  if (req.url === '/stream') { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); return res.end('#EXTM3U\n'); }
  if (req.url === '/api/data') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{}'); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<html>网页</html>');
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const b = `http://127.0.0.1:${server.address().port}`;
  const s = { ...DEFAULT_SETTINGS, clipboardSmart: true };
  const cases = [
    [`${b}/files/setup.exe`, 'file', '有扩展名的安装包'],
    [`${b}/movie/a.MP4?token=1`, 'file', '大写扩展名 + 参数'],
    [`${b}/live/index.m3u8`, 'hls', 'm3u8 视频流'],
    [`${b}/music/歌曲.flac`, 'file', '无损音乐 .flac'],
    [`${b}/old/movie.rmvb`, 'file', '视频 .rmvb'],
    [`${b}/voice/note.opus`, 'file', '音频 .opus'],
    [`${b}/get/song`, 'file', '无扩展名，内容是音频'],
    [`${b}/download?id=123`, 'file', '无扩展名，服务器说是附件'],
    [`${b}/get/video`, 'file', '无扩展名，内容是视频'],
    [`${b}/stream`, 'hls', '无扩展名，内容是 m3u8'],
    [`${b}/news/today`, null, '无扩展名的普通网页'],
    [`${b}/api/data`, null, 'JSON 接口'],
    [`${b}/index.html`, null, '.html 网页（不访问）'],
    [`${b}/page.php?id=1`, null, '.php 网页（不访问）'],
    ['ftp://example.com/a.zip', null, '非 http 地址'],
    ['随便一段文字', null, '普通文字'],
  ];
  for (const [url, want, label] of cases) {
    const r = await classifyUrl(url, s);
    assert.strictEqual(r ? r.kind : null, want, `${label}：${url}`);
    console.log(`✓ ${label} → ${want ? (want === 'hls' ? '视频流' : '下载') : '忽略'}`);
  }
  const off = await classifyUrl(`${b}/download?id=1`, { ...s, clipboardSmart: false });
  assert.strictEqual(off, null);
  console.log('✓ 关闭智能识别后，无扩展名地址不访问、不下载');
  server.close();
  console.log('全部通过');
  process.exit(0);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });
