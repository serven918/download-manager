package com.dm.core;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 多平台下载：网页在 DM 浏览器里播放时加载的地址，哪些是视频、音频，怎么分类、去重、挑最好的。
 * 只看网页自己请求的地址，不额外向平台发请求。
 */
public final class MediaSniff {
    private MediaSniff() {}

    public static final class Item {
        public String url;
        public String kind;      // av：画面+声音；v：只有画面；a：只有声音；hls：m3u8 视频流
        public String ext = "mp4";
        public int quality;      // 越大越清楚（B站清晰度编号、分辨率等，不知道为 0）
        public long size = -1;
        public String key;       // 去掉签名参数后的地址，用来去重
        public String codec = ""; // avc：H.264（兼容性最好）；hevc：H.265 / AV1 等
        public String label() {
            String k = "a".equals(kind) ? "音频" : "v".equals(kind) ? "视频（无声，下载后和音频合成）" : "hls".equals(kind) ? "视频流" : "视频";
            return k + (quality > 0 && !"a".equals(kind) ? " · " + qualityName(quality) : "") + (size > 0 ? " · " + Util.fmtBytes(size) : "");
        }
    }

    private static String qualityName(int q) {
        if (q >= 100) return q + "P";
        return "";
    }

    /** 这个地址是不是视频 / 音频；不是返回 null。mime 可以为空 */
    public static Item classify(String url, String mime) {
        if (url == null || !url.startsWith("http")) return null;
        String u = url.toLowerCase(Locale.ROOT);
        String path = u.split("[?#]", 2)[0];
        String m = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
        Item it = new Item();
        it.url = url;
        // YouTube：边播边按小段加载（地址里带 range），没法整段下载
        if (u.contains("googlevideo.com/videoplayback")) return null;
        if (path.endsWith(".m3u8") || m.contains("mpegurl")) { it.kind = "hls"; it.ext = "ts"; it.key = path; return it; }
        // B站：画面和声音分开的 m4s，编号 302xx 是声音
        if (path.endsWith(".m4s")) {
            String id = Links.group("-(\\d{5})\\.m4s$", path);
            boolean audio = id != null && id.startsWith("302");
            it.kind = audio ? "a" : "v";
            it.ext = audio ? "m4a" : "mp4";
            if (!audio && id != null) {
                it.quality = biliQuality(Integer.parseInt(id));
                it.codec = id.startsWith("30") ? "avc" : "hevc";
            }
            it.key = path;
            return it;
        }
        boolean videoExt = path.matches(".*\\.(mp4|m4v|mov|webm|flv)$");
        boolean audioExt = path.matches(".*\\.(mp3|m4a|aac|flac|ogg|opus)$");
        boolean videoMime = m.startsWith("video/") || u.contains("mime_type=video") || u.contains("mime=video");
        boolean audioMime = m.startsWith("audio/") || u.contains("mime_type=audio") || u.contains("mime=audio");
        // 已知平台的视频服务器（地址里看不出扩展名）
        boolean cdnVideo = u.matches("https?://[^/]*(douyinvod\\.com|douyincdn\\.com|zjcdn\\.com|amemv\\.com|tiktokcdn[^/]*\\.com|tiktokv\\.com|xhscdn\\.com|bilivideo\\.(com|cn)|akamaized\\.net)/.*")
                && (u.contains("/video/") || u.contains("/stream/") || u.contains("/tos/") || u.contains("/obj/") || u.contains("/aweme/") || videoExt);
        if (u.contains("cdninstagram.com") || u.contains("fbcdn.net")) {
            if (!videoExt && !videoMime) return null; // Instagram 的图片也在这些服务器上
            // Instagram 网页版也是画面、声音分开的 dash 片段：地址里有 bytestart 的是片段，不要
            if (u.contains("bytestart=") || u.contains("byteend=")) return null;
        }
        if (audioExt || (audioMime && !videoMime)) { it.kind = "a"; it.ext = audioExt ? path.replaceAll(".*\\.", "") : "m4a"; }
        else if (videoExt || videoMime || cdnVideo) { it.kind = "av"; it.ext = videoExt ? path.replaceAll(".*\\.", "") : "mp4"; }
        else return null;
        // 广告、预览小片段、表情、封面动图
        if (u.matches(".*(/ad/|/ads/|adsystem|doubleclick|preview|/emoji|/sticker|\\.gif).*")) return null;
        it.key = stripSign(url);
        String h = Links.group("(?:height|h)=(\\d{3,4})", u);
        if (h != null) it.quality = Integer.parseInt(h);
        else {
            String p = Links.group("(\\d{3,4})p", path);
            if (p != null) it.quality = Integer.parseInt(p);
        }
        return it;
    }

