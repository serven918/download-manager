package com.dm.core;

import java.net.URLDecoder;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 网页想打开其他 App 的链接（baiduboxlite://…、weixin://…、intent://…）：解析出是哪个 App、打开后要去的网址，
 * 让提示框说清楚“要打开什么”，而不是只给一长串看不懂的链接。
 */
public final class AppLink {
    private AppLink() { }

    /** 常见 App 的链接开头 → App 名字 */
    private static final Map<String, String> APPS = new LinkedHashMap<>();
    static {
        String[][] a = {
                {"baiduboxlite", "百度极速版"}, {"baiduboxapp", "百度"}, {"bdapp", "百度"}, {"baiduhaokan", "好看视频"},
                {"weixin", "微信"}, {"wechat", "微信"}, {"mqq", "QQ"}, {"mqqapi", "QQ"}, {"mqqopensdkapi", "QQ"},
                {"alipays", "支付宝"}, {"alipay", "支付宝"}, {"taobao", "淘宝"}, {"tbopen", "淘宝"}, {"tmall", "天猫"},
                {"openapp.jdmobile", "京东"}, {"pinduoduo", "拼多多"}, {"snssdk1128", "抖音"}, {"aweme", "抖音"},
                {"snssdk143", "今日头条"}, {"kwai", "快手"}, {"ksnebula", "快手极速版"}, {"bilibili", "哔哩哔哩"},
                {"zhihu", "知乎"}, {"sinaweibo", "微博"}, {"weibo", "微博"}, {"xhsdiscover", "小红书"},
                {"youku", "优酷"}, {"tenvideo", "腾讯视频"}, {"iqiyi", "爱奇艺"}, {"hippo", "河马剧场"}, {"hema", "河马剧场"},
                {"dianping", "大众点评"}, {"imeituan", "美团"}, {"meituanwaimai", "美团外卖"}, {"eleme", "饿了么"},
                {"kakaotalk", "KakaoTalk"}, {"kakao", "Kakao"}, {"naversearchapp", "NAVER"}, {"navercafe", "NAVER 카페"},
                {"instagram", "Instagram"}, {"fb", "Facebook"}, {"twitter", "X（Twitter）"}, {"tg", "Telegram"},
                {"line", "LINE"}, {"whatsapp", "WhatsApp"}, {"market", "应用商店"}, {"samsungapps", "Galaxy Store"},
                {"tel", "电话"}, {"sms", "短信"}, {"smsto", "短信"}, {"mailto", "邮件"}, {"geo", "地图"},
        };
        for (String[] x : a) APPS.put(x[0], x[1]);
    }

    /** 解析结果 */
    public static final class Info {
        /** 链接开头（例如 baiduboxlite） */
        public String scheme = "";
        /** 认得的 App 名字，认不出来是 null */
        public String app;
        /** intent:// 链接里写的应用包名 */
        public String pkg;
        /** 打开后要去的网址（链接里带着的话），没有是 null */
        public String webUrl;
        /** 链接里带着的搜索词（例如百度的 word=…） */
        public String query;
    }

    public static Info parse(String link) {
        Info r = new Info();
        if (link == null) return r;
        int c = link.indexOf(':');
        if (c <= 0) return r;
        r.scheme = link.substring(0, c).toLowerCase();
        if ("intent".equals(r.scheme)) {
            Matcher p = Pattern.compile(";package=([^;]+)").matcher(link);
            if (p.find()) r.pkg = p.group(1);
            Matcher s = Pattern.compile(";scheme=([^;]+)").matcher(link);
            if (s.find()) r.app = APPS.get(s.group(1).toLowerCase());
            Matcher fb = Pattern.compile(";S\\.browser_fallback_url=([^;]+)").matcher(link);
            if (fb.find()) r.webUrl = decode(fb.group(1));
        } else {
            r.app = APPS.get(r.scheme);
        }
        if (r.webUrl == null) r.webUrl = findWebUrl(link, 0);
        if (r.webUrl != null) {
            Matcher q = Pattern.compile("[?&](?:word|wd|q|query|keyword|kw)=([^&#]+)").matcher(r.webUrl);
            if (q.find()) { String w = decode(q.group(1)); if (!w.trim().isEmpty()) r.query = w.trim(); }
        }
        return r;
    }

    /** 链接里的参数值有 http 网址的，取第一个（会解码一两层） */
    private static String findWebUrl(String link, int depth) {
        if (depth > 3) return null;
        Matcher m = Pattern.compile("[?&;]([\\w.]+)=([^&;#]+)").matcher(link);
        while (m.find()) {
            String v = decode(m.group(2));
            if (v.matches("(?i)^https?://.+")) return v.length() > 4000 ? v.substring(0, 4000) : v;
            if (v.contains("http%3A") || v.contains("https%3A") || v.contains("http://") || v.contains("https://")) {
                String deeper = findWebUrl(v, depth + 1);
                if (deeper != null) return deeper;
            }
        }
        return null;
    }

    private static String decode(String s) {
        try { return URLDecoder.decode(s.replace("+", "%2B"), "UTF-8"); } catch (Exception e) { return s; }
    }

    /** 网址太长时只留前面（主机名 + 一截路径），提示框里看得清 */
    public static String shortUrl(String u) {
        if (u == null) return "";
        String s = u.replaceFirst("(?i)^https?://", "");
        int q = s.indexOf('?');
        String host = s.indexOf('/') > 0 ? s.substring(0, s.indexOf('/')) : (q > 0 ? s.substring(0, q) : s);
        String rest = s.substring(host.length());
        if (rest.length() > 40) rest = rest.substring(0, 40) + "…";
        return host + rest;
    }
}
