package com.dm.app;

import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;

import com.dm.core.DmLog;
import com.dm.core.QuickTransfer;

import android.widget.TextView;

import java.io.File;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * 内网快传的接收：DM 一打开就开始等（不用先打开“快传”界面），别人发来的直接收（不用点“接收”，用户要求），
 * 放进 Download/DM，收完提示一下。快传界面打开时接到这里看进度、收到的文件。
 */
public final class QuickHub {
    private QuickHub() { }

    /** 快传界面：看接收进度和收到的文件 */
    public interface Ui {
        void progress(String from, String name, long got, long size);
        void file(File f, String from);
        void done(String from, int count);
    }

    private static QuickTransfer qt;
    private static final List<Ui> uis = new CopyOnWriteArrayList<>();
    private static final Handler h = new Handler(Looper.getMainLooper());

    public static QuickTransfer get() { return qt; }
    public static void addUi(Ui u) { uis.add(u); }
    public static void removeUi(Ui u) { uis.remove(u); }

    // ---------- 通知栏里的进度条：不管在哪个界面都看得到（收、发都显示） ----------
    private static final int NOTI_RECV = 47124, NOTI_SEND = 47125;
    private static long lastNoti;
    private static Context appCtx;
    private static final Runnable hideRecv = () -> { if (appCtx != null) hideProgress(appCtx, false); };
    /** 显示 / 更新快传进度（send：发送；done、total 是字节数） */
    public static void showProgress(Context c, boolean send, String title, long done, long total) {
        long now = System.currentTimeMillis();
        if (done < total && now - lastNoti < 400) return; // 太频繁通知栏会卡
        lastNoti = now;
        try {
            Context app = c.getApplicationContext();
            android.app.Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new android.app.Notification.Builder(app, DmApp.CH_PROGRESS) : new android.app.Notification.Builder(app);
            int pct = total > 0 ? (int) (done * 100 / total) : 0;
            b.setSmallIcon(com.dm.downloader.R.drawable.ic_stat_dm).setColor(com.dm.app.Ui.PRIMARY)
                    .setContentTitle(title)
                    .setContentText(total > 0 ? com.dm.core.Util.fmtBytes(done) + " / " + com.dm.core.Util.fmtBytes(total) + " · " + pct + "%" : "")
                    .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
                    .setProgress(100, pct, total <= 0)
                    .setContentIntent(android.app.PendingIntent.getActivity(app, 7, new android.content.Intent(app, QuickActivity.class).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK), android.app.PendingIntent.FLAG_IMMUTABLE));
            ((android.app.NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE)).notify(send ? NOTI_SEND : NOTI_RECV, b.build());
        } catch (Exception ignored) { }
    }
    public static void hideProgress(Context c, boolean send) {
        try { ((android.app.NotificationManager) c.getApplicationContext().getSystemService(Context.NOTIFICATION_SERVICE)).cancel(send ? NOTI_SEND : NOTI_RECV); } catch (Exception ignored) { }
    }

    public static String myName() {
        String m = Build.MODEL == null ? "" : Build.MODEL;
        return m.isEmpty() ? "手机" : m;
    }

    private static QuickTransfer.Pairs pairStore;
    /** 快传配对记录（和电脑一样）：存在 qtpairs 里，{id, pairs:{对方编号:{key,name,at}}} */
    public static synchronized QuickTransfer.Pairs pairs(Context c) {
        if (pairStore != null) return pairStore;
        final android.content.SharedPreferences sp = c.getApplicationContext().getSharedPreferences("qtpairs", Context.MODE_PRIVATE);
        if (sp.getString("id", "").isEmpty()) {
            byte[] b = new byte[8];
            new java.security.SecureRandom().nextBytes(b);
            StringBuilder sb = new StringBuilder();
            for (byte x : b) sb.append(String.format(java.util.Locale.ROOT, "%02x", x));
            sp.edit().putString("id", sb.toString()).apply();
        }
        pairStore = new QuickTransfer.Pairs() {
            org.json.JSONObject all() { try { return new org.json.JSONObject(sp.getString("pairs", "{}")); } catch (Exception e) { return new org.json.JSONObject(); } }
            @Override public String id() { return sp.getString("id", ""); }
            @Override public synchronized String key(String pid) { org.json.JSONObject o = all().optJSONObject(pid); return o == null ? null : o.optString("key", null); }
            @Override public synchronized void add(String pid, String name, String key) {
                try { org.json.JSONObject a = all(); a.put(pid, new org.json.JSONObject().put("key", key).put("name", name == null || name.isEmpty() ? "对方" : name).put("at", System.currentTimeMillis())); sp.edit().putString("pairs", a.toString()).apply(); } catch (Exception ignored) { }
            }
            @Override public synchronized void remove(String pid) { org.json.JSONObject a = all(); a.remove(pid); sp.edit().putString("pairs", a.toString()).apply(); }
        };
        return pairStore;
    }
    /** 已配对的设备：{编号, 名字} */
    public static java.util.List<String[]> pairList(Context c) {
        java.util.List<String[]> out = new java.util.ArrayList<>();
        try {
            org.json.JSONObject a = new org.json.JSONObject(c.getApplicationContext().getSharedPreferences("qtpairs", Context.MODE_PRIVATE).getString("pairs", "{}"));
            for (java.util.Iterator<String> it = a.keys(); it.hasNext(); ) { String k = it.next(); out.add(new String[]{k, a.optJSONObject(k).optString("name")}); }
        } catch (Exception ignored) { }
        return out;
    }

    /**
     * 别人要和这台手机配对：在最前面的界面上弹出卡片“拒绝 / 接受”，等用户点（最多 2 分钟）。
     * DM 没在前面（看不到界面）就发一条通知，点通知打开 DM 再问。
     */
    private static int askPairUi(String from, String code) {
        final java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);
        final int[] ans = {-1};
        final android.app.Dialog[] dlg = {null};
        h.post(() -> {
            android.app.Activity a = DmApp.top.get();
            if (a == null || a.isFinishing() || a.isDestroyed()) { notifyPair(from); done.countDown(); return; }
            dlg[0] = pairCard(a, from, code, yes -> { ans[0] = yes ? 1 : 0; done.countDown(); });
        });
        try { done.await(2, java.util.concurrent.TimeUnit.MINUTES); } catch (InterruptedException ignored) { }
        h.post(() -> { if (dlg[0] != null) try { dlg[0].dismiss(); } catch (Exception ignored) { } });
        if (ans[0] == 0) h.post(() -> { if (appCtx != null) Tr.toast(appCtx, Tr.t("已拒绝“") + from + Tr.t("”，3 分钟内它不能再来"), Toast.LENGTH_SHORT).show(); });
        return ans[0];
    }

    /** 配对卡片：圆形图标、标题、说明，下面红色“拒绝”、绿色“接受” */
    static android.app.Dialog pairCard(android.app.Activity a, String from, String code, java.util.function.Consumer<Boolean> cb) {
        android.app.Dialog d = new android.app.Dialog(a);
        d.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE);
        android.widget.LinearLayout box = new android.widget.LinearLayout(a);
        box.setOrientation(android.widget.LinearLayout.VERTICAL);
        box.setGravity(android.view.Gravity.CENTER_HORIZONTAL);
        int p = com.dm.app.Ui.dp(a, 24);
        box.setPadding(p, p, p, com.dm.app.Ui.dp(a, 18));
        box.setBackground(com.dm.app.Ui.gradient(0xFF2B2B4A, 0xFF1D1D33, com.dm.app.Ui.dp(a, 20)));
        TextView ic = new TextView(a);
        ic.setText("💻");
        ic.setTextSize(30);
        ic.setGravity(android.view.Gravity.CENTER);
        ic.setBackground(com.dm.app.Ui.gradient(0xFF6D5CFF, 0xFFE5484D, com.dm.app.Ui.dp(a, 32)));
        box.addView(ic, new android.widget.LinearLayout.LayoutParams(com.dm.app.Ui.dp(a, 64), com.dm.app.Ui.dp(a, 64)));
        TextView t = com.dm.app.Ui.text(a, Tr.t("快传配对"), 19, android.graphics.Color.WHITE, true);
        t.setGravity(android.view.Gravity.CENTER);
        box.addView(t, com.dm.app.Ui.margins(new android.widget.LinearLayout.LayoutParams(-1, -2), a, 0, 12, 0, 6));
        if (code != null && !code.isEmpty()) {
            // 配对码：两边屏幕上一样就是对的设备
            TextView cd = com.dm.app.Ui.text(a, code, 38, android.graphics.Color.WHITE, true);
            cd.setGravity(android.view.Gravity.CENTER);
            cd.setLetterSpacing(0.35f);
            cd.setTypeface(android.graphics.Typeface.MONOSPACE, android.graphics.Typeface.BOLD);
            box.addView(cd, new android.widget.LinearLayout.LayoutParams(-1, -2));
            TextView cl = com.dm.app.Ui.text(a, Tr.t("配对码"), 11, 0xFF9B9BC0, false);
            cl.setGravity(android.view.Gravity.CENTER);
            box.addView(cl, com.dm.app.Ui.margins(new android.widget.LinearLayout.LayoutParams(-1, -2), a, 0, 0, 0, 10));
        }
        TextView m = com.dm.app.Ui.text(a, Tr.t("“") + from + Tr.t("”想和这台手机配对。") + "\n" + (code != null && !code.isEmpty() ? Tr.t("对方屏幕上的配对码也是这 4 个数字的话，点“接受”。") : "") + Tr.t("接受以后，它发来的文件直接收。") + "\n" + Tr.t("不认识的设备请点“拒绝”（3 分钟内它不能再来）。"), 13.5f, 0xFFC8C8E0, false);
        m.setGravity(android.view.Gravity.CENTER);
        m.setLineSpacing(0, 1.3f);
        box.addView(m, com.dm.app.Ui.margins(new android.widget.LinearLayout.LayoutParams(-1, -2), a, 0, 0, 0, 18));
        android.widget.LinearLayout btns = new android.widget.LinearLayout(a);
        final boolean[] answered = {false};
        for (int k = 0; k < 2; k++) {
            final boolean yes = k == 1;
            TextView b = com.dm.app.Ui.text(a, Tr.t(yes ? "接受" : "拒绝"), 15, android.graphics.Color.WHITE, true);
            b.setGravity(android.view.Gravity.CENTER);
            b.setPadding(0, com.dm.app.Ui.dp(a, 12), 0, com.dm.app.Ui.dp(a, 12));
            b.setBackground(yes ? com.dm.app.Ui.gradient(0xFF22C55E, 0xFF16A34A, com.dm.app.Ui.dp(a, 14)) : com.dm.app.Ui.round(0xFFE5484D, com.dm.app.Ui.dp(a, 14)));
            b.setOnClickListener(v -> { if (answered[0]) return; answered[0] = true; cb.accept(yes); try { d.dismiss(); } catch (Exception ignored) { } });
            android.widget.LinearLayout.LayoutParams lp = new android.widget.LinearLayout.LayoutParams(0, -2, 1);
            if (k == 0) lp.setMargins(0, 0, com.dm.app.Ui.dp(a, 10), 0);
            btns.addView(b, lp);
        }
        box.addView(btns, new android.widget.LinearLayout.LayoutParams(-1, -2));
        d.setContentView(box);
        d.setCancelable(false);
        if (d.getWindow() != null) {
            d.getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(0));
            d.getWindow().setLayout(Math.min(com.dm.app.Ui.dp(a, 340), a.getResources().getDisplayMetrics().widthPixels - com.dm.app.Ui.dp(a, 40)), -2);
        }
        d.show();
        return d;
    }

    /** DM 不在前面：发通知，点了打开快传界面（对方过一会儿再发就会弹出卡片） */
    private static void notifyPair(String from) {
        if (appCtx == null) return;
        try {
            android.app.Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new android.app.Notification.Builder(appCtx, DmApp.CH_PROGRESS) : new android.app.Notification.Builder(appCtx);
            b.setSmallIcon(com.dm.downloader.R.drawable.ic_stat_dm).setContentTitle(Tr.t("快传配对"))
                    .setContentText(Tr.t("“") + from + Tr.t("”想和这台手机配对，打开 DM 再让对方发一次")).setAutoCancel(true)
                    .setContentIntent(android.app.PendingIntent.getActivity(appCtx, 8, new android.content.Intent(appCtx, QuickActivity.class).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK), android.app.PendingIntent.FLAG_IMMUTABLE));
            ((android.app.NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE)).notify(47126, b.build());
        } catch (Exception ignored) { }
    }

    /** 开始等着收（重复调用没关系） */
    public static synchronized void start(Context c) {
        if (qt != null) return;
        final Context app = c.getApplicationContext();
        appCtx = app;
        QuickTransfer q = new QuickTransfer(myName(), "phone", DmApp.downloadDir(), new QuickTransfer.Listener() {
            @Override public boolean ask(String from, List<QuickTransfer.FileInfo> files, String ip) { return true; } // 直接收
            @Override public void progress(String from, String name, long got, long size) {
                showProgress(app, false, Tr.t("快传：正在接收（来自 ") + from + "）" + name, got, size);
                // 对方断了、很久没动静：把通知栏的进度条收起来
                h.removeCallbacks(hideRecv);
                h.postDelayed(hideRecv, 5 * 60 * 1000);
                for (Ui u : uis) h.post(() -> u.progress(from, name, got, size));
            }
            @Override public void file(File f, String from) {
                DmApp.mediaChanged(app, f.getAbsolutePath()); // 播放器、“我的文件”里马上能看到
                for (Ui u : uis) h.post(() -> u.file(f, from));
            }
            @Override public void done(String from, int count) {
                hideProgress(app, false);
                h.post(() -> {
                    for (Ui u : uis) u.done(from, count);
                    Tr.toast(app, Tr.t("快传：收到 ") + from + Tr.t(" 发来的 ") + count + Tr.t(" 个文件（Download/DM，播放器里就能看到）"), Toast.LENGTH_LONG).show();
                });
            }
        });
        q.setPairs(pairs(app), new QuickTransfer.PairListener() {
            @Override public int askPair(String from, String code) { return askPairUi(from, code); }
            @Override public void paired(String from) { h.post(() -> Tr.toast(app, Tr.t("已和“") + from + Tr.t("”配对，以后它发的文件直接收"), Toast.LENGTH_LONG).show()); }
        });
        new Thread(() -> {
            try {
                q.start();
                synchronized (QuickHub.class) { qt = q; }
                DmLog.w("快传：开始等着收，端口 " + q.port);
            } catch (Exception e) {
                DmLog.w("快传打不开：" + e);
            }
        }, "DM-快传-开始").start();
    }
}
