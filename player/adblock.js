'use strict';
// DM-player 浏览器的广告拦截：和安卓版 DM 浏览器用同一套规则（android/src/com/dm/core/AdBlock.java）
const HOSTS = new Set([
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'adservice.google.com', 'adservice.google.com.hk', 'googletagservices.com', 'pagead2.googlesyndication.com', 'imasdk.googleapis.com', 'google-analytics.com', 'googletagmanager.com', 'amazon-adsystem.com', 'adnxs.com', 'adsrvr.org', 'criteo.com', 'criteo.net', 'taboola.com', 'outbrain.com', 'pubmatic.com', 'rubiconproject.com', 'openx.net', 'casalemedia.com', 'smartadserver.com', 'moatads.com', 'scorecardresearch.com', 'quantserve.com', 'adform.net', 'yieldmo.com', 'sharethrough.com', '33across.com', 'media.net', 'zedo.com', 'exoclick.com', 'popads.net', 'popcash.net', 'propellerads.com', 'adsterra.com', 'juicyads.com', 'trafficjunky.net', 'hilltopads.net', 'mgid.com', 'revcontent.com', 'adcolony.com', 'applovin.com', 'unityads.unity3d.com', 'inmobi.com', 'mopub.com', 'chartboost.com', 'vungle.com', 'ironsrc.com', 'app-measurement.com', 'facebook.net', 'ads-twitter.com', 'ads.linkedin.com', 'analytics.tiktok.com', 'pos.baidu.com', 'cpro.baidu.com', 'cpro.baidustatic.com', 'dup.baidustatic.com', 'eclick.baidu.com', 'hm.baidu.com', 'union.baidu.com', 'mobads.baidu.com', 'mobads-logs.baidu.com', 'als.baidu.com', 'nsclick.baidu.com', 'feed.baidu.com', 'gdt.qq.com', 'e.qq.com', 'pgdt.gtimg.cn', 'qzs.gdtimg.com', 'adsmind.gdtimg.com', 'mi.gdt.qq.com', 'l.qq.com', 'pingjs.qq.com', 'tanx.com', 'alimama.com', 'mmstat.com', 'atanx.alicdn.com', 'afp.alicdn.com', 'ad.alimama.com', 'pangolin-sdk-toutiao.com', 'pangle.io', 'ad.oceanengine.com', 'ad.toutiao.com', 'adx.toutiao.com', 'log.snssdk.com', 'cnzz.com', 'umeng.com', 'umeng.co', '51.la', 'linezing.com', 'irs01.com', 'irs01.net', 'miaozhen.com', 'admaster.com.cn', 'allyes.com', 'mediav.com', 'adsame.com', 'adwo.com', 'adview.cn', 'adkmob.com', 'ipinyou.com', 'vamaker.com', 'kejet.net', 'adchina.com', 'lianmeng.360.cn', 'e.360.cn', 's.360.cn', 'stat.360.cn', 'ad.360.cn', 'ads.youku.com', 'atm.youku.com', 'ad.api.3g.youku.com', 'iqiyiad.com', 'cupid.iqiyi.com', 't7z.cupid.iqiyi.com', 'mmgg.cc', 'ad.sina.com.cn', 'sax.sina.com.cn', 'adm.sina.cn', 'beacon.sina.com.cn', 'ad.163.com', 'g.163.com', 'analytics.163.com', 'admin6.com', 'ad.xiaomi.com', 'api.ad.xiaomi.com', 'ads.oppomobile.com', 'adsfs.oppomobile.com', 'adx.ads.vivo.com.cn', 'ads.huawei.com', 'cpm.cm.kankan.com', 'union.youdao.com', 'ads.zhihu.com', 'sdkapi.douyucdn.cn']);
const PATH = /(\/|[._-])(ads?|adv|advert(ise(ment)?)?|banner(s|ad)?|popunder|popads?|adserver|adsense|adframe|adview|adx|ad_?(click|show|img|js|iframe|code|slot|unit|log))(\/|[._?=-]|\.js|$)/i;
const MEDIA = /^[^?#]*\.(m3u8|mp4|m4v|webm|flv|ts|m4s|mp3|m4a|aac|key)([?#].*)?$/i;

// 隐藏网页里常见广告位的样式
const CSS = ".adsbygoogle,ins.adsbygoogle,[id^='div-gpt-ad'],[id^='google_ads'],[id*='-ad-'],[id^='ad_'],[id^='ad-'],[id$='-ad'],[id$='_ad'],[class^='ad-'],[class^='ad_'],[class*=' ad-'],[class*=' ad_'],[class*='-ad-'],[class$='-ad'],[class*='advert'],[id*='advert'],[class*='adsbox'],[class*='ad-banner'],[class*='banner-ad'],[class*='ad-container'],[class*='popup-ad'],[class*='float-ad'],[class*='floatad'],[id*='floatad'],[class*='gg-box'],[class*='guanggao'],[id*='guanggao'],iframe[src*='googlesyndication'],iframe[src*='doubleclick'],iframe[src*='/ads/'],iframe[id*='google_ads'],a[href*='doubleclick.net'],a[href*='googleadservices'],[data-ad],[data-ad-slot],[data-adunit]{display:none!important;visibility:hidden!important;height:0!important;min-height:0!important}";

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

module.exports = { isAd, CSS };
