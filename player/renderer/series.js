/**
 * 播放列表按名字归组：“末世1、末世2、末世3”收成一个“末世”。
 * 去掉文件名结尾的集数（1、第2集、EP03、(4)、- 05），剩下的一样就是同一组。安卓版 com.dm.core.Series 同样的规则。
 */
(function (root) {
  const QUALITY = /[\s._\-—–·[(（【]*(?:2160p|1080p|720p|480p|360p|4k|hd|fhd|uhd|高清|超清|蓝光|标清|国语|粤语|中字|字幕版?)[\])）】]?$/i;
  const EPISODE = /[\s._\-—–·]*(?:第\s*[0-9零一二三四五六七八九十百]+\s*[集话話期回部季]|(?:ep|e|episode|part|pt|p|vol)\.?\s*\d{1,4}|[(（[【]\s*\d{1,4}\s*[)）\]】]|\d{1,4})(?:\s*(?:完结|大结局|终|end))?$/i;
  /** 组名；文件名里没有集数（或者去掉集数后什么都不剩）就返回 '' */
  function seriesKey(name) {
    let s = String(name || '').replace(/\.[a-z0-9]{1,5}$/i, '').trim();
    for (let i = 0; i < 2; i++) s = s.replace(QUALITY, '').trim();
    const t = s.replace(EPISODE, '').replace(/[\s._\-—–·]+$/, '').trim();
    return t && t !== s ? t : '';
  }
  const CN = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  /** 中文数字：十二 → 12，二十三 → 23，一百零五 → 105 */
  function cnNum(t) {
    if (/^\d+$/.test(t)) return +t;
    let n = 0, cur = 0;
    for (const c of t) {
      if (c in CN) cur = CN[c];
      else if (c === '十') { n += (cur || 1) * 10; cur = 0; } else if (c === '百') { n += (cur || 1) * 100; cur = 0; }
    }
    return n + cur;
  }
  /** 文件名结尾的集数：“蜜桃臀 -2.ts” → 2，“末世 第十集” → 10；没有返回 Infinity（排在后面） */
  function episodeOf(name) {
    let s = String(name || '').replace(/\.[a-z0-9]{1,5}$/i, '').trim();
    for (let i = 0; i < 2; i++) s = s.replace(QUALITY, '').trim();
    const m = EPISODE.exec(s);
    if (!m) return Infinity;
    const d = /\d+/.exec(m[0]);
    if (d) return +d[0];
    const c = /第\s*([零一二两三四五六七八九十百]+)/.exec(m[0]);
    return c ? cnNum(c[1]) : Infinity;
  }
  /** 把列表分组：返回 [{ key, items:[下标...] }]，只有 2 个以上同名的才算一组，其他的 key 为 '' 单独一项；顺序按第一次出现的位置 */
  function groupSeries(names) {
    const keyOf = names.map(seriesKey);
    const count = {};
    keyOf.forEach((k) => { if (k) { const l = k.toLowerCase(); count[l] = (count[l] || 0) + 1; } });
    const out = [], at = {};
    keyOf.forEach((k, i) => {
      const l = k.toLowerCase();
      if (!k || count[l] < 2) { out.push({ key: '', items: [i] }); return; }
      if (at[l] == null) { at[l] = out.length; out.push({ key: k, items: [] }); }
      out[at[l]].items.push(i);
    });
    // 组里按集数排（1、2、3、4），不管加进来的先后；认不出集数的放后面，保持原来的先后
    for (const g of out) if (g.key) g.items = g.items.map((i, k) => [i, episodeOf(names[i]), k]).sort((x, y) => (x[1] - y[1]) || (x[2] - y[2])).map((x) => x[0]);
    return out;
  }
  /** 整组改名：“《西游记》1.ts”这一组从“《西游记》”改成“西游记” → “西游记-第1集.ts”（集数、扩展名不变）；开头不是旧组名的返回 null。
   *  组名和集数之间的“ - ”“-”“_”空格去掉，集数统一写成“-第N集”：“小李 - 1.mp4”“小李第1集.mp4” → “小李-第1集.mp4”（组名不变也照样整理） */
  function renameInGroup(name, oldKey, newKey) {
    const n = String(name || ''), o = String(oldKey || '');
    if (!o || !n.toLowerCase().startsWith(o.toLowerCase())) return null;
    const nk = String(newKey).trim().replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_');
    const rest = n.slice(o.length).replace(/^[\s\-_—–·~]+(?=[0-9０-９第零一二两三四五六七八九十百])/, '')
      .replace(/^(\d{1,6})(?![\d集话話期回])/, (_m, d) => '第' + Number(d) + '集'); // 光是数字的集数写成“第N集”：小李1 → 小李第1集
    // 组名和集数之间用“-”连起来：小李-第1集（组名自己已经以“-”“_”结尾的就不再加）
    return nk + (/^第/.test(rest) && !/[\-_—–·~]$/.test(nk) ? '-' : '') + rest;
  }
  root.renameInGroup = renameInGroup;
  root.seriesKey = seriesKey;
  root.episodeOf = episodeOf;
  root.groupSeries = groupSeries;
  if (typeof module !== 'undefined') module.exports = { seriesKey, groupSeries, episodeOf, renameInGroup };
})(typeof window !== 'undefined' ? window : globalThis);
