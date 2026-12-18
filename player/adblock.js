'use strict';
// DM-player 浏览器的广告拦截：和安卓版 DM 浏览器用同一套规则（android/src/com/dm/core/AdBlock.java）
const HOSTS = new Set([
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'adservice.google.com', 'adservice.google.com.hk', 'googletagservices.com', 'pagead2.googlesyndication.com', 'imasdk.googleapis.com', 'google-analytics.com', 'googletagmanager.com', 'amazon-adsystem.com', 'adnxs.com', 'adsrvr.org', 'criteo.com', 'criteo.net', 'taboola.com', 'outbrain.com', 'pubmatic.com', 'rubiconproject.com', 'openx.net', 'casalemedia.com', 'smartadserver.com', 'moatads.com', 'scorecardresearch.com', 'quantserve.com', 'adform.net', 'yieldmo.com', 'sharethrough.com', '33across.com', 'media.net', 'zedo.com', 'exoclick.com', 'popads.net', 'popcash.net', 'propellerads.com', 'adsterra.com', 'juicyads.com', 'trafficjunky.net', 'hilltopads.net', 'mgid.com', 'revcontent.com', 'adcolony.com', 'applovin.com', 'unityads.unity3d.com', 'inmobi.com', 'mopub.com', 'chartboost.com', 'vungle.com', 'ironsrc.com', 'app-measurement.com', 'facebook.net', 'ads-twitter.com', 'ads.linkedin.com', 'analytics.tiktok.com', 'pos.baidu.com', 'cpro.baidu.com', 'cpro.baidustatic.com', 'dup.baidustatic.com', 'eclick.baidu.com', 'hm.baidu.com', 'union.baidu.com', 'mobads.baidu.com', 'mobads-logs.baidu.com', 'als.baidu.com', 'nsclick.baidu.com', 'feed.baidu.com', 'gdt.qq.com', 'e.qq.com', 'pgdt.gtimg.cn', 'qzs.gdtimg.com', 'adsmind.gdtimg.com', 'mi.gdt.qq.com', 'l.qq.com', 'pingjs.qq.com', 'tanx.com', 'alimama.com', 'mmstat.com', 'atanx.alicdn.com', 'afp.alicdn.com', 'ad.alimama.com', 'pangolin-sdk-toutiao.com', 'pangle.io', 'ad.oceanengine.com', 'ad.toutiao.com', 'adx.toutiao.com', 'log.snssdk.com', 'cnzz.com', 'umeng.com', 'umeng.co', '51.la', 'linezing.com', 'irs01.com', 'irs01.net', 'miaozhen.com', 'admaster.com.cn', 'allyes.com', 'mediav.com', 'adsame.com', 'adwo.com', 'adview.cn', 'adkmob.com', 'ipinyou.com', 'vamaker.com', 'kejet.net', 'adchina.com', 'lianmeng.360.cn', 'e.360.cn', 's.360.cn', 'stat.360.cn', 'ad.360.cn', 'ads.youku.com', 'atm.youku.com', 'ad.api.3g.youku.com', 'iqiyiad.com', 'cupid.iqiyi.com', 't7z.cupid.iqiyi.com', 'mmgg.cc', 'ad.sina.com.cn', 'sax.sina.com.cn', 'adm.sina.cn', 'beacon.sina.com.cn', 'ad.163.com', 'g.163.com', 'analytics.163.com', 'admin6.com', 'ad.xiaomi.com', 'api.ad.xiaomi.com', 'ads.oppomobile.com', 'adsfs.oppomobile.com', 'adx.ads.vivo.com.cn', 'ads.huawei.com', 'cpm.cm.kankan.com', 'union.youdao.com', 'ads.zhihu.com', 'sdkapi.douyucdn.cn']);
const PATH = /(\/|[._-])(ads?|adv|advert(ise(ment)?)?|banner(s|ad)?|popunder|popads?|adserver|adsense|adframe|adview|adx|ad_?(click|show|img|js|iframe|code|slot|unit|log))(\/|[._?=-]|\.js|$)/i;
const MEDIA = /^[^?#]*\.(m3u8|mp4|m4v|webm|flv|ts|m4s|mp3|m4a|aac|key)([?#].*)?$/i;

// 隐藏网页里常见广告位的样式
const CSS = ".adsbygoogle,ins.adsbygoogle,[id^='div-gpt-ad'],[id^='google_ads'],[id*='-ad-'],[id^='ad_'],[id^='ad-'],[id$='-ad'],[id$='_ad'],[class^='ad-'],[class^='ad_'],[class*=' ad-'],[class*=' ad_'],[class*='-ad-'],[class$='-ad'],[class*='advert'],[id*='advert'],[class*='adsbox'],[class*='ad-banner'],[class*='banner-ad'],[class*='ad-container'],[class*='popup-ad'],[class*='float-ad'],[class*='floatad'],[id*='floatad'],[class*='gg-box'],[class*='guanggao'],[id*='guanggao'],iframe[src*='googlesyndication'],iframe[src*='doubleclick'],iframe[src*='/ads/'],iframe[id*='google_ads'],a[href*='doubleclick.net'],a[href*='googleadservices'],[data-ad],[data-ad-slot],[data-adunit]{display:none!important;visibility:hidden!important;height:0!important;min-height:0!important}"
  // 视频播放器不能藏：YouTube 放广告时播放器的名字里带“ad-showing”，会被上面按“ad-”找的规则误藏，视频就不显示了（和安卓 DM 一样）
  + "#movie_player,.html5-video-player,ytd-player#ytd-player,#player-container-outer,#player-container,#player-container-inner,#player-container-id,.player-container,[class*='video-player'],[class*='VideoPlayer']{display:revert!important;visibility:visible!important;height:revert!important;min-height:revert!important}";

function base(h) {
  const p = h.split('.');
  if (p.length <= 2) return h;
  const last2 = p[p.length - 2] + '.' + p[p.length - 1];
  if (/^(com|net|org|gov|edu|co|ac)$/.test(p[p.length - 2]) && p.length >= 3) return p[p.length - 3] + '.' + last2;
  return last2;
}

/** 这个请求是不是广告。pageHost：当前网页的域名 */
function isAd(url, pageHost) {
  if (!url || !/^https?:/i.test(url) || MEDIA.test(url)) return false;
  let u;
  try { u = new URL(url); } catch (_) { return false; }
  const host = u.hostname.toLowerCase();
  const page = (pageHost || '').toLowerCase();
  if (page && (page === host || page.endsWith('.' + host))) return false;
  for (let h = host; h.includes('.'); h = h.slice(h.indexOf('.') + 1)) if (HOSTS.has(h)) return true;
  if (/^(ad|ads|adx|adserver|adservice|adsystem|pagead\d*|ads\d*|ad\d+)\..+/.test(host)) return true;
  const thirdParty = !page || base(host) !== base(page);
  return thirdParty && PATH.test(u.pathname);
}

// 网页里浮在页面上的“下载 APP / 打开 APP / 安装客户端”推广：CSS 选不到（类名随机），按内容找出来隐藏
const CLEAN_JS = `(() => {
  if (window.__dmClean) return; window.__dmClean = 1;
  const RX = /(下载|打开|安装|前往|启动|去)\\s*(APP|App|app|客户端|应用)|APP\\s*(内|里|中)?\\s*(打开|观看|播放|看)|(下载|安装)\\s*(.{0,6})(APP|App|客户端)|立即下载|扫码下载|免费下载/;
  const isFloat = (el) => { const p = getComputedStyle(el).position; return p === 'fixed' || p === 'sticky'; };
  const hide = (el) => { el.style.setProperty('display', 'none', 'important'); el.dataset.dmHidden = '1'; };
  function scan() {
    for (const el of document.querySelectorAll('body *')) {
      if (el.dataset.dmHidden || el.tagName === 'VIDEO' || el.tagName === 'HTML' || el.tagName === 'BODY') continue;
      if (!isFloat(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const big = r.width * r.height > innerWidth * innerHeight * 0.6;
      const text = (el.innerText || '').trim();
      const apk = el.querySelector('a[href*=".apk"], a[href*="itms-apps"], a[href*="/app/download"], a[href*="download-app"]');
      const ad = (text.length < 80 && RX.test(text)) || (apk && text.length < 200) || (!text && el.querySelector('img') && /app|download|xiazai/i.test(el.outerHTML.slice(0, 2000)));
      if (ad && !el.querySelector('video')) { hide(el); if (big) document.documentElement.style.overflow = ''; }
    }
  }
  let t = 0;
  // 网页一直在变（翻译扩展一段段插译文时）也最多 1.5 秒查一次，在空闲时查：查一次要量整页元素，太频繁会让网页卡、一闪一闪
  const later = () => { if (!t) t = setTimeout(() => { t = 0; (window.requestIdleCallback || setTimeout)(scan); }, 1500); };
  scan();
  new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(scan, 1500); setTimeout(scan, 4000);
})();`;

module.exports = { isAd, CSS, CLEAN_JS };
