'use strict';
// 内网快传：在本机开一个接收端，找设备、发文件、拒绝、同名不覆盖
const qt = require('../player/quicktransfer');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dmqt-'));
  const recv = path.join(tmp, 'recv');
  const src = path.join(tmp, '测试 视频.mp4');
  fs.writeFileSync(src, Buffer.alloc(3 * 1024 * 1024 + 123, 7));
  fs.writeFileSync(path.join(tmp, 'b.mp3'), 'hello');
  let answer = true, asked = null;
  const got = [];
  const svc = await qt.start({ name: '测试电脑', kind: 'pc', dir: recv, udpPort: 47999, ask: async (o) => { asked = o; return answer; }, onFile: (f) => got.push(f) });
  const list = await qt.find({ timeout: 800, udpPort: 47999, extra: ['127.0.0.1'] });
  const me = list.find((d) => d.port === svc.port);
  assert(me && me.name === '测试电脑' && me.kind === 'pc', '找得到开着快传的设备：' + JSON.stringify(list));
  console.log('✓ 找到设备：', me.name);
  let r = await qt.send({ host: '127.0.0.1', port: svc.port, files: [src, path.join(tmp, 'b.mp3')], from: '我的手机' });
  assert(r.ok && r.sent === 2 && asked.from === '我的手机' && asked.files.length === 2);
  assert(fs.readFileSync(path.join(recv, '测试 视频.mp4')).equals(fs.readFileSync(src)), '收到的内容一样');
  console.log('✓ 发了 2 个文件，内容一样');
  r = await qt.send({ host: '127.0.0.1', port: svc.port, files: [src], from: '我的手机' });
  assert(r.ok && fs.existsSync(path.join(recv, '测试 视频 (1).mp4')), '同名的不覆盖');
  console.log('✓ 同名的自动加 (1)，不覆盖');
  answer = false;
  r = await qt.send({ host: '127.0.0.1', port: svc.port, files: [src], from: '我的手机' });
  assert(!r.ok && r.refused && fs.readdirSync(recv).length === 3, '拒绝后不传');
  console.log('✓ 对方点“不接收”：不传');
  assert(qt.safeName('../../etc/passwd') === 'passwd' && qt.safeName('a<b>.mp4') === 'a_b_.mp4');
  console.log('✓ 文件名里带路径的去掉，只留名字');
  svc.stop();
  // 连接：这边点“连接”，对方弹出 4 位配对码，这边输入就连好；对方点“拒绝”的话 3 分钟内不能再来
  {
    const pa = qt.pairStore(path.join(tmp, 'pa.json')), pb = qt.pairStore(path.join(tmp, 'pb.json')), pc = qt.pairStore(path.join(tmp, 'pc.json'));
    let shown = null, paired = null;
    const before = fs.readdirSync(recv).length;
    const rx = await qt.start({ name: '电脑B', kind: 'pc', dir: recv, udpPort: 47997, ask: () => true, pairs: pb, onPairCode: (c) => { shown = c; }, onPaired: (x) => { paired = x; } });
    let r = await qt.send({ host: '127.0.0.1', port: rx.port, files: [src], from: '陌生人' });
    assert(!r.ok && fs.readdirSync(recv).length === before, '没连接的不收：' + JSON.stringify(r));
    r = await qt.send({ host: '127.0.0.1', port: rx.port, files: [src], from: '手机A', pairs: pa });
    assert(!r.ok && r.needPair && r.peer.name === '电脑B', '没连接：要先连接');
    let q = await qt.pairRequest({ host: '127.0.0.1', port: rx.port, pairs: pa, name: '手机A' });
    assert(q.ok && shown && /^\d{4}$/.test(shown.code) && shown.from === '手机A', '对方屏幕上弹出配对码');
    let c = await qt.pairConfirm({ host: '127.0.0.1', port: rx.port, pairs: pa, name: '手机A', code: shown.code === '0000' ? '1111' : '0000' });
    assert(!c.ok && c.wrong, '配对码不对');
    c = await qt.pairConfirm({ host: '127.0.0.1', port: rx.port, pairs: pa, name: '手机A', code: shown.code });
    assert(c.ok && paired && paired.from === '手机A' && shown === null && pa.list().length === 1 && pb.list().length === 1, '输入对的配对码：连好，对方的弹窗收起');
    console.log('✓ 点“连接”：对方弹出配对码，这边输入就连好');
    q = await qt.pairRequest({ host: '127.0.0.1', port: rx.port, pairs: pc, name: '别人C' });
    const code = shown.code;
    rx.rejectPair();
    c = await qt.pairConfirm({ host: '127.0.0.1', port: rx.port, pairs: pc, name: '别人C', code });
    assert(!c.ok && c.rejected && shown === null, '对方点了“拒绝”：配对码作废：' + JSON.stringify(c));
    q = await qt.pairRequest({ host: '127.0.0.1', port: rx.port, pairs: pc, name: '别人C' });
    assert(!q.ok && q.blocked && q.wait > 170, '拒绝后 3 分钟内再来不弹窗：' + JSON.stringify(q));
    console.log('✓ 对方点“拒绝”：3 分钟内再来不弹窗');
    r = await qt.send({ host: '127.0.0.1', port: rx.port, files: [src], from: '手机A', pairs: pa });
    assert(r.ok && r.sent === 1 && fs.readdirSync(recv).length === before + 1, '连好后直接收');
    pb.remove(pa.id);
    r = await qt.send({ host: '127.0.0.1', port: rx.port, files: [src], from: '手机A', pairs: pa });
    assert(!r.ok && r.needPair && pa.list().length === 0, '对方取消连接后要重新连');
    console.log('✓ 连好后直接收，不用点接收；对方取消后要重新连');
    rx.stop();
  }
  // 暂停、停止
  {
    const big = path.join(tmp, '大文件.mp4');
    fs.writeFileSync(big, Buffer.alloc(40 * 1024 * 1024, 7));
    const rx = await qt.start({ name: '收', kind: 'pc', dir: path.join(tmp, 'ps'), udpPort: 47994, ask: () => true });
    const ctl = {};
    let maxSent = 0, pausedAt = -1;
    const p1 = qt.send({ host: '127.0.0.1', port: rx.port, files: [big], from: '发', ctl, onProgress: (x) => { maxSent = x.totalSent; if (!ctl.paused && pausedAt < 0 && x.totalSent > 1024 * 1024) { ctl.paused = true; pausedAt = x.totalSent; setTimeout(() => { ctl.paused = false; }, 1500); } } });
    await new Promise((r) => setTimeout(r, 900));
    const during = maxSent;
    const r1 = await p1;
    assert(r1.ok && pausedAt > 0 && during - pausedAt < 4 * 1024 * 1024 && fs.statSync(path.join(tmp, 'ps', '大文件.mp4')).size === 40 * 1024 * 1024, '暂停时不再往下发，继续后发完：' + JSON.stringify({ pausedAt, during }));
    console.log('✓ 发送时暂停：停在原地，点继续接着发完');
    const ctl2 = { paused: true }; // 一开始就暂停，过一会儿点停止
    setTimeout(() => { ctl2.stopped = true; }, 400);
    const r2 = await qt.send({ host: '127.0.0.1', port: rx.port, files: [big, src], from: '发', ctl: ctl2,  });
    await new Promise((r) => setTimeout(r, 300));
    const left = fs.readdirSync(path.join(tmp, 'ps'));
    assert(r2.stopped && !r2.ok && left.length === 1 && r2.sent === 0 && !left.some((n) => n.endsWith('.dmqt')), '停止：不再发，对方没收完的删掉：' + JSON.stringify({ r2, left }));
    console.log('✓ 发送时停止：后面的不发了，对方没收完的那个删掉');
    rx.stop();
  }
  // 手机发来上传日志的密钥：电脑 DM 和 DM-player 共用
  {
    const logup = require('../player/logupload');
    const dmDir = path.join(tmp, 'DM'), dmpDir = path.join(tmp, 'DM-player');
    const dmp = logup.store(dmpDir, null, [dmDir]), dm = logup.store(dmDir, null, [dmpDir]);
    let waiting = false;
    const tok = 'github_pat_' + 'A'.repeat(40);
    const k = await qt.start({ name: '电脑', kind: 'pc', dir: recv, udpPort: 47998, ask: () => false,
      onKey: (o) => { if (!logup.looksLikeToken(o.token)) return false; if (dmp.get().own && !waiting) return false; dmp.set({ token: o.token, from: o.from }); return true; } });
    assert(!(await qt.sendKey({ host: '127.0.0.1', port: k.port, from: '手机', token: 'abc' })), '不像密钥的不收');
    assert(await qt.sendKey({ host: '127.0.0.1', port: k.port, from: '我的手机', token: tok }), '还没有密钥时收下');
    assert(dmp.token() === tok && dm.token() === tok && dm.get().from === '我的手机', '电脑 DM 也用上了：' + JSON.stringify(dm.get()));
    console.log('✓ 手机发来密钥：DM-player 收下，电脑 DM 也能用');
    assert(!(await qt.sendKey({ host: '127.0.0.1', port: k.port, from: '别人', token: 'github_pat_' + 'B'.repeat(40) })) && dm.token() === tok, '已经有密钥、设置没开着时不收');
    waiting = true;
    assert(await qt.sendKey({ host: '127.0.0.1', port: k.port, from: '我的手机', token: 'github_pat_' + 'C'.repeat(40) }), '设置开着时换新的');
    await new Promise((r) => setTimeout(r, 5));
    dm.set({ token: 'github_pat_' + 'D'.repeat(40) });
    assert(dmp.token().includes('DDDD'), '在电脑 DM 里改了，DM-player 也用新的');
    dm.set({ clear: true });
    assert(!dmp.get().own && !dm.get().own, '清除时两边一起清');
    console.log('✓ 已经有密钥时不被别人换掉；两边改了、清除了都一起');
    k.stop();
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('快传测试全部通过');
})().catch((e) => { console.error('✗', e.message); process.exit(1); });
