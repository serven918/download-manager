package com.dm.core;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 网页上检测到好几个视频地址时，帮用户看出哪个是正在看的视频：
 * 读每个 m3u8 看时长、画质；同一个视频的“总列表”和“某个画质”合成一项；
 * 和网页上正在播放的视频时长对得上的排第一并标“正在播放”；很短的标“可能是广告”。
 */
public final class MediaProbe {
    private MediaProbe() { }

    public static final class Info {
        public boolean ok;            // 读到了
        public boolean master;        // 总列表（里面有几种画质）
        public final List<String> variants = new ArrayList<>();
        public String resolution = ""; // 最清晰的画质，例如 1920x1080
        public double duration;       // 秒
        public int segs;
    }

    public static final class Item {
        public String url, referer;
        public Info info;
        public boolean playing;
        public String label() {
            StringBuilder b = new StringBuilder();
            if (playing) b.append("▶ 正在播放");
            if (info != null && info.ok) {
                String q = quality(info.resolution);
                if (!q.isEmpty()) { if (b.length() > 0) b.append(" · "); b.append(q); }
                if (info.master && info.variants.size() > 1) { if (b.length() > 0) b.append(" · "); b.append(info.variants.size()).append(" 种画质，自动选最清晰"); }
                if (info.duration > 0) { if (b.length() > 0) b.append(" · "); b.append("时长 ").append(time(info.duration)); }
                if (!playing && info.duration > 0 && info.duration < 60) { if (b.length() > 0) b.append(" · "); b.append("可能是广告"); }
            }
            return b.toString();
        }
    }

    static final Pattern RES = Pattern.compile("RESOLUTION=(\\d+)x(\\d+)");
    static final Pattern BW = Pattern.compile("BANDWIDTH=(\\d+)");

    /** 读一个地址（只读 m3u8，其他格式不读） */
    public static Info probe(String url, Map<String, String> headers) {
        Info in = new Info();
        if (!url.toLowerCase(Locale.ROOT).replaceAll("[?#].*$", "").endsWith(".m3u8")) return in;
        try {
            String text = fetch(url, headers);
            parse(in, text, url);
            // 总列表：再读一下最清晰的那个，拿到时长
            if (in.master && !in.variants.isEmpty()) {
                Info v = new Info();
                parse(v, fetch(in.variants.get(0), headers), in.variants.get(0));
                in.duration = v.duration;
                in.segs = v.segs;
            }
            in.ok = true;
        } catch (Exception ignored) { /* 读不到就不显示时长 */ }
        return in;
    }

