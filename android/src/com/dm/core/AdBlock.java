package com.dm.core;

import java.net.URI;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * DM 浏览器的广告拦截：按广告 / 跟踪网站的域名和常见的广告地址拦截网页里的请求，
 * 再用一段样式把网页里常见的广告位隐藏掉。网页本身、视频地址不会被拦。
 */
public final class AdBlock {
    private AdBlock() {}

    /** 广告、弹窗广告、跟踪统计的域名（含所有子域名） */
    private static final Set<String> HOSTS = new HashSet<>(Arrays.asList(
            // 国际广告联盟
            "doubleclick.net", "googlesyndication.com", "googleadservices.com", "adservice.google.com", "adservice.google.com.hk",
            "googletagservices.com", "pagead2.googlesyndication.com", "imasdk.googleapis.com", "google-analytics.com", "googletagmanager.com",
            "amazon-adsystem.com", "adnxs.com", "adsrvr.org", "criteo.com", "criteo.net", "taboola.com", "outbrain.com",
            "pubmatic.com", "rubiconproject.com", "openx.net", "casalemedia.com", "smartadserver.com", "moatads.com",
            "scorecardresearch.com", "quantserve.com", "adform.net", "yieldmo.com", "sharethrough.com", "33across.com",
            "media.net", "zedo.com", "exoclick.com", "popads.net", "popcash.net", "propellerads.com", "adsterra.com",
            "juicyads.com", "trafficjunky.net", "hilltopads.net", "mgid.com", "revcontent.com", "adcolony.com",
            "applovin.com", "unityads.unity3d.com", "inmobi.com", "mopub.com", "chartboost.com", "vungle.com", "ironsrc.com",
            "app-measurement.com", "facebook.net", "ads-twitter.com", "ads.linkedin.com", "analytics.tiktok.com",
            // 国内广告联盟、弹窗广告、统计
            "pos.baidu.com", "cpro.baidu.com", "cpro.baidustatic.com", "dup.baidustatic.com", "eclick.baidu.com", "hm.baidu.com",
            "union.baidu.com", "mobads.baidu.com", "mobads-logs.baidu.com", "als.baidu.com", "nsclick.baidu.com", "feed.baidu.com",
            "gdt.qq.com", "e.qq.com", "pgdt.gtimg.cn", "qzs.gdtimg.com", "adsmind.gdtimg.com", "mi.gdt.qq.com", "l.qq.com", "pingjs.qq.com",
            "tanx.com", "alimama.com", "mmstat.com", "atanx.alicdn.com", "afp.alicdn.com", "ad.alimama.com",
            "pangolin-sdk-toutiao.com", "pangle.io", "ad.oceanengine.com", "ad.toutiao.com", "adx.toutiao.com", "log.snssdk.com",
            "cnzz.com", "umeng.com", "umeng.co", "51.la", "linezing.com", "irs01.com", "irs01.net", "miaozhen.com", "admaster.com.cn",
            "allyes.com", "mediav.com", "adsame.com", "adwo.com", "adview.cn", "adkmob.com", "ipinyou.com", "vamaker.com",
            "kejet.net", "adchina.com", "lianmeng.360.cn", "e.360.cn", "s.360.cn", "stat.360.cn", "ad.360.cn",
            "ads.youku.com", "atm.youku.com", "ad.api.3g.youku.com", "iqiyiad.com", "cupid.iqiyi.com", "t7z.cupid.iqiyi.com",
            "mmgg.cc", "ad.sina.com.cn", "sax.sina.com.cn", "adm.sina.cn", "beacon.sina.com.cn", "ad.163.com", "g.163.com",
            "analytics.163.com", "admin6.com", "ad.xiaomi.com", "api.ad.xiaomi.com", "ads.oppomobile.com", "adsfs.oppomobile.com",
            "adx.ads.vivo.com.cn", "ads.huawei.com", "cpm.cm.kankan.com", "union.youdao.com", "ads.zhihu.com", "sdkapi.douyucdn.cn"
    ));

    /** 地址里常见的广告路径（只用于非视频地址） */
    private static final Pattern PATH = Pattern.compile(
            "(?i)(/|[._-])(ads?|adv|advert(ise(ment)?)?|banner(s|ad)?|popunder|popads?|adserver|adsense|adframe|adview|adx|ad_?(click|show|img|js|iframe|code|slot|unit|log))(/|[._?=-]|\\.js|$)");

