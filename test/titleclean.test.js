// 网页标题变文件名（DM-player 和安卓版 TitleCleanTest 同样的例子）
const T = require('../player/renderer/titleclean.js');
let fail = 0;
// 刚装好时不过滤任何词：空着的标题原样用（“|”后面的照样去掉）
{ const g = T.clean('蜜桃臀 第1集 短剧视频在线观看 | 黄果短剧'); const ok = g === '蜜桃臀 第1集 短剧视频在线观看' && T.words('').length === 0; console.log(`${ok ? '✓' : '✗'} 默认没有过滤词：“${g}”`); if (!ok) fail++; }
// 下面用用户自己加的这些词测规则
T.setWords('短剧视频，在线观看，在线播放，免费观看，免费在线观看，高清在线观看，高清完整版，完整版在线观看，全集在线观看，全集免费观看，免费播放，高清播放，在线看，免费看，官方网站，官网，黄果原创');
const eq = (title, want) => { const got = T.clean(title); const ok = got === want; console.log(`${ok ? '✓' : '✗'} “${title}” → “${got}”${ok ? '' : `（应该是“${want}”）`}`); if (!ok) fail++; };
eq('女总裁的贴身保镖 第4集 短剧视频 在线观看 | 黄果 短剧', '女总裁的贴身保镖 第4集');
eq('女总裁的贴身保镖第4集短剧视频在线观看|黄果短剧', '女总裁的贴身保镖第4集');
eq('某剧 第3集_免费在线观看_某某影院', '某剧 第3集');
eq('蜜桃臀 黄果原创', '蜜桃臀');
eq('蜜桃臀 第1集-黄果原创-短剧视频在线观看', '蜜桃臀 第1集');
eq('剧名 - 第4集 - 黄果短剧', '剧名 - 第4集');
eq('LULU-068 - 再婚して幸せな新婚生活を送っていた私の元に', 'LULU-068 - 再婚して幸せな新婚生活を送っていた私の元に');
eq('一部电影的片名 - 某某网', '一部电影的片名');
eq('在线观看', '在线观看');
eq('Movie Title 在线观看 - 官网', 'Movie Title');
eq('普通的标题', '普通的标题');
eq('末世 第4集-短剧视频在线观看-黄果短剧', '末世 第4集');
eq('末世第4集_短剧视频在线观看_黄果短剧网', '末世第4集');
eq('短剧视频在线观看：末世 第4集', '末世 第4集');
eq('末世 第4集 免费在线观看 高清完整版', '末世 第4集');
eq('末世 第4集 | 最新热门短剧 | 黄果', '末世 第4集');
eq('末世 第4集｜某站', '末世 第4集');
eq('| 只有后面', '只有后面');
T.setWords('高清，抢先版');
eq('大电影 高清抢先版 | 某站', '大电影');
T.setWords('');
eq('某剧 在线观看', '某剧 在线观看'); // 恢复默认就是没有过滤词，原样
// 浏览器扩展里的那一份和 DM-player 的必须一模一样
const fs = require('fs'), path = require('path');
const same = fs.readFileSync(path.join(__dirname, '../extension/titleclean.js'), 'utf8') === fs.readFileSync(path.join(__dirname, '../player/renderer/titleclean.js'), 'utf8');
console.log((same ? '✓' : '✗') + ' 浏览器扩展（电脑 DM）用的标题清理和 DM-player 的是同一份');
if (!same) fail++;
console.log(fail ? '有失败' : '全部通过');
process.exit(fail ? 1 : 0);