    /** 解析 m3u8 文字（测试也用） */
    public static void parse(Info in, String text, String base) {
        String[] lines = text.split("\r?\n");
        long bestBw = -1;
        String pendingRes = null;
        long pendingBw = 0;
        boolean stream = false;
        List<long[]> order = new ArrayList<>();
        List<String> urls = new ArrayList<>();
        for (String raw : lines) {
            String line = raw.trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("#EXT-X-STREAM-INF")) {
                stream = true;
                Matcher m = RES.matcher(line);
                pendingRes = m.find() ? m.group(1) + "x" + m.group(2) : "";
                Matcher b = BW.matcher(line);
                pendingBw = b.find() ? Long.parseLong(b.group(1)) : 0;
                continue;
            }
            if (line.startsWith("#EXTINF:")) {
                try { in.duration += Double.parseDouble(line.substring(8).split(",")[0].trim()); } catch (Exception ignored) { /* */ }
                in.segs++;
                continue;
            }
            if (line.startsWith("#")) continue;
            if (stream) {
                String u = resolve(base, line);
                urls.add(u);
                order.add(new long[]{pendingBw, urls.size() - 1});
                if (pendingBw > bestBw) { bestBw = pendingBw; in.resolution = pendingRes == null ? "" : pendingRes; }
                stream = false;
            }
        }
        if (!urls.isEmpty()) {
            in.master = true;
            Collections.sort(order, (x, y) -> Long.compare(y[0], x[0]));
            for (long[] o : order) in.variants.add(urls.get((int) o[1]));
        }
    }

    /**
     * 排好顺序：同一个视频的“某个画质”如果总列表也在，就只留总列表；
     * 时长和网页上正在播放的视频对得上（差 3 秒以内）的排第一；然后按集数正序（第1集、第2集…），短于 1 分钟的（可能是广告）放最后。
     */
    public static List<Item> arrange(List<String[]> found, Map<String, Info> infos, double playingSeconds) {
        Set<String> inMaster = new HashSet<>();
        for (String[] f : found) {
            Info i = infos.get(f[0]);
            if (i != null && i.master) for (String v : i.variants) inMaster.add(strip(v));
        }
        List<Item> out = new ArrayList<>();
        for (String[] f : found) {
            if (inMaster.contains(strip(f[0]))) continue;
            Item it = new Item();
            it.url = f[0];
            it.referer = f.length > 1 ? f[1] : null;
            it.info = infos.get(f[0]);
            it.playing = playingSeconds > 0 && it.info != null && it.info.duration > 0 && Math.abs(it.info.duration - playingSeconds) <= 3;
            out.add(it);
        }
        // 正在播放的排第一；很短的（可能是广告）放最后；其余按集数从小到大，认不出集数的保持网页里出现的先后（正序）
        Collections.sort(out, (x, y) -> {
            if (x.playing != y.playing) return x.playing ? -1 : 1;
            boolean ax = isShort(x), ay = isShort(y);
            if (ax != ay) return ax ? 1 : -1;
            long ex = episode(x.url), ey = episode(y.url);
            if (ex >= 0 && ey >= 0 && ex != ey) return Long.compare(ex, ey);
            return 0;
        });
        // 只有一个“正在播放”才标（好几个都对得上就说明分不出来，不标）
        int n = 0;
        for (Item it : out) if (it.playing) n++;
        if (n > 1) for (Item it : out) it.playing = false;
        return out;
    }

    static boolean isShort(Item it) { return it.info != null && it.info.ok && it.info.duration > 0 && it.info.duration < 60; }

    private static final java.util.regex.Pattern EP = java.util.regex.Pattern.compile(
            "(?:第\\s*(\\d{1,4})\\s*[集话話期回])|(?:(?:^|[^a-z0-9])(?:ep|e)\\s*(\\d{1,4})(?![0-9]))|(?:^(\\d{1,4})(?:\\.[a-z0-9]{2,5})?$)",
            java.util.regex.Pattern.CASE_INSENSITIVE);

    /** 地址里的集数：“第12集.mp4”“EP03”“05.mp4” → 12、3、5；认不出返回 -1 */
    static long episode(String url) {
        String path = url.replaceAll("[?#].*$", "");
        String name = path.substring(path.lastIndexOf('/') + 1);
        try { name = java.net.URLDecoder.decode(name, "UTF-8"); } catch (Exception ignored) { /* 保持原样 */ }
        java.util.regex.Matcher m = EP.matcher(name);
        if (!m.find()) return -1;
        for (int g = 1; g <= 3; g++) if (m.group(g) != null) return Long.parseLong(m.group(g));
        return -1;
    }

    /** 1920x1080 → 1080p */
    public static String quality(String res) {
        if (res == null || !res.contains("x")) return "";
        try {
            String[] p = res.split("x");
            int w = Integer.parseInt(p[0]), h = Integer.parseInt(p[1]);
            return Math.min(w, h) + "p";
        } catch (Exception e) { return ""; }
    }

    public static String time(double s) {
        long t = Math.round(s);
        long h = t / 3600, m = t % 3600 / 60, sec = t % 60;
        return h > 0 ? String.format(Locale.ROOT, "%d:%02d:%02d", h, m, sec) : String.format(Locale.ROOT, "%d:%02d", m, sec);
    }

    static String strip(String u) { return u.replaceAll("#.*$", ""); }

    static String resolve(String base, String rel) {
        try { return new URL(new URL(base), rel).toString(); } catch (Exception e) { return rel; }
    }

    static String fetch(String url, Map<String, String> headers) throws Exception {
        HttpURLConnection c = Http.open(url, headers, null);
        c.setConnectTimeout(6000);
        c.setReadTimeout(6000);
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            for (int n; (n = in.read(buf)) > 0; ) {
                bo.write(buf, 0, n);
                if (bo.size() > 4 * 1024 * 1024) break; // 播放列表不会这么大
            }
            return new String(bo.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            c.disconnect();
        }
    }
}
