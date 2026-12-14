'use strict';
/**
 * 书签局域网同步（DM-player ⇄ 安卓 DM 浏览器）：数据只在家里的 Wi-Fi 里直接传，不经过任何服务器。
 *
 * 1. 电脑点“同步书签”：开始在 Wi-Fi 里等手机，显示 4 位配对码（窗口关掉就停止）
 * 2. 手机输入配对码，在 Wi-Fi 里广播 “DMSYNC1 FIND <配对码>” 到 UDP 47123；电脑核对配对码后回 “DMSYNC1 HERE <端口>”
 *    不用输配对码：手机广播 “DMSYNC1 FIND ANY”，电脑的同步窗口开着时回 “DMSYNC1 HERE <端口> <配对码>”，手机直接连上
 *    （只有在电脑上点了“和手机同步”、窗口开着的时候才回应，关掉就停止）
 *    （有的路由器不让设备互相发现，手机也可以手动填电脑上显示的地址）
 * 3. 手机把自己的书签 POST 到 http://电脑:端口/sync（请求头 X-DM-Code 带配对码），电脑合并后把结果发回，两边都存这份
 *
 * 合并规则（和安卓版 BookmarkSync.java 完全一样）：每个书签记最后一次改动的时间（加、改名、删除都算），
 * 同一个网址以最后一次改动为准，所以一边删掉的同步后另一边也删掉，不会删了又冒出来。
 */
const dgram = require('dgram');
const http = require('http');
const os = require('os');

const UDP_PORT = 47123;
const MAX_WRONG = 10; // 配对码错这么多次就停止等待

/** 合并两边的书签：a、b 都是 { items: [{title,url}], meta: { url: { t, del } } }；顺序：a 的在前，b 新增的接在后面 */
function merge(a, b) {
  const A = norm(a), B = norm(b);
  const rec = (side, url) => {
    const m = side.meta[url];
    const item = side.items.find((x) => x.url === url);
    if (m) return { t: +m.t || 0, del: !!m.del, item };
    return item ? { t: 0, del: false, item } : null;
  };
  const urls = [];
  const seen = new Set();
  for (const u of [...A.items.map((x) => x.url), ...B.items.map((x) => x.url), ...Object.keys(A.meta), ...Object.keys(B.meta)]) {
    if (!seen.has(u)) { seen.add(u); urls.push(u); }
  }
  const items = [];
  const meta = {};
  for (const u of urls) {
    const ra = rec(A, u), rb = rec(B, u);
    let w;
    if (!ra) w = rb;
    else if (!rb) w = ra;
    else if (ra.t !== rb.t) w = ra.t > rb.t ? ra : rb;
    else w = ra.del && !rb.del ? rb : ra; // 时间一样：留着的优先
    meta[u] = w.del ? { t: w.t, del: 1 } : { t: w.t };
    if (!w.del) {
      const item = w.item || (ra && ra.item) || (rb && rb.item);
      if (item) items.push({ title: item.title || u, url: u });
    }
  }
  return { items, meta };
}

function norm(x) {
  const items = Array.isArray(x && x.items) ? x.items.filter((i) => i && typeof i.url === 'string' && /^https?:\/\//i.test(i.url)) : [];
  const meta = x && x.meta && typeof x.meta === 'object' ? x.meta : {};
  return { items, meta };
}

/** 电脑在家里 Wi-Fi 里的地址（给手机手动填用） */
function lanIPs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) if (n.family === 'IPv4' && !n.internal && !/^169\.254\./.test(n.address)) out.push(n.address);
  }
  return out;
}

/**
 * 开始等手机：getData() 返回电脑现在的书签；onMerged(merged) 合并好以后调用（电脑存下来）。
 * 返回 { code, port, ips, stop() }
 */
function start({ getData, onMerged, onStatus, log = () => {}, code: fixedCode, udpPort = UDP_PORT }) {
  return new Promise((resolve, reject) => {
    const code = fixedCode || String(Math.floor(1000 + Math.random() * 9000));
    let wrong = 0, stopped = false;
    const server = http.createServer((req, res) => {
      const done = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
      if (req.method !== 'POST' || req.url !== '/sync') return done(404, { error: 'not found' });
      if (req.headers['x-dm-code'] !== code) {
        wrong++;
        log('书签同步：配对码不对', wrong);
        if (wrong >= MAX_WRONG) { onStatus && onStatus('too-many'); stop(); }
        return done(403, { error: 'code' });
      }
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (c) => { body += c; if (body.length > 20 * 1024 * 1024) req.destroy(); });
      req.on('end', () => {
        try {
          const phone = JSON.parse(body);
          const merged = merge(getData(), phone);
          onMerged(merged);
          log('书签同步：完成，共', merged.items.length, '个');
          done(200, merged);
        } catch (e) {
          log('书签同步：出错', e.message);
          done(400, { error: 'bad data' });
        }
      });
    });
    const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    udp.on('message', (msg, rinfo) => {
      const m = /^DMSYNC1 FIND (\d{4}|ANY)$/.exec(String(msg).trim());
      if (!m) return;
      if (m[1] !== 'ANY' && m[1] !== code) { log('书签同步：手机发来的配对码不对'); return; }
      // 手机不知道配对码（FIND ANY）：把配对码一起告诉它，不用手动输入
      const reply = Buffer.from(m[1] === 'ANY' ? `DMSYNC1 HERE ${server.address().port} ${code}` : `DMSYNC1 HERE ${server.address().port}`);
      udp.send(reply, rinfo.port, rinfo.address);
      onStatus && onStatus('found', rinfo.address);
    });
    function stop() {
      if (stopped) return;
      stopped = true;
      try { server.close(); } catch (_) { /* */ }
      try { udp.close(); } catch (_) { /* */ }
    }
    server.on('error', reject);
    server.listen(0, '0.0.0.0', () => {
      const ready = (udpOk) => {
        log('书签同步：开始等待手机，端口', server.address().port, udpOk ? '' : '（自动发现用不了，只能手动填地址）');
        resolve({ code, port: server.address().port, ips: lanIPs(), udpOk, stop });
      };
      // 自动发现的端口被占用时，照样能用：手机手动填电脑地址
      udp.once('error', () => ready(false));
      udp.bind(udpPort, () => ready(true));
    });
  });
}

module.exports = { merge, start, lanIPs, UDP_PORT };
