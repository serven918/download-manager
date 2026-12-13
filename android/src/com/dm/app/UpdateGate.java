package com.dm.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Handler;
import android.os.Looper;
import android.widget.Button;
import com.dm.core.Http;
import com.dm.core.Updater;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;

/**
 * 打开 DM 时检查更新：GitHub 上有新版本就弹出不能关闭的更新窗口，必须更新。
 * 网络不通、仓库读不到时不拦，照常使用。
 *
 * - 软件一直开着（在后台下载）时，每次回到界面距上次检查超过 10 分钟就再查一次，不会一直提示旧的新版本
 * - 点“立即更新”时再查一次最新版本：中间又发布了新版本，就直接下载最新的那个（跨几个版本都一样）
 * - 安装包自己单独下载（一个连接、不进下载列表），下载时界面不卡
 */
final class UpdateGate {
    private UpdateGate() {}

    private static long lastCheck;           // 上次检查的时间
    private static boolean checking;
    private static Updater.Info found;       // 检查到的新版本
    private static AlertDialog showing;
    private static Thread downloading;       // 正在下载的安装包
    private static volatile long dlDone, dlTotal, dlSpeed;
    private static volatile String dlError;
    private static volatile File dlFile;     // 下载好的安装包
    private static volatile String dlVersion;

    static void check(Activity a) {
        if (found != null) show(a);
        long now = System.currentTimeMillis();
        if (checking || now - lastCheck < 10 * 60 * 1000) return;
        checking = true;
        boolean first = lastCheck == 0;
        lastCheck = now;
        new Thread(() -> {
            try {
                Updater.Info r = Updater.check(BuildInfo.VERSION);
                a.runOnUiThread(() -> {
                    if (r.newer) {
                        // 发现更新的版本（比之前提示的还新）：换成最新的
                        boolean changed = found == null || Updater.cmp(r.latest, found.latest) > 0;
                        found = r;
                        if (changed && showing != null && showing.isShowing() && downloading == null) { showing.dismiss(); showing = null; }
                        show(a);
                    } else if (first) {
                        android.widget.Toast.makeText(a, "已是最新版本 v" + r.current, android.widget.Toast.LENGTH_SHORT).show();
                    }
                });
            } catch (Exception ignored) { /* 检查不到就不拦 */ }
            finally { checking = false; }
        }, "dm-update").start();
    }

