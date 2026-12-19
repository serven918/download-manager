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
    private LinearLayout ctlRow;
    private TextView pauseBtn;
    private volatile QuickTransfer.Control ctl = new QuickTransfer.Control();
    private volatile boolean sending;
    private QuickTransfer.Device pickFor;
    private final List<File> received = new ArrayList<>();
    private ArrayList<String> preset; // 从播放器多选带进来的文件
    private boolean alive = true;
    private LinearLayout pairBox;

    /** 已配对的设备，每个可以取消配对 */
    private void drawPairs() {
        if (pairBox == null) return;
        pairBox.removeAllViews();
        java.util.List<String[]> ps = QuickHub.pairList(this);
        if (ps.isEmpty()) { pairBox.addView(Ui.text(this, Tr.t("还没有。第一次发文件时会配对，配对过的设备以后直接收"), 12.5f, Ui.MUTED, false)); return; }
        for (String[] p : ps) {
            LinearLayout r = Ui.row(this);
            r.setGravity(android.view.Gravity.CENTER_VERTICAL);
            r.addView(Ui.text(this, "🔗  " + p[1], 14, Ui.TEXT, false), Ui.lp(0, -2, 1));
            TextView un = Ui.text(this, Tr.t("取消配对"), 13, 0xFFC0392B, true);
            un.setPadding(Ui.dp(this, 10), Ui.dp(this, 8), Ui.dp(this, 4), Ui.dp(this, 8));
            un.setOnClickListener(v -> new Tr.Builder(this).setMessage(Tr.t("取消和“") + p[1] + Tr.t("”的配对？以后它要发文件过来，要重新配对。"))
                    .setNegativeButton("不取消", null).setPositiveButton("取消配对", (d, w) -> { QuickHub.pairs(this).remove(p[0]); drawPairs(); }).show());
            r.addView(un);
            pairBox.addView(r, Ui.lp(-1, -2));
        }
    }
    private LinearLayout manRow;
    private TextView showMan;
    private int emptyScans;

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

        body.addView(Ui.text(this, Tr.t("同一个 Wi-Fi 里的手机和电脑互相传视频，不经过网络、不限大小。对方开着 DM 就能找到，发过去直接收，不用点接收。"), 13, Ui.MUTED, false));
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
        man.setVisibility(View.GONE); // 找了几次还没找到才显示
        manRow = man;
        showMan = Ui.text(this, Tr.t("找不到对方？手动填地址"), 13, Ui.ACCENT, false);
        showMan.setPadding(0, Ui.dp(this, 8), 0, Ui.dp(this, 4));
        showMan.setVisibility(View.GONE);
        showMan.setOnClickListener(v -> { man.setVisibility(View.VISIBLE); showMan.setVisibility(View.GONE); });
        body.addView(showMan);
        body.addView(man, Ui.margins(Ui.lp(-1, -2), this, 0, 8, 0, 0));

        progText = Ui.text(this, "", 13, Ui.TEXT, false);
        progText.setVisibility(View.GONE);
        body.addView(progText, Ui.margins(Ui.lp(-1, -2), this, 0, 12, 0, 4));
        progBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progBar.setMax(1000);
        progBar.setProgressDrawable(Ui.progressDrawable(this, Ui.GRAD_A, 0xFFEC4899, 0xFFE2E8F0, 0)); // 看得清的进度条
        progBar.setVisibility(View.GONE);
        body.addView(progBar, Ui.lp(-1, Ui.dp(this, 8)));
        // 发送时：暂停 / 继续、停止
        ctlRow = Ui.row(this);
        ctlRow.setGravity(android.view.Gravity.END);
        ctlRow.setVisibility(View.GONE);
        pauseBtn = Ui.text(this, Tr.t("暂停"), 14, Ui.ACCENT, true);
        pauseBtn.setPadding(Ui.dp(this, 14), Ui.dp(this, 8), Ui.dp(this, 14), Ui.dp(this, 8));
        pauseBtn.setOnClickListener(v -> {
            ctl.paused = !ctl.paused;
            pauseBtn.setText(Tr.t(ctl.paused ? "继续" : "暂停"));
            if (ctl.paused) progText.setText(Tr.t("已暂停，点“继续”接着发"));
        });
        TextView stopBtn = Ui.text(this, Tr.t("停止"), 14, 0xFFC0392B, true);
        stopBtn.setPadding(Ui.dp(this, 14), Ui.dp(this, 8), Ui.dp(this, 14), Ui.dp(this, 8));
        stopBtn.setOnClickListener(v -> ctl.stopped = true);
        ctlRow.addView(pauseBtn);
        ctlRow.addView(stopBtn);
        body.addView(ctlRow, Ui.lp(-1, -2));

        body.addView(Ui.text(this, Tr.t("已配对的设备"), 15, Ui.TEXT, true), Ui.margins(Ui.lp(-1, -2), this, 0, 18, 0, 6));
        pairBox = Ui.col(this);
        body.addView(pairBox, Ui.lp(-1, -2));
        drawPairs();
        body.addView(Ui.text(this, Tr.t("收到的文件"), 15, Ui.TEXT, true), Ui.margins(Ui.lp(-1, -2), this, 0, 18, 0, 6));
        recvBox = Ui.col(this);
        body.addView(recvBox, Ui.lp(-1, -2));
        renderRecv();
        setContentView(page);
        startService();
    }

    private String myName() { return QuickHub.myName(); }

    private final QuickHub.Ui ui = new QuickHub.Ui() {
        @Override public void progress(String from, String name, long got, long size) { showProg(Tr.t("正在接收（来自 ") + from + "）：" + name, got, size); }
        @Override public void file(File f, String from) { received.add(f); renderRecv(); }
        @Override public void done(String from, int count) { showProg(null, 0, 0); }
    };

    /** 接收一直在后台开着（QuickHub，DM 一打开就开始）：这里只显示本机地址、找设备、发文件 */
    private void startService() {
        QuickHub.start(this);
        QuickHub.addUi(ui);
        h.post(new Runnable() {
            int tries;
            @Override public void run() {
                if (!alive) return;
                QuickTransfer q = QuickHub.get();
                if (q == null && ++tries < 20) { h.postDelayed(this, 300); return; }
                qt = q;
                List<String> ips = QuickTransfer.lanIPs();
                String addr = (ips.isEmpty() ? "?" : ips.get(0)) + (q != null ? ":" + q.port : "");
                meText.setText(Tr.t("本机：") + myName() + Tr.t("　地址 ") + addr + (q == null ? "\n" + Tr.t("接收打不开（端口被占用？）") : q.udpOk ? "" : "\n" + Tr.t("自动发现用不了：让对方手动填上面的地址")));
                scanLoop();
            }
        });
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
        scanText.setText(ds.isEmpty() ? Tr.t("　正在找…") : "");
        emptyScans = ds.isEmpty() ? emptyScans + 1 : 0;
        if (manRow.getVisibility() != View.VISIBLE) showMan.setVisibility(emptyScans >= 3 ? View.VISIBLE : View.GONE);
        if (ds.isEmpty()) {
            devBox.addView(Ui.text(this, Tr.t("还没找到。请在电脑上打开 DM-player，并连同一个 Wi-Fi。"), 12, Ui.MUTED, false));
            return;
        }
        for (QuickTransfer.Device d : ds) {
            LinearLayout r = row("phone".equals(d.kind) ? "📱" : "💻", d.name, d.host);
            // “连接”：两边都弹出配对码，对方点“接受”就连好（以后发文件直接收）
            TextView c = Ui.button(this, Tr.t("连接"), false);
            c.setOnClickListener(v -> connect(new DeviceLite(d.host, d.port, d.name)));
            r.addView(c, Ui.margins(Ui.lp(-2, -2), this, 0, 0, 6, 0));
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
            b.setOnClickListener(v -> { if (PlayerActivity.isMedia(f.getName())) PlayerActivity.playFile(this, f, null); else if (f.getName().toLowerCase(java.util.Locale.ROOT).endsWith(".apk")) QuickHub.installApk(this, f); else try { startActivity(Actions.viewIntent(this, f)); } catch (Exception ignored) { } });
            r.addView(b, Ui.lp(-2, -2));
            recvBox.addView(r, Ui.margins(Ui.lp(-1, -2), this, 0, 0, 0, 6));
        }
    }

    private void showProg(String text, long done, long total) {
        progText.setVisibility(text == null ? View.GONE : View.VISIBLE);
        if (ctlRow != null) ctlRow.setVisibility(text != null && sending ? View.VISIBLE : View.GONE);
        if (ctl.paused && text != null && sending) return; // 暂停着：不刷新进度文字
        progBar.setVisibility(text == null ? View.GONE : View.VISIBLE);
        if (text == null) return;
        progText.setText(text + (total > 0 ? "\n" + Util.fmtBytes(done) + " / " + Util.fmtBytes(total) : ""));
        progBar.setProgress(total > 0 ? (int) (done * 1000 / total) : 0);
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
        ctl = new QuickTransfer.Control();
        final QuickTransfer.Control myCtl = ctl;
        if (pauseBtn != null) pauseBtn.setText(Tr.t("暂停"));
        showProg(Tr.t("正在连接 ") + d.name + "…", 0, 0);
        new Thread(() -> {
            String msg;
            try {
                QuickTransfer.Result r = QuickTransfer.send(d.host, d.port, myName(), QuickHub.pairs(this), files,
                        (i, n, name, sent, total) -> {
                            QuickHub.showProgress(this, true, Tr.t("快传：正在发给 ") + d.name + "（" + (i + 1) + " / " + n + "）", sent, total);
                            h.post(() -> showProg(Tr.t("正在发送 ") + (i + 1) + " / " + n + "：" + name, sent, total));
                        }, myCtl);
                QuickHub.hideProgress(this, true);
                if (r.needPair) {
                    // 还没配对：请对方点“接受”，配好了接着发
                    final String who = r.peerName.isEmpty() ? d.name : r.peerName;
                    h.post(() -> { sending = false; showProg(null, 0, 0); pairThenSend(d, files, who); });
                    return;
                }
                msg = r.ok ? Tr.t("已发给 ") + d.name + "：" + r.sent + Tr.t(" 个文件")
                        : r.stopped ? Tr.t("停止了：发完了 ") + r.sent + Tr.t(" 个，没发完的那个对方会删掉") : Tr.t(d.name + " 没有接收");
                DmLog.w("快传：发给 " + d.host + (r.ok ? " " + r.sent + " 个文件" : " 对方没接收"));
            } catch (Exception e) {
                QuickHub.hideProgress(this, true);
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

    /** 点“连接”：已经连好的就提示一下，没连的请对方配对 */
    private void connect(DeviceLite d) {
        new Thread(() -> {
            String[] hi;
            try { hi = QuickTransfer.hello(d.host, d.port); } catch (Exception e) { h.post(() -> Tr.toast(this, Tr.t("连不上 ") + d.name, Toast.LENGTH_SHORT).show()); return; }
            final String who = hi[1].isEmpty() ? d.name : hi[1];
            boolean ok = !hi[0].isEmpty() && QuickHub.pairs(this).key(hi[0]) != null;
            h.post(() -> { if (ok) Tr.toast(this, Tr.t("已经和“") + who + Tr.t("”连好了，可以直接发文件"), Toast.LENGTH_SHORT).show(); else pairThenSend(d, null, who); });
        }, "DM-快传-连接").start();
    }

    /** 和对方连接：对方屏幕上弹出 4 位配对码，这边输入；连好了接着发（files 是 null：只连接，不发） */
    private void pairThenSend(DeviceLite d, List<QuickTransfer.Source> files, String who) {
        if (!alive) return;
        new Thread(() -> {
            QuickTransfer.PairResult pr;
            String err = null;
            try { pr = QuickTransfer.pairRequest(d.host, d.port, QuickHub.pairs(this), myName()); } catch (Exception e) { pr = null; err = e.getMessage(); }
            final QuickTransfer.PairResult fr = pr;
            final String fe = err;
            h.post(() -> {
                if (!alive) return;
                if (fr == null) { Tr.toast(this, Tr.t("连接失败：") + fe, Toast.LENGTH_LONG).show(); return; }
                if (!fr.ok) {
                    Tr.toast(this, fr.blocked ? Tr.t("“") + who + Tr.t("”刚拒绝过，") + Math.max(1, (fr.wait + 59) / 60) + Tr.t(" 分钟后再试") : Tr.t("连接失败"), Toast.LENGTH_LONG).show();
                    return;
                }
                askCode(d, files, who, (files == null ? Tr.t("和“") + who + Tr.t("”连接（只要一次）。") : Tr.t("第一次发给“") + who + Tr.t("”，要先连接（只要一次）。"))
                        + Tr.t("“") + who + Tr.t("”的屏幕上弹出了 4 位配对码，请输入："));
            });
        }, "DM-快传-连接").start();
    }

    /** 输入对方屏幕上的配对码，连好了接着发 */
    private void askCode(DeviceLite d, List<QuickTransfer.Source> files, String who, String msg) {
        if (!alive) return;
        android.widget.EditText in = new android.widget.EditText(this);
        in.setInputType(android.text.InputType.TYPE_CLASS_NUMBER);
        in.setHint(Tr.t("4 位数字"));
        in.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(4)});
        in.setTextSize(24);
        in.setGravity(android.view.Gravity.CENTER);
        android.widget.FrameLayout box = new android.widget.FrameLayout(this);
        box.setPadding(Ui.dp(this, 20), Ui.dp(this, 4), Ui.dp(this, 20), 0);
        box.addView(in);
        new Tr.Builder(this).setTitle("输入配对码").setMessage(msg).setView(box)
                .setNegativeButton("取消", null)
                .setPositiveButton("连接", (dd, w) -> {
                    String code = in.getText().toString();
                    new Thread(() -> {
                        QuickTransfer.PairResult r;
                        try { r = QuickTransfer.pairConfirm(d.host, d.port, QuickHub.pairs(this), myName(), code); } catch (Exception e) { r = null; }
                        final QuickTransfer.PairResult fr = r;
                        h.post(() -> {
                            if (!alive) return;
                            if (fr != null && fr.ok) { Tr.toast(this, Tr.t("已和“") + who + Tr.t("”连好，以后直接发"), Toast.LENGTH_SHORT).show(); drawPairs(); if (files != null) doSend(d, files); }
                            else if (fr != null && fr.wrong) askCode(d, files, who, Tr.t("配对码不对，请再看一下“") + who + Tr.t("”屏幕上的 4 位数字："));
                            else if (fr != null && fr.rejected) Tr.toast(this, Tr.t("“") + who + Tr.t("”拒绝了连接，3 分钟后才能再试"), Toast.LENGTH_LONG).show();
                            else Tr.toast(this, "配对码错太多次或者超时了，请重新点“连接”", Toast.LENGTH_LONG).show();
                        });
                    }, "DM-快传-配对").start();
                })
                .show();
        in.requestFocus();
    }

    @Override
    public void onBackPressed() {
        if (sending) { Tr.toast(this, "正在发送：点“停止”可以不发了", Toast.LENGTH_SHORT).show(); return; }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        alive = false;
        h.removeCallbacksAndMessages(null);
        QuickHub.removeUi(ui); // 接收一直开着，不停
        super.onDestroy();
    }
}
