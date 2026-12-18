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

    private static android.app.AlertDialog codeDlg;
    /** 别人要和这台手机配对：在现在的界面上显示 4 位配对码（code 是 null 就收起） */
    private static void showCode(String code, String from) {
        if (codeDlg != null) { try { codeDlg.dismiss(); } catch (Exception ignored) { } codeDlg = null; }
        if (code == null) return;
        android.app.Activity a = DmApp.top.get();
        if (a == null || a.isFinishing()) return;
        TextView big = new TextView(a);
        big.setText(code);
        big.setTextSize(40);
        big.setLetterSpacing(0.3f);
        big.setTypeface(android.graphics.Typeface.MONOSPACE, android.graphics.Typeface.BOLD);
        big.setGravity(android.view.Gravity.CENTER);
        big.setPadding(0, 30, 0, 10);
        codeDlg = new Tr.Builder(a).setTitle("快传配对")
                .setMessage(Tr.t("“") + from + Tr.t("”想和这台手机配对，配好以后它发的文件直接收。在“") + from + Tr.t("”上输入这个配对码（不是你自己的设备就不要告诉对方）："))
                .setView(big)
                .setPositiveButton("关闭", null)
                .show();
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
            @Override public void pairCode(String code, String from) { h.post(() -> showCode(code, from)); }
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
