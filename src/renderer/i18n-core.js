/* 界面多语言：中文是原文，英文、韩文用“中文 → 译文”的词典翻译。
 * 词典里可以有带 {0} {1} 的句子，用来翻译拼出来的话（例如“删除 3 个”）。
 * 主进程、网页、浏览器扩展都用这一个文件。 */
(function (root) {
  'use strict';
  var CJK = /[㐀-鿿！-～、-】]/;
  var HAN = /[㐀-鿿]/;

  /** 系统语言 → zh / ko / en（不是中文、韩文的一律英文） */
  function pick(setting, sys) {
    if (setting === 'zh' || setting === 'en' || setting === 'ko') return setting;
    var s = String(sys || '').toLowerCase();
    if (s.indexOf('zh') === 0) return 'zh';
    if (s.indexOf('ko') === 0) return 'ko';
    return 'en';
  }

  function esc(s) { return s.replace(/[.*+?^$()|[\]\\]/g, '\\$&'); }

  function make(dict) {
    dict = dict || {};
    var exact = Object.create(null);
    var tpls = [];
    Object.keys(dict).forEach(function (k) {
      var v = dict[k];
      if (typeof v !== 'string' || !v) return;
      var key = k.replace(/\s+/g, ' ').trim();
      if (/\{\d+\}/.test(key)) {
        var lit = key.replace(/\{\d+\}/g, '');
        if (!HAN.test(lit)) return;
        var order = [];
        var re = '^' + key.split(/(\{\d+\})/).map(function (p) {
          var m = /^\{(\d+)\}$/.exec(p);
          if (m) { order.push(+m[1]); return '([\\s\\S]*?)'; }
          return esc(p).replace(/ /g, '\\s*');
        }).join('') + '$';
        tpls.push({ re: new RegExp(re), order: order, v: v, len: lit.length });
      } else {
        exact[key] = v;
      }
    });
    tpls.sort(function (a, b) { return b.len - a.len; });
    var cache = Object.create(null);

    function t(s, depth) {
      if (s == null) return s;
      s = String(s);
      if (!HAN.test(s)) return s;
      if (cache[s] !== undefined) return cache[s];
      depth = depth || 0;
      var lead = /^\s*/.exec(s)[0], trail = /\s*$/.exec(s)[0];
      var core = s.slice(lead.length, s.length - trail.length).replace(/[ \t]+/g, ' ');
      var r = exact[core];
      if (r === undefined && depth < 4) {
        for (var i = 0; i < tpls.length; i++) {
          var m = tpls[i].re.exec(core);
          if (!m) continue;
          var vals = [];
          tpls[i].order.forEach(function (n, j) { vals[n] = t(m[j + 1], depth + 1); });
          r = tpls[i].v.replace(/\{(\d+)\}/g, function (_, n) { return vals[n] == null ? '' : vals[n]; });
          break;
        }
      }
      if (r === undefined && depth < 4 && /\n/.test(core)) {
        var lines = core.split('\n');
        var tr = lines.map(function (x) { return t(x, depth + 1); });
        if (tr.some(function (x, i) { return x !== lines[i]; })) r = tr.join('\n');
      }
      var out = r === undefined ? s : lead + r + trail;
      if (r === undefined && t.missing) t.missing(core);
      cache[s] = out;
      return out;
    }
    t.has = function (s) { return t(s) !== s; };
    return t;
  }

  /** 把整个页面翻译一遍，之后页面上新出现、改动的文字也自动翻译 */
  var ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'data-tip'];
  function translateDom(doc, t) {
    var busy = false;
    function el(e) {
      for (var i = 0; i < ATTRS.length; i++) {
        var a = e.getAttribute && e.getAttribute(ATTRS[i]);
        if (a && HAN.test(a)) { var v = t(a); if (v !== a) e.setAttribute(ATTRS[i], v); }
      }
      if (e.tagName === 'INPUT' && (e.type === 'button' || e.type === 'submit') && HAN.test(e.value)) e.value = t(e.value);
    }
    function txt(n) {
      var p = n.parentNode;
      if (p && (p.nodeName === 'SCRIPT' || p.nodeName === 'STYLE' || p.nodeName === 'TEXTAREA')) return;
      if (p && p.closest && p.closest('[data-no-tr]')) return;
      if (!HAN.test(n.nodeValue)) return;
      var alt = p && p.getAttribute && p.getAttribute('data-i18n');
      if (alt) { var va = t(alt); if (va !== alt) { n.nodeValue = va; return; } }
      var v = t(n.nodeValue);
      if (v !== n.nodeValue) n.nodeValue = v;
    }
    function all(node) {
      if (!node) return;
      if (node.nodeType === 3) { txt(node); return; }
      if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
      if (node.nodeType === 1) el(node);
      var w = (node.ownerDocument || node).createTreeWalker(node, 5 /* 元素 + 文字 */);
      var n;
      while ((n = w.nextNode())) { if (n.nodeType === 3) txt(n); else el(n); if (n.shadowRoot) all(n.shadowRoot); }
    }
    function go(root) {
      busy = true;
      try { all(root); } finally { busy = false; }
    }
    function observe(root) {
      new MutationObserver(function (list) {
        if (busy) return;
        busy = true;
        try {
          list.forEach(function (m) {
            if (m.type === 'characterData') txt(m.target);
            else if (m.type === 'attributes') el(m.target);
            else m.addedNodes.forEach(all);
          });
        } finally { busy = false; }
      }).observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS.concat(['value']) });
    }
    go(doc.documentElement || doc);
    observe(doc.documentElement || doc);
    if (doc.title && HAN.test(doc.title)) doc.title = t(doc.title);
    return { go: go, observe: observe };
  }

  var api = { pick: pick, make: make, translateDom: translateDom };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DMI18N = api;
})(typeof self !== 'undefined' ? self : this);
