package com.dm.app;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/**
 * 连续剧更新（和电脑 DM-player 一样）：全集下载时记下这部剧是从哪个网页下的，
 * 打开播放器时每天查 4 次（隔 6 小时）网页上现在有几集、是不是“全了”。
 * 网页上写“更新至 / 更新中”的是还会更新；写“全 N 集 / 已完结”的是不会再更新了，以后不再查。
 * 存在 SharedPreferences "series"："list" = {剧名: {url, total, state, at}}
 */
public final class SeriesUpdate {
    private SeriesUpdate() { }

    static final long EVERY_MS = 6L * 3600 * 1000; // 一天 4 次
    private static boolean busy;

    private static SharedPreferences sp(Context c) { return c.getApplicationContext().getSharedPreferences("series", Context.MODE_PRIVATE); }

    static synchronized JSONObject all(Context c) {
        try { return new JSONObject(sp(c).getString("list", "{}")); } catch (Exception e) { return new JSONObject(); }
    }

    /** 这部剧的记录，没有返回 null */
    public static JSONObject get(Context c, String name) { return name == null ? null : all(c).optJSONObject(name); }

    /** 记下 / 更新一部剧（只改给了的那几项：url 为 null、total 小于 0、state 为 null 的不改） */
    public static synchronized void save(Context c, String name, String url, int total, String state) {
        try {
            JSONObject a = all(c);
            JSONObject o = a.optJSONObject(name);
            if (o == null) o = new JSONObject();
            if (url != null) o.put("url", url);
            if (total >= 0) o.put("total", Math.max(total, o.optInt("total")));
            if (state != null && !state.isEmpty()) o.put("state", state);
            o.put("at", System.currentTimeMillis());
            a.put(name, o);
            sp(c).edit().putString("list", a.toString()).apply();
        } catch (Exception ignored) { }
    }

    /**
     * 以前（这个功能出来之前）全集下载的剧没有记下网页：从下载记录里找这一组的视频是从哪个网页下的（来源页面），记下来，
     * 这样以前下的剧也能查有没有新出的集
     */
    /** 每一组有几个视频（列表里的，加上下载记录里的）：算“有几部剧有新集”用 */
    static final java.util.Map<String, Integer> have = new java.util.HashMap<>();

    public static void adopt(Context c, java.util.Map<String, Integer> groups) {
        JSONObject all = all(c);
        List<com.dm.core.Task> tasks;
        try { tasks = DmApp.get().manager().list(); } catch (Exception e) { return; }
        // 列表里看得到的组，加上下载记录里的剧（包括已经隐藏起来的）
        java.util.Set<String> want = new java.util.LinkedHashSet<>(groups.keySet());
        synchronized (have) { have.clear(); have.putAll(groups); }
        java.util.Map<String, Integer> cnt = new java.util.HashMap<>();
        for (com.dm.core.Task t : tasks) { if (t.filename != null) { String k = com.dm.core.Series.key(t.filename); if (k != null && !k.isEmpty()) cnt.put(k, cnt.containsKey(k) ? cnt.get(k) + 1 : 1); } }
        for (java.util.Map.Entry<String, Integer> e : cnt.entrySet()) if (e.getValue() >= 2) { want.add(e.getKey()); synchronized (have) { Integer o = have.get(e.getKey()); if (o == null || o < e.getValue()) have.put(e.getKey(), e.getValue()); } } // 下了 2 集以上的才算连续剧
        org.json.JSONArray hist = null;
        try { hist = new org.json.JSONArray(c.getSharedPreferences("browser", Context.MODE_PRIVATE).getString("history", "[]")); } catch (Exception ignored) { }
        for (String g : want) {
            if (g == null || g.length() < 2 || all.has(g)) continue;
            // 下载记录里没有（删掉了）：在 DM 浏览器的浏览记录里找标题是这部剧的网页（例如“母上攻略 - 短剧视频在线观看 | 黄果短剧”）
            String fromHist = histPage(hist, g);
            if (fromHist != null) {
                try {
                    JSONObject o = new JSONObject().put("url", fromHist).put("total", 0).put("state", "").put("at", 0);
                    synchronized (SeriesUpdate.class) { JSONObject a2 = all(c); a2.put(g, o); sp(c).edit().putString("list", a2.toString()).apply(); }
                    com.dm.core.DmLog.w("连续剧更新：" + g + " 的网页从浏览记录里找到 " + fromHist);
                } catch (Exception ignored) { }
                continue;
            }
            for (com.dm.core.Task t : tasks) {
                String ref = t.headers == null ? null : t.headers.get("Referer");
                if (t.filename != null && t.filename.startsWith(g) && ref != null && ref.startsWith("http")) {
                    try {
                        JSONObject o = new JSONObject().put("url", ref).put("total", 0).put("state", "").put("at", 0);
                        synchronized (SeriesUpdate.class) { JSONObject a2 = all(c); a2.put(g, o); sp(c).edit().putString("list", a2.toString()).apply(); }
                    } catch (Exception ignored) { }
                    break;
                }
            }
        }
    }

