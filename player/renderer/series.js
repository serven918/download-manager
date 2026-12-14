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
    return out;
  }
  root.seriesKey = seriesKey;
  root.groupSeries = groupSeries;
  if (typeof module !== 'undefined') module.exports = { seriesKey, groupSeries };
})(typeof window !== 'undefined' ? window : globalThis);
