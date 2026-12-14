// 播放列表按名字归组（DM-player 和安卓版规则一样）
const assert = require('assert');
const { seriesKey, groupSeries } = require('../player/renderer/series.js');
const cases = [
  ['末世1.mp4', '末世'], ['末世2.mp4', '末世'], ['末世 第3集.mp4', '末世'], ['末世-04.mp4', '末世'], ['末世 EP05 1080p.mkv', '末世'],
  ['未来(2).mp4', '未来'], ['未来【3】.mp4', '未来'], ['女总裁的贴身保镖 第12集.mp4', '女总裁的贴身保镖'], ['Show.S01E02.mp4', 'Show.S01'],
  ['第01集.mp4', ''], ['歌曲.mp3', ''], ['2024.mp4', ''], ['电影.mp4', ''], ['末世 第十集.mp4', '末世'], ['末世 大结局.mp4', ''],
];
let fail = 0;
for (const [n, want] of cases) {
  const got = seriesKey(n);
  const ok = got === want;
  console.log(`${ok ? '✓' : '✗'} “${n}” → “${got}”${ok ? '' : `（应该是“${want}”）`}`);
  if (!ok) fail++;
}
const g = groupSeries(['末世1.mp4', '电影.mp4', '未来1.mp4', '末世2.mp4', '末世3.mp4', '未来2.mp4', '独1.mp4']);
try {
  assert.deepStrictEqual(g, [{ key: '末世', items: [0, 3, 4] }, { key: '', items: [1] }, { key: '未来', items: [2, 5] }, { key: '', items: [6] }]);
  console.log('✓ 分组：末世 3 个、未来 2 个，只有一个的不归组，顺序按第一次出现');
} catch (e) { console.log('✗ 分组不对：' + JSON.stringify(g)); fail++; }
console.log(fail ? '有失败' : '全部通过');
process.exit(fail ? 1 : 0);