    private static void show(Activity a) {
        if (a.isFinishing() || found == null) return;
        if (showing != null && showing.isShowing()) return;
        AlertDialog d = new AlertDialog.Builder(a)
                .setTitle("需要更新到新版本 v" + found.latest)
                .setMessage(notes())
                .setCancelable(false)
                .setNeutralButton("在 GitHub 查看", null)
                .setPositiveButton("立即更新", null)
                .create();
        d.setCanceledOnTouchOutside(false);
        d.setOnShowListener(x -> {
            d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> start(a, d));
            d.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v -> {
                try { a.startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(found.page))); } catch (Exception ignored) { }
            });
            if (downloading != null || dlFile != null) watch(a, d); // 已经在下载：继续显示进度
        });
        showing = d;
        d.show();
    }

    private static String notes() {
        StringBuilder sb = new StringBuilder("当前版本 v" + found.current + " 已不是最新，请更新后继续使用。\n");
        for (Updater.Entry e : found.notes) {
            sb.append("\nv").append(e.version).append("（").append(e.date).append("）\n");
            for (String it : e.items) sb.append("• ").append(it).append("\n");
        }
        return sb.toString().trim();
    }

    /** 点“立即更新”：先确认最新版本，再下载最新版本的安装包 */
    private static void start(Activity a, AlertDialog d) {
        Button go = d.getButton(AlertDialog.BUTTON_POSITIVE);
        go.setEnabled(false);
        go.setText("正在准备…");
        d.setMessage("正在确认最新版本…");
        dlError = null;
        dlFile = null;
        dlDone = 0;
        dlTotal = 0;
        dlSpeed = 0;
        downloading = new Thread(() -> {
            try {
                // 再查一次：中间又发布了新版本，就下最新的
                try {
                    Updater.Info r = Updater.check(BuildInfo.VERSION);
                    if (r.newer && Updater.cmp(r.latest, found.latest) >= 0) found = r;
                } catch (Exception ignored) { /* 查不到就用之前查到的 */ }
                final Updater.Info info = found;
                dlVersion = info.latest;
                a.runOnUiThread(() -> d.setTitle("正在更新到 v" + info.latest));
                File dir = DmApp.downloadDir();
                dir.mkdirs();
                // 删掉以前下载的旧安装包，免得点错
                File[] old = dir.listFiles((x, n) -> n.matches("DM-\\d+\\.\\d+\\.\\d+(\\s*\\(\\d+\\))?\\.apk(\\.part)?"));
                if (old != null) for (File f : old) if (!f.getName().equals("DM-" + info.latest + ".apk")) f.delete();
                File out = new File(dir, "DM-" + info.latest + ".apk");
                File part = new File(dir, out.getName() + ".part");
                IOExceptionRetry:
                for (int attempt = 0; ; attempt++) {
                    try {
                        download(info.apk, part);
                        break IOExceptionRetry;
                    } catch (java.io.IOException e) {
                        if (attempt >= 2) throw e;
                        Thread.sleep(1500);
                    }
                }
                if (out.exists()) out.delete();
                if (!part.renameTo(out)) throw new java.io.IOException("保存安装包失败");
                dlFile = out;
            } catch (Exception e) {
                dlError = e instanceof Http.HttpError && ((Http.HttpError) e).status == 404
                        ? "GitHub 上还没有这个版本的安装包，请稍后再试" : String.valueOf(e.getMessage());
            } finally {
                downloading = null;
            }
        }, "dm-update-dl");
        downloading.start();
        watch(a, d);
    }

    /** 单连接下载，记下进度（界面每半秒读一次） */
    private static void download(String url, File part) throws java.io.IOException {
        HttpURLConnection c = Http.open(url, null, null);
        dlTotal = c.getContentLengthLong();
        dlDone = 0;
        long t0 = System.currentTimeMillis(), b0 = 0;
        try (InputStream in = c.getInputStream(); FileOutputStream o = new FileOutputStream(part)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) {
                o.write(buf, 0, n);
                dlDone += n;
                long now = System.currentTimeMillis();
                if (now - t0 >= 1000) { dlSpeed = (dlDone - b0) * 1000 / (now - t0); t0 = now; b0 = dlDone; }
            }
        } finally {
            c.disconnect();
        }
        if (dlTotal > 0 && dlDone < dlTotal) throw new java.io.IOException("下载不完整");
    }

    /** 每半秒刷新一次进度；下完打开安装界面 */
    private static void watch(Activity a, AlertDialog d) {
        Button go = d.getButton(AlertDialog.BUTTON_POSITIVE);
        go.setEnabled(false);
        Handler h = new Handler(Looper.getMainLooper());
        h.post(new Runnable() {
            @Override public void run() {
                if (!d.isShowing()) return;
                if (dlFile != null) {
                    File f = dlFile;
                    d.setMessage("v" + dlVersion + " 下载完成。在接下来的安装界面里点“安装”或“更新”即可（第一次需要允许 DM 安装应用）。");
                    go.setText("安装");
                    go.setEnabled(true);
                    go.setOnClickListener(v -> install(a, f));
                    install(a, f);
                    return;
                }
                if (dlError != null && downloading == null) {
                    d.setMessage("下载失败：" + dlError + "\n可以点“重试”，或点“在 GitHub 查看”手动下载安装。");
                    go.setText("重试");
                    go.setEnabled(true);
                    go.setOnClickListener(v -> start(a, d));
                    return;
                }
                if (dlVersion != null && dlDone > 0) {
                    int pct = dlTotal > 0 ? (int) (dlDone * 100 / dlTotal) : 0;
                    d.setMessage("正在下载 v" + dlVersion + " 安装包… " + pct + "%（" + com.dm.core.Util.fmtBytes(dlDone)
                            + (dlTotal > 0 ? " / " + com.dm.core.Util.fmtBytes(dlTotal) : "") + (dlSpeed > 0 ? "，" + com.dm.core.Util.fmtBytes(dlSpeed) + "/s" : "") + "）");
                    go.setText("正在下载…");
                }
                h.postDelayed(this, 500);
            }
        });
    }

    private static void install(Activity a, File f) {
        try { a.startActivity(Actions.viewIntent(a, f)); }
        catch (Exception e) { android.widget.Toast.makeText(a, "无法打开安装界面，请到“Download/DM”文件夹里点开 " + f.getName() + " 安装", android.widget.Toast.LENGTH_LONG).show(); }
    }
}
