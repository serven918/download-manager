'use strict';
// 隐藏的视频、已删除的视频、隐藏密码和管理密码（DM-player 主进程）
// - 隐藏：把文件挪进同一个文件夹里的隐藏文件夹 .dmplayer\hidden（同一个盘里挪，大文件也是一瞬间），
//   电脑的文件夹里、其他播放器里都看不到；恢复时挪回原来的位置。
// - 删除隐藏的视频：文件移到系统回收站。
// - 密码只保存加盐后的 SHA-256，不保存原文。管理密码没有默认值，要自己设置（设了以后可以改）。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile, execFileSync } = require('child_process');
const { app, shell } = require('electron');

const DIR = '.dmplayer';

const file = () => path.join(app.getPath('userData'), 'vault.json');
let state = null;
function load() {
  if (state) return state;
  try { state = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch (_) { state = {}; }
  state.hidden = Array.isArray(state.hidden) ? state.hidden : [];
  return state;
}
function save() { try { fs.writeFileSync(file(), JSON.stringify(state, null, 1)); } catch (_) { /* ignore */ } }
const id = () => crypto.randomBytes(8).toString('hex');
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

/** 把 .dmplayer 文件夹设成隐藏（Windows） */
function hideFolder(p) {
  if (process.platform === 'win32') execFile('attrib', ['+h', '+s', p], { windowsHide: true }, () => {});
}
/** 文件本身也设成隐藏（Windows）；恢复时去掉（要等它做完，放回去的文件才看得见） */
function hideFile(p) { if (process.platform === 'win32') execFile('attrib', ['+h', p], { windowsHide: true }, () => {}); }
function showFile(p) { if (process.platform === 'win32') { try { execFileSync('attrib', ['-h', '-s', p], { windowsHide: true }); } catch (_) { /* ignore */ } } }
function vaultDir(origPath, kind) {
  const base = path.join(path.dirname(origPath), DIR);
  const d = path.join(base, kind);
  if (!fs.existsSync(d)) { fs.mkdirSync(d, { recursive: true }); hideFolder(base); }
  return d;
}
/** 挪文件：同一个盘直接改名，不同盘就复制再删 */
function move(from, to) {
  try { fs.renameSync(from, to); } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.copyFileSync(from, to);
    fs.unlinkSync(from);
  }
}
/** 放回原来的位置：同名文件已经有了就改成“名字 (2).mp4” */
function freePath(p) {
  if (!fs.existsSync(p)) return p;
  const ext = path.extname(p), base = p.slice(0, p.length - ext.length);
  for (let i = 2; ; i++) { const q = `${base} (${i})${ext}`; if (!fs.existsSync(q)) return q; }
}

// ---------- 隐藏 ----------
/** items: [{ name, path, size }]，返回 { ok: 个数, skipped: 网络视频或找不到的个数 } */
function hide(items) {
  const s = load();
  let ok = 0, skipped = 0;
  const done = [];
  for (const it of items || []) {
    if (!it || !it.path || !fs.existsSync(it.path)) { skipped++; continue; }
    const vid = id();
    const to = path.join(vaultDir(it.path, 'hidden'), vid + path.extname(it.path));
    try { move(it.path, to); } catch (_) { skipped++; continue; }
    hideFile(to);
    s.hidden.unshift({ id: vid, name: it.name || path.basename(it.path), orig: it.path, path: to, size: it.size || 0, at: Date.now() });
    done.push(it.path);
    ok++;
  }
  save();
  return { ok, skipped, done };
}
/** 恢复隐藏的：挪回原来的位置，返回放回去的文件路径（界面再加回播放列表） */
function unhide(ids) {
  const s = load();
  const set = new Set(ids || []);
  const back = [];
  s.hidden = s.hidden.filter((h) => {
    if (!set.has(h.id)) return true;
    try {
      if (!fs.existsSync(h.path)) return false; // 文件已经不在了
      fs.mkdirSync(path.dirname(h.orig), { recursive: true });
      const to = freePath(h.orig);
      move(h.path, to);
      showFile(to);
      back.push(to);
      // 隐藏文件夹空了就删掉
      try { const hdir = path.dirname(h.path); if (!fs.readdirSync(hdir).length) { fs.rmdirSync(hdir); const base = path.dirname(hdir); if (!fs.readdirSync(base).length) fs.rmdirSync(base); } } catch (_) { /* ignore */ }
      return false;
    } catch (_) { return true; }
  });
  save();
  return back;
}

