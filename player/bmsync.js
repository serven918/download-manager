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
const crypto = require('crypto');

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

/** 配对后同步的签名：HMAC-SHA256(密钥, 时间 + 换行 + 内容)，密钥本身不在网上传 */
function sign(key, ts, body) { return crypto.createHmac('sha256', key).update(String(ts) + '\n' + body).digest('hex'); }
const SIG_WINDOW_MS = 10 * 60 * 1000; // 签名里的时间和电脑差这么多以内才算（防止被录下来重放）

/**
 * 同步服务：getData() 返回电脑现在的书签（可以是 Promise）；onMerged(merged) 合并好以后调用（电脑存下来）。
 * - 配对码：openCode() 打开（返回新的 4 位配对码），closeCode() 关掉；code 选项或不传 codeOff 时一开始就打开（旧用法）
 * - 配对：pairs = { get(id) → {key}, add(id, info) → key, pcId, pcName }。手机用配对码同步时带上 X-DM-Pair-Req（手机的编号），
 *   电脑生成一个密钥记下来、在结果里交给手机；以后手机带签名（X-DM-Pair、X-DM-Time、X-DM-Sig）同步，电脑上不用点任何东西
 * 返回 { code, port, ips, udpOk, stop(), openCode(), closeCode() }
 */
function start({ getData, onMerged, onStatus, log = () => {}, code: fixedCode, codeOff = false, pairs = null, udpPort = UDP_PORT }) {
  return new Promise((resolve, reject) => {
    const newCode = () => String(Math.floor(1000 + Math.random() * 9000));
    let code = codeOff ? null : (fixedCode || newCode());
    let wrong = 0, stopped = false;
    const api = {};
    const server = http.createServer((req, res) => {
      const done = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
      if (req.method !== 'POST' || req.url !== '/sync') return done(404, { error: 'not found' });
      const pairId = req.headers['x-dm-pair'];
      const byCode = !pairId;
      if (byCode && (!code || req.headers['x-dm-code'] !== code)) {
        wrong++;
        log('书签同步：配对码不对', wrong);
        if (wrong >= MAX_WRONG) { onStatus && onStatus('too-many'); api.closeCode(); }
        return done(403, { error: 'code' });
      }
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (c) => { body += c; if (body.length > 20 * 1024 * 1024) req.destroy(); });
      req.on('end', async () => {
        try {
          if (!byCode) {
            // 配对过的手机：核对签名
            const p = pairs && pairs.get(pairId);
            const ts = Number(req.headers['x-dm-time']);
            const sig = String(req.headers['x-dm-sig'] || '');
            if (!p || !ts || Math.abs(Date.now() - ts) > SIG_WINDOW_MS || sig.length !== 64 || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(p.key, ts, body)))) {
              log('书签同步：配对的签名不对（可能已经取消配对）');
              return done(403, { error: 'pair' });
            }
          }
          const phone = JSON.parse(body);
          const merged = merge(await getData(), phone);
          onMerged(merged);
          const out = { ...merged };
          // 用配对码同步、手机要配对：生成密钥交给手机，以后直接同步
          const want = req.headers['x-dm-pair-req'];
          if (byCode && want && pairs) {
            const key = pairs.add(String(want).slice(0, 64), { name: decodeURIComponent(String(req.headers['x-dm-name'] || '手机')).slice(0, 60) });
            out.pair = { key, pcId: pairs.pcId, pcName: pairs.pcName };
            onStatus && onStatus('paired', String(req.headers['x-dm-name'] || ''));
            log('书签同步：手机已配对');
          }
          log('书签同步：完成，共', merged.items.length, '个', byCode ? '（配对码）' : '（已配对）');
          onStatus && onStatus('synced', byCode ? 'code' : 'pair');
          done(200, out);
        } catch (e) {
          log('书签同步：出错', e.message);
          done(400, { error: 'bad data' });
        }
      });
    });
    const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    udp.on('message', (msg, rinfo) => {
      const text = String(msg).trim();
      // 配对过的手机：DMSYNC1 FINDP <手机编号> → 是配对过的才回应
      const mp = /^DMSYNC1 FINDP (\S{1,64})$/.exec(text);
      if (mp) {
        if (pairs && pairs.get(mp[1])) udp.send(Buffer.from(`DMSYNC1 HERE ${server.address().port}`), rinfo.port, rinfo.address);
        return;
      }
      const m = /^DMSYNC1 FIND (\d{4}|ANY)$/.exec(text);
      if (!m || !code) return; // 没开配对码时不回应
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
    api.stop = stop;
    api.openCode = () => { code = newCode(); wrong = 0; api.code = code; return code; };
    api.closeCode = () => { code = null; api.code = null; };
    server.on('error', reject);
    server.listen(0, '0.0.0.0', () => {
      const ready = (udpOk) => {
        log('书签同步：开始等待手机，端口', server.address().port, udpOk ? '' : '（自动发现用不了，只能手动填地址）');
        Object.assign(api, { code, port: server.address().port, ips: lanIPs(), udpOk });
        resolve(api);
      };
      // 自动发现的端口被占用时，照样能用：手机手动填电脑地址
      udp.once('error', () => ready(false));
      udp.bind(udpPort, () => ready(true));
    });
  });
}

module.exports = { merge, start, lanIPs, sign, UDP_PORT };
