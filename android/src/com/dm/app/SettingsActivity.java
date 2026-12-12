package com.dm.app;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;
import com.dm.core.TaskManager;
import java.util.HashMap;
import java.util.Map;

/** 设置：线程数、同时下载数、限速、剪贴板检测、扩展名锁定、完成通知。 */
public final class SettingsActivity extends Activity {
    private TextView bgState;
    private LinearLayout card; // 当前分组的卡片
    private TaskManager m;
    private Spinner threads, concurrent;
    private EditText limit;
    private Switch clip, allowExt, notify;
    private static final String[] TH = {"1", "2", "4", "8", "16", "32"};
    private static final String[] CC = {"1", "2", "3", "4", "5"};

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        m = DmApp.get().manager();
        LinearLayout page = Ui.col(this);
        page.setBackgroundColor(Ui.BG);
        LinearLayout bar = Ui.topBar(this, "设置");
        page.addView(bar);
        ScrollView sv = new ScrollView(this);
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 14), Ui.dp(this, 4), Ui.dp(this, 14), Ui.dp(this, 28));
        sv.addView(box);
        page.addView(sv, Ui.lp(-1, 0, 1));

        card = section(box, "下载");
        threads = spinner(TH, String.valueOf(m.num("threads")));
        item(card, "每个任务线程数", "服务器限制单个连接速度时，线程越多越快", threads);
        concurrent = spinner(CC, String.valueOf(m.num("maxConcurrent")));
        item(card, "同时下载任务数", "超出的任务排队，前面的下完自动开始", concurrent);
        limit = new EditText(this);
        limit.setInputType(InputType.TYPE_CLASS_NUMBER);
        limit.setHint("0 = 不限");
        limit.setEms(5);
        limit.setGravity(Gravity.END);
        if (m.num("speedLimitKB") > 0) limit.setText(String.valueOf(m.num("speedLimitKB")));
        item(card, "全局限速（KB/s）", "1024 ≈ 1 MB/s，0 或留空为不限速", limit);

        card = section(box, "新建任务");
        clip = sw(m.flag("clipboardDetect"));
        item(card, "检测剪贴板", "打开 DM 时，如果复制了下载地址，提示新建任务", clip);
        allowExt = sw(m.flag("allowExtChange"));
        item(card, "允许修改文件扩展名", "默认锁定 .mp4、.zip 等扩展名，防止改坏文件", allowExt);

        card = section(box, "通知");
        notify = sw(m.flag("notifyOnComplete"));
        item(card, "下载完成时通知", "点通知可直接打开文件", notify);

        card = section(box, "保存位置");
        card.addView(Ui.text(this, "手机存储 / Download / DM\n用文件管理器打开“下载”或“Download”文件夹就能看到。", 13, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 4, 4, 4, 0));

        card = section(box, "后台运行");
        bgState = Ui.text(this, "", 13, Ui.MUTED, false);
        card.addView(bgState, Ui.margins(Ui.lp(-1, -2), this, 4, 0, 4, 6));
        Button bgBtn = Ui.button(this, "允许 DM 在后台运行（关闭电池优化）", false);
        bgBtn.setOnClickListener(v -> Background.request(this));
        card.addView(bgBtn, Ui.margins(Ui.lp(-1, Ui.dp(this, 44)), this, 0, 4, 0, 0));
        Button appBtn = Ui.button(this, "打开应用详情（省电策略、自启动）", false);
        appBtn.setOnClickListener(v -> Background.appSettings(this));
        card.addView(appBtn, Ui.margins(Ui.lp(-1, Ui.dp(this, 44)), this, 0, 8, 0, 0));
        card.addView(Ui.text(this, Background.brandTip(), 12, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 4, 6, 4, 0));
        card = section(box, "浏览器与播放器");
        aboutLink(card, "浏览器设置", "搜索引擎、主页、屏蔽广告、网页视频手势、文字大小、清除数据", "browser");
        aboutLink(card, "播放器设置", "屏幕方向、默认倍速、手势、自动播放下一个、小窗、播放记录", "player");
        card = section(box, "关于 DM");
        card.addView(Ui.text(this, "Download Manager（DM）安卓版\n当前版本 v" + BuildInfo.VERSION + " · 开发者 serven918", 13, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 4, 4, 4, 6));
        LinearLayout up = Ui.row(this);
        up.setPadding(Ui.dp(this, 4), Ui.dp(this, 12), Ui.dp(this, 4), Ui.dp(this, 12));
        up.setBackground(Ui.ripple(this));
        up.addView(Ui.text(this, "检查更新", 15, Ui.TEXT, false), Ui.lp(0, -2, 1));
        TextView upState = Ui.text(this, "当前 v" + BuildInfo.VERSION + "  ›", 13, Ui.MUTED, false);
        up.addView(upState);
        up.setOnClickListener(v -> Actions.checkUpdate(this, upState));
        card.addView(up, Ui.lp(-1, -2));
        aboutRow(card, "版本更新内容", "help.html", "changelog");
        aboutRow(card, "用户协议", "legal.html", "agreement");
        aboutRow(card, "隐私政策", "legal.html", "privacy");
        aboutRow(card, "侵权投诉指引", "legal.html", "complaint");
        aboutRow(card, "客服中心", "legal.html", "service");
        card = section(box, "卸载");
        card.addView(Ui.text(this, "把 DM 从手机上移除，任务记录和设置会一起删除；可选择是否同时删除已下载的文件。", 13, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 4, 4, 4, 0));
        Button un = Ui.button(this, "卸载 DM…", false);
        un.setTextColor(Color.parseColor("#C0392B"));
        un.setOnClickListener(v -> Actions.uninstall(this));
        card.addView(un, Ui.margins(Ui.lp(-1, Ui.dp(this, 44)), this, 0, 10, 0, 0));

        Button save = Ui.button(this, "保存", true);
        save.setOnClickListener(v -> save());
        box.addView(save, Ui.margins(Ui.lp(-1, Ui.dp(this, 46)), this, 0, 24, 0, 0));
        setContentView(page);
    }

    private void save() {
        Map<String, Object> p = new HashMap<>();
        p.put("threads", Long.parseLong(TH[threads.getSelectedItemPosition()]));
        p.put("maxConcurrent", Long.parseLong(CC[concurrent.getSelectedItemPosition()]));
        String l = limit.getText().toString().trim();
        p.put("speedLimitKB", l.isEmpty() ? 0L : Long.parseLong(l));
        p.put("clipboardDetect", clip.isChecked());
        p.put("allowExtChange", allowExt.isChecked());
        p.put("notifyOnComplete", notify.isChecked());
        m.updateSettings(p);
        Toast.makeText(this, "已保存", Toast.LENGTH_SHORT).show();
        finish();
    }

    private Spinner spinner(String[] items, String cur) {
        Spinner s = new Spinner(this);
        s.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, items));
        for (int i = 0; i < items.length; i++) if (items[i].equals(cur)) s.setSelection(i);
        return s;
    }

    private Switch sw(boolean on) {
        Switch s = new Switch(this);
        s.setChecked(on);
        return s;
    }

    /** “关于 DM”里的一行：点开对应的说明页 */
    private void aboutRow(LinearLayout box, String title, String page, String section) {
        LinearLayout row = Ui.row(this);
        row.setPadding(Ui.dp(this, 4), Ui.dp(this, 12), Ui.dp(this, 4), Ui.dp(this, 12));
        row.setBackground(Ui.ripple(this));
        row.addView(Ui.text(this, title, 15, Ui.TEXT, false), Ui.lp(0, -2, 1));
        row.addView(Ui.text(this, "›", 18, Ui.MUTED, false));
        row.setOnClickListener(v -> startActivity(new android.content.Intent(this, HelpActivity.class)
                .putExtra("page", page).putExtra("section", section).putExtra("title", title)));
        box.addView(row, Ui.lp(-1, -2));
    }

    /** 分组：蓝色小标题 + 白色圆角卡片，返回卡片 */
    private LinearLayout section(LinearLayout box, String title) {
        TextView t = Ui.text(this, title, 13, Ui.ACCENT, true);
        box.addView(t, Ui.margins(Ui.lp(-1, -2), this, 6, 18, 0, 6));
        LinearLayout c = Ui.col(this);
        android.graphics.drawable.GradientDrawable g = new android.graphics.drawable.GradientDrawable();
        g.setColor(Color.WHITE);
        g.setCornerRadius(Ui.dp(this, 14));
        c.setBackground(g);
        c.setElevation(Ui.dp(this, 1));
        c.setPadding(Ui.dp(this, 14), Ui.dp(this, 6), Ui.dp(this, 14), Ui.dp(this, 10));
        box.addView(c);
        return c;
    }

    /** 打开浏览器设置 / 播放器设置 */
    private void aboutLink(LinearLayout box, String title, String desc, String kind) {
        LinearLayout row = Ui.row(this);
        row.setPadding(Ui.dp(this, 4), Ui.dp(this, 12), Ui.dp(this, 4), Ui.dp(this, 12));
        row.setBackground(Ui.ripple(this));
        LinearLayout texts = Ui.col(this);
        texts.addView(Ui.text(this, title, 15, Ui.TEXT, false));
        texts.addView(Ui.text(this, desc, 12, Ui.MUTED, false));
        row.addView(texts, Ui.lp(0, -2, 1));
        row.addView(Ui.text(this, "›", 18, Ui.MUTED, false));
        row.setOnClickListener(v -> startActivity(new android.content.Intent(this, PrefsActivity.class).putExtra("kind", kind)));
        box.addView(row, Ui.lp(-1, -2));
    }


    private void item(LinearLayout box, String title, String desc, android.view.View control) {
        LinearLayout row = Ui.row(this);
        row.setBackground(Ui.round(Color.WHITE, Ui.dp(this, 10)));
        row.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 10), Ui.dp(this, 10));
        LinearLayout texts = Ui.col(this);
        texts.addView(Ui.text(this, title, 15, Ui.TEXT, false));
        texts.addView(Ui.text(this, desc, 12, Ui.MUTED, false));
        row.addView(texts, Ui.lp(0, -2, 1));
        row.addView(control);
        box.addView(row, Ui.margins(Ui.lp(-1, -2), this, 0, 0, 0, 8));
    }

    static void unused(ImageButton b) { }

    @Override
    protected void onResume() {
        super.onResume();
        if (bgState != null) {
            boolean ok = Background.allowed(this);
            bgState.setText(ok ? "✓ 已允许后台运行：锁屏或切到别的 App 时会一直下载。" : "未允许：锁屏后有些手机会把下载停掉。建议点下面的按钮允许。");
            bgState.setTextColor(ok ? Ui.OK : Ui.ERR);
        }
    }
}
