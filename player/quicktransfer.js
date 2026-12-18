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
 * 5. 配对（和书签同步一样，只要配一次）：没配对过的设备发不进来。
 *    POST /hello → {id, name, kind}（对方的编号）
 *    POST /pair-req {id, name} → 对方屏幕上弹出 4 位配对码（可以点“拒绝”，3 分钟内不能再来）；
 *    POST /pair {id, name, code} → 码对了回 {ok, key, id, name}，两边记下同一个密钥；错 5 次或 3 分钟没输就作废
 *    以后 /offer 带 X-DM-Pair（自己的编号）、X-DM-Time、X-DM-Sig（用密钥对“时间\n内容”算的签名），对方认得才收；
 */
const dgram = require('dgram');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const UDP_PORT = 47124;
const ASK_TIMEOUT = 120 * 1000;
const BLOCK_MS = 3 * 60 * 1000; // 拒绝配对后 3 分钟内不能再来
const PAIR_TIMEOUT = 3 * 60 * 1000; // 配对码 3 分钟内有效
function sign(key, ts, body) { return crypto.createHmac('sha256', key).update(String(ts) + '\n' + body).digest('hex'); }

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
function start({ name, kind = 'pc', dir, ask, pairs = null, onPairCode = () => {}, onPaired = () => {}, onKey = () => false, onProgress = () => {}, onFile = () => {}, onDone = () => {}, log = () => {}, udpPort = UDP_PORT }) {
  return new Promise((resolve, reject) => {
    const offers = new Map(); // token → {files, from, got:Set}
    const blocked = new Map(); // 拒绝过的：对方编号 → 到什么时候之前不能再来
    let pending = null; // 正在连接：{pid, from, code, wrong, t}
    const server = http.createServer((req, res) => {
      const done = (status, body) => { if (!res.headersSent) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); } };
      const u = new URL(req.url, 'http://x');
      if (req.method !== 'POST') return done(404, { error: 'not found' });
      const readJson = (cb) => {
        let body = '';
        req.setEncoding('utf8');
        req.on('data', (c) => { body += c; if (body.length > 1024 * 1024) req.destroy(); });
        req.on('end', () => { let o; try { o = JSON.parse(body); } catch (_) { return done(400, { error: 'bad' }); } cb(o, body); });
      };
      if (u.pathname === '/hello') { req.resume(); return done(200, { id: pairs ? pairs.id : '', name, kind }); }
      if (u.pathname === '/pair-req' && pairs) {
        // 别人点了“连接”：这边弹出 4 位配对码（可以点“拒绝”），对方输入配对码就连好；拒绝的话 3 分钟内它不能再来
        return readJson((o) => {
          const pid = String(o.id || '').slice(0, 64), from = String(o.name || '').slice(0, 60) || '对方';
          if (!pid) return done(400, { error: 'bad' });
          const until = blocked.get(pid) || 0;
          if (until > Date.now()) return done(403, { error: 'blocked', wait: Math.ceil((until - Date.now()) / 1000) });
          pending = { pid, from, code: pairCode(), wrong: 0, t: Date.now() };
          log('快传：', from, '要连接');
          onPairCode({ code: pending.code, from, id: pid });
          done(200, { ok: true });
        });
      }
      if (u.pathname === '/pair' && pairs) {
        return readJson((o) => {
          const pid = String(o.id || '').slice(0, 64);
          const until = blocked.get(pid) || 0;
          if (until > Date.now()) return done(403, { error: 'rejected', wait: Math.ceil((until - Date.now()) / 1000) });
          if (!pending || pending.pid !== pid || Date.now() - pending.t > PAIR_TIMEOUT) return done(403, { error: 'expired' });
          if (String(o.code || '').trim() !== pending.code) {
            if (++pending.wrong >= 5) { pending = null; onPairCode(null); return done(403, { error: 'expired' }); }
            return done(403, { error: 'code' });
          }
          const from = pending.from;
          pending = null;
          const key = pairs.add(pid, from);
          onPairCode(null);
          onPaired({ from });
          log('快传：和', from, '连好了');
          done(200, { ok: true, key, id: pairs.id, name });
        });
      }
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
          // 只收配对过的设备发来的
          if (pairs) {
            const pid = String(req.headers['x-dm-pair'] || ''), ts = Number(req.headers['x-dm-time']), sig = String(req.headers['x-dm-sig'] || '');
            const p = pid && pairs.get(pid);
            if (!p || !ts || Math.abs(Date.now() - ts) > 10 * 60 * 1000 || sig.length !== 64 || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(p.key, ts, body)))) {
              log('快传：', from, '没有配对，不收');
              return done(403, { ok: false, error: 'pair' });
            }
          }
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
      /** 点了“拒绝”：这次的配对码作废，3 分钟内它不能再来 */
      rejectPair() { if (pending) { blocked.set(pending.pid, Date.now() + BLOCK_MS); log('快传：拒绝了', pending.from, '的连接'); pending = null; } onPairCode(null); },
      stop() {
        if (stopped) return;
        stopped = true;
        try { server.close(); if (server.closeAllConnections) server.closeAllConnections(); } catch (_) { /* */ }
        try { udp.close(); } catch (_) { /* */ }
      },
    };
    server.requestTimeout = 0; // 对方暂停发送时连接一直连着，不要自己断开
    server.timeout = 0;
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
/**
 * ctl：{ paused, stopped } 发送时可以暂停（停在原地不读文件，对方等着）和停止（断开，对方删掉没收完的那个）
 */
