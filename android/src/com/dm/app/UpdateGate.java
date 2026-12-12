package com.dm.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Handler;
import android.os.Looper;
import android.widget.Button;
import com.dm.core.Task;
import com.dm.core.Updater;
import java.io.File;

/**
 * 打开 DM 时检查更新：GitHub 上有新版本就弹出不能关闭的更新窗口，必须更新。
 * 网络不通、仓库读不到时不拦，照常使用。
 */
final class UpdateGate {
    private UpdateGate() {}

    private static boolean checked;          // 这次打开软件已经检查过
    private static Updater.Info found;       // 检查到的新版本
    private static String taskId;            // 正在下载的新版安装包
    private static AlertDialog showing;

    static void check(Activity a) {
        if (found != null) { show(a); return; }
        if (checked) return;
        checked = true;
        new Thread(() -> {
            try {
                Updater.Info r = Updater.check(BuildInfo.VERSION);
                if (r.newer) { found = r; a.runOnUiThread(() -> show(a)); }
                else a.runOnUiThread(() -> android.widget.Toast.makeText(a, "已是最新版本 v" + r.current, android.widget.Toast.LENGTH_SHORT).show());
            } catch (Exception ignored) { /* 检查不到就不拦 */ }
        }, "dm-update").start();
    }

    private static void show(Activity a) {
        if (a.isFinishing() || found == null) return;
        if (showing != null && showing.isShowing()) return;
        StringBuilder sb = new StringBuilder("当前版本 v" + found.current + " 已不是最新，请更新后继续使用。\n");
        for (Updater.Entry e : found.notes) {
            sb.append("\nv").append(e.version).append("（").append(e.date).append("）\n");
            for (String it : e.items) sb.append("• ").append(it).append("\n");
        }
        AlertDialog d = new AlertDialog.Builder(a)
                .setTitle("需要更新到新版本 v" + found.latest)
                .setMessage(sb.toString().trim())
                .setCancelable(false)
                .setNeutralButton("在 GitHub 查看", null)
                .setPositiveButton("立即更新", null)
                .create();
        d.setCanceledOnTouchOutside(false);
        d.setOnShowListener(x -> {
            Button go = d.getButton(AlertDialog.BUTTON_POSITIVE);
            go.setOnClickListener(v -> start(a, d));
            d.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v -> {
                try { a.startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(found.page))); } catch (Exception ignored) { }
            });
            if (taskId != null) start(a, d); // 已经在下载：继续显示进度
        });
        showing = d;
        d.show();
    }

    /** 在 DM 里下载新版 apk，显示进度，下完打开安装界面 */
    private static void start(Activity a, AlertDialog d) {
        com.dm.core.TaskManager m = DmApp.get().manager();
        Task t = taskId == null ? null : m.find(taskId);
        if (t == null || Task.ERROR.equals(t.state)) {
            if (t != null) m.remove(java.util.Collections.singletonList(t.id), true);
            t = m.add(found.apk, "DM-" + found.latest + ".apk", null, 8, null, null, true);
            taskId = t.id;
            DmApp.get().ensureService();
        }
        Button go = d.getButton(AlertDialog.BUTTON_POSITIVE);
        go.setEnabled(false);
        Handler h = new Handler(Looper.getMainLooper());
        h.post(new Runnable() {
            @Override public void run() {
                if (!d.isShowing()) return;
                Task x = m.find(taskId);
                if (x == null) return;
                if (Task.DONE.equals(x.state)) {
                    d.setMessage("下载完成。在接下来的安装界面里点“安装”或“更新”即可（第一次需要允许 DM 安装应用）。");
                    go.setText("安装");
                    go.setEnabled(true);
                    go.setOnClickListener(v -> install(a, x));
                    install(a, x);
                    return;
                }
                if (Task.ERROR.equals(x.state)) {
                    d.setMessage("下载失败：" + x.error + "\n可以点“重试”，或点“在 GitHub 查看”手动下载安装。");
                    go.setText("重试");
                    go.setEnabled(true);
                    go.setOnClickListener(v -> start(a, d));
                    return;
                }
                long size = x.displaySize();
                int pct = size > 0 ? (int) (x.downloaded * 100 / size) : 0;
                d.setMessage("正在下载新版安装包… " + pct + "%" + (x.speed > 0 ? "（" + com.dm.core.Util.fmtBytes((long) x.speed) + "/s）" : ""));
                go.setText("正在下载…");
                h.postDelayed(this, 500);
            }
        });
    }

    private static void install(Activity a, Task t) {
        File f = new File(t.dir, t.filename);
        try { a.startActivity(Actions.viewIntent(a, f)); }
        catch (Exception e) { android.widget.Toast.makeText(a, "无法打开安装界面，请到“Download/DM”文件夹里点开 " + t.filename + " 安装", android.widget.Toast.LENGTH_LONG).show(); }
    }
}
