// 下载起名接着编号（DM-player、电脑 DM 和安卓版 NameSeqTest 同样的例子）
const N = require('../player/renderer/nameseq.js');
const fs = require('fs'), path = require('path');
let fail = 0;
const eq = (got, want, msg) => { const ok = got === want; console.log(`${ok ? '✓' : '✗'} ${msg}：${got}${ok ? '' : `（应该是 ${want}）`}`); if (!ok) fail++; };
eq(N.plan('小李', []).name('小李', 0), '小李1', '一个都没有：从 1 开始');
eq(N.plan('小李', ['小李1.mp4', '小李5.ts', '小李3.mp4', '别的.mp4']).name('小李', 0), '小李6', '已有小李5：接着从 6');
eq(N.plan('小李', ['小李 - 5.mp4', '小李 - 2.mp4']).name('小李', 1), '小李 - 7', '已有“小李 - 5”：写法跟着走，第二个是 7');
eq(N.plan('小李', ['小李子1.mp4', '老小李9.mp4']).name('小李', 0), '小李1', '名字只是像（小李子、老小李）不算');
eq(N.single('小李', []), '小李1', '单个下载也带编号：第一个是小李1');
eq(N.single('小李', ['小李.mp4']), '小李1', '单个下载、已经有“小李”：变成小李1');
eq(N.single('小李', ['小李.mp4', '小李 - 5.ts']), '小李 - 6', '单个下载、已经有“小李 - 5”：变成小李 - 6');
eq(N.single('示例剧集 第3集', []), '示例剧集 第3集', '标题本来就带集数（第3集）：不再加 1');
eq(N.single('示例剧集 第3集', ['示例剧集 第3集.mp4']), '示例剧集 第3集 - 1', '带集数的重名了：接“ - 1”');
eq(N.single('示例剧集 第3集', ['示例剧集 第3集.mp4', '示例剧集 第3集 - 1.mp4']), '示例剧集 第3集 - 2', '再重名：接“ - 2”');
const same = fs.readFileSync(path.join(__dirname, '../src/nameseq.js'), 'utf8') === fs.readFileSync(path.join(__dirname, '../player/renderer/nameseq.js'), 'utf8');
console.log((same ? '✓' : '✗') + ' 电脑 DM 用的编号规则和 DM-player 的是同一份'); if (!same) fail++;
console.log(fail ? '有失败' : '全部通过');
process.exit(fail ? 1 : 0);
