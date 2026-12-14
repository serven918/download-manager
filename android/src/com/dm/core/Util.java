package com.dm.core;

import java.io.File;
import java.net.URI;
import java.net.URLDecoder;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 文件名、扩展名、格式化等工具（和电脑版的 util.js 同一套规则）。 */
public final class Util {
    private Util() {}

    public static final String DEFAULT_UA =
            "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

    public static final String DOWNLOAD_TYPES =
            "zip rar 7z tar gz bz2 xz iso exe msi apk xapk dmg pkg deb rpm " +
            "mp4 mkv avi mov wmv flv webm m4v rmvb rm 3gp mpg mpeg ts m2ts vob " +
            "mp3 flac wav aac m4a ogg oga opus wma ape amr m4b mid " +
            "pdf doc docx xls xlsx ppt pptx epub torrent bin img";

    private static final Map<String, String> MIME_EXT = new HashMap<>();
    static {
        String[][] m = {
            {"video/mp4", "mp4"}, {"video/webm", "webm"}, {"video/x-flv", "flv"}, {"video/quicktime", "mov"},
            {"video/x-matroska", "mkv"}, {"video/x-msvideo", "avi"}, {"video/mp2t", "ts"}, {"video/3gpp", "3gp"},
            {"audio/mpeg", "mp3"}, {"audio/mp3", "mp3"}, {"audio/mp4", "m4a"}, {"audio/x-m4a", "m4a"}, {"audio/aac", "aac"},
            {"audio/ogg", "ogg"}, {"audio/opus", "opus"}, {"audio/wav", "wav"}, {"audio/x-wav", "wav"}, {"audio/flac", "flac"},
            {"application/pdf", "pdf"}, {"application/zip", "zip"}, {"application/x-zip-compressed", "zip"},
            {"application/x-rar-compressed", "rar"}, {"application/vnd.rar", "rar"}, {"application/x-7z-compressed", "7z"},
            {"application/gzip", "gz"}, {"application/vnd.android.package-archive", "apk"}, {"application/x-msdownload", "exe"},
            {"application/epub+zip", "epub"}, {"application/x-bittorrent", "torrent"}, {"image/jpeg", "jpg"},
            {"image/png", "png"}, {"image/gif", "gif"}, {"image/webp", "webp"}, {"text/plain", "txt"},
            {"text/html", "html"}, {"application/xhtml+xml", "html"}, {"image/svg+xml", "svg"}, {"image/bmp", "bmp"},
            {"image/avif", "avif"}, {"image/heic", "heic"}, {"image/x-icon", "ico"}, {"video/mpeg", "mpg"},
            {"video/x-ms-wmv", "wmv"}, {"audio/x-flac", "flac"}, {"audio/webm", "weba"}, {"application/json", "json"},
            {"application/xml", "xml"}, {"text/xml", "xml"}, {"text/css", "css"}, {"text/javascript", "js"},
            {"application/javascript", "js"}, {"text/csv", "csv"}, {"application/x-tar", "tar"}, {"application/x-gzip", "gz"},
            {"application/msword", "doc"}, {"application/vnd.ms-excel", "xls"}, {"application/vnd.ms-powerpoint", "ppt"},
            {"application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"},
            {"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"},
            {"application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"},
            {"application/x-iso9660-image", "iso"}, {"application/vnd.apple.mpegurl", "m3u8"}, {"application/x-mpegurl", "m3u8"},
        };
        for (String[] p : m) MIME_EXT.put(p[0], p[1]);
    }

    public static String extOf(String name) {
        Matcher m = Pattern.compile("\\.([A-Za-z0-9]{1,8})$").matcher(name == null ? "" : name);
        return m.find() ? m.group(1).toLowerCase(Locale.ROOT) : "";
    }

    public static String ensureExtension(String name, String contentType) {
        if (!extOf(name).isEmpty()) return name;
        if (contentType == null) return name;
        String ct = contentType.split(";")[0].trim().toLowerCase(Locale.ROOT);
        String ext = MIME_EXT.get(ct);
        if (ext == null) {
            // 没在表里的音视频、图片类型：用子类型当扩展名（video/x-foo → foo）
            Matcher m = Pattern.compile("^(video|audio|image)/(?:x-)?([a-z0-9]{2,5})$").matcher(ct);
            if (m.find()) ext = m.group(2);
        }
        return ext == null ? name : name + "." + ext;
    }

