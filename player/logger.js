'use strict';
// 运行日志：记下关键操作和出错，用户可以在“关于”里导出发给开发者。只存在这台电脑上，不会上传。
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX = 512 * 1024; // 超过 512 KB 就把旧的挪到 .old，只留两份
let dir = '';
let appName = 'DM';
let version = '';

function file() { return path.join(dir, 'log.txt'); }
function stamp() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

function w(...parts) {
  if (!dir) return;
  try {
    const msg = parts.map((x) => (x instanceof Error ? (x.stack || x.message) : typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
    try { if (fs.statSync(file()).size > MAX) fs.renameSync(file(), path.join(dir, 'log.old.txt')); } catch (_) { /* 还没有日志 */ }
    fs.appendFileSync(file(), `${stamp()} ${msg}\n`);
  } catch (_) { /* 写日志失败不影响使用 */ }
}

/** 只记网站，不记链接里的参数（参数里可能有登录信息） */
function host(url) { try { return new URL(url).host; } catch (_) { return String(url || '').slice(0, 40); } }

function init(app, name) {
  appName = name;
  version = app.getVersion();
  dir = path.join(app.getPath('userData'), 'logs');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* ignore */ }
  w(`===== ${name} 启动：v${version} · ${os.type()} ${os.release()} ${os.arch()} · Electron ${process.versions.electron}`);
  process.on('uncaughtException', (e) => w('程序出错（未处理）', e));
  process.on('unhandledRejection', (e) => w('程序出错（Promise 未处理）', e instanceof Error ? e : String(e)));
  app.on('render-process-gone', (_e, wc, d) => w('界面进程退出', d.reason, d.exitCode, wc && !wc.isDestroyed() ? host(wc.getURL()) : ''));
  app.on('child-process-gone', (_e, d) => w('子进程退出', d.type, d.reason, d.exitCode));
}

/** 导出日志：存到“下载”文件夹，返回文件路径。extra：开头附加的内容（例如当前任务列表） */
function exportTo(downloadsDir, extra) {
  let text = `${appName} v${version} · ${os.type()} ${os.release()} ${os.arch()} · Electron ${process.versions.electron}\n导出时间：${new Date().toLocaleString('zh-CN')}\n`;
  if (extra) text += `\n${extra}\n`;
  text += '\n== 日志 ==\n';
  for (const n of ['log.old.txt', 'log.txt']) { try { text += fs.readFileSync(path.join(dir, n), 'utf8'); } catch (_) { /* 没有 */ } }
  fs.mkdirSync(downloadsDir, { recursive: true });
  const out = path.join(downloadsDir, `${appName}日志.txt`);
  fs.writeFileSync(out, text);
  return out;
}

module.exports = { init, w, host, exportTo, file };
