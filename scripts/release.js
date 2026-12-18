#!/usr/bin/env node
'use strict';
/**
 * 发布新版本（每次更新都必须走这里，版本号自动 +1）
 * DM 电脑版、DM-player、安卓版各有各的版本号，改了哪个就只发布哪个：
 *
 *   npm run release -- dm      patch "修复了 xxx"     DM 电脑版（含浏览器扩展）
 *   npm run release -- player  minor "新增 xxx"       DM-player（DM 播放器）
 *   npm run release -- android patch "修复了 xxx"     安卓版 DM
 *
 *   patch：1.0.1 → 1.0.2（修 bug、小改动）  minor：1.0.2 → 1.1.0（新功能）  major：1.1.0 → 2.0.0（大改版）
 *   一次改了好几个，可以写 dm,player 或 all（各自的版本号分别 +1，更新说明一样）
 *
 * 各自的版本号和更新日志：
 *   DM 电脑版   package.json、package-lock.json、extension/manifest.json、CHANGELOG.md → dist/DM-Setup-<版本>.exe
 *   DM-player   player/package.json、player/CHANGELOG.md                               → dist/DM-player-Setup-<版本>.exe
 *   安卓版      android/version.json、android/CHANGELOG.md                              → dist/DM-<版本>.apk
 * 加 --no-build 只改版本号不打包。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const noBuild = args.includes('--no-build');
const rest = args.filter((a) => a !== '--no-build');
const ALL = ['dm', 'player', 'android'];
const NAMES = { dm: 'DM 电脑版', player: 'DM-player', android: '安卓版 DM' };
const targetArg = (rest[0] || '').toLowerCase();
const targets = targetArg === 'all' ? ALL : targetArg.split(',').filter((t) => ALL.includes(t));
if (!targets.length || targets.length !== targetArg.split(',').length && targetArg !== 'all') {
  console.error('请先写要发布哪个软件：dm（电脑版）、player（DM-player）、android（安卓版），例如：\n  npm run release -- player patch "修复 xxx"');
  process.exit(1);
}
rest.shift();
const level = ['patch', 'minor', 'major'].includes(rest[0]) ? rest.shift() : 'patch';
const notes = rest.join(' ').trim();
if (!notes) {
  console.error('请写上这次更新的说明，例如：npm run release -- dm patch "修复暂停后速度显示不归零"');
  process.exit(1);
}

const readJson = (f) => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const writeJson = (f, d) => fs.writeFileSync(path.join(root, f), JSON.stringify(d, null, 2) + '\n');
const bump = (v) => {
  const [ma, mi, pa] = v.split('.').map(Number);
  return level === 'major' ? `${ma + 1}.0.0` : level === 'minor' ? `${ma}.${mi + 1}.0` : `${ma}.${mi}.${pa + 1}`;
};
const d = new Date();
const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function addChangelog(file, version, title) {
  const p = path.join(root, file);
  const cl = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : `# ${title}\n`;
  const entry = `## ${version}（${date}）\n\n${notes.split(/\s*[;；]\s*/).filter(Boolean).map((n) => `- ${n}`).join('\n')}\n`;
  // 插在第一个版本记录前面（标题和说明之后）
  const i = cl.search(/^## /m);
  fs.writeFileSync(p, i < 0 ? cl.trimEnd() + '\n\n' + entry : cl.slice(0, i) + entry + '\n' + cl.slice(i));
}

// 1. 递增各自的版本号、写更新日志
const versions = {};
if (targets.includes('dm')) {
  const pkg = readJson('package.json');
  const v = bump(pkg.version);
  console.log(`DM 电脑版版本号：${pkg.version} → ${v}`);
  pkg.version = v;
  writeJson('package.json', pkg);
  if (fs.existsSync(path.join(root, 'package-lock.json'))) {
    const lock = readJson('package-lock.json');
    lock.version = v;
    if (lock.packages && lock.packages['']) lock.packages[''].version = v;
    writeJson('package-lock.json', lock);
  }
  const manifest = readJson('extension/manifest.json');
  manifest.version = v;
  writeJson('extension/manifest.json', manifest);
  addChangelog('CHANGELOG.md', v, '更新日志');
  versions.dm = v;
}
if (targets.includes('player')) {
  const pp = readJson('player/package.json');
  const v = bump(pp.version);
  console.log(`DM-player 版本号：${pp.version} → ${v}`);
  pp.version = v;
  writeJson('player/package.json', pp);
  addChangelog('player/CHANGELOG.md', v, 'DM-player 更新日志');
  versions.player = v;
}
if (targets.includes('android')) {
  const av = readJson('android/version.json');
  const v = bump(av.version);
  console.log(`安卓版版本号：${av.version} → ${v}`);
  av.version = v;
  writeJson('android/version.json', av);
  addChangelog('android/CHANGELOG.md', v, '安卓版 DM 更新日志');
  versions.android = v;
}
if (noBuild) process.exit(0);

// 2. 打包
execFileSync(process.execPath, [path.join(root, 'scripts', 'make-logkey.js')], { stdio: 'inherit', cwd: root });
const run = (cmd, a, opts = {}) => execFileSync(cmd, a, { stdio: 'inherit', cwd: root, shell: process.platform === 'win32', ...opts });
const bin = (n) => path.join(root, 'node_modules', '.bin', n + (process.platform === 'win32' ? '.cmd' : ''));
const findMakensis = () => {
  for (const c of ['makensis', 'C:\\Program Files (x86)\\NSIS\\makensis.exe', 'C:\\Program Files\\NSIS\\makensis.exe']) {
    try { execFileSync(c, ['-VERSION'], { stdio: 'ignore' }); return c; } catch (_) { /* 下一个 */ }
  }
  return null;
};
const makensis = (versions.dm || versions.player) ? findMakensis() : null;
const done = [];

if (versions.dm) {
  const v = versions.dm;
  if (makensis) {
    run(bin('electron-builder'), ['--win', 'dir', '--x64']);
    run(process.execPath, [path.join(root, 'build', 'seticon.js'), path.join(root, 'dist', 'win-unpacked', 'DM.exe'), path.join(root, 'build', 'icon.ico'), path.join(root, 'node_modules'), v]);
    run(makensis, ['-V2', `-DVERSION=${v}`, '-DSRCDIR=../dist/win-unpacked', `-DOUTFILE=../dist/DM-Setup-${v}.exe`, 'installer.nsi'], { cwd: path.join(root, 'build'), shell: false });
  } else {
    console.log('未找到 makensis，改用 electron-builder 打包。安装 NSIS（https://nsis.sourceforge.io）可使用中文安装向导。');
    run(bin('electron-builder'), ['--win', 'nsis', '--x64']);
  }
  done.push(`dist/DM-Setup-${v}.exe`);
}
if (versions.player) {
  const v = versions.player;
  if (!makensis) { console.error('打包 DM-player 需要 NSIS（makensis）'); process.exit(1); }
  run(bin('electron-builder'), ['--config', 'player/electron-builder.json', '--win', 'dir', '--x64']);
  run(process.execPath, [path.join(root, 'build', 'seticon.js'), path.join(root, 'dist', 'player', 'win-unpacked', 'DM-player.exe'), path.join(root, 'player', 'build', 'icon.ico'), path.join(root, 'node_modules'), v, 'DM-player', 'DM-player（DM 播放器）']);
  run(makensis, ['-V2', `-DVERSION=${v}`, 'installer.nsi'], { cwd: path.join(root, 'player', 'build'), shell: false });
  done.push(`dist/DM-player-Setup-${v}.exe`);
}
if (versions.android) {
  // 需要 JDK 和 Android SDK
  run(process.platform === 'win32' ? 'python' : 'python3', [path.join(root, 'android', 'build.py')], { shell: false });
  done.push(`dist/DM-${versions.android}.apk`);
}
console.log(`\n完成：${done.join('、')}`);
