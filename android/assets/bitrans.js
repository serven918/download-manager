'use strict';
/**
 * 双语翻译（和沉浸式翻译一样：每段原文下面显示译文）。电脑 DM-player 和安卓 DM 浏览器用同一份：android/assets/bitrans.js 是它的副本。
 * 网页里只做“找段落、放译文”，翻译由 DM 自己去请求（不受网页的安全限制），所以：
 *   dmTrans().collect(max) → [{ id, text }]  找出屏幕附近还没翻译的段落（中文的不翻）
 *   dmTrans().put(list)    → 把译文 [{ id, text }] 放到对应段落下面
 *   dmTrans().fail(ids)    → 这几段没翻成，过一会儿再试
 *   dmTrans().clear()      → 关掉：去掉所有译文，网页恢复原样
 */
function dmTrans() {
  var BLOCK = 'p,li,h1,h2,h3,h4,h5,h6,td,th,dd,dt,blockquote,figcaption,summary,caption,label,div,span,a,section,article';
  var SKIP = /^(SCRIPT|STYLE|NOSCRIPT|CODE|PRE|TEXTAREA|INPUT|SELECT|OPTION|BUTTON|SVG|CANVAS|VIDEO|AUDIO|IFRAME|KBD|SAMP|MATH)$/;
  var CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g;
  function own(e) {
    // 这个元素自己的文字（不算里面的段落元素）
    var s = '';
    for (var c = e.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) s += c.nodeValue;
      else if (c.nodeType === 1 && !c.hasAttribute('data-dmtr-out') && !isBlock(c)) s += c.textContent;
    }
    return s.replace(/\s+/g, ' ').trim();
  }
  function isBlock(e) {
    if (!e.matches || !e.matches(BLOCK)) return false;
    if (/^(A|SPAN|LABEL)$/.test(e.tagName)) {
      var d = getComputedStyle(e).display;
      return d === 'block' || d === 'flex' || d === 'list-item';
    }
    return true;
  }
  function skipEl(e) {
    for (var x = e; x && x !== document.body; x = x.parentElement) {
      if (SKIP.test(x.tagName.toUpperCase()) || x.isContentEditable || x.hasAttribute('data-dmtr-out') || x.getAttribute('translate') === 'no' || /\bnotranslate\b/.test(x.className || '')) return true;
    }
    return false;
  }
  function worth(t) {
    if (t.length < 2 || t.length > 3000) return false;
    if (!/[A-Za-z\u00c0-\u024f\u0400-\u04ff\u0e00-\u0e7f\u0600-\u06ff]/.test(t)) return false; // 没有外文字母（数字、符号、中文）
    var cjk = (t.match(CJK) || []).length;
    if (cjk / t.length > 0.3) return false; // 已经是中文（或日文、韩文为主的不在这里判断，交给翻译服务）
    if (/^(https?:\/\/|www\.)\S+$/.test(t)) return false;
    return true;
  }
  var seq = window.__dmtrSeq || 0;
  // 不用翻的段落记在这里（不往网页上写记号：Instagram、TikTok 这种网页一被改动就会重画，视频会一闪一闪）
  var skipped = window.__dmtrSkip || (window.__dmtrSkip = new WeakSet());
  function collect(max) {
    window.__dmtrOn = true;
    max = max || 30;
    var out = [];
    var h = innerHeight || 800;
    var all = document.body ? document.body.getElementsByTagName('*').length : 0;
    // 网页没变、也没滑动：不用再找（每 1.5 秒找一次，大网页上全找一遍很费劲，会让视频卡顿、闪）
    var sig = all + ':' + Math.round(scrollY) + ':' + Math.round(scrollX);
    if (sig === window.__dmtrSig) return out;
    // 视频上盖着的字（Instagram、TikTok 视频上的说明、按钮）不翻：翻了会挡住视频，视频那块也会跟着重画
    var vids = [];
    var vs = document.getElementsByTagName('video');
    for (var k = 0; k < vs.length; k++) { var vr = vs[k].getBoundingClientRect(); if (vr.width > 80 && vr.height > 80) vids.push(vr); }
    var els = document.body ? document.body.querySelectorAll(BLOCK) : [];
    var more = false;
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      if (skipped.has(e) || e.hasAttribute('data-dmtr')) continue;
      var r = e.getBoundingClientRect();
      if (!r.width || !r.height) continue; // 看不见的
      if (r.top > h * 2.5 || r.bottom < -h) continue; // 离屏幕太远的等滑到附近再翻
      var t = own(e);
      if (!worth(t)) { if (t.length >= 2) skipped.add(e); continue; }
      if (!isBlock(e)) continue;
      var cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2, onVid = false;
      for (var j = 0; j < vids.length; j++) if (cx > vids[j].left && cx < vids[j].right && cy > vids[j].top && cy < vids[j].bottom) { onVid = true; break; }
      if (onVid || skipEl(e)) { skipped.add(e); continue; }
      if (out.length >= max) { more = true; break; }
      seq++;
      e.setAttribute('data-dmtr', 'wait');
      e.setAttribute('data-dmtr-id', String(seq));
      out.push({ id: seq, text: t });
    }
    window.__dmtrSeq = seq;
    // 这次都找完了才记下“网页样子”，还有没找完的下次接着找
    window.__dmtrSig = more || out.length ? '' : sig;
    return out;
  }
  function put(list) {
    (list || []).forEach(function (x) {
      var e = document.querySelector('[data-dmtr-id="' + x.id + '"]');
      if (!e) return;
      e.setAttribute('data-dmtr', 'done');
      var t = (x.text || '').trim();
      if (!t || t === own(e)) return;
      var o = document.createElement(/^(LI|TD|TH|DD|DT|P|H\d|BLOCKQUOTE|DIV|SECTION|ARTICLE)$/.test(e.tagName) ? 'div' : 'span');
      o.setAttribute('data-dmtr-out', '');
      o.setAttribute('translate', 'no');
      o.textContent = t;
      o.style.cssText = 'display:block;margin:2px 0 4px;color:#3c6e47;font-size:0.95em;line-height:1.5;font-weight:normal;font-style:normal;text-decoration:none;opacity:.95;white-space:normal;';
      e.appendChild(o);
    });
  }
  function fail(ids) {
    (ids || []).forEach(function (id) {
      var e = document.querySelector('[data-dmtr-id="' + id + '"]');
      if (e) { e.removeAttribute('data-dmtr'); e.removeAttribute('data-dmtr-id'); }
      window.__dmtrSig = '';
    });
  }
  function clear() {
    window.__dmtrOn = false;
    window.__dmtrSig = '';
    window.__dmtrSkip = new WeakSet();
    document.querySelectorAll('[data-dmtr-out]').forEach(function (o) { o.remove(); });
    document.querySelectorAll('[data-dmtr]').forEach(function (e) { e.removeAttribute('data-dmtr'); e.removeAttribute('data-dmtr-id'); });
    return true;
  }
  return { collect: collect, put: put, fail: fail, clear: clear };
}
if (typeof module !== 'undefined' && module.exports) module.exports = { dmTrans: dmTrans };
