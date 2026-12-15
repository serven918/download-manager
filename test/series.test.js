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
// 组里按集数排：截图里“蜜桃臀 -2、-3、-1、-4”→ 1、2、3、4
const g2 = groupSeries(['蜜桃臀 -2.ts', '蜜桃臀 -3.ts', '蜜桃臀 -1.mp4', '蜜桃臀 -4.ts']);
try { assert.deepStrictEqual(g2, [{ key: '蜜桃臀', items: [2, 0, 1, 3] }]); console.log('✓ 组里按集数排：蜜桃臀 -1、-2、-3、-4'); } catch (e) { console.log('✗ 组里顺序不对：' + JSON.stringify(g2)); fail++; }
const g3 = groupSeries(['末世 第十集.mp4', '末世 第二集.mp4', '末世 第一集.mp4', '末世 第10集 番外.mp4']);
try { assert.deepStrictEqual(g3[0].items.slice(0, 3), [2, 1, 0]); console.log('✓ 中文集数也能排：第一集、第二集、第十集'); } catch (e) { console.log('✗ 中文集数顺序不对：' + JSON.stringify(g3)); fail++; }
const { renameInGroup } = require('../player/renderer/series.js');
const r4 = [renameInGroup('《西游记》1.ts', '《西游记》', '西游记'), renameInGroup('《西游记》 - 12.mp4', '《西游记》', '西游记'), renameInGroup('别的.mp4', '《西游记》', '西游记')];
r4.push(renameInGroup('小李 - 1.mp4', '小李', '小李'), renameInGroup('小李_第3集.mp4', '小李', '小李'), renameInGroup('小李.mp4', '小李', '小李'));
r4.push(renameInGroup('小李-1.mp4', '小李', '《小李》'), renameInGroup('小李-1.mp4', '小李', '李'), renameInGroup('小李-1.mp4', '小李', '李-'), renameInGroup('小李第4集.mp4', '小李', '小李'));
const ok4 = JSON.stringify(r4) === JSON.stringify(['西游记-第1集.ts', '西游记-第12集.mp4', null, '小李-第1集.mp4', '小李-第3集.mp4', '小李.mp4', '《小李》-第1集.mp4', '李-第1集.mp4', '李-第1集.mp4', '小李-第4集.mp4']);
console.log((ok4 ? '✓' : '✗') + ' 整组改名：《西游记》1.ts → 西游记-第1集.ts，小李 - 1 → 小李-第1集（组名不变也整理），别的不动'); if (!ok4) fail++;
console.log(fail ? '有失败' : '全部通过');
process.exit(fail ? 1 : 0);