async function send({ host, port, files, from, pairs = null, ctl = {}, onProgress = () => {} }) {
  const list = files.map((p) => ({ path: p, name: path.basename(p), size: fs.statSync(p).size }));
  const body = JSON.stringify({ from, files: list.map((f) => ({ name: f.name, size: f.size })) });
  const headers = { 'Content-Type': 'application/json' };
  if (pairs) {
    // 先问对方是谁；没配对过就返回 needPair，界面上配对后再发
    const h = await post(host, port, '/hello', '');
    const peer = { id: String((h.body && h.body.id) || ''), name: String((h.body && h.body.name) || '') };
    const p = peer.id && pairs.get(peer.id);
    if (!p) return { ok: false, needPair: true, peer, sent: 0 };
    const ts = Date.now();
    Object.assign(headers, { 'X-DM-Pair': pairs.id, 'X-DM-Time': String(ts), 'X-DM-Sig': sign(p.key, ts, body) });
  }
  const r = await post(host, port, '/offer', body, headers);
  if (r.status === 403 && r.body && r.body.error === 'pair') {
    // 对方那边没有这个配对了（重装、取消配对）：这边也删掉，重新配
    const h = await post(host, port, '/hello', '').catch(() => ({ body: {} }));
    if (pairs && h.body && h.body.id) pairs.remove(String(h.body.id));
    return { ok: false, needPair: true, peer: { id: String((h.body && h.body.id) || ''), name: String((h.body && h.body.name) || '') }, sent: 0 };
  }
  if (r.status === 403) return { ok: false, refused: true, sent: 0 };
  if (r.status !== 200 || !r.body.token) throw new Error('对方出错了（' + r.status + '）');
  const token = r.body.token;
  const total = list.reduce((a, f) => a + f.size, 0);
  let totalSent = 0, sent = 0;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (ctl.stopped) break;
    try {
    await new Promise((resolve, reject) => {
      const req = http.request({ host, port, path: `/file?token=${token}&i=${i}`, method: 'POST', headers: { 'Content-Length': f.size, 'Content-Type': 'application/octet-stream' } }, (res) => {
        res.resume();
        res.on('end', () => (res.statusCode === 200 ? resolve() : reject(new Error('对方没收好“' + f.name + '”（' + res.statusCode + '）'))));
      });
      req.on('error', reject);
      let mine = 0, last = 0;
      const rs = fs.createReadStream(f.path);
      // 自己一块一块往外写（不用 pipe：pipe 会自己接着读，暂停不住）
      let waiting = false;
      const hold = () => {
        if (waiting) return;
        waiting = true;
        rs.pause();
        if (!ctl.paused) { req.once('drain', () => { waiting = false; if (ctl.paused || ctl.stopped) hold(); else rs.resume(); }); return; } // 对方收得慢：等它收完这块
        const t = setInterval(() => {
          if (ctl.stopped) { clearInterval(t); rs.destroy(); req.destroy(new Error('stopped')); }
          else if (!ctl.paused && !req.writableNeedDrain) { clearInterval(t); waiting = false; rs.resume(); }
        }, 150);
      };
      rs.on('data', (c) => {
        if (ctl.stopped) { rs.destroy(); req.destroy(new Error('stopped')); return; }
        if (!req.write(c) || ctl.paused) hold(); // 对方收得慢或者点了暂停：先不读
        mine += c.length;
        const now = Date.now();
        if (now - last > 250) { last = now; onProgress({ i, name: f.name, sent: mine, size: f.size, total, totalSent: totalSent + mine, count: list.length }); }
      });
      rs.on('end', () => req.end());
      rs.on('error', reject);
      if (ctl.paused) hold();
    });
    } catch (e) {
      if (ctl.stopped) break;
      throw e;
    }
    totalSent += f.size;
    sent++;
    onProgress({ i, name: f.name, sent: f.size, size: f.size, total, totalSent, count: list.length });
  }
  await post(host, port, `/done?token=${token}`, '').catch(() => {});
  if (ctl.stopped) return { ok: false, stopped: true, sent };
  return { ok: true, sent };
}

