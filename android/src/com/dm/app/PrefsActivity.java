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
        kind = "player".equals(getIntent().getStringExtra("kind")) ? "player" : "browser";
        p = getSharedPreferences(kind, MODE_PRIVATE);
        migrateSpeed(p);
        LinearLayout page = Ui.col(this);
        Ui.pageBg(page);
        page.addView(Ui.topBar(this, "player".equals(kind) ? "播放器设置" : "浏览器设置"));
        ScrollView sv = new ScrollView(this);
        box = Ui.col(this);
        box.setPadding(Ui.dp(this, 14), Ui.dp(this, 6), Ui.dp(this, 14), Ui.dp(this, 30));
        sv.addView(box);
        page.addView(sv, Ui.lp(-1, 0, 1));
        setContentView(page);
        render();
        if (getIntent().getBooleanExtra("openExt", false)) box.post(this::manageExtRules); // 浏览器工具栏“扩展”→ 广告拦截扩展
    }

    private void render() {
        box.removeAllViews();
        if ("player".equals(kind)) player(); else browser();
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
        List<com.dm.core.ExtRules.Set> ers = com.dm.core.ExtRules.list();
        int erOn = 0, erCount = 0;
        for (com.dm.core.ExtRules.Set s : ers) if (s.enabled) { erOn++; erCount += s.count; }
        action(c, "广告拦截扩展（AdGuard 等）", ers.isEmpty() ? "导入电脑上用的广告拦截扩展（.crx），用它的拦截规则去广告"
                : erOn + " 个已启用，共 " + erCount + " 条拦截规则", this::manageExtRules);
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
        toggle(c, "网页里的视频右上角显示下载图标", "点一下只下载这一个视频", "dlIcon", true);
        titleJunkRow(c);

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
                    "holdSpeed", "defaultSpeed", "sniff", "textZoom", "desktopMode", "noImages", "askPerms", "titleJunk"}) e.remove(k);
            com.dm.core.TitleClean.setWords(null);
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

        c = card("文件名过滤词");
        titleJunkRow(c, false); // 和浏览器设置里的是同一份；标题已经是“文件名过滤词”，这一行只显示内容

        c = card("手势");
        choice(c, "按住屏幕快进的速度", null, "holdSpeed", "2", new String[]{"1.5", "2", "2.5", "3"}, new String[]{"1.5 倍", "2 倍", "2.5 倍", "3 倍"});
        toggle(c, "滑动快进时预览画面", "关闭（默认）：视频照常播放，松手后跳过去，不卡；打开：滑动时暂停，边滑边看画面", "seekPreview", false);
        choice(c, "左右滑动一屏快进", "滑得快会走得更多，慢慢滑可以细调", "seekRange", "auto",
                new String[]{"auto", "30", "60", "90", "180", "300"}, new String[]{"自动（按视频长短，默认）", "30 秒", "60 秒", "90 秒", "3 分钟", "5 分钟"});
        toggle(c, "左边上下滑调亮度", null, "gestureBright", true);
        toggle(c, "右边上下滑调音量", null, "gestureVolume", true);

        c = card("小窗与后台");
        toggle(c, "按 Home 键自动变成小窗", "播放中切到别的 App 时继续用小窗播放（Android 8.0 及以上）", "autoPip", true);
        toggle(c, "保持屏幕常亮", "播放时屏幕不自动熄灭", "keepOn", true);

        c = card("隐藏的视频");
        action(c, "隐藏视频密码", HideLock.hasPassword(this) ? "已设置：打开“隐藏”需要输入密码（点这里修改或关闭）" : "没有设置：点这里设置后，打开“隐藏”要输入密码",
                () -> HideLock.manage(this, this::render));
        action(c, HideLock.adminChanged(this) ? "修改管理密码" : "设置管理密码", HideLock.adminChanged(this) ? "已设置：忘记隐藏密码时用它清除" : "还没有设置：忘记隐藏密码时要用它清除，点这里设置",
                () -> HideLock.changeAdmin(this, this::render));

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
        r.setOnClickListener(x -> new Tr.Builder(this).setTitle(title)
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

    // ---------- 广告拦截扩展：只用扩展里的拦截规则（安卓网页组件不能运行 Chrome 扩展） ----------
    private static final int PICK_CRX = 7301;

    private void manageExtRules() {
        final List<com.dm.core.ExtRules.Set> l = com.dm.core.ExtRules.list();
        String[] items = new String[l.size()];
        for (int i = 0; i < items.length; i++) {
            com.dm.core.ExtRules.Set s = l.get(i);
            items[i] = (s.enabled ? "✓ " : "○ ") + s.name + (s.version.isEmpty() ? "" : " v" + s.version) + " · " + s.count + " 条规则" + (s.enabled ? "" : "（已关闭）");
        }
        AlertDialog.Builder b = new Tr.Builder(this).setTitle("广告拦截扩展")
                .setNeutralButton("导入 .crx / .zip…", (d, w) -> {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                    try { startActivityForResult(i, PICK_CRX); } catch (Exception e) { toast("打不开文件选择"); }
                })
                .setPositiveButton("关闭", null);
        if (items.length == 0) {
            b.setMessage("手机上的网页组件不能运行 Chrome 扩展，但可以导入广告拦截扩展（例如 AdGuard）里的拦截规则，由 DM 浏览器按规则拦广告。\n\n"
                    + "怎么获得扩展文件：在 DM 浏览器里打开 crxsoso.com，搜索扩展后下载 .crx，DM 会问你是否导入；也可以把电脑上的 .crx 传到手机，再点下面的“导入”。");
        } else {
            b.setItems(items, (d, w) -> {
                com.dm.core.ExtRules.Set s = l.get(w);
                new Tr.Builder(this).setTitle(s.name)
                        .setItems(new String[]{s.enabled ? "关闭（暂时不用它的规则）" : "打开", "删除"}, (d2, w2) -> {
                            if (w2 == 0) com.dm.core.ExtRules.setEnabled(s.id, !s.enabled);
                            else com.dm.core.ExtRules.remove(s.id);
                            toast(w2 == 0 ? (s.enabled ? "已关闭" : "已打开") : "已删除");
                            render();
                        }).show();
            });
        }
        b.show();
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != PICK_CRX || res != RESULT_OK || data == null || data.getData() == null) return;
        final android.net.Uri uri = data.getData();
        toast("正在导入…");
        new Thread(() -> {
            String msg;
            try {
                java.io.File f = new java.io.File(getCacheDir(), "import-ext.crx");
                try (java.io.InputStream in = getContentResolver().openInputStream(uri); java.io.FileOutputStream o = new java.io.FileOutputStream(f)) {
                    byte[] buf = new byte[65536];
                    for (int n; (n = in.read(buf)) > 0; ) o.write(buf, 0, n);
                }
                com.dm.core.ExtRules.Set s = com.dm.core.ExtRules.importFile(f);
                f.delete();
                msg = "已导入“" + s.name + "”：" + s.count + " 条拦截规则，打开网页就生效";
            } catch (Throwable e) {
                msg = "导入失败：" + e.getMessage();
            }
            final String m = msg;
            runOnUiThread(() -> { Tr.toast(this, m, Toast.LENGTH_LONG).show(); render(); });
        }).start();
    }

    private void manageAllow() {
        final List<String> l = new ArrayList<>(p.getStringSet("adAllow", new HashSet<String>()));
        if (l.isEmpty()) { toast("还没有。在浏览器菜单里可以把某个网站设为“不屏蔽广告”"); return; }
        new Tr.Builder(this).setTitle("不屏蔽广告的网站（点一个恢复屏蔽）")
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
        new Tr.Builder(this).setTitle(title).setView(b)
                .setNegativeButton("取消", null)
                .setPositiveButton("保存", (d, w) -> {
                    String v = in.getText().toString().trim();
                    if (!v.matches("(?i)^https?://.+")) v = "https://" + v.replaceFirst("(?i)^https?://", "");
                    p.edit().putString(key, v).apply();
                    render();
                }).show();
    }

    /** 设置里的“文件名过滤词”一行（浏览器设置、播放器设置里都有，存在同一个地方） */
    private void titleJunkRow(LinearLayout c) { titleJunkRow(c, true); }

    /** titled：false 时这一行不再写“文件名过滤词”几个字（外面的标题已经是了），只显示有哪些词；一个都没有就是“无过滤词” */
    private void titleJunkRow(LinearLayout c, boolean titled) {
        String junk = getSharedPreferences("browser", MODE_PRIVATE).getString("titleJunk", "");
        List<String> ws = com.dm.core.TitleClean.words(junk);
        String content = ws.isEmpty() ? Tr.t("无过滤词") : android.text.TextUtils.join("、", ws);
        if (titled) action(c, "文件名过滤词", Tr.t("下载时用网页标题起名，去掉这些字，可以自己添加：") + content, this::editTitleJunk);
        else action(c, content, Tr.t("下载时用网页标题起名，去掉这些字，点这里自己添加"), this::editTitleJunk);
    }

    /** 网页标题当文件名时去掉的字（例如“短剧视频”“在线观看”），一行一个或用逗号隔开；上面有“添加一个词” */
    private void editTitleJunk() {
        final SharedPreferences bp = getSharedPreferences("browser", MODE_PRIVATE); // 存在浏览器设置里（播放器设置里改的也是这一份）
        android.widget.EditText in = new android.widget.EditText(this);
        in.setMinLines(4);
        in.setGravity(Gravity.TOP);
        String cur = bp.getString("titleJunk", "");
        in.setText(android.text.TextUtils.join("，", com.dm.core.TitleClean.words(cur)));
        LinearLayout b = Ui.col(this);
        b.setPadding(Ui.dp(this, 20), Ui.dp(this, 8), Ui.dp(this, 20), 0);
        b.addView(Ui.text(this, "用网页标题给下载的视频起名时，去掉这些字。标题后面用 | - _ 隔开的一段里有这些字的，整段去掉（例如“| 某某短剧”）。词和词之间用逗号隔开，例如：原创，在线", 13, Ui.MUTED, false));
        // 添加一个词：输入后点“添加”，加到下面列表的最后
        LinearLayout addRow = Ui.row(this);
        addRow.setGravity(Gravity.CENTER_VERTICAL);
        android.widget.EditText one = new android.widget.EditText(this);
        one.setSingleLine();
        one.setHint(Tr.t("要添加的词，用逗号隔开，例如 原创，在线"));
        android.widget.Button addBtn = new android.widget.Button(this);
        addBtn.setText(Tr.t("添加"));
        addBtn.setOnClickListener(v -> {
            // 一次可以加好几个：原创，在线（中文逗号、英文逗号、顿号都行）
            if (one.getText().toString().trim().isEmpty()) return; // 空的会被当成“用默认的”，这里直接不管
            List<String> have = new ArrayList<>(com.dm.core.TitleClean.words(in.getText().toString()));
            List<String> added = new ArrayList<>();
            for (String w : com.dm.core.TitleClean.words(one.getText().toString())) if (!have.contains(w)) { have.add(w); added.add(w); }
            one.setText("");
            if (added.isEmpty()) return;
            in.setText(android.text.TextUtils.join("，", have));
            Tr.toast(this, Tr.t("已添加，点“保存”生效：") + android.text.TextUtils.join("、", added), Toast.LENGTH_SHORT).show();
        });
        addRow.addView(one, Ui.lp(0, -2, 1));
        addRow.addView(addBtn);
        b.addView(addRow);
        b.addView(in);
        new Tr.Builder(this).setTitle("文件名过滤词").setView(b)
                .setNegativeButton("取消", null)
                .setNeutralButton("恢复默认", (d, w) -> { bp.edit().remove("titleJunk").apply(); com.dm.core.TitleClean.setWords(null); render(); })
                .setPositiveButton("保存", (d, w) -> {
                    String v = in.getText().toString().trim();
                    bp.edit().putString("titleJunk", v).apply();
                    com.dm.core.TitleClean.setWords(v);
                    render();
                }).show();
    }

    private void confirm(String msg, Runnable r) {
        new Tr.Builder(this).setMessage(msg).setNegativeButton("取消", null).setPositiveButton("确定", (d, w) -> r.run()).show();
    }

    private void toast(String s) { Tr.toast(this, s, Toast.LENGTH_SHORT).show(); }

    private static void deleteDir(java.io.File f) {
        java.io.File[] k = f.listFiles();
        if (k != null) for (java.io.File x : k) deleteDir(x);
        f.delete();
    }

    @SuppressWarnings("unused")
    private void unused(Intent i) { }
}
