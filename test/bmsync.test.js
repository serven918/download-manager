// 书签局域网同步：合并规则 + 模拟手机在 Wi-Fi 里找到电脑、发书签过去
'use strict';
const assert = require('assert');
const dgram = require('dgram');
const http = require('http');
const { merge, start } = require('../player/bmsync');

let fail = 0;
function check(ok, msg) { console.log((ok ? '✓ ' : '✗ ') + msg); if (!ok) fail++; }

(async () => {
  // 1. 合并：两边各加了不同的书签 → 合在一起；一边删了（删的时间比另一边加的晚）→ 两边都删；一边改了名 → 用新名字
  const pc = {
    items: [{ title: '百度', url: 'https://www.baidu.com/' }, { title: 'B站', url: 'https://www.bilibili.com/' }],
    meta: { 'https://www.baidu.com/': { t: 100 }, 'https://www.bilibili.com/': { t: 300 }, 'https://old.example.com/': { t: 500, del: 1 } },
  };
  const phone = {
    items: [{ title: '百度一下', url: 'https://www.baidu.com/' }, { title: '旧网站', url: 'https://old.example.com/' }, { title: '红果', url: 'https://hongguoduanju.com/' }],
    meta: { 'https://www.baidu.com/': { t: 200 }, 'https://old.example.com/': { t: 400 }, 'https://hongguoduanju.com/': { t: 50 } },
  };
  const m = merge(pc, phone);
  const urls = m.items.map((x) => x.url);
  check(urls.length === 3 && urls.includes('https://hongguoduanju.com/') && urls.includes('https://www.bilibili.com/'), `两边各自加的书签合在一起（${urls.length} 个）`);
  check(!urls.includes('https://old.example.com/') && m.meta['https://old.example.com/'].del, '电脑上后删掉的书签，手机上的也删掉（不会删了又冒出来）');
  check(m.items.find((x) => x.url === 'https://www.baidu.com/').title === '百度一下', '手机上后改的名字生效');
  const again = merge(m, m);
  let same = true; try { assert.deepStrictEqual(again, m); } catch (_) { same = false; }
  check(same, '再同步一次结果不变');
  // 以前的书签没有改动时间：当成很早以前加的，不会被误删
  const legacy = merge({ items: [{ title: 'A', url: 'https://a.com/' }], meta: {} }, { items: [], meta: {} });
  check(legacy.items.length === 1, '旧书签（没有改动时间）同步后还在');

  // 2. 模拟一次真的同步：手机广播配对码找电脑，然后把书签发过去
  const port = 47000 + Math.floor(Math.random() * 900);
  let pcData = pc, merged = null, wrongStatus = null;
  const s = await start({ getData: () => pcData, onMerged: (x) => { pcData = x; merged = x; }, onStatus: (t) => { if (t === 'too-many') wrongStatus = t; }, code: '4821', udpPort: port });
  check(/^\d{4}$/.test(s.code) && s.port > 0, `电脑开始等待：配对码 ${s.code}，地址 ${s.ips.join(', ') || '（无网卡）'}:${s.port}`);

  const find = (code) => new Promise((resolve) => {
    const u = dgram.createSocket('udp4');
    const timer = setTimeout(() => { u.close(); resolve(null); }, 800);
    u.on('message', (msg, r) => { clearTimeout(timer); u.close(); resolve({ msg: String(msg), from: r.address }); });
    u.bind(0, () => u.send(Buffer.from('DMSYNC1 FIND ' + code), port, '127.0.0.1'));
  });
  check((await find('1111')) === null, '配对码不对：电脑不回应');
  const found = await find('4821');
  const hp = found && /^DMSYNC1 HERE (\d+)$/.exec(found.msg);
  check(!!hp && +hp[1] === s.port, `配对码对了：电脑回应自己的端口（${found && found.msg}）`);
  const any = await find('ANY');
  const ha = any && /^DMSYNC1 HERE (\d+) (\d{4})$/.exec(any.msg);
  check(!!ha && +ha[1] === s.port && ha[2] === '4821', `不输配对码（FIND ANY）：电脑开着同步窗口时把端口和配对码一起告诉手机（${any && any.msg}）`);

  const post = (code, body) => new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: s.port, path: '/sync', method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DM-Code': code } }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    req.end(JSON.stringify(body));
  });
  const r = await post('4821', phone);
  const back = JSON.parse(r.body);
  check(r.status === 200 && back.items.length === 3 && merged && merged.items.length === 3, '手机发来书签：电脑合并、保存，并把合并结果发回手机');
  check((await post('0000', phone)).status === 403, '配对码不对：拒绝');
  for (let i = 0; i < 10; i++) await post('9999', phone);
  check(wrongStatus === 'too-many', '配对码错 10 次：电脑停止等待');
  s.stop();

  // 3. 配对：第一次用配对码同步时配对，以后不用配对码、电脑上不用点，带签名直接同步；没配对的、签名不对的、取消配对后都连不上
  const crypto = require('crypto');
  const { sign } = require('../player/bmsync');
  const pairs = {};
  const api = { pcId: 'pc1', pcName: 'PC', get: (id) => pairs[id] || null, add: (id, info) => { const key = crypto.randomBytes(32).toString('hex'); pairs[id] = { key, ...info }; return key; } };
  const port2 = port + 1;
  let pc2 = { items: [{ title: '电脑', url: 'https://pc.test/' }], meta: {} };
  const svc = await start({ getData: async () => pc2, onMerged: (x) => { pc2 = x; }, onStatus() {}, pairs: api, codeOff: true, udpPort: port2 });
  const req = (headers, body) => new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port: svc.port, path: '/sync', method: 'POST', headers: { 'Content-Type': 'application/json', ...headers } }, (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
    r.end(body);
  });
  const body = JSON.stringify({ items: [{ title: '手机', url: 'https://phone.test/' }], meta: {} });
  check((await req({ 'X-DM-Code': '1234' }, body)).status === 403, '配对码没打开时：用配对码连不上');
  const c2 = svc.openCode();
  const pr = await req({ 'X-DM-Code': c2, 'X-DM-Pair-Req': 'phone-1', 'X-DM-Name': encodeURIComponent('我的手机') }, body);
  const key = pr.status === 200 && JSON.parse(pr.body).pair && JSON.parse(pr.body).pair.key;
  check(!!key && key.length === 64 && pairs['phone-1'] && pairs['phone-1'].name === '我的手机', '用配对码同步时配对：电脑记住手机，手机拿到密钥');
  svc.closeCode();
  const ts = Date.now();
  const ok2 = await req({ 'X-DM-Pair': 'phone-1', 'X-DM-Time': String(ts), 'X-DM-Sig': sign(key, ts, body) }, body);
  check(ok2.status === 200 && JSON.parse(ok2.body).items.length === 2, '配对后：配对码关着、电脑上不用点，带签名直接同步');
  check((await req({ 'X-DM-Pair': 'phone-1', 'X-DM-Time': String(ts), 'X-DM-Sig': sign('0'.repeat(64), ts, body) }, body)).status === 403, '签名不对（不知道密钥）：拒绝');
  const old = Date.now() - 60 * 60 * 1000;
  check((await req({ 'X-DM-Pair': 'phone-1', 'X-DM-Time': String(old), 'X-DM-Sig': sign(key, old, body) }, body)).status === 403, '一小时前录下来的请求再发一次：拒绝');
  check((await req({ 'X-DM-Pair': 'phone-2', 'X-DM-Time': String(ts), 'X-DM-Sig': sign(key, ts, body) }, body)).status === 403, '没配对过的手机：拒绝');
  delete pairs['phone-1'];
  check((await req({ 'X-DM-Pair': 'phone-1', 'X-DM-Time': String(ts), 'X-DM-Sig': sign(key, ts, body) }, body)).status === 403, '电脑上取消配对后：拒绝');
  svc.stop();
  console.log(fail === 0 ? '全部通过' : '有失败');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('测试出错', e); process.exit(1); });
