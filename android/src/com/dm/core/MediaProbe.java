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
        public boolean hasVideo, hasAudio; // mp4：有画面、有声音（Instagram 等画面和声音是分开的两个文件）
        public final List<String> segments = new ArrayList<>(); // 分片地址（总列表的话是最清晰那个画质的分片）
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
                if (info.hasAudio && !info.hasVideo) { if (b.length() > 0) b.append(" · "); b.append("只有声音"); }
                if (!playing && info.segs > 0 && info.duration > 0 && info.duration < 60) { if (b.length() > 0) b.append(" · "); b.append("可能是广告"); } // 视频流里很短的多半是广告
            }
            return b.toString();
        }
    }

    static final Pattern RES = Pattern.compile("RESOLUTION=(\\d+)x(\\d+)");
    static final Pattern BW = Pattern.compile("BANDWIDTH=(\\d+)");

    /** 读一个地址（只读 m3u8，其他格式不读） */
    public static Info probe(String url, Map<String, String> headers) {
        Info in = new Info();
        String path = url.toLowerCase(Locale.ROOT).replaceAll("[?#].*$", "");
        if (path.matches(".*\\.(mp4|m4v|m4a|mov)$")) { probeMp4(in, url, headers); return in; }
        if (!path.endsWith(".m3u8")) return in;
        try {
            String text = fetch(url, headers);
            parse(in, text, url);
            // 总列表：再读一下最清晰的那个，拿到时长
            if (in.master && !in.variants.isEmpty()) {
                Info v = new Info();
                parse(v, fetch(in.variants.get(0), headers), in.variants.get(0));
                in.duration = v.duration;
                in.segs = v.segs;
                in.segments.addAll(v.segments);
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
            if (!stream) in.segments.add(resolve(base, line));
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
     * 列表按检测到的先后排；时长和网页上正在播放的视频最接近（差 3 秒以内）的那一个标“正在播放”。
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
        // 按检测到的先后排，不挪位置；“正在播放”只标时长最接近的那一个（一样接近的标后检测到的）
        Item best = null;
        double bestD = 4;
        for (Item it : out) {
            if (!it.playing) continue;
            double d = Math.abs(it.info.duration - playingSeconds);
            // 一样接近时：有画面的优先（Instagram 的声音是单独一个文件，时长一样）
            boolean better = d < bestD - 0.05 || (Math.abs(d - bestD) <= 0.05 && (best == null || !best.info.hasVideo || it.info.hasVideo));
            if (better) { bestD = Math.min(bestD, d); best = it; }
        }
        for (Item it : out) it.playing = it == best;
        return out;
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

    /** 读 mp4 文件开头（最多 128KB）：时长、有没有画面 / 声音。Instagram 的视频是一段一段读的，开头就有这些信息 */
    static void probeMp4(Info in, String url, Map<String, String> headers) {
        HttpURLConnection c = null;
        try {
            c = Http.open(url, headers, "bytes=0-131071");
            c.setConnectTimeout(6000);
            c.setReadTimeout(6000);
            byte[] b;
            try (InputStream is = c.getInputStream()) {
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                for (int n; (n = is.read(buf)) > 0 && bo.size() < 131072; ) bo.write(buf, 0, n);
                b = bo.toByteArray();
            }
            Mp4 m = new Mp4();
            m.boxes(b, 0, b.length, 0);
            in.duration = m.duration();
            in.hasVideo = m.video;
            in.hasAudio = m.audio;
            in.ok = in.duration > 0 || m.video || m.audio;
        } catch (Exception ignored) { /* 读不到就不知道时长 */ } finally { if (c != null) c.disconnect(); }
    }

    /** 很简单的 mp4 解析：只认时长相关的盒子 */
    static final class Mp4 {
        long mvhdScale, mvhdDur, mehdDur, sidxScale, sidxSum;
        double trakMax;
        boolean video, audio;
        long tkScale;

        static long u32(byte[] b, int o) { return ((b[o] & 0xFFL) << 24) | ((b[o + 1] & 0xFFL) << 16) | ((b[o + 2] & 0xFFL) << 8) | (b[o + 3] & 0xFFL); }
        static long u64(byte[] b, int o) { return (u32(b, o) << 32) | u32(b, o + 4); }

        void boxes(byte[] b, int from, int to, int depth) {
            int o = from;
            while (o + 8 <= to && depth < 8) {
                long size = u32(b, o);
                String type = new String(b, o + 4, 4, StandardCharsets.ISO_8859_1);
                int hdr = 8;
                if (size == 1 && o + 16 <= to) { size = u64(b, o + 8); hdr = 16; }
                else if (size == 0) size = to - o;
                if (size < hdr) return;
                int end = (int) Math.min(to, o + size);
                int p = o + hdr;
                try {
                    switch (type) {
                        case "moov": case "trak": case "mdia": case "mvex": case "minf":
                            boxes(b, p, end, depth + 1);
                            break;
                        case "mvhd": {
                            int v = b[p] & 0xFF;
                            if (v == 1) { mvhdScale = u32(b, p + 20); mvhdDur = u64(b, p + 24); } else { mvhdScale = u32(b, p + 12); mvhdDur = u32(b, p + 16); }
                            break;
                        }
                        case "mehd": { int v = b[p] & 0xFF; mehdDur = v == 1 ? u64(b, p + 4) : u32(b, p + 4); break; }
                        case "mdhd": {
                            int v = b[p] & 0xFF;
                            long sc = v == 1 ? u32(b, p + 20) : u32(b, p + 12), du = v == 1 ? u64(b, p + 24) : u32(b, p + 16);
                            if (sc > 0 && du > 0 && du != 0xFFFFFFFFL) trakMax = Math.max(trakMax, (double) du / sc);
                            break;
                        }
                        case "hdlr": {
                            String h = new String(b, p + 8, 4, StandardCharsets.ISO_8859_1);
                            if ("vide".equals(h)) video = true; else if ("soun".equals(h)) audio = true;
                            break;
                        }
                        case "sidx": {
                            if (sidxScale > 0) break; // 只算第一个
                            int v = b[p] & 0xFF;
                            sidxScale = u32(b, p + 8);
                            int q = p + 12 + (v == 1 ? 16 : 8) + 2;
                            int cnt = (int) ((b[q] & 0xFF) << 8 | (b[q + 1] & 0xFF));
                            q += 2;
                            for (int i = 0; i < cnt && q + 12 <= end; i++, q += 12) sidxSum += u32(b, q + 4);
                            break;
                        }
                        default: break;
                    }
                } catch (ArrayIndexOutOfBoundsException ignored) { return; } // 只读了开头，后面的不完整
                o = (int) Math.min((long) to, o + size);
                if (o >= to || type.equals("mdat")) return;
            }
        }

        double duration() {
            double d = 0;
            if (mvhdScale > 0 && mvhdDur > 0 && mvhdDur != 0xFFFFFFFFL) d = (double) mvhdDur / mvhdScale;
            if (mvhdScale > 0 && mehdDur > 0) d = Math.max(d, (double) mehdDur / mvhdScale);
            if (sidxScale > 0 && sidxSum > 0) d = Math.max(d, (double) sidxSum / sidxScale);
            if (d == 0) d = trakMax;
            return d;
        }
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
