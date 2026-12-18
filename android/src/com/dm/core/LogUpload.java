package com.dm.core;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * 上传日志：只在用户点“上传日志”时，把日志传到用户自己设置的 GitHub 仓库（默认 serven918/download-manager 的 dm-logs 分支，
 * 和代码分开）。密钥是用户自己在 GitHub 上建的，只存在这台手机上，DM 里不带任何密钥。和电脑 DM、DM-player 用同样的规则。
 */
public final class LogUpload {
    private LogUpload() { }

    public static String api = "https://api.github.com";
    public static final String DEFAULT_REPO = "serven918/dm-logs";
    /** 以前的默认仓库（公开的代码仓库）：日志已经搬到私有的 dm-logs，以前填的这个不再用 */
    public static final String OLD_REPO = "serven918/download-manager";
    public static final String BRANCH = "dm-logs";
    /** 日志太长时只传最后这么多（GitHub 一次最好别太大） */
    public static final int MAX_BYTES = 3 * 1024 * 1024;

    /** 上传：返回在 GitHub 上看的地址。path 例如 logs/android/20261219-003000-SM-S938N.txt */
    public static String upload(String repo, String token, String path, byte[] data) throws IOException { return upload(repo, token, BRANCH, path, data); }

    /** 软件里带的开发者日志仓库（只放日志、没有代码；打包时从不上传 GitHub 的 secret/dm-logkey.txt 生成 assets/logkey.dat，打乱过） */
    public static final class Builtin { public final String repo, branch, token; Builtin(String r, String b, String t) { repo = r; branch = b; token = t; } }
    private static final byte[] MASK = "DM-logs·v1".getBytes(StandardCharsets.UTF_8);
    /** 读 logkey.dat 的内容，读不出来返回 null；和电脑版 logupload.js 的 builtin() 一样 */
    public static Builtin builtin(String dat) {
        try {
            if (dat == null) return null;
            byte[] b = Base64Compat.decode(dat.trim());
            for (int i = 0; i < b.length; i++) b[i] = (byte) (b[i] ^ MASK[i % MASK.length] ^ ((i * 7) & 255));
            JSONObject o = new JSONObject(new String(b, StandardCharsets.UTF_8));
            String r = o.optString("repo"), t = o.optString("token");
            if (!r.matches("[\\w.-]+/[\\w.-]+") || !t.matches("(github_pat_|ghp_)[A-Za-z0-9_]{20,250}")) return null;
            return new Builtin(r, o.optString("branch", "main"), t);
        } catch (Exception e) {
            return null;
        }
    }

    public static String upload(String repo, String token, String branch, String path, byte[] data) throws IOException {
        if (repo == null || !repo.matches("[\\w.-]+/[\\w.-]+")) throw new IOException("仓库要写成“用户名/仓库名”");
        if (token == null || token.trim().isEmpty()) throw new IOException("还没有填 GitHub 密钥");
        if (data.length > MAX_BYTES) {
            byte[] tail = new byte[MAX_BYTES];
            System.arraycopy(data, data.length - MAX_BYTES, tail, 0, MAX_BYTES);
            data = tail;
        }
        try {
            String body = new JSONObject()
                    .put("message", "上传日志 " + path)
                    .put("branch", branch)
                    .put("content", Base64Compat.encode(data))
                    .toString();
            HttpURLConnection c = (HttpURLConnection) new URL(api + "/repos/" + repo + "/contents/" + encodePath(path)).openConnection();
            c.setRequestMethod("PUT");
            c.setDoOutput(true);
            c.setConnectTimeout(15000);
            c.setReadTimeout(60000);
            c.setRequestProperty("Authorization", "Bearer " + token.trim());
            c.setRequestProperty("Accept", "application/vnd.github+json");
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            c.setRequestProperty("User-Agent", "DM");
            byte[] b = body.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(b.length);
            try (OutputStream o = c.getOutputStream()) { o.write(b); }
            int code = c.getResponseCode();
            String resp = read(code >= 400 ? c.getErrorStream() : c.getInputStream());
            if (code == 401) throw new IOException("GitHub 密钥不对或已经过期，请重新填");
            if (code == 403) throw new IOException("这个密钥没有往仓库里写文件的权限：到 GitHub 的密钥页面点“编辑”，在“存储库权限”里把“内容”改成“读取和写入”");
            if (code == 404) throw new IOException("找不到仓库“" + repo + "”，或者密钥没有选这个仓库：到 GitHub 的密钥页面点“编辑”，在“存储库访问”里选上它");
            if (code == 422) throw new IOException("仓库里没有 " + branch + " 分支");
            if (code != 200 && code != 201) throw new IOException("GitHub 返回 HTTP " + code);
            JSONObject j = new JSONObject(resp);
            JSONObject content = j.optJSONObject("content");
            return content != null ? content.optString("html_url", path) : path;
        } catch (org.json.JSONException e) {
            throw new IOException("GitHub 回的内容看不懂");
        }
    }

    /** 日志在仓库里的名字：logs/android/20261219-003000-SM-S938N.txt */
    public static String pathFor(String kind, String device, java.util.Date when) {
        String stamp = new java.text.SimpleDateFormat("yyyyMMdd-HHmmss", java.util.Locale.ROOT).format(when);
        String d = device == null ? "" : device.replaceAll("[^\\w.-]+", "_");
        return "logs/" + kind + "/" + stamp + (d.isEmpty() ? "" : "-" + d) + ".txt";
    }

    private static String encodePath(String p) throws IOException {
        StringBuilder sb = new StringBuilder();
        for (String seg : p.split("/")) {
            if (sb.length() > 0) sb.append('/');
            sb.append(java.net.URLEncoder.encode(seg, "UTF-8").replace("+", "%20"));
        }
        return sb.toString();
    }

    private static String read(InputStream in) throws IOException {
        if (in == null) return "";
        try (InputStream x = in) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = x.read(buf)) > 0; ) b.write(buf, 0, n);
            return b.toString("UTF-8");
        }
    }

    /** Base64（手机和电脑上的 Java 都能用） */
    static final class Base64Compat {
        private static final char[] T = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();
        /** 安卓 7 没有 java.util.Base64，自己编码 */
        static byte[] decode(String s) {
            java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
            int buf = 0, bits = 0;
            for (int i = 0; i < s.length(); i++) {
                char ch = s.charAt(i);
                int v = ch >= 'A' && ch <= 'Z' ? ch - 'A' : ch >= 'a' && ch <= 'z' ? ch - 'a' + 26 : ch >= '0' && ch <= '9' ? ch - '0' + 52 : ch == '+' ? 62 : ch == '/' ? 63 : -1;
                if (v < 0) continue;
                buf = (buf << 6) | v; bits += 6;
                if (bits >= 8) { bits -= 8; o.write((buf >> bits) & 0xFF); }
            }
            return o.toByteArray();
        }
        static String encode(byte[] d) {
            StringBuilder sb = new StringBuilder((d.length + 2) / 3 * 4);
            for (int i = 0; i < d.length; i += 3) {
                int b0 = d[i] & 255, b1 = i + 1 < d.length ? d[i + 1] & 255 : 0, b2 = i + 2 < d.length ? d[i + 2] & 255 : 0;
                sb.append(T[b0 >> 2]).append(T[((b0 & 3) << 4) | (b1 >> 4)]);
                sb.append(i + 1 < d.length ? T[((b1 & 15) << 2) | (b2 >> 6)] : '=');
                sb.append(i + 2 < d.length ? T[b2 & 63] : '=');
            }
            return sb.toString();
        }
    }
}
