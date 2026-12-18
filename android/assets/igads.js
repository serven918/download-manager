// Instagram 往下刷时新加载的广告：在网页拿到数据之前就把广告那几条去掉，广告根本不会出现，
// 也就不会留下空白、不会让列表跳来跳去（往下刷一会出现白屏、视频一闪一闪的原因）。
// 只改 Instagram 自己读的帖子数据，不改网页、不拦请求。电脑 DM-player 和安卓 DM 浏览器用同一份（android/assets/igads.js 是它的副本）。
(function () {
  if (window.__dmIgAds) return;
  if (!/(^|\.)instagram\.com$/i.test(location.hostname) && !window.__dmIgAdTest) return; // __dmIgAdTest：自动测试用
  window.__dmIgAds = 1;
  window.__dmIgAdsRemoved = 0;
  var URL_RE = /graphql|\/api\/v1\/(feed|discover|clips)/i;

  /** 这一条是不是广告（Instagram 的广告帖子带 ad_id，或者有 ad 那一块） */
  function isAd(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    if (o.ad_id || o.is_ad === true) return true;
    if (o.ad && typeof o.ad === 'object' && (o.ad.ad_id || o.ad.tracking_token || o.ad.items)) return true;
    var n = o.node;
    if (n && typeof n === 'object') {
      if (n.ad_id || n.is_ad === true) return true;
      if (n.ad && typeof n.ad === 'object') return true;
      if (n.media && typeof n.media === 'object' && (n.media.ad_id || n.media.is_ad === true)) return true;
    }
    if (o.media && typeof o.media === 'object' && (o.media.ad_id || o.media.is_ad === true)) return true;
    return false;
  }
  /** 在数据里找列表，把广告那几条去掉；返回去掉了几条 */
  function clean(x, depth) {
    if (!x || typeof x !== 'object' || depth > 14) return 0;
    var n = 0;
    if (Array.isArray(x)) {
      for (var i = x.length - 1; i >= 0; i--) {
        if (isAd(x[i])) { x.splice(i, 1); n++; } else n += clean(x[i], depth + 1);
      }
      return n;
    }
    for (var k in x) if (Object.prototype.hasOwnProperty.call(x, k)) n += clean(x[k], depth + 1);
    return n;
  }
  /** 一段返回的文字：可能前面有 for (;;);，也可能一行一个 JSON */
  function cleanText(t) {
    if (typeof t !== 'string' || t.length < 20 || (t.indexOf('ad_id') < 0 && t.indexOf('"is_ad"') < 0 && t.indexOf('"ad"') < 0)) return t;
    var pre = '';
    var m = /^\s*for\s*\(;;\);/.exec(t);
    if (m) { pre = m[0]; t = t.slice(pre.length); }
    var lines = t.split('\n'), changed = false;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (!/^\s*[\[{]/.test(l)) continue;
      try {
        var o = JSON.parse(l);
        var n = clean(o, 0);
        if (n) { lines[i] = JSON.stringify(o); changed = true; window.__dmIgAdsRemoved += n; }
      } catch (e) { /* 不是 JSON 的不管 */ }
    }
    return changed ? pre + lines.join('\n') : pre + t;
  }
  window.__dmIgCleanText = cleanText; // 测试用

  // fetch
  var of = window.fetch;
  if (of) {
    window.fetch = function () {
      return of.apply(this, arguments).then(function (r) {
        try {
          if (!r || !URL_RE.test(r.url || '')) return r;
          return r.clone().text().then(function (t) {
            var s = cleanText(t);
            if (s === t) return r;
            return new Response(s, { status: r.status, statusText: r.statusText, headers: r.headers });
          }).catch(function () { return r; });
        } catch (e) { return r; }
      });
    };
  }
  // XMLHttpRequest
  var XP = window.XMLHttpRequest && XMLHttpRequest.prototype;
  if (XP) {
    var open = XP.open;
    XP.open = function (method, url) { try { this.__dmU = String(url || ''); } catch (e) { /* */ } return open.apply(this, arguments); };
    var dt = Object.getOwnPropertyDescriptor(XP, 'responseText');
    var dr = Object.getOwnPropertyDescriptor(XP, 'response');
    var get = function (xhr, raw) {
      if (xhr.readyState !== 4 || !URL_RE.test(xhr.__dmU || '') || typeof raw !== 'string') return raw;
      if (xhr.__dmRaw !== raw) { xhr.__dmRaw = raw; xhr.__dmOut = cleanText(raw); }
      return xhr.__dmOut;
    };
    if (dt && dt.get) Object.defineProperty(XP, 'responseText', { configurable: true, get: function () { return get(this, dt.get.call(this)); } });
    if (dr && dr.get) Object.defineProperty(XP, 'response', { configurable: true, get: function () { var v = dr.get.call(this); return (this.responseType === '' || this.responseType === 'text') ? get(this, v) : v; } });
  }
})();