    /** 根据文件开头的内容判断扩展名（服务器没给类型时用）；认不出返回 "" */
    public static String extFromMagic(File f) {
        byte[] b = new byte[200];
        int n = 0;
        try (java.io.FileInputStream in = new java.io.FileInputStream(f)) { n = in.read(b); } catch (Exception e) { return ""; }
        if (n < 4) return "";
        String head = new String(b, 0, n, java.nio.charset.StandardCharsets.ISO_8859_1);
        String low = head.toLowerCase(Locale.ROOT).trim();
        if (n >= 12 && head.startsWith("ftyp", 4)) {
            String brand = head.substring(8, 12);
            if (brand.startsWith("M4A")) return "m4a";
            if (brand.startsWith("qt")) return "mov";
            if (brand.startsWith("3g")) return "3gp";
            if (brand.startsWith("heic") || brand.startsWith("mif1")) return "heic";
            if (brand.startsWith("avif")) return "avif";
            return "mp4";
        }
        // MPEG-TS：每 188 字节一个包，都以 0x47 开头
        if ((b[0] & 0xff) == 0x47 && (n <= 188 || (b[188] & 0xff) == 0x47)) return "ts";
        if (head.startsWith("\u0089PNG")) return "png";
        if ((b[0] & 0xff) == 0xFF && (b[1] & 0xff) == 0xD8) return "jpg";
        if (head.startsWith("GIF8")) return "gif";
        if (head.startsWith("RIFF") && n >= 12) {
            String t = head.substring(8, 12);
            return t.equals("WEBP") ? "webp" : t.equals("WAVE") ? "wav" : t.equals("AVI ") ? "avi" : "";
        }
        if (head.startsWith("ID3") || ((b[0] & 0xff) == 0xFF && ((b[1] & 0xff) & 0xE0) == 0xE0)) return "mp3";
        if (head.startsWith("fLaC")) return "flac";
        if (head.startsWith("OggS")) return "ogg";
        if ((b[0] & 0xff) == 0x1A && (b[1] & 0xff) == 0x45 && (b[2] & 0xff) == 0xDF && (b[3] & 0xff) == 0xA3) return low.contains("webm") ? "webm" : "mkv";
        if (head.startsWith("FLV")) return "flv";
        if (head.startsWith("%PDF")) return "pdf";
        if (head.startsWith("PK\u0003\u0004")) return "zip";
        if (head.startsWith("Rar!")) return "rar";
        if (head.startsWith("7z\u00BC\u00AF")) return "7z";
        if ((b[0] & 0xff) == 0x1F && (b[1] & 0xff) == 0x8B) return "gz";
        if (head.startsWith("MZ")) return "exe";
        if (low.startsWith("#extm3u")) return "m3u8";
        if (low.startsWith("<!doctype html") || low.startsWith("<html") || low.contains("<head") || low.contains("<meta")) return "html";
        if (low.startsWith("<?xml") || low.startsWith("<svg")) return low.contains("<svg") ? "svg" : "xml";
        if (low.startsWith("{") || low.startsWith("[")) return "json";
        return "";
    }

    public static String sanitize(String name) {
        String n = (name == null ? "" : name).replaceAll("[<>:\"/\\\\|?*\\x00-\\x1f]", "_").replaceAll("[. ]+$", "").trim();
        if (n.isEmpty()) n = "download";
        if (n.length() > 180) {
            String ext = extOf(n);
            n = n.substring(0, 180 - (ext.isEmpty() ? 0 : ext.length() + 1)) + (ext.isEmpty() ? "" : "." + ext);
        }
        return n;
    }

    public static String nameFromUrl(String url) {
        try {
            String p = new URI(url).getRawPath();
            if (p == null) return null;
            String[] parts = p.split("/");
            for (int i = parts.length - 1; i >= 0; i--) {
                if (!parts[i].isEmpty()) return URLDecoder.decode(parts[i].replace("+", "%2B"), "UTF-8");
            }
        } catch (Exception ignored) {
            // 网址里有空格、方括号这类不规范的字符时，直接按文字截最后一段
            try {
                String p = url.replaceFirst("^[a-zA-Z][a-zA-Z0-9+.-]*://[^/]*", "").replaceAll("[?#].*$", "");
                String[] parts = p.split("/");
                for (int i = parts.length - 1; i >= 0; i--) {
                    if (!parts[i].isEmpty()) {
                        try { return URLDecoder.decode(parts[i].replace("+", "%2B"), "UTF-8"); } catch (Exception e2) { return parts[i]; }
                    }
                }
            } catch (Exception ignored2) { }
        }
        return null;
    }

