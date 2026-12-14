/**
 * 下载起名接着编号（和安卓版 com.dm.core.NameSeq 同样的规则）：
 * 名字填“小李”，先看已有的文件（全部 + 已隐藏）里有没有“小李”“小李5”“小李 - 5”这样的，
 * 有就从最大的号往后接（小李6 / 小李 - 6，写法跟着已有的走），没有就从 1 开始。单个下载也一律带编号（第一个是小李1）；
 * 标题本来就以集数结尾的（第3集）没重名就原样用。
 * 电脑 DM（src/nameseq.js）用的是同一份。
 */
(function (root) {
  const stem = (n) => String(n || '').replace(/\.[a-z0-9]{1,5}$/i, '').trim();
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function plan(base, existing) {
    const b = String(base).trim();
    const re = new RegExp('^' + escRe(b) + '(\\s*-\\s*)?(\\d{1,6})$', 'i');
    let max = 0, maxDash = -1, maxPlain = -1;
    for (const n of existing || []) {
      const s = stem(n);
      const m = re.exec(s);
      if (!m) continue;
      const v = +m[2];
      if (m[1] != null) maxDash = Math.max(maxDash, v); else maxPlain = Math.max(maxPlain, v);
      max = Math.max(max, v);
    }
    const sep = maxDash >= 0 && maxDash >= maxPlain ? ' - ' : ''; // 写法跟着号最大的那种走
    return { sep, start: max + 1, name: (bb, k) => String(bb).trim() + sep + (max + 1 + k) };
  }
  /** 单个下载也一律带编号（第一个是小李1）；标题结尾本来就是集数（第3集、EP03、05）的，没重名就原样用，重名才接“ - 1” */
  function single(base, existing) {
    const b = String(base).trim();
    if (/(\d|[集话話期回])\s*$/.test(b)) {
      const used = (existing || []).some((n) => stem(n).toLowerCase() === b.toLowerCase());
      if (!used) return b;
      const p = plan(b, existing);
      return p.sep || p.start > 1 ? p.name(b, 0) : b + ' - ' + p.start;
    }
    return plan(b, existing).name(b, 0);
  }
  const api = { plan, single };
  root.NameSeq = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