    /** 浏览记录里标题以剧名开头的网页（标题去掉《》再比，例如“母上攻略 - 短剧视频在线观看”） */
    static String histPage(org.json.JSONArray hist, String name) {
        if (hist == null) return null;
        String n = name.replaceAll("[《》\\s]", "");
        for (int i = 0; i < hist.length(); i++) {
            JSONObject o = hist.optJSONObject(i);
            if (o == null) continue;
            String t = o.optString("title").replaceAll("[《》\\s]", "");
            String u = o.optString("url");
            if (!u.startsWith("http") || t.isEmpty()) continue;
            if (t.startsWith(n) && (t.length() == n.length() || !Character.isLetterOrDigit(t.charAt(n.length())) || t.substring(n.length()).matches("^(第\\d+集|\\d+).*"))) return u;
        }
        return null;
    }

    /** 列表里有、但不知道是从哪个网页下的剧（查不了更新） */
    static int unknown(Context c) {
        JSONObject all = all(c);
        int n = 0;
        synchronized (have) { for (String k : have.keySet()) if (!all.has(k)) n++; }
        return n;
    }

    /** 到时间了就在后台查一遍还在更新的剧；查完有变化调 onChange（在界面线程） */
    public static void checkDue(Activity a, Runnable onChange) { check(a, onChange, false); }

    /** 手动“查更新”：不管 6 小时，马上查一遍还在更新的剧；查完提示几部有新的集 */
    public static void checkNow(Activity a, Runnable onChange) {
        if (busy) { Tr.toast(a, "正在查，等一下", android.widget.Toast.LENGTH_SHORT).show(); return; }
        int n = 0;
        JSONObject all = all(a);
        for (Iterator<String> it = all.keys(); it.hasNext(); ) { JSONObject o = all.optJSONObject(it.next()); if (o != null && !o.optString("url").isEmpty() && !"ended".equals(o.optString("state"))) n++; }
        if (n == 0) {
            int unk = unknown(a);
            Tr.toast(a, unk > 0 ? Tr.t("有 ") + unk + Tr.t(" 部剧不知道是从哪个网页下的：用 DM 浏览器打开一次那部剧的网页，再点 🔄") : Tr.t("没有要查的连续剧（全集下载过、还在更新的剧才查）"), android.widget.Toast.LENGTH_LONG).show();
            return;
        }
        Tr.toast(a, Tr.t("正在查 ") + n + Tr.t(" 部连续剧有没有新出的集…"), android.widget.Toast.LENGTH_SHORT).show();
        check(a, onChange, true);
    }

