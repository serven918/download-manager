'use strict';
// 已删除：删除的任务放进“已删除”，可以重新下载；在“已删除”里再删就永久删除
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Manager } = require('../src/engine/manager');

const results = [];
const check = (ok, msg) => { results.push(ok); console.log((ok ? '✓ ' : '✗ ') + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const body = Buffer.alloc(300000, 7);

(async () => {
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Length': body.length, 'Content-Type': 'application/zip', 'Accept-Ranges': 'bytes' });
    res.end(req.method === 'HEAD' ? undefined : body);
  }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-trash-'));
  const data = path.join(tmp, 'data'), dl = path.join(tmp, 'dl');
  let m = new Manager(data, dl);
  const waitDone = async (ids) => { for (let i = 0; i < 100; i++) { if (ids.every((id) => (m.find(id) || {}).state === 'done')) return true; await sleep(100); } return false; };

  const a = m.add({ url: base + '/a.zip' });
  const b = m.add({ url: base + '/b.zip' });
  const c = m.add({ url: base + '/c.zip', start: false });
  await waitDone([a.id, b.id]);
  await m.remove([a.id, c.id], false);
  let tr = m.trashSnapshot();
  check(m.tasks.length === 1 && tr.length === 2 && tr.every((x) => x.state === 'deleted' && x.deletedAt > 0), `删除 2 个任务：任务列表剩 1 个，“已删除”里有 ${tr.length} 个`);
  check(fs.existsSync(path.join(dl, 'a.zip')), '只删任务时，已下载的文件还在');

  // 连文件一起删：文件删掉，下载记录照样进“已删除”
  await m.remove([b.id], true);
  check(!fs.existsSync(path.join(dl, 'b.zip')) && m.trashSnapshot().some((x) => x.id === b.id && x.filename === 'b.zip'), '“同时删除文件”：文件删掉了，下载记录照样进“已删除”');

  // 重新打开软件：已删除还在
  m = new Manager(data, dl);
  check(m.trashSnapshot().length === 3, '重新打开软件：“已删除”里的任务还在');
  // 连文件删掉的也能重新下载（原文件名）
  const backB = m.restoreFromTrash([b.id]);
  await waitDone(backB);
  const rb = m.find(backB[0]);
  check(rb && rb.state === 'done' && rb.filename === 'b.zip' && fs.statSync(path.join(dl, 'b.zip')).size === body.length, '连文件删掉的任务：在“已删除”里重新下载，用原文件名下载完成');

  // 重新下载：回到任务列表，同名文件还在时自动改名
  const back = m.restoreFromTrash([a.id]);
  await waitDone(back);
  const ra = m.find(back[0]);
  check(ra && ra.state === 'done' && ra.filename !== 'a.zip' && fs.statSync(path.join(dl, ra.filename)).size === body.length && m.trashSnapshot().length === 1,
    `重新下载：回到任务列表并下载完成（文件已存在，改名为 ${ra && ra.filename}），“已删除”剩 1 个`);

  // 清除已完成也进“已删除”
  m.clearCompleted(false);
  check(m.tasks.length === 0 && m.trashSnapshot().length === 3, `清除已完成：任务也放进“已删除”（现在 ${m.trashSnapshot().length} 个）`);

  // 在“已删除”里再删：永久删除
  m.purgeTrash([c.id]);
  check(m.trashSnapshot().length === 2 && !m.trashSnapshot().some((x) => x.id === c.id), '在“已删除”里删除：永久删除（不能再重新下载）');
  m.emptyTrash();
  m = new Manager(data, dl);
  check(m.trashSnapshot().length === 0, '清空已删除：重新打开软件后也是空的');

  srv.close();
  console.log(results.every(Boolean) ? '全部通过' : '有失败');
  process.exit(results.every(Boolean) ? 0 : 1);
})();
