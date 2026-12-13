package com.dm.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebStorage;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 浏览器设置 / 播放器设置（卡片式设置页）。
 * 打开方式：new Intent(this, PrefsActivity.class).putExtra("kind", "browser" 或 "player")
 */
public final class PrefsActivity extends Activity {
    // ---------- 浏览器设置项（保存在 SharedPreferences "browser"） ----------
    static final String[][] SEARCH = {
            {"baidu", "百度", "https://www.baidu.com/s?wd="},
            {"bing", "必应", "https://cn.bing.com/search?q="},
            {"sogou", "搜狗", "https://www.sogou.com/web?query="},
            {"so360", "360 搜索", "https://www.so.com/s?q="},
            {"google", "Google", "https://www.google.com/search?q="}};

    static String searchUrl(SharedPreferences p) {
        String k = p.getString("search", "baidu");
        for (String[] s : SEARCH) if (s[0].equals(k)) return s[2];
        return SEARCH[0][2];
    }

    private SharedPreferences p;
    private LinearLayout box;
    private String kind;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        String k = getIntent().getStringExtra("kind");
        kind = "player".equals(k) || "multi".equals(k) ? k : "browser";
        p = getSharedPreferences(kind, MODE_PRIVATE);
        migrateSpeed(p);
        LinearLayout page = Ui.col(this);
        Ui.pageBg(page);
        page.addView(Ui.topBar(this, "player".equals(kind) ? "播放器设置" : "multi".equals(kind) ? "多平台下载设置" : "浏览器设置"));
        ScrollView sv = new ScrollView(this);
        box = Ui.col(this);
        box.setPadding(Ui.dp(this, 14), Ui.dp(this, 6), Ui.dp(this, 14), Ui.dp(this, 30));
        sv.addView(box);
        page.addView(sv, Ui.lp(-1, 0, 1));
        setContentView(page);
        render();
    }

    private void render() {
        box.removeAllViews();
        if ("player".equals(kind)) player(); else if ("multi".equals(kind)) multi(); else browser();
    }

    // ================= 多平台下载 =================
    private void multi() {
        LinearLayout c = card("解析");
        toggle(c, "自动粘贴并解析", "打开多平台下载时，剪贴板里有分享链接就自动粘贴并解析", "autoPaste", true);
        toggle(c, "同清晰度优先 H.264", "兼容性更好（老手机、电视也能播）；关闭时选最清楚的那个", "preferAvc", true);

        c = card("默认保存模式");
        String[] mv = new String[MultiJobs.MODES.length], ml = new String[MultiJobs.MODES.length];
        for (int i = 0; i < mv.length; i++) { mv[i] = MultiJobs.MODES[i][0]; ml[i] = MultiJobs.MODES[i][1]; }
        choice(c, "保存模式", "B站这种画面和声音分开的，下载后怎么保存；抖音等完整视频也可以只取声音或画面", "mode", "merged", mv, ml);

        c = card("风控冷却时间");
        for (String[] pf : com.dm.core.Links.PLATFORMS) {
            final String key = "cool_" + pf[0];
            int cur = p.getInt(key, MultiJobs.defaultCool(pf[0]));
            action(c, pf[1], cur + " 分钟：平台拒绝下载时暂停，过这么久自动继续（最多重试 3 次）", () -> {
                String[] opts = {"1", "3", "5", "10", "15", "30", "60"};
                new android.app.AlertDialog.Builder(this).setTitle(pf[1] + " 风控冷却时间")
                        .setItems(new String[]{"1 分钟", "3 分钟", "5 分钟", "10 分钟", "15 分钟", "30 分钟", "60 分钟"}, (d, w) -> { p.edit().putInt(key, Integer.parseInt(opts[w])).apply(); render(); })
                        .setNegativeButton("取消", null).show();
            });
        }

        c = card("保存位置");
        toggle(c, "按平台分文件夹", "Download/DM/多平台/抖音、/B站……；关闭时都放在 Download/DM/多平台", "byPlatform", true);
        c.addView(Ui.text(this, "手机存储 / Download / DM / 多平台\n用文件管理器打开“下载”或“Download”文件夹就能看到；下载好的视频也会出现在 DM 播放器里。", 12, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 16, 4, 16, 12));

        c = card("更新");
        TextView upState = Ui.text(this, "", 12, Ui.MUTED, false);
        action(c, "应用 " + BuildInfo.VERSION, "点这里检查更新", () -> Actions.checkUpdate(this, upState));
        c.addView(upState, Ui.margins(Ui.lp(-1, -2), this, 16, 0, 16, 10));
    }

    // ================= 浏览器 =================
    private void browser() {
        LinearLayout c = card("搜索与主页");
        choice(c, "搜索引擎", "在地址栏输入文字时用它搜索", "search", "baidu", keys(SEARCH), names(SEARCH));
        choice(c, "主页", "点底部主页按钮、新开窗口时显示", "homeMode", "dm",
                new String[]{"dm", "custom"}, new String[]{"DM 主页（常用网站 + 书签）", "自定义网址"});
        if ("custom".equals(p.getString("homeMode", "dm"))) {
            action(c, "自定义主页网址", p.getString("homeUrl", "未设置"), () -> askText("自定义主页网址", "homeUrl", "https://"));
        }

        c = card("广告与隐私");
        toggle(c, "屏蔽广告", "拦截广告、弹窗广告、跟踪统计，隐藏广告位", "adblock", true);
        Set<String> allow = p.getStringSet("adAllow", new HashSet<String>());
        action(c, "不屏蔽广告的网站", allow.isEmpty() ? "没有" : allow.size() + " 个：" + join(allow), this::manageAllow);
        toggle(c, "拦截网页自动弹出的新窗口", "只有你点了链接才打开新窗口", "blockPopups", true);
        choice(c, "网页要打开其他应用时", "例如网页里的“打开 App”", "openApps", "ask",
                new String[]{"ask", "never"}, new String[]{"先问我", "一律不打开"});
        toggle(c, "退出 DM 后保留打开的窗口", "下次打开浏览器时恢复上次的网页", "restoreTabs", true);

        c = card("网页视频");
        toggle(c, "网页视频手势", "在网页视频上按住倍速快进、左右滑动快进快退", "videoGesture", true);
        choice(c, "按住时的快进速度", null, "holdSpeed", "2", new String[]{"1.5", "2", "2.5", "3"}, new String[]{"1.5 倍", "2 倍", "2.5 倍", "3 倍"});
        choice(c, "网页视频默认倍速", "每个网页打开时自动设置", "defaultSpeed", "1",
                new String[]{"0.75", "1", "1.25", "1.5", "2"}, new String[]{"0.75 倍", "1 倍（正常）", "1.25 倍", "1.5 倍", "2 倍"});
        toggle(c, "自动检测网页视频", "底部“视频”按钮显示检测到的视频，可下载或播放", "sniff", true);

        c = card("网页显示");
        choice(c, "文字大小", null, "textZoom", "100",
                new String[]{"80", "90", "100", "115", "130", "150"}, new String[]{"80%（小）", "90%", "100%（标准）", "115%", "130%（大）", "150%（特大）"});
        toggle(c, "电脑版网页", "用电脑浏览器的身份打开网站（有些网站手机版没有下载按钮）", "desktopMode", false);
        toggle(c, "无图模式", "不加载网页图片，省流量", "noImages", false);
        toggle(c, "允许网页定位、摄像头等权限请求时询问", "关闭则一律拒绝", "askPerms", false);

        c = card("清除数据");
        action(c, "清除浏览历史", loadCount("history") + " 条", () -> confirm("清除全部浏览历史？", () -> { p.edit().putString("history", "[]").apply(); render(); }));
        action(c, "清除 Cookie 和网站数据", "网站登录会退出", () -> confirm("清除 Cookie 和网站数据？网站登录会退出。", () -> {
            CookieManager.getInstance().removeAllCookies(null);
            CookieManager.getInstance().flush();
            WebStorage.getInstance().deleteAllData();
            toast("已清除");
        }));
        action(c, "清除缓存", "网页图片、脚本等缓存文件", () -> confirm("清除浏览器缓存？", () -> {
            deleteDir(new java.io.File(getCacheDir(), "WebView"));
            deleteDir(new java.io.File(getDataDir(), "app_webview/Default/HTTP Cache"));
            toast("已清除缓存");
        }));
        action(c, "恢复默认设置", "书签、常用网站、历史不受影响", () -> confirm("把浏览器设置恢复成默认？", () -> {
            SharedPreferences.Editor e = p.edit();
            for (String k : new String[]{"search", "homeMode", "homeUrl", "adblock", "blockPopups", "openApps", "restoreTabs", "videoGesture",
                    "holdSpeed", "defaultSpeed", "sniff", "textZoom", "desktopMode", "noImages", "askPerms"}) e.remove(k);
            e.apply();
            render();
            toast("已恢复默认设置");
        }));
        note("设置改动后，打开新网页或刷新时生效。");
    }

    // ================= 播放器 =================
    private void player() {
        LinearLayout c = card("播放");
        choice(c, "屏幕方向", "右上角的旋转按钮可以随时切换", "orientation", "sensor",
                new String[]{"sensor", "portrait", "landscape", "auto"},
                new String[]{"跟着手机自动旋转（默认）", "固定竖屏", "固定横屏", "跟随视频（横视频横屏、竖视频竖屏）"});
        choice(c, "画面比例", "播放时点右上角的“原比例 / 全屏 / 裁剪 / 自动”也能切换", "videoScale", "fit",
                new String[]{"fit", "stretch", "crop", "auto"}, new String[]{"原比例：正常播放（默认）", "全屏：拉伸铺满整个屏幕", "裁剪：铺满屏幕，多出来的裁掉", "自动：横屏铺满，竖屏原比例"});
        choice(c, "默认播放速度", "在播放器里改倍速也会记住", "speed", "1",
                new String[]{"0.5", "0.75", "1", "1.25", "1.5", "2", "3"}, new String[]{"0.5 倍", "0.75 倍", "1 倍（正常）", "1.25 倍", "1.5 倍", "2 倍", "3 倍"});
        toggle(c, "记住播放位置", "下次打开同一个视频，从上次看到的地方继续", "resume", true);
        toggle(c, "自动播放下一个", "播完自动放列表里的下一个", "autoNext", true);
        toggle(c, "循环播放当前视频", "开启后“自动播放下一个”不生效", "loop", false);

        choice(c, "播放器列表排序", "也决定“上一个 / 下一个”和播放列表的顺序", "librarySort", "name",
                new String[]{"name", "oldest", "newest"}, new String[]{"按文件名（第1集、第2集…，默认）", "最新下载的在最下面", "最新下载的在最上面"});

        c = card("手势");
        choice(c, "按住屏幕快进的速度", null, "holdSpeed", "2", new String[]{"1.5", "2", "2.5", "3"}, new String[]{"1.5 倍", "2 倍", "2.5 倍", "3 倍"});
        toggle(c, "滑动快进时预览画面", "关闭（默认）：视频照常播放，松手后跳过去，不卡；打开：滑动时暂停，边滑边看画面", "seekPreview", false);
        choice(c, "左右滑动一屏快进", "滑得快会走得更多，慢慢滑可以细调", "seekRange", "auto",
                new String[]{"auto", "30", "60", "90", "180", "300"}, new String[]{"自动（按视频长短，默认）", "30 秒", "60 秒", "90 秒", "3 分钟", "5 分钟"});
        choice(c, "双击", null, "doubleTap", "pause",
                new String[]{"pause", "seek"}, new String[]{"暂停 / 播放", "左边后退 10 秒，右边前进 10 秒，中间暂停"});
        toggle(c, "左边上下滑调亮度", null, "gestureBright", true);
        toggle(c, "右边上下滑调音量", null, "gestureVolume", true);

        c = card("小窗与后台");
        toggle(c, "按 Home 键自动变成小窗", "播放中切到别的 App 时继续用小窗播放（Android 8.0 及以上）", "autoPip", true);
        toggle(c, "保持屏幕常亮", "播放时屏幕不自动熄灭", "keepOn", true);

        c = card("隐藏的视频");
        action(c, "隐藏视频密码", HideLock.hasPassword(this) ? "已设置：打开“已隐藏”需要输入密码（点这里修改或关闭）" : "没有设置：点这里设置后，打开“已隐藏”要输入密码",
                () -> HideLock.manage(this, this::render));

        c = card("播放记录");
        int n = 0;
        for (Map.Entry<String, ?> e : p.getAll().entrySet()) if (e.getKey().startsWith("pos:")) n++;
        final int cnt = n;
        action(c, "清除播放记录", cnt + " 个视频的播放位置", () -> confirm("清除全部播放位置记录？", () -> {
            SharedPreferences.Editor e = p.edit();
            for (String k : p.getAll().keySet()) if (k.startsWith("pos:")) e.remove(k);
            e.apply();
            render();
        }));
        Set<String> hidden = p.getStringSet("hidden", new HashSet<String>());
        action(c, "恢复从列表里移除的视频", hidden.isEmpty() ? "没有" : hidden.size() + " 个", () -> {
            p.edit().remove("hidden").apply();
            render();
            toast("已恢复，视频库里会重新显示");
        });
        action(c, "恢复默认设置", "播放记录不受影响", () -> confirm("把播放器设置恢复成默认？", () -> {
            SharedPreferences.Editor e = p.edit();
            for (String k : new String[]{"orientation", "speed", "videoScale", "resume", "autoNext", "loop", "holdSpeed", "seekRange", "doubleTap", "librarySort",
                    "gestureBright", "gestureVolume", "autoPip", "keepOn"}) e.remove(k);
            e.apply();
            render();
            toast("已恢复默认设置");
        }));
    }

    // ================= 卡片式设置项 =================
    private LinearLayout card(String title) {
        TextView t = Ui.text(this, title, 13, Ui.ACCENT, true);
        box.addView(t, Ui.margins(Ui.lp(-1, -2), this, 6, 16, 0, 6));
        LinearLayout c = Ui.col(this);
        c.setBackground(Ui.panel(this));
        c.setClipToOutline(true);
        if (!Ui.soft) c.setElevation(Ui.dp(this, 1));
        box.addView(c);
        return c;
    }

    private LinearLayout row(LinearLayout card, String title, String desc) {
        if (card.getChildCount() > 0) {
            View d = new View(this);
            d.setBackgroundColor(Ui.soft ? Ui.LINE : 0xFFEEF0F4);
            card.addView(d, Ui.margins(Ui.lp(-1, 1), this, 16, 0, 0, 0));
        }
        LinearLayout r = Ui.row(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setPadding(Ui.dp(this, 16), Ui.dp(this, 12), Ui.dp(this, 12), Ui.dp(this, 12));
        r.setMinimumHeight(Ui.dp(this, 56));
        r.setBackground(Ui.ripple(this));
        LinearLayout texts = Ui.col(this);
        texts.addView(Ui.text(this, title, 15, Ui.TEXT, false));
        if (desc != null && !desc.isEmpty()) {
            TextView d = Ui.text(this, desc, 12, Ui.MUTED, false);
            d.setPadding(0, Ui.dp(this, 2), 0, 0);
            texts.addView(d);
        }
        r.addView(texts, Ui.lp(0, -2, 1));
        card.addView(r);
        return r;
    }

    private void toggle(LinearLayout card, String title, String desc, String key, boolean def) {
        LinearLayout r = row(card, title, desc);
        Switch s = new Switch(this);
        Ui.styleSwitch(s);
        s.setChecked(p.getBoolean(key, def));
        s.setClickable(false);
        r.addView(s);
        r.setOnClickListener(v -> {
            boolean on = !s.isChecked();
            s.setChecked(on);
            p.edit().putBoolean(key, on).apply();
        });
    }

    private void choice(LinearLayout card, String title, String desc, String key, String def, String[] vals, String[] labels) {
        String cur = p.getString(key, def);
        int idx = 0;
        for (int i = 0; i < vals.length; i++) if (vals[i].equals(cur)) idx = i;
        LinearLayout r = row(card, title, desc);
        TextView v = Ui.text(this, labels[idx].replaceAll("（.*）", "") + "  ›", 14, Ui.MUTED, false);
        v.setMaxWidth(Ui.dp(this, 160));
        v.setGravity(Gravity.END);
        r.addView(v);
        final int sel = idx;
        r.setOnClickListener(x -> new AlertDialog.Builder(this).setTitle(title)
                .setSingleChoiceItems(labels, sel, (d, w) -> {
                    p.edit().putString(key, vals[w]).apply();
                    d.dismiss();
                    render();
                }).show());
    }

    private void action(LinearLayout card, String title, String desc, Runnable r) {
        LinearLayout row = row(card, title, desc);
        row.addView(Ui.text(this, "›", 18, Ui.MUTED, false));
        row.setOnClickListener(v -> r.run());
    }

    private void note(String s) {
        box.addView(Ui.text(this, s, 12, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 6, 12, 6, 0));
    }

    // ================= 小工具 =================
    /** 旧版本把播放速度存成数字，新版存成文字：自动转换，避免读取出错 */
    static void migrateSpeed(SharedPreferences p) {
        try { p.getString("speed", null); }
        catch (ClassCastException e) {
            float f = 1f;
            try { f = p.getFloat("speed", 1f); } catch (Exception ignored) { }
            p.edit().remove("speed").putString("speed", f == (int) f ? String.valueOf((int) f) : String.valueOf(f)).apply();
        }
    }

    private static String[] keys(String[][] a) { String[] r = new String[a.length]; for (int i = 0; i < a.length; i++) r[i] = a[i][0]; return r; }

    private static String[] names(String[][] a) { String[] r = new String[a.length]; for (int i = 0; i < a.length; i++) r[i] = a[i][1]; return r; }

    private static String join(Set<String> s) {
        StringBuilder b = new StringBuilder();
        for (String x : s) { if (b.length() > 0) b.append("、"); b.append(x); if (b.length() > 40) { b.append("…"); break; } }
        return b.toString();
    }

    private int loadCount(String key) {
        Object o = com.dm.core.Json.parse(p.getString(key, "[]"));
        return o instanceof List ? ((List<?>) o).size() : 0;
    }

    private void manageAllow() {
        final List<String> l = new ArrayList<>(p.getStringSet("adAllow", new HashSet<String>()));
        if (l.isEmpty()) { toast("还没有。在浏览器菜单里可以把某个网站设为“不屏蔽广告”"); return; }
        new AlertDialog.Builder(this).setTitle("不屏蔽广告的网站（点一个恢复屏蔽）")
                .setItems(l.toArray(new String[0]), (d, w) -> {
                    Set<String> s = new HashSet<>(l);
                    s.remove(l.get(w));
                    p.edit().putStringSet("adAllow", s).apply();
                    render();
                    toast(l.get(w) + " 已恢复屏蔽广告");
                })
                .setNegativeButton("关闭", null).show();
    }

    private void askText(String title, String key, String hint) {
        android.widget.EditText in = new android.widget.EditText(this);
        in.setSingleLine();
        in.setText(p.getString(key, hint));
        LinearLayout b = Ui.col(this);
        b.setPadding(Ui.dp(this, 20), Ui.dp(this, 8), Ui.dp(this, 20), 0);
        b.addView(in);
        new AlertDialog.Builder(this).setTitle(title).setView(b)
                .setNegativeButton("取消", null)
                .setPositiveButton("保存", (d, w) -> {
                    String v = in.getText().toString().trim();
                    if (!v.matches("(?i)^https?://.+")) v = "https://" + v.replaceFirst("(?i)^https?://", "");
                    p.edit().putString(key, v).apply();
                    render();
                }).show();
    }

    private void confirm(String msg, Runnable r) {
        new AlertDialog.Builder(this).setMessage(msg).setNegativeButton("取消", null).setPositiveButton("确定", (d, w) -> r.run()).show();
    }

    private void toast(String s) { Toast.makeText(this, s, Toast.LENGTH_SHORT).show(); }

    private static void deleteDir(java.io.File f) {
        java.io.File[] k = f.listFiles();
        if (k != null) for (java.io.File x : k) deleteDir(x);
        f.delete();
    }

    @SuppressWarnings("unused")
    private void unused(Intent i) { }
}
