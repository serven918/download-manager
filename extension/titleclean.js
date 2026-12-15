/**
 * 网页标题 → 文件名：去掉网站加在标题里的“短剧视频 在线观看 | 某某短剧”这类字（和安卓版 com.dm.core.TitleClean 同样的规则）。
 * 0. 有“|”的，它后面的都不要；
 * 1. 结尾用 - _ 隔开的一段里有屏蔽词，整段去掉（可以连着去几段）；
 * 2. 结尾一段很短、比前面短的，当成网站名去掉一次（“片名 - 某某网”；“LULU-068 - 再婚して…”这种后面长的不动）；
 * 3. 剩下的文字里再把屏蔽词删掉；删掉的地方当成分隔，后面短的一段（网站名）也去掉。
 * 屏蔽词可以在“设置 → 文件名过滤词”里改，空着就用默认的。
 */
(function (root) {
  const DEFAULT = '短剧视频，在线观看，在线播放，免费观看，免费在线观看，高清在线观看，高清完整版，完整版在线观看，'
    + '全集在线观看，全集免费观看，免费播放，高清播放，在线看，免费看，官方网站，官网，黄果原创';
  const SEPS = [' | ', '｜', '|', ' - ', ' – ', ' — ', '_'];
  const MARK = '\u0001';
  const EDGE = /^[\s|｜\-–—_·:：,，]+|[\s|｜\-–—_·:：,，]+$/g;
  function words(setting) {
    const s = setting == null || !String(setting).trim() ? DEFAULT : String(setting);
    const out = [];
    for (let w of s.split(/[,，、;；\n]+/)) { w = w.trim(); if (w && !out.includes(w)) out.push(w); }
    return out.sort((a, b) => b.length - a.length); // 长的先删
  }
  let current = words(null);
  function lastSep(s) {
    let best = -1, len = 0;
    for (const sep of SEPS) { const i = s.lastIndexOf(sep); if (i >= 2 && i > best) { best = i; len = sep.length; } }
    return best < 0 ? null : [best, len];
  }
  const hasJunk = (part, junk) => junk.some((w) => part.toLowerCase().includes(w.toLowerCase()));
  function dropJunkTails(s, junk) {
    for (let g = 0; g < 10; g++) {
      const at = lastSep(s);
      if (!at) break;
      if (!hasJunk(s.slice(at[0] + at[1]).trim(), junk)) break;
      s = s.slice(0, at[0]).trim();
    }
    return s;
  }
  const trimSeps = (s) => s.split(MARK).join(' ').replace(/\s+/g, ' ').replace(EDGE, '').trim();
  function clean(title, junk = current) {
    if (title == null) return title;
    let s = String(title).replace(/\s+/g, ' ').trim();
    if (!s) return s;
    // 有“|”的：它后面的都不要（前面没字的话就留后面）
    const bar = s.search(/[|｜]/);
    if (bar > 0 && s.slice(0, bar).trim()) s = s.slice(0, bar).trim();
    s = dropJunkTails(s, junk);
    const at = lastSep(s);
    if (at) { const tail = s.slice(at[0] + at[1]).trim(); if (tail.length <= 20 && tail.length < at[0]) s = s.slice(0, at[0]).trim(); }
    s = dropJunkTails(s, junk);
    const kept = s;
    for (const w of junk) { const re = new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'); s = s.replace(re, MARK); }
    let out = '';
    for (const p of s.split(MARK)) {
      const t = trimSeps(p);
      if (!t) continue;
      if (!out) { out = t; continue; }
      if (t.length <= 20 && t.length < out.length) continue; // 后面短的一段：网站名
      out += ' ' + t;
    }
    s = trimSeps(out);
    return s || kept || String(title).trim();
  }
  const api = { DEFAULT, words, clean, setWords: (s) => { current = words(s); }, current: () => current };
  root.TitleClean = api;
  try { if (typeof settings !== 'undefined' && settings.titleJunk) api.setWords(settings.titleJunk); } catch (_) { /* 测试里没有设置 */ }
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
