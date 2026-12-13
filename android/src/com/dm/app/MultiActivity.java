package com.dm.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import com.dm.core.Json;
import com.dm.core.Links;
import com.dm.core.MediaSniff;
import com.dm.core.Task;
import com.dm.core.TaskManager;
import com.dm.core.Util;
import java.io.File;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 多平台下载：粘贴抖音、TikTok、小红书、B站、Instagram、YouTube 的分享链接，
 * DM 在自己的浏览器里打开这个作品并播放，把网页自己加载的视频、声音地址记下来，选好后用 DM 下载。
 * 不额外向平台发请求，也不绕过任何限制：网页能播放的，才能下载。
 */
public final class MultiActivity extends Activity implements MultiJobs.Watcher {
    private SharedPreferences p;
    private EditText input;
    private LinearLayout result, found, jobsBox, loginBox;
    private TextView status, titleView;
    private EditText nameInput;
    private Button dlBtn;
    private WebView web;
    private final Handler h = new Handler(Looper.getMainLooper());
    private final List<MediaSniff.Item> raw = new ArrayList<>();
    private final List<MediaSniff.Item> items = new ArrayList<>();
    private final List<CheckBox> checks = new ArrayList<>();
    private String platform, pageUrl, pageTitle = "";
    private long startedAt, lastNewAt;
    private boolean parsing;
    private String lastAuto = "";

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        p = MultiJobs.prefs(this);
        LinearLayout page = Ui.col(this);
        Ui.pageBg(page);
        LinearLayout bar = Ui.topBar(this, "多平台下载");
        bar.addView(barBtn("设置", v -> startActivity(new Intent(this, PrefsActivity.class).putExtra("kind", "multi"))));
        page.addView(bar);