/** 请对方弹出配对码：{ok:true}；3 分钟内被拒绝过 {ok:false, blocked:true, wait 秒} */
async function pairRequest({ host, port, pairs, name }) {
  const r = await post(host, port, '/pair-req', JSON.stringify({ id: pairs.id, name }), { 'Content-Type': 'application/json' });
  if (r.status === 404) throw new Error('对方的 DM 版本太旧，请先更新');
  if (r.status === 200 && r.body.ok) return { ok: true };
  return { ok: false, blocked: (r.body && r.body.error) === 'blocked', wait: Number(r.body && r.body.wait) || 0 };
}
/** 输入对方屏幕上的配对码：对了 {ok:true, name}；不对 {wrong}；对方点了拒绝 {rejected}；作废了（超时、错太多次）{expired} */
async function pairConfirm({ host, port, pairs, name, code }) {
  const r = await post(host, port, '/pair', JSON.stringify({ id: pairs.id, name, code: String(code || '').trim() }), { 'Content-Type': 'application/json' });
  if (r.status === 200 && r.body.ok && r.body.key && r.body.id) { pairs.add(String(r.body.id), String(r.body.name || ''), String(r.body.key)); return { ok: true, name: r.body.name }; }
  const e = (r.body && r.body.error) || '';
  return { ok: false, wrong: e === 'code', rejected: e === 'rejected', expired: e === 'expired' || !e, wait: Number(r.body && r.body.wait) || 0 };
}

/** 配对记录存在一个 json 文件里：{id, pairs:{对方编号:{key,name,at}}} */
function pairStore(file) {
  let d = null;
  const load = () => {
    if (!d) {
      try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { d = {}; }
      if (!d.id) d.id = crypto.randomBytes(8).toString('hex');
      if (!d.pairs || typeof d.pairs !== 'object') d.pairs = {};
      save();
    }
    return d;
  };
  const save = () => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(d)); } catch (_) { /* */ } };
  return {
    get id() { return load().id; },
    get: (pid) => load().pairs[pid] || null,
    add(pid, name, key) {
      load().pairs[pid] = { key: key || crypto.randomBytes(24).toString('hex'), name: name || '对方', at: Date.now() };
      save();
      return d.pairs[pid].key;
    },
    remove(pid) { delete load().pairs[pid]; save(); },
    list: () => Object.entries(load().pairs).map(([id, p]) => ({ id, name: p.name, at: p.at })),
  };
}

/** 把上传日志的密钥发给 host:port，对方收下返回 true */
async function sendKey({ host, port, from, token }) {
  const r = await post(host, port, '/logkey', JSON.stringify({ from, token }), { 'Content-Type': 'application/json' });
  return r.status === 200 && !!r.body.ok;
}

/** 问对方是谁：{id, name} */
async function hello({ host, port }) {
  const h = await post(host, port, '/hello', '');
  return { id: String((h.body && h.body.id) || ''), name: String((h.body && h.body.name) || '') };
}

/** 生成 4 位配对码 */
const pairCode = () => String(crypto.randomInt(0, 10000)).padStart(4, '0');

module.exports = { hello, pairCode, start, find, send, sendKey, pairRequest, pairConfirm, pairStore, lanIPs, safeName, UDP_PORT };
