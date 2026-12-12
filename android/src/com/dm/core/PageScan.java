package com.dm.core;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 复制 / 分享来的是网页地址时：在网页源码里找视频地址（m3u8、mp4）和标题。 */
public final class PageScan {
    private PageScan() {}

    public static final class Result {
        public String title = "";
        public final List<String> videos = new ArrayList<>();
    }

    private static final Pattern QUOTED = Pattern.compile("[\"'(=]\\s*((?:https?:)?(?://)?[^\"'\\s<>()]*?\\.(?:m3u8|mp4)(?:\\?[^\"'\\s<>()]*)?)\\s*[\"')]", Pattern.CASE_INSENSITIVE);
    private static final Pattern BARE = Pattern.compile("https?://[^\"'\\s<>()\\\\]+?\\.(?:m3u8|mp4)(?:\\?[^\"'\\s<>()\\\\]*)?", Pattern.CASE_INSENSITIVE);

    public static Result scan(String url, Map<String, String> headers) throws Exception {
        HttpURLConnection c = Http.open(url, headers, null);
        String html;
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0 && out.size() < 4 * 1024 * 1024) out.write(buf, 0, n);
            html = new String(out.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            c.disconnect();
        }
        return parse(html, c.getURL().toString());
    }

    public static Result parse(String html, String base) {
        Result r = new Result();
        String text = html.replace("\\/", "/").replace("\\u002F", "/").replace("&amp;", "&");
        LinkedHashSet<String> m3u8 = new LinkedHashSet<>(), mp4 = new LinkedHashSet<>();
        Matcher m = QUOTED.matcher(text);
        while (m.find()) add(m.group(1), base, m3u8, mp4);
        m = BARE.matcher(text);
        while (m.find()) add(m.group(), base, m3u8, mp4);
        r.videos.addAll(m3u8); // 优先 m3u8（完整视频流），其次 mp4
        r.videos.addAll(mp4);
        r.title = title(html);
        return r;
    }

    private static void add(String raw, String base, LinkedHashSet<String> m3u8, LinkedHashSet<String> mp4) {
        String u = raw.trim();
        if (u.isEmpty() || u.startsWith("data:")) return;
        try {
            String abs = URI.create(base).resolve(u.replace(" ", "%20")).toString();
            if (!abs.startsWith("http")) return;
            String path = abs.replaceAll("[?#].*$", "").toLowerCase();
            if (path.endsWith(".m3u8")) m3u8.add(abs); else if (path.endsWith(".mp4")) mp4.add(abs);
        } catch (Exception ignored) { }
    }

    static String title(String html) {
        String t = "";
        Matcher m = Pattern.compile("<meta[^>]+property=[\"']og:title[\"'][^>]*content=[\"']([^\"']+)", Pattern.CASE_INSENSITIVE).matcher(html);
        if (m.find()) t = m.group(1);
        if (t.isEmpty()) {
            m = Pattern.compile("<title[^>]*>([\\s\\S]*?)</title>", Pattern.CASE_INSENSITIVE).matcher(html);
            if (m.find()) t = m.group(1);
        }
        t = t.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ").replaceAll("\\s+", " ").trim();
        // 去掉网站名后缀：“欲望公路 第2集 - 某某短剧网” → “欲望公路 第2集”
        String[] seps = {" - ", " | ", " _ ", "_", " – ", " — ", "｜"};
        for (String s : seps) {
            int i = t.lastIndexOf(s);
            if (i >= 2) { t = t.substring(0, i).trim(); break; }
        }
        return Util.sanitize(t).equals("download") ? "" : Util.sanitize(t);
    }

    /** 网页标题 + 集数：“欲望公路” + …/ep-2/ → “欲望公路 第2集” */
    public static String episodeTitle(String title, String pageUrl) {
        if (title == null || title.isEmpty()) return null;
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("(?i)(?:ep|episode|e|第)[-_]?(\\d{1,4})(?:集)?/?(?:[?#].*)?$").matcher(pageUrl.replaceAll("/+$", ""));
        if (m.find() && !title.matches(".*(第\\s*" + m.group(1) + "\\s*[集话話]|[Ee][Pp]?\\s*0*" + m.group(1) + "\\b).*")) {
            return title + " 第" + Integer.parseInt(m.group(1)) + "集";
        }
        return title;
    }

}
