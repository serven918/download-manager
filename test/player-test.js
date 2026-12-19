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
// 假的 GitHub：收“上传日志”
const ghGot = [];
const document_hasLogset = (rows) => rows.some((r) => /上传日志的设置/.test(r));
const ghSrv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { ghGot.push({ m: req.method, u: req.url, auth: req.headers.authorization, body: b }); res.writeHead(201, { 'Content-Type': 'application/json' }); res.end('{"content":{"html_url":"x"}}'); }); });
const ghPort = 47000 + Math.floor(Math.random() * 900);
ghSrv.listen(ghPort, '127.0.0.1');
ghSrv.unref();
process.env.DM_LOGUP_API = 'http://127.0.0.1:' + ghPort;
// 测试里用假的作者日志仓库（密钥是假的，传到上面那个假 GitHub）
{ const d = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'dmlk-')); require('fs').writeFileSync(require('path').join(d, 'logkey.dat'), require('../player/logupload').pack({ repo: 'serven918/dm-logs', branch: 'main', token: 'github_pat_testtesttesttesttest' })); process.env.DM_LOGUP_BUILTIN_DIR = d; }

// 假的 Chrome：装了一个扩展（往网页里加标记，带弹出窗口）
const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';
function makeExt(dir, name, mark, rich) {
  fs.mkdirSync(path.join(dir, '_locales', 'zh_CN'), { recursive: true });
  const man = { manifest_version: 3, name: '__MSG_n__', version: '1.2.3', description: '__MSG_d__', default_locale: 'zh_CN',
    action: { default_popup: 'popup.html' }, content_scripts: [{ matches: ['<all_urls>'], js: ['cs.js'], run_at: 'document_end' }] };
  let cs = `document.documentElement.dataset.${mark} = '1';`;
  if (rich) {
    // 像沉浸式翻译、AdGuard 那样：后台一启动就用右键菜单、图标角标、定时器（Electron 没有这些），还带拦截规则
    Object.assign(man, { permissions: ['storage', 'contextMenus', 'alarms', 'declarativeNetRequest', 'webRequest', 'cookies', 'downloads', 'offscreen', 'userScripts', 'privacy', 'notifications', 'sidePanel'], background: { service_worker: 'bg/sw.js', type: 'module' },
      declarative_net_request: { rule_resources: [{ id: 'r1', enabled: true, path: 'rules.json' }, { id: 'r2', enabled: false, path: 'off.json' }] } });
    fs.mkdirSync(path.join(dir, 'bg'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'bg', 'sw.js'), `const R = {};
chrome.contextMenus.create({ id: 'x', title: '翻译“%s”', contexts: [chrome.contextMenus.ContextType.SELECTION] });
chrome.contextMenus.onClicked.addListener((info) => { R.menu = info.selectionText; });
chrome.action.setBadgeText({ text: '1' });
chrome.alarms.create('tick', { periodInMinutes: 60 });
chrome.declarativeNetRequest.updateDynamicRules({ addRules: [] }).then(() => {});
(async () => {
  try { await chrome.cookies.set({ url: 'http://127.0.0.1/', name: 'dmc', value: '42' }); R.cookie = (await chrome.cookies.get({ url: 'http://127.0.0.1/', name: 'dmc' })).value; } catch (e) { R.cookie = 'err:' + e.message; }
  try { const st = await chrome.storage.local.get('dlDone'); if (!st.dlDone) { R.dl = await chrome.downloads.download({ url: 'data:text/plain;base64,' + btoa('hello'), filename: 'ext-export.txt' }); await chrome.storage.local.set({ dlDone: 1 }); } } catch (e) { R.dl = 'err:' + e.message; }
  try { await chrome.offscreen.createDocument({ url: 'off.html', reasons: ['DOM_PARSER'], justification: 't' }); R.off = await chrome.offscreen.hasDocument(); } catch (e) { R.off = 'err:' + e.message; }
  try { await chrome.userScripts.register([{ id: 'u1', matches: ['*://*/ext-page*'], js: [{ code: "document.documentElement.dataset.us = '1'" }] }]); R.us = (await chrome.userScripts.getScripts()).length; } catch (e) { R.us = 'err:' + e.message; }
  try { R.priv = (await chrome.privacy.network.webRTCIPHandlingPolicy.get({})).levelOfControl; } catch (e) { R.priv = 'err:' + e.message; }
  try { await chrome.storage.sync.set({ s1: 7 }); R.sync = (await chrome.storage.sync.get('s1')).s1; } catch (e) { R.sync = 'err:' + e.message; }
  R.has = ('onCommand' in chrome.commands) && typeof chrome.commands.onCommand.addListener;
  R.ready = true;
})();
chrome.runtime.onMessage.addListener((m, s, reply) => { reply(m === 'report' ? R : 'pong:' + typeof chrome.notifications.create); });`);
    fs.writeFileSync(path.join(dir, 'off.html'), '<meta charset="utf-8"><p>离屏页面</p>');
    fs.writeFileSync(path.join(dir, 'rules.json'), JSON.stringify([
      { id: 1, priority: 1, action: { type: 'block' }, condition: { urlFilter: '/track-zz.js', resourceTypes: ['script'] } },
      { id: 2, priority: 1, action: { type: 'block' }, condition: { urlFilter: '||127.0.0.1^*/img-zz', resourceTypes: ['image'] } },
      { id: 3, priority: 2, action: { type: 'allow' }, condition: { urlFilter: '/img-zz-ok', resourceTypes: ['image'] } }]));
    fs.writeFileSync(path.join(dir, 'off.json'), JSON.stringify([{ id: 1, action: { type: 'block' }, condition: { urlFilter: '/files/' } }]));
    cs += `chrome.runtime.sendMessage('ping', (r) => { document.documentElement.dataset.${mark}Reply = String(r); });
window.__report = () => chrome.runtime.sendMessage('report', (r) => { document.documentElement.dataset.report = JSON.stringify(r); });
setTimeout(window.__report, 800);
document.addEventListener('dm-report', () => window.__report());`;
  }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(man));
  fs.writeFileSync(path.join(dir, '_locales', 'zh_CN', 'messages.json'), JSON.stringify({ n: { message: name }, d: { message: '测试用的扩展' } }));
  fs.writeFileSync(path.join(dir, 'cs.js'), cs);
  fs.writeFileSync(path.join(dir, 'popup.html'), '<meta charset="utf-8"><body style="width:220px;height:90px;margin:0;font:14px sans-serif"><b>扩展弹窗</b></body>');
}
const chromeDir = path.join(tmp, 'chrome');
makeExt(path.join(chromeDir, 'Default', 'Extensions', EXT_ID, '1.2.3_0'), '网页标记助手', 'markA');
process.env.DMP_CHROME_DIR = chromeDir;
// 假的 Chrome 书签：书签栏里两个、文件夹里一个
fs.writeFileSync(path.join(chromeDir, 'Default', 'Bookmarks'), JSON.stringify({ roots: {
  bookmark_bar: { type: 'folder', name: '书签栏', children: [{ type: 'url', name: '哔哩哔哩', url: 'https://www.bilibili.com/' }, { type: 'url', name: 'GitHub', url: 'https://github.com/' },
    { type: 'folder', name: '工具', children: [{ type: 'url', name: '翻译', url: 'https://fanyi.baidu.com/' }, { type: 'url', name: '本地页', url: 'chrome://settings' }] }] },
  other: { type: 'folder', name: '其他书签', children: [] } } }));
// 假的网上应用店：返回 crx3 文件
const storeExt = path.join(tmp, 'store-ext');
makeExt(storeExt, '应用店扩展', 'markB', true);
require('child_process').execFileSync('python3', ['-c', `import zipfile,os,sys
z=zipfile.ZipFile(sys.argv[2],'w',zipfile.ZIP_DEFLATED)
for r,d,f in os.walk(sys.argv[1]):
  for x in f: p=os.path.join(r,x); z.write(p, os.path.relpath(p, sys.argv[1]))
z.close()`, storeExt, path.join(tmp, 'store.zip')]);
const zipBuf = fs.readFileSync(path.join(tmp, 'store.zip'));
const crx = Buffer.concat([Buffer.from('Cr24'), Buffer.from([3, 0, 0, 0, 0, 0, 0, 0]), zipBuf]);

const results = [];
const check = (ok, msg) => { results.push(ok); console.log((ok ? '✓ ' : '✗ ') + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 假的 DM：收到交过来的下载
const toDM = [];
const dmPaths = [];
http.createServer((req, res) => {
  dmPaths.push(req.url);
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
      <script src="http://localhost:${site.address().port}/ads/banner.js"></script>
      </body>`);
  }
  if (u === '/ext-page') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<!doctype html><title>扩展测试页</title><body><script src="/track-zz.js"></script><img id="i1" src="/img-zz.png"><img id="i2" src="/img-zz-ok.png"></body>');
  }
  if (u === '/track-zz.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end("document.documentElement.dataset.track='1'"); }
  if (u.startsWith('/img-zz')) {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    return res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  }
  // 像河马剧场的连续剧网页：分页 1-6 / 7-12，正在放的那一集是图标，第 10 集起带锁；点一集换视频
  // 假的谷歌翻译：返回“【译】原文”
  if (u.startsWith('/tr?')) {
    const q = new URL(u, 'http://x').searchParams.get('q') || '';
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify([[['【译】' + q, q]], null, 'en']));
  }
  // 像 Instagram 的信息流：第二条帖子账号名旁边写着“광고”（广告），第三条正文里提到“광고”不是广告
  if (u.startsWith('/feed')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    const post = (id, label, body) => `<article id="${id}" style="display:block;height:400px"><div><span>someone</span>${label ? '<div><span>' + label + '</span></div>' : ''}</div><div style="height:300px">${body}</div><p style="margin-top:20px"><span>광고</span></p></article>`;
    return res.end('<!doctype html><meta charset="utf-8"><title>feed</title>' + post('p1', '', 'hello friends') + post('p2', '광고', 'buy now buy now') + post('p3', '', 'normal post'));
  }
  // 像 TikTok 网页：视频上面盖着“打开 App”的弹窗 + 半透明遮罩，还锁住了滚动；顶上的“앱 열기”小按钮不算弹窗
  if (u.startsWith('/nag')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<!doctype html><meta charset="utf-8"><title>nag</title><style>html,body{overflow:hidden;margin:0}</style><div id="top"><button>앱 열기</button></div><div id="player" style="position:fixed;inset:0"><video id="v" muted src="/media/a.mp4" style="width:320px;height:180px"></video></div><div id="mask" style="position:fixed;inset:0;background:rgba(0,0,0,.6)"></div><div id="dlg" style="position:fixed;left:20px;right:20px;top:30%"><div><b>TikTok</b><h3>모든 앱 경험을 해보세요</h3><button>TikTok 열기</button></div></div>');
  }
  // 像 Instagram 的帖子：视频下面一排点赞、评论、分享、保存
  // 像 Instagram 往下刷：网页过一会儿去读帖子数据（里面夹着一条广告），读完把帖子画出来
  if (u.startsWith('/graphql/query')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('for (;;);' + JSON.stringify({ data: { xdt_api__v1__feed__timeline__connection: { edges: [{ node: { media: { id: 'm1', code: 'a' } } }, { node: { ad: { ad_id: '99', tracking_token: 'x' }, media: { id: 'ad1' } } }, { node: { media: { id: 'm2', code: 'b' } } }] } } }));
  }
  if (u.startsWith('/igfeed')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><meta charset="utf-8"><title>igfeed</title><script>window.__dmIgAdTest=1;setTimeout(function(){fetch('/graphql/query').then(function(r){return r.text()}).then(function(t){var o=JSON.parse(t.replace('for (;;);',''));window.__ids=o.data.xdt_api__v1__feed__timeline__connection.edges.map(function(e){return e.node.media.id});var x=new XMLHttpRequest();x.open('POST','/graphql/query');x.onload=function(){window.__ids2=JSON.parse(x.responseText.replace('for (;;);','')).data.xdt_api__v1__feed__timeline__connection.edges.map(function(e){return e.node.media.id})};x.send()})},1500)</script><p>feed</p>`);
  }
  if (u.startsWith('/igpost')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><meta charset="utf-8"><title>ig</title><script>window.__dmIgTest=1</script><article><video id="v" muted src="/media/${encodeURIComponent('第01集.mp4')}" style="width:480px;height:270px;display:block"></video>
<section id="bar" style="display:flex"><span><button aria-label="like"><svg aria-label="Like" width="24" height="24"></svg></button></span><span style="flex:1"></span><div><div role="button" id="save"><svg aria-label="收藏" width="24" height="24"></svg></div></div></section></article>`);
  }
  // 像芒果TV：网站顶栏固定在上面，视频上半截被顶栏盖住
  if (u.startsWith('/hdrcover')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><meta charset="utf-8"><title>cover</title><style>body{margin:0}#hdr{position:fixed;top:0;left:0;right:0;height:80px;background:#111;z-index:10}</style><div id="hdr">顶栏 搜索</div><div style="height:30px"></div><video id="v" muted src="/media/${encodeURIComponent('第01集.mp4')}" style="width:640px;height:360px;display:block;margin-left:20px"></video><div style="height:2000px"></div>`);
  }
  if (u.startsWith('/english')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<!doctype html><meta charset="utf-8"><title>English page</title><h1>Hello world</h1><p>The quick brown fox jumps over the lazy dog.</p><p>这一段本来就是中文，不用翻译。</p><ul><li>First item</li><li>Second item</li></ul><pre>code stays</pre>');
  }
  // 像芒果TV：选集只列出 1~20，写着“60集全”，点“更多选集”后才出来 21~60
  // 连续剧网页：写着“更新至 5 集”，有 1～5 集的按钮
  if (u.startsWith('/serupd')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><meta charset="utf-8"><title>测试剧</title><div class="hd"><b>选集</b><span>更新至 5 集</span></div><div id="g">${[1, 2, 3, 4, 5].map((i) => `<div class="ep">${i}</div>`).join('')}</div>`);
  }
  // 网页上只列出第 1 集（其余的要去 App 里看），选集旁边写着“更新至 17 集”
  // 像 Instagram：第二条帖子是广告（在屏幕上）
  if (u.startsWith('/igadfeed')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    const post = (id, label) => `<article id="${id}" style="display:block;height:420px;border:1px solid #ddd"><div><span>someone</span>${label ? '<div><span>' + label + '</span></div>' : ''}</div><div style="height:300px">photo</div></article>`;
    return res.end('<!doctype html><meta charset="utf-8"><title>igad</title><script>window.__dmIgFeedTest=1</script>' + post('p1', '') + post('p2', 'Sponsored') + post('p3', ''));
  }
  if (u.startsWith('/only1')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><meta charset="utf-8"><title>只有一集</title><div class="hd"><b>选集</b><span>更新至17集</span></div><div id="g"><div class="ep" style="display:inline-block;width:44px;height:44px">01</div></div><p>评论（0）</p>`);
  }
  if (u.startsWith('/more60')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><meta charset="utf-8"><title>更多选集</title><div class="hd"><b>选集</b><span>60集全 ›</span></div><div id="g"></div><button id="more">更多选集</button>
<script>function draw(n){var g=document.getElementById('g');g.innerHTML='';for(var i=1;i<=n;i++){var d=document.createElement('div');d.className='ep';d.textContent=i;g.appendChild(d);}}draw(20);document.getElementById('more').onclick=function(){draw(60);this.remove();};</script>`);
  }
  if (u.startsWith('/series')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><meta charset="utf-8"><title>测试连续剧</title><video id="v" muted autoplay src="/media/ser-1.mp4" style="width:320px;height:180px"></video>
<div><span class="tab">1-6</span> | <span class="tab">7-12</span></div><div id="g"></div>
<script>var cur=1,pg=0,R=[[1,6],[7,12]];function draw(){var g=document.getElementById('g');g.innerHTML='';for(var n=R[pg][0];n<=R[pg][1];n++){var d=document.createElement('div');d.className='ep'+(n===cur?' active':'');d.innerHTML=n===cur?'<i class="bars"></i>':'<span>'+n+'</span>'+(n>=10?'<i class="icon-lock"></i>':'');(function(n){d.onclick=function(){if(n>=10)return;cur=n;document.getElementById('v').src='/media/ser-'+n+'.mp4';draw();};})(n);g.appendChild(d);}}
document.querySelectorAll('.tab').forEach(function(t,i){t.onclick=function(){pg=i;draw();};});draw();</script>`);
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
  if (u === '/media-page') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><title>音乐和视频流 - 测试站</title><body><h2>音乐和视频流</h2>
      <audio src="/audio/song.mp3" controls autoplay muted></audio>
      <script>fetch('/hls/index.m3u8')</script>
      <div id="appad" style="position:fixed;right:10px;bottom:10px;width:120px;height:130px;background:#ffcc00;border-radius:12px;text-align:center">
        <img src="/files/x.png" width="60"><div>下载 APP</div><span>✕</span></div></body>`);
  }
  if (u === '/audio/song.mp3') { const buf = fs.readFileSync(path.join(media, '歌曲.mp3')); res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': buf.length }); return res.end(buf); }
  if (u.startsWith('/hls/')) {
    const f = path.join(media, 'hls', path.basename(u.split('?')[0]));
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': f.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t' });
    return res.end(fs.readFileSync(f));
  }
  // 假的 GitHub：DM-player 检查更新
  if (u.startsWith('/upd/player/package.json')) { res.writeHead(200); return res.end('{"version":"9.9.9"}'); }
  if (u.startsWith('/upd/player/CHANGELOG.md')) { res.writeHead(200); return res.end('# DM-player 更新日志\n\n## 9.9.9（2026-12-13）\n\n- 新功能甲\n- 新功能乙\n'); }
  if (u.startsWith('/dl/DM-player-Setup-9.9.9.exe')) { res.writeHead(200, { 'Content-Length': 200000 }); return res.end(Buffer.alloc(200000, 1)); }
  if (u === '/wide') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<!doctype html><title>很宽的网页</title><body style="margin:0"><div style="width:1800px;height:300px;background:linear-gradient(90deg,#c7e9ff,#ffd6e7)">这个网页宽 1800 像素</div></body>'); }
  if (u.startsWith('/crx')) { res.writeHead(200, { 'Content-Type': 'application/x-chrome-extension' }); return res.end(crx); }
  if (u.startsWith('/files/')) { res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="setup.zip"' }); return res.end(Buffer.alloc(1024)); }
  if (u.startsWith('/ads/')) { adHits++; res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end('window.__ad=1'); }
  res.writeHead(404); res.end();
}).listen(0, '127.0.0.1');
let adHits = 0;

site.on('listening', () => {
  process.env.DMP_UPDATE_RAW = `http://127.0.0.1:${site.address().port}/upd`;
  process.env.DMP_UPDATE_DL = `http://127.0.0.1:${site.address().port}/dl`;
  process.env.DMP_CRX_URL = `http://127.0.0.1:${site.address().port}/crx`;
  process.env.DMP_TR_GOOGLE = `http://127.0.0.1:${site.address().port}/tr`; // 假的翻译服务
});
require(path.join(__dirname, '..', 'player', 'main.js'));

