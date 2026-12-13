package com.dm.core;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 检查更新：从 DM 的 GitHub 仓库读取最新版本号和更新内容（只在用户点“检查更新”时访问）。 */
public final class Updater {
    private Updater() {}

    public static String RAW = "https://raw.githubusercontent.com/serven918/download-manager/main";
    public static final String PAGE = "https://github.com/serven918/download-manager";

    public static final class Entry {
        public String version, date;
        public final List<String> items = new ArrayList<>();
    }

    public static final class Info {
        public String current, latest, apk, page;
        public boolean newer;
        public final List<Entry> notes = new ArrayList<>();
    }

    public static Info check(String current) throws IOException {
        Info r = new Info();
        r.current = current;
        Object pkg = Json.parse(get("android/version.json")); // 安卓版单独的版本号
        if (!(pkg instanceof Map)) throw new IOException("更新信息格式不对");
        @SuppressWarnings("unchecked") Map<String, Object> m = (Map<String, Object>) pkg;
        r.latest = Json.str(m, "version", "");
        r.newer = cmp(r.latest, current) > 0;
        r.apk = PAGE + "/raw/main/release/DM-" + r.latest + ".apk";
        r.page = PAGE + "/tree/main/release";
        if (r.newer) {
            try {
                for (Entry e : parseChangelog(get("android/CHANGELOG.md"))) if (cmp(e.version, current) > 0) r.notes.add(e);
            } catch (IOException ignored) { }
        }
        return r;
    }

    /**
     * 读仓库里的文件。先走 GitHub API（没有缓存，刚发布的新版本马上能读到），
     * 读不到再用 raw.githubusercontent.com（这个有几分钟的缓存，可能还是旧版本号）
     */
    private static String get(String path) throws IOException {
        if (RAW.startsWith("https://raw.githubusercontent.com/")) {
            String repo = RAW.substring("https://raw.githubusercontent.com/".length()); // serven918/download-manager/main
            int k = repo.lastIndexOf('/');
            String api = "https://api.github.com/repos/" + repo.substring(0, k) + "/contents/" + path + "?ref=" + repo.substring(k + 1) + "&t=" + System.currentTimeMillis();
            java.util.Map<String, String> h = new java.util.HashMap<>();
            h.put("Accept", "application/vnd.github.raw");
            h.put("Cache-Control", "no-cache");
            try { return read(Http.open(api, h, null)); } catch (IOException ignored) { /* API 次数用完等：改用 raw */ }
        }
        java.util.Map<String, String> h = new java.util.HashMap<>();
        h.put("Cache-Control", "no-cache");
        HttpURLConnection c;
        try {
            c = Http.open(RAW + "/" + path + "?t=" + System.currentTimeMillis(), h, null);
        } catch (Http.HttpError e) {
            if (e.status == 404) throw new IOException("GitHub 上找不到更新信息（仓库可能还是私有的，需要设为公开）");
            throw e;
        }
        return read(c);
    }

    private static String read(HttpURLConnection c) throws IOException {
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0 && out.size() < 2 * 1024 * 1024) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            c.disconnect();
        }
    }

    public static int cmp(String a, String b) {
        String[] x = String.valueOf(a).split("\\."), y = String.valueOf(b).split("\\.");
        for (int i = 0; i < 3; i++) {
            int p = i < x.length ? toInt(x[i]) : 0, q = i < y.length ? toInt(y[i]) : 0;
            if (p != q) return p - q;
        }
        return 0;
    }

    private static int toInt(String s) {
        try { return Integer.parseInt(s.trim()); } catch (Exception e) { return 0; }
    }

    public static List<Entry> parseChangelog(String text) {
        List<Entry> out = new ArrayList<>();
        Pattern head = Pattern.compile("^(\\d+\\.\\d+\\.\\d+)\\s*[（(]([^）)]*)[）)]");
        for (String block : text.split("(?m)^## ")) {
            String[] lines = block.split("\\r?\\n");
            if (lines.length == 0) continue;
            Matcher m = head.matcher(lines[0].trim());
            if (!m.find()) continue;
            Entry e = new Entry();
            e.version = m.group(1);
            e.date = m.group(2);
            for (int i = 1; i < lines.length; i++) {
                String l = lines[i];
                if (l.matches("^\\s*-\\s+.*")) e.items.add(l.replaceFirst("^\\s*-\\s+", "").trim());
            }
            out.add(e);
        }
        return out;
    }
}
