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
        Ui.pageBg(page);
        LinearLayout bar = Ui.topBar(this, "下载设置");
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

        // 定时（和电脑 DM 一样）：每天到了开始时间全部开始，到了停止时间全部暂停
        card = section(box, "定时");
        schedOn = sw(m.flag("schedOn"));
        item(card, "启用定时下载（每天）", "到了开始时间全部开始，到了停止时间全部暂停（DM 要在后台运行）", schedOn);
        schedStart = timeBtn(m.str("schedStart").isEmpty() ? "02:00" : m.str("schedStart"));
        item(card, "开始时间", "", schedStart);
        schedStop = timeBtn(m.str("schedStop").isEmpty() ? "07:00" : m.str("schedStop"));
        item(card, "停止时间", "", schedStop);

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
        p.put("schedOn", schedOn.isChecked());
        p.put("schedStart", schedStart.getText().toString());
        p.put("schedStop", schedStop.getText().toString());
        m.updateSettings(p);
        Tr.toast(this, "已保存", Toast.LENGTH_SHORT).show();
        finish();
    }

    private Spinner spinner(String[] items, String cur) {
        Spinner s = new Spinner(this);
        s.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, items));
        for (int i = 0; i < items.length; i++) if (items[i].equals(cur)) s.setSelection(i);
        return s;
    }

    private Switch schedOn;
    private TextView schedStart, schedStop;

    /** 点一下选时间（HH:mm） */
    private TextView timeBtn(String hhmm) {
        TextView t = Ui.text(this, hhmm, 15, Ui.ACCENT, true);
        t.setPadding(Ui.dp(this, 10), Ui.dp(this, 6), Ui.dp(this, 10), Ui.dp(this, 6));
        t.setOnClickListener(v -> {
            String[] hm = t.getText().toString().split(":");
            new android.app.TimePickerDialog(this, (tp, h, mi) -> t.setText(String.format(java.util.Locale.ROOT, "%02d:%02d", h, mi)),
                    Integer.parseInt(hm[0]), Integer.parseInt(hm[1]), true).show();
        });
        return t;
    }

    private Switch sw(boolean on) {
        Switch s = new Switch(this);
        s.setChecked(on);
        return s;
    }

    /** 分组：蓝色小标题 + 白色圆角卡片，返回卡片 */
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

    /** 一组里的一项：同一张卡片里，项和项之间一条细线（不再每项单独一个白框） */
    private void item(LinearLayout box, String title, String desc, android.view.View control) {
        if (box.getChildCount() > 0) {
            android.view.View d = new android.view.View(this);
            d.setBackgroundColor(Ui.LINE);
            box.addView(d, Ui.margins(Ui.lp(-1, 1), this, 4, 0, 4, 0));
        }
        LinearLayout row = Ui.row(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(Ui.dp(this, 4), Ui.dp(this, 12), Ui.dp(this, 0), Ui.dp(this, 12));
        if (control instanceof Switch) Ui.styleSwitch((Switch) control);
        LinearLayout texts = Ui.col(this);
        texts.addView(Ui.text(this, title, 15, Ui.TEXT, false));
        texts.addView(Ui.text(this, desc, 12, Ui.MUTED, false));
        row.addView(texts, Ui.lp(0, -2, 1));
        row.addView(control);
        box.addView(row, Ui.lp(-1, -2));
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
