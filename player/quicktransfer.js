'use strict';
/**
 * 内网快传（DM-player ⇄ 安卓 DM 播放器）：同一个 Wi-Fi 里直接传文件，不经过任何服务器。和安卓 com.dm.core.QuickTransfer 规则一样。
 *
 * 1. 打开“快传”窗口时开始等待（关掉窗口就停止）：一个 HTTP 端口收文件，UDP 47124 回应“找设备”
 * 2. 找设备：广播 “DMQT1 FIND”，开着快传的设备回 “DMQT1 HERE <端口> <pc|phone> <名字(URL 编码)>”
 * 3. 发文件：POST /offer {from, files:[{name,size}]} → 对方弹框问要不要接收（最多等 2 分钟）
 *    同意：回 {ok:true, token}；拒绝：403 {ok:false}
 *    然后每个文件 POST /file?token=…&i=序号（内容就是文件本身），最后 POST /done?token=…
 * 4. 收到的文件放进接收文件夹，同名的自动加 (1)、(2)…，不会覆盖
 */
const dgram = require('dgram');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const UDP_PORT = 47124;
const ASK_TIMEOUT = 120 * 1000;

function lanIPs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) if (n.family === 'IPv4' && !n.internal && !/^169\.254\./.test(n.address)) out.push(n.address);
  }
  return out;
}
/** 广播地址：每块网卡算一个（有的路由器不转发 255.255.255.255） */
function broadcastAddrs() {
  const out = new Set(['255.255.255.255']);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) {
      if (n.family !== 'IPv4' || n.internal || !n.netmask) continue;
      const ip = n.address.split('.').map(Number), m = n.netmask.split('.').map(Number);
      out.add(ip.map((x, i) => (x | (~m[i] & 255))).join('.'));
    }
  }
  return [...out];
}
/** 文件名里不能用的字符去掉，只留名字（不能带路径） */
function safeName(n) {
  const base = String(n || '').split(/[\\/]/).pop().replace(/[\x00-\x1f<>:"|?*]/g, '_').trim().slice(0, 200);
  return base && base !== '.' && base !== '..' ? base : 'file';
}
function uniquePath(dir, name) {
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name);
  for (let i = 1; fs.existsSync(p); i++) p = path.join(dir, `${stem} (${i})${ext}`);
  return p;
}

/**
 * 开始等待接收。opts:
 *  name：本机名字；kind：'pc' | 'phone'；dir：接收文件夹
 *  ask({from, files, ip}) → Promise<boolean>：要不要接收
 *  onProgress({token, i, name, got, size})、onFile({path, name, size, from})、onDone({token, from, count})
 * 返回 Promise<{ port, ips, udpOk, stop() }>
 */
function start({ name, kind = 'pc', dir, ask, onKey = () => false, onProgress = () => {}, onFile = () => {}, onDone = () => {}, log = () => {}, udpPort = UDP_PORT }) {
  return new Promise((resolve, reject) => {
    const offers = new Map(); // token → {files, from, got:Set}
    const server = http.createServer((req, res) => {
      const done = (status, body) => { if (!res.headersSent) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); } };
      const u = new URL(req.url, 'http://x');
      if (req.method !== 'POST') return done(404, { error: 'not found' });
      // 手机把“上传日志”的密钥发过来（用户在手机上点了“发给电脑”）：收不收由 onKey 决定
      if (u.pathname === '/logkey') {
        let body = '';
        req.setEncoding('utf8');
        req.on('data', (c) => { body += c; if (body.length > 4096) req.destroy(); });
        req.on('end', async () => {
          let o;
          try { o = JSON.parse(body); } catch (_) { return done(400, { error: 'bad' }); }
          let yes = false;
          try { yes = !!(await onKey({ from: String(o.from || '').slice(0, 60) || '手机', token: String(o.token || ''), ip: req.socket.remoteAddress })); } catch (_) { yes = false; }
          done(yes ? 200 : 403, { ok: yes });
        });
        return;
      }
      if (u.pathname === '/offer') {
        let body = '';
        req.setEncoding('utf8');
        req.on('data', (c) => { body += c; if (body.length > 1024 * 1024) req.destroy(); });
        req.on('end', async () => {
          let o;
          try { o = JSON.parse(body); } catch (_) { return done(400, { error: 'bad' }); }
          const files = (Array.isArray(o.files) ? o.files : []).slice(0, 500).map((f) => ({ name: safeName(f.name), size: Math.max(0, Number(f.size) || 0) }));
          if (!files.length) return done(400, { error: 'no files' });
          const from = String(o.from || '').slice(0, 60) || '对方';
          log('快传：', from, '想发来', files.length, '个文件');
          let yes = false;
          let timer;
          try { yes = await Promise.race([Promise.resolve(ask({ from, files, ip: req.socket.remoteAddress })), new Promise((r) => { timer = setTimeout(() => r(false), ASK_TIMEOUT); })]); } catch (_) { yes = false; }
          clearTimeout(timer);
          if (!yes) { log('快传：没有接收'); return done(403, { ok: false }); }
          const token = crypto.randomBytes(16).toString('hex');
          offers.set(token, { files, from, got: new Set(), t: Date.now() });
          done(200, { ok: true, token });
        });
        return;
      }
      const offer = offers.get(u.searchParams.get('token') || '');
      if (!offer) return done(403, { error: 'token' });
      if (u.pathname === '/file') {
        const i = Number(u.searchParams.get('i'));
        const f = offer.files[i];
        if (!f || offer.got.has(i)) return done(400, { error: 'index' });
        offer.got.add(i);
        try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* 下面写文件时会报错 */ }
        const dest = uniquePath(dir, f.name);
        const tmp = dest + '.dmqt';
        const out = fs.createWriteStream(tmp);
        let got = 0, last = 0;
        req.on('data', (c) => {
          got += c.length;
          const now = Date.now();
          if (now - last > 300) { last = now; onProgress({ token: u.searchParams.get('token'), i, name: f.name, got, size: f.size, from: offer.from }); }
        });
        req.pipe(out);
        const fail = () => { out.destroy(); fs.rm(tmp, { force: true }, () => {}); offer.got.delete(i); };
        req.on('aborted', fail);
        out.on('error', () => { fail(); done(500, { error: 'write' }); });
        out.on('finish', () => {
          if (f.size && got !== f.size) { fs.rm(tmp, { force: true }, () => {}); offer.got.delete(i); return done(400, { error: 'size' }); }
          fs.rename(tmp, dest, (err) => {
            if (err) return done(500, { error: 'rename' });
            onProgress({ token: u.searchParams.get('token'), i, name: f.name, got, size: got, from: offer.from });
            onFile({ path: dest, name: path.basename(dest), size: got, from: offer.from });
            log('快传：收到', path.basename(dest), got);
            done(200, { ok: true });
          });
        });
        return;
      }
      if (u.pathname === '/done') {
        offers.delete(u.searchParams.get('token'));
        onDone({ from: offer.from, count: offer.got.size });
        req.resume();
        return done(200, { ok: true });
      }
      done(404, { error: 'not found' });
    });
    const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    udp.on('message', (msg, rinfo) => {
      if (!/^DMQT1 FIND\b/.test(String(msg))) return;
      udp.send(Buffer.from(`DMQT1 HERE ${server.address().port} ${kind} ${encodeURIComponent(name)}`), rinfo.port, rinfo.address);
    });
    let stopped = false;
    const api = {
      stop() {
        if (stopped) return;
        stopped = true;
        try { server.close(); if (server.closeAllConnections) server.closeAllConnections(); } catch (_) { /* */ }
        try { udp.close(); } catch (_) { /* */ }
      },
    };
    server.on('error', reject);
    server.listen(0, '0.0.0.0', () => {
      const ready = (udpOk) => { Object.assign(api, { port: server.address().port, ips: lanIPs(), udpOk }); log('快传：开始等待，端口', api.port); resolve(api); };
      udp.once('error', () => ready(false));
      udp.bind(udpPort, () => ready(true));
    });
  });
}