app.whenReady().then(async () => {
  await sleep(2500);
  const win = global.__dmpWin;
  // 播放器页面里的报错打印出来，测试失败时好查
  win.webContents.on('console-message', (_e, level, msg, line, src) => { if (level >= 3) console.log(`[页面报错] ${msg}（${String(src).split('/').pop()}:${line}）`); });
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
    const p1 = await js(`({ n: Number(document.getElementById('plVidN').textContent || 0) + Number(document.getElementById('plAudN').textContent || 0), nv: document.getElementById('plVidN').textContent, na: document.getElementById('plAudN').textContent, cur: document.querySelector('.pli.cur .m div')?.textContent, t: document.getElementById('video').currentTime, sub: document.getElementById('subtitle').textContent, w: document.getElementById('video').videoWidth })`);
    check(p1.n === 4 && p1.cur === '第01集.mp4', `打开“第01集.mp4”：同文件夹的 ${p1.n} 个视频 / 音频自动加入播放列表（影视 ${p1.nv} 个、音频 ${p1.na} 个）`);
    check(p1.t > 0.5 && p1.w === 640, `mp4 正常播放（已播到 ${p1.t.toFixed(1)} 秒，画面 ${p1.w} 宽）`);
    // 单击画面：左右两边不暂停（只显示控制栏），中间才暂停 / 播放；右上角一直有时间
    const clickAt = (fx) => js(`(() => { const s = document.getElementById('stage').getBoundingClientRect(); document.getElementById('video').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: s.left + s.width * ${fx}, clientY: s.top + s.height / 2 })); })()`);
    await clickAt(0.1); await sleep(400);
    const leftPaused = await js(`document.getElementById('video').paused`);
    await clickAt(0.9); await sleep(400);
    const rightPaused = await js(`document.getElementById('video').paused`);
    await clickAt(0.5); await sleep(400);
    const midPaused = await js(`document.getElementById('video').paused`);
    await clickAt(0.5); await sleep(400);
    const clockTxt = await js(`document.getElementById('stageClock').textContent`);
    check(!leftPaused && !rightPaused && midPaused && !(await js(`document.getElementById('video').paused`)), '单击画面：点左右两边不暂停，点中间才暂停 / 继续播放');
    check(/^\d\d:\d\d/.test(clockTxt) && await js(`getComputedStyle(document.getElementById('stageClock')).display !== 'none'`), `播放画面右上角一直显示时间（${clockTxt}）`);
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
    let dmToast = '';
    for (let i = 0; i < 12 && !/已交给 DM 下载/.test(dmToast); i++) { await sleep(250); dmToast = await js(`document.getElementById('toast').textContent`); }
    check(/已交给 DM 下载：setup\.zip/.test(dmToast), `交给 DM 后有提示：${dmToast}`);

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

    // 13. 双击标签页关闭
    await js(`makeTab('dm://newtab', { background: true })`);
    await sleep(300);
    const nTabs = await js(`tabs.length`);
    // 和真实双击一样：连按两下（第一下会重画标签栏，第二下点到的是新画出来的标签）
    await js(`document.querySelector('.tab:last-child').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))`);
    await sleep(120);
    await js(`document.querySelector('.tab:last-child').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))`);
    await sleep(300);
    check(await js(`tabs.length`) === nTabs - 1, `双击标签页：关闭这个标签页（${nTabs} 个 → ${await js('tabs.length')} 个）`);
    check(await js(`document.querySelector('.tab.pinned').draggable`) === false && await js(`document.querySelector('.tab:not(.pinned)').draggable`) === true, '网页标签按住拖动调整顺序；“DM 播放器”标签按住拖动是移动窗口');
    {
      const { ipcMain } = require('electron');
      win.maximize();
      await sleep(400);
      ipcMain.emit('win-drag', {}, 'start');
      ipcMain.emit('win-drag', {}, 'move');
      ipcMain.emit('win-drag', {}, 'end');
      await sleep(400);
      const unmax = !win.isMaximized();
      // 双击“DM 播放器”标签：最大化
      await js(`(() => { const p = document.querySelector('.tab.pinned'); p.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); document.dispatchEvent(new MouseEvent('mouseup', {})); })()`);
      await sleep(120);
      await js(`(() => { const p = document.querySelector('.tab.pinned'); p.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); document.dispatchEvent(new MouseEvent('mouseup', {})); })()`);
      await sleep(600);
      const got = (global.__dmpWinDrag || []).join(',');
      check(unmax && got.endsWith('start,move,end,max'), `按住“DM 播放器”拖动：最大化的窗口先还原再跟着鼠标走；双击“DM 播放器”标签发出最大化 / 还原（收到：${got}）`);
      win.unmaximize();
      await sleep(300);
    }

    // 14. 地址栏后面的历史记录、书签：下拉打开
    await js(`navigate('http://127.0.0.1:${site.address().port}/', active.pinned ? null : active)`);
    await sleep(1500);
    await js(`document.getElementById('btnHist').click()`);
    await sleep(300);
    const hd = await js(`({ open: !document.getElementById('dropdown').hidden, rows: document.querySelectorAll('#dropdown .dd-row').length, groups: [...document.querySelectorAll('#dropdown .dd-group')].map(x => x.textContent) })`);
    check(hd.open && hd.rows >= 2 && hd.groups.includes('今天'), `点地址栏后面的“历史记录”：下拉列出 ${hd.rows} 条（按今天 / 昨天分组）`);
    await shot('b-dd-history.png');
    await js(`document.getElementById('btnBm').click()`);
    await sleep(300);
    const bd = await js(`({ rows: [...document.querySelectorAll('#dropdown .dd-row .dd-t')].map(x => x.textContent), star: document.querySelector('#dropdown [data-a=star]')?.textContent })`);
    check(bd.rows.length === 1 && /第6集/.test(bd.rows[0]) && /收藏本页/.test(bd.star || ''), `点“书签”：下拉列出书签“${bd.rows[0]}”，可以收藏本页`);
    await shot('b-dd-bookmarks.png');
    await js(`document.querySelector('#dropdown .dd-row').click()`);
    await sleep(1200);
    check(/第6集|ep6/.test(await js('active.url + active.title')), '点下拉里的书签：打开这个网页');
    await js(`closeDropdown()`);

    // 15. 网页里的视频、音频：DM-player 自己下载（普通文件和 m3u8 视频流）
    const dlDir = path.join(tmp, 'dl');
    await js(`saveSettings({ downloadDir: ${JSON.stringify(dlDir)} })`);
    await js(`navigate('http://127.0.0.1:${site.address().port}/media-page', active)`);
    await sleep(3000);
    await js(`document.getElementById('btnSniff').click()`);
    await sleep(1500);
    const kinds = await js(`[...document.querySelectorAll('#dropdown .dd-media .kind')].map(x => x.textContent)`);
    check(kinds.includes('音频') && kinds.includes('视频流'), `“视频”按钮下拉列出本页的视频和音频：${kinds.join('、')}`);
    await shot('b-dd-media.png');
    // 和安卓一样：视频流读出时长；按检测到的先后排
    const labs = await js(`[...document.querySelectorAll('#dropdown .dd-media')].map(x => x.querySelector('.dd-u').textContent)`);
    check(labs.some((x) => /时长 0:2\d/.test(x)), `视频流读出了时长（和安卓一样显示）：${labs.join(' ｜ ')}`);
    // 清除重新检测：不用重新播放，只留正在播放（这里是最后加载）的那一个
    const before2 = await js(`active.sniffed.length`);
    await js(`document.querySelector('#dropdown [data-a=redetect]').click()`);
    await sleep(1500);
    const after2 = await js(`({ n: active.sniffed.length, rows: document.querySelectorAll('#dropdown .dd-media').length, all: active.seenAll.length })`);
    check(before2 >= 2 && after2.n === 1 && after2.rows === 1 && after2.all === before2, `“清除重新检测”：${before2} 个变成 ${after2.n} 个（加载过的 ${after2.all} 个都还记着，播放后会再检测到）`);
    // 恢复原来的列表，后面的下载测试要用
    await js(`active.sniffed = [...active.seenAll]; updateSniff(); closeDropdown()`);
    await js(`document.getElementById('btnSniff').click()`);
    await sleep(1500);
    const noSelfBtn = await js(`!document.querySelector('#dropdown [data-a=dl]') && !document.querySelector('#dropdown [data-all=dl]') && !!document.querySelector('#dropdown [data-a=dm]')`);
    check(noSelfBtn, '“视频”下拉里只有“DM 下载”，去掉了“下载”和“全部下载”');
    // DM 没开时“DM 下载”会改用 DM-player 自己下载：直接测这个下载功能
    await js(`(() => { const t = active; [...t.sniffed].forEach((s, i) => __dmpPanels.downloadMedia(t, s, i)); })()`);
    let dl = [];
    for (let i = 0; i < 60; i++) {
      await sleep(250);
      dl = await js(`[...__dmpPanels.dls.values()].map(d => ({ state: d.state, file: d.file || '', err: d.error || '' }))`);
      if (dl.length >= 2 && dl.every((d) => d.state !== 'running')) break;
    }
    const files = dl.filter((d) => d.state === 'done').map((d) => d.file);
    const mp3 = files.find((f) => f.endsWith('.mp3')), ts = files.find((f) => f.endsWith('.ts'));
    check(mp3 && fs.statSync(mp3).size === fs.statSync(path.join(media, '歌曲.mp3')).size, `下载音频：保存为 ${mp3 ? path.basename(mp3) : '（失败 ' + JSON.stringify(dl) + '）'}，大小和原文件一样（${mp3 ? fs.statSync(mp3).size : 0} / ${fs.statSync(path.join(media, '歌曲.mp3')).size}）`);
    check(ts && fs.statSync(ts).size === fs.readdirSync(path.join(media, 'hls')).filter((f) => f.endsWith('.ts')).reduce((n, f) => n + fs.statSync(path.join(media, 'hls', f)).size, 0), `下载 m3u8 视频流：两段合成一个文件 ${ts ? path.basename(ts) + '（' + fs.statSync(ts).size + ' 字节）' : '（失败）'}`);
    await js(`document.getElementById('btnDl').click()`);
    await sleep(300);
    check(await js(`document.querySelectorAll('#dropdown .dd-dl.done').length`) >= 2, '工具栏“下载”按钮：下拉显示下载进度和完成的文件（打开 / 文件夹）');
    await shot('b-dd-downloads.png');
    await js(`closeDropdown()`);

    // 15b. 全部交给 DM：一次交过去，文件名 DM-第1集、DM-第2集…
    await js(`document.getElementById('btnSniff').click()`);
    await sleep(1500);
    const rowsExt = await js(`[...document.querySelectorAll('#dropdown .dd-media')].map(x => x.dataset.ext)`);
    await shot('b-dd-media-all.png');
    await js(`closeDropdown()`);
    const dmBefore = toDM.length;
    await js(`document.getElementById('btnSniff').click()`);
    await sleep(1500);
    await js(`document.querySelector('#dropdown [data-all=dm]').click()`);
    await sleep(300);
    const askT = await js(`document.getElementById('mTitle').textContent`);
    await js(`(() => { const i = document.querySelector('#mBody input'); i.value = 'DM'; document.getElementById('mOk').click(); })()`);
    for (let i = 0; i < 20 && toDM.length < dmBefore + 1; i++) await sleep(250);
    const batch = toDM.slice(dmBefore);
    const dmNames = batch.length === 1 && batch[0].items ? batch[0].items.map((x) => x.filename) : batch.map((x) => x.filename);
    check(/全部下载/.test(askT) && batch.length === 1 && JSON.stringify(dmNames) === JSON.stringify(rowsExt.map((e, i) => `DM-第${i + 1}集.${e === 'm3u8' ? 'mp4' : e}`)) && batch[0].h['x-idw'] === '1', `“全部交给 DM”：一次交过去 ${dmNames.length} 个（不会只剩一个），按顺序，文件名 ${dmNames.join('、')}`);

    // 15c. 全部交给 DM 时名字后面选“无”：名字1、名字2…（接着已有的编），下面的提示跟着变
    {
      const before = toDM.length;
      await js(`document.getElementById('btnSniff').click()`);
      await sleep(1500);
      await js(`document.querySelector('#dropdown [data-all=dm]').click()`);
      await sleep(300);
      await js(`(() => { const i = document.querySelector('#mBody [data-key=name]'); i.value = 'DMX'; i.dispatchEvent(new Event('input')); const s = document.querySelector('#mBody [data-key=ep]'); s.value = 'none'; s.dispatchEvent(new Event('change')); })()`);
      const hintT = await js(`(document.querySelector('#mBody .ep-hint') || {}).textContent || ''`);
      await shot('b-dm-all-none.png');
      await js(`document.getElementById('mOk').click()`);
      for (let i = 0; i < 20 && toDM.length < before + 1; i++) await sleep(250);
      const b2 = toDM.slice(before);
      const n2 = b2.length === 1 && b2[0].items ? b2[0].items.map((x) => x.filename) : [];
      check(n2.length === rowsExt.length && JSON.stringify(n2.map((f) => f.replace(/\.\w+$/, ''))) === JSON.stringify(rowsExt.map((_e, i) => 'DMX' + (i + 1))) && /DMX1、DMX2/.test(hintT), `“全集下载”选“无”：文件名 ${n2.join('、')}（提示：${hintT.slice(-24)}）`);
      await js(`saveSettings({ epMode: 'ep' })`);
      // 再点一次全集下载（名字还是 DM）：前面已经下过的集都跳过，不再交给 DM
      const before3 = toDM.length;
      await js(`document.getElementById('btnSniff').click()`);
      await sleep(1500);
      await js(`document.querySelector('#dropdown [data-all=dm]').click()`);
      await sleep(300);
      await js(`(() => { const i = document.querySelector('#mBody [data-key=name]'); i.value = 'DM'; i.dispatchEvent(new Event('input')); })()`);
      const hint3 = await js(`(document.querySelector('#mBody .ep-hint') || {}).textContent || ''`);
      await js(`document.getElementById('mOk').click()`);
      await sleep(1500);
      check(toDM.length === before3 && /已经下过/.test(hint3) && /全部都已经下过了/.test(hint3), `全集下载跳过已经下过的集：${hint3}`);
    }

    // 15d. 网页里的视频右上角有下载图标：点一下只把这一个交给 DM
    {
      const before = toDM.length;
      const wjs = (code) => js(`document.querySelector('.page.active webview').executeJavaScript(${JSON.stringify(code)})`);
      await wjs(`(function(){var v=document.createElement('video');v.src=location.origin+'/media/'+encodeURIComponent('第01集.mp4');v.muted=true;v.style.cssText='width:480px;height:270px;display:block';document.body.prepend(v);scrollTo(0,0);return 1;})()`);
      await sleep(1500);
      const has = await wjs(`(function(){var b=document.querySelector('[aria-label="DM download"]');return b?getComputedStyle(b).display:'none';})()`);
      await shot('b-dl-icon.png');
      await wjs(`(function(){document.querySelector('[aria-label="DM download"]').click();return 1;})()`);
      for (let i = 0; i < 20 && toDM.length < before + 1; i++) await sleep(250);
      const one = toDM.slice(before);
      const u0 = one[0] ? decodeURIComponent((one[0].urls && one[0].urls[0]) || one[0].url || '') : '';
      check(has === 'flex' && one.length === 1 && !one[0].items && /第01集\.mp4$/.test(u0), `网页里视频右上角的下载图标：点一下只把这一个交给 DM（${one.length} 个：${one[0] ? (one[0].filename || '') : ''}）`);
    }

    // 15d1. 视频上半截被网站顶栏盖住：下载图标往下挪，落在视频画面上，不放在顶栏上
    {
      await js(`window.__prevTab = active; makeTab('http://127.0.0.1:${site.address().port}/hdrcover')`);
      await sleep(2500);
      const p = await js(`active.wv.executeJavaScript("(function(){var b=document.querySelector('[aria-label=\\"DM download\\"]');if(!b)return 'none';var r=b.getBoundingClientRect(),v=document.getElementById('v').getBoundingClientRect();return {top:Math.round(r.top),hdr:80,inVideo:r.top>=v.top&&r.bottom<=v.bottom,shown:getComputedStyle(b).display};})()")`);
      check(p && p.shown === 'flex' && p.top >= 80 && p.inVideo, `视频上半截被网站顶栏盖住：下载图标往下挪到视频画面上，不放在顶栏上（${JSON.stringify(p)}）`);
      await js(`closeTab(active); activate(window.__prevTab)`);
      await sleep(500);
    }

    // 15d2. Instagram 帖子：下载图标在下面那一排、保存图标的左边，视频上面不放；点一下只下载这一个
    {
      const before = toDM.length;
      await js(`window.__prevTab = active; makeTab('http://127.0.0.1:${site.address().port}/igpost')`);
      await sleep(2500);
      const wjs = (code) => js(`active.wv.executeJavaScript(${JSON.stringify(code)})`);
      // 浮在保存图标左边（不插进网页自己的那一排里），视频上面不放
      const pos = await wjs(`(function(){var bs=[].slice.call(document.querySelectorAll('[aria-label="DM download"]'));var ib=document.querySelector('[data-dm-dl]');var fl=bs.filter(function(b){return !b.hasAttribute('data-dm-dl')&&getComputedStyle(b).display!=='none'}).length;var r=ib&&ib.getBoundingClientRect(),sr=document.getElementById('save').getBoundingClientRect();return {inBar: !!ib && getComputedStyle(ib).display==='flex' && !document.getElementById('bar').contains(ib), beforeSave: !!r && r.right <= sr.left + 2 && Math.abs((r.top+r.height/2)-(sr.top+sr.height/2)) < 3, floating: fl};})()`);
      await wjs(`document.querySelector('[data-dm-dl]').click()`);
      for (let i = 0; i < 20 && toDM.length < before + 1; i++) await sleep(250);
      check(pos.inBar && pos.beforeSave && pos.floating === 0 && toDM.length === before + 1, `Instagram 帖子：下载图标在下面那一排、保存图标左边，视频上不再放；点一下下载这一个（${JSON.stringify(pos)}）`);
      await js(`closeTab(active); activate(window.__prevTab)`);
      await sleep(500);
    }

    // 15e. 连续剧网页的“全集下载”：网页上列出几集就下几集（不只是检测到的那一个）；带锁的跳过；在后台一集一集打开
    {
      const before = toDM.length;
      await js(`window.__prevTab = active; makeTab('http://127.0.0.1:${site.address().port}/series')`);
      await sleep(3000);
      await js(`document.getElementById('btnSniff').click()`);
      let btn = '';
      for (let i = 0; i < 20 && !btn; i++) { await sleep(300); btn = await js(`(document.querySelector('#dropdown [data-all=series]') || {}).textContent || ''`); }
      await shot('b-series-dd.png');
      await js(`document.querySelector('#dropdown [data-all=series]').click()`);
      await sleep(400);
      await js(`(() => { const i = document.querySelector('#mBody [data-key=name]'); i.value = '测试连续剧'; i.dispatchEvent(new Event('input')); })()`);
      const hint = await js(`(document.querySelector('#mBody .ep-hint') || {}).textContent || ''`);
      await js(`document.getElementById('mOk').click()`);
      for (let i = 0; i < 300 && !(await js('!!(window.__dmpEp.job && window.__dmpEp.job.over)')); i++) await sleep(500);
      const got = toDM.slice(before).map((x) => `${x.filename}←${decodeURIComponent(((x.urls && x.urls[0]) || x.url || '').split('/').pop())}`);
      const status = await js(`(document.querySelector('#epJob .ej-t') || {}).textContent || ''`);
      await shot('b-series-done.png');
      const want = Array.from({ length: 9 }, (_, i) => `测试连续剧-第${i + 1}集.mp4←ser-${i + 1}.mp4`);
      check(/共 12 集/.test(btn) && /下载 12 集/.test(hint), `连续剧网页的“视频”下拉里有“${btn}”（检测到的视频只有 1 个），提示：${hint.slice(0, 60)}`);
      check(JSON.stringify(got) === JSON.stringify(want), `全集下载：在后台一集一集打开（包括第 2 页 7-12 集），每集的视频交给 DM，名字对得上（${got.length} 集：${got.slice(0, 3).join('，')}…）`);
      check(/带锁的第 10~12 集/.test(status), `带锁的集跳过，最后说清楚：${status}`);
      await sleep(6500);
      const left = await js(`!!document.querySelector('#epJob')`);
      check(!left, '全集下载做完：下面那一条过 6 秒自动收起');
      await js(`closeTab(active); activate(window.__prevTab)`);
      await sleep(800);
    }

    // 15e2. 芒果TV 那样只列出 20 集、写着“60集全”：总集数算 60；要第 25 集时先点“更多选集”
    {
      await js(`window.__prevTab = active; makeTab('http://127.0.0.1:${site.address().port}/more60')`);
      await sleep(2000);
      const wjs = (code) => js(`active.wv.executeJavaScript(${JSON.stringify(code)})`);
      const epc = require('fs').readFileSync(require('path').join(__dirname, '../player/renderer/episodes.js'), 'utf8').replace(/^'use strict';/, '').replace(/if \(typeof module[\s\S]*$/, '');
      await wjs(epc + ';window.__epc=1');
      const sc = JSON.parse(await wjs('dmEpScan()'));
      const g1 = await wjs('dmEpGo(25)');
      await sleep(300);
      const g2 = await wjs('dmEpGo(25)');
      check(sc.total === 60 && sc.eps.length === 20 && g1 === 'retry' && g2 === 'clicked', `只列出 20 集、写着“60集全”：全集按 60 集算；要第 25 集时先点“更多选集”再点（${sc.total}、${g1}、${g2}）`);
      await js(`closeTab(active); activate(window.__prevTab)`);
      await sleep(500);
    }

    // 15g2. Instagram 屏幕上的广告：位置留着，放作者软件的介绍（背景颜色随机），不留白
    {
      await js(`window.__prevTab = active; makeTab('http://127.0.0.1:${site.address().port}/igadfeed')`);
      await sleep(2500);
      const p = await js(`active.wv.executeJavaScript("(function(){var a=document.getElementById('p2'),d=document.querySelector('[data-dm-promo]'),ar=a.getBoundingClientRect(),dr=d?d.getBoundingClientRect():{};return {vis:getComputedStyle(a).visibility,h:Math.round(ar.height),promo:!!d&&!a.contains(d)&&getComputedStyle(d).display!=='none'&&Math.abs(dr.top-ar.top)<2&&Math.abs(dr.height-ar.height)<2?'visible':'no',text:d?d.textContent:''};})()")`);
      await shot('p-igpromo.png');
      check(p && p.vis === 'visible' && p.h > 300 && p.promo === 'visible' && /我的软件/.test(p.text) && /去下载/.test(p.text), `Instagram 广告：广告本身一点不改，上面盖着作者软件的介绍（不放进 Instagram 的网页里，${JSON.stringify(p && { h: p.h, promo: p.promo })}）`);
      await js(`closeTab(active); activate(window.__prevTab)`);
      await sleep(500);
    }

    // 15e3. 网页上只列出 1 集、旁边写着“更新至 17 集”：不当成 17 集的全集（网页上只有 1 集）
    {
      await js(`window.__prevTab = active; makeTab('http://127.0.0.1:${site.address().port}/only1')`);
      await sleep(2000);
      const wjs = (code) => js(`active.wv.executeJavaScript(${JSON.stringify(code)})`);
      const epc = require('fs').readFileSync(require('path').join(__dirname, '../player/renderer/episodes.js'), 'utf8').replace(/^'use strict';/, '').replace(/if \(typeof module[\s\S]*$/, '');
      await wjs(epc + ';window.__epc=1');
      const sc = JSON.parse(await wjs('dmEpScan()'));
      check(sc.total < 2 && sc.state === 'updating', `网页上只列出 1 集、写着“更新至 17 集”：不算成全集 17 集（算出 ${sc.total} 集，还在更新）`);
      await js(`closeTab(active); activate(window.__prevTab)`);
      await sleep(500);
    }

    // 15f. 双语翻译（和沉浸式翻译一样）：每段原文下面显示中文；中文的、代码不翻；再点一次恢复原样
    {
      await js(`window.__prevTab = active; makeTab('http://127.0.0.1:${site.address().port}/english')`);
      await sleep(2500);
      await js(`saveSettings({ trNotice: true }); __dmpTr.toggleTranslate(active)`);
      const wjs = (code) => js(`active.wv.executeJavaScript(${JSON.stringify(code)})`);
      let outs = [];
      for (let i = 0; i < 20 && outs.length < 4; i++) { await sleep(500); outs = await wjs(`[...document.querySelectorAll('[data-dmtr-out]')].map(function(o){return o.parentElement.tagName+':'+o.textContent})`); }
      await shot('b-bitrans.png');
      check(outs.length === 4 && outs.includes('H1:【译】Hello world') && outs.includes('P:【译】The quick brown fox jumps over the lazy dog.') && outs.includes('LI:【译】First item') && !outs.some((x) => /中文|code/.test(x)), `双语翻译：每段原文下面显示译文，中文段落和代码不翻（${outs.join('，')}）`);
      await js(`__dmpTr.toggleTranslate(active)`);
      await sleep(500);
      const left = await wjs(`document.querySelectorAll('[data-dmtr-out]').length`);
      check(left === 0, `再点一次双语翻译：译文全部去掉，网页恢复原样（剩 ${left} 个）`);
      // 网页右边的“译”悬浮按钮：点一下打开（按钮变绿），再点一下关掉
      const tap = `(function(){var b=document.querySelector('[data-dm-tr]');if(!b)return 'none';b.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));return 'ok'})()`;
      const t1 = await wjs(tap);
      await sleep(600);
      const on1 = await js('!!active.trOn');
      const col1 = await wjs(`getComputedStyle(document.querySelector('[data-dm-tr]')).backgroundColor`);
      await wjs(tap);
      await sleep(600);
      const on2 = await js('!!active.trOn');
      check(t1 === 'ok' && on1 && /22, 163, 74/.test(col1) && !on2, `网页右边的“译”悬浮按钮：点一下打开双语翻译并变绿，再点一下关掉（${t1}、${on1}、${col1}、${on2}）`);
      // 固定到工具栏：工具栏出现“译”，点一下打开
      await js(`saveSettings({ trPinned: true }); renderExtPins()`);
      await sleep(400);
      await js(`document.querySelector('#extPins .tr-tb').click()`);
      await sleep(400);
      const tb = await js(`({ on: !!active.trOn, cls: document.querySelector('#extPins .tr-tb').className })`);
      check(tb.on && /\bon\b/.test(tb.cls), `“双语翻译”固定到工具栏：点工具栏上的“译”打开翻译，按钮变绿（${tb.cls}）`);
      await js(`__dmpTr.toggleTranslate(active); saveSettings({ trPinned: false }); renderExtPins()`);
      await sleep(300);
      await js(`closeTab(active); activate(window.__prevTab)`);
      await sleep(800);
    }

    // 15g. 信息流里的广告帖子（Instagram 账号名旁边写着“광고 / Sponsored / 广告”）整条隐藏，正文里提到“광고”的不算
    {
      await js(`window.__prevTab = active; makeTab('http://127.0.0.1:${site.address().port}/feed')`);
      await sleep(2500);
      const vis = await js(`active.wv.executeJavaScript("['p1','p2','p3'].map(function(i){return getComputedStyle(document.getElementById(i)).display})")`);
      check(JSON.stringify(vis) === '["block","none","block"]', `信息流里标着“광고”的广告帖子被隐藏，普通帖子还在（${vis.join('、')}）`);
      await js(`closeTab(active); activate(window.__prevTab)`);
      await sleep(600);
    }

    // 15h. TikTok 网页里催你“打开 App”的弹窗和遮罩去掉，视频和顶上的小按钮还在，滚动放开
    {
      await js(`window.__prevTab = active; makeTab('http://127.0.0.1:${site.address().port}/nag')`);
      await sleep(2500);
      const r = await js(`active.wv.executeJavaScript("['dlg','mask','player','top'].map(function(i){return getComputedStyle(document.getElementById(i)).display}).concat([getComputedStyle(document.body).overflow])")`);
      check(JSON.stringify(r) === '["none","none","block","block","auto"]', `TikTok 网页里“TikTok 열기”弹窗和遮罩去掉了，视频还在（${r.join('、')}）`);
      await js(`closeTab(active); activate(window.__prevTab)`);
      await sleep(600);
    }

    // 16. 浮在网页上的“下载 APP”推广被隐藏
    const appad = await js(`document.querySelector('.page.active webview').executeJavaScript("getComputedStyle(document.getElementById('appad')).display")`);
    check(appad === 'none', `网页右下角浮动的“下载 APP”推广被屏蔽（display: ${appad}）`);
    await shot('b-appad.png');

    // 17. 打开 DM 下载器：DM 已在运行时把窗口显示出来
    dmPaths.length = 0;
    await js(`openDM()`);
    await sleep(800);
    check(dmPaths.includes('/show'), `菜单“打开 DM 下载器”：通知 DM 显示主窗口（DM 收到 ${dmPaths.join(', ') || '没有请求'}）`);

    // 17b. 内网快传：顶部工具栏“快传”打开窗口；手机发来文件时问一声，点“接收”后收到、加进播放列表
    {
      const qtm = require('../player/quicktransfer');
      await js(`document.getElementById('btnQuick').click()`);
      await sleep(1500);
      const me = await js(`document.querySelector('#qtBox .qt-me') ? document.querySelector('#qtBox .qt-me').textContent : ''`);
      const port = Number((/:(\d+)/.exec(me) || [])[1]);
      const fsx = require('fs'), osx = require('os'), pathx = require('path');
      const src = pathx.join(osx.tmpdir(), 'qt-手机视频.mp4');
      fsx.copyFileSync(pathx.join(media, fsx.readdirSync(media).find((f) => /\.mp4$/.test(f))), src);
      // 没配对的发不进来；配对：电脑上显示 4 位配对码，手机输入后以后直接收
      const pa = qtm.pairStore(pathx.join(osx.tmpdir(), 'qt-test-pairs-' + Date.now() + '.json'));
      const s0 = await qtm.send({ host: '127.0.0.1', port, files: [src], from: '测试手机', pairs: pa });
      const pq = await qtm.pairRequest({ host: '127.0.0.1', port, pairs: pa, name: '测试手机' });
      await sleep(600);
      const card = await js(`(function(){var m=document.querySelector('.qtpair-mask');if(!m)return null;return {text:m.textContent,z:+getComputedStyle(m).zIndex,code:(m.querySelector('.qtpair-code')||{}).textContent,btns:[...m.querySelectorAll('button')].map(function(b){return b.textContent})};})()`);
      await shot('p-qtpair.png');
      const pc = await qtm.pairConfirm({ host: '127.0.0.1', port, pairs: pa, name: '测试手机', code: card && card.code });
      await sleep(500);
      const boxGone = await js(`!document.querySelector('.qtpair-mask')`);
      const pairRows = await js(`document.querySelectorAll('#qtPairs .qt-row').length`);
      check(s0.needPair && pq.ok && card && /测试手机/.test(card.text) && /^\d{4}$/.test(card.code) && card.z >= 400 && card.btns.join() === '拒绝' && pc.ok && boxGone && pairRows === 1, `快传连接：没连的发不进来；手机点连接，电脑最上面弹出配对码（${card && card.code}）和“拒绝”，手机输入配对码就连好，列在“已配对的设备”里`);
      const sendP = qtm.send({ host: '127.0.0.1', port, files: [src], from: '测试手机', pairs: pa });
      const sr = await sendP; // 配对过：不用点“接收”，直接收
      await sleep(1200);
      const rv = await js(`({ n: __dmpQuick.recvd.length, path: __dmpQuick.recvd[0] && __dmpQuick.recvd[0].path, rows: document.querySelectorAll('#qtRecv .qt-row').length })`);
      // 收完：屏幕中间弹出“收到 1 个文件”，有文件名、播放、打开文件夹、关闭
      const rc = await js(`(function(){var m=document.querySelector('.qtrecv-mask');if(!m)return null;var c=m.querySelector('.qtrecv-card').getBoundingClientRect();return {text:m.textContent,btns:[...m.querySelectorAll('button')].map(function(b){return b.textContent}),w:Math.round(c.width),z:+getComputedStyle(m).zIndex};})()`);
      await shot('p-qtrecv.png');
      check(rc && /收到 1 个文件/.test(rc.text) && /测试手机/.test(rc.text) && /qt-手机视频\.mp4/.test(rc.text) && rc.btns.join('|') === '▶ 播放|📂 打开文件夹|关闭' && rc.z >= 400, `快传收完：中间弹出“收到 1 个文件”，写着来自谁、文件名，按钮 ${rc && rc.btns.join(' / ')}`);
      await js(`document.querySelector('.qtrecv-close').click()`);
      await sleep(200);
      check(await js(`!document.querySelector('.qtrecv-mask')`), '点“关闭”收起“收到文件”弹窗');
      await js(`__dmpQtRecvCard('测试电脑', [{name:'a.zip',size:1024,path:'/tmp/a.zip'},{name:'b.jpg',size:2048,path:'/tmp/b.jpg'},{name:'c.pdf',size:1,path:'/tmp/c.pdf'},{name:'d.txt',size:1,path:'/tmp/d.txt'},{name:'e.txt',size:1,path:'/tmp/e.txt'},{name:'f.txt',size:1,path:'/tmp/f.txt'}])`);
      const rc2 = await js(`(function(){var m=document.querySelector('.qtrecv-mask');return {rows:m.querySelectorAll('.qtrecv-f').length,more:(m.querySelector('.qtrecv-more')||{}).textContent,btns:[...m.querySelectorAll('button')].map(function(b){return b.textContent})};})()`);
      await shot('p-qtrecv6.png');
      check(rc2.rows === 5 && /还有 1 个/.test(rc2.more || '') && rc2.btns.join('|') === '📂 打开文件夹|关闭', `收到 6 个不是视频的文件：列 5 个、“还有 1 个”，没有“播放”（按钮 ${rc2.btns.join(' / ')}）`);
      await js(`document.querySelector('.qtrecv-close').click()`);
      await shot('p-quick.png');
      const inList = await js(`[...document.querySelectorAll('#plItems .pli .m div')].some((d) => /qt-手机视频/.test(d.textContent)) || [...document.querySelectorAll('#plItems .plg')].length > 0`);
      check(port > 0 && sr.ok && rv.n === 1 && rv.rows === 1 && fsx.existsSync(rv.path) && inList,
        `内网快传：工具栏“快传”打开窗口，手机发来文件不用点接收，直接收到并加进播放列表（端口 ${port}，收到 ${rv.n} 个）`);
      await js(`__dmpQuick.close()`);
      try { fsx.rmSync(rv.path, { force: true }); fsx.rmSync(src, { force: true }); } catch (_) { /* ignore */ }
      await sleep(300);
    }

    // 17c. 上传日志：不用填任何东西，第一次先说明“交给作者”，点“上传”就传到作者的日志仓库
    {
      await js(`__dmpLogup.uploadLog()`);
      await sleep(600);
      const agree = await js(`(document.querySelector('#logupBox') && !document.getElementById('logupBox').hidden) ? document.querySelector('#logupBox').textContent : ''`);
      const noSetup = await js(`!document.querySelector('[data-a=logset]') && !document.querySelector('#logupBox [data-k=token]')`);
      await js(`document.querySelector('#logupBox [data-a=yes]').click()`);
      for (let i = 0; i < 20 && !ghGot.length; i++) await sleep(300);
      const g = ghGot[0] || {};
      let body = {};
      try { body = JSON.parse(g.body); } catch (_) { /* */ }
      const txt = body.content ? Buffer.from(body.content, 'base64').toString('utf8') : '';
      await sleep(500);
      const done = await js(`document.querySelector('#logupBox h3') ? document.querySelector('#logupBox h3').textContent : ''`);
      check(done === '上传好了' && /交给开发者/.test(agree) && noSetup && g.m === 'PUT' && /^\/repos\/serven918\/dm-logs\/contents\/logs\/player\//.test(g.u) && g.auth === 'Bearer github_pat_testtesttesttesttest' && body.branch === 'main' && /== 日志 ==/.test(txt),
        `上传日志：没有设置、不用填密钥，第一次先说明交给作者，点“上传”传到作者的日志仓库，传完弹出“${done}”（${g.m} ${g.u}）`);
      await js(`document.querySelector('#logupBox [data-a=ok]') && document.querySelector('#logupBox [data-a=ok]').click()`);
    }

    // 17d. 连续剧更新：记得是从哪个网页下的，每天查 4 次；网页上比这里多的显示“有 N 集新的 🔄”，写“更新至”的是还在更新
    {
      await js(`activate(tabs.find(x => x.pinned))`);
      await js(`store.set('series', { '测试剧': { url: 'http://127.0.0.1:${site.address().port}/serupd', total: 2, state: '', at: 0 } }); store.set('groupSeries', true)`);
      await js(`player.addItems(${JSON.stringify(['测试剧-第1集.mp4', '测试剧-第2集.mp4'].map((f) => ({ url: 'file:///' + f, name: f, path: path.join(media, f), size: 1000 })))}, false)`);
      await js(`__dmpSeriesCheckNow()`);
      let badge = '';
      for (let k = 0; k < 30 && !badge; k++) { await sleep(500); badge = await js(`(document.querySelector('#plItems .plg[data-key="测试剧"] .gnew') || {}).textContent || ''`); }
      const info = await js(`JSON.stringify(store.get('series')['测试剧'])`);
      await shot('p-serupd.png');
      check(badge === '有 3 集新的 🔄' && /"state":"updating"/.test(info) && /"total":5/.test(info), `连续剧更新：网页上写“更新至 5 集”，这里有 2 集 → “展开”前面显示“${badge}”（${info}）`);
      await js(`player.addItems([], false); const pl = store.get('playlist', []); store.set('series', {})`);
    }

    // 18. 播放列表：Ctrl 逐个多选、圈选、批量移除
    await js(`activate(tabs.find(x => x.pinned))`);
    await js(`player.addItems(${JSON.stringify(['第01集.mp4', '第02集.ts', '第03集.flv', '歌曲.mp3'].map((f) => ({ url: 'file:///' + f, name: f, path: path.join(media, f), size: 1000 })))}, false)`);
    await sleep(400);
    await js(`document.querySelector('#plTabs [data-v=video]').click()`);
    await sleep(200);
    // 收起的组里的也算上
    const before = await js(`(() => { let n = document.querySelectorAll('#plItems .pli').length; for (const g of document.querySelectorAll('#plItems .plg:not(.open)')) n += g.dataset.items.split(',').length; return n; })()`);
    // 单击：直接播放这一项，不进入多选
    // 先暂停（前面的视频按列表一个接一个在自动播放），点一个不是正在播放的
    await js(`document.getElementById('video').pause()`);
    const pick = await js(`[...document.querySelectorAll('#plItems .pli')].findIndex((x, i) => i >= 3 && !x.classList.contains('cur'))`);
    const s0name = await js(`document.querySelectorAll('#plItems .pli')[${pick}].querySelector('.m div').textContent`);
    await js(`document.querySelectorAll('#plItems .pli')[${pick}].querySelector('.m').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await sleep(600);
    const s0 = await js(`({ cur: document.querySelector('#plItems .pli.cur .m div')?.textContent, bar: !document.getElementById('plSelBar').hidden, n: document.getElementById('plSelN').textContent, sel: document.querySelectorAll('#plItems .pli.sel').length, rmOff: document.getElementById('plSelRemove').disabled })`);
    const s0ck = await js(`getComputedStyle(document.querySelector('#plItems .pli .ck')).display`);
    check(s0.cur === s0name && !s0.bar && s0.sel === 0 && s0ck === 'none', `播放列表单击：直接播放点的“${s0.cur}”（点的是“${s0name}”）；平时不显示选择栏和勾选框（${JSON.stringify(s0)} ${s0ck}）`);
    // 点“多选”：出现勾选框和“全选 / 反选 / 隐藏 / 删除 / 取消”，点一项是选中（不播放）
    await js(`document.getElementById('plMulti').click()`);
    await sleep(200);
    const ms = await js(`({ bar: !document.getElementById('plSelBar').hidden, n: document.getElementById('plSelN').textContent, ck: getComputedStyle(document.querySelector('#plItems .pli .ck')).display, btns: [...document.querySelectorAll('#plSelBar button')].filter(b => getComputedStyle(b).display !== 'none').map(b => b.textContent), imp: !!document.getElementById('plImport'), tabs: [...document.querySelectorAll('#plTabs > button:not(#plFold)')].map(b => b.firstChild.textContent.trim()) })`);
    const msCur = await js(`document.querySelector('#plItems .pli.cur .m div')?.textContent`);
    await js(`document.querySelectorAll('#plItems .pli')[0].querySelector('.m').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await sleep(300);
    const ms2 = await js(`({ sel: document.querySelectorAll('#plItems .pli.sel').length, cur: document.querySelector('#plItems .pli.cur .m div')?.textContent, n: document.getElementById('plSelN').textContent })`);
    await shot('p-multi.png');
    const msH = await js(`Math.max(...[...document.querySelectorAll('#plTabs button, #plSelBar button')].filter(b => b.offsetParent).map(b => b.getBoundingClientRect().height))`);
    const msOv = await js(`['plTabs', 'plSelBar'].every(id => { const e = document.getElementById(id); return e.scrollWidth <= e.clientWidth + 1 && [...e.querySelectorAll('button')].filter(b => b.offsetParent).every(b => Math.abs(b.getBoundingClientRect().top - e.querySelector('button').getBoundingClientRect().top) < 3); })`);
    check(msH < 30 && msOv, `“影视 / 音频 / 隐藏 / 多选 / 导入”和“全选 / 反选 …”按钮的字都在一行，不折行（最高 ${Math.round(msH)} 像素）`);
    await js(`document.getElementById('plSelNone').click()`);
    await sleep(200);
    const ms3 = await js(`({ bar: !document.getElementById('plSelBar').hidden, sel: document.querySelectorAll('#plItems .pli.sel').length })`);
    check(JSON.stringify(ms.tabs.slice(0, 4)) === JSON.stringify(['影视', '音频', '隐藏', '多选']) && ms.imp && ms.bar && ms.n === '未选择' && ms.ck !== 'none' && JSON.stringify(ms.btns) === JSON.stringify(['全选', '反选', '快传', '隐藏', '删除', '取消'])
      && ms2.sel === 1 && ms2.cur === msCur && ms2.n === '已选 1 个' && !ms3.bar && ms3.sel === 0,
      `“影视 / 音频 / 隐藏”后面有“多选”，“导入”在上面一排；点“多选”出现勾选框和“${ms.btns.join(' / ')}”，点一项是选中（不播放），点“取消”退出多选`);
    // 点左边的序号 / ▶，按下时手稍微动一下：也是播放，不会变成圈选
    await js(`(() => { const n = document.querySelectorAll('#plItems .pli')[1].querySelector('.n'), r = n.getBoundingClientRect();
      n.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: r.left + 4, clientY: r.top + 4 }));
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + 6, clientY: r.top + 9 }));
      document.dispatchEvent(new MouseEvent('mouseup', {}));
      n.dispatchEvent(new MouseEvent('click', { bubbles: true })); })()`);
    await sleep(600);
    const s0b = await js(`({ cur: document.querySelector('#plItems .pli.cur .m div')?.textContent, sel: document.querySelectorAll('#plItems .pli.sel').length })`);
    check(s0b.cur === '第02集.ts' && s0b.sel === 0, `点序号时手抖了一下：照样播放“${s0b.cur}”，没有选中任何项`);
    // 点左边的勾选框：只选中这一项，不播放；反选
    const curBefore = await js(`document.querySelector('#plItems .pli.cur .m div')?.textContent`);
    await js(`document.querySelectorAll('#plItems .pli')[0].querySelector('.ck').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await sleep(300);
    const plCk = await js(`({ sel: document.querySelectorAll('#plItems .pli.sel').length, cur: document.querySelector('#plItems .pli.cur .m div')?.textContent, n: document.getElementById('plSelN').textContent, rm: !document.getElementById('plSelRemove').disabled })`);
    await js(`document.getElementById('plSelInvert').click()`);
    await sleep(200);
    const inv = await js(`({ sel: document.querySelectorAll('#plItems .pli.sel').length, total: document.querySelectorAll('#plItems .pli').length, first: document.querySelectorAll('#plItems .pli')[0].classList.contains('sel') })`);
    check(plCk.sel === 1 && plCk.cur === curBefore && plCk.n === '已选 1 个' && plCk.rm && inv.sel === inv.total - 1 && !inv.first, `点勾选框：只选中这一项（“${plCk.n}”，不会切换播放）；“反选”后选中 ${inv.sel}/${inv.total} 个`);
    await shot('p-checkbox.png');
    await js(`document.getElementById('plSelNone').click()`);
    // 右键单个项目：只弹菜单，不进入“已选”
    await js(`setTimeout(() => window.__mnuClosed = 1, 0); document.querySelectorAll('#plItems .pli')[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))`);
    await sleep(700);
    await js(`document.body.click()`);
    const s0c = await js(`document.querySelectorAll('#plItems .pli.sel').length`);
    check(s0c === 0, '右键单个项目：只弹菜单，不会变成“已选 1 个”');
    // 点正在放的那一项：暂停中就接着放
    await js(`document.querySelector('video').pause()`);
    await sleep(200);
    await js(`document.querySelector('#plItems .pli.cur .m').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await sleep(800);
    check(!(await js(`document.querySelector('video').paused`)), '点正在放（已暂停）的那一项：接着播放');
    await js(`document.getElementById('video').pause()`); // 下面测多选：先暂停，免得自动播放下一个时列表重画
    await sleep(300);
    await js(`(() => { const p = document.querySelectorAll('#plItems .pli'); p[0].querySelector('.m').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); p[2].querySelector('.m').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); })()`);
    await sleep(200);
    const s1 = await js(`({ sel: document.querySelectorAll('#plItems .pli.sel').length, bar: !document.getElementById('plSelBar').hidden, n: document.getElementById('plSelN').textContent })`);
    check(s1.sel === 2 && s1.bar, `播放列表 Ctrl+单击 逐个多选：选中 2 个，上方出现“${s1.n} · 全选 · 移除 · 删除文件 · 取消”`);
    await shot('p-multiselect.png');
    // 圈选：从列表下面的空白处按下，往上拖到第一项
    await js(`(() => {
      const box = document.getElementById('plItems'), p = box.querySelectorAll('.pli'), a = p[0].getBoundingClientRect(), b = p[p.length - 1].getBoundingClientRect();
      box.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: b.left + 20, clientY: b.bottom + 12 }));
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: b.left + 20, clientY: a.top + a.height / 2 }));
      window.__mq = document.querySelector('#plItems .marquee') ? 1 : 0;
    })()`);
    await sleep(100);
    await shot('p-marquee.png');
    await js(`document.dispatchEvent(new MouseEvent('mouseup', {}))`);
    await sleep(200);
    // 收起的组里的也算选中（看“已选 N 个”）
    const s2 = await js(`({ sel: Number((document.getElementById('plSelN').textContent.match(/\\d+/) || [0])[0]), mq: window.__mq })`);
    check(s2.mq === 1 && s2.sel === before, `在列表空白处按下拖动圈选：拖出方框，选中 ${s2.sel}/${before} 个`);
    // 隐藏播放列表，点右下角的列表按钮再显示
    await js(`document.getElementById('plHide').click()`);
    await sleep(300);
    const hid = await js(`document.getElementById('playlist').classList.contains('hide')`);
    await js(`document.getElementById('cList').click()`);
    await sleep(300);
    const shown = await js(`!document.getElementById('playlist').classList.contains('hide')`);
    check(hid && shown, '播放列表右上角“»”：一键隐藏；点右下角的列表按钮再显示');
    // 只留下中间两个，按 Delete 移除
    await js(`document.getElementById('plSelNone').click()`);
    await js(`(() => { const p = document.querySelectorAll('#plItems .pli'); p[1].querySelector('.m').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); p[2].querySelector('.m').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); })()`);
    await js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))`);
    await sleep(300);
    // 按 Delete 也弹出删除对话框：点“只从列表删除”
    await js(`document.querySelector('#modal [data-choose=list]').click()`);
    await sleep(300);
    // 收起的组里的也要算上
    const after = await js(`(() => { let n = document.querySelectorAll('#plItems .pli').length; for (const g of document.querySelectorAll('#plItems .plg:not(.open)')) n += g.dataset.items.split(',').length; return n; })()`);
    check(after === before - 2, `Shift 连选 2 个后按 Delete：从列表移除（${before} 个 → ${after} 个）`);

    // 18b. 隐藏视频：文件挪进隐藏文件夹；“已隐藏”里播放、恢复；隐藏密码、管理密码可以改；删除时选只从列表删除还是连文件
    const hz_hd = path.join(tmp, 'hide-test');
    fs.mkdirSync(hz_hd, { recursive: true });
    fs.copyFileSync(path.join(media, '第01集.mp4'), path.join(hz_hd, '秘密视频.mp4'));
    fs.copyFileSync(path.join(media, '歌曲.mp3'), path.join(hz_hd, '普通歌曲.mp3'));
    await js(`player.addItems(${JSON.stringify(['秘密视频.mp4', '普通歌曲.mp3'].map((f) => ({ url: 'dmfile://' + path.join(hz_hd, f).replace(/^\//, ''), name: f, path: path.join(hz_hd, f), size: 1000 })))}, false)`);
    await sleep(300);
    const hz_tabs0 = await js(`[...document.querySelectorAll('#plTabs [data-v]')].map(b => b.firstChild.textContent.trim())`);
    await js(`document.querySelector('#plTabs [data-v=video]').click()`);
    await sleep(200);
    await js(`document.getElementById('plSelNone').click(); [...document.querySelectorAll('#plItems .pli')].find(d => d.textContent.includes('秘密视频')).querySelector('.ck').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await sleep(200);
    await js(`document.getElementById('plSelHide').click()`);
    await sleep(800);
    // 第一次隐藏会问要不要设密码：先“以后再说”
    if (await js(`!document.getElementById('modal').hidden`)) { await js(`document.querySelector('#modal [data-choose=later]').click()`); await sleep(200); }
    const hz_hiddenDir = path.join(hz_hd, '.dmplayer', 'hidden');
    const hz_hidFiles = fs.existsSync(hz_hiddenDir) ? fs.readdirSync(hz_hiddenDir) : [];
    const hz_afterHide = await js(`({ inList: [...document.querySelectorAll('#plItems .pli')].some(d => d.textContent.includes('秘密视频')), n: document.getElementById('plHidN').textContent })`);
    const hz_sib = await js(`window.dmp.siblings(${JSON.stringify(path.join(hz_hd, '普通歌曲.mp3'))})`);
    check(JSON.stringify(hz_tabs0) === JSON.stringify(['影视', '音频', '隐藏']) && !fs.existsSync(path.join(hz_hd, '秘密视频.mp4')) && hz_hidFiles.length === 1 && !hz_afterHide.inList && hz_afterHide.n === '1' && hz_sib.length === 1,
      `隐藏：视频从原来的文件夹挪进隐藏文件夹（原位置没了），播放列表里也没了，“隐藏 ${hz_afterHide.n}”；打开同文件夹时不会把它加回来（同文件夹只剩 ${hz_sib.length} 个）`);
    await js(`document.querySelector('#plTabs [data-v=hidden]').click()`);
    await sleep(600);
    const hz_hv = await js(`[...document.querySelectorAll('#plItems .pli .m div')].map(x => x.textContent)`);
    await js(`document.querySelector('#plItems .pli .m').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await sleep(1500);
    const hz_hp = await js(`({ cur: document.querySelector('#plItems .pli.cur .m div')?.textContent, t: document.querySelector('video').currentTime, restoreShown: getComputedStyle(document.getElementById('plSelRestore')).display !== 'none', hideShown: getComputedStyle(document.getElementById('plSelHide')).display !== 'none' })`);
    check(hz_hv.length === 1 && hz_hv[0] === '秘密视频.mp4' && hz_hp.cur === '秘密视频.mp4' && hz_hp.t > 0 && hz_hp.restoreShown && !hz_hp.hideShown, `“隐藏”里能直接播放“${hz_hp.cur}”（已播到 ${hz_hp.t.toFixed(1)} 秒），按钮换成“恢复 / 删除”`);
    await shot('p-hidden.png');
    // 隐藏密码：设了以后打开“已隐藏”要输入
    await js(`window.dmp.vaultPw('set', '1234')`);
    await js(`document.querySelector('#plTabs [data-v=video]').click()`);
    await sleep(400);
    await js(`document.querySelector('#plTabs [data-v=hidden]').click()`);
    await sleep(400);
    const hz_askPw = await js(`({ title: document.getElementById('mTitle').textContent, type: document.querySelector('#mBody input')?.type })`);
    // 密码框右边的眼睛：点一下显示密码，再点一下不显示
    await js(`document.querySelector('#mBody input').value = 'abcd'`);
    await js(`document.querySelector('#mBody .pw-eye').click()`);
    const hz_eye1 = await js(`document.querySelector('#mBody input').type`);
    await shot('pw-eye.png');
    await js(`document.querySelector('#mBody .pw-eye').click()`);
    const hz_eye2 = await js(`document.querySelector('#mBody input').type`);
    check(hz_eye1 === 'text' && hz_eye2 === 'password', `密码框的眼睛：点一下显示密码（${hz_eye1}），再点一下不显示（${hz_eye2}）`);
    await js(`document.querySelector('#mBody input').value = '9999'; document.querySelector('#modal [data-choose=ok]').click()`);
    await sleep(400);
    const hz_stillLocked = await js(`!document.getElementById('modal').hidden && !document.querySelector('#plTabs [data-v=hidden]').classList.contains('on')`);
    // 输对了自动打开：不点“打开”
    await js(`(() => { const i = document.querySelector('#mBody input'); i.value = '1234'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(800);
    const hz_opened = await js(`document.querySelector('#plTabs [data-v=hidden]').classList.contains('on') && document.getElementById('modal').hidden`);
    check(hz_askPw.title === '输入隐藏密码' && hz_askPw.type === 'password' && hz_stillLocked && hz_opened, '设了隐藏密码后：打开“隐藏”要输入密码，输错打不开；输对了自动打开（不用点“打开”）');
    // 管理密码可以改：改了以后旧的管理密码不能再用
    // 没有默认的管理密码：没设过时什么都清除不了；第一次设不用输“现在的管理密码”
    const hz_noAdm = !(await js(`window.dmp.vaultPw('adminChanged')`)) && !(await js(`window.dmp.vaultPw('reset', 'nope-xyz-000')`)) && !(await js(`window.dmp.vaultPw('reset', '')`));
    const hz_first = await js(`window.dmp.vaultPw('changeAdmin', '', 'firstadm1')`);
    check(hz_noAdm && hz_first.ok && (await js(`window.dmp.vaultPw('adminChanged')`)), '管理密码没有默认的：没设过时清除不了隐藏密码；第一次设置不用输“现在的管理密码”');
    require('../player/vault')._setAdminForTest('oldadmin1'); // 测试里先设一个已知的管理密码（不在代码里写默认的）
    const hz_ch1 = await js(`window.dmp.vaultPw('changeAdmin', 'wrong', 'newadmin1')`);
    const hz_ch2 = await js(`window.dmp.vaultPw('changeAdmin', 'oldadmin1', 'newadmin1')`);
    const hz_oldAdm = await js(`window.dmp.vaultPw('reset', 'oldadmin1')`);
    const hz_newAdm = await js(`window.dmp.vaultPw('reset', 'newadmin1')`);
    check(!hz_ch1.ok && hz_ch2.ok && !hz_oldAdm && hz_newAdm && !(await js(`window.dmp.vaultPw('has')`)), '管理密码可以改：要先输对现在的管理密码；改了以后旧的不能用，用新的能清除隐藏密码');
    // 恢复：文件挪回原来的位置，放回播放列表
    await js(`document.querySelector('#plItems .pli .ck').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await sleep(200);
    await js(`document.getElementById('plSelRestore').click()`);
    await sleep(800);
    await js(`document.querySelector('#plTabs [data-v=video]').click()`);
    await sleep(500);
    const hz_back = await js(`[...document.querySelectorAll('#plItems .pli .m div')].some(x => x.textContent === '秘密视频.mp4')`);
    check(fs.existsSync(path.join(hz_hd, '秘密视频.mp4')) && hz_back && (await js(`document.getElementById('plHidN').textContent`)) === '', '恢复：文件挪回原来的位置，回到播放列表');
    // 删除：问只从列表删除还是连文件一起删除
    // 音乐在“音频”里：切过去，同时看“影视”里没有音乐、“音频”里没有视频
    const hz_vidList = await js(`[...document.querySelectorAll('#plItems .pli .m div')].map(x => x.textContent)`);
    await js(`document.querySelector('#plTabs [data-v=audio]').click()`);
    await sleep(300);
    const hz_audList = await js(`[...document.querySelectorAll('#plItems .pli .m div')].map(x => x.textContent)`);
    check(hz_vidList.includes('秘密视频.mp4') && !hz_vidList.some((x) => /\.mp3$/.test(x)) && hz_audList.includes('普通歌曲.mp3') && !hz_audList.some((x) => /\.(mp4|ts|flv)$/.test(x)), `“影视”只显示视频（${hz_vidList.length} 个），“音频”只显示音频（${hz_audList.length} 个）`);
    await shot('p-audio-tab.png');
    await js(`document.getElementById('plSelNone').click(); [...document.querySelectorAll('#plItems .pli')].find(d => d.textContent.includes('普通歌曲')).querySelector('.ck').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await sleep(200);
    await js(`document.getElementById('plSelRemove').click()`);
    await sleep(300);
    const hz_delDlg = await js(`({ title: document.getElementById('mTitle').textContent, btns: [...document.querySelectorAll('#modal .actions button')].map(b => b.textContent) })`);
    const hz_red = await js(`(() => { document.body.classList.add('theme-soft'); const c = getComputedStyle(document.querySelector('#modal [data-choose=file]')); const r = [c.backgroundColor, c.color]; document.body.classList.remove('theme-soft'); return r; })()`);
    check(hz_red[0] === 'rgba(0, 0, 0, 0.06)' && hz_red[1] === 'rgb(229, 72, 77)', `浅色主题里“连文件一起删除”平时灰底红字，鼠标放上去变红（${hz_red.join(' / ')}）`);
    await shot('p-delete-choose.png');
    await js(`document.querySelector('#modal [data-choose=list]').click()`);
    await sleep(400);
    const hz_gone = await js(`![...document.querySelectorAll('#plItems .pli .m div')].some(x => x.textContent === '普通歌曲.mp3')`);
    check(hz_delDlg.title === '删除 1 个' && JSON.stringify(hz_delDlg.btns) === JSON.stringify(['取消', '只从列表删除', '连文件一起删除（1 个）']) && hz_gone && fs.existsSync(path.join(hz_hd, '普通歌曲.mp3')),
      `点“删除”：“${hz_delDlg.title}”，按钮“${hz_delDlg.btns.join(' / ')}”；选只从列表删除后列表里没了，文件还在`);

    // 18c. 卸载前放回：再隐藏一个，然后用卸载时的“全部放回”
    await js(`document.querySelector('#plTabs [data-v=video]').click()`);
    await sleep(200);
    await js(`document.getElementById('plSelNone').click(); [...document.querySelectorAll('#plItems .pli')].find(d => d.textContent.includes('秘密视频')).querySelector('.ck').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await sleep(200);
    await js(`document.getElementById('plSelHide').click()`);
    await sleep(800);
    const hz_hidOnce = !fs.existsSync(path.join(hz_hd, '秘密视频.mp4'));
    const hz_backN = require('../player/vault').restoreAll().length;
    check(hz_hidOnce && hz_backN === 1 && fs.existsSync(path.join(hz_hd, '秘密视频.mp4')) && !fs.existsSync(path.join(hz_hd, '.dmplayer')), `卸载 DM-player 时：隐藏的视频全部放回原来的位置（放回 ${hz_backN} 个），隐藏文件夹也删掉`);
    // 18d. DM 下载好的视频：自动加入播放列表（不播放）
    fs.copyFileSync(path.join(media, '歌曲.mp3'), path.join(hz_hd, 'DM下载的歌.mp3'));
    fs.writeFileSync(path.join(tmp, 'user', 'from-dm.json'), JSON.stringify([{ path: path.join(hz_hd, 'DM下载的歌.mp3'), name: 'DM下载的歌.mp3', at: Date.now() }]));
    let hz_fromDM = false;
    for (let i = 0; i < 20 && !hz_fromDM; i++) { await sleep(300); await js(`document.querySelector('#plTabs [data-v=audio]').click()`); hz_fromDM = await js(`[...document.querySelectorAll('#plItems .pli .m div')].some(x => x.textContent === 'DM下载的歌.mp3')`); }
    const hz_fromToast = await js(`document.getElementById('toast').textContent`);
    check(hz_fromDM && /DM 下载好的/.test(hz_fromToast) && fs.readFileSync(path.join(tmp, 'user', 'from-dm.json'), 'utf8') === '[]', `DM 下载好的视频、音频自动加入播放列表（${hz_fromToast}）`);

    // 播放列表的测试做完了：先暂停，免得播完自动跳到下一个（测试里加的几项是假地址，放不了）
    await js(`document.querySelector('video').pause(); settings.autoNext = false`);

    // 20. 扩展程序：chrome://extensions，从 Chrome 导入、从网上应用店安装，网页里生效，点图标弹出窗口
    await js(`activate(tabs[1]); navigate('chrome://extensions', active)`);
    await sleep(600);
    const xp = await js(`({ title: active.title, url: active.url, cards: [...document.querySelectorAll('.page.active .ext-name')].map(x => x.textContent) })`);
    check(xp.url === 'dm://extensions' && xp.cards.some((c) => /DM 下载助手/.test(c)), `地址栏输入 chrome://extensions：打开“${xp.title}”页面，内置“DM 下载助手”`);
    await js(`__dmpExt.importFromChrome()`);
    await sleep(500);
    const imp = await js(`[...document.querySelectorAll('#extImport .imp-row .dd-t')].map(x => x.textContent)`);
    check(imp.length === 1 && /网页标记助手 1\.2\.3/.test(imp[0]), `从 Chrome 导入：找到 Chrome 里装的“${imp[0]}”`);
    await shot('b-ext-import.png');
    await js(`document.querySelector('#extImport [data-a=ok]').click()`);
    await sleep(1500);
    await js(`window.dmp.extStore('https://chromewebstore.google.com/detail/test/${EXT_ID.replace(/a/g, 'b')}')`).then(async (r) => {
      check(r && r.ok && r.name === '应用店扩展', `从 Chrome 网上应用店安装：下载 .crx 解开后装好“${r && (r.name || r.error)}”`);
    });
    await js(`render(active)`);
    await sleep(800);
    const cards = await js(`[...document.querySelectorAll('.page.active .ext-name')].map(x => x.textContent)`);
    check(cards.length === 3, `扩展程序页面列出 ${cards.length} 个：${cards.join('、')}`);
    await shot('b-extensions.png');
    await js(`navigate('http://127.0.0.1:${site.address().port}/', active)`);
    await sleep(2500);
    const marks = await js(`document.querySelector('.page.active webview').executeJavaScript("[document.documentElement.dataset.markA, document.documentElement.dataset.markB]")`);
    check(marks[0] === '1' && marks[1] === '1', `导入的扩展在网页里运行了（两个扩展的内容脚本都生效：${JSON.stringify(marks)}）`);
    await js(`navigate('http://127.0.0.1:${site.address().port}/ext-page', active)`);
    await sleep(2500);
    const rich = await js(`document.querySelector('.page.active webview').executeJavaScript("({ reply: document.documentElement.dataset.markBReply, track: document.documentElement.dataset.track, i1: document.getElementById('i1').naturalWidth, i2: document.getElementById('i2').naturalWidth })")`);
    check(rich.reply === 'pong:function', `扩展后台用了 DM-player 没有的接口（右键菜单、角标、定时器）也照常运行，能和网页通信（${rich.reply}）`);
    check(!rich.track && rich.i1 === 0 && rich.i2 === 1, `扩展的拦截规则生效：拦掉脚本和图片，放行规则也生效（${JSON.stringify(rich)}）`);
    // 扩展用 DM-player 原来没有的功能：cookies、下载、离屏页面、用户脚本、隐私设置、右键菜单
    const wvExt = require('electron').webContents.getAllWebContents().find((w) => w.getType() === 'webview' && /\/ext-page/.test(w.getURL()));
    let rep = {};
    for (let i = 0; i < 40; i++) {
      await wvExt.executeJavaScript("document.dispatchEvent(new Event('dm-report'))").catch(() => {});
      await sleep(400);
      try { rep = JSON.parse(await wvExt.executeJavaScript('document.documentElement.dataset.report || "{}"')); } catch (_) { rep = {}; }
      if (rep.ready) break;
    }
    const ck = await require('electron').session.fromPartition('persist:browser').cookies.get({ name: 'dmc' });
    check(rep.cookie === '42' && ck.length === 1, `扩展读写 cookie（cookies）：写进浏览器、读回来是 ${rep.cookie}`);
    const dlFile = path.join(dlDir, 'ext-export.txt');
    check(typeof rep.dl === 'number' && fs.existsSync(dlFile) && fs.readFileSync(dlFile, 'utf8') === 'hello', `扩展导出文件（downloads）：保存到 ${dlFile}`);
    check(rep.off === true, `扩展的离屏页面（offscreen）：创建成功（${rep.off}）`);
    check(rep.sync === 7, `扩展用同步存储（storage.sync）：能存能读（${rep.sync}），不再报“sync is not available”`);
    check(rep.has === 'function', `扩展先用“in”判断接口在不在（例如 commands.onCommand）：回答“在”，后台不会出错停掉（${rep.has}）`);
    check(rep.priv === 'controllable_by_this_extension', `扩展读隐私设置（privacy）：不出错（${rep.priv}）`);
    await js(`navigate('http://127.0.0.1:${site.address().port}/ext-page?2', active)`);
    await sleep(2500);
    const us = await require('electron').webContents.getAllWebContents().find((w) => w.getType() === 'webview' && /\/ext-page/.test(w.getURL())).executeJavaScript('document.documentElement.dataset.us');
    check(rep.us === 1 && us === '1', `扩展注册的用户脚本（userScripts）：在网页里运行了（${us}）`);
    const bridgeMod = require('../player/ext-bridge');
    const wv2 = require('electron').webContents.getAllWebContents().find((w) => w.getType() === 'webview' && /\/ext-page/.test(w.getURL()));
    const items = bridgeMod.menuItems(wv2, { selectionText: '你好世界', mediaType: 'none' });
    const mi = items.find((x) => /翻译“你好世界”/.test(x.label));
    if (mi) mi.click();
    let rep2 = {};
    for (let i = 0; i < 15 && rep2.menu !== '你好世界'; i++) {
      await sleep(400);
      await wv2.executeJavaScript("document.dispatchEvent(new Event('dm-report'))").catch(() => {});
      await sleep(300);
      try { rep2 = JSON.parse(await wv2.executeJavaScript('document.documentElement.dataset.report || "{}"')); } catch (_) { /* ignore */ }
    }
    check(!!mi && rep2.menu === '你好世界', `扩展的右键菜单（contextMenus）：选中文字右键出现“${mi && mi.label}”，点了以后扩展收到选中的文字（${rep2.menu}）`);
    const extInfo = (await js('window.dmp.extList()')).find((x) => x.name === '应用店扩展');
    check(extInfo && extInfo.rules === 3 && !extInfo.unsupported.length, `扩展页显示“已启用它的 ${extInfo && extInfo.rules} 条拦截规则”，不再提示用不了`);
    await js(`document.getElementById('btnExt').click()`);
    await sleep(500);
    const exRows = await js(`[...document.querySelectorAll('#dropdown .dd-row .dd-t')].map(x => x.textContent)`);
    check(exRows.length === 5 && /双语翻译/.test(exRows[0]) && /“译”按钮/.test(exRows[1]), `工具栏“扩展程序”按钮：下拉列出 ${exRows.join('、')}`);
    await shot('b-dd-ext.png');
    await js(`[...document.querySelectorAll('#dropdown .dd-row')][3].click()`);
    await sleep(1500);
    const { BrowserWindow } = require('electron');
    const pop = BrowserWindow.getAllWindows().find((w) => w !== win && /chrome-extension:\/\/.+\/popup\.html/.test(w.webContents.getURL()));
    let ptxt = '';
    if (pop) ptxt = await pop.webContents.executeJavaScript('document.body.innerText');
    check(pop && /扩展弹窗/.test(ptxt), `点扩展图标：弹出它的小窗口（${pop ? pop.getBounds().width + '×' + pop.getBounds().height + '，' + ptxt : '没有弹出'}）`);
    // 扩展弹窗里问“当前网页”：要回答用户正在看的网页，不是弹窗自己（沉浸式翻译靠这个翻译网页）
    if (pop) {
      const q = await pop.webContents.executeJavaScript('new Promise((r) => chrome.tabs.query({ active: true, currentWindow: true }, (t) => r(t || [])))').catch(() => []);
      check(q.length === 1 && /\/ext-page/.test(q[0].url), `扩展弹窗里的“当前网页”是正在看的网页（${q[0] && q[0].url}）`);
      pop.close();
    }
    // 固定到工具栏：有弹出窗口的扩展默认显示在地址栏右边，可以在扩展程序页面里关掉
    await sleep(300);
    const pins = await js(`[...document.querySelectorAll('#extPins .ext-tb')].map((b) => b.title)`);
    check(pins.length >= 1, `有弹出窗口的扩展默认显示在工具栏上（${pins.join('、')}）`);
    await js(`document.querySelector('#extPins .ext-tb').click()`);
    await sleep(1500);
    const pop2 = BrowserWindow.getAllWindows().find((w) => w !== win && /chrome-extension:\/\/.+\/popup\.html/.test(w.webContents.getURL()));
    check(!!pop2, '点工具栏上的扩展图标：直接弹出它的小窗口');
    if (pop2) pop2.close();
    await js(`navigate('chrome://extensions', active)`);
    await sleep(800);
    await js(`[...document.querySelectorAll('.page.active .ext-card')].filter((c) => c.querySelector('[data-a=pin]')).forEach((c) => { const i = c.querySelector('[data-a=pin]'); if (i.checked) { i.checked = false; i.dispatchEvent(new Event('change')); } })`);
    await sleep(500);
    const pins2 = await js(`document.querySelectorAll('#extPins .ext-tb').length`);
    check(pins2 === 0, `扩展程序页面里取消“显示在工具栏”：工具栏上的图标没了（剩 ${pins2} 个）`);
    await js(`saveSettings({ extPinned: {} }); renderExtPins()`);

    // 21. 新标签页的“添加快捷方式”可以从书签里选
    await js(`openSpecial('dm://newtab')`);
    await sleep(400);
    const sitesBefore = await js(`sites().length`);
    await js(`pickBookmarksForSites()`);
    await sleep(300);
    const rows = await js(`document.querySelectorAll('#extImport .imp-row').length`);
    await js(`document.querySelectorAll('#extImport input:not(:disabled)').forEach(i => i.checked = true); document.querySelector('#extImport [data-a=ok]').click()`);
    await sleep(400);
    const sitesAfter = await js(`sites().length`);
    check(rows >= 1 && sitesAfter === sitesBefore + 1, `新标签页“添加快捷方式”→ 从书签里添加：列出 ${rows} 个书签，加了 ${sitesAfter - sitesBefore} 个快捷方式`);
    await shot('b-ntp-from-bookmarks.png');

    // 22. 清新风格
    await js(`saveSettings({ theme: 'soft' }); applyTheme()`);
    await sleep(300);
    const soft = await js(`({ on: document.body.classList.contains('theme-soft'), bg: getComputedStyle(document.body).getPropertyValue('--strip').trim() })`);
    check(soft.on && soft.bg === '#d5e0dd', `设置 → 主题与外观 → 清新：整个界面换成灰绿色（${soft.bg}）`);
    await shot('b-theme-soft.png');
    await js(`openSpecial('dm://settings')`);
    await sleep(400);
    await shot('b-theme-soft-settings.png');
    await js(`saveSettings({ theme: 'classic' }); applyTheme()`);

    // 23. 网页比窗口宽：自动按比例缩小
    await js(`navigate('http://127.0.0.1:${site.address().port}/wide', active)`);
    for (let i = 0; i < 20 && (await js('active.zoom')) === 1; i++) await sleep(500); // 加载完后会量几次，最多等 10 秒
    const fz = await js(`({ zoom: active.zoom, w: active.wv.clientWidth })`);
    check(fz.zoom < 1 && fz.zoom >= 0.5, `网页比窗口宽（1800 像素）：自动缩小到 ${Math.round(fz.zoom * 100)}%，刚好放下（窗口内宽 ${fz.w}）`);
    await shot('b-fit-width.png');

    // 24. 在扩展网站（例如 crxsoso.com）点下载 .crx：自动装进 DM-player
    const extBefore = (await js('window.dmp.extList()')).length;
    await js(`active.wv.executeJavaScript("var a=document.createElement('a');a.href='/crx/translator.crx';a.download='沉浸式翻译.crx';document.body.appendChild(a);a.click();")`);
    // 这个 .crx 和前面从“应用店”装的是同一个扩展：装好后替换旧的，不会出现两份
    let toastText = '';
    for (let i = 0; i < 20 && !/已安装扩展/.test(toastText); i++) { await sleep(500); toastText = await js(`document.getElementById('toast').textContent`); }
    const extAfter = (await js('window.dmp.extList()')).length;
    check(/已安装扩展“应用店扩展”/.test(toastText), `在网页里下载 .crx：自动装进 DM-player（${toastText}）`);
    check(extAfter === extBefore, `同一个扩展再装一次：替换旧的，不会出现两份（${extBefore} 个 → ${extAfter} 个）`);

    // 25. 导入书签：从 Chrome
    const bmBefore = await js('bookmarks().length');
    const srcs = await js('window.dmp.bmSources()');
    await js(`importBookmarks('b0')`);
    await sleep(500);
    const bmAfter = await js('bookmarks().map(b => b.title)');
    check(srcs.length >= 1 && srcs[0].count === 3 && bmAfter.length === bmBefore + 3 && bmAfter.includes('翻译'), `导入书签：从 Chrome 读到 ${srcs[0] && srcs[0].count} 个书签（含文件夹里的），导入后共 ${bmAfter.length} 个`);
    await js(`importBookmarks('b0')`);
    await sleep(300);
    check((await js('bookmarks().length')) === bmAfter.length, '再导入一次：已经有的书签不重复');

    // 标题栏“我的软件”在“帮助”前面：介绍三款软件
    const hz_tb = await js(`(() => { const a = document.getElementById('tbApps'), h = document.getElementById('tbHelp'); return { before: a.getBoundingClientRect().right <= h.getBoundingClientRect().left + 1, text: a.textContent.trim() }; })()`);
    await js(`document.getElementById('tbApps').click()`);
    await sleep(400);
    const hz_apps = await js(`({ title: document.querySelector('#updBox h3')?.textContent, apps: [...document.querySelectorAll('#updBox .app-card b')].map(x => x.textContent), dl: document.querySelectorAll('#updBox [data-dl]').length })`);
    await shot('p-apps.png');
    await js(`document.querySelector('#updBox .x-close').click()`);
    await sleep(200);
    const hz_appsClosed = await js(`document.getElementById('updBox').hidden`);
    check(hz_tb.before && hz_tb.text === '我的软件' && hz_apps.title === '我的软件' && hz_apps.apps.length === 3 && hz_apps.dl === 3 && hz_appsClosed, `标题栏“我的软件”在“帮助”前面：${hz_apps.apps.join('、')}，每个都有“下载”，右上角 ✕ 关闭`);
    // 标题栏“帮助”在“关于”前面：打开使用说明
    const hz_help = await js(`(() => { const h = document.querySelectorAll('#tbHelp'), a = document.getElementById('tbAbout'); return { n: h.length, before: h[0] && h[0].getBoundingClientRect().right <= a.getBoundingClientRect().left + 1 }; })()`);
    await js(`document.getElementById('tbHelp').click()`);
    await sleep(500);
    const hz_helpPage = await js(`({ url: active.url, secs: document.querySelectorAll('.page.active .help-sec').length, title: document.querySelector('.page.active h2')?.textContent })`);
    const hz_helpColor = await js(`(() => { const sec = document.querySelector('.page.active .help-sec'), p = sec.querySelector('p'); return { bg: getComputedStyle(sec).backgroundColor, fg: getComputedStyle(p || sec).color }; })()`);
    check(hz_helpColor.bg === 'rgb(255, 255, 255)' && /^rgb\((\d{1,2}), (\d{1,2}), (\d{1,2})\)$/.test(hz_helpColor.fg), `使用说明看得清：白底（${hz_helpColor.bg}）深色字（${hz_helpColor.fg}）`);
    check(hz_help.n === 1 && hz_help.before && hz_helpPage.url === 'dm://help' && hz_helpPage.secs >= 5, `标题栏“帮助”在“关于”前面，点了打开“${hz_helpPage.title}”（${hz_helpPage.secs} 节）`);
    await shot('p-help.png');
    // 19. 播放器主页面右上角“关于”：版本、检查更新；设置里不再有关于
    await js(`openSpecial('dm://settings')`);
    await sleep(400);
    check(!(await js(`!!document.querySelector('.page.active [data-act=update]')`)), '设置里不再有“关于 / 检查更新”');
    const wa = await js(`(() => { const b = document.getElementById('tbAbout'); const r = b.getBoundingClientRect(); const o = navigator.windowControlsOverlay && navigator.windowControlsOverlay.getTitlebarAreaRect(); const ctrl = o && o.width ? Math.round(o.x + o.width) : innerWidth - 140; return { gap: Math.round(ctrl - r.right), w: r.width, text: b.textContent.trim(), inTitle: !!b.closest('#titlebar') }; })()`);
    check(wa.inTitle && wa.w > 0 && wa.gap >= 0 && wa.gap <= 12, `“关于”在标签栏右边、紧挨着最小化按钮左边（离窗口按钮 ${wa.gap} 像素，不压住）`);
    await js(`document.getElementById('tbAbout').click()`);
    await sleep(400);
    const ab = await js(`({ title: document.querySelector('#updBox h3')?.textContent, ver: document.querySelector('#updBox .ver-pill')?.textContent })`);
    check(wa.text === '关于' && ab.title === 'DM-player' && /^v\d/.test(ab.ver || ''), `点“关于”：打开后显示 ${ab.title} ${ab.ver}`);
    await shot('p-about.png');
    await js(`document.querySelector('#updBox [data-a=share]').click()`);
    await sleep(400);
    const shareP = require('electron').clipboard.readText();
    check(/DM-player/.test(shareP) && /github\.com\/serven918\/download-manager\/tree\/main\/release/.test(shareP), `关于 → 分享软件：复制了介绍和下载地址`);
    // 关于：开发者写在版本号后面，右上角 ✕ 关闭，下面没有“关闭”按钮和“开发者”一行
    const hz_ab = await js(`({ dev: document.querySelector('#updBox .ver-line .dev')?.textContent, x: !!document.querySelector('#updBox .x-close'), bottomClose: [...document.querySelectorAll('#updBox .actions button')].some(b => b.textContent === '关闭'), devRow: [...document.querySelectorAll('#updBox .about-row .grow')].some(g => g.firstChild && g.firstChild.textContent.trim() === '开发者') })`);
    check(hz_ab.dev === '开发者 serven918' && hz_ab.x && !hz_ab.bottomClose && !hz_ab.devRow, `关于：“${hz_ab.dev}”写在版本号后面，右上角 ✕ 关闭`);
    // 分享：在“关于”最显眼的位置（简介下面的大按钮）；点了提示显示在最上面，不被“关于”挡住
    const shareTop = await js(`(() => { const b = document.querySelector('#updBox .share-big'), rows = document.querySelector('#updBox .about-rows'); return !!b && b.getBoundingClientRect().bottom <= rows.getBoundingClientRect().top + 1; })()`);
    await js(`document.querySelector('#updBox [data-a=share]').click()`);
    await sleep(400);
    const tst = await js(`(() => { const t = document.getElementById('toast'), r = t.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { text: t.textContent, hidden: t.hidden, y: Math.round(r.top), onTop: t.contains(top) }; })()`);
    check(shareTop && !tst.hidden && tst.onTop && tst.y < 150 && /已复制/.test(tst.text), `关于：分享是最上面的大按钮；点了提示“${tst.text}”显示在最上面（离顶部 ${tst.y} 像素），没被挡住`);
    await shot('p-about-share.png');
    // 只有“上传日志”，没有“导出日志”和“上传日志的设置”（用户要求）；上传的内容含启动、安装扩展、扩展列表
    const aboutRows = await js(`[...document.querySelectorAll('#updBox .about-row .grow')].map((d) => d.firstChild.textContent.trim())`);
    let upTxt = '';
    try { upTxt = Buffer.from(JSON.parse((ghGot[0] || {}).body || '{}').content || '', 'base64').toString('utf8'); } catch (_) { /* */ }
    check(aboutRows.includes("上传日志") && !aboutRows.includes("导出日志") && !document_hasLogset(aboutRows) && /DM-player 启动：v/.test(upTxt) && /== 扩展程序 ==/.test(upTxt), `关于：只有“上传日志”（${aboutRows.join('、')}），上传的日志含启动和扩展列表`);
    await js(`document.querySelector('#updBox [data-a=update]').click()`);
    for (let i = 0; i < 40 && !(await js(`/9\\.9\\.9/.test(document.querySelector('#updBox h3')?.textContent || '')`)); i++) await sleep(250);
    const up = await js(`({ show: !!document.getElementById('updBox') && !document.getElementById('updBox').hidden, title: document.querySelector('#updBox h3')?.textContent, notes: document.querySelectorAll('#updBox li').length })`);
    check(up.show && /9\.9\.9/.test(up.title) && up.notes === 2, `关于 → 检查更新：发现“${up.title}”，显示 ${up.notes} 条更新内容`);
    await shot('b-update.png');
    await js(`document.querySelector('#updBox [data-a=go]').click()`);
    let ut = '';
    for (let i = 0; i < 30; i++) { await sleep(300); ut = await js(`document.querySelector('#updBox .upd-prog span').textContent`); if (/完成|失败/.test(ut)) break; }
    check(/下载完成/.test(ut), `点“立即更新”：下载新版安装包（${ut}）`);
    await shot('b-update-done.png');

    // 最近播放：每行 ✕ 去掉一条，“清除”清空全部
    await js(`localStorage.setItem('dmp.recent', JSON.stringify([{ url: 'file:///a.mp4', name: 'a.mp4' }, { url: 'file:///b.mp4', name: 'b.mp4' }, { url: 'https://x.test/v', name: '网络视频' }])); player.renderRecent()`);
    await js(`document.querySelector('#recentList div .rx').click()`);
    await sleep(200);
    const rc1 = await js(`[...document.querySelectorAll('#recentList div span')].map(x => x.textContent)`);
    await js(`document.getElementById('recentClear').click()`);
    await sleep(300);
    const rcDlg = await js(`document.getElementById('mTitle').textContent`);
    await js(`document.getElementById('mOk').click()`);
    await sleep(300);
    const rc2 = await js(`({ n: document.querySelectorAll('#recentList div').length, hidden: document.getElementById('recentBox').hidden, saved: localStorage.getItem('dmp.recent') })`);
    check(JSON.stringify(rc1) === JSON.stringify(['b.mp4', '网络视频']) && /清除全部最近播放/.test(rcDlg) && rc2.n === 0 && rc2.hidden && rc2.saved === '[]',
      `最近播放：点一行的 ✕ 只去掉这一条（剩 ${rc1.join('、')}），点“清除”确认后全部清空`);

    // 书签同步：书签页点“和手机同步…”，显示 4 位配对码和电脑地址；点“完成”停止等待
    await js(`openSpecial('dm://bookmarks')`);
    await sleep(800);
    await js(`document.querySelector('.page.active [data-a=sync]').click()`);
    await sleep(1500);
    const bs = await js(`({ code: (document.querySelector('#mBody .bm-code') || {}).textContent, status: (document.querySelector('#mBody .bm-status') || {}).textContent, addr: (document.querySelector('#mBody b') || {}).textContent })`);
    await shot('bm-sync.png');
    await js(`document.querySelector('#modal [data-choose=ok]').click()`);
    await sleep(300);
    check(/^\d{4}$/.test(bs.code || '') && /等待手机/.test(bs.status || ''), `书签页“和手机同步…”：显示配对码 ${bs.code}，地址 ${bs.addr}，“${bs.status}”`);

    // 播放列表按名字归组：末世1、末世2、末世3 收成一个“末世”，点开看每一集
    await js(`activate(tabs.find(x => x.pinned))`);
    await js(`player.addItems(${JSON.stringify(['末世1.mp4', '末世2.mp4', '末世 第3集.mp4'].map((f) => ({ url: 'file:///' + f, name: f, path: path.join(media, '第01集.mp4'), size: 1000 })))}, false)`);
    await sleep(400);
    await js(`document.querySelector('#plTabs [data-v=video]').click()`);
    await sleep(200);
    const grp = () => js(`(() => { const h = [...document.querySelectorAll('#plItems .plg')].find((x) => x.querySelector('.m div').textContent === '末世'); return h ? { n: h.querySelector('small').textContent, open: h.classList.contains('open'), kids: document.querySelectorAll('#plItems .pli.child').length, names: [...document.querySelectorAll('#plItems .pli:not(.child) .m div')].map((x) => x.textContent) } : null; })()`);
    const g1 = await grp();
    await js(`[...document.querySelectorAll('#plItems .plg')].find((x) => x.querySelector('.m div').textContent === '末世').click()`);
    await sleep(200);
    const g2 = await grp();
    await shot('pl-group.png');
    await js(`[...document.querySelectorAll('#plItems .plg')].find((x) => x.querySelector('.m div').textContent === '末世').click()`);
    await sleep(200);
    check(g1 && /3/.test(g1.n) && !g1.open && g1.kids === 0 && !g1.names.some((x) => /末世/.test(x)) && g2 && g2.open && g2.kids === 3,
      `播放列表按名字归组：末世1/2/3 收成“末世”（${g1 && g1.n}），点开显示 ${g2 && g2.kids} 集`);

    // 组里按集数排（蜜桃臀 -2、-1 → -1、-2）；多选时可以同时勾好几个组；多选栏只有一行
    await js(`player.addItems(${JSON.stringify(['蜜桃臀 -2.ts', '蜜桃臀 -1.mp4'].map((f) => ({ url: 'file:///' + f, name: f, path: path.join(media, '第01集.mp4'), size: 1000 })))}, false)`);
    await sleep(400);
    await js(`document.getElementById('plMulti').click()`);
    await sleep(200);
    for (const g of ['末世', '蜜桃臀']) {
      await js(`[...document.querySelectorAll('#plItems .plg')].find((x) => x.querySelector('.m div').textContent === '${g}').querySelector('.ck').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
      await js(`[...document.querySelectorAll('#plItems .plg')].find((x) => x.querySelector('.m div').textContent === '${g}').querySelector('.ck').click()`);
      await js(`document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))`);
      await sleep(200);
    }
    const mgs = await js(`({ n: document.getElementById('plSelN').textContent, h: document.getElementById('plSelBar').offsetHeight, both: [...document.querySelectorAll('#plItems .plg.sel')].length })`);
    await shot('pl-multi-groups.png');
    await js(`document.getElementById('plSelNone').click()`);
    check(mgs.both >= 2 && /5/.test(mgs.n) && mgs.h < 40, `多选：两个组都能勾上（${mgs.n}），多选栏只有一行（高 ${mgs.h} 像素）`);
    const mt = await js(`(() => { const g = [...document.querySelectorAll('#plItems .plg')].find((x) => x.querySelector('.m div').textContent === '蜜桃臀'); g.click(); return [...document.querySelectorAll('#plItems .pli.child .m div')].map((x) => x.textContent); })()`);
    check(JSON.stringify(mt.filter((x) => /蜜桃臀/.test(x))) === JSON.stringify(['蜜桃臀 -1.mp4', '蜜桃臀 -2.ts']), `组里按集数排：${mt.filter((x) => /蜜桃臀/.test(x)).join('、')}`);

    // 整组改名：“《西游记》”改成“西游记”，组里的“《西游记》1、2”文件都变成“西游记1、2”，看到哪里跟着走
    const rnDir = path.join(tmp, 'rename');
    fs.mkdirSync(rnDir, { recursive: true });
    for (const n of ['《西游记》1.mp4', '《西游记》2.mp4']) fs.copyFileSync(path.join(media, '第01集.mp4'), path.join(rnDir, n));
    const dmUrl = (f) => 'dmfile://' + require('url').pathToFileURL(f).href.slice('file:///'.length).replace(/^([A-Za-z]):/, '$1'); // 和播放器里本地文件的地址写法一样
    const rnItems = ['《西游记》1.mp4', '《西游记》2.mp4'].map((f) => ({ url: dmUrl(path.join(rnDir, f)), name: f, path: path.join(rnDir, f), size: 1000 }));
    await js(`player.addItems(${JSON.stringify(rnItems)}, false)`);
    await js(`store.set('pos.' + ${JSON.stringify(rnItems[1].url)}, 7)`);
    await sleep(300);
    await js(`(() => { const g = [...document.querySelectorAll('#plItems .plg')].find((x) => x.querySelector('.m div').textContent === '《西游记》'); player.askRenameGroup('《西游记》', g.dataset.items.split(',').map(Number)); })()`);
    await sleep(300);
    await js(`(() => { const i = document.querySelector('#mBody input'); i.value = '西游记'; document.getElementById('mOk').click(); })()`);
    await sleep(1200);
    const rnFiles = fs.readdirSync(rnDir).sort();
    const rnGroup = await js(`!![...document.querySelectorAll('#plItems .plg')].find((x) => x.querySelector('.m div').textContent === '西游记')`);
    const rnPos = await js(`store.get('pos.' + ${JSON.stringify(dmUrl(path.join(rnDir, '西游记-第2集.mp4')))}, 0)`);
    await shot('pl-rename-group.png');
    check(JSON.stringify(rnFiles) === JSON.stringify(['西游记-第1集.mp4', '西游记-第2集.mp4']) && rnGroup, `整组改名：《西游记》1、2 → ${rnFiles.join('、')}，列表里的组也叫“西游记”了`);
    check(rnPos === 7, `改名后看到哪里跟着走（第 2 集还是从 ${rnPos} 秒接着看）`);
    // 组名不变也整理：“小李 - 1、小李2” 整组改名成“小李” → “小李-第1集、小李-第2集”
    {
      const lDir = path.join(tmp, 'rename2');
      fs.mkdirSync(lDir, { recursive: true });
      const ln = ['小李 - 1.mp4', '小李2.mp4'];
      for (const n of ln) fs.copyFileSync(path.join(media, '第01集.mp4'), path.join(lDir, n));
      await js(`player.addItems(${JSON.stringify(ln.map((f) => ({ url: dmUrl(path.join(lDir, f)), name: f, path: path.join(lDir, f), size: 1000 })))}, false)`);
      await sleep(300);
      await js(`(() => { const g = [...document.querySelectorAll('#plItems .plg')].find((x) => x.querySelector('.m div').textContent === '小李'); player.askRenameGroup('小李', g.dataset.items.split(',').map(Number)); })()`);
      await sleep(300);
      await js(`document.getElementById('mOk').click()`);
      await sleep(1200);
      const lf = fs.readdirSync(lDir).sort();
      check(JSON.stringify(lf) === JSON.stringify(['小李-第1集.mp4', '小李-第2集.mp4']), `整组改名组名不变：小李 - 1、小李2 → ${lf.join('、')}`);
      // 新名字已经有同名的旧文件：问一下，同意后旧文件移到回收站再改名
      const cDir = path.join(require('os').homedir(), '.dm-test-rename3'); // Linux 上 /tmp 没有回收站，放在用户目录里
      fs.rmSync(cDir, { recursive: true, force: true });
      fs.mkdirSync(cDir, { recursive: true });
      const cn = ['阿强1.mp4', '阿强2.mp4', '阿强-第1集.mp4'];
      for (const n of cn) fs.copyFileSync(path.join(media, '第01集.mp4'), path.join(cDir, n));
      await js(`player.addItems(${JSON.stringify(cn.slice(0, 2).map((f) => ({ url: dmUrl(path.join(cDir, f)), name: f, path: path.join(cDir, f), size: 1000 })))}, false)`);
      await sleep(300);
      await js(`(() => { const g = [...document.querySelectorAll('#plItems .plg')].find((x) => x.querySelector('.m div').textContent === '阿强'); player.askRenameGroup('阿强', g.dataset.items.split(',').map(Number)); })()`);
      await sleep(300);
      await js(`document.getElementById('mOk').click()`);
      await sleep(1200);
      const askT = await js(`document.getElementById('mTitle').textContent`);
      const hasBtn = await js(`!!document.querySelector('#modal [data-choose=replace]')`);
      await shot('pl-rename-clash.png');
      await js(`document.querySelector('#modal [data-choose=replace]').click()`);
      await sleep(1500);
      const cf = fs.readdirSync(cDir).sort();
      check(/1 个新名字已经有同名的文件/.test(askT) && hasBtn && JSON.stringify(cf) === JSON.stringify(['阿强-第1集.mp4', '阿强-第2集.mp4']), `改名撞上同名的旧文件：先问“${askT}”，同意后旧文件移到回收站再改名 → ${cf.join('、')}`);
      fs.rmSync(cDir, { recursive: true, force: true });
    }

    // 导出书签：存成 Chrome 格式的书签文件，清空后再导入回来，一个不少
    {
      const { dialog } = require('electron');
      const exp = path.join(tmp, 'DM书签.html');
      const keepSave = dialog.showSaveDialog, keepOpen = dialog.showOpenDialog;
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: exp });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [exp] });
      await js(`setBookmarks([{ title: '导出测试一 & <特殊字符>', url: 'https://ex1.test/?a=1&b=2' }, { title: '导出测试二', url: 'https://ex2.test/' }])`);
      await js(`exportBookmarks()`);
      await sleep(600);
      const html = fs.existsSync(exp) ? fs.readFileSync(exp, 'utf8') : '';
      await js(`setBookmarks([])`);
      await js(`importBookmarks('html')`);
      await sleep(800);
      const back = await js(`bookmarks().map((b) => b.title + '|' + b.url)`);
      dialog.showSaveDialog = keepSave; dialog.showOpenDialog = keepOpen;
      check(/NETSCAPE-Bookmark-file-1/.test(html) && JSON.stringify(back) === JSON.stringify(['导出测试一 & <特殊字符>|https://ex1.test/?a=1&b=2', '导出测试二|https://ex2.test/']),
        `导出书签：存成 Chrome 格式的书签文件，再导入回来 ${back.length} 个都对（名字里的 & < > 也没坏）`);
    }

    // ⋮ 菜单里的“★ 书签…”：下拉列表选书签，能搜索
    await js(`setBookmarks([{ title: '一个很长很长的书签名字，书签栏里放不下', url: 'https://a.test/1' }, { title: '另一个网站', url: 'https://b.test/' }])`);
    await js(`openBmDrop()`);
    await sleep(300);
    const bd1 = await js(`({ shown: !document.getElementById('bmDrop').hidden, names: [...document.querySelectorAll('#bmdList .bmd-name')].map((x) => x.textContent) })`);
    await shot('bm-drop.png');
    await js(`(() => { const i = document.getElementById('bmdSearch'); i.value = '另一个'; i.dispatchEvent(new Event('input')); })()`);
    await sleep(200);
    const bd2 = await js(`[...document.querySelectorAll('#bmdList .bmd-name')].map((x) => x.textContent)`);
    await js(`closeBmDrop()`);
    check(bd1.shown && bd1.names.length === 2 && bd1.names[0].length > 15 && bd2.length === 1 && bd2[0] === '另一个网站', `⋮ → ★ 书签：下拉列出 ${bd1.names.length} 个书签（名字完整显示），搜索“另一个”剩 ${bd2.join('、')}`);

    // 书签栏：书签多了不挤成一两个字，放不下的收进 »；书签页“批量删除”
    await js(`setBookmarks(Array.from({ length: 30 }, (_, i) => ({ title: '一个比较长的书签名字 ' + (i + 1), url: 'https://site' + i + '.test/' })))`);
    await sleep(400);
    const bb = await js(`(() => { const v = [...document.querySelectorAll('#bookmarksBar button:not(.bm-more)')].filter((b) => !b.hidden); return { n: v.length, minW: Math.min(...v.map((b) => b.offsetWidth)), more: !!document.querySelector('#bookmarksBar .bm-more') }; })()`);
    check(bb.more && bb.minW >= 60 && bb.n < 30, `书签栏：显示得下的 ${bb.n} 个保持正常宽度（最窄 ${bb.minW} 像素），其余收进 »`);
    await js(`openSpecial('dm://bookmarks')`);
    await sleep(800);
    await js(`document.querySelector('.page.active [data-a=multi]').click()`);
    await sleep(200);
    await js(`(() => { const r = document.querySelectorAll('.page.active .bm-item'); r[0].click(); })()`);
    await sleep(100);
    await js(`(() => { const r = document.querySelectorAll('.page.active .bm-item'); r[1].click(); })()`);
    await sleep(200);
    const bsel = await js(`({ n: document.querySelector('.page.active .bm-seln').textContent, del: document.querySelector('.page.active [data-a=del]').textContent })`);
    await shot('bm-page-select.png');
    await js(`document.querySelector('.page.active [data-a=del]').click()`);
    await sleep(400);
    await js(`document.querySelector('#modal [data-choose=ok]').click()`);
    await sleep(500);
    const bleft = await js(`bookmarks().length`);
    check(/2/.test(bsel.n) && /2/.test(bsel.del) && bleft === 28, `书签页批量删除：勾选 2 个（“${bsel.del}”），确认后剩 ${bleft} 个`);

    // 书签同步配对：模拟手机用配对码同步并配对；关掉配对码后书签页显示“已和 1 台手机配对”，可以取消配对
    {
      const info = await js(`window.dmp.bmSyncStart()`);
      const r = await new Promise((resolve) => {
        const rq = http.request({ host: '127.0.0.1', port: info.port, path: '/sync', method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DM-Code': info.code, 'X-DM-Pair-Req': 'test-phone', 'X-DM-Name': encodeURIComponent('测试手机') } }, (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
        rq.end(JSON.stringify({ items: [{ title: '手机上的书签', url: 'https://from-phone.test/' }], meta: {} }));
      });
      await js(`window.dmp.bmSyncStop()`);
      await sleep(600);
      const got = await js(`bookmarks().some((b) => b.url === 'https://from-phone.test/')`);
      const key = r.status === 200 && JSON.parse(r.body).pair && JSON.parse(r.body).pair.key;
      await js(`openSpecial('dm://bookmarks')`);
      await sleep(900);
      const line = await js(`(document.querySelector('.page.active .bm-pairline') || {}).textContent || ''`);
      await shot('bm-paired.png');
      check(!!key && got && /1 台手机/.test(line) && /测试手机/.test(line), `书签同步配对：手机配对后书签合并进来，书签页显示“${line.split('：')[0]}”`);
      await js(`document.querySelector('.page.active .bm-pairline [data-a=unpair]').click()`);
      await sleep(400);
      await js(`document.querySelector('#modal [data-choose=ok]').click()`);
      await sleep(600);
      check((await js(`window.dmp.bmSyncPairs()`)).length === 0 && await js(`document.querySelector('.page.active .bm-pairline').hidden`), '书签页“取消配对”：配对清空，那一行不再显示');
    }
    // 播放进度跟着文件走：文件挪到别的文件夹、改了名，再加进列表，进度还在（按文件大小 + 修改时间认）
    {
      const d1 = path.join(tmp, 'fp1'), d2 = path.join(tmp, 'fp2');
      fs.mkdirSync(d1, { recursive: true }); fs.mkdirSync(d2, { recursive: true });
      const f1 = path.join(d1, '进度测试.mp4'), f2 = path.join(d2, '改了名的进度测试.mp4');
      fs.copyFileSync(path.join(media, '第01集.mp4'), f1);
      const u1 = dmUrl(f1);
      await js(`player.addItems([{ url: ${JSON.stringify(u1)}, name: '进度测试.mp4', path: ${JSON.stringify(f1)}, size: 1000 }], false)`);
      await js(`store.set('pos.' + ${JSON.stringify(u1)}, 12)`); // 看到第 12 秒
      await js(`player.refreshFps()`);
      await sleep(800);
      fs.renameSync(f1, f2); // 挪到别的文件夹并改名（大小、修改时间不变）
      const u2 = dmUrl(f2);
      await js(`player.addItems([{ url: ${JSON.stringify(u2)}, name: '改了名的进度测试.mp4', path: ${JSON.stringify(f2)}, size: 1000 }], false)`);
      await js(`player.refreshFps()`);
      await sleep(800);
      const p2 = await js(`player.progressOf(${JSON.stringify(u2)})`);
      check(p2 === 12, `播放进度跟着文件走：挪到别的文件夹、改了名后还是从第 ${p2} 秒接着看`);
    }
    // 设置 → 文件名过滤词：“添加…”只输一个词就加上，起名时去掉它
    {
      await js(`openSpecial('dm://settings')`);
      await sleep(800);
      const empty0 = await js(`document.querySelector('.page.active .tjunk').textContent`);
      await js(`document.querySelector('.page.active [data-act=tjadd]').click()`);
      await sleep(300);
      await js(`(() => { const i = document.querySelector('#mBody input'); i.value = '测试网站原创，测试在线'; document.getElementById('mOk').click(); })()`);
      await sleep(500);
      const shown = await js(`document.querySelector('.page.active .tjunk').textContent`);
      const cleaned = await js(`TitleClean.clean('西游记 第2集 测试网站原创 测试在线')`);
      await shot('settings-tjunk.png');
      check(empty0 === '无过滤词' && /测试网站原创/.test(shown) && /测试在线/.test(shown) && cleaned === '西游记 第2集', `设置 → 文件名过滤词：刚装好时是“${empty0}”，“添加…”一次加两个词，起名时都去掉：${cleaned}`);
      await js(`saveSettings({ titleJunk: '' }); TitleClean.setWords('')`);
    }
    // 设置 → 后台运行：关窗口缩到托盘、开机自动后台启动，两个开关能保存
    {
      await js(`openSpecial('dm://settings')`);
      await sleep(800);
      const has = await js(`!!document.querySelector('.page.active [data-bg=closeToTray]') && !!document.querySelector('.page.active [data-bg=autoStart]')`);
      await js(`(() => { const i = document.querySelector('.page.active [data-bg=closeToTray]'); i.checked = true; i.dispatchEvent(new Event('change')); })()`);
      await sleep(400);
      const bg = await js(`window.dmp.bgGet()`);
      await js(`window.dmp.bgSet({ closeToTray: false })`); // 测试里关回去，结束时直接退出
      check(has && bg.closeToTray === true, '设置 → 后台运行：“关窗口时缩到右下角”“开机自动在后台启动”开关能保存');
    }

    // 语言：设置 → 语言 换成英文 / 韩文，整个界面马上换过来；列出剩下没翻译的中文
    const plLeft = `(() => { const out = new Set(); const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const p = n.parentNode; if (!p || p.closest('script,style,[data-no-tr],#tabs,.page:not(.active),#helpPage')) continue; if (/[\u4e00-\u9fff]/.test(n.nodeValue) && p.getClientRects().length) out.add(n.nodeValue.trim()); } return [...out]; })()`;
    for (const [lng, want] of [['en', 'Videos'], ['ko', '영상']]) {
      await js(`window.dmp.setLang('${lng}')`);
      await sleep(3500);
      const pl = await js(`({ lang: document.documentElement.lang, tab: document.querySelector('#plTabs [data-v=video]').firstChild.textContent.trim(), hid: document.querySelector('#plTabs [data-v=hidden]').firstChild.textContent.trim(), multi: document.getElementById('plMulti').textContent, about: document.getElementById('tbAbout').textContent.trim(), left: ${plLeft} })`);
      await shot(`lang-${lng}.png`);
      const lockIn = await js(`(() => { const b = document.getElementById('plLock').getBoundingClientRect(), p = document.getElementById('playlist').getBoundingClientRect(); return b.width > 0 && b.right <= p.right + 1; })()`);
      check(lockIn, `${lng}：播放列表按钮一行放不下时换行，🔒 没有被挤出去`);
      if (pl.left.length) console.log(`  ${lng} 没翻译的：`, JSON.stringify(pl.left));
      check(pl.lang === lng && pl.tab === want && pl.hid === (lng === 'en' ? 'Hidden' : '숨김') && !/[\u4e00-\u9fff]/.test(pl.multi + pl.about) && pl.left.length === 0, `语言换成${lng === 'en' ? '英文' : '韩文'}：界面马上换过来（“${pl.tab}”“${pl.multi}”“${pl.about}”），看得见的地方没有剩下中文`);
    }
    await js(`window.dmp.setLang('auto')`);
    await sleep(3500);
    const plBack = await js(`document.querySelector('#plTabs [data-v=video]').firstChild.textContent.trim()`);
    check(plBack === '影视', '语言改回“自动”：中文系统显示中文');
  } catch (e) {
    console.log('测试出错：', e && e.stack);
    results.push(false);
  }
  console.log(results.every(Boolean) ? '全部通过' : '有失败');
  app.exit(results.every(Boolean) ? 0 : 1);
});