        ScrollView sv = new ScrollView(this);
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 14), Ui.dp(this, 24));
        sv.addView(box);
        page.addView(sv, Ui.lp(-1, 0, 1));

        // 粘贴框
        LinearLayout inCard = panel(box);
        input = new EditText(this);
        input.setHint("粘贴分享链接或分享文字\n支持 抖音、TikTok、小红书、B站、Instagram、YouTube");
        input.setMinLines(3);
        input.setGravity(Gravity.TOP);
        input.setTextSize(14);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        input.setBackground(Ui.round(Ui.soft ? 0x10000000 : 0xFFF4F5F7, Ui.dp(this, 12)));
        input.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        inCard.addView(input, Ui.lp(-1, -2));
        LinearLayout btns = Ui.row(this);
        Button paste = Ui.button(this, "粘贴", false);
        paste.setOnClickListener(v -> { String c = clip(); if (c.isEmpty()) toast("剪贴板是空的"); else { input.setText(c); parse(); } });
        Button clear = Ui.button(this, "清空", false);
        clear.setOnClickListener(v -> { input.setText(""); stop(); result.setVisibility(View.GONE); });
        Button go = Ui.button(this, "解析", true);
        go.setOnClickListener(v -> parse());
        btns.addView(paste, Ui.margins(Ui.lp(0, Ui.dp(this, 44), 1), this, 0, 10, 6, 0));
        btns.addView(clear, Ui.margins(Ui.lp(0, Ui.dp(this, 44), 1), this, 0, 10, 6, 0));
        btns.addView(go, Ui.margins(Ui.lp(0, Ui.dp(this, 44), 1.4f), this, 0, 10, 0, 0));
        inCard.addView(btns, Ui.lp(-1, -2));

        // 解析结果
        result = panel(box);
        result.setVisibility(View.GONE);
        titleView = Ui.text(this, "", 16, Ui.TEXT, true);
        result.addView(titleView, Ui.margins(Ui.lp(-1, -2), this, 2, 0, 2, 6));
        status = Ui.text(this, "", 13, Ui.MUTED, false);
        result.addView(status, Ui.margins(Ui.lp(-1, -2), this, 2, 0, 2, 8));
        // 网页预览：作品在这里打开、播放（没自动播放时可以点一下播放）
        web = new WebView(this);
        setupWeb();
        result.addView(web, Ui.lp(-1, Ui.dp(this, 210)));
        found = Ui.col(this);
        result.addView(found, Ui.margins(Ui.lp(-1, -2), this, 0, 8, 0, 0));
        result.addView(Ui.text(this, "文件名", 13, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 2, 10, 0, 4));
        nameInput = new EditText(this);
        nameInput.setSingleLine(true);
        nameInput.setTextSize(14);
        result.addView(nameInput, Ui.lp(-1, -2));
        dlBtn = Ui.button(this, "下载", true);
        dlBtn.setEnabled(false);
        dlBtn.setOnClickListener(v -> download());
        result.addView(dlBtn, Ui.margins(Ui.lp(-1, Ui.dp(this, 46)), this, 0, 12, 0, 0));
        TextView mode = Ui.text(this, "", 12, Ui.MUTED, false);
        mode.setTag("mode");
        result.addView(mode, Ui.margins(Ui.lp(-1, -2), this, 2, 6, 2, 0));

        // 平台登录状态（在解析结果下面）
        loginBox = panel(box);

        // 最近的下载
        box.addView(Ui.text(this, "最近的下载", 13, Ui.ACCENT, true), Ui.margins(Ui.lp(-1, -2), this, 6, 18, 0, 6));
        jobsBox = Ui.col(this);
        box.addView(jobsBox, Ui.lp(-1, -2));

        page.addView(Ui.sectionBar(this, 0));
        setContentView(page);
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        handleIntent(i);
    }

    /** 从别的 App 分享过来的文字 */
    private void handleIntent(Intent i) {
        String t = i == null ? null : i.getStringExtra(Intent.EXTRA_TEXT);
        if (t != null && Links.find(t) != null) { input.setText(t); lastAuto = t; h.post(this::parse); }
    }

    @Override
    protected void onResume() {
        super.onResume();
        MultiJobs.watch(this);
        renderJobs();
        renderLogin(); // 从 DM 浏览器登录回来后刷新
        UpdateGate.check(this);
        TextView mode = result.findViewWithTag("mode");
        if (mode != null) mode.setText("保存模式：" + modeName(p.getString("mode", "merged")) + "（在设置里改）");
    }

    @Override
    protected void onPause() {
        super.onPause();
        MultiJobs.unwatch(this);
    }

    @Override
    public void onWindowFocusChanged(boolean has) {
        super.onWindowFocusChanged(has);
        // 自动粘贴并解析：剪贴板里有新的分享链接（安卓 10 以后要有焦点才能读剪贴板）
        if (!has || !p.getBoolean("autoPaste", true) || parsing) return;
        String c = clip();
        if (c.isEmpty() || c.equals(lastAuto) || Links.find(c) == null || Links.platform(Links.find(c)) == null) return;
        lastAuto = c;
        input.setText(c);
        parse();
    }

    @Override
    protected void onDestroy() {
        stop();
        web.destroy();
        super.onDestroy();
    }

    @Override public void changed() { renderJobs(); }

    // ================= 解析 =================
    @SuppressLint("SetJavaScriptEnabled")
    private void setupWeb() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false); // 让作品自动播放，才能拿到视频地址
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true); // 和 DM 浏览器共用登录状态
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                // 只是看一眼网页自己要加载的地址，不改、不拦
                MediaSniff.Item it = MediaSniff.classify(r.getUrl().toString(), r.getRequestHeaders() == null ? null : r.getRequestHeaders().get("Accept"));
                if (it != null) h.post(() -> add(it));
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                return !u.startsWith("http"); // 网页要跳去抖音、B站 App：不跳，留在这里
            }

            @Override
            public void onPageFinished(WebView v, String u) {
                if (u.startsWith("http")) pageUrl = u;
            }
        });
    }

    private void parse() {
        String text = input.getText().toString();
        String url = Links.find(text);
        if (url == null) { toast("没有找到链接，请粘贴分享链接或包含链接的分享文字"); return; }
        stop();
        platform = Links.platform(url);
        pageUrl = url;
        pageTitle = "";
        raw.clear();
        items.clear();
        result.setVisibility(View.VISIBLE);
        found.removeAllViews();
        checks.clear();
        dlBtn.setEnabled(false);
        // 分享文字里的标题先当文件名（去掉链接和“复制此链接…”）
        String guess = MediaSniff.titleFromShare(text, url);
        nameInput.setText(guess);
        titleView.setText(platform == null ? "网页" : Links.name(platform));
        status.setText("youtube".equals(platform)
                ? "正在打开……YouTube 的视频是边播边分段加载的，多数情况下没法整段下载"
                : "正在打开作品并播放，找到视频后会列在下面（没有自动播放的话，点一下上面网页里的播放按钮）");
        parsing = true;
        startedAt = System.currentTimeMillis();
        lastNewAt = 0;
        web.loadUrl(url);
        h.postDelayed(probe, 1500);
    }

    private void stop() {
        parsing = false;
        h.removeCallbacks(probe);
        if (web != null) { web.stopLoading(); web.loadUrl("about:blank"); }
    }

    /** 每 1.5 秒看一下网页：标题、video 标签的地址；顺便静音、点播放 */
    private final Runnable probe = new Runnable() {
        @Override public void run() {
            if (!parsing) return;
            web.evaluateJavascript("(function(){var r={t:(document.querySelector('meta[property=\"og:title\"]')||{}).content||document.title||'',v:[]};"
                    + "document.querySelectorAll('video,audio').forEach(function(x){x.muted=true;if(x.paused){var p=x.play();if(p&&p.catch)p.catch(function(){});}"
                    + "var s=x.currentSrc||x.src;if(s&&s.indexOf('http')==0)r.v.push(s);x.querySelectorAll('source').forEach(function(y){if(y.src)r.v.push(y.src);});});"
                    + "return JSON.stringify(r);})()", res -> {
                try {
                    Object o = Json.parse(String.valueOf(Json.parse(res)));
                    if (o instanceof Map) {
                        @SuppressWarnings("unchecked") Map<String, Object> m = (Map<String, Object>) o;
                        String t = MediaSniff.cleanTitle(Json.str(m, "t", ""));
                        if (!t.isEmpty() && !t.matches("(?i)(抖音|douyin|tiktok|小红书|bilibili|哔哩哔哩|instagram|youtube).{0,10}")) {
                            pageTitle = t;
                            titleView.setText(t);
                        }
                        Object vs = m.get("v");
                        if (vs instanceof List) for (Object x : (List<?>) vs) add(MediaSniff.classify(String.valueOf(x), "video/mp4"));
                    }
                } catch (Exception ignored) { }
            });
            long now = System.currentTimeMillis();
            boolean enough = !raw.isEmpty() && lastNewAt > 0 && now - lastNewAt > 3000; // 3 秒没有新地址了
            if (enough || now - startedAt > 25_000) { finishParse(); return; }
            h.postDelayed(this, 1500);
        }
    };

    private void add(MediaSniff.Item it) {
        if (it == null || !parsing) return;
        for (MediaSniff.Item x : raw) if (x.key.equals(it.key)) return;
        raw.add(it);
        lastNewAt = System.currentTimeMillis();
        status.setText("已经找到 " + raw.size() + " 个，继续检查有没有更清楚的……");
    }

    private void finishParse() {
        parsing = false;
        h.removeCallbacks(probe);
        web.evaluateJavascript("document.querySelectorAll('video,audio').forEach(function(x){x.pause();})", null);
        items.clear();
        items.addAll(MediaSniff.organize(raw));
        found.removeAllViews();
        checks.clear();
        if (items.isEmpty()) {
            status.setText("youtube".equals(platform)
                    ? "没有找到能整段下载的视频。YouTube 是边播边分段加载的，DM 没法下载。"
                    : "没有找到视频。可以点一下上面网页里的播放按钮后再点“解析”；需要登录才能看的，先在 DM 浏览器里登录这个平台。");
            Button open = Ui.button(this, "在 DM 浏览器里打开", false);
            open.setOnClickListener(v -> startActivity(new Intent(this, BrowserActivity.class).putExtra("url", pageUrl).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)));
            found.addView(open, Ui.lp(-1, Ui.dp(this, 42)));
            return;
        }
        List<MediaSniff.Item> pick = MediaSniff.pickDefault(items, p.getBoolean("preferAvc", true));
        status.setText("找到 " + items.size() + " 个，已经选好推荐的" + (pick.size() == 2 ? "（画面 + 声音，下载后自动合成）" : "") + "，也可以自己勾选");
        for (MediaSniff.Item it : items) {
            CheckBox cb = new CheckBox(this);
            cb.setText(it.label() + ("avc".equals(it.codec) ? " · H.264" : "hevc".equals(it.codec) ? " · H.265/AV1" : ""));
            cb.setTextSize(14);
            cb.setTextColor(Ui.TEXT);
            cb.setChecked(pick.contains(it));
            if (Ui.soft) cb.setButtonTintList(android.content.res.ColorStateList.valueOf(0xFF2F3A3D));
            checks.add(cb);
            found.addView(cb, Ui.lp(-1, -2));
        }
        if (!pageTitle.isEmpty() && nameInput.getText().toString().trim().isEmpty()) nameInput.setText(pageTitle);
        if (nameInput.getText().toString().trim().isEmpty()) nameInput.setText((platform == null ? "视频" : Links.name(platform)) + "_" + System.currentTimeMillis() / 1000);
        dlBtn.setEnabled(true);
    }

    // ================= 下载 =================
    private void download() {
        List<MediaSniff.Item> sel = new ArrayList<>();
        for (int i = 0; i < checks.size(); i++) if (checks.get(i).isChecked()) sel.add(items.get(i));
        if (sel.isEmpty()) { toast("请至少勾选一个"); return; }
        String name = Util.sanitize(nameInput.getText().toString().trim());
        if (name.isEmpty()) name = "视频_" + System.currentTimeMillis() / 1000;
        String mode = p.getString("mode", "merged");
        File dir = new File(DmApp.downloadDir(), "多平台");
        if (p.getBoolean("byPlatform", true) && platform != null) dir = new File(dir, Links.name(platform));
        dir.mkdirs();
        TaskManager m = DmApp.get().manager();
        String ua = web.getSettings().getUserAgentString();
        // 勾了一个画面 + 一个声音：一组，下完合成；其他的每个单独一组
        MediaSniff.Item v = null, a = null;
        List<MediaSniff.Item> singles = new ArrayList<>();
        for (MediaSniff.Item it : sel) {
            if ("v".equals(it.kind) && v == null) v = it;
            else if ("a".equals(it.kind) && a == null) a = it;
            else singles.add(it);
        }
        int jobs = 0;
        try {
            if (v != null && a != null) {
                MultiJobs.Job j = newJob(name, mode);
                if ("audio".equals(mode)) j.tasks.add(add(m, a, dir, name + ".m4a", ua).id);
                else if ("video".equals(mode)) j.tasks.add(add(m, v, dir, name + ".mp4", ua).id);
                else {
                    j.split = true;
                    j.tasks.add(add(m, v, dir, name + "_视频轨.mp4", ua).id);
                    j.tasks.add(add(m, a, dir, name + "_音频轨.m4a", ua).id);
                }
                MultiJobs.add(this, j);
                jobs++;
            } else {
                if (v != null) singles.add(0, v);
                if (a != null) singles.add(a);
            }
            for (int i = 0; i < singles.size(); i++) {
                MediaSniff.Item it = singles.get(i);
                String n = name + (singles.size() > 1 ? "_" + (i + 1) : "");
                MultiJobs.Job j = newJob(n, mode);
                j.tasks.add(add(m, it, dir, n + "." + it.ext, ua).id);
                MultiJobs.add(this, j);
                jobs++;
            }
        } catch (Exception e) {
            toast("开始下载失败：" + e.getMessage());
            return;
        }
        DmApp.get().ensureService();
        toast("已开始下载 " + jobs + " 个，进度在下面“最近的下载”和“下载”里都能看到");
        result.setVisibility(View.GONE);
        stop();
        input.setText("");
    }

    private MultiJobs.Job newJob(String name, String mode) {
        MultiJobs.Job j = new MultiJobs.Job();
        j.id = java.util.UUID.randomUUID().toString();
        j.name = name;
        j.platform = platform == null ? "" : platform;
        j.mode = mode;
        j.page = pageUrl;
        j.createdAt = System.currentTimeMillis();
        return j;
    }

    private Task add(TaskManager m, MediaSniff.Item it, File dir, String filename, String ua) {
        Map<String, String> hd = new HashMap<>();
        String c = CookieManager.getInstance().getCookie(it.url);
        if (c != null && !c.isEmpty()) hd.put("Cookie", c);
        if (pageUrl != null && pageUrl.startsWith("http")) hd.put("Referer", pageUrl);
        hd.put("User-Agent", ua);
        return m.add(it.url, filename, dir.getAbsolutePath(), 0, hd, "hls".equals(it.kind) ? "hls" : "file", true);
    }

    // ================= 平台登录状态 =================
    /** 平台、登录后才有的 Cookie、登录页 */
    private static final String[][] LOGIN = {
            {"douyin", "https://www.douyin.com/", "sessionid,sessionid_ss", "https://www.douyin.com/"},
            {"tiktok", "https://www.tiktok.com/", "sessionid,sessionid_ss", "https://www.tiktok.com/login"},
            {"xiaohongshu", "https://www.xiaohongshu.com/", "customer-sso-sid,access-token-creator.xiaohongshu.com", "https://www.xiaohongshu.com/explore"},
            {"bilibili", "https://www.bilibili.com/", "SESSDATA", "https://passport.bilibili.com/login"},
            {"youtube", "https://www.youtube.com/", "LOGIN_INFO,SAPISID", "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fm.youtube.com%2F"},
            {"instagram", "https://www.instagram.com/", "sessionid", "https://www.instagram.com/accounts/login/"},
    };

    /** 看 DM 浏览器里有没有这个平台登录后才有的 Cookie（只在手机上判断，不联网） */
    static boolean loggedIn(String site, String names) {
        String c = CookieManager.getInstance().getCookie(site);
        if (c == null) return false;
        for (String part : c.split(";")) {
            String[] kv = part.trim().split("=", 2);
            if (kv.length == 2 && kv[1].trim().length() > 8) for (String n : names.split(",")) if (n.equals(kv[0].trim())) return true;
        }
        return false;
    }

    private void renderLogin() {
        loginBox.removeAllViews();
        loginBox.addView(Ui.text(this, "平台登录状态", 16, Ui.TEXT, true), Ui.margins(Ui.lp(-1, -2), this, 2, 0, 0, 6));
        for (int i = 0; i < LOGIN.length; i++) {
            String[] L = LOGIN[i];
            if (i > 0) {
                View d = new View(this);
                d.setBackgroundColor(Ui.LINE);
                loginBox.addView(d, Ui.lp(-1, 1));
            }
            boolean on = loggedIn(L[1], L[2]) || ("xiaohongshu".equals(L[0]) && loggedIn("https://www.rednote.com/", L[2] + ",web_session")); // 小红书国际版 rednote.com
            LinearLayout row = Ui.row(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(Ui.dp(this, 2), Ui.dp(this, 10), Ui.dp(this, 2), Ui.dp(this, 10));
            row.setBackground(Ui.ripple(this));
            TextView tag = Ui.text(this, Links.name(L[0]), 13, Color.WHITE, true);
            tag.setPadding(Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10), Ui.dp(this, 4));
            tag.setBackground(Ui.round(platformColor(L[0]), Ui.dp(this, 8)));
            row.addView(tag);
            row.addView(new View(this), Ui.lp(0, 1, 1));
            row.addView(Ui.text(this, on ? "已登录" : "未检测到登录  ›", 14, on ? Ui.ACCENT : Ui.MUTED, on));
            row.setOnClickListener(v -> {
                if (on) {
                    new AlertDialog.Builder(this).setTitle(Links.name(L[0]) + " 已登录")
                            .setItems(new String[]{"打开" + Links.name(L[0]) + "（查看或切换账号）", "退出登录（清除 DM 里这个平台的登录信息）"}, (d, w) -> {
                                if (w == 0) openLogin(L[3]);
                                else { logout(L[1]); renderLogin(); toast("已退出 " + Links.name(L[0])); }
                            }).setNegativeButton("取消", null).show();
                } else {
                    if ("youtube".equals(L[0])) toast("Google 可能不允许在 App 内置浏览器里登录；登不上也可以先解析公开视频");
                    openLogin(L[3]);
                }
            });
            loginBox.addView(row, Ui.lp(-1, -2));
        }
        loginBox.addView(Ui.text(this, "登录状态根据 DM 浏览器里的登录信息判断（只在手机上判断，不联网）。未登录时部分作品可能解析不到；点平台就在 DM 浏览器里打开登录页，登录后回到这里即可。", 12, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 2, 8, 2, 0));
    }

    private void openLogin(String url) {
        startActivity(new Intent(this, BrowserActivity.class).putExtra("url", url).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
    }

    /** 清除这个平台在 DM 里的 Cookie（把每个 Cookie 设成已过期） */
    private void logout(String site) {
        CookieManager cm = CookieManager.getInstance();
        String c = cm.getCookie(site);
        if (c == null) return;
        String host = Uri.parse(site).getHost();
        String domain = host == null ? "" : host.replaceFirst("^www\\.", "");
        for (String part : c.split(";")) {
            String name = part.trim().split("=", 2)[0];
            if (name.isEmpty()) continue;
            String exp = name + "=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/";
            cm.setCookie(site, exp);
            cm.setCookie(site, exp + "; Domain=." + domain);
        }
        cm.flush();
    }

    // ================= 最近的下载 =================
    private void renderJobs() {
        jobsBox.removeAllViews();
        List<MultiJobs.Job> l = MultiJobs.list(this);
        if (l.isEmpty()) {
            jobsBox.addView(Ui.text(this, "还没有下载。粘贴分享链接，点“解析”试试。", 13, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 6, 4, 6, 0));
            return;
        }
        for (MultiJobs.Job j : l) {
            LinearLayout row = Ui.row(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setBackground(Ui.card(this, Color.WHITE));
            row.setPadding(Ui.dp(this, 14), Ui.dp(this, 12), Ui.dp(this, 14), Ui.dp(this, 12));
            TextView tag = Ui.text(this, j.platform.isEmpty() ? "网页" : Links.name(j.platform), 11, Color.WHITE, true);
            tag.setPadding(Ui.dp(this, 7), Ui.dp(this, 2), Ui.dp(this, 7), Ui.dp(this, 2));
            tag.setBackground(Ui.round(platformColor(j.platform), Ui.dp(this, 6)));
            row.addView(tag, Ui.margins(Ui.lp(-2, -2), this, 0, 0, 10, 0));
            LinearLayout col = Ui.col(this);
            TextView n = Ui.text(this, j.name, 14, Ui.TEXT, true);
            n.setMaxLines(2);
            n.setEllipsize(android.text.TextUtils.TruncateAt.END);
            col.addView(n);
            TextView st = Ui.text(this, MultiJobs.statusText(j), 12, "error".equals(j.state) ? Ui.ERR : "done".equals(j.state) ? Ui.OK : Ui.MUTED, false);
            col.addView(st);
            row.addView(col, Ui.lp(0, -2, 1));
            row.setOnClickListener(v -> {
                if ("done".equals(j.state) && new File(j.out).exists()) PlayerActivity.playFile(this, new File(j.out), new ArrayList<>());
                else startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
            });
            row.setOnLongClickListener(v -> {
                new AlertDialog.Builder(this).setTitle(j.name)
                        .setItems(new String[]{"打开作品页面（在 DM 浏览器里）", "删除这条记录（文件保留）"}, (d, w) -> {
                            if (w == 0) startActivity(new Intent(this, BrowserActivity.class).putExtra("url", j.page).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
                            else MultiJobs.remove(this, j);
                        }).setNegativeButton("取消", null).show();
                return true;
            });
            jobsBox.addView(row, Ui.margins(Ui.lp(-1, -2), this, 0, 0, 0, 8));
        }
    }

    private static int platformColor(String p) {
        switch (p == null ? "" : p) {
            case "douyin": return 0xFF161823;
            case "tiktok": return 0xFF25F4EE - 0x00505000;
            case "xiaohongshu": return 0xFFFF2442;
            case "bilibili": return 0xFFFB7299;
            case "youtube": return 0xFFFF0000;
            case "instagram": return 0xFFC13584;
            default: return 0xFF64748B;
        }
    }

    // ================= 小工具 =================
    private String clip() {
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            if (cm == null || !cm.hasPrimaryClip() || cm.getPrimaryClip().getItemCount() == 0) return "";
            CharSequence t = cm.getPrimaryClip().getItemAt(0).coerceToText(this);
            return t == null ? "" : t.toString().trim();
        } catch (Exception e) { return ""; }
    }

    private static String modeName(String m) {
        for (String[] x : MultiJobs.MODES) if (x[0].equals(m)) return x[1].replace("（默认）", "");
        return m;
    }

    private LinearLayout panel(LinearLayout box) {
        LinearLayout c = Ui.col(this);
        c.setBackground(Ui.panel(this));
        if (!Ui.soft) c.setElevation(Ui.dp(this, 1));
        c.setPadding(Ui.dp(this, 14), Ui.dp(this, 14), Ui.dp(this, 14), Ui.dp(this, 14));
        box.addView(c, Ui.margins(Ui.lp(-1, -2), this, 0, 0, 0, 12));
        return c;
    }

    private TextView barBtn(String text, View.OnClickListener l) {
        TextView b = Ui.text(this, text, 14, Color.WHITE, true);
        b.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        b.setOnClickListener(l);
        return b;
    }

    private void toast(String s) { Toast.makeText(this, s, Toast.LENGTH_LONG).show(); }
}