/** 删除隐藏的视频：文件移到系统回收站（在回收站里还能找回） */
async function deleteHidden(ids) {
  const s = load();
  const set = new Set(ids || []);
  const gone = s.hidden.filter((h) => set.has(h.id));
  s.hidden = s.hidden.filter((h) => !set.has(h.id));
  save();
  let files = 0;
  for (const h of gone) {
    if (!fs.existsSync(h.path)) continue;
    try { await shell.trashItem(h.path); files++; } catch (_) { /* ignore */ }
  }
  return { count: gone.length, files, origs: gone.map((h) => h.orig).filter(Boolean) };
}

function lists() {
  const s = load();
  return {
    hidden: s.hidden.map((h) => ({ id: h.id, name: h.name, path: h.path, orig: h.orig, size: h.size, at: h.at, missing: !fs.existsSync(h.path) })),
  };
}

// ---------- 密码 ----------
function hasPw() { return !!(load().lock && load().lock.hash); }
function checkPw(pw) { const l = load().lock; return !!(l && pw != null && sha(l.salt + ':' + pw) === l.hash); }
function setPw(pw) { const salt = id(); load().lock = { salt, hash: sha(salt + ':' + pw) }; save(); }
function clearPw() { delete load().lock; save(); }
function adminChanged() { return !!(load().admin && load().admin.hash); }
function isAdmin(pw) {
  if (pw == null) return false;
  const p = String(pw).trim();
  const a = load().admin;
  return !!(a && a.hash) && sha(a.salt + ':' + p) === a.hash;
}
/** 设置 / 修改管理密码：还没设过就直接设；设过了要先输对现在的 */
function changeAdmin(oldPw, newPw) {
  if (adminChanged() && !isAdmin(oldPw)) return { ok: false, error: '现在的管理密码不对' };
  const p = String(newPw || '').trim();
  if (p.length < 6) return { ok: false, error: '新的管理密码至少 6 位' };
  const salt = id();
  load().admin = { salt, hash: sha(salt + ':' + p) };
  save();
  return { ok: true };
}
/** 测试用：直接设管理密码（只在 DMP_TEST 时可用） */
function _setAdminForTest(pw) { if (!process.env.DMP_TEST) return; const salt = id(); load().admin = { salt, hash: sha(salt + ':' + pw) }; save(); }

/** 忘记隐藏密码：输入管理密码后清除 */
function resetPwWithAdmin(adminPw) { if (!isAdmin(adminPw)) return false; clearPw(); return true; }

/** 卸载 DM-player 时：把所有隐藏的视频放回原来的位置、取消隐藏 */
function restoreAll() { return unhide(load().hidden.map((h) => h.id)); }

/** 隐藏的视频改名：文件在隐藏文件夹里用编号存着不动，只改显示的名字和原来的位置（恢复时用新名字） */
function renameHidden(id, newName) {
  const s = load();
  const h = s.hidden.find((x) => x.id === id);
  if (!h) return null;
  h.name = newName;
  h.orig = path.join(path.dirname(h.orig), newName);
  save();
  return h.orig;
}

module.exports = { _setAdminForTest, DIR, hide, unhide, restoreAll, deleteHidden, lists, renameHidden, hasPw, checkPw, setPw, clearPw, adminChanged, isAdmin, changeAdmin, resetPwWithAdmin };
