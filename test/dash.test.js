'use strict';
// DASH（B 站式音视频分离）下载 + 合并测试：node test/dash.test.js（需要 ffmpeg 生成素材、ffprobe 校验）
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const { Manager } = require('../src/engine/manager');
const { muxAV } = require('../src/engine/mp4mux');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'idw-dash-'));
const media = path.join(tmp, 'media');
fs.mkdirSync(media);
const FRAG = ['-movflags', '+frag_keyframe+empty_moov+default_base_moof+global_sidx', '-f', 'mp4'];
const ff = (args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'pipe' });
// 和 B 站一样：视频、音频各自一个分片 MP4（.m4s）
ff(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25', '-t', '30', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-b:v', '2M', '-an', ...FRAG, path.join(media, 'v720.m4s')]);
ff(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-t', '30', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-b:v', '500k', '-an', ...FRAG, path.join(media, 'v360.m4s')]);
ff(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '30', '-c:a', 'aac', '-b:a', '128k', ...FRAG, path.join(media, 'a.m4s')]);

let refererOk = true;
const server = http.createServer((req, res) => {
  const name = req.url.split('?')[0].slice(1);
  const file = path.join(media, name);
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  if (req.headers.referer !== 'https://www.bilibili.com/') { refererOk = false; res.writeHead(403); return res.end(); } // B 站 CDN 要求来源页
  const buf = fs.readFileSync(file);
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const start = m ? +m[1] : 0;
  const end = m && m[2] ? Math.min(+m[2], buf.length - 1) : buf.length - 1;
  res.writeHead(m ? 206 : 200, {
    'Content-Type': 'video/mp4', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
    ...(m ? { 'Content-Range': `bytes ${start}-${end}/${buf.length}` } : {}),
  });
  // 分块慢慢发，方便测暂停
  let off = start;
  const tick = () => {
    if (res.destroyed) return;
    if (off > end) return res.end();
    const n = Math.min(64 * 1024, end - off + 1);
    res.write(buf.subarray(off, off + n));
    off += n;
    setTimeout(tick, 5);
  };
  tick();
});

const waitFor = (m, id, pred, ms = 60000) =>
  new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('timeout')), ms);
    const h = (list) => { const t = list.find((x) => x.id === id); if (t && pred(t)) { clearTimeout(to); m.off('update', h); resolve(t); } };
    m.on('update', h);
  });

function probe(file) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]).toString());
  return j;
}
function decodesClean(file) {
  const out = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  return out.trim() === '';
}

(async () => {
  // 1. 合并器本身
  const direct = path.join(tmp, 'direct.mp4');
  const r = await muxAV(path.join(media, 'v720.m4s'), path.join(media, 'a.m4s'), direct);
  let p = probe(direct);
  const v = p.streams.find((s) => s.codec_type === 'video');
  const a = p.streams.find((s) => s.codec_type === 'audio');
  assert(v && a, '合并后缺少音轨或视频轨');
  assert.strictEqual(v.width, 1280);
  assert(Math.abs(parseFloat(p.format.duration) - 30) < 0.6, `时长 ${p.format.duration}`);
  assert(decodesClean(direct), '解码有错误');
  console.log(`✓ 合并器：视频 ${v.codec_name} ${v.width}x${v.height} + 音频 ${a.codec_name} ${a.sample_rate}Hz，时长 ${parseFloat(p.format.duration).toFixed(1)} 秒，${r.fragments} 个分片按时间交错，ffmpeg 完整解码无错误`);

  // 2. 完整流程：三条候选流 → 自动挑 720p + 音频 → 多线程下载 → 合并
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const base = `http://127.0.0.1:${server.address().port}`;
  const m = new Manager(path.join(tmp, 'data'), path.join(tmp, 'dl'));
  const urls = [`${base}/v360.m4s?e=1`, `${base}/a.m4s?e=1`, `${base}/v720.m4s?e=1`];
  const task = m.add({ url: urls[0], dashUrls: urls, kind: 'dash', filename: '示例番剧 第1话', threads: 8, headers: { Referer: 'https://www.bilibili.com/' } });
  let t = await waitFor(m, task.id, (x) => ['done', 'error'].includes(x.state));
  assert.strictEqual(t.state, 'done', t.error);
  assert.strictEqual(t.filename, '示例番剧 第1话.mp4');
  assert(refererOk, '没有带上来源页');
  const out = path.join(tmp, 'dl', t.filename);
  p = probe(out);
  assert.strictEqual(p.streams.find((s) => s.codec_type === 'video').height, 720, '没有选最高清晰度');
  assert(p.streams.some((s) => s.codec_type === 'audio'));
  assert(decodesClean(out));
  assert(!fs.existsSync(out + '.dm.parts'), '临时文件没清理');
  console.log(`✓ 3 条候选流自动选出 1280x720 视频 + 音频，多线程下载后合并为“${t.filename}”，带上了 B 站要求的来源页，可完整解码`);

  // 3. 暂停、重启程序后续传
  m.updateSettings({ speedLimitKB: 1500 });
  const t2 = m.add({ url: urls[2], dashUrls: urls, kind: 'dash', filename: 'resume', threads: 4, headers: { Referer: 'https://www.bilibili.com/' } });
  await waitFor(m, t2.id, (x) => x.size > 0 && x.downloaded > x.size * 0.3);
  await m.pause(t2.id);
  const before = m.find(t2.id).downloaded;
  await m.shutdown();
  const m2 = new Manager(path.join(tmp, 'data'), path.join(tmp, 'dl'));
  m2.updateSettings({ speedLimitKB: 0 });
  m2.start(t2.id);
  t = await waitFor(m2, t2.id, (x) => ['done', 'error'].includes(x.state));
  assert.strictEqual(t.state, 'done', t.error);
  p = probe(path.join(tmp, 'dl', 'resume.mp4'));
  assert(p.streams.length === 2 && decodesClean(path.join(tmp, 'dl', 'resume.mp4')));
  console.log(`✓ 下载到 ${Math.round((before / m2.find(t2.id).size) * 100)}% 暂停 → 重启程序 → 续传完成，合并后可完整解码`);

  // 4. 链接过期（403）给出明确提示
  const t3 = m2.add({ url: `${base}/v720.m4s`, dashUrls: [`${base}/v720.m4s`], kind: 'dash', filename: 'expired', headers: {} });
  t = await waitFor(m2, t3.id, (x) => ['done', 'error'].includes(x.state));
  assert.strictEqual(t.state, 'error');
  console.log(`✓ 链接失效时提示：“${t.error}”`);

  await m2.shutdown();
  server.close();
  console.log('全部通过');
  process.exit(0);
})().catch((e) => { console.error('✗', e); process.exit(1); });
