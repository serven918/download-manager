package com.dm.core;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 从分享文字里找出链接，判断是哪个平台 */
public final class Links {
    private Links() {}

    public static final String[][] PLATFORMS = {
            {"douyin", "抖音"}, {"tiktok", "TikTok"}, {"xiaohongshu", "小红书"}, {"bilibili", "B站"}, {"youtube", "YouTube"}, {"instagram", "Instagram"},
    };

    public static String name(String platform) {
        for (String[] p : PLATFORMS) if (p[0].equals(platform)) return p[1];
        return platform;
    }

    private static final Pattern URL = Pattern.compile("https?://[\\w\\-.~:/?#\\[\\]@!$&'()*+,;=%]+", Pattern.CASE_INSENSITIVE);
    // 分享文字里不带 http 的短链接，例如 “b23.tv/abc” “v.douyin.com/xyz”
    private static final Pattern BARE = Pattern.compile("(?<![\\w.])((?:v\\.douyin\\.com|b23\\.tv|xhslink\\.com|vm\\.tiktok\\.com|vt\\.tiktok\\.com|youtu\\.be|(?:www\\.|m\\.)?(?:youtube|bilibili|douyin|tiktok|instagram|xiaohongshu|rednote)\\.com)/[\\w\\-.~/?#@!$&'()*+,;=%]+)", Pattern.CASE_INSENSITIVE);

    /** 找出文字里第一个支持的平台链接（找不到支持的平台时返回第一个链接，找不到链接返回 null） */
    public static String find(String text) {
        if (text == null) return null;
        String first = null;
        Matcher m = URL.matcher(text);
        while (m.find()) {
            String u = trim(m.group());
            if (first == null) first = u;
            if (platform(u) != null) return u;
        }
        Matcher b = BARE.matcher(text);
        while (b.find()) {
            String u = "https://" + trim(b.group(1));
            if (platform(u) != null) return u;
        }
        return first;
    }

    /** 去掉粘在链接后面的标点（分享文字常见：链接后面紧跟中文或括号） */
    private static String trim(String u) {
        u = u.replaceAll("[)\\]，。！？、；：”’》】,.;:!?'\"]+$", "");
        return u;
    }

    public static String platform(String url) {
        String h;
        try { h = new java.net.URL(url).getHost().toLowerCase(Locale.ROOT); } catch (Exception e) { return null; }
        if (h.endsWith("douyin.com") || h.endsWith("iesdouyin.com")) return "douyin";
        if (h.endsWith("tiktok.com")) return "tiktok";
        if (h.endsWith("xiaohongshu.com") || h.endsWith("xhslink.com") || h.endsWith("rednote.com")) return "xiaohongshu"; // rednote.com 是小红书的国际版域名
        if (h.endsWith("bilibili.com") || h.equals("b23.tv") || h.endsWith(".b23.tv")) return "bilibili";
        if (h.endsWith("youtube.com") || h.equals("youtu.be") || h.endsWith("youtube-nocookie.com")) return "youtube";
        if (h.endsWith("instagram.com") || h.equals("instagr.am")) return "instagram";
        return null;
    }

    public static String group(String re, String s, int g) {
        Matcher m = Pattern.compile(re).matcher(s);
        return m.find() ? m.group(g) : null;
    }

    public static String group(String re, String s) { return group(re, s, 1); }
}
