package com.dm.app;

import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;

import com.dm.core.DmLog;
import com.dm.core.QuickTransfer;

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

    public static String myName() {
        String m = Build.MODEL == null ? "" : Build.MODEL;
        return m.isEmpty() ? "手机" : m;
    }

    /** 开始等着收（重复调用没关系） */
    public static synchronized void start(Context c) {
        if (qt != null) return;
        final Context app = c.getApplicationContext();
        QuickTransfer q = new QuickTransfer(myName(), "phone", DmApp.downloadDir(), new QuickTransfer.Listener() {
            @Override public boolean ask(String from, List<QuickTransfer.FileInfo> files, String ip) { return true; } // 直接收
            @Override public void progress(String from, String name, long got, long size) { for (Ui u : uis) h.post(() -> u.progress(from, name, got, size)); }
            @Override public void file(File f, String from) {
                DmApp.mediaChanged(app, f.getAbsolutePath()); // 播放器、“我的文件”里马上能看到
                for (Ui u : uis) h.post(() -> u.file(f, from));
            }
            @Override public void done(String from, int count) {
                h.post(() -> {
                    for (Ui u : uis) u.done(from, count);
                    Tr.toast(app, Tr.t("快传：收到 ") + from + Tr.t(" 发来的 ") + count + Tr.t(" 个文件（Download/DM，播放器里就能看到）"), Toast.LENGTH_LONG).show();
                });
            }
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
