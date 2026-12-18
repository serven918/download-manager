package com.dm.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import com.dm.downloader.R;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** 关于 DM：版本、检查更新、更新内容、用户协议、隐私政策、侵权投诉、客服中心、卸载（从下载主页面顶栏进入） */
public final class AboutActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout page = Ui.col(this);
        Ui.pageBg(page);
        page.addView(Ui.topBar(this, "关于 DM"));
        ScrollView sv = new ScrollView(this);
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 14), Ui.dp(this, 4), Ui.dp(this, 14), Ui.dp(this, 28));
        sv.addView(box);
        page.addView(sv, Ui.lp(-1, 0, 1));

        // 和 DM-player 一样：第一组“关于 DM”，版本 + 检查更新
        LinearLayout card = section(box, "关于 DM");
        // 版本号跟在“版本”后面：版本 v1.33.0
        row(card, Tr.t("版本") + " v" + BuildInfo.VERSION, "Download Manager（DM）：多线程下载 + 浏览器 + 播放器。开发者 serven918", null, 0, null).setBackground(null);
        TextView upState = Ui.text(this, "打开软件时会自动检查，也可以点右边立即检查", 12, Ui.MUTED, false);
        Button upBtn = Ui.button(this, "检查更新", true);
        upBtn.setOnClickListener(v -> Actions.checkUpdate(this, upState));
        rowView(card, "检查更新", upState, upBtn);
        // 分享：关于里最显眼的位置
        Button share = Ui.button(this, "分享 DM 给朋友（微信、QQ 等）", true);
        share.setOnClickListener(v -> {
            String text = "Download Manager（DM）：多线程下载器，网页里的视频、文件一键下载，自带浏览器和播放器。\n"
                    + "安卓版、电脑版、DM-player 都可以在这里下载：\nhttps://github.com/serven918/download-manager/tree/main/release";
            Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text).putExtra(Intent.EXTRA_SUBJECT, "推荐 Download Manager（DM）");
            startActivity(Intent.createChooser(send, "分享 DM"));
        });
        card.addView(share, Ui.margins(Ui.lp(-1, Ui.dp(this, 48)), this, 0, 8, 0, 4));

        card = section(box, "主题与外观");
        String[][] themes = {{"classic", "经典", "蓝色顶栏、白色卡片"}, {"soft", "清新", "灰绿底色、大圆角卡片、悬浮底栏"}};
        LinearLayout pick = Ui.row(this);
        for (String[] t : themes) {
            boolean on = t[0].equals(Ui.soft ? "soft" : "classic");
            LinearLayout opt = Ui.col(this);
            opt.setGravity(android.view.Gravity.CENTER);
            opt.setPadding(Ui.dp(this, 8), Ui.dp(this, 12), Ui.dp(this, 8), Ui.dp(this, 12));
            // 小样：顶栏 + 两张卡片
            LinearLayout demo = Ui.col(this);
            demo.setPadding(Ui.dp(this, 8), Ui.dp(this, 8), Ui.dp(this, 8), Ui.dp(this, 8));
            boolean soft = "soft".equals(t[0]);
            demo.setBackground(Ui.round(soft ? 0xFFDDE6E4 : 0xFFF4F5F7, Ui.dp(this, 12)));
            View top = new View(this);
            top.setBackground(soft ? Ui.round(0xFF2F3A3D, Ui.dp(this, 3)) : Ui.gradient(0xFF458FFF, 0xFF4D38DB, Ui.dp(this, 4)));
            demo.addView(top, Ui.margins(Ui.lp(soft ? Ui.dp(this, 40) : -1, Ui.dp(this, soft ? 8 : 14)), this, 0, 0, 0, 6));
            for (int k = 0; k < 2; k++) {
                View cd = new View(this);
                cd.setBackground(Ui.round(soft ? 0xD9F3F7F6 : Color.WHITE, Ui.dp(this, soft ? 10 : 5)));
                demo.addView(cd, Ui.margins(Ui.lp(-1, Ui.dp(this, 18)), this, 0, 0, 0, 5));
            }
            View nav = new View(this);
            nav.setBackground(Ui.round(soft ? 0xE6E3EAE8 : Color.WHITE, Ui.dp(this, soft ? 20 : 0)));
            demo.addView(nav, Ui.lp(-1, Ui.dp(this, 12)));
            opt.addView(demo, Ui.lp(Ui.dp(this, 96), -2));
            opt.addView(Ui.text(this, (on ? "✓ " : "") + t[1], 15, on ? Ui.ACCENT : Ui.TEXT, true), Ui.margins(Ui.lp(-2, -2), this, 0, 8, 0, 0));
            opt.addView(Ui.text(this, t[2], 11, Ui.MUTED, false));
            opt.setBackground(on ? Ui.stroke(0x0F000000, Ui.ACCENT, Ui.dp(this, 14), Ui.dp(this, 2)) : Ui.ripple(this));
            opt.setOnClickListener(v -> {
                if (on) return;
                Ui.setTheme(this, t[0]);
                // 重新打开界面，换成新风格
                startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
                startActivity(new Intent(this, AboutActivity.class));
                overridePendingTransition(0, 0);
            });
            pick.addView(opt, Ui.margins(Ui.lp(0, -2, 1), this, 4, 4, 4, 4));
        }
        card.addView(pick, Ui.lp(-1, -2));

        // 语言：自动（跟着手机）/ 中文 / English / 한국어，选了马上换
        card = section(box, "语言");
        {
            final String[] codes = {"auto", "zh", "en", "ko"};
            final String[] names = {Tr.t("自动（跟随系统）"), "中文", "English", "한국어"};
            int cur = java.util.Arrays.asList(codes).indexOf(Tr.setting());
            final TextView langNow = Ui.text(this, names[Math.max(0, cur)], 14, Ui.MUTED, false);
            langNow.setTag("no-tr");
            row(card, "语言 / Language / 언어", null, langNow, 0, v -> {
                // 语言名字用各自的文字显示，不翻译
                android.app.AlertDialog d = new android.app.AlertDialog.Builder(this).setTitle("语言 / Language / 언어")
                        .setSingleChoiceItems(names, Math.max(0, java.util.Arrays.asList(codes).indexOf(Tr.setting())), (dd, w) -> {
                            dd.dismiss();
                            if (codes[w].equals(Tr.setting())) return;
                            Tr.set(this, codes[w]);
                            startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
                            startActivity(new Intent(this, AboutActivity.class));
                            overridePendingTransition(0, 0);
                        }).create();
                d.show();
            });
        }

        card = section(box, "帮助");
        row(card, "版本更新内容", "每个版本改了什么", null, 0, help("help.html", "版本更新内容", "changelog"));
        row(card, "使用说明", "下载、浏览器、播放器怎么用", null, 0, help("help.html", "使用说明", null));

        card = section(box, "协议与隐私");
        row(card, "用户协议", null, null, 0, help("legal.html", "用户协议", "agreement"));
        row(card, "隐私政策", "DM 不收集、不上传你的任何数据", null, 0, help("legal.html", "隐私政策", "privacy"));
        row(card, "侵权投诉指引", null, null, 0, help("legal.html", "侵权投诉指引", "complaint"));
        row(card, "客服中心", null, null, 0, help("legal.html", "客服中心", "service"));

        card = section(box, "遇到问题");
        row(card, "导出日志", "记录了下载、删除等操作和出错，只存在手机上；发给开发者方便查原因", null, 0, v -> exportLog());
        row(card, "上传日志", "出了问题点这里：把日志传到你自己设置的 GitHub 私有仓库（点了才传）", null, 0, v -> uploadLog());
        row(card, "上传日志的设置", "GitHub 仓库和密钥", null, 0, v -> logUploadSetup(null));
        row(card, "卸载 DM", "任务记录和设置会一起删除，可选择是否删除已下载的文件", null, 0xFFC0392B, v -> Actions.uninstall(this));

        TextView foot = Ui.text(this, "Download Manager · 开发者 serven918", 12, Ui.MUTED, false);
        foot.setGravity(android.view.Gravity.CENTER);
        box.addView(foot, Ui.margins(Ui.lp(-1, -2), this, 0, 22, 0, 0));
        setContentView(page);
    }

    /** 导出日志：把日志和当前任务列表存到“下载/DM/DM日志.txt”，再选一个应用发出去 */
    /** 日志全文：手机信息、现在的任务、日志 */
    private byte[] buildLog() throws java.io.IOException {
            StringBuilder sb = new StringBuilder();
            sb.append("DM 安卓版 v").append(BuildInfo.VERSION).append(" · Android ").append(android.os.Build.VERSION.RELEASE)
              .append(" · ").append(android.os.Build.MANUFACTURER).append(' ').append(android.os.Build.MODEL).append("\n\n== 现在的任务 ==\n");
            for (com.dm.core.Task t : DmApp.get().manager().list()) sb.append(com.dm.core.DmLog.brief(t)).append('\n');
            sb.append("\n== 日志 ==\n");
            java.io.File dir = com.dm.core.DmLog.file().getParentFile();
            for (String n : new String[]{"dm-log.old.txt", "dm-log.txt"}) {
                java.io.File f = new java.io.File(dir, n);
                if (!f.exists()) continue;
                try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
                    java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                    byte[] buf = new byte[16384];
                    for (int n2; (n2 = in.read(buf)) > 0; ) bo.write(buf, 0, n2);
                    sb.append(new String(bo.toByteArray(), java.nio.charset.StandardCharsets.UTF_8));
                }
            }
            return sb.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }

    private void exportLog() {
        try {
            byte[] data = buildLog();
            java.io.File outDir = DmApp.downloadDir();
            outDir.mkdirs();
            // 原来的 DM日志.txt 可能是以前装的 DM 建的（卸载重装后没有权限覆盖），就删掉重写、换个名字，
            // 下载文件夹都写不进去就存在 DM 自己的文件夹里直接发出去
            String stamp = new java.text.SimpleDateFormat("yyyyMMdd-HHmmss", java.util.Locale.ROOT).format(new java.util.Date());
            java.io.File out = new java.io.File(outDir, "DM日志.txt");
            boolean shown = true;
            if (!writeFile(out, data, false) && !writeFile(out, data, true)) {
                out = new java.io.File(outDir, "DM日志-" + stamp + ".txt");
                if (!writeFile(out, data, false)) {
                    java.io.File share = new java.io.File(getCacheDir(), "share");
                    share.mkdirs();
                    out = new java.io.File(share, "DM日志-" + stamp + ".txt");
                    if (!writeFile(out, data, false)) throw new java.io.IOException("没有地方能存日志");
                    shown = false;
                }
            }
            com.dm.core.DmLog.w("导出日志：" + out.getAbsolutePath());
            Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain")
                    .putExtra(Intent.EXTRA_STREAM, FilesProvider.uriFor(out))
                    .putExtra(Intent.EXTRA_SUBJECT, "DM 日志")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (shown) Tr.toast(this, "日志已保存到：下载/DM/" + out.getName(), android.widget.Toast.LENGTH_LONG).show();
            startActivity(Intent.createChooser(send, "把日志发给…"));
        } catch (Exception e) {
            Tr.toast(this, "导出日志失败：" + e.getMessage(), android.widget.Toast.LENGTH_LONG).show();
        }
    }

    // ================= 上传日志（点了才传，传到用户自己的 GitHub 私有仓库） =================
    private android.content.SharedPreferences logPrefs() { return getSharedPreferences("logup", MODE_PRIVATE); }

    /** 软件里带的开发者日志仓库（assets/logkey.dat），没有就是 null */
    private com.dm.core.LogUpload.Builtin builtinLog() {
        try (java.io.InputStream in = getAssets().open("logkey.dat")) {
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[1024];
            for (int n; (n = in.read(buf)) > 0; ) bo.write(buf, 0, n);
            return com.dm.core.LogUpload.builtin(new String(bo.toByteArray(), java.nio.charset.StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    private void uploadLog() { uploadLog(false); }

    private void uploadLog(boolean agreed) {
        final String ownRepo = logPrefs().getString("repo", com.dm.core.LogUpload.DEFAULT_REPO);
        // 自己填了密钥、仓库不是以前那个公开的代码仓库：传到自己的仓库；否则交给开发者
        final boolean own = !logPrefs().getString("token", "").isEmpty() && !com.dm.core.LogUpload.OLD_REPO.equals(ownRepo);
        final com.dm.core.LogUpload.Builtin bi = own ? null : builtinLog();
        if (!own && bi == null) { logUploadSetup(this::uploadLog); return; }
        // 没填自己的密钥：日志交给开发者。第一次先说清楚传什么、给谁
        if (bi != null && !agreed && !logPrefs().getBoolean("agreed", false)) {
            new Tr.Builder(this).setTitle("上传日志")
                    .setMessage(Tr.t("日志会交给开发者，用来查出问题在哪里。") + "\n" + Tr.t("日志里有手机型号、下载任务的文件名和网站名，没有密码。") + "\n" + Tr.t("只在你点“上传日志”时才传。"))
                    .setNegativeButton("取消", null)
                    .setPositiveButton("上传", (d, w) -> { logPrefs().edit().putBoolean("agreed", true).apply(); uploadLog(true); })
                    .show();
            return;
        }
        android.app.ProgressDialog pd = android.app.ProgressDialog.show(this, null, Tr.t(bi != null ? "正在把日志交给开发者…" : "正在上传日志…"), true, false);
        new Thread(() -> {
            String msg, path = com.dm.core.LogUpload.pathFor("android", android.os.Build.MODEL, new java.util.Date());
            boolean ok = false;
            try {
                com.dm.core.DmLog.w("上传日志：" + path);
                if (bi != null) {
                    com.dm.core.LogUpload.upload(bi.repo, bi.token, bi.branch, path, buildLog());
                    msg = Tr.t("日志已经交给开发者：") + path.substring(path.lastIndexOf('/') + 1);
                } else {
                    com.dm.core.LogUpload.upload(ownRepo, logPrefs().getString("token", ""), com.dm.core.LogUpload.DEFAULT_REPO.equals(ownRepo) ? "main" : com.dm.core.LogUpload.BRANCH, path, buildLog());
                    msg = Tr.t("日志已上传：") + path.substring(path.lastIndexOf('/') + 1) + "\n\n" + Tr.t("跟 Claude 说“检查日志”，它会去仓库里拿最新的日志找出错的地方。");
                }
                ok = true;
            } catch (Exception e) {
                msg = Tr.t("上传失败：") + e.getMessage();
                com.dm.core.DmLog.w("上传日志失败：" + e.getMessage());
            }
            final String m = msg;
            final boolean fOk = ok;
            runOnUiThread(() -> {
                pd.dismiss();
                android.app.AlertDialog.Builder b = new Tr.Builder(this).setTitle(fOk ? "上传好了" : "没有上传").setMessage(m).setPositiveButton("知道了", null);
                if (!fOk) b.setNeutralButton("改设置", (d, w) -> logUploadSetup(this::uploadLog));
                b.show();
            });
        }, "DM-上传日志").start();
    }

    /** 填 GitHub 仓库和密钥（只存在这台手机上）；done 不是 null 时填好后接着上传 */
    private void logUploadSetup(Runnable done) {
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 20), Ui.dp(this, 6), Ui.dp(this, 20), 0);
        box.addView(Ui.text(this, Tr.t("日志只在你点“上传日志”时才传，传到下面这个仓库的 dm-logs 分支。\n\n密钥这样建：GitHub 网页 → 右上角头像 →“设置”→ 左下“开发者设置”→“个人访问令牌”→“细粒度令牌”→“生成新令牌”：“存储库访问”选“仅选择存储库”并选上这个仓库，“存储库权限”里把“内容”设成“读取和写入”。密钥只存在这台手机上。"), 12.5f, Ui.MUTED, false));
        android.widget.EditText repo = new android.widget.EditText(this);
        repo.setHint(Tr.t("仓库，例如 serven918/dm-logs"));
        repo.setSingleLine(true);
        String savedRepo = logPrefs().getString("repo", com.dm.core.LogUpload.DEFAULT_REPO);
        repo.setText(com.dm.core.LogUpload.OLD_REPO.equals(savedRepo) ? com.dm.core.LogUpload.DEFAULT_REPO : savedRepo);
        box.addView(repo, Ui.margins(Ui.lp(-1, -2), this, 0, 10, 0, 0));
        android.widget.EditText tok = new android.widget.EditText(this);
        tok.setHint(Tr.t("GitHub 密钥（github_pat_ 开头）"));
        tok.setSingleLine(true);
        tok.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        if (!logPrefs().getString("token", "").isEmpty()) tok.setHint(Tr.t("已经填过；不改就留空"));
        box.addView(tok, Ui.lp(-1, -2));
        if (logPrefs().getString("token", "").isEmpty() && builtinLog() != null)
            box.addView(Ui.text(this, Tr.t("现在不用填：日志会交给开发者。想传到自己的仓库，再填自己的密钥。"), 12.5f, 0xFF2E7D32, true), Ui.margins(Ui.lp(-1, -2), this, 0, 6, 0, 0));
        // 发给电脑：电脑上的 DM-player 开着（或者电脑 DM 的“上传日志的设置”开着）就会自动填好，电脑上不用再输入
        android.widget.Button toPc = new android.widget.Button(this);
        toPc.setText(Tr.t("把密钥发给电脑"));
        toPc.setAllCaps(false);
        toPc.setOnClickListener(v -> {
            String t0 = tok.getText().toString().trim();
            sendKeyToPc(t0.isEmpty() ? logPrefs().getString("token", "") : t0);
        });
        box.addView(toPc, Ui.margins(Ui.lp(-1, -2), this, 0, 8, 0, 0));
        new Tr.Builder(this).setTitle("上传日志的设置").setView(box)
                .setNegativeButton("取消", null)
                .setNeutralButton("清除密钥", (d, w) -> { logPrefs().edit().remove("token").apply(); Tr.toast(this, "已清除密钥", android.widget.Toast.LENGTH_SHORT).show(); })
                .setPositiveButton("保存", (d, w) -> {
                    String r = repo.getText().toString().trim(), t = tok.getText().toString().trim();
                    if (!r.matches("[\\w.-]+/[\\w.-]+")) { Tr.toast(this, "仓库要写成“用户名/仓库名”", android.widget.Toast.LENGTH_LONG).show(); return; }
                    android.content.SharedPreferences.Editor e = logPrefs().edit().putString("repo", r);
                    if (!t.isEmpty()) e.putString("token", t);
                    e.apply();
                    if (logPrefs().getString("token", "").isEmpty() && builtinLog() == null) { Tr.toast(this, "还没有填密钥", android.widget.Toast.LENGTH_SHORT).show(); return; }
                    if (done != null) done.run(); else Tr.toast(this, "已保存", android.widget.Toast.LENGTH_SHORT).show();
                })
                .show();
    }

    /** 找同一个 Wi-Fi 里的电脑，把上传日志的密钥发过去 */
    private void sendKeyToPc(String token) {
        if (token == null || !token.matches("(github_pat_|ghp_)[A-Za-z0-9_]{20,250}")) { Tr.toast(this, "还没有填密钥", android.widget.Toast.LENGTH_SHORT).show(); return; }
        android.app.ProgressDialog pd = android.app.ProgressDialog.show(this, null, Tr.t("正在找同一个 Wi-Fi 里的电脑…"), true, false);
        new Thread(() -> {
            int sent = 0, found = 0;
            StringBuilder names = new StringBuilder();
            for (com.dm.core.QuickTransfer.Device d : com.dm.core.QuickTransfer.find(2000, com.dm.core.QuickTransfer.UDP_PORT)) {
                if (!"pc".equals(d.kind)) continue;
                found++;
                if (com.dm.core.QuickTransfer.sendKey(d.host, d.port, QuickHub.myName(), token)) { sent++; if (names.length() > 0) names.append("、"); names.append(d.name); }
            }
            com.dm.core.DmLog.w("上传日志：密钥发给电脑，找到 " + found + " 台，收下 " + sent + " 台");
            final int fs = sent, ff = found;
            final String nm = names.toString();
            runOnUiThread(() -> {
                pd.dismiss();
                String m = fs > 0 ? Tr.t("已经发给电脑：") + nm + "\n\n" + Tr.t("电脑上的 DM 和 DM-player 都会用这个密钥，不用再填。")
                        : ff == 0 ? Tr.t("没找到电脑。请确认电脑和手机连的是同一个 Wi-Fi，电脑上开着 DM-player（或者打开电脑 DM 的“上传日志的设置”），再点一次。")
                        : Tr.t("电脑没有收下：电脑上已经有密钥了。要换的话，先在电脑上打开“上传日志的设置”，再点一次。");
                new Tr.Builder(this).setTitle(fs > 0 ? "发好了" : "没有发过去").setMessage(m).setPositiveButton("知道了", null).show();
            });
        }, "DM-发密钥").start();
    }

    /** 写文件，写不了返回 false；deleteFirst：先删掉原来的再写 */
    private static boolean writeFile(java.io.File f, byte[] data, boolean deleteFirst) {
        try {
            if (deleteFirst && f.exists() && !f.delete()) return false;
            try (java.io.FileOutputStream o = new java.io.FileOutputStream(f)) { o.write(data); }
            return true;
        } catch (Exception e) {
            com.dm.core.DmLog.w("写日志文件失败：" + f.getName() + " " + e.getMessage());
            return false;
        }
    }

    private View.OnClickListener help(String page, String title, String section) {
        return v -> {
            Intent i = new Intent(this, HelpActivity.class).putExtra("page", page).putExtra("title", title);
            if (section != null) i.putExtra("section", section);
            startActivity(i);
        };
    }

    /** 一行：标题，下面是会变的说明文字（例如检查更新的结果），右边是按钮 */
    private void rowView(LinearLayout box, String title, TextView sub, View right) {
        View line = new View(this);
        line.setBackgroundColor(Ui.LINE);
        box.addView(line, Ui.margins(Ui.lp(-1, 1), this, 4, 0, 4, 0));
        LinearLayout row = Ui.row(this);
        row.setGravity(android.view.Gravity.CENTER_VERTICAL);
        row.setPadding(Ui.dp(this, 6), Ui.dp(this, 10), Ui.dp(this, 6), Ui.dp(this, 10));
        LinearLayout txt = Ui.col(this);
        txt.addView(Ui.text(this, title, 15, Ui.TEXT, false));
        txt.addView(sub, Ui.margins(Ui.lp(-2, -2), this, 0, 3, 0, 0));
        row.addView(txt, Ui.lp(0, -2, 1));
        row.addView(right, Ui.margins(Ui.lp(-2, Ui.dp(this, 40)), this, 10, 0, 0, 0));
        box.addView(row, Ui.lp(-1, -2));
    }

    /** 一行：标题、可选的小字说明、右边的内容（默认是 ›）；同一组里的行之间有分隔线 */
    private View row(LinearLayout box, String title, String sub, View right, int color, View.OnClickListener click) {
        if (box.getChildCount() > 0) {
            View line = new View(this);
            line.setBackgroundColor(Ui.LINE);
            box.addView(line, Ui.margins(Ui.lp(-1, 1), this, 4, 0, 4, 0));
        }
        LinearLayout row = Ui.row(this);
        row.setPadding(Ui.dp(this, 6), Ui.dp(this, 13), Ui.dp(this, 6), Ui.dp(this, 13));
        row.setBackground(Ui.ripple(this));
        LinearLayout txt = Ui.col(this);
        txt.addView(Ui.text(this, title, 15, color != 0 ? color : Ui.TEXT, false));
        if (sub != null) txt.addView(Ui.text(this, sub, 12, Ui.MUTED, false), Ui.margins(Ui.lp(-2, -2), this, 0, 3, 0, 0));
        row.addView(txt, Ui.lp(0, -2, 1));
        if (right != null) row.addView(right, Ui.margins(Ui.lp(-2, -2), this, 8, 0, 6, 0));
        if (click != null) { row.addView(Ui.text(this, "›", 18, Ui.MUTED, false)); row.setOnClickListener(click); }
        box.addView(row, Ui.lp(-1, -2));
        return row;
    }

    private LinearLayout section(LinearLayout box, String title) {
        TextView t = Ui.text(this, title, 13, Ui.ACCENT, true);
        box.addView(t, Ui.margins(Ui.lp(-1, -2), this, 6, 18, 0, 6));
        LinearLayout c = Ui.col(this);
        c.setBackground(Ui.panel(this));
        if (!Ui.soft) c.setElevation(Ui.dp(this, 1));
        c.setPadding(Ui.dp(this, 14), Ui.dp(this, 6), Ui.dp(this, 14), Ui.dp(this, 10));
        box.addView(c);
        return c;
    }
}