    public static String parseDisposition(String h) {
        if (h == null) return null;
        Matcher m = Pattern.compile("filename\\*\\s*=\\s*([^']*)'[^']*'([^;]+)", Pattern.CASE_INSENSITIVE).matcher(h);
        if (m.find()) {
            try { return URLDecoder.decode(m.group(2).trim().replaceAll("^\"|\"$", ""), "UTF-8"); } catch (Exception ignored) { }
        }
        m = Pattern.compile("filename\\s*=\\s*\"([^\"]+)\"", Pattern.CASE_INSENSITIVE).matcher(h);
        if (!m.find()) m = Pattern.compile("filename\\s*=\\s*([^;]+)", Pattern.CASE_INSENSITIVE).matcher(h);
        else m.reset();
        if (m.find()) {
            String raw = m.group(1).trim();
            try {
                String fixed = new String(raw.getBytes("ISO-8859-1"), "UTF-8");
                if (!fixed.contains("\uFFFD")) return fixed;
            } catch (Exception ignored) { }
            return raw;
        }
        return null;
    }

    /** 不和已有文件、临时文件、其他任务冲突的文件名 */
    public static String uniqueName(File dir, String name, Set<String> reserved) {
        String ext = extOf(name);
        String base = ext.isEmpty() ? name : name.substring(0, name.length() - ext.length() - 1);
        String cand = name;
        for (int i = 1; ; i++) {
            File f = new File(dir, cand);
            if (!f.exists() && !new File(dir, cand + ".dm").exists() && !new File(dir, cand + ".dm.parts").exists()
                    && (reserved == null || !reserved.contains(f.getAbsolutePath().toLowerCase(Locale.ROOT)))) return cand;
            cand = base + " (" + i + ")" + (ext.isEmpty() ? "" : "." + ext);
        }
    }

    public static boolean isMediaExt(String ext) {
        return ext.matches("mp4|mkv|avi|mov|wmv|flv|webm|m4v|rmvb|rm|3gp|mpg|mpeg|ts|m2ts|vob|m3u8|mp3|flac|wav|aac|m4a|ogg|oga|opus|wma|ape|amr|m4b");
    }

    public static String fmtBytes(long n) {
        if (n < 0) return "未知";
        String[] u = {"B", "KB", "MB", "GB", "TB"};
        double d = n;
        int i = 0;
        while (d >= 1024 && i < u.length - 1) { d /= 1024; i++; }
        if (i == 0) return n + " B";
        return String.format(Locale.ROOT, d >= 100 ? "%.0f %s" : d >= 10 ? "%.1f %s" : "%.2f %s", d, u[i]);
    }

    public static String fmtEta(double s) {
        if (s < 0 || Double.isInfinite(s) || Double.isNaN(s)) return "";
        long x = Math.round(s);
        if (x < 60) return x + " 秒";
        if (x < 3600) return (x / 60) + " 分 " + (x % 60) + " 秒";
        if (x < 86400) return (x / 3600) + " 时 " + ((x % 3600) / 60) + " 分";
        return "1 天以上";
    }

    public static String fmtDuration(long s) {
        long h = s / 3600, m = (s % 3600) / 60, sec = s % 60;
        return h > 0 ? String.format(Locale.ROOT, "%d:%02d:%02d", h, m, sec) : String.format(Locale.ROOT, "%d:%02d", m, sec);
    }

    public static void sleep(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
    }

    /** 从一段文字里找出下载地址（剪贴板、分享来的文字） */
    /** 一个地址：有 http(s):// 的原样返回；像 github.com/a/b.exe 这样没写开头的自动补上 https://；不像地址返回 null */
    public static String normalizeUrl(String s) {
        if (s == null) return null;
        s = s.trim().replaceAll("^[<\"'(（“]+|[>\"')）”,，。;；]+$", "");
        if (s.isEmpty()) return null;
        if (s.matches("(?i)^https?://\\S+$")) return s;
        if (s.startsWith("//")) return "https:" + s;
        if (s.matches("(?i)^(localhost|\\d{1,3}(\\.\\d{1,3}){3})(:\\d+)?(/\\S*)?$")) return "http://" + s;
        if (s.matches("(?i)^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\\.[a-z]{2,24}(:\\d+)?(/\\S*)?$")) return "https://" + s;
        return null;
    }

    public static java.util.List<String> findUrls(String text) {
        java.util.List<String> out = new java.util.ArrayList<>();
        if (text == null) return out;
        Matcher m = Pattern.compile("https?://[^\\s\"'<>，。、；）)\\]】]+", Pattern.CASE_INSENSITIVE).matcher(text);
        while (m.find()) {
            String u = m.group().replaceAll("[.,;:!?]+$", "");
            if (!out.contains(u)) out.add(u);
        }
        return out;
    }

    /** 这个地址看起来是不是可下载的文件（按扩展名） */
    public static boolean looksDownloadable(String url) {
        String n = nameFromUrl(url);
        String ext = extOf(n == null ? "" : n);
        if (ext.isEmpty()) return false;
        if (ext.equals("m3u8")) return true;
        for (String t : DOWNLOAD_TYPES.split(" ")) if (t.equals(ext)) return true;
        return false;
    }
}