    private static void check(Activity a, Runnable onChange, boolean force) {
        if (busy) return;
        JSONObject all = all(a);
        final List<String[]> due = new ArrayList<>();
        long now = System.currentTimeMillis();
        for (Iterator<String> it = all.keys(); it.hasNext(); ) {
            String k = it.next();
            JSONObject o = all.optJSONObject(k);
            if (o == null || o.optString("url").isEmpty() || "ended".equals(o.optString("state"))) continue;
            if (!force && now - o.optLong("at") < EVERY_MS) continue;
            due.add(new String[]{k, o.optString("url")});
        }
        if (due.isEmpty()) return;
        busy = true;
        String code = epJs(a);
        if (code == null) { busy = false; return; }
        // 看不见的网页（1×1，放在界面最下面）：一部一部打开，读选集
        final WebView w = new WebView(a);
        w.getSettings().setJavaScriptEnabled(true);
        w.getSettings().setDomStorageEnabled(true);
        w.getSettings().setMediaPlaybackRequiresUserGesture(true); // 不自己出声
        w.setAlpha(0f);
        ViewGroup root = a.findViewById(android.R.id.content);
        try { root.addView(w, new ViewGroup.LayoutParams(1, 1)); } catch (Exception ignored) { }
        final Handler h = new Handler(Looper.getMainLooper());
        final int[] i = {0};
        final boolean[] changed = {false};
        final int[] fails = {0}; // 打不开网页的
        final Runnable[] next = new Runnable[1];
        next[0] = () -> {
            if (i[0] >= due.size() || a.isFinishing()) {
                try { root.removeView(w); w.destroy(); } catch (Exception ignored) { }
                busy = false;
                if (changed[0] && onChange != null && !a.isFinishing()) onChange.run();
                if (force && !a.isFinishing()) {
                    // 网页上的集数比列表里多的剧（和“有 N 集新的 🔄”一样算）
                    int more = 0;
                    JSONObject now2 = all(a);
                    synchronized (have) { for (java.util.Map.Entry<String, Integer> e : have.entrySet()) { JSONObject o = now2.optJSONObject(e.getKey()); if (o != null && o.optInt("total") > e.getValue()) more++; } }
                    String m = more > 0 ? Tr.t("查完了：") + more + Tr.t(" 部剧有新出的集，点那一组的“有 N 集新的 🔄”就开始下载") : Tr.t("查完了：没有新出的集");
                    if (fails[0] > 0) m += Tr.t("；") + fails[0] + Tr.t(" 部打不开网页（网址可能换了，用浏览器打开一次这部剧的网页再刷新）");
                    int unk = unknown(a);
                    if (unk > 0) m += Tr.t("；") + unk + Tr.t(" 部不知道是从哪个网页下的（用 DM 浏览器打开一次那部剧的网页，再点 🔄）");
                    Tr.toast(a, m, android.widget.Toast.LENGTH_LONG).show();
                }
                return;
            }
            final String[] d = due.get(i[0]++).clone(); // d[1] 换成新网址时改它
            final boolean[] altTried = {false};
            final boolean[] done = {false};
            final int[] tries = {0};
            final Runnable[] scan = new Runnable[1];
            final Runnable finish = () -> { if (!done[0]) { done[0] = true; h.post(next[0]); } };
            scan[0] = () -> w.evaluateJavascript(code + ";dmEpScan()", res -> {
                if (done[0]) return;
                try {
                    String js = new org.json.JSONTokener(res).nextValue().toString();
                    JSONObject o = new JSONObject(js);
                    if (o.optInt("total") >= 2) {
                        JSONObject old = get(a, d[0]);
                        if (old == null || o.optInt("total") > old.optInt("total") || !o.optString("state").equals(old.optString("state"))) changed[0] = true;
                        save(a, d[0], altTried[0] ? d[1] : null, o.optInt("total"), o.optString("state")); // 用新网址打开的：记下新网址
                        com.dm.core.DmLog.w("连续剧更新：" + d[0] + " 网页上 " + o.optInt("total") + " 集（" + o.optString("state") + "）" + d[1]);
                        finish.run();
                        return;
                    }
                } catch (Exception ignored) { }
                if (++tries[0] < 4) { h.postDelayed(scan[0], 2000); return; }
                // 这类网站常常换网址：打不开就用浏览记录里同一个网页的新网址再试一次
                String alt = altTried[0] ? null : altUrl(a, d[1]);
                altTried[0] = true;
                if (alt != null) { tries[0] = 0; d[1] = alt; w.loadUrl(alt); return; }
                fails[0]++;
                com.dm.core.DmLog.w("连续剧更新：" + d[0] + " 的网页打不开或没找到选集 " + d[1]);
                save(a, d[0], null, -1, null); finish.run(); // 打不开：过 6 小时再试
            });
            w.setWebViewClient(new WebViewClient() {
                @Override public void onPageFinished(WebView v, String u) { h.postDelayed(scan[0], 2500); }
            });
            h.postDelayed(() -> { if (!done[0]) { save(a, d[0], null, -1, null); finish.run(); } }, 45000);
            w.loadUrl(d[1]);
        };
        h.post(next[0]);
    }

    /** 网址换了：在 DM 浏览器的浏览记录里找同一个网页（路径一样，例如 /video/17055/）最近用的网址；没有就找同一类网页（/video/数字/） */
    static String altUrl(Context c, String url) {
        try {
            android.net.Uri u = android.net.Uri.parse(url);
            String host = u.getHost(), path = u.getPath() == null ? "/" : u.getPath();
            org.json.JSONArray h = new org.json.JSONArray(c.getSharedPreferences("browser", Context.MODE_PRIVATE).getString("history", "[]"));
            String pat = java.util.regex.Pattern.quote(path).replaceAll("\\d+", "\\\\E\\\\d+\\\\Q");
            for (int pass = 0; pass < 2; pass++) {
                for (int i = 0; i < h.length(); i++) {
                    JSONObject o = h.optJSONObject(i);
                    if (o == null) continue;
                    android.net.Uri x = android.net.Uri.parse(o.optString("url"));
                    if (x.getHost() == null || x.getHost().equals(host) || x.getPath() == null) continue;
                    if (pass == 0 ? x.getPath().equals(path) : x.getPath().matches(pat)) return x.getScheme() + "://" + x.getHost() + path + (u.getQuery() != null ? "?" + u.getQuery() : "");
                }
            }
        } catch (Exception ignored) { }
        return null;
    }

    private static String epJs(Context c) {
        try (java.io.InputStream in = c.getAssets().open("episodes.js")) {
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) bo.write(buf, 0, n);
            return bo.toString("UTF-8").replaceAll("(?m)^if \\(typeof module.*$", "");
        } catch (Exception e) {
            return null;
        }
    }
}
