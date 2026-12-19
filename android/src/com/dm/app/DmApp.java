package com.dm.app;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import com.dm.core.Task;
import com.dm.core.TaskManager;
import java.io.File;

/** 整个 App 共用一个下载管理器；有任务时启动前台服务，保证切到后台也能继续下载。 */
public final class DmApp extends Application {
    /** 现在在前面的界面（快传配对码要弹在这上面） */
    static java.lang.ref.WeakReference<android.app.Activity> top = new java.lang.ref.WeakReference<>(null);

    public static final String CH_PROGRESS = "progress";
    public static final String CH_DONE = "done";
    private static DmApp instance;
    private final java.util.WeakHashMap<android.app.Activity, Boolean> translated = new java.util.WeakHashMap<>();
    private TaskManager manager;
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        com.dm.core.DmLog.init(new java.io.File(getFilesDir(), "log"));
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> QuickHub.start(this), 1500); // 内网快传：DM 开着就能收
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> cleanMediaGhosts(this), 5000); // 媒体库里已经没了的文件的旧记录清掉
        android.content.SharedPreferences bp = getSharedPreferences("browser", MODE_PRIVATE);
        // 新加的默认过滤词：自己改过过滤词的也补进去（每个词只补一次，补过以后删掉也不会再加回来）
        java.util.Set<String> added = new java.util.HashSet<>(bp.getStringSet("titleJunkAdded", new java.util.HashSet<String>()));
        String junk = bp.getString("titleJunk", null);
        boolean changed = false;
        for (String w : new String[]{"黄果原创"}) {
            if (added.contains(w)) continue;
            added.add(w);
            changed = true;
            if (junk != null && !junk.isEmpty() && !com.dm.core.TitleClean.words(junk).contains(w)) junk = junk + "，" + w;
        }
        if (changed) { android.content.SharedPreferences.Editor e = bp.edit().putStringSet("titleJunkAdded", added); if (junk != null) e.putString("titleJunk", junk); e.apply(); }
        com.dm.core.TitleClean.setWords(junk); // 文件名去掉的字
        com.dm.core.DmLog.w("===== DM 启动：安卓版 v" + BuildInfo.VERSION + " · Android " + android.os.Build.VERSION.RELEASE + " · " + android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL);
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((th, ex) -> {
            com.dm.core.DmLog.e("软件崩溃", ex);
            if (prev != null) prev.uncaughtException(th, ex);
        });
        Ui.loadTheme(this); // 经典 / 清新 风格
        Tr.init(this); // 界面语言：中文 / English / 한국어
        // 导入的广告拦截扩展规则（规则多时读取要几百毫秒，放到后台）
        new Thread(() -> com.dm.core.ExtRules.init(new java.io.File(getFilesDir(), "extrules")), "dm-extrules").start();
        // 清新风格：每个界面打开时叠加清新主题（弹窗、开关、勾选框跟着换颜色）
        registerActivityLifecycleCallbacks(new ActivityLifecycleCallbacks() {
            @Override public void onActivityCreated(android.app.Activity a, android.os.Bundle b) {
                if (Ui.soft && !(a instanceof PlayerActivity)) a.getTheme().applyStyle(com.dm.downloader.R.style.SoftOverlay, true);
            }
            @Override public void onActivityStarted(android.app.Activity a) {
                // 英文、韩文界面：每个界面打开时装上自动翻译（每个界面只装一次）
                if (Tr.on() && !translated.containsKey(a)) { translated.put(a, Boolean.TRUE); Tr.watch(a); }
            }
            @Override public void onActivityResumed(android.app.Activity a) { top = new java.lang.ref.WeakReference<>(a); QuickHub.showPending(a); } // 后台时快传收到的：回来就弹“收到 N 个文件”
            @Override public void onActivityPaused(android.app.Activity a) { }
            @Override public void onActivityStopped(android.app.Activity a) { }
            @Override public void onActivitySaveInstanceState(android.app.Activity a, android.os.Bundle b) { }
            @Override public void onActivityDestroyed(android.app.Activity a) { }
        });
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            NotificationChannel p = new NotificationChannel(CH_PROGRESS, "下载进度", NotificationManager.IMPORTANCE_LOW);
            p.setDescription("正在下载时显示速度和进度");
            p.setShowBadge(false);
            nm.createNotificationChannel(p);
            NotificationChannel d = new NotificationChannel(CH_DONE, "下载完成", NotificationManager.IMPORTANCE_DEFAULT);
            d.setDescription("下载完成或出错时提醒，点一下打开文件");
            nm.createNotificationChannel(d);
        }
    }

    public static DmApp get() { return instance; }

    public static File downloadDir() {
        return new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "DM");
    }

    public synchronized TaskManager manager() {
        if (manager == null) {
            manager = new TaskManager(new File(getFilesDir(), "data"), downloadDir().getAbsolutePath());
            // 画面和声音分开的视频（Instagram 等）：画面下完后把声音合进去
            manager.postProcess = t -> AvMerge.addAudio(new File(t.dir, t.filename), t.audioUrl, t.headers, getCacheDir());
            manager.mediaChanged = paths -> mediaChanged(this, paths);
            // 定时开始：把下载服务打开（在后台也能下）
            manager.scheduleListener = start -> { if (start) new android.os.Handler(android.os.Looper.getMainLooper()).post(this::ensureService); };
            manager.addListener(new TaskManager.Listener() {
                @Override public void onUpdate() { }
                @Override public void onCompleted(Task t) {
                    // 让相册、文件管理器能看到下载好的文件
                    android.media.MediaScannerConnection.scanFile(DmApp.this, new String[]{new File(t.dir, t.filename).getAbsolutePath()}, null, null);
                }
                @Override public void onFailed(Task t) { }
            });
        }
        return manager;
    }

    /** 有任务要下载时启动前台服务（必须在界面可见时调用） */
    public void ensureService() {
        main.post(() -> {
            if (!manager().isBusy() || DownloadService.running) return;
            Intent i = new Intent(this, DownloadService.class);
            try {
                if (Build.VERSION.SDK_INT >= 26) startForegroundService(i); else startService(i);
            } catch (Exception ignored) { /* 后台时系统可能不允许，回到界面会再启动 */ }
        });
    }

    public static float dp(Context c, float v) { return v * c.getResources().getDisplayMetrics().density; }

    /** 文件删掉了、改名了、新加了：让手机的媒体库（“我的文件”、相册）更新。扫一个已经不存在的路径，媒体库就把它的旧记录去掉 */
    public static void mediaChanged(android.content.Context c, String... paths) {
        if (paths == null || paths.length == 0) return;
        try { android.media.MediaScannerConnection.scanFile(c.getApplicationContext(), paths, null, null); } catch (Exception ignored) { }
    }

    /** 媒体库里 DM 文件夹下“文件已经没了”的旧记录：清掉（以前删除、改名时没告诉媒体库留下的） */
    public static void cleanMediaGhosts(android.content.Context c) {
        new Thread(() -> {
            java.util.List<String> gone = new java.util.ArrayList<>();
            String dir = downloadDir().getAbsolutePath();
            try (android.database.Cursor cur = c.getContentResolver().query(android.provider.MediaStore.Files.getContentUri("external"),
                    new String[]{android.provider.MediaStore.MediaColumns.DATA}, android.provider.MediaStore.MediaColumns.DATA + " LIKE ?", new String[]{dir + "/%"}, null)) {
                while (cur != null && cur.moveToNext()) {
                    String p = cur.getString(0);
                    if (p != null && !new File(p).exists()) gone.add(p);
                }
            } catch (Exception e) { com.dm.core.DmLog.w("整理媒体库出错（不影响使用）：" + e); }
            if (!gone.isEmpty()) {
                com.dm.core.DmLog.w("媒体库里已经没了的旧记录：清掉 " + gone.size() + " 个");
                mediaChanged(c, gone.toArray(new String[0]));
            }
        }, "DM-整理媒体库").start();
    }
}
