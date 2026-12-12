#!/usr/bin/env node
'use strict';
/**
 * 发布新版本（每次更新都必须走这里，版本号自动 +1）
 *
 *   npm run release -- patch "修复了 xxx"      1.0.1 → 1.0.2（修 bug、小改动）
 *   npm run release -- minor "新增 xxx 功能"   1.0.2 → 1.1.0（新功能）
 *   npm run release -- major "大改版"          1.1.0 → 2.0.0
 *
 * 会同步更新：package.json、package-lock.json、浏览器扩展 manifest.json、
 * CHANGELOG.md、DM.exe 的文件版本、安装包版本和文件名，然后打包到 dist/。
 * 加 --no-build 只改版本号不打包。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const noBuild = args.includes('--no-build');
const rest = args.filter((a) => a !== '--no-build');
const level = ['patch', 'minor', 'major'].includes(rest[0]) ? rest.shift() : 'patch';
const notes = rest.join(' ').trim();
if (!notes) {
  console.error('请写上这次更新的说明，例如：npm run release -- patch "修复暂停后速度显示不归零"');
  process.exit(1);
}

const readJson = (f) => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const writeJson = (f, d) => fs.writeFileSync(path.join(root, f), JSON.stringify(d, null, 2) + '\n');

// 1. 递增版本号
const pkg = readJson('package.json');
const [ma, mi, pa] = pkg.version.split('.').map(Number);
const version =
  level === 'major' ? `${ma + 1}.0.0` : level === 'minor' ? `${ma}.${mi + 1}.0` : `${ma}.${mi}.${pa + 1}`;
const old = pkg.version;
pkg.version = version;
writeJson('package.json', pkg);

if (fs.existsSync(path.join(root, 'package-lock.json'))) {
  const lock = readJson('package-lock.json');
  lock.version = version;
  if (lock.packages && lock.packages['']) lock.packages[''].version = version;
  writeJson('package-lock.json', lock);
}

// DM-player（DM 播放器）和 DM 共用版本号
if (fs.existsSync(path.join(root, 'player', 'package.json'))) {
  const pp = readJson('player/package.json');
  pp.version = version;
  writeJson('player/package.json', pp);
}

const manifest = readJson('extension/manifest.json');
manifest.version = version;
writeJson('extension/manifest.json', manifest);

// 2. 更新日志
const d = new Date();
const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const clPath = path.join(root, 'CHANGELOG.md');
const cl = fs.existsSync(clPath) ? fs.readFileSync(clPath, 'utf8') : '# 更新日志\n';
const entry = `## ${version}（${date}）\n\n${notes.split(/\s*[;；]\s*/).map((n) => `- ${n}`).join('\n')}\n`;
fs.writeFileSync(clPath, cl.replace(/^# 更新日志\n/, `# 更新日志\n\n${entry}`));

console.log(`版本号：${old} → ${version}`);
if (noBuild) process.exit(0);

// 3. 打包
const run = (cmd, a, opts = {}) => execFileSync(cmd, a, { stdio: 'inherit', cwd: root, shell: process.platform === 'win32', ...opts });
const bin = (n) => path.join(root, 'node_modules', '.bin', n + (process.platform === 'win32' ? '.cmd' : ''));

const findMakensis = () => {
  const candidates = ['makensis', 'C:\\Program Files (x86)\\NSIS\\makensis.exe', 'C:\\Program Files\\NSIS\\makensis.exe'];
  for (const c of candidates) {
    try { execFileSync(c, ['-VERSION'], { stdio: 'ignore' }); return c; } catch (_) { /* 下一个 */ }
  }
  return null;
};

const makensis = findMakensis();
if (makensis) {
  // 自带的中文安装向导
  run(bin('electron-builder'), ['--win', 'dir', '--x64']);
  run(process.execPath, [
    path.join(root, 'build', 'seticon.js'),
    path.join(root, 'dist', 'win-unpacked', 'DM.exe'),
    path.join(root, 'build', 'icon.ico'),
    path.join(root, 'node_modules'),
    version,
  ]);
  run(makensis, ['-V2', `-DVERSION=${version}`, '-DSRCDIR=../dist/win-unpacked', `-DOUTFILE=../dist/DM-Setup-${version}.exe`, 'installer.nsi'], {
    cwd: path.join(root, 'build'),
    shell: false,
  });
} else {
  // 没装 NSIS 时用 electron-builder 自带的安装向导（仅 Windows 上可用）
  console.log('未找到 makensis，改用 electron-builder 打包。安装 NSIS（https://nsis.sourceforge.io）可使用中文安装向导。');
  run(bin('electron-builder'), ['--win', 'nsis', '--x64']);
}
// 4. 安卓版（同一个版本号）。需要 JDK 和 Android SDK，没有就跳过
// DM-player：单独的 exe 和安装程序
if (makensis && fs.existsSync(path.join(root, 'player', 'electron-builder.json'))) {
  run(bin('electron-builder'), ['--config', 'player/electron-builder.json', '--win', 'dir', '--x64']);
  run(process.execPath, [
    path.join(root, 'build', 'seticon.js'),
    path.join(root, 'dist', 'player', 'win-unpacked', 'DM-player.exe'),
    path.join(root, 'player', 'build', 'icon.ico'),
    path.join(root, 'node_modules'),
    version,
    'DM-player',
    'DM-player（DM 播放器）',
  ]);
  run(makensis, ['-V2', `-DVERSION=${version}`, 'installer.nsi'], { cwd: path.join(root, 'player', 'build'), shell: false });
}

const androidBuild = path.join(root, 'android', 'build.py');
if (fs.existsSync(androidBuild)) {
  try {
    run(process.platform === 'win32' ? 'python' : 'python3', [androidBuild], { shell: false });
  } catch (e) {
    console.log('安卓版打包跳过（没有找到 JDK / Android SDK，见 android/README.md）');
  }
}
console.log(`\n完成：dist/DM-Setup-${version}.exe、dist/DM-player-Setup-${version}.exe${fs.existsSync(path.join(root, 'dist', `DM-${version}.apk`)) ? ` 和 dist/DM-${version}.apk` : ''}`);
