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
    public static void adopt(Context c, java.util.Collection<String> groups) {
        JSONObject all = all(c);
        List<com.dm.core.Task> tasks;
        try { tasks = DmApp.get().manager().list(); } catch (Exception e) { return; }
        for (String g : groups) {
            if (g == null || g.length() < 2 || all.has(g)) continue;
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

    /** 到时间了就在后台查一遍还在更新的剧；查完有变化调 onChange（在界面线程） */
    public static void checkDue(Activity a, Runnable onChange) { check(a, onChange, false); }

    /** 手动“查更新”：不管 6 小时，马上查一遍还在更新的剧；查完提示几部有新的集 */
    public static void checkNow(Activity a, Runnable onChange) {
        if (busy) { Tr.toast(a, "正在查，等一下", android.widget.Toast.LENGTH_SHORT).show(); return; }
        int n = 0;
        JSONObject all = all(a);
        for (Iterator<String> it = all.keys(); it.hasNext(); ) { JSONObject o = all.optJSONObject(it.next()); if (o != null && !o.optString("url").isEmpty() && !"ended".equals(o.optString("state"))) n++; }
        if (n == 0) { Tr.toast(a, "没有要查的连续剧（全集下载过、还在更新的剧才查）", android.widget.Toast.LENGTH_LONG).show(); return; }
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
        final int[] more = {0}; // 集数变多了的剧
        final Runnable[] next = new Runnable[1];
        next[0] = () -> {
            if (i[0] >= due.size() || a.isFinishing()) {
                try { root.removeView(w); w.destroy(); } catch (Exception ignored) { }
                busy = false;
                if (changed[0] && onChange != null && !a.isFinishing()) onChange.run();
                if (force && !a.isFinishing()) Tr.toast(a, more[0] > 0 ? Tr.t("查完了：") + more[0] + Tr.t(" 部剧有新出的集，在“展开”前面点 🔄 下载") : Tr.t("查完了：没有新出的集"), android.widget.Toast.LENGTH_LONG).show();
                return;
            }
            final String[] d = due.get(i[0]++);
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
                        if (old != null && o.optInt("total") > old.optInt("total")) more[0]++;
                        save(a, d[0], null, o.optInt("total"), o.optString("state"));
                        finish.run();
                        return;
                    }
                } catch (Exception ignored) { }
                if (++tries[0] < 4) h.postDelayed(scan[0], 2000);
                else { save(a, d[0], null, -1, null); finish.run(); } // 打不开：过 6 小时再试
            });
            w.setWebViewClient(new WebViewClient() {
                @Override public void onPageFinished(WebView v, String u) { h.postDelayed(scan[0], 2500); }
            });
            h.postDelayed(() -> { if (!done[0]) { save(a, d[0], null, -1, null); finish.run(); } }, 45000);
            w.loadUrl(d[1]);
        };
        h.post(next[0]);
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
