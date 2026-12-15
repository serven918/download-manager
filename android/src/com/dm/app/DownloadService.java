package com.dm.app;

import com.dm.downloader.R;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import com.dm.core.Task;
import com.dm.core.TaskManager;
import com.dm.core.Util;
import java.io.File;
import java.util.List;

/** 前台服务：有任务时常驻，通知栏显示总速度和进度；下载完成单独通知，点一下打开文件。 */
public final class DownloadService extends Service implements TaskManager.Listener {
    static volatile boolean running;
    private static final int ID_PROGRESS = 1;
    private final Handler main = new Handler(Looper.getMainLooper());
    private long lastUpdate;
    private PowerManager.WakeLock wake;
    private android.net.wifi.WifiManager.WifiLock wifi;
    private TaskManager m;

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        m = DmApp.get().manager();
        Notification n = progressNotification();
        if (Build.VERSION.SDK_INT >= 29) startForeground(ID_PROGRESS, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(ID_PROGRESS, n);
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "DM:download");
        wake.setReferenceCounted(false);
        wake.acquire(6 * 60 * 60 * 1000L);
        // 下载时 Wi-Fi 不进入省电休眠（锁屏后下载不掉速、不断线）
        try {
            android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                wifi = wm.createWifiLock(Build.VERSION.SDK_INT >= 29 ? android.net.wifi.WifiManager.WIFI_MODE_FULL_HIGH_PERF : android.net.wifi.WifiManager.WIFI_MODE_FULL, "DM:download");
                wifi.setReferenceCounted(false);
                wifi.acquire();
            }
        } catch (Exception ignored) { }
        m.addListener(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        main.post(this::refresh);
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    private PendingIntent openApp() {
        Intent i = new Intent(this, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification.Builder builder(String channel) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, channel) : new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_stat_dm).setColor(Ui.PRIMARY);
        return b;
    }

    private Notification progressNotification() {
        List<Task> list = m.list();
        int active = 0, queued = 0;
        long total = 0, done = 0;
        double speed = 0;
        for (Task t : list) {
            if (Task.DOWNLOADING.equals(t.state)) {
                active++;
                speed += t.speed;
                long s = t.displaySize();
                if (s > 0) { total += s; done += Math.min(t.downloaded, s); }
            } else if (Task.QUEUED.equals(t.state)) queued++;
        }
        int pct = total > 0 ? (int) (done * 100 / total) : 0;
        String title = active > 0 ? "DM 正在下载 " + active + " 个任务" : queued > 0 ? "DM：" + queued + " 个任务排队中" : "DM";
        String text = "↓ " + Util.fmtBytes((long) speed) + "/s" + (total > 0 ? " · " + pct + "%" : "") + (queued > 0 && active > 0 ? " · " + queued + " 个排队" : "");
        return builder(DmApp.CH_PROGRESS)
                .setContentTitle(Tr.t(title))
                .setContentText(Tr.t(text))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setProgress(100, pct, total <= 0 && active > 0)
                .setContentIntent(openApp())
                .build();
    }

    private void refresh() {
        if (!running) return;
        if (!m.isBusy()) {
            stopForeground(true);
            stopSelf();
            return;
        }
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        nm.notify(ID_PROGRESS, progressNotification());
    }

    @Override
    public void onUpdate() {
        long now = System.currentTimeMillis();
        if (now - lastUpdate < 1000) return; // 通知栏最多每秒更新一次
        lastUpdate = now;
        main.post(this::refresh);
    }

    @Override
    public void onCompleted(Task t) {
        main.post(() -> {
            // 静默下载开着：下载完成也不弹通知
            if (m.flag("notifyOnComplete") && !m.flag("silentDownload")) {
                File f = new File(t.dir, t.filename);
                // 视频、音频：点通知用 DM 播放器播放；其他文件交给手机上的应用
                Intent view = PlayerActivity.isMedia(f.getName())
                        ? new Intent(this, PlayerActivity.class).putExtra(PlayerActivity.EXTRA_PATH, f.getAbsolutePath()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        : Actions.viewIntent(this, f);
                PendingIntent pi = PendingIntent.getActivity(this, t.id.hashCode(), view, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                Notification n = builder(DmApp.CH_DONE)
                        .setContentTitle(Tr.t("下载完成"))
                        .setContentText(Tr.t(t.filename + " · 点击打开"))
                        .setAutoCancel(true)
                        .setContentIntent(pi)
                        .build();
                ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).notify(t.id.hashCode(), n);
            }
            refresh();
        });
    }

    @Override
    public void onFailed(Task t) {
        main.post(() -> {
            Notification n = builder(DmApp.CH_DONE)
                    .setContentTitle(Tr.t("下载出错"))
                    .setContentText(Tr.t(t.filename + "：" + t.error))
                    .setAutoCancel(true)
                    .setContentIntent(openApp())
                    .build();
            ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).notify(t.id.hashCode(), n);
            refresh();
        });
    }

    @Override
    public void onDestroy() {
        running = false;
        m.removeListener(this);
        if (wake != null && wake.isHeld()) wake.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        super.onDestroy();
    }
}
