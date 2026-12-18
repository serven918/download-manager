package com.dm.core;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 双语翻译用的翻译服务：先用谷歌翻译，连不上就换微软翻译（和电脑 DM-player 的 player/translate.js 一样）。
 * 只有你在网页里打开“双语翻译”时才会把网页上的文字发给翻译服务。
 */
public final class Translate {
    private Translate() {}

    public static volatile String googleUrl = "https://translate.googleapis.com/translate_a/single";
    public static volatile String msAuthUrl = "https://edge.microsoft.com/translate/auth";
    public static volatile String msUrl = "https://api-edge.cognitive.microsofttranslator.com/translate";

    private static volatile String engine = "google";
    private static volatile String msToken;
    private static volatile long msTokenAt;

    static String read(HttpURLConnection c) throws Exception {
        int code = c.getResponseCode();
        if (code < 200 || code >= 300) { c.disconnect(); throw new Exception("HTTP " + code); }
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) bo.write(buf, 0, n);
            return bo.toString("UTF-8");
        }
    }

    static HttpURLConnection open(String u) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(15000);
        c.setRequestProperty("User-Agent", "Mozilla/5.0");
        return c;
    }

    static String google(String text, String to) throws Exception {
        String u = googleUrl + "?client=gtx&sl=auto&tl=" + URLEncoder.encode(to, "UTF-8") + "&dt=t&q=" + URLEncoder.encode(text, "UTF-8");
        JSONArray j = new JSONArray(read(open(u)));
        JSONArray parts = j.optJSONArray(0);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; parts != null && i < parts.length(); i++) {
            JSONArray p = parts.optJSONArray(i);
            if (p != null && !p.isNull(0)) sb.append(p.optString(0));
        }
        return sb.toString();
    }

    static String msTok() throws Exception {
        if (msToken != null && System.currentTimeMillis() - msTokenAt < 8 * 60 * 1000) return msToken;
        msToken = read(open(msAuthUrl)).trim();
        msTokenAt = System.currentTimeMillis();
        return msToken;
    }

    static List<String> microsoft(List<String> texts, String to) throws Exception {
        HttpURLConnection c = open(msUrl + "?api-version=3.0&to=" + ("zh-CN".equals(to) ? "zh-Hans" : to));
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        c.setRequestProperty("Authorization", "Bearer " + msTok());
        JSONArray body = new JSONArray();
        for (String t : texts) body.put(new JSONObject().put("Text", t));
        try (OutputStream o = c.getOutputStream()) { o.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
        if (c.getResponseCode() == 401) { msToken = null; c.disconnect(); throw new Exception("HTTP 401"); }
        JSONArray j = new JSONArray(read(c));
        List<String> out = new ArrayList<>();
        for (int i = 0; i < j.length(); i++) {
            JSONObject x = j.optJSONObject(i);
            JSONArray tr = x != null ? x.optJSONArray("translations") : null;
            out.add(tr != null && tr.length() > 0 ? tr.optJSONObject(0).optString("text") : "");
        }
        return out;
    }

    /** 翻译一批段落，返回同样多的译文（没翻成的是 null）。会联网，不要在界面线程里调用 */
    public static String[] translate(List<String> in, String to) {
        final String[] texts = new String[in.size()];
        for (int i = 0; i < texts.length; i++) { String t = in.get(i); texts[i] = t.length() > 3000 ? t.substring(0, 3000) : t; }
        final String[] out = new String[texts.length];
        if (texts.length == 0) return out;
        if ("google".equals(engine)) {
            final AtomicInteger next = new AtomicInteger(), fails = new AtomicInteger();
            List<Thread> ths = new ArrayList<>();
            for (int w = 0; w < Math.min(4, texts.length); w++) {
                Thread th = new Thread(() -> {
                    for (int k; (k = next.getAndIncrement()) < texts.length; ) {
                        try { out[k] = google(texts[k], to); } catch (Exception e) { fails.incrementAndGet(); }
                    }
                }, "DM-翻译");
                th.start();
                ths.add(th);
            }
            for (Thread th : ths) { try { th.join(); } catch (InterruptedException ignored) { /* */ } }
            if (fails.get() < texts.length) return out;
            engine = "microsoft"; // 谷歌连不上：以后都用微软
        }
        boolean any = false;
        for (int k = 0; k < texts.length; k += 50) {
            int e = Math.min(texts.length, k + 50);
            try {
                List<String> r = microsoft(Arrays.asList(texts).subList(k, e), to);
                for (int i = k; i < e && i - k < r.size(); i++) { out[i] = r.get(i - k); any = true; }
            } catch (Exception ignored) { /* 这一批没翻成 */ }
        }
        if (!any) engine = "google"; // 两个都不行：下次再从谷歌试
        return out;
    }

    public static String engine() { return engine; }
}
