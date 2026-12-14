/* 扩展界面的语言：跟着 DM 里选的语言（DM 告诉扩展后记在 storage 里）；没有就跟着浏览器语言 */
(function () {
  'use strict';
  var I = self.DMI18N, L = self.DM_LOCALES || {};
  var ready = new Promise(function (resolve) {
    function done(setting) {
      var ui = '';
      try { ui = chrome.i18n.getUILanguage(); } catch (_) { /* */ }
      var lang = I.pick(setting || 'auto', ui || (self.navigator && navigator.language));
      resolve({ lang: lang, t: lang !== 'zh' && L[lang] ? I.make(L[lang]) : function (s) { return s; } });
    }
    try { chrome.storage.local.get('dmLang', function (o) { done(o && o.dmLang); }); } catch (_) { done(''); }
  });
  ready.then(function (r) { self.dmI18n.t = r.t; });
  self.dmI18n = {
    ready: ready,
    t: function (s) { return s; }, // 语言读出来之前先原样返回
    /** 翻译一个页面或一个 shadow root，之后新出现的文字也翻译 */
    dom: function (root) {
      return ready.then(function (r) {
        if (r.lang === 'zh') return r;
        if (root.documentElement) root.documentElement.lang = r.lang;
        I.translateDom(root, r.t);
        return r;
      });
    },
  };
})();
// 扩展自己的页面（弹出窗口、启动页）整页翻译；网页里的内容脚本只翻译自己的按钮，不动网页
if (self.document && self.location && self.location.protocol === 'chrome-extension:') self.dmI18n.dom(document);
