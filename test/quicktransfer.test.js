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
  // 手机发来上传日志的密钥：电脑 DM 和 DM-player 共用
  {
    const logup = require('../player/logupload');
    const dmDir = path.join(tmp, 'DM'), dmpDir = path.join(tmp, 'DM-player');
    const dmp = logup.store(dmpDir, null, [dmDir]), dm = logup.store(dmDir, null, [dmpDir]);
    let waiting = false;
    const tok = 'github_pat_' + 'A'.repeat(40);
    const k = await qt.start({ name: '电脑', kind: 'pc', dir: recv, udpPort: 47998, ask: () => false,
      onKey: (o) => { if (!logup.looksLikeToken(o.token)) return false; if (dmp.get().hasToken && !waiting) return false; dmp.set({ token: o.token, from: o.from }); return true; } });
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
    assert(!dmp.get().hasToken && !dm.get().hasToken, '清除时两边一起清');
    console.log('✓ 已经有密钥时不被别人换掉；两边改了、清除了都一起');
    k.stop();
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('快传测试全部通过');
})().catch((e) => { console.error('✗', e.message); process.exit(1); });
