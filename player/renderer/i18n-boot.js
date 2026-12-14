/* 页面一打开就按设置的语言翻译（中文是原文，不用翻译） */
(function () {
  'use strict';
  try {
    var r = window.dmp && window.dmp.i18n ? window.dmp.i18n() : null;
    var lang = (r && r.lang) || 'zh';
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
    if (lang === 'zh' || !r.dict) { window.__t = function (s) { return s; }; return; }
    var t = window.DMI18N.make(r.dict);
    window.__t = t;
    window.DMI18N.translateDom(document, t);
    var a = window.alert, c = window.confirm, p = window.prompt;
    window.alert = function (m) { return a.call(window, t(m)); };
    window.confirm = function (m) { return c.call(window, t(m)); };
    window.prompt = function (m, d) { return p.call(window, t(m), d); };
  } catch (e) { /* 翻译出错就显示中文 */ }
})();