    /** 网页本身和视频、音频不拦（避免把正常内容当成广告） */
    private static final Pattern MEDIA = Pattern.compile("(?i)^[^?#]*\\.(m3u8|mp4|m4v|webm|flv|ts|m4s|mp3|m4a|aac|key)([?#].*)?$");

    /** 隐藏网页里常见广告位的样式 */
    public static final String CSS =
            ".adsbygoogle,ins.adsbygoogle,[id^='div-gpt-ad'],[id^='google_ads'],[id*='-ad-'],[id^='ad_'],[id^='ad-'],[id$='-ad'],[id$='_ad'],"
            + "[class^='ad-'],[class^='ad_'],[class*=' ad-'],[class*=' ad_'],[class*='-ad-'],[class$='-ad'],"
            + "[class*='advert'],[id*='advert'],[class*='adsbox'],[class*='ad-banner'],[class*='banner-ad'],[class*='ad-container'],"
            + "[class*='popup-ad'],[class*='float-ad'],[class*='floatad'],[id*='floatad'],[class*='gg-box'],[class*='guanggao'],[id*='guanggao'],"
            + "iframe[src*='googlesyndication'],iframe[src*='doubleclick'],iframe[src*='/ads/'],iframe[id*='google_ads'],"
            + "a[href*='doubleclick.net'],a[href*='googleadservices'],[data-ad],[data-ad-slot],[data-adunit]"
            + "{display:none!important;visibility:hidden!important;height:0!important;min-height:0!important}"
            // 视频播放器不能藏：YouTube 放广告时播放器的名字里带“ad-showing”，会被上面按“ad-”找的规则误藏，视频就不显示了（和电脑 DM-player 一样）
            + "#movie_player,.html5-video-player,ytd-player#ytd-player,#player-container-outer,#player-container,#player-container-inner,#player-container-id,.player-container,[class*='video-player'],[class*='VideoPlayer']{display:revert!important;visibility:visible!important;height:revert!important;min-height:revert!important}";

    /** 注入网页的脚本：加上隐藏广告的样式，并持续清理后来插入的广告 iframe */
    public static final String JS = "(function(){if(window.__dmab)return;window.__dmab=1;"
            + "var s=document.createElement('style');s.id='__dmab';s.textContent=" + jsString(CSS) + ";(document.head||document.documentElement).appendChild(s);"
            + "})();";

    private static String jsString(String s) {
        return "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'";
    }

    /**
     * 这个请求是不是广告。
     * @param url 请求地址
     * @param pageHost 当前网页的域名：和网页同一个网站的请求只按路径判断得更保守
     */
    public static boolean isAd(String url, String pageHost) {
        if (url == null || !url.startsWith("http")) return false;
        if (MEDIA.matcher(url).matches()) return false;
        String host;
        String path;
        try {
            URI u = URI.create(url.replace(" ", "%20"));
            host = u.getHost();
            path = u.getRawPath() == null ? "" : u.getRawPath();
        } catch (Exception e) {
            return false;
        }
        if (host == null) return false;
        host = host.toLowerCase(Locale.ROOT);
        String page = pageHost == null ? "" : pageHost.toLowerCase(Locale.ROOT);
        // 正在看的网站本身就是这个域名（例如打开了 cnzz 的网页）：不拦
        if (!page.isEmpty() && (page.equals(host) || page.endsWith("." + host))) return false;
        for (String h = host; h.contains("."); h = h.substring(h.indexOf('.') + 1)) {
            if (HOSTS.contains(h)) return true;
        }
        // 广告子域名：ad.xxx.com、ads.xxx.com、adx.xxx.com、adserver.xxx.com
        if (host.matches("^(ad|ads|adx|adserver|adservice|adsystem|pagead\\d*|ads\\d*|ad\\d+)\\..+")) return true;
        // 第三方的广告路径
        boolean thirdParty = page.isEmpty() || !sameSite(host, page);
        return thirdParty && PATH.matcher(path).find();
    }

    /** 两个域名是不是同一个网站（比较主域名） */
    static boolean sameSite(String a, String b) {
        return base(a).equals(base(b));
    }

    private static String base(String h) {
        String[] p = h.split("\\.");
        if (p.length <= 2) return h;
        String last2 = p[p.length - 2] + "." + p[p.length - 1];
        // com.cn、net.cn、co.jp 这类：取最后三段
        if (p[p.length - 2].matches("com|net|org|gov|edu|co|ac") && p.length >= 3) return p[p.length - 3] + "." + last2;
        return last2;
    }
}
