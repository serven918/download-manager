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
    public static final String CH_PROGRESS = "progress";
    public static final String CH_DONE = "done";
    private static DmApp instance;
    private TaskManager manager;
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        Ui.loadTheme(this); // 经典 / 清新 风格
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
            manager.addListener(new TaskManager.Listener() {
                @Override public void onUpdate() { }
                @Override public void onCompleted(Task t) {
                    // 让相册、文件管理器能看到下载好的文件
                    android.media.MediaScannerConnection.scanFile(DmApp.this, new String[]{new File(t.dir, t.filename).getAbsolutePath()}, null, null);
                }
                @Override public void onFailed(Task t) { }
            });
            manager.addListener(MultiJobs.listener(this)); // 多平台下载：下完合成、被拒时风控冷却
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
}