/** 在 Wi-Fi 里找开着快传的设备：返回 [{host, port, kind, name}] */
function find({ timeout = 1500, udpPort = UDP_PORT, extra = [] } = {}) {
  return new Promise((resolve) => {
    const found = new Map();
    const s = dgram.createSocket('udp4');
    const own = new Set(lanIPs());
    s.on('message', (msg, rinfo) => {
      const m = /^DMQT1 HERE (\d+) (\w+) (\S*)/.exec(String(msg));
      if (!m) return;
      const key = rinfo.address + ':' + m[1];
      let nm = '';
      try { nm = decodeURIComponent(m[3]); } catch (_) { nm = m[3]; }
      found.set(key, { host: rinfo.address, port: Number(m[1]), kind: m[2], name: nm || rinfo.address, self: own.has(rinfo.address) || rinfo.address === '127.0.0.1' });
    });
    s.on('error', () => { try { s.close(); } catch (_) { /* */ } resolve([...found.values()]); });
    s.bind(0, () => {
      try { s.setBroadcast(true); } catch (_) { /* */ }
      const ping = Buffer.from('DMQT1 FIND');
      for (const a of [...broadcastAddrs(), ...extra]) s.send(ping, udpPort, a, () => {});
      setTimeout(() => { try { s.close(); } catch (_) { /* */ } resolve([...found.values()]); }, timeout);
    });
  });
}

