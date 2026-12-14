package com.dm.core;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 读书签文件：
 * 1. Chrome / Edge / Firefox “导出书签”得到的 .html 文件（所有浏览器通用的格式）；
 * 2. Chrome 自己存书签的 “Bookmarks” 文件（JSON）。
 * 手机上的 Chrome 不能导出书签，也不让别的软件读；它的书签会同步到电脑上的 Chrome，在电脑上导出即可。
 */
public final class BookmarkImport {
    private BookmarkImport() { }

    private static final Pattern A = Pattern.compile("(?is)<a\\s[^>]*?href\\s*=\\s*(\"([^\"]*)\"|'([^']*)'|([^\\s>]+))[^>]*>(.*?)</a>");

    /** 返回 [名字, 网址] 列表（只要 http / https 网址，同一网址只留一个） */
    public static List<String[]> parse(String text) {
        Map<String, String> out = new LinkedHashMap<>();
        String s = text == null ? "" : text.trim();
        if (s.startsWith("\uFEFF")) s = s.substring(1);
        if (s.startsWith("{")) {
            try { walk(Json.parse(s), out); } catch (Exception ignored) { /* 不是 Chrome 的书签文件 */ }
        } else {
            Matcher m = A.matcher(s);
            while (m.find()) {
                String url = m.group(2) != null ? m.group(2) : m.group(3) != null ? m.group(3) : m.group(4);
                add(out, unescape(url), unescape(m.group(5).replaceAll("(?s)<[^>]*>", "")));
            }
        }
        List<String[]> l = new ArrayList<>();
        for (Map.Entry<String, String> e : out.entrySet()) l.add(new String[]{e.getValue(), e.getKey()});
        return l;
    }

    private static void walk(Object o, Map<String, String> out) {
        if (o instanceof Map) {
            Map<?, ?> m = (Map<?, ?>) o;
            if ("url".equals(m.get("type")) && m.get("url") != null) add(out, String.valueOf(m.get("url")), m.get("name") == null ? "" : String.valueOf(m.get("name")));
            for (Object v : m.values()) if (v instanceof Map || v instanceof List) walk(v, out);
        } else if (o instanceof List) {
            for (Object v : (List<?>) o) walk(v, out);
        }
    }

    private static void add(Map<String, String> out, String url, String title) {
        if (url == null) return;
        url = url.trim();
        if (!url.matches("(?i)^https?://.+")) return; // javascript: 小书签、本地文件等不要
        if (out.containsKey(url)) return;
        title = title == null ? "" : title.replaceAll("\\s+", " ").trim();
        out.put(url, title.isEmpty() ? url : title);
    }

    private static String unescape(String s) {
        if (s == null) return null;
        return s.replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ").replace("&amp;", "&");
    }
}
