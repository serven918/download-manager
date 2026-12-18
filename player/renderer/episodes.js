'use strict';
/**
 * 网页上的选集（电脑 DM-player 和安卓 DM 浏览器用同一份：android/assets/episodes.js 是它的副本）
 *
 * dmEpScan()   → 找出网页上列出的集数：{ total, eps: [{ n, locked, cur, href }], ranges: [[1,25],[26,50]…] }
 *   - 集数按钮：文字是“1”“2”…或“第1集”的一排按钮（正在播放的那一集常常显示成一个图标，按前后推出是第几集）
 *   - 分页：“1-25 | 26-50 | 51-75 | 76-91”，没打开的那几页也算进总集数
 *   - “选集 · 全集 21 集”“共 91 集”“更新至 30 集”这样的文字也算
 *   - 带锁的（付费、会员才能看的）标出来，下载时跳过
 * dmEpGo(n)    → 在网页里打开第 n 集，和你自己点一样：
 *   'locked' 带锁，不打开 | 'href:网址' 是链接，去打开这个网址 | 'clicked' 点了 | 'clicked-cur' 点的就是正在放的这一集
 *   'retry' 先点了分页或“选集”，等一下再调一次 | 'notfound' 网页上没有这一集
 */
function dmEpisodes() {
  var NUM = /^(?:第)?\s*(\d{1,4})\s*(?:集|话|話|期)?$/;
  var RANGE = /^(\d{1,4})\s*[-~～－—至]\s*(\d{1,4})(?:集)?$/;
  var TOTAL = /(?:全集|共|全|更新至第?|更新到第?)\s*(\d{1,4})\s*集|(\d{1,4})\s*集\s*全/g; // “共 60 集”“60集全”
  // 只列出一部分集数、要点一下才显示全部的按钮（芒果TV：先显示 20 集，点“更多选集”出来 60 集）
  var MORE = /^(?:更多选集|查看更多选集|展开全部|展开更多|展开选集|全部选集|查看全部|查看全部选集|更多剧集|全部剧集|显示全部)[>›»]?$/;
  var LOCK = /lock|suo|vip|pay(?!er)|charge|unpaid|need-?buy/i;
  var CUR = /(^|[\s_-])(active|cur|current|on|selected|select|playing|now)($|[\s_-])/i;
  function txt(e) { return (e.textContent || '').replace(/\s+/g, ''); }
  function cls(e) { var c = e.className; return (c && typeof c === 'object' ? c.baseVal : c) || ''; }
  function numOf(e) { var m = NUM.exec(txt(e)); return m ? +m[1] : 0; }
  function attrs(x) {
    if (!x.getAttribute) return '';
    return cls(x) + ' ' + (x.getAttribute('src') || '') + ' ' + (x.getAttribute('href') || '') + ' ' + (x.getAttribute('xlink:href') || '') + ' ' + (x.getAttribute('alt') || '') + ' ' + (x.getAttribute('aria-label') || '');
  }
  function pseudo(x) {
    var s = '';
    try { ['::before', '::after'].forEach(function (p) { var st = getComputedStyle(x, p); s += ' ' + st.backgroundImage + ' ' + st.content; }); } catch (e) { /* ignore */ }
    try { s += ' ' + getComputedStyle(x).backgroundImage; } catch (e) { /* ignore */ }
    return s;
  }
  function locked(e) {
    var list = [e].concat([].slice.call(e.querySelectorAll('*')));
    for (var i = 0; i < list.length && i < 40; i++) {
      var x = list[i];
      if (LOCK.test(attrs(x)) || LOCK.test(pseudo(x))) return true;
    }
    return /付费|会员|VIP|🔒/.test(e.textContent || '');
  }
  function isCur(e) {
    var list = [e].concat([].slice.call(e.querySelectorAll('*')));
    for (var i = 0; i < list.length && i < 20; i++) if (CUR.test(cls(list[i]))) return true;
    return false;
  }
  function hrefOf(e) {
    var a = e.closest ? e.closest('a[href]') : null;
    if (!a) a = e.querySelector('a[href]');
    var h = a ? a.href : '';
    return /^https?:/i.test(h) && h.split('#')[0] !== location.href.split('#')[0] ? h : '';
  }
  /** 一排集数按钮：同一个父元素下面，文字是数字的子元素 */
  function groups() {
    var byParent = [];
    var els = document.querySelectorAll('a,li,div,span,button,p,em,i,b,dd,td');
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      var n = numOf(e);
      if (!n) continue;
      // 往上找到“按钮”这一层：父元素的文字还是同一个数字就继续往上
      while (e.parentElement && e.parentElement !== document.body && numOf(e.parentElement) === n) e = e.parentElement;
      var p = e.parentElement;
      if (!p) continue;
      var g = null;
      for (var j = 0; j < byParent.length; j++) if (byParent[j].p === p) { g = byParent[j]; break; }
      if (!g) { g = { p: p, items: [] }; byParent.push(g); }
      if (g.items.indexOf(e) < 0) g.items.push(e);
    }
    var out = [];
    byParent.forEach(function (g) {
      if (g.items.length < 2) return;
      // 按父元素里的顺序把每个按钮排好；没写数字的（正在播放的图标）按前后推出是第几集
      var kids = [].slice.call(g.p.children);
      var nums = kids.map(function (k) { var e = g.items.indexOf(k) >= 0 ? k : null; return e ? numOf(e) : 0; });
      var known = nums.filter(function (x) { return x > 0; });
      if (known.length < 2) return;
      var lo = Math.min.apply(null, known), hi = Math.max.apply(null, known);
      if (hi - lo + 1 > known.length * 1.6 + 2) return; // 不是连着的一串（例如点赞数、评论数）
      var tiles = [];
      kids.forEach(function (k, idx) {
        var n = nums[idx];
        if (!n) {
          // 前后最近的有数字的按钮
          for (var d = 1; d < kids.length && !n; d++) {
            if (idx - d >= 0 && nums[idx - d]) n = nums[idx - d] + d;
            else if (idx + d < kids.length && nums[idx + d]) n = nums[idx + d] - d;
          }
          if (!n || n < 1 || (k.textContent || '').replace(/\s+/g, '').length > 6) return; // 不像集数按钮
        }
        tiles.push({ el: k, n: n });
      });
      out.push({ p: g.p, tiles: tiles, lo: lo, hi: hi });
    });
    // 最像选集的：集数最多的那一排
    out.sort(function (a, b) { return b.tiles.length - a.tiles.length; });
    return out;
  }
  function ranges() {
    var out = [], seen = {};
    var els = document.querySelectorAll('a,li,div,span,button,p');
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      if (e.children.length > 2) continue;
      var m = RANGE.exec(txt(e));
      if (!m) continue;
      var a = +m[1], b = +m[2];
      if (b <= a || seen[a + '-' + b]) continue;
      seen[a + '-' + b] = 1;
      out.push({ el: e, a: a, b: b });
    }
    return out;
  }
  /** 连续剧还在不在更新：网页上写“更新至 / 更新中 / 连载”的是还会更新（updating），写“全 N 集 / N 集全 / 已完结”的是不会再更新了（ended），都没写就是空 */
  function state() {
    var t = ((document.body && document.body.innerText) || '').slice(0, 60000);
    if (/更新至|更新到|更新中|连载中|連載中|每日更新|每周更新/.test(t)) return 'updating';
    if (/全\s*\d{1,4}\s*集|\d{1,4}\s*集\s*全|已完结|已完結|完结|完結|全集完/.test(t)) return 'ended';
    return '';
  }
  function scan() {
    var gs = groups(), rs = ranges();
    var g = gs[0];
    var eps = g ? g.tiles.map(function (t) { return { n: t.n, locked: locked(t.el), cur: isCur(t.el) || !numOf(t.el), href: hrefOf(t.el) }; }) : [];
    var total = 0;
    eps.forEach(function (e) { total = Math.max(total, e.n); });
    rs.forEach(function (r) { total = Math.max(total, r.b); });
    // 网页上有集数按钮或分页：就按它们算（网页别处推荐的别的剧写着“共 48 集”，不能算进来）
    // 选集里只摆着一个“01”（其余的要去 App 里看）：网页上只有 1 集，写着“更新至 17 集”也不算
    if (!total && loneTile() && !moreBtn()) total = 1;
    if (!total) total = textTotal();
    else {
      // 选集旁边写着“60集全”、按钮却只列出 20 集：后面的要点“更多选集”才出来，总集数按写着的算
      // 但只有网页上有“更多选集”按钮、或者按钮列出了 2 集以上时才这样算：
      // 只列出 1、2 集的网页（其余的要去 App 里看），写着“更新至 17 集”也只算网页上有的
      var lt = labelTotal();
      if (lt > total && (eps.length >= 2 || moreBtn())) total = lt;
    }
    return { total: total, eps: eps, ranges: rs.map(function (r) { return [r.a, r.b]; }), title: document.title || '', state: state() };
  }
  function totalOf(m) { return +(m[1] || m[2]); }
  /** 写在“选集”旁边的总集数：“选集 · 全集 17 集”“选集 60集全” */
  /** 选集下面只有一个“1 / 01”的按钮 */
  function loneTile() {
    var els = document.querySelectorAll('a,div,span,li,button');
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      if (e.children.length || !/^0*1$/.test(txt(e))) continue;
      var r = e.getBoundingClientRect();
      if (r.width < 16 || r.width > 220 || r.height < 16 || r.height > 120) continue;
      for (var p = e.parentElement, k = 0; p && k < 4; p = p.parentElement, k++) {
        var t = (p.textContent || '').replace(/\s+/g, '');
        if (t.length < 400 && t.indexOf('选集') >= 0) return true;
      }
    }
    return false;
  }
  /** 网页上有没有“更多选集 / 展开全部”这种按钮 */
  function moreBtn() {
    var els = document.querySelectorAll('a,button,div,span,li');
    for (var i = 0; i < els.length; i++) { var t = txt(els[i]); if (t.length <= 12 && MORE.test(t)) return true; }
    return false;
  }
  function labelTotal() {
    var m, els = document.querySelectorAll('a,div,span,button,p,h1,h2,h3,li');
    for (var i = 0; i < els.length; i++) {
      var s = (els[i].textContent || '').replace(/\s+/g, '');
      if (s.length > 40 || s.indexOf('选集') < 0) continue;
      TOTAL.lastIndex = 0;
      if ((m = TOTAL.exec(s)) && totalOf(m) > 1 && totalOf(m) < 3000) return totalOf(m);
    }
    return 0;
  }
  /** 没有集数按钮时：先找写在“选集”旁边的；没有再用网页上第一个“共 N 集 / 全集 N 集” */
  function textTotal() {
    var lt = labelTotal();
    if (lt) return lt;
    var m, body = document.body ? (document.body.textContent || '').replace(/\s+/g, ' ') : '';
    TOTAL.lastIndex = 0;
    while ((m = TOTAL.exec(body))) { var v = totalOf(m); if (v > 1 && v < 3000) return v; }
    return 0;
  }
  function click(e) {
    try { e.scrollIntoView({ block: 'center' }); } catch (x) { /* ignore */ }
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup'].forEach(function (t) {
      try { e.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })); } catch (x) { /* ignore */ }
    });
    e.click();
  }
  function go(n) {
    var gs = groups();
    for (var i = 0; i < gs.length; i++) {
      for (var j = 0; j < gs[i].tiles.length; j++) {
        var t = gs[i].tiles[j];
        if (t.n !== n) continue;
        if (locked(t.el)) return 'locked';
        var h = hrefOf(t.el);
        if (h) return 'href:' + h;
        var cur = isCur(t.el) || !numOf(t.el);
        click(t.el);
        return cur ? 'clicked-cur' : 'clicked';
      }
    }
    // 不在当前这一页：点包含它的分页（例如 26-50）
    var rs = ranges();
    for (var k = 0; k < rs.length; k++) if (n >= rs[k].a && n <= rs[k].b) { click(rs[k].el); return 'retry'; }
    // 只列出了一部分：点“更多选集”把后面的也显示出来（有的网站要点几次）
    if ((window.__dmEpMore || 0) < 4) {
      var ms = document.querySelectorAll('a,div,span,button,p');
      for (var w = 0; w < ms.length; w++) {
        var t2 = txt(ms[w]);
        if (t2.length > 12 || !MORE.test(t2) || !ms[w].getClientRects().length) continue;
        window.__dmEpMore = (window.__dmEpMore || 0) + 1;
        click(ms[w]);
        return 'retry';
      }
    }
    // 选集在面板里：点一下“选集”或“60集全”打开（只点一次）
    if (!window.__dmEpPanel) {
      var els = document.querySelectorAll('a,div,span,button,p');
      for (var q = 0; q < els.length; q++) {
        var s = txt(els[q]);
        if (s.length <= 24 && (/^(?:☰|三)?选集/.test(s) || /^(?:\d{1,4}集全|全\d{1,4}集)[>›»]?$/.test(s))) { window.__dmEpPanel = 1; click(els[q]); return 'retry'; }
      }
    }
    return 'notfound';
  }
  return { scan: scan, go: go };
}
function dmEpScan() { return JSON.stringify(dmEpisodes().scan()); }
function dmEpGo(n) { return dmEpisodes().go(n); }
if (typeof module !== 'undefined' && module.exports) module.exports = { dmEpisodes: dmEpisodes, dmEpScan: dmEpScan, dmEpGo: dmEpGo };
