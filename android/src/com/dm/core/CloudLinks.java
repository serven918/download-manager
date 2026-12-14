package com.dm.core;

import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 网盘的公开分享链接 → 直接下载地址（只用各家官方公开的下载方式，不需要登录）：
 * - Google Drive：drive.google.com/file/d/ID/... 或 open?id=ID → drive.usercontent.google.com/download?id=ID&export=download&confirm=t
 * - Dropbox：dl=0 换成 dl=1
 * - OneDrive（个人版）：1drv.ms / onedrive.live.com 分享链接 → api.onedrive.com/v1.0/shares/u!编码/root/content
 * 不是这几种就原样返回 null。
 */
public final class CloudLinks {
    private CloudLinks() { }

    private static final Pattern GD_FILE = Pattern.compile("(?i)^https?://drive\\.google\\.com/file/d/([A-Za-z0-9_-]{10,})");
    private static final Pattern GD_ID = Pattern.compile("(?i)^https?://(drive|docs)\\.google\\.com/(open|uc)\\?(?:.*&)?id=([A-Za-z0-9_-]{10,})");
    private static final Pattern DROPBOX = Pattern.compile("(?i)^https?://(www\\.)?dropbox\\.com/(s|scl/fi|sh)/");
    private static final Pattern ONEDRIVE = Pattern.compile("(?i)^https?://(1drv\\.ms|onedrive\\.live\\.com)/");

    /** 换成直接下载地址；不认识的网盘返回 null */
    public static String direct(String url) {
        if (url == null) return null;
        String u = url.trim();
        Matcher m = GD_FILE.matcher(u);
        if (m.find()) return gdrive(m.group(1));
        m = GD_ID.matcher(u);
        if (m.find()) return u.contains("usercontent") ? null : gdrive(m.group(3));
        if (DROPBOX.matcher(u).find()) {
            if (u.matches("(?i).*[?&]dl=1(&.*)?$") || u.matches("(?i).*[?&]raw=1(&.*)?$")) return null;
            if (u.matches("(?i).*[?&]dl=0(&.*)?$")) return u.replaceFirst("(?i)([?&])dl=0", "$1dl=1");
            return u + (u.contains("?") ? "&" : "?") + "dl=1";
        }
        if (ONEDRIVE.matcher(u).find() && !u.contains("/download")) {
            String enc = b64url(u.getBytes(StandardCharsets.UTF_8));
            return "https://api.onedrive.com/v1.0/shares/u!" + enc + "/root/content";
        }
        return null;
    }

    /** 是哪家网盘（用来提示），不认识返回 null */
    public static String name(String url) {
        if (url == null) return null;
        String u = url.trim();
        if (GD_FILE.matcher(u).find() || GD_ID.matcher(u).find()) return "Google Drive";
        if (DROPBOX.matcher(u).find()) return "Dropbox";
        if (ONEDRIVE.matcher(u).find()) return "OneDrive";
        return null;
    }

    /** Base64（网址安全写法，不补等号）；安卓 7 没有 java.util.Base64，自己写 */
    static String b64url(byte[] b) {
        String t = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < b.length; i += 3) {
            int n = (b[i] & 0xff) << 16 | (i + 1 < b.length ? (b[i + 1] & 0xff) << 8 : 0) | (i + 2 < b.length ? (b[i + 2] & 0xff) : 0);
            sb.append(t.charAt(n >> 18 & 63)).append(t.charAt(n >> 12 & 63));
            if (i + 1 < b.length) sb.append(t.charAt(n >> 6 & 63));
            if (i + 2 < b.length) sb.append(t.charAt(n & 63));
        }
        return sb.toString();
    }

    private static String gdrive(String id) {
        return "https://drive.usercontent.google.com/download?id=" + id + "&export=download&confirm=t";
    }
}
