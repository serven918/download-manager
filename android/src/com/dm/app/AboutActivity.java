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

        // 软件图标、名字、版本
        LinearLayout head = Ui.col(this);
        head.setGravity(android.view.Gravity.CENTER_HORIZONTAL);
        head.setPadding(0, Ui.dp(this, 22), 0, Ui.dp(this, 8));
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher);
        head.addView(logo, Ui.lp(Ui.dp(this, 72), Ui.dp(this, 72)));
        head.addView(Ui.text(this, "Download Manager（DM）", 18, Ui.TEXT, true), Ui.margins(Ui.lp(-2, -2), this, 0, 10, 0, 0));
        head.addView(Ui.text(this, "安卓版 v" + BuildInfo.VERSION + " · 开发者 serven918", 13, Ui.MUTED, false), Ui.margins(Ui.lp(-2, -2), this, 0, 4, 0, 0));
        box.addView(head, Ui.lp(-1, -2));

        LinearLayout card = section(box, "主题与外观");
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

        card = section(box, "版本");
        LinearLayout up = Ui.row(this);
        up.setPadding(Ui.dp(this, 4), Ui.dp(this, 12), Ui.dp(this, 4), Ui.dp(this, 12));
        up.setBackground(Ui.ripple(this));
        up.addView(Ui.text(this, "检查更新", 15, Ui.TEXT, false), Ui.lp(0, -2, 1));
        TextView upState = Ui.text(this, "当前 v" + BuildInfo.VERSION + "  ›", 13, Ui.MUTED, false);
        up.addView(upState);
        up.setOnClickListener(v -> Actions.checkUpdate(this, upState));
        card.addView(up, Ui.lp(-1, -2));
        row(card, "版本更新内容", "help.html", "changelog");
        row(card, "使用说明", "help.html", null);

        card = section(box, "协议与帮助");
        row(card, "用户协议", "legal.html", "agreement");
        row(card, "隐私政策", "legal.html", "privacy");
        row(card, "侵权投诉指引", "legal.html", "complaint");
        row(card, "客服中心", "legal.html", "service");

        card = section(box, "遇到问题");
        card.addView(Ui.text(this, "日志记录了下载、删除等操作和出错信息（只存在手机上，不会自动上传）。遇到问题时导出日志发给开发者，方便查原因。", 13, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 4, 4, 4, 0));
        Button logBtn = Ui.button(this, "导出日志…", false);
        logBtn.setOnClickListener(v -> exportLog());
        card.addView(logBtn, Ui.margins(Ui.lp(-1, Ui.dp(this, 44)), this, 0, 10, 0, 0));

        card = section(box, "卸载");
        card.addView(Ui.text(this, "把 DM 从手机上移除，任务记录和设置会一起删除；可选择是否同时删除已下载的文件。", 13, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 4, 4, 4, 0));
        Button un = Ui.button(this, "卸载 DM…", false);
        un.setTextColor(Color.parseColor("#C0392B"));
        un.setOnClickListener(v -> Actions.uninstall(this));
        card.addView(un, Ui.margins(Ui.lp(-1, Ui.dp(this, 44)), this, 0, 10, 0, 0));
        setContentView(page);
    }

    /** 导出日志：把日志和当前任务列表存到“下载/DM/DM日志.txt”，再选一个应用发出去 */
    private void exportLog() {
        try {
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
            java.io.File outDir = DmApp.downloadDir();
            outDir.mkdirs();
            java.io.File out = new java.io.File(outDir, "DM日志.txt");
            try (java.io.FileOutputStream o = new java.io.FileOutputStream(out)) { o.write(sb.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8)); }
            Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain")
                    .putExtra(Intent.EXTRA_STREAM, FilesProvider.uriFor(out))
                    .putExtra(Intent.EXTRA_SUBJECT, "DM 日志")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            android.widget.Toast.makeText(this, "日志已保存到：下载/DM/DM日志.txt", android.widget.Toast.LENGTH_LONG).show();
            startActivity(Intent.createChooser(send, "把日志发给…"));
        } catch (Exception e) {
            android.widget.Toast.makeText(this, "导出日志失败：" + e.getMessage(), android.widget.Toast.LENGTH_LONG).show();
        }
    }

    private void row(LinearLayout box, String title, String page, String section) {
        LinearLayout row = Ui.row(this);
        row.setPadding(Ui.dp(this, 4), Ui.dp(this, 12), Ui.dp(this, 4), Ui.dp(this, 12));
        row.setBackground(Ui.ripple(this));
        row.addView(Ui.text(this, title, 15, Ui.TEXT, false), Ui.lp(0, -2, 1));
        row.addView(Ui.text(this, "›", 18, Ui.MUTED, false));
        row.setOnClickListener(v -> {
            Intent i = new Intent(this, HelpActivity.class).putExtra("page", page).putExtra("title", title);
            if (section != null) i.putExtra("section", section);
            startActivity(i);
        });
        box.addView(row, Ui.lp(-1, -2));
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
