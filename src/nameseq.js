/**
 * 下载起名接着编号（和安卓版 com.dm.core.NameSeq 同样的规则）：
 * 名字填“小李”，下载成“小李-第1集、小李-第2集…”。先看已有的文件（全部 + 已隐藏）里有没有
 * “小李5”“小李 - 5”“小李第5集”“小李-第5集”这样的，有就从最大的号往后接（小李-第6集），没有就从第1集开始。
 * 单个下载也一律带集数；标题本来就以集数结尾的（第3集）没重名就原样用，重名才接“ - 1”。
 * 电脑 DM（src/nameseq.js）用的是同一份。
 */
(function (root) {
  const stem = (n) => String(n || '').replace(/\.[a-z0-9]{1,5}$/i, '').trim();
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function cnNum(t) {
    const d = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    let total = 0, cur = 0;
    for (const ch of t) {
      if (ch in d) cur = d[ch];
      else if (ch === '十') { total += (cur || 1) * 10; cur = 0; } else if (ch === '百') { total += (cur || 1) * 100; cur = 0; }
    }
    return total + cur;
  }
  /** 已有文件里最大的号：max = 所有写法里最大的，plain = 只算“小李5 / 小李 - 5”这种 */
  function scan(b, existing) {
    const re = new RegExp('^' + escRe(b) + '(?:\\s*-?\\s*(\\d{1,6})|\\s*-?\\s*第\\s*(\\d{1,6}|[零一二两三四五六七八九十百]+)\\s*集)$', 'i');
    let max = 0, plain = 0;
    const set = new Set(); // 已经有的集数
    for (const n of existing || []) {
      const m = re.exec(stem(n));
      if (!m) continue;
      const v = m[1] != null ? +m[1] : /\d/.test(m[2]) ? +m[2] : cnNum(m[2]);
      max = Math.max(max, v);
      set.add(v);
      if (m[1] != null) plain = Math.max(plain, v);
    }
    return { max, plain, set };
  }
  function plan(base, existing) {
    const b = String(base).trim();
    const start = scan(b, existing).max + 1;
    // 名字和集数之间用“-”连起来：小李-第1集（名字自己已经以“-”“_”结尾的就不再加）
    return {
      start,
      name: (bb, k) => { const t = String(bb).trim(); return t + (/[\-_—–·~]$/.test(t) ? '' : '-') + '第' + (start + k) + '集'; },
      plain: (bb, k) => String(bb).trim() + (start + k), // 选了“无”（不要“第N集”）的批量下载：小李1、小李2…（好几个不能同名，只接数字）
    };
  }
  /** 单个下载也一律带集数（第一个是小李-第1集）；标题结尾本来就是集数（第3集、EP03、05）的，没重名就原样用，重名才接“ - 1” */
  function single(base, existing) {
    const b = String(base).trim();
    // 标题本来就带“第N集”（小李第6集）：名字和集数之间加“-”（小李-第6集）；这一集已经有了，就接着往后编（小李-第7集）
    const ep = /^(.+?)[\s\-_—–·~]*第\s*(\d{1,6}|[零一二两三四五六七八九十百]+)\s*集$/.exec(b);
    if (ep && ep[1].trim()) {
      const nb = ep[1].trim(), n = /\d/.test(ep[2]) ? +ep[2] : cnNum(ep[2]);
      if (!scan(nb, existing).set.has(n)) return nb + '-第' + n + '集';
      return plan(nb, existing).name(nb, 0);
    }
    if (/(\d|[集话話期回])\s*$/.test(b)) {
      const used = (existing || []).some((n) => stem(n).toLowerCase() === b.toLowerCase());
      if (!used) return b;
      return b + ' - ' + (scan(b, existing).plain + 1);
    }
    return plan(b, existing).name(b, 0);
  }
  /**
   * 全集下载：列表里第 i 个就是第 i 集（从 1 开始）。这一集已经下过了（全部 + 已隐藏里有“小李-第3集”“小李第3集”“小李3”这样的）就跳过，
   * 返回 [{ ep, name | null }]，name 为 null 的是跳过的。none：名字后面选了“无”，就是“小李3”。
   */
  function series(base, count, existing, none) {
    const b = String(base).trim();
    const have = scan(b, existing).set;
    const out = [];
    for (let k = 1; k <= count; k++) {
      const name = none ? b + k : b + (/[\-_—–·~]$/.test(b) ? '' : '-') + '第' + k + '集';
      out.push({ ep: k, name: have.has(k) ? null : name });
    }
    return out;
  }
  const api = { plan, single, series };
  root.NameSeq = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