    /** B站清晰度编号 → 高度 */
    static int biliQuality(int id) {
        switch (id % 1000) {
            case 127: return 4320;
            case 126: case 125: case 120: return 2160;
            case 116: case 112: case 80: return 1080;
            case 74: case 64: return 720;
            case 32: return 480;
            case 16: return 360;
            default: return 0;
        }
    }

    /** 去掉签名、过期时间这些每次都变的参数，同一个文件得到同一个 key */
    static String stripSign(String url) {
        // 抖音、TikTok：路径前面是每次都变的签名，从 /video/ 开始才是文件本身
        int vi = url.indexOf("/video/tos/");
        if (vi > 0) url = url.substring(0, url.indexOf('/', 8)) + url.substring(vi);
        String[] p = url.split("\\?", 2);
        if (p.length < 2) return p[0];
        StringBuilder b = new StringBuilder(p[0]).append('?');
        for (String kv : p[1].split("&")) {
            String k = kv.split("=", 2)[0].toLowerCase(Locale.ROOT);
            if (k.matches("(video_id|item_id|vid|id|file_id|mime_type|br|ratio|line|source)")) b.append(kv).append('&');
        }
        return b.toString();
    }

    /** 一组地址整理好：去重，按“画面+声音 → 画面 → 声音”排，同类里清晰度高的在前 */
    public static List<Item> organize(List<Item> raw) {
        Map<String, Item> m = new LinkedHashMap<>();
        for (Item it : raw) {
            if (it == null) continue;
            Item old = m.get(it.key);
            if (old == null || (it.size > old.size)) m.put(it.key, it);
        }
        List<Item> l = new ArrayList<>(m.values());
        java.util.Collections.sort(l, (x, y) -> {
            int a = rank(x.kind), b = rank(y.kind);
            if (a != b) return a - b;
            if (x.quality != y.quality) return y.quality - x.quality;
            return Long.compare(y.size, x.size);
        });
        return l;
    }

    private static int rank(String k) { return "av".equals(k) ? 0 : "v".equals(k) ? 1 : "hls".equals(k) ? 2 : 3; }

    /** 默认下载哪几个：有画面+声音的就下第一个；B站那种分开的，下最清楚的画面 + 声音 */
    public static List<Item> pickDefault(List<Item> l) { return pickDefault(l, true); }

    /** preferAvc：同样清楚的画面有好几种编码时，优先 H.264（老手机、电视也能播） */
    public static List<Item> pickDefault(List<Item> l, boolean preferAvc) {
        List<Item> out = new ArrayList<>();
        for (Item it : l) if ("av".equals(it.kind) || "hls".equals(it.kind)) { out.add(it); return out; }
        Item v = null, a = null;
        for (Item it : l) {
            if ("v".equals(it.kind)) {
                if (v == null) v = it;
                else if (preferAvc && it.quality == v.quality && "avc".equals(it.codec) && !"avc".equals(v.codec)) v = it;
            }
            if ("a".equals(it.kind) && a == null) a = it;
        }
        if (v != null) out.add(v);
        if (a != null) out.add(a);
        return out;
    }

    /** 分享文字里的标题：去掉链接、“复制此链接…”、开头的口令码、【】 */
    public static String titleFromShare(String text, String url) {
        if (text == null) return "";
        String t = url == null ? text : text.replace(url, " ");
        t = t.replaceAll("https?://\\S+", " ")
                .replaceAll("复制此链接.*|复制本条信息.*|打开.{0,8}(搜索|观看|App|APP|app).*", "")
                .replaceAll("^[\\s\\d.:/@a-zA-Z]{0,30}(?=[\\u4e00-\\u9fa5【])", "")
                .replaceAll("[【】]", " ")
                .replaceAll("😆\\s*\\w{8,}\\s*😆", " "); // 小红书分享里的口令码
        return cleanTitle(t);
    }

    /** 作品标题做文件名：去掉话题标签、@、平台后缀，太长截断 */
    public static String cleanTitle(String t) {
        if (t == null) return "";
        t = t.replaceAll("\\s*#\\s*\\S+", " ").replaceAll("@\\S+", " ")
                .replaceAll("\\s*[|｜]\\s*(小红书|rednote|RedNote).*$", "") // “ - 作者 | 小红书 - 你的生活兴趣社区”
                .replaceAll("\\s*[-_|–—]\\s*(抖音|TikTok|小红书|哔哩哔哩|bilibili|YouTube|Instagram)[^-_|–—]*$", "")
                .replaceAll("(?i)\\s*-\\s*(抖音|douyin)\\s*$", "")
                .replaceAll("\\s+", " ").trim();
        if (t.length() > 60) t = t.substring(0, 60).trim();
        return t;
    }
}
