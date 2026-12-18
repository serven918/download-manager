package com.dm.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.dm.core.DmLog;
import com.dm.core.QuickTransfer;
import com.dm.core.Util;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * 内网快传（和电脑 DM-player 互相传视频）：打开这个界面时开始等待接收、每 3 秒找一次开着快传的设备；离开这个界面就停止。
 * 收到的文件放进 Download/DM，播放器列表里就能看到。播放器多选后点“快传”会带着选中的文件进来，点设备就直接发。
 */
public final class QuickActivity extends Activity {
    public static final String EXTRA_FILES = "files";
    private static final int PICK = 41;

    private final Handler h = new Handler(Looper.getMainLooper());
    private QuickTransfer qt;
    private LinearLayout devBox, recvBox;
    private TextView meText, progText, scanText;
    private ProgressBar progBar;
    private volatile boolean sending;
    private QuickTransfer.Device pickFor;
    private final List<File> received = new ArrayList<>();
    private ArrayList<String> preset; // 从播放器多选带进来的文件
    private boolean alive = true;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        preset = getIntent().getStringArrayListExtra(EXTRA_FILES);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); // 传文件时屏幕别黑
        LinearLayout page = Ui.col(this);
        if (Ui.soft) Ui.pageBg(page); else page.setBackgroundColor(0xFFF5F6F8);
        page.addView(Ui.topBar(this, Tr.t("内网快传")));
        ScrollView sv = new ScrollView(this);
        LinearLayout body = Ui.col(this);
        body.setPadding(Ui.dp(this, 16), Ui.dp(this, 10), Ui.dp(this, 16), Ui.dp(this, 24));
        sv.addView(body);
        page.addView(sv, Ui.lp(-1, 0, 1));

        body.addView(Ui.text(this, Tr.t("同一个 Wi-Fi 里的手机和电脑互相传视频，不经过网络、不限大小。对方也要打开“快传”（电脑：DM-player 顶部的“快传”）。"), 13, Ui.MUTED, false));
        meText = Ui.text(this, Tr.t("正在打开…"), 13, Ui.TEXT, false);
        meText.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        meText.setBackground(Ui.round(Ui.soft ? 0x14000000 : 0xFFEFF2F6, Ui.dp(this, 12)));
        body.addView(meText, Ui.margins(Ui.lp(-1, -2), this, 0, 12, 0, 0));
        if (preset != null && !preset.isEmpty()) {
            TextView pt = Ui.text(this, Tr.t("要发的：") + preset.size() + Tr.t(" 个文件。点下面的设备就发过去"), 14, Ui.ACCENT, true);
            body.addView(pt, Ui.margins(Ui.lp(-1, -2), this, 0, 12, 0, 0));
        }

        LinearLayout sec = Ui.row(this);
        sec.setGravity(Gravity.CENTER_VERTICAL);
        sec.addView(Ui.text(this, Tr.t("附近的设备"), 15, Ui.TEXT, true));
        scanText = Ui.text(this, Tr.t("　正在找…"), 12, Ui.MUTED, false);
        sec.addView(scanText);
        body.addView(sec, Ui.margins(Ui.lp(-1, -2), this, 0, 16, 0, 6));
        devBox = Ui.col(this);
        body.addView(devBox, Ui.lp(-1, -2));

        // 找不到时手动填地址
        LinearLayout man = Ui.row(this);
        man.setGravity(Gravity.CENTER_VERTICAL);
        EditText addr = new EditText(this);
        addr.setHint(Tr.t("找不到？填对方的地址，例如 192.168.1.5:50123"));
        addr.setTextSize(13);
        addr.setSingleLine(true);
        man.addView(addr, Ui.lp(0, -2, 1));
        TextView go = Ui.button(this, Tr.t("发文件"), false);
        go.setOnClickListener(v -> {
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("^\\s*(\\d{1,3}(?:\\.\\d{1,3}){3}):(\\d{2,5})\\s*$").matcher(addr.getText().toString());
            if (!m.find()) { Tr.toast(this, "地址的样子：192.168.1.5:50123（对方快传窗口里写着）", Toast.LENGTH_LONG).show(); return; }
            String ip = m.group(1);
            sendTo(new DeviceLite(ip, Integer.parseInt(m.group(2)), ip));
        });
        man.addView(go, Ui.lp(-2, -2));
        body.addView(man, Ui.margins(Ui.lp(-1, -2), this, 0, 8, 0, 0));

        progText = Ui.text(this, "", 13, Ui.TEXT, false);
        progText.setVisibility(View.GONE);
        body.addView(progText, Ui.margins(Ui.lp(-1, -2), this, 0, 12, 0, 4));
        progBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progBar.setMax(1000);
        progBar.setVisibility(View.GONE);
        body.addView(progBar, Ui.lp(-1, Ui.dp(this, 8)));

        body.addView(Ui.text(this, Tr.t("收到的文件"), 15, Ui.TEXT, true), Ui.margins(Ui.lp(-1, -2), this, 0, 18, 0, 6));
        recvBox = Ui.col(this);
        body.addView(recvBox, Ui.lp(-1, -2));
        renderRecv();
        setContentView(page);
        startService();
    }

    private String myName() {
        String m = Build.MODEL == null ? "" : Build.MODEL;
        return m.isEmpty() ? Tr.t("手机") : m;
    }

    private void startService() {
        new Thread(() -> {
            QuickTransfer q = new QuickTransfer(myName(), "phone", DmApp.downloadDir(), new QuickTransfer.Listener() {
                @Override public boolean ask(String from, List<QuickTransfer.FileInfo> files, String ip) { return askAccept(from, files); }
                @Override public void progress(String from, String name, long got, long size) { h.post(() -> showProg(Tr.t("正在接收（来自 ") + from + "）：" + name, got, size)); }
                @Override public void file(File f, String from) { DmApp.mediaChanged(QuickActivity.this, f.getAbsolutePath()); h.post(() -> { received.add(f); renderRecv(); }); }
                @Override public void done(String from, int count) {
                    h.post(() -> { showProg(null, 0, 0); Tr.toast(QuickActivity.this, Tr.t("收到 ") + from + Tr.t(" 发来的 ") + count + Tr.t(" 个文件，播放器里就能看到"), Toast.LENGTH_LONG).show(); });
                }
            });
            try {
                q.start();
            } catch (IOException e) {
                h.post(() -> meText.setText(Tr.t("快传打不开：") + e.getMessage()));
                return;
            }
            qt = q;
            List<String> ips = QuickTransfer.lanIPs();
            String addr = (ips.isEmpty() ? "?" : ips.get(0)) + ":" + q.port;
            DmLog.w("快传：开始等待 " + addr);
            h.post(() -> {
                if (!alive) { q.stop(); return; }
                meText.setText(Tr.t("本机：") + myName() + Tr.t("　地址 ") + addr + (q.udpOk ? "" : "\n" + Tr.t("自动发现用不了：让对方手动填上面的地址")));
                scanLoop();
            });
        }, "DM-快传-开始").start();
    }

    private void scanLoop() {
        if (!alive) return;
        new Thread(() -> {
            List<QuickTransfer.Device> ds = QuickTransfer.find(1200, QuickTransfer.UDP_PORT);
            List<String> mine = QuickTransfer.lanIPs();
            List<QuickTransfer.Device> out = new ArrayList<>();
            for (QuickTransfer.Device d : ds) if (!(mine.contains(d.host) && qt != null && d.port == qt.port)) out.add(d);
            h.post(() -> { renderDevices(out); h.postDelayed(this::scanLoop, 3000); });
        }, "DM-快传-找设备").start();
    }

    private static final class DeviceLite {
        final String host, name; final int port;
        DeviceLite(String host, int port, String name) { this.host = host; this.port = port; this.name = name; }
    }

    private void renderDevices(List<QuickTransfer.Device> ds) {
        if (!alive) return;
        devBox.removeAllViews();
        scanText.setText(ds.isEmpty() ? Tr.t("　正在找…（对方要打开快传）") : "");
        if (ds.isEmpty()) {
            devBox.addView(Ui.text(this, Tr.t("还没找到。电脑上打开 DM-player，点顶部的“快传”；或者在下面填对方的地址。"), 12, Ui.MUTED, false));
            return;
        }
        for (QuickTransfer.Device d : ds) {
            LinearLayout r = row("phone".equals(d.kind) ? "📱" : "💻", d.name, d.host);
            TextView b = Ui.button(this, Tr.t("发文件"), true);
            b.setOnClickListener(v -> sendTo(new DeviceLite(d.host, d.port, d.name)));
            r.addView(b, Ui.lp(-2, -2));
            devBox.addView(r, Ui.margins(Ui.lp(-1, -2), this, 0, 0, 0, 6));
        }
    }

    private LinearLayout row(String icon, String title, String sub) {
        LinearLayout r = Ui.row(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setPadding(Ui.dp(this, 10), Ui.dp(this, 8), Ui.dp(this, 8), Ui.dp(this, 8));
        r.setBackground(Ui.round(Ui.soft ? 0x0F000000 : Color.WHITE, Ui.dp(this, 12)));
        r.addView(Ui.text(this, icon, 20, Ui.TEXT, false), Ui.lp(Ui.dp(this, 34), -2));
        LinearLayout tx = Ui.col(this);
        TextView t = Ui.text(this, title, 14, Ui.TEXT, true);
        t.setSingleLine(true);
        t.setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
        tx.addView(t);
        tx.addView(Ui.text(this, sub, 11.5f, Ui.MUTED, false));
        r.addView(tx, Ui.lp(0, -2, 1));
        return r;
    }

    private void renderRecv() {
        recvBox.removeAllViews();
        if (received.isEmpty()) { recvBox.addView(Ui.text(this, Tr.t("别人发过来的会显示在这里，保存在 Download/DM，播放器里也能看到"), 12, Ui.MUTED, false)); return; }
        for (int i = received.size() - 1; i >= 0; i--) {
            File f = received.get(i);
            LinearLayout r = row("⬇", f.getName(), Util.fmtBytes(f.length()));
            TextView b = Ui.button(this, Tr.t("播放"), false);
            b.setOnClickListener(v -> { if (PlayerActivity.isMedia(f.getName())) PlayerActivity.playFile(this, f, null); else try { startActivity(Actions.viewIntent(this, f)); } catch (Exception ignored) { } });
            r.addView(b, Ui.lp(-2, -2));
            recvBox.addView(r, Ui.margins(Ui.lp(-1, -2), this, 0, 0, 0, 6));
        }
    }

    private void showProg(String text, long done, long total) {
        progText.setVisibility(text == null ? View.GONE : View.VISIBLE);
        progBar.setVisibility(text == null ? View.GONE : View.VISIBLE);
        if (text == null) return;
        progText.setText(text + (total > 0 ? "\n" + Util.fmtBytes(done) + " / " + Util.fmtBytes(total) : ""));
        progBar.setProgress(total > 0 ? (int) (done * 1000 / total) : 0);
    }

    /** 对方要发过来：弹框问（后台线程里等用户点） */
    private boolean askAccept(String from, List<QuickTransfer.FileInfo> files) {
        final boolean[] yes = {false};
        CountDownLatch l = new CountDownLatch(1);
        long total = 0;
        StringBuilder names = new StringBuilder();
        for (int i = 0; i < files.size(); i++) {
            total += files.get(i).size;
            if (i < 3) names.append(i > 0 ? "、" : "").append(files.get(i).name);
        }
        if (files.size() > 3) names.append(Tr.t(" 等 ")).append(files.size()).append(Tr.t(" 个"));
        final String msg = names + "\n\n" + Tr.t("共 ") + Util.fmtBytes(total);
        h.post(() -> {
            if (!alive) { l.countDown(); return; }
            new Tr.Builder(this).setTitle("“" + from + Tr.t("”想发给你 ") + files.size() + Tr.t(" 个文件"))
                    .setMessage(msg)
                    .setCancelable(false)
                    .setNegativeButton("不接收", (d, w) -> l.countDown())
                    .setPositiveButton("接收", (d, w) -> { yes[0] = true; l.countDown(); })
                    .show();
        });
        try { l.await(115, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
        return yes[0];
    }

    private DeviceLite target;

    private void sendTo(DeviceLite d) {
        if (sending) { Tr.toast(this, "正在发送，等发完再发", Toast.LENGTH_SHORT).show(); return; }
        if (preset != null && !preset.isEmpty()) {
            List<QuickTransfer.Source> list = new ArrayList<>();
            for (String p : preset) { File f = new File(p); if (f.isFile()) list.add(fileSource(f)); }
            doSend(d, list);
            return;
        }
        target = d;
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"video/*", "audio/*"})
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try { startActivityForResult(i, PICK); } catch (Exception e) { Tr.toast(this, "手机上没有选择文件的界面", Toast.LENGTH_SHORT).show(); }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != PICK || res != RESULT_OK || data == null || target == null) return;
        List<Uri> uris = new ArrayList<>();
        if (data.getClipData() != null) for (int i = 0; i < data.getClipData().getItemCount(); i++) uris.add(data.getClipData().getItemAt(i).getUri());
        else if (data.getData() != null) uris.add(data.getData());
        List<QuickTransfer.Source> list = new ArrayList<>();
        for (Uri u : uris) list.add(uriSource(u));
        if (!list.isEmpty()) doSend(target, list);
    }

    private QuickTransfer.Source fileSource(File f) {
        return new QuickTransfer.Source() {
            @Override public String name() { return f.getName(); }
            @Override public long size() { return f.length(); }
            @Override public InputStream open() throws IOException { return new FileInputStream(f); }
        };
    }

    private QuickTransfer.Source uriSource(Uri u) {
        String nm = "file";
        long sz = -1;
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
            if (c != null && c.moveToFirst()) { if (!c.isNull(0)) nm = c.getString(0); if (!c.isNull(1)) sz = c.getLong(1); }
        } catch (Exception ignored) { }
        final String fn = nm;
        final long fs = sz;
        return new QuickTransfer.Source() {
            @Override public String name() { return fn; }
            @Override public long size() { return fs; }
            @Override public InputStream open() throws IOException {
                InputStream in = getContentResolver().openInputStream(u);
                if (in == null) throw new IOException(Tr.t("打不开文件"));
                return in;
            }
        };
    }

    private void doSend(DeviceLite d, List<QuickTransfer.Source> files) {
        for (QuickTransfer.Source s : files) if (s.size() < 0) { Tr.toast(this, "读不到文件大小：" + s.name(), Toast.LENGTH_LONG).show(); return; }
        sending = true;
        showProg(Tr.t("等 ") + d.name + Tr.t(" 点“接收”…"), 0, 0);
        new Thread(() -> {
            String msg;
            try {
                QuickTransfer.Result r = QuickTransfer.send(d.host, d.port, myName(), files,
                        (i, n, name, sent, total) -> h.post(() -> showProg(Tr.t("正在发送 ") + (i + 1) + " / " + n + "：" + name, sent, total)));
                msg = r.ok ? Tr.t("已发给 ") + d.name + "：" + r.sent + Tr.t(" 个文件") : Tr.t(d.name + " 没有接收");
                DmLog.w("快传：发给 " + d.host + (r.ok ? " " + r.sent + " 个文件" : " 对方没接收"));
            } catch (Exception e) {
                msg = Tr.t("发送失败：") + e.getMessage();
                DmLog.w("快传：发送失败 " + e);
            }
            final String m = msg;
            h.post(() -> {
                sending = false;
                showProg(null, 0, 0);
                Tr.toast(this, m, Toast.LENGTH_LONG).show();
                if (preset != null && m.startsWith(Tr.t("已发给"))) preset = null; // 带进来的发完了，再点就是选别的文件
            });
        }, "DM-快传-发送").start();
    }

    @Override
    public void onBackPressed() {
        if (sending) { Tr.toast(this, "正在发送，等发完再关", Toast.LENGTH_SHORT).show(); return; }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        alive = false;
        h.removeCallbacksAndMessages(null);
        if (qt != null) { qt.stop(); DmLog.w("快传：停止等待"); }
        super.onDestroy();
    }
}