function post(host, port, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, path: p, method: 'POST', headers: Object.assign({ 'Content-Length': Buffer.isBuffer(body) ? body.length : Buffer.byteLength(body || '') }, headers), timeout: ASK_TIMEOUT + 10000 }, (res) => {
      let d = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { d += c; });
      res.on('end', () => { let j = {}; try { j = JSON.parse(d); } catch (_) { /* */ } resolve({ status: res.statusCode, body: j }); });
    });
    req.on('timeout', () => req.destroy(new Error('对方没有回应')));
    req.on('error', reject);
    req.end(body);
  });
}

/**
 * 发文件给 host:port。files：本地文件路径。onProgress({i, name, sent, size, total, totalSent})
 * 返回 { ok, sent, refused }
 */
async function send({ host, port, files, from, onProgress = () => {} }) {
  const list = files.map((p) => ({ path: p, name: path.basename(p), size: fs.statSync(p).size }));
  const r = await post(host, port, '/offer', JSON.stringify({ from, files: list.map((f) => ({ name: f.name, size: f.size })) }), { 'Content-Type': 'application/json' });
  if (r.status === 403) return { ok: false, refused: true, sent: 0 };
  if (r.status !== 200 || !r.body.token) throw new Error('对方出错了（' + r.status + '）');
  const token = r.body.token;
  const total = list.reduce((a, f) => a + f.size, 0);
  let totalSent = 0, sent = 0;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    await new Promise((resolve, reject) => {
      const req = http.request({ host, port, path: `/file?token=${token}&i=${i}`, method: 'POST', headers: { 'Content-Length': f.size, 'Content-Type': 'application/octet-stream' } }, (res) => {
        res.resume();
        res.on('end', () => (res.statusCode === 200 ? resolve() : reject(new Error('对方没收好“' + f.name + '”（' + res.statusCode + '）'))));
      });
      req.on('error', reject);
      let mine = 0, last = 0;
      const rs = fs.createReadStream(f.path);
      rs.on('data', (c) => {
        mine += c.length;
        const now = Date.now();
        if (now - last > 250) { last = now; onProgress({ i, name: f.name, sent: mine, size: f.size, total, totalSent: totalSent + mine, count: list.length }); }
      });
      rs.on('error', reject);
      rs.pipe(req);
    });
    totalSent += f.size;
    sent++;
    onProgress({ i, name: f.name, sent: f.size, size: f.size, total, totalSent, count: list.length });
  }
  await post(host, port, `/done?token=${token}`, '').catch(() => {});
  return { ok: true, sent };
}

/** 把上传日志的密钥发给 host:port，对方收下返回 true */
async function sendKey({ host, port, from, token }) {
  const r = await post(host, port, '/logkey', JSON.stringify({ from, token }), { 'Content-Type': 'application/json' });
  return r.status === 200 && !!r.body.ok;
}

module.exports = { start, find, send, sendKey, lanIPs, safeName, UDP_PORT };
