'use strict';
/**
 * 打包前：把 secret/dm-logkey.txt（开发者日志仓库 serven918/dm-logs 的密钥，只管这一个仓库）打乱后写成
 *   src/logkey.dat、player/logkey.dat、android/assets/logkey.dat，客户没填自己的密钥时“上传日志”用它。
 * secret/ 和 logkey.dat 都不上传 GitHub（.gitignore、sync-github.sh 里排除了）。没有 secret 文件就跳过。
 */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const logup = require(path.join(root, 'player', 'logupload.js'));
const src = path.join(root, 'secret', 'dm-logkey.txt');
const outs = ['src/logkey.dat', 'player/logkey.dat', 'android/assets/logkey.dat'].map((f) => path.join(root, f));
let tok = '';
try { tok = fs.readFileSync(src, 'utf8').trim(); } catch (_) { /* 没有 */ }
if (!tok) { console.log('没有 secret/dm-logkey.txt：软件里不带开发者日志仓库（客户要自己填密钥）'); process.exit(0); }
if (!logup.looksLikeToken(tok)) { console.error('secret/dm-logkey.txt 里不像 GitHub 密钥'); process.exit(1); }
const dat = logup.pack({ repo: 'serven918/dm-logs', branch: 'main', token: tok });
for (const f of outs) fs.writeFileSync(f, dat + '\n');
console.log('已生成开发者日志仓库的 logkey.dat（3 份）');
