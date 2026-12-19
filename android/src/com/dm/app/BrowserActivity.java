package com.dm.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.BaseAdapter;
import android.widget.EditText;
import android.widget.ListView;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import com.dm.core.Json;
import com.dm.downloader.R;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.io.File;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * DM 浏览器：能浏览网页、看视频，点下载链接直接交给 DM。
 * - 多窗口：地址栏右边的数字按钮打开窗口列表（缩略图），窗口名跟着网页标题变化
 * - 地址栏里的五角星：空心 = 没收藏，点一下变实心 = 已加入书签
 * - 主页的常用网站可以添加、修改、删除；书签可以改名、删除
 * - 自动嗅探网页里的视频 / 音频，可下载或用 DM 播放器播放
 * - 网页视频：按住倍速快进，左右滑动快进快退；菜单里可设网页视频倍速
 */
public final class BrowserActivity extends Activity {
    private static final String HOME = "dm://home";
    private static final Pattern MEDIA = Pattern.compile("(?i)^[^?#]*\\.(m3u8|mp4|m4v|webm|flv|mkv|mov|mp3|m4a|aac|flac|ogg)([?#].*)?$");
    /** 地址没有 .mp4 这类后缀、但参数里写明了是视频 / 声音（例如 TikTok：…/video/tos/…?mime_type=video_mp4） */
    private static final Pattern MEDIA_Q = Pattern.compile("(?i)[?&](mime_type|mime|mimetype|type)=(video|audio)(_|%2f|/)(mp4|webm|mpeg|m4a|aac|ogg)");
    private static final Pattern SKIP = Pattern.compile("(?i)^[^?#]*\\.(ts|m4s|key)([?#].*)?$");
    private static final int MAX_TABS = 20;

    /** 一个浏览器窗口 */
    private final class Tab {
        WebView web;
        String title = "新窗口";
        String url = HOME;
        volatile boolean atHome;   // 正在显示 DM 主页（有的手机加载主页时不报告网址变化，不能只看 url）
        String pending;            // 恢复的窗口：切换到它时才加载
        Bitmap thumb;              // 窗口列表里的缩略图
        float speed = 1f;          // 网页视频倍速
        volatile int blocked;      // 本页已拦截的广告数
        volatile String ua;        // 这个窗口的浏览器身份（后台线程不能读 WebView，先存一份）
        volatile boolean trOn, trBusy, trWarned; // 双语翻译
        volatile boolean isSeries, serChecked, serBusy; // 这个网页是不是连续剧（有选集）：底部按钮写“全集下载”
        int serTries;
        final LinkedHashMap<String, String> sniffed = new LinkedHashMap<>(); // 嗅探到的音视频 → 来源网页
        // 下面几个和 sniffed 一起加锁，“清除重新检测”用（com.dm.core.Redetect）：
        final LinkedHashMap<String, String> seenAll = new LinkedHashMap<>(); // 这个网页加载过的全部音视频（清除后也留着）
        final Map<String, Long> lastSeen = new HashMap<>();   // 地址 → 最后请求它的时间
        final Map<String, String> segOwner = new HashMap<>(); // 分片地址 → 它属于哪个视频流
        final Map<String, String> masterOf = new HashMap<>(); // 画质列表 → 它的总列表
        final Map<String, Long> segAt = new HashMap<>();      // 视频流 → 最后下载它的分片的时间
        final Map<String, Long> dirAt = new HashMap<>();      // 文件夹 → 最后下载里面 .ts / .m4s 的时间
    }

    private final Handler h = new Handler(Looper.getMainLooper());
    private final List<Tab> tabs = new ArrayList<>();
    private Tab cur;
    private FrameLayout webBox, fullBox, switcher;
    private LinearLayout switcherGrid;
    private TextView switcherTitle;
    private EditText address;
    private ImageButton star, back, fwd, reload;
    private TextView tabCount, videoBtn, hint;
    private ProgressBar progress;
    private View fullView;
    private WebChromeClient.CustomViewCallback fullCallback;
    private SharedPreferences prefs;

    // 注入网页的脚本：网页视频按住倍速快进、左右滑动快进快退（test/android-webvideo.test.js 测试）
    private static final String VIDEO_JS = "(function(){if(window.__dmv)return;window.__dmv=1;"
            + "function vAt(x,y){var vs=document.querySelectorAll('video');for(var i=0;i<vs.length;i++){var r=vs[i].getBoundingClientRect();if(r.width>40&&r.height>40&&x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom)return vs[i];}return null;}"
            + "function f(s){s=Math.max(0,Math.floor(s));var m=Math.floor(s/60),c=s%60;return (m<10?'0':'')+m+':'+(c<10?'0':'')+c;}"
            + "var v=null,sx=0,sy=0,st=0,mode=0,lp=false,base=1,tm=null,target=0;"
            + "document.addEventListener('touchstart',function(e){if(e.touches.length!==1){v=null;return;}var t=e.touches[0];v=vAt(t.clientX,t.clientY);if(!v)return;sx=t.clientX;sy=t.clientY;st=v.currentTime;mode=0;lp=false;clearTimeout(tm);"
            + "tm=setTimeout(function(){if(v&&!mode&&!v.paused){lp=true;base=v.playbackRate||1;v.playbackRate=window.__dmHold||Math.min(3,Math.max(2,base*2));DM.hint('\\u25b6\\u25b6  '+v.playbackRate+' \\u500d\\u901f\\u5feb\\u8fdb\\u4e2d');}},500);},{capture:true,passive:true});"
            + "document.addEventListener('touchmove',function(e){if(!v||lp)return;var t=e.touches[0],dx=t.clientX-sx,dy=t.clientY-sy;"
            + "if(!mode&&Math.abs(dx)>24&&Math.abs(dx)>Math.abs(dy)*1.5&&isFinite(v.duration)){mode=1;clearTimeout(tm);}else if(!mode&&Math.abs(dy)>24){clearTimeout(tm);v=null;return;}"
            + "if(mode===1){e.preventDefault();e.stopPropagation();var range=Math.min(v.duration,90);target=Math.max(0,Math.min(v.duration,st+dx/v.getBoundingClientRect().width*range));var d=Math.round(target-st);"
            + "DM.hint((d>=0?'\\u25b6\\u25b6 +':'\\u25c0\\u25c0 ')+d+' \\u79d2\\n'+f(target)+' / '+f(v.duration));}},{capture:true,passive:false});"
            + "function end(e){clearTimeout(tm);if(!v)return;if(lp){v.playbackRate=base;DM.hint('');e.preventDefault();e.stopPropagation();}if(mode===1){v.currentTime=target;DM.hint('');e.preventDefault();e.stopPropagation();}mode=0;lp=false;v=null;}"
            + "document.addEventListener('touchend',end,{capture:true,passive:false});document.addEventListener('touchcancel',end,{capture:true,passive:false});"
            + "document.addEventListener('play',function(e){if(e.target.tagName==='VIDEO'&&window.__dmRate&&window.__dmRate!==1)e.target.playbackRate=window.__dmRate;},true);"
            + "})();";

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("browser", MODE_PRIVATE);
        build();
        restoreTabs();
        String start = getIntent().getStringExtra("url");
        if (start == null && getIntent().getData() != null) start = getIntent().getData().toString();
        if (start != null) openInNewTab(start);
        handleAction(getIntent());
    }

    /** 浏览器设置里点“常用网站”“书签管理”时跳过来 */
    private void handleAction(Intent i) {
        String a = i.getStringExtra("action");
        if (a == null) return;
        i.removeExtra("action");
        if ("seriesUpdate".equals(a)) { seriesUpdate(i.getStringExtra("seriesName"), 0); return; }
        h.postDelayed(() -> { if ("sites".equals(a)) manageSites(); else if ("bookmarks".equals(a)) manageBookmarks(); }, 300);
    }

    /** 播放器里点了“有 N 集新的 🔄”：等网页打开，找到选集就接着全集下载（已经下过的自动跳过） */
    private void seriesUpdate(String name, int tries) {
        h.postDelayed(() -> {
            if (isFinishing() || cur == null || epJs() == null) return;
            cur.web.evaluateJavascript(epJs() + ";dmEpScan()", res -> {
                try {
                    org.json.JSONObject o = new org.json.JSONObject(new org.json.JSONTokener(res).nextValue().toString());
                    if (o.optInt("total") >= 2) { SeriesUpdate.save(this, name, null, o.optInt("total"), o.optString("state")); downloadSeries(o, name, true); return; }
                } catch (Exception ignored) { }
                if (tries < 20) seriesUpdate(name, tries + 1);
                else Tr.toast(this, "网页上没找到选集，请在网页里点“全集下载”", Toast.LENGTH_LONG).show();
            });
        }, 1500);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String start = intent.getStringExtra("url");
        if (start != null) openInNewTab(start);
        handleAction(intent);
    }

    // ================= 界面 =================
    private void build() {
        FrameLayout root = new FrameLayout(this);
        LinearLayout page = Ui.col(this);
        page.setBackgroundColor(Color.WHITE);

        // 地址栏：[主页] [ 地址 ☆ ] [窗口数] [刷新] [书]
        LinearLayout bar = Ui.row(this);
        bar.setPadding(Ui.dp(this, 8), Ui.dp(this, 6), Ui.dp(this, 2), Ui.dp(this, 6));
        bar.setBackgroundColor(Ui.soft ? 0xFFE6EEEC : 0xFFF3F5F9);
        // 主页按钮放在地址栏最前面
        bar.addView(icon(R.drawable.ic_nav_home, v -> showHome(cur)), Ui.margins(Ui.lp(Ui.dp(this, 38), Ui.dp(this, 40)), this, 0, 0, 4, 0));
        LinearLayout addrBox = Ui.row(this);
        addrBox.setBackground(Ui.round(Color.WHITE, Ui.dp(this, 19)));
        address = new EditText(this);
        address.setSingleLine();
        address.setTextSize(14);
        address.setHint("搜索或输入网址");
        address.setBackground(null);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setSelectAllOnFocus(true);
        address.setPadding(Ui.dp(this, 14), Ui.dp(this, 7), Ui.dp(this, 4), Ui.dp(this, 7));
        address.setOnEditorActionListener((v, id, e) -> {
            if (id == EditorInfo.IME_ACTION_GO || (e != null && e.getKeyCode() == KeyEvent.KEYCODE_ENTER)) {
                go(address.getText().toString());
                hideKeyboard();
                return true;
            }
            return false;
        });
        addrBox.addView(address, Ui.lp(0, Ui.dp(this, 38), 1));
        star = new ImageButton(this);
        star.setImageResource(R.drawable.ic_star_border);
        star.setBackground(null);
        star.setContentDescription("书签");
        star.setOnClickListener(v -> toggleBookmark());
        addrBox.addView(star, Ui.lp(Ui.dp(this, 40), Ui.dp(this, 38)));
        bar.addView(addrBox, Ui.lp(0, Ui.dp(this, 38), 1));
        tabCount = Ui.text(this, "1", 13, 0xFF4A5468, true);
        tabCount.setGravity(Gravity.CENTER);
        GradientDrawable tcBg = new GradientDrawable();
        tcBg.setCornerRadius(Ui.dp(this, 5));
        tcBg.setStroke(Ui.dp(this, 2), 0xFF4A5468);
        tabCount.setBackground(tcBg);
        tabCount.setContentDescription("窗口");
        tabCount.setOnClickListener(v -> showSwitcher());
        bar.addView(tabCount, Ui.margins(Ui.lp(Ui.dp(this, 26), Ui.dp(this, 26)), this, 10, 0, 6, 0));
        reload = icon(R.drawable.ic_nav_refresh, v -> {
            if (progress.getVisibility() == View.VISIBLE) cur.web.stopLoading(); else cur.web.reload();
        });
        bar.addView(reload, Ui.lp(Ui.dp(this, 44), Ui.dp(this, 44)));
        // “书”字书签按钮：打开书签列表
        TextView bookBtn = Ui.text(this, "书", 14, 0xFFB45309, true);
        bookBtn.setGravity(Gravity.CENTER);
        bookBtn.setBackground(Ui.pill(0xFFFEF3C7, 0xFFFCD34D, this));
        bookBtn.setContentDescription("书签");
        bookBtn.setOnClickListener(v -> manageBookmarks());
        bar.addView(bookBtn, Ui.margins(Ui.lp(Ui.dp(this, 30), Ui.dp(this, 30)), this, 2, 0, 6, 0));
        page.addView(bar);

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        Ui.styleProgress(progress, 0); // 蓝紫渐变加载条
        progress.setVisibility(View.GONE);
        page.addView(progress, Ui.lp(-1, Ui.dp(this, 3)));

        webBox = new FrameLayout(this);
        page.addView(webBox, Ui.lp(-1, 0, 1));

        // 网页工具栏：后退 前进（紧凑）  视频 N  扩展  菜单（主页按钮在地址栏前面）
        LinearLayout nav = Ui.row(this);
        nav.setGravity(Gravity.CENTER_VERTICAL);
        nav.setBackgroundColor(Ui.soft ? 0xFFDCE5E3 : 0xFFF8F9FB);
        back = icon(R.drawable.ic_nav_back, v -> { if (cur.web.canGoBack()) cur.web.goBack(); });
        fwd = icon(R.drawable.ic_nav_fwd, v -> { if (cur.web.canGoForward()) cur.web.goForward(); });
        videoBtn = Ui.text(this, "视频", 15, Ui.ACCENT, true); // 只用字，不要图标
        videoBtn.setGravity(Gravity.CENTER);
        videoBtn.setBackground(Ui.ripple(this));
        videoBtn.setOnClickListener(v -> showSniffed());
        TextView extBtn = Ui.text(this, "扩展", 15, 0xFF4A5557, true);
        extBtn.setGravity(Gravity.CENTER);
        extBtn.setBackground(Ui.ripple(this));
        extBtn.setOnClickListener(v -> showExtensions());
        ImageButton menu = icon(R.drawable.ic_nav_menu, v -> showMenu());
        nav.addView(back, Ui.lp(Ui.dp(this, 52), Ui.dp(this, 46)));
        nav.addView(fwd, Ui.lp(Ui.dp(this, 52), Ui.dp(this, 46)));
        nav.addView(videoBtn, Ui.lp(0, Ui.dp(this, 46), 1.4f));
        nav.addView(extBtn, Ui.lp(0, Ui.dp(this, 46), 1));
        nav.addView(menu, Ui.lp(Ui.dp(this, 56), Ui.dp(this, 46)));
        page.addView(Ui.divider(this));
        // 工具栏和“下载 / 浏览器 / 播放器”放在同一块背景上，颜色和下载主页底部一样，一直延伸到系统导航栏后面
        LinearLayout bottom = Ui.col(this);
        if (Ui.soft) {
            nav.setBackgroundColor(Color.TRANSPARENT);
            bottom.setBackground(new android.graphics.drawable.GradientDrawable(android.graphics.drawable.GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0xFFDCE5E3, 0xFFD3DFDC}));
        }
        bottom.addView(nav);
        bottom.addView(Ui.sectionBar(this, 1)); // 下载 / 浏览器 / 播放器
        page.addView(bottom);
        if (Ui.soft) {
            // 系统导航栏（三条竖杠那一排）也用底部栏同样的颜色：有的手机上导航栏后面没有画到页面，会露出白色
            getWindow().setNavigationBarColor(0xFFD3DFDC);
            getWindow().getDecorView().setBackgroundColor(0xFFD3DFDC);
        }
        root.addView(page, new FrameLayout.LayoutParams(-1, -1));

        buildSwitcher(root);

        // 网页视频全屏
        fullBox = new FrameLayout(this);
        fullBox.setBackgroundColor(Color.BLACK);
        fullBox.setVisibility(View.GONE);
        root.addView(fullBox, new FrameLayout.LayoutParams(-1, -1));

        // 提示（快进、倍速）
        hint = Ui.text(this, "", 16, Color.WHITE, true);
        hint.setGravity(Gravity.CENTER);
        hint.setPadding(Ui.dp(this, 18), Ui.dp(this, 10), Ui.dp(this, 18), Ui.dp(this, 10));
        hint.setBackground(Ui.round(0x99000000, Ui.dp(this, 10)));
        hint.setVisibility(View.GONE);
        root.addView(hint, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        setContentView(root);
        CookieManager.getInstance().setAcceptCookie(true);
    }

    /** 工具栏上的“扩展”：手机网页组件不能运行 Chrome 扩展，这里放能用的：广告拦截扩展（拦截规则）和翻译网页 */
    /** “扩展”：一行一个功能，能开关的右边带开关，一眼看出现在开着哪个 */
    private void showExtensions() {
        final Tab t = cur;
        final boolean page = t.url != null && t.url.startsWith("http");
        List<com.dm.core.ExtRules.Set> ers = com.dm.core.ExtRules.list();
        int on = 0;
        for (com.dm.core.ExtRules.Set s : ers) if (s.enabled) on++;
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 8), Ui.dp(this, 4), Ui.dp(this, 8), Ui.dp(this, 4));
        final android.app.AlertDialog[] dlg = new android.app.AlertDialog[1];
        // 双语翻译
        extRow(box, Tr.t("双语翻译"), Tr.t(t.trOn ? "已打开：每段下面显示中文" : "每段下面显示中文（和沉浸式翻译一样）"), page ? Boolean.valueOf(t.trOn) : null,
                () -> { dlg[0].dismiss(); toggleTranslate(t); });
        // 网页边上的“译”悬浮按钮
        final boolean ball = prefs.getBoolean("trBall", true);
        extRow(box, Tr.t("网页边上的“译”按钮"), Tr.t(ball ? "已显示：在网页右边点“译”就能翻译，可以上下拖" : "已隐藏"), Boolean.valueOf(ball), () -> {
            dlg[0].dismiss();
            prefs.edit().putBoolean("trBall", !ball).apply();
            for (Tab x : tabs) if (x.url != null && x.url.startsWith("http")) {
                if (ball) x.web.evaluateJavascript("document.querySelectorAll('[data-dm-tr]').forEach(function(e){e.remove()});window.__dmTrBall=0", null);
                else if (assetJs("trball.js") != null) x.web.evaluateJavascript(assetJs("trball.js") + ";dmTrBall(function(){DM.trToggle()}," + x.trOn + ");", null);
            }
            Tr.toast(this, ball ? "已隐藏网页边上的“译”按钮" : "已显示网页边上的“译”按钮", Toast.LENGTH_SHORT).show();
        });
        // 整页翻译
        extRow(box, Tr.t("整页翻译成中文"), Tr.t("用谷歌翻译打开这个网页"), null, () -> {
            dlg[0].dismiss();
            if (!page) { Tr.toast(this, "先打开一个网页", Toast.LENGTH_SHORT).show(); return; }
            com.dm.core.DmLog.w("翻译网页：" + t.url);
            t.web.loadUrl("https://translate.google.com/translate?sl=auto&tl=zh-CN&u=" + Uri.encode(t.url));
        });
        // 广告拦截（这个网站）
        final boolean all = prefs.getBoolean("adblock", true);
        final String host = page ? hostOf(t.url) : "";
        final boolean siteOn = all && page && !adAllowed(host);
        String adSub = !all ? Tr.t("已在浏览器设置里关掉，打开开关重新开启")
                : !page ? Tr.t("打开网页后可以单独设置每个网站")
                : siteOn ? Tr.t("本页已拦截 ") + t.blocked + Tr.t(" 个广告") : host + Tr.t(" 不拦截广告");
        extRow(box, Tr.t("广告拦截"), adSub, all && !page ? null : Boolean.valueOf(siteOn), () -> {
            dlg[0].dismiss();
            if (!all) { prefs.edit().putBoolean("adblock", true).apply(); Tr.toast(this, "广告拦截已打开", Toast.LENGTH_SHORT).show(); }
            else if (page) {
                java.util.Set<String> st = new java.util.HashSet<>(prefs.getStringSet("adAllow", new java.util.HashSet<String>()));
                if (siteOn) st.add(host); else st.remove(host);
                prefs.edit().putStringSet("adAllow", st).apply();
                Tr.toast(this, siteOn ? host + Tr.t(" 不再拦截广告") : Tr.t("已对 ") + host + Tr.t(" 恢复拦截广告"), Toast.LENGTH_SHORT).show();
            }
            if (page) t.web.reload();
        });
        // 导入的扩展
        extRow(box, Tr.t("管理扩展"), ers.isEmpty() ? Tr.t("导入 AdGuard 等广告拦截扩展（.crx）") : Tr.t("已导入 ") + ers.size() + Tr.t(" 个，启用 ") + on + Tr.t(" 个"), null, () -> {
            dlg[0].dismiss();
            startActivity(new Intent(this, PrefsActivity.class).putExtra("kind", "browser").putExtra("openExt", true));
        });
        ScrollView sv = new ScrollView(this);
        sv.addView(box);
        dlg[0] = new Tr.Builder(this).setTitle("扩展").setView(sv).setPositiveButton("关闭", null).create();
        dlg[0].show();
    }

    /** 扩展菜单的一行：名字 + 下面一行小字说明；sw 不是 null 时右边显示开关（开 / 关），点整行或开关都执行 run */
    private void extRow(LinearLayout box, String name, String sub, Boolean sw, Runnable run) {
        LinearLayout r = Ui.row(this);
        r.setGravity(android.view.Gravity.CENTER_VERTICAL);
        r.setPadding(Ui.dp(this, 12), Ui.dp(this, 12), Ui.dp(this, 8), Ui.dp(this, 12));
        r.setBackground(Ui.ripple(this));
        LinearLayout tx = Ui.col(this);
        tx.addView(Ui.text(this, name, 16, Ui.TEXT, true));
        TextView st = Ui.text(this, sub, 12.5f, Ui.MUTED, false);
        st.setPadding(0, Ui.dp(this, 2), 0, 0);
        tx.addView(st);
        r.addView(tx, Ui.lp(0, -2, 1));
        if (sw != null) {
            android.widget.Switch s = new android.widget.Switch(this);
            s.setChecked(sw);
            Ui.styleSwitch(s);
            s.setOnClickListener(v -> run.run());
            r.addView(s, Ui.lp(-2, -2));
        } else {
            TextView arrow = Ui.text(this, "›", 22, Ui.MUTED, false);
            r.addView(arrow, Ui.lp(-2, -2));
        }
        r.setOnClickListener(v -> run.run());
        box.addView(r, Ui.lp(-1, -2));
    }

    // ================= 双语翻译 =================
    // 和沉浸式翻译一样：每段原文下面显示中文译文；往下滑、网页新出来的内容也会翻。网页里找段落、放译文用 assets/bitrans.js（和电脑 DM-player 同一份），
    // 翻译由 DM 去请求（com.dm.core.Translate：先谷歌，连不上用微软）。只有打开了才会把网页文字发给翻译服务。
    private static String trJsCode;
    private String trJs() {
        if (trJsCode == null) {
            try (java.io.InputStream in = getAssets().open("bitrans.js")) {
                java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192]; int n;
                while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                trJsCode = "(function(){" + bo.toString("UTF-8").replaceAll("(?m)^if \\(typeof module.*$", "") + ";return dmTrans;})()";
            } catch (Exception e) { trJsCode = ""; }
        }
        return trJsCode.isEmpty() ? null : trJsCode;
    }

    /** 开 / 关以后网页边上的“译”变颜色（开着是绿的） */
    private void trShow(Tab t) { t.web.evaluateJavascript("window.__dmTrBallSet&&window.__dmTrBallSet(" + t.trOn + ")", null); }

    private void toggleTranslate(Tab t) {
        if (t == null || t.url == null || !t.url.startsWith("http") || trJs() == null) { Tr.toast(this, "先打开一个网页", Toast.LENGTH_SHORT).show(); return; }
        if (t.trOn) {
            t.trOn = false;
            t.web.evaluateJavascript(trJs() + "().clear()", null);
            trShow(t);
            Tr.toast(this, "已关掉双语翻译", Toast.LENGTH_SHORT).show();
            return;
        }
        Runnable start = () -> {
            t.trOn = true;
            trShow(t);
            com.dm.core.DmLog.w("双语翻译：打开 " + t.url);
            Tr.toast(this, "双语翻译已打开：每段下面显示中文", Toast.LENGTH_SHORT).show();
            trTick(t);
        };
        if (prefs.getBoolean("trNotice", false)) { start.run(); return; }
        new Tr.Builder(this).setTitle("打开双语翻译？")
                .setMessage("双语翻译要把这个网页上的文字发给翻译服务（谷歌翻译，连不上时用微软翻译）才能翻译。只在你打开双语翻译的网页上才会发送。")
                .setNegativeButton("取消", null)
                .setPositiveButton("打开", (d, w) -> { prefs.edit().putBoolean("trNotice", true).apply(); start.run(); })
                .show();
    }

    /** 每 1.5 秒找一次屏幕附近还没翻译的段落，翻好放回网页 */
    private void trTick(Tab t) {
        if (!t.trOn || t.trBusy || !tabs.contains(t) || isFinishing()) return;
        t.trBusy = true;
        t.web.evaluateJavascript("JSON.stringify(" + trJs() + "().collect(30))", res -> {
            final List<Integer> ids = new ArrayList<>();
            final List<String> texts = new ArrayList<>();
            try {
                org.json.JSONArray a = new org.json.JSONArray(String.valueOf(new org.json.JSONTokener(res).nextValue()));
                for (int i = 0; i < a.length(); i++) { org.json.JSONObject o = a.getJSONObject(i); ids.add(o.getInt("id")); texts.add(o.getString("text")); }
            } catch (Exception ignored) { /* 网页还没好 */ }
            if (texts.isEmpty() || !t.trOn) { t.trBusy = false; h.postDelayed(() -> trTick(t), 1500); return; }
            new Thread(() -> {
                String[] out = com.dm.core.Translate.translate(texts, "zh-CN");
                org.json.JSONArray ok = new org.json.JSONArray(), bad = new org.json.JSONArray();
                for (int i = 0; i < out.length; i++) {
                    try { if (out[i] != null) ok.put(new org.json.JSONObject().put("id", ids.get(i)).put("text", out[i])); else bad.put(ids.get(i)); } catch (Exception ignored) { /* */ }
                }
                final boolean none = ok.length() == 0;
                runOnUiThread(() -> {
                    if (t.trOn && !isFinishing()) {
                        String x = trJs();
                        t.web.evaluateJavascript(x + "().put(" + ok + ");" + x + "().fail(" + bad + ")", null);
                        if (none && !t.trWarned) { t.trWarned = true; Tr.toast(this, "翻译服务连不上，过一会儿会再试", Toast.LENGTH_LONG).show(); }
                    }
                    t.trBusy = false;
                    h.postDelayed(() -> trTick(t), 1500);
                });
            }, "DM-双语翻译").start();
        });
    }

    private ImageButton icon(int res, View.OnClickListener l) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(res);
        b.setBackground(Ui.ripple(this));
        b.setOnClickListener(l);
        return b;
    }

    // ================= 窗口（标签页） =================
    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private Tab newTab(String url) {
        final Tab t = new Tab();
        WebView web = new WebView(this);
        t.web = web;
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setSupportMultipleWindows(true); // 网页用“新窗口打开”时，开一个 DM 窗口
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setAllowFileAccess(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.addJavascriptInterface(new Bridge(t), "DM");
        t.speed = parseF(prefs.getString("defaultSpeed", "1"), 1f);
        applyPrefs(t);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return handleScheme(t, r.getUrl().toString(), r.hasGesture());
            }

            @Override
            public void onPageStarted(WebView v, String u, Bitmap icon) {
                if (!u.equals(t.url)) { t.isSeries = false; t.serChecked = false; t.serTries = 0; }
                if (!u.equals(t.url)) { synchronized (t.sniffed) { t.sniffed.clear(); t.seenAll.clear(); t.lastSeen.clear(); t.segOwner.clear(); t.masterOf.clear(); t.segAt.clear(); t.dirAt.clear(); } t.blocked = 0; }
                if (u.startsWith("http") || u.startsWith("file")) t.atHome = false; // 打开了真正的网页
                else if (t.atHome && !isHome(u)) u = HOME;
                t.url = u;
                if (isHome(u)) t.title = "主页";
                if (t == cur) {
                    progress.setVisibility(View.VISIBLE);
                    reload.setImageResource(R.drawable.ic_nav_close);
                    refreshBar();
                }
            }

            @Override
            public void onPageFinished(WebView v, String u) {
                if (t.atHome && !u.startsWith("http")) u = HOME; // 主页（data 网址）
                t.url = u;
                if (!isHome(u)) {
                    if (prefs.getBoolean("videoGesture", true)) {
                        v.evaluateJavascript("window.__dmHold=" + parseF(prefs.getString("holdSpeed", "2"), 2f) + ";", null);
                        v.evaluateJavascript(VIDEO_JS, null);
                    }
                    if (adBlockOn(u)) { if (!isInstagram(u)) v.evaluateJavascript(com.dm.core.AdBlock.JS, null); String fa = feedAdsJs(); if (fa != null) v.evaluateJavascript(fa, null); } // 隐藏网页里的广告位、信息流里的广告帖子
                    // 网页右边的“译”悬浮按钮（和沉浸式翻译一样，assets/trball.js 和电脑 DM-player 同一份）
                    if (prefs.getBoolean("trBall", true) && u != null && u.startsWith("http") && assetJs("trball.js") != null)
                        v.evaluateJavascript(assetJs("trball.js") + ";dmTrBall(function(){DM.trToggle()}," + t.trOn + ");", null);
                    String nag = assetJs("appnag.js"); if (nag != null) v.evaluateJavascript(nag, null); // TikTok、抖音网页里催你“打开 App”的弹窗
                    if (prefs.getBoolean("sniff", true)) v.evaluateJavascript(com.dm.core.SiteFix.MEDIA_JS, null); // 读正在播放的视频地址
                    // 网页里的视频右上角放下载图标：点一下只下载这一个（和电脑 DM-player 用同一份脚本 assets/dlbutton.js）
                    if (prefs.getBoolean("dlIcon", true) && u != null && u.startsWith("http") && dlButtonJs() != null)
                        v.evaluateJavascript(dlButtonJs() + ";dmDlButton(function(s,d,n){DM.dlThis(s||'',d||0,n||'')});", null);
                    if (t.speed != 1f) applySpeed(t);
                    if (u.startsWith("http")) addHistory(v.getTitle(), u);
                }
                if (t == cur) {
                    progress.setVisibility(View.GONE);
                    reload.setImageResource(R.drawable.ic_nav_refresh);
                    refreshBar();
                }
            }

            @Override
            public void doUpdateVisitedHistory(WebView v, String u, boolean isReload) {
                // 网页不刷新整页就换了网址（例如选集、切换标签）：地址栏、书签星标、窗口名一起更新
                if (u == null || u.equals(t.url) || isHome(u)) return;
                if (t.atHome && !u.startsWith("http")) return;
                if (u.startsWith("http")) t.atHome = false;
                t.url = u;
                String title = v.getTitle();
                if (title != null && !title.isEmpty() && !title.startsWith("http")) t.title = title;
                if (t == cur) refreshBar();
                if (switcher.getVisibility() == View.VISIBLE) renderSwitcher();
                if (u.startsWith("http")) addHistory(title, u);
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                // 广告拦截：广告、弹窗广告、跟踪统计的请求直接返回空内容
                // Instagram 不拦它的请求、不用通用的去广告（拦了它会一直重试、重画，网页一闪一闪），广告只用专门的办法去掉
                final boolean ig = isInstagram(t.url);
                if (!ig && !r.isForMainFrame() && adBlockOn(t.url) && com.dm.core.AdBlock.isAd(u, hostOf(t.url))) {
                    t.blocked++;
                    return new WebResourceResponse("text/plain", "utf-8", new java.io.ByteArrayInputStream(new byte[0]));
                }
                // 导入的广告拦截扩展（例如 AdGuard）的拦截规则
                if (!ig && !r.isForMainFrame() && adBlockOn(t.url) && u.startsWith("http")) {
                    String accept = r.getRequestHeaders() != null ? r.getRequestHeaders().get("Accept") : null;
                    if (com.dm.core.ExtRules.shouldBlock(u, t.url, com.dm.core.ExtRules.guessType(u, accept, false))) {
                        t.blocked++;
                        return new WebResourceResponse("text/plain", "utf-8", new java.io.ByteArrayInputStream(new byte[0]));
                    }
                }
                if (u.startsWith("http") && !r.isForMainFrame()) {
                    // 网页在下载哪个视频流的分片（“清除重新检测”靠它认出正在播放的）
                    long now = System.currentTimeMillis();
                    synchronized (t.sniffed) {
                        String owner = t.segOwner.get(com.dm.core.Redetect.key(u));
                        if (owner != null) t.segAt.put(owner, now);
                        else if (SKIP.matcher(u).matches() && !com.dm.core.Redetect.key(u).toLowerCase(Locale.ROOT).endsWith(".key")) t.dirAt.put(com.dm.core.Redetect.dir(u), now);
                    }
                }
                if (prefs.getBoolean("sniff", true) && u.startsWith("http") && (MEDIA.matcher(u).matches() || MEDIA_Q.matcher(u).find()) && !SKIP.matcher(u).matches()) {
                    u = dropRange(u); // Instagram 等把一个视频分成很多段来读：同一个视频只算一个
                    String ref = r.getRequestHeaders() != null ? r.getRequestHeaders().get("Referer") : null;
                    synchronized (t.sniffed) { noteMedia(t, u, ref != null ? ref : t.url); }
                    h.post(() -> { if (t == cur) updateVideoBtn(); });
                }
                return null;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView v, int p) { if (t == cur) progress.setProgress(p); }

            @Override
            public void onReceivedTitle(WebView v, String title) {
                // 窗口名跟着网页标题变（例如从第 5 集点到第 6 集）
                if (!isHome(t.url) && title != null && !title.isEmpty() && !title.startsWith("http")) t.title = title;
                if (switcher.getVisibility() == View.VISIBLE) renderSwitcher();
            }

            @Override
            public boolean onCreateWindow(WebView v, boolean dialog, boolean userGesture, Message msg) {
                if ((!userGesture && prefs.getBoolean("blockPopups", true)) || tabs.size() >= MAX_TABS) return false; // 不让网页自己弹窗
                Tab nt = newTab(null);
                tabs.add(tabs.indexOf(t) + 1, nt);
                switchTo(nt);
                ((WebView.WebViewTransport) msg.obj).setWebView(nt.web);
                msg.sendToTarget();
                return true;
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback cb) {
                fullView = view;
                fullCallback = cb;
                fullBox.addView(view, new FrameLayout.LayoutParams(-1, -1));
                fullBox.setVisibility(View.VISIBLE);
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            }

            @Override public void onHideCustomView() { exitFull(); }

            @Override
            public void onPermissionRequest(android.webkit.PermissionRequest req) {
                // 网页要用摄像头、麦克风等：默认拒绝；设置里打开“询问”后才问你
                if (!prefs.getBoolean("askPerms", false)) { req.deny(); return; }
                h.post(() -> new Tr.Builder(BrowserActivity.this)
                        .setMessage(req.getOrigin() + " 想使用摄像头 / 麦克风等权限，允许吗？")
                        .setNegativeButton("拒绝", (d, w) -> req.deny())
                        .setPositiveButton("允许", (d, w) -> req.grant(req.getResources()))
                        .setCancelable(false).show());
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, android.webkit.GeolocationPermissions.Callback cb) {
                if (!prefs.getBoolean("askPerms", false)) { cb.invoke(origin, false, false); return; }
                new Tr.Builder(BrowserActivity.this).setMessage(origin + " 想获取你的位置，允许吗？")
                        .setNegativeButton("拒绝", (d, w) -> cb.invoke(origin, false, false))
                        .setPositiveButton("允许", (d, w) -> cb.invoke(origin, true, false))
                        .setCancelable(false).show();
            }
        });
        web.setDownloadListener((u, ua, disposition, mime, length) -> {
            String fn = downloadName(u, disposition, mime);
            if (fn.toLowerCase(Locale.ROOT).endsWith(".crx") || "application/x-chrome-extension".equalsIgnoreCase(mime)) { offerImportCrx(u, fn, t.url); return; }
            sendToDm(u, fn, t.url);
        });
        web.setOnLongClickListener(v -> onLongPress(t));
        if (url != null) {
            if (isHome(url)) showHome(t); else web.loadUrl(url);
        }
        return t;
    }

    /**
     * 下载的文件名：先用网站给的（Content-Disposition），再用网址最后一段（带后缀的话），最后才用系统猜的。
     * 系统猜的会把 “v6.6.6 (Patched).apk” 这种名字从第一个点截断、后缀猜成 .bin。
     */
    static String downloadName(String u, String disposition, String mime) {
        String d = com.dm.core.Util.parseDisposition(disposition);
        if (d != null && !d.trim().isEmpty()) return d.trim();
        String n = com.dm.core.Util.nameFromUrl(u);
        if (n != null && n.matches("(?s).+\\.[A-Za-z0-9]{1,8}$")) return n;
        return URLUtil.guessFileName(u, disposition, mime);
    }

    /** 把“浏览器设置”应用到一个窗口：文字大小、电脑版网页、无图模式 */
    private static final String DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
    private String mobileUa;

    private void applyPrefs(Tab t) {
        WebSettings s = t.web.getSettings();
        // 屏幕外的内容也提前画好：滑得快时（Instagram 这类长页面）不容易出现一块块白色、一闪一闪
        if (android.os.Build.VERSION.SDK_INT >= 23) s.setOffscreenPreRaster(true);
        if (mobileUa == null) mobileUa = s.getUserAgentString();
        s.setTextZoom((int) parseF(prefs.getString("textZoom", "100"), 100));
        boolean desk = prefs.getBoolean("desktopMode", false);
        String ua = desk ? DESKTOP_UA : mobileUa;
        if (!ua.equals(s.getUserAgentString())) s.setUserAgentString(ua);
        t.ua = ua;
        boolean noImg = prefs.getBoolean("noImages", false);
        s.setLoadsImagesAutomatically(!noImg);
        s.setBlockNetworkImage(noImg);
    }

    private static float parseF(String s, float def) {
        try { return Float.parseFloat(s); } catch (Exception e) { return def; }
    }

    private Tab openInNewTab(String url) {
        if (tabs.size() >= MAX_TABS) { Tr.toast(this, "最多 " + MAX_TABS + " 个窗口，请先关掉一些", Toast.LENGTH_SHORT).show(); return cur; }
        Tab t = newTab(null);
        tabs.add(cur == null ? tabs.size() : tabs.indexOf(cur) + 1, t);
        switchTo(t);
        if (url == null || isHome(url)) showHome(t); else go(url);
        return t;
    }

    private void switchTo(Tab t) {
        if (cur != null && cur != t) {
            cur.thumb = snapshot(cur);
            cur.web.onPause();
            webBox.removeView(cur.web);
        }
        cur = t;
        if (t.web.getParent() == null) webBox.addView(t.web, new FrameLayout.LayoutParams(-1, -1));
        t.web.onResume();
        if (t.pending != null) {
            String u = t.pending;
            t.pending = null;
            if (isHome(u)) showHome(t); else t.web.loadUrl(u);
        }
        progress.setVisibility(View.GONE);
        reload.setImageResource(R.drawable.ic_nav_refresh);
        refreshBar();
    }

    private void closeTab(Tab t) {
        int i = tabs.indexOf(t);
        if (i < 0) return;
        tabs.remove(i);
        webBox.removeView(t.web);
        t.web.destroy();
        if (tabs.isEmpty()) { cur = null; openInNewTab(null); }
        else if (t == cur) { cur = null; switchTo(tabs.get(Math.min(i, tabs.size() - 1))); }
        refreshBar();
        if (switcher.getVisibility() == View.VISIBLE) renderSwitcher();
    }

    /** 当前网页的缩略图（窗口列表里显示） */
    private Bitmap snapshot(Tab t) {
        int w = t.web.getWidth(), hh = t.web.getHeight();
        if (w <= 0 || hh <= 0) return t.thumb;
        try {
            float k = 0.35f;
            Bitmap bm = Bitmap.createBitmap(Math.max(1, (int) (w * k)), Math.max(1, (int) (hh * k)), Bitmap.Config.RGB_565);
            Canvas c = new Canvas(bm);
            c.scale(k, k);
            c.translate(-t.web.getScrollX(), -t.web.getScrollY());
            t.web.draw(c);
            return bm;
        } catch (Throwable e) {
            return t.thumb;
        }
    }

    // ---------- 窗口列表（缩略图） ----------
    private void buildSwitcher(FrameLayout root) {
        switcher = new FrameLayout(this);
        switcher.setBackgroundColor(0xFFE9ECF2);
        switcher.setVisibility(View.GONE);
        switcher.setClickable(true);
        LinearLayout col = Ui.col(this);
        LinearLayout top = Ui.row(this);
        top.setPadding(Ui.dp(this, 16), Ui.dp(this, 8), Ui.dp(this, 8), Ui.dp(this, 8));
        switcherTitle = Ui.text(this, "", 16, Ui.TEXT, true);
        top.addView(switcherTitle, Ui.lp(0, -2, 1));
        TextView add = Ui.text(this, "＋ 新窗口", 15, Ui.ACCENT, true);
        add.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        add.setOnClickListener(v -> { hideSwitcher(); openInNewTab(null); });
        top.addView(add);
        TextView done = Ui.text(this, "完成", 15, Ui.TEXT, true);
        done.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        done.setOnClickListener(v -> hideSwitcher());
        top.addView(done);
        col.addView(top);
        ScrollView sv = new ScrollView(this);
        switcherGrid = Ui.col(this);
        switcherGrid.setPadding(Ui.dp(this, 10), 0, Ui.dp(this, 10), Ui.dp(this, 16));
        sv.addView(switcherGrid);
        col.addView(sv, Ui.lp(-1, 0, 1));
        switcher.addView(col, new FrameLayout.LayoutParams(-1, -1));
        root.addView(switcher, new FrameLayout.LayoutParams(-1, -1));
    }

    private void showSwitcher() {
        if (cur != null) cur.thumb = snapshot(cur);
        hideKeyboard();
        renderSwitcher();
        switcher.setVisibility(View.VISIBLE);
    }

    private void hideSwitcher() { switcher.setVisibility(View.GONE); }

    private void renderSwitcher() {
        switcherTitle.setText(tabs.size() + " 个窗口");
        switcherGrid.removeAllViews();
        int cardH = Ui.dp(this, 210);
        LinearLayout row = null;
        for (int i = 0; i < tabs.size(); i++) {
            final Tab t = tabs.get(i);
            if (i % 2 == 0) {
                row = Ui.row(this);
                switcherGrid.addView(row, Ui.margins(Ui.lp(-1, cardH), this, 0, 10, 0, 0));
            }
            LinearLayout card = Ui.col(this);
            GradientDrawable bg = new GradientDrawable();
            bg.setColor(Color.WHITE);
            bg.setCornerRadius(Ui.dp(this, 10));
            if (t == cur) bg.setStroke(Ui.dp(this, 3), Ui.ACCENT);
            card.setBackground(bg);
            card.setClipToOutline(true);
            card.setElevation(Ui.dp(this, 2));
            LinearLayout head = Ui.row(this);
            head.setPadding(Ui.dp(this, 10), Ui.dp(this, 4), 0, Ui.dp(this, 4));
            TextView name = Ui.text(this, t.title, 13, Ui.TEXT, t == cur);
            name.setSingleLine();
            name.setEllipsize(android.text.TextUtils.TruncateAt.END);
            head.addView(name, Ui.lp(0, -2, 1));
            ImageButton x = new ImageButton(this);
            x.setImageResource(R.drawable.ic_nav_close);
            x.setBackground(null);
            x.setScaleX(0.8f);
            x.setScaleY(0.8f);
            x.setContentDescription("关闭窗口");
            x.setOnClickListener(v -> closeTab(t));
            head.addView(x, Ui.lp(Ui.dp(this, 36), Ui.dp(this, 36)));
            card.addView(head);
            ImageView img = new ImageView(this);
            img.setScaleType(ImageView.ScaleType.MATRIX); // 显示网页顶部
            img.setBackgroundColor(0xFFF6F7FB);
            if (t.thumb != null) {
                final Bitmap bm = t.thumb;
                img.setImageBitmap(bm);
                // 按卡片宽度缩放，显示网页的上半部分
                img.addOnLayoutChangeListener((v, l, tp, r, b, ol, ot, or, ob) -> {
                    if (v.getWidth() <= 0) return;
                    android.graphics.Matrix mx = new android.graphics.Matrix();
                    float k = v.getWidth() / (float) bm.getWidth();
                    mx.setScale(k, k);
                    img.setImageMatrix(mx);
                });
            }
            card.addView(img, Ui.lp(-1, 0, 1));
            card.setOnClickListener(v -> { hideSwitcher(); switchTo(t); });
            row.addView(card, Ui.margins(Ui.lp(0, -1, 1), this, 5, 0, 5, 0));
        }
        if (tabs.size() % 2 == 1 && row != null) row.addView(new View(this), Ui.margins(Ui.lp(0, -1, 1), this, 5, 0, 5, 0));
    }

    private void saveTabs() {
        List<Object> l = new ArrayList<>();
        for (Tab t : tabs) {
            Map<String, Object> m = new LinkedHashMap<>();
            String u = t.pending != null ? t.pending : t.url;
            m.put("url", u == null || u.startsWith("data:") || u.startsWith("about:") ? HOME : u);
            m.put("title", t.title);
            l.add(m);
        }
        prefs.edit().putString("tabs", Json.write(l)).putInt("curTab", Math.max(0, tabs.indexOf(cur))).apply();
    }

    private void restoreTabs() {
        List<Map<String, Object>> saved = prefs.getBoolean("restoreTabs", true) ? loadList("tabs") : new ArrayList<Map<String, Object>>();
        if (saved.isEmpty()) { openInNewTab(null); return; }
        for (Map<String, Object> m : saved) {
            Tab t = newTab(null);
            t.pending = String.valueOf(m.get("url"));
            t.url = t.pending;
            t.title = String.valueOf(m.get("title"));
            tabs.add(t);
        }
        int i = Math.min(Math.max(0, prefs.getInt("curTab", 0)), tabs.size() - 1);
        switchTo(tabs.get(i));
    }

    // ================= 地址栏、书签星标 =================
    /** 这个窗口正在显示 DM 主页 */
    private static boolean onHome(Tab t) { return t.atHome || isHome(t.url); }

    private static boolean isHome(String u) { return u == null || u.startsWith(HOME) || u.startsWith("about:blank") || u.startsWith("data:text/html"); }

    private void refreshBar() {
        if (cur == null) return;
        String u = cur.url;
        if (!address.hasFocus()) address.setText(isHome(u) ? "" : u);
        boolean page = u != null && u.startsWith("http");
        star.setVisibility(page ? View.VISIBLE : View.GONE);
        star.setImageResource(page && isBookmarked(u) ? R.drawable.ic_star : R.drawable.ic_star_border);
        tabCount.setText(String.valueOf(tabs.size()));
        back.setAlpha(cur.web.canGoBack() ? 1f : 0.35f);
        fwd.setAlpha(cur.web.canGoForward() ? 1f : 0.35f);
        updateVideoBtn();
    }

    private void go(String input) {
        String t = input == null ? "" : input.trim();
        if (t.isEmpty()) return;
        String url;
        if (t.matches("(?i)^https?://.*")) url = t;
        else if (t.matches("(?i)^[\\w-]+(\\.[\\w-]+)+(:\\d+)?(/.*)?$") && !t.contains(" ")) url = "https://" + t;
        else url = PrefsActivity.searchUrl(prefs) + Uri.encode(t);
        cur.web.loadUrl(url);
    }

    /** 非 http 链接（打开某个 App 的链接）：问一下再打开，不让网页偷偷跳走 */
    /** 这次打开 DM 期间，点过“不打开”的网站：同一个网站再想打开应用就不再问 */
    private final java.util.Set<String> noAppSites = new java.util.HashSet<>();

    private boolean handleScheme(Tab t, String url, boolean gesture) {
        if (url.startsWith("http://") || url.startsWith("https://")) return false;
        // DM 主页上的按钮（添加、编辑常用网站，管理书签）：用链接触发，所有手机都可靠
        if (url.startsWith("dmact:")) {
            if (t == cur) homeAction(url.substring(6));
            return true;
        }
        if (url.startsWith("dm:") || url.startsWith("about:") || url.startsWith("data:") || url.startsWith("javascript:")) return true;
        // 解析出要打开哪个 App、打开后要去的网址，提示里说清楚
        final com.dm.core.AppLink.Info info = com.dm.core.AppLink.parse(url);
        if ("never".equals(prefs.getString("openApps", "ask"))) {
            // 设置了“不打开其他应用”：链接里带着网址的，直接在 DM 里打开
            if (info.webUrl != null && t == cur) t.web.loadUrl(info.webUrl);
            return true;
        }
        if (t != cur) return true; // 后台标签页里的网页不弹提示
        String site = "";
        try { site = Uri.parse(t.url).getHost(); } catch (Exception ignored) { }
        if (site == null) site = "";
        // 不是你点出来的（网页自己偷偷要打开 App，例如 TikTok、百度一打开就跳）：直接拦下，不弹框
        if (!gesture || noAppSites.contains(site)) {
            com.dm.core.DmLog.w("网页自己想打开其他应用，已拦下（" + (gesture ? "这个网站点过不打开" : "不是点出来的") + "）：" + (url.length() > 120 ? url.substring(0, 120) + "…" : url));
            return true;
        }
        final String fSite = site;
        Intent open;
        try { open = url.startsWith("intent:") ? Intent.parseUri(url, Intent.URI_INTENT_SCHEME) : new Intent(Intent.ACTION_VIEW, Uri.parse(url)); }
        catch (Exception e) { return true; }
        open.addCategory(Intent.CATEGORY_BROWSABLE);
        open.setComponent(null);
        String app = info.app;
        try {
            android.content.pm.PackageManager pm = getPackageManager();
            if (app == null && info.pkg != null) app = pm.getApplicationLabel(pm.getApplicationInfo(info.pkg, 0)).toString();
            if (app == null) { android.content.pm.ResolveInfo ri = pm.resolveActivity(open, 0); if (ri != null && !"android".equals(ri.activityInfo.packageName)) app = ri.loadLabel(pm).toString(); }
        } catch (Exception ignored) { }
        com.dm.core.DmLog.w("网页想打开其他应用：" + (app == null ? info.scheme : app) + (info.webUrl == null ? "" : " → " + info.webUrl) + "（" + (url.length() > 300 ? url.substring(0, 300) + "…" : url) + "）");
        StringBuilder msg = new StringBuilder();
        if (info.webUrl != null) {
            msg.append(Tr.t("打开后要去的网址：")).append("\n").append(com.dm.core.AppLink.shortUrl(info.webUrl));
            if (info.query != null) msg.append("\n").append(Tr.t("搜索：")).append(info.query);
            msg.append("\n\n").append(Tr.t("也可以直接在 DM 里打开这个网址，不用离开 DM。"));
        } else msg.append(Tr.t("链接：")).append(url.length() > 120 ? url.substring(0, 120) + "…" : url);
        final Intent fOpen = open;
        android.app.AlertDialog.Builder b = new Tr.Builder(this)
                .setTitle(app != null ? Tr.t("网页想打开“") + app + Tr.t("”应用") : Tr.t("网页想打开其他应用（") + info.scheme + "）")
                .setMessage(msg.toString())
                .setNegativeButton("不打开", (d, w) -> { if (!fSite.isEmpty()) noAppSites.add(fSite); });
        Runnable openApp = () -> {
            try { startActivity(fOpen); }
            catch (Exception e) {
                if (info.webUrl != null) { cur.web.loadUrl(info.webUrl); Tr.toast(this, "手机上没装这个应用，已在 DM 里打开网址", Toast.LENGTH_SHORT).show(); }
                else Tr.toast(this, "手机上没有能打开它的应用", Toast.LENGTH_SHORT).show();
            }
        };
        if (info.webUrl != null) {
            b.setPositiveButton("在 DM 里打开", (d, w) -> cur.web.loadUrl(info.webUrl));
            b.setNeutralButton("打开应用", (d, w) -> openApp.run());
        } else b.setPositiveButton("打开应用", (d, w) -> openApp.run());
        b.show();
        return true;
    }

    private boolean onLongPress(Tab t) {
        WebView.HitTestResult r = t.web.getHitTestResult();
        String u = r.getExtra();
        if (u == null || !u.startsWith("http")) return false;
        int type = r.getType();
        if (type != WebView.HitTestResult.SRC_ANCHOR_TYPE && type != WebView.HitTestResult.IMAGE_TYPE && type != WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE) return false;
        String[] items = {"在新窗口打开", "用 DM 下载", "复制链接地址"};
        new Tr.Builder(this).setTitle(u).setItems(items, (d, w) -> {
            if (w == 0) openInNewTab(u);
            else if (w == 1) sendToDm(u, null, t.url);
            else Actions.copy(this, u, "链接已复制");
        }).show();
        return true;
    }

    /** 网页里的脚本能调用的方法：显示提示；编辑主页网站、书签只在 DM 主页里有效 */
    private final class Bridge {
        private final Tab t;
        Bridge(Tab t) { this.t = t; }

        @JavascriptInterface
        public void hint(String text) {
            h.post(() -> {
                if (t != cur) return;
                if (text == null || text.isEmpty()) hint.setVisibility(View.GONE);
                else { hint.setText(text); hint.setVisibility(View.VISIBLE); }
            });
        }

        /** 网页里正在播放的视频地址（地址没有 .mp4 这类后缀时，按网络请求认不出来） */
        @JavascriptInterface
        public void media(String u) {
            if (u == null || !u.startsWith("http") || !prefs.getBoolean("sniff", true)) return;
            if (SKIP.matcher(u).matches()) return;
            final String page = t.url;
            synchronized (t.sniffed) { noteMedia(t, u, page); }
            h.post(() -> { if (t == cur) updateVideoBtn(); });
        }

        /** 网页里视频右上角的下载图标：只下载这一个视频 */
        /** 点了网页边上的“译” */
        @JavascriptInterface
        public void trToggle() { h.post(() -> { if (t == cur) toggleTranslate(t); }); }

        @JavascriptInterface
        public void dlThis(String src, double dur) { dlThis(src, dur, ""); }

        /** hint：TikTok、抖音这种，用视频的作者和说明起名（网页里找出来的） */
        @JavascriptInterface
        public void dlThis(String src, double dur, String hint) { h.post(() -> { if (t == cur) { dlHint = hint == null ? "" : hint.trim(); downloadThis(src, dur); } }); }

        @JavascriptInterface
        public void editSite(int i) { h.post(() -> { if (t == cur && onHome(t)) siteActions(i); }); }

        @JavascriptInterface
        public void editSites() { h.post(() -> { if (t == cur && onHome(t)) manageSites(); }); }

        @JavascriptInterface
        public void addSite() { h.post(() -> { if (t == cur && onHome(t)) addSite(); }); }

        @JavascriptInterface
        public void editBookmarks() { h.post(() -> { if (t == cur && onHome(t)) manageBookmarks(); }); }
    }

    // ================= 广告拦截 =================
    private static String hostOf(String url) {
        try { String h = Uri.parse(url).getHost(); return h == null ? "" : h.toLowerCase(Locale.ROOT); } catch (Exception e) { return ""; }
    }

    private boolean adAllowed(String host) {
        if (host == null || host.isEmpty()) return false;
        for (String s : prefs.getStringSet("adAllow", new java.util.HashSet<String>())) if (host.equals(s) || host.endsWith("." + s)) return true;
        return false;
    }

    /** 这个网页要不要拦广告：总开关打开，并且没有把这个网站设为“不屏蔽” */
    /** Instagram 的网页 */
    static boolean isInstagram(String url) {
        String h = hostOf(url);
        return h != null && (h.equals("instagram.com") || h.endsWith(".instagram.com"));
    }

    private boolean adBlockOn(String pageUrl) {
        if (pageUrl == null || !pageUrl.startsWith("http")) return false;
        return prefs.getBoolean("adblock", true) && !adAllowed(hostOf(pageUrl));
    }

    // ================= 交给 DM =================
    private Map<String, String> headersFor(String url, String referer) {
        Map<String, String> m = new HashMap<>();
        String c = CookieManager.getInstance().getCookie(url);
        if (c != null && !c.isEmpty()) m.put("Cookie", c);
        if (referer != null && referer.startsWith("http")) m.put("Referer", referer);
        m.put("User-Agent", Looper.myLooper() == Looper.getMainLooper() ? cur.web.getSettings().getUserAgentString() : uaOf(cur));
        return m;
    }

    /** 后台线程用：不碰 WebView，用存好的浏览器身份 */
    private Map<String, String> headersFor(Tab t, String url, String referer) {
        Map<String, String> m = new HashMap<>();
        String c = CookieManager.getInstance().getCookie(url);
        if (c != null && !c.isEmpty()) m.put("Cookie", c);
        if (referer != null && referer.startsWith("http")) m.put("Referer", referer);
        m.put("User-Agent", uaOf(t));
        return m;
    }

    private String uaOf(Tab t) {
        String ua = t != null ? t.ua : null;
        if (ua == null) ua = mobileUa;
        return ua != null ? ua : "Mozilla/5.0 (Linux; Android " + android.os.Build.VERSION.RELEASE + ") AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
    }

    private String dlHint = ""; // 点下载图标时网页给的名字（TikTok：作者和说明），用一次就清掉

    private void sendToDm(String url, String filename, String referer) { sendToDm(url, filename, referer, null); }

    /** audioUrl：画面和声音分开的视频（Instagram），下完画面后把声音合进去 */
    private void sendToDm(String url, String filename, String referer, String audioUrl) {
        Bundle hb = new Bundle();
        for (Map.Entry<String, String> e : headersFor(url, referer).entrySet()) hb.putString(e.getKey(), e.getValue());
        Intent i = new Intent(this, AddActivity.class).putExtra(Intent.EXTRA_TEXT, url).putExtra("source", "browser").putExtra("headers", hb);
        if (audioUrl != null) i.putExtra("audioUrl", audioUrl);
        // 视频、音频用网页标题起名：小李-第1集、小李-第2集…，下载文件夹、已隐藏、下载列表里已经有的接着编号
        String title = cur.web.getTitle() != null ? cleanTitle(cur.web.getTitle()) : "";
        String probe = filename != null ? filename : url.replaceAll("[?#].*$", "");
        String hint = dlHint;
        dlHint = "";
        if (!hint.isEmpty() && PlayerActivity.isMedia(probe)) {
            // TikTok、抖音：用作者和说明起名（“@小李 - 今天去海边”），不加“第N集”；重名才接 (2)、(3)…
            String ext = com.dm.core.Util.extOf(probe);
            if (ext.isEmpty() || ext.matches("(?i)m3u8?")) ext = com.dm.core.SiteFix.mediaExt(url);
            String base = com.dm.core.Util.sanitize(hint), nm = base;
            java.util.Set<String> used = new java.util.HashSet<>();
            for (String n : existingNames()) used.add(n.replaceAll("\\.[^.]+$", "").toLowerCase(Locale.ROOT));
            for (int k = 2; used.contains(nm.toLowerCase(Locale.ROOT)); k++) nm = base + " (" + k + ")";
            filename = nm + "." + ext;
        } else if (!title.isEmpty() && PlayerActivity.isMedia(probe)) {
            String ext = com.dm.core.Util.extOf(probe);
            if (ext.isEmpty() || ext.matches("(?i)m3u8?")) ext = com.dm.core.SiteFix.mediaExt(url);
            filename = com.dm.core.NameSeq.single(com.dm.core.Util.sanitize(title), existingNames()) + "." + ext;
        }
        // 视频、音频：开着静默下载也弹出新建窗口，让你确认名字再下载
        if (PlayerActivity.isMedia(probe) || (filename != null && PlayerActivity.isMedia(filename))) i.putExtra("askName", true);
        if (filename != null) i.putExtra("filename", filename);
        startActivity(i);
    }

    /** 网页里下载 Chrome 扩展（例如在 crxsoso.com）：问是否导入它的广告拦截规则 */
    private void offerImportCrx(String url, String fn, String page) {
        new Tr.Builder(this).setTitle("导入扩展的拦截规则？")
                .setMessage("“" + fn + "”是 Chrome 扩展。手机上的网页组件不能运行扩展，但广告拦截类扩展（例如 AdGuard）里的拦截规则可以导入，由 DM 浏览器按规则拦广告。")
                .setNegativeButton("取消", null)
                .setNeutralButton("当普通文件下载", (d, w) -> sendToDm(url, fn, page))
                .setPositiveButton("导入", (d, w) -> {
                    Tr.toast(this, "正在下载并导入…", Toast.LENGTH_SHORT).show();
                    // 网页的请求信息要在主线程里取（网页组件只能在主线程用），再交给后台下载
                    final java.util.Map<String, String> hdrs = headersFor(url, page);
                    new Thread(() -> {
                        String msg;
                        java.io.File f = new java.io.File(getCacheDir(), "import-ext.crx");
                        try {
                            java.net.HttpURLConnection c = com.dm.core.Http.open(url, hdrs, null);
                            try (java.io.InputStream in = c.getInputStream(); java.io.FileOutputStream o = new java.io.FileOutputStream(f)) {
                                byte[] buf = new byte[65536];
                                for (int n; (n = in.read(buf)) > 0; ) o.write(buf, 0, n);
                            }
                            com.dm.core.ExtRules.Set s = com.dm.core.ExtRules.importFile(f);
                            msg = "已导入“" + s.name + "”：" + s.count + " 条拦截规则，刷新网页就生效（浏览器设置 → 广告拦截扩展 里可以管理）";
                        } catch (Throwable e) {
                            com.dm.core.DmLog.e("导入扩展失败 " + fn, e);
                            msg = "导入失败：" + e.getMessage();
                        }
                        f.delete();
                        final String m = msg;
                        runOnUiThread(() -> Tr.toast(this, m, Toast.LENGTH_LONG).show());
                    }).start();
                }).show();
    }

    /** 网页标题当文件名用：去掉网站加的“短剧视频 在线观看 | 某某短剧”这类字（com.dm.core.TitleClean） */
    static String cleanTitle(String t) {
        String s = com.dm.core.TitleClean.clean(t);
        return s == null ? "" : s;
    }

    // ================= 嗅探到的视频 =================
    private void updateVideoBtn() {
        int n;
        synchronized (cur.sniffed) { n = isHome(cur.url) ? 0 : cur.sniffed.size(); }
        // 连续剧网页（网页上列着选集）：写“全集下载”，其他网页写“视频”（和电脑 DM-player 一样）
        videoBtn.setText(n > 0 ? (cur.isSeries ? Tr.t("全集下载") : Tr.t("视频") + " " + n) : Tr.t("视频"));
        if (n > 0 && !cur.serChecked) seriesCheck(cur);
        videoBtn.setTextColor(n > 0 ? Ui.ACCENT : Ui.MUTED);
    }

    /** 看一下这个网页是不是连续剧：每个网页查一次，选集还没出来的过 3 秒再查（最多 3 次） */
    private void seriesCheck(Tab t) {
        if (t.serBusy || epJs() == null || isHome(t.url)) return;
        t.serBusy = true;
        t.serChecked = true;
        t.web.evaluateJavascript(epJs() + ";dmEpScan()", res -> {
            boolean yes = false;
            try {
                org.json.JSONObject o = new org.json.JSONObject(new org.json.JSONTokener(res).nextValue().toString());
                yes = o.optInt("total") >= 2;
            } catch (Exception ignored) { }
            t.isSeries = yes;
            t.serBusy = false;
            if (!yes && ++t.serTries < 3) h.postDelayed(() -> t.serChecked = false, 3000);
            if (t == cur) updateVideoBtn();
        });
    }

    private void showSniffed() {
        if (isHome(cur.url) || epJs() == null) { showSniffed2(); return; }
        // 先看网页上有没有选集（1、2、3…，分页 1-25 / 26-50，“选集 · 全集 21 集”）
        final Tab t = cur;
        t.web.evaluateJavascript(epJs() + ";dmEpScan()", res -> {
            curSeries = null;
            try {
                String js = new org.json.JSONTokener(res).nextValue().toString();
                org.json.JSONObject o = new org.json.JSONObject(js);
                if (o.optInt("total") >= 2) curSeries = o;
            } catch (Exception ignored) { /* 网页里没有 */ }
            if (t == cur && !isFinishing()) showSniffed2();
        });
    }

    /** 网页上的选集（dmEpScan 的结果），没有就是 null */
    private org.json.JSONObject curSeries;

    private void showSniffed2() {
        final List<Map.Entry<String, String>> list;
        synchronized (cur.sniffed) { list = isHome(cur.url) ? new ArrayList<>() : new ArrayList<>(cur.sniffed.entrySet()); }
        if (list.isEmpty() && curSeries != null) {
            final org.json.JSONObject ser = curSeries;
            new Tr.Builder(this).setTitle(Tr.t("本页是连续剧（共 ") + ser.optInt("total") + Tr.t(" 集）"))
                    .setMessage("还没有检测到视频。可以点“全集下载”：DM 会在后台一集一集打开，找到视频就交给 DM 下载；带锁的（要付费或会员）和已经下过的集跳过。")
                    .setPositiveButton(Tr.t("全集下载（共 ") + ser.optInt("total") + Tr.t(" 集）"), (d, w) -> downloadSeries(ser))
                    .setNegativeButton("关闭", null).show();
            return;
        }
        if (list.isEmpty()) {
            new Tr.Builder(this).setTitle("还没有检测到视频")
                    .setMessage("打开有视频的网页，点播放后，DM 会自动检测到视频地址，这里会显示数量。\n\n检测到后可以用 DM 下载，或用 DM 播放器播放（支持倍速、按住快进、滑动快进）。")
                    .setPositiveButton("知道了", null).show();
            return;
        }
        // 先读一下每个地址（画质、时长），再看网页上正在播放的视频有多长，好认出是哪一个
        if (list.size() > 1) Tr.toast(this, "正在识别哪个是当前视频…", Toast.LENGTH_SHORT).show();
        final List<String[]> found = new ArrayList<>();
        final Map<String, Map<String, String>> hdrs = new HashMap<>();
        for (Map.Entry<String, String> e : list) { found.add(new String[]{e.getKey(), e.getValue()}); hdrs.put(e.getKey(), headersFor(e.getKey(), e.getValue())); }
        cur.web.evaluateJavascript("(function(){var b=0;document.querySelectorAll('video,audio').forEach(function(v){if(isFinite(v.duration)&&v.duration>0&&(!v.paused||b===0))b=v.duration;});return b;})()", res -> {
            double playing = 0;
            try { playing = Double.parseDouble(String.valueOf(res).replace("\"", "")); } catch (Exception ignored) { /* 网页里拿不到 */ }
            final double pl = playing;
            new Thread(() -> {
                final Map<String, com.dm.core.MediaProbe.Info> infos = new java.util.concurrent.ConcurrentHashMap<>();
                List<Thread> ths = new ArrayList<>();
                for (String[] f : found) {
                    com.dm.core.MediaProbe.Info cached = probed.get(f[0]);
                    if (cached != null) { infos.put(f[0], cached); continue; }
                    Thread th = new Thread(() -> { com.dm.core.MediaProbe.Info in = com.dm.core.MediaProbe.probe(f[0], hdrs.get(f[0])); infos.put(f[0], in); if (in.ok) probed.put(f[0], in); });
                    th.start();
                    ths.add(th);
                }
                for (Thread th : ths) { try { th.join(8000); } catch (InterruptedException ignored) { /* */ } }
                final List<com.dm.core.MediaProbe.Item> items = com.dm.core.MediaProbe.arrange(found, infos, pl);
                runOnUiThread(() -> { if (!isFinishing()) showSniffedList(items); });
            }).start();
        });
    }

    private static String dlJs;
    /** 下载图标的网页脚本（assets/dlbutton.js，和电脑 DM-player 同一份） */
    private String dlButtonJs() {
        if (dlJs == null) {
            try (java.io.InputStream in = getAssets().open("dlbutton.js")) {
                java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192]; int n;
                while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                dlJs = bo.toString("UTF-8").replace("if (typeof module !== 'undefined' && module.exports) module.exports = dmDlButton;", "");
            } catch (Exception e) { dlJs = ""; }
        }
        return dlJs.isEmpty() ? null : dlJs;
    }

    /**
     * 网页里视频右上角的下载图标：只下载这一个。地址是 http 的直接用；不是的（网页用视频流放的），
     * 按时长在检测到的里面认出是哪一个；认不出来就打开列表让你选。
     */
    private void downloadThis(String src, double dur) {
        final Tab t = cur;
        String title = t.web.getTitle() != null ? cleanTitle(t.web.getTitle()) : null;
        if (src != null && src.startsWith("http")) {
            String ref;
            synchronized (t.sniffed) { ref = t.seenAll.containsKey(src) ? t.seenAll.get(src) : t.url; }
            sendToDm(src, title != null && !title.isEmpty() ? title + "." + com.dm.core.SiteFix.mediaExt(src) : null, ref);
            return;
        }
        final List<String[]> found = new ArrayList<>();
        synchronized (t.sniffed) { for (Map.Entry<String, String> e : t.sniffed.entrySet()) found.add(new String[]{e.getKey(), e.getValue()}); }
        if (found.isEmpty()) { Tr.toast(this, "还没有检测到这个视频的地址，先在网页里点播放，再点下载图标", Toast.LENGTH_LONG).show(); return; }
        if (found.size() > 1) Tr.toast(this, "正在识别是哪个视频…", Toast.LENGTH_SHORT).show();
        final Map<String, Map<String, String>> hdrs = new HashMap<>();
        for (String[] f : found) hdrs.put(f[0], headersFor(f[0], f[1]));
        new Thread(() -> {
            final Map<String, com.dm.core.MediaProbe.Info> infos = new java.util.concurrent.ConcurrentHashMap<>();
            List<Thread> ths = new ArrayList<>();
            for (String[] f : found) {
                com.dm.core.MediaProbe.Info cached = probed.get(f[0]);
                if (cached != null) { infos.put(f[0], cached); continue; }
                Thread th = new Thread(() -> { com.dm.core.MediaProbe.Info in = com.dm.core.MediaProbe.probe(f[0], hdrs.get(f[0])); infos.put(f[0], in); if (in.ok) probed.put(f[0], in); });
                th.start();
                ths.add(th);
            }
            for (Thread th : ths) { try { th.join(8000); } catch (InterruptedException ignored) { /* */ } }
            final List<com.dm.core.MediaProbe.Item> items = com.dm.core.MediaProbe.arrange(found, infos, dur);
            runOnUiThread(() -> {
                if (isFinishing() || t != cur) return;
                com.dm.core.MediaProbe.Item hit = null;
                for (com.dm.core.MediaProbe.Item it : items) if (it.playing) hit = it;
                if (hit == null && items.size() == 1) hit = items.get(0);
                if (hit != null && hostOf(t.url).matches("(?i)(.*\\.)?instagram\\.com")) { instaMenu(t, items, hit, dur, title); return; }
                if (hit == null) { pickOne(t, items, title); return; }
                com.dm.core.DmLog.w("网页里的下载图标：下载 " + hit.url);
                sendToDm(hit.url, title != null && !title.isEmpty() ? title + "." + com.dm.core.SiteFix.mediaExt(hit.url) : null, hit.referer);
            });
        }).start();
    }

    /**
     * Instagram 上点视频的下载图标：弹出“下载选项”（和电脑 DM-player 一样）。
     * Instagram 的画面和声音是两个文件：“下载这个视频（有声音）”两个都下下来，合成一个有声音的视频（AvMerge）。
     */
    private void instaMenu(Tab t, List<com.dm.core.MediaProbe.Item> items, com.dm.core.MediaProbe.Item hit, double dur, String title) {
        double hd = hit.info != null && hit.info.duration > 0 ? hit.info.duration : dur;
        com.dm.core.MediaProbe.Item audio = null;
        if (hit.info != null && hit.info.hasVideo && !hit.info.hasAudio) {
            for (com.dm.core.MediaProbe.Item it : items) {
                if (it == hit || it.info == null || !it.info.hasAudio || it.info.hasVideo) continue;
                if (Math.abs(it.info.duration - hd) <= 0.5) { audio = it; break; }
            }
        }
        final com.dm.core.MediaProbe.Item au = audio;
        final String base = title != null && !title.isEmpty() ? com.dm.core.Util.sanitize(title) : "Instagram";
        String[] rows = {Tr.t("下载这个视频（有声音）"), Tr.t("只下载声音"), Tr.t("下载封面图片"), Tr.t("复制视频链接"), Tr.t("用其他应用打开视频")};
        new Tr.Builder(this).setTitle("下载选项")
                .setItems(rows, (d, w) -> {
                    String name = com.dm.core.NameSeq.single(base, existingNames());
                    if (w == 0) {
                        if (au == null) { sendToDm(hit.url, name + "." + com.dm.core.SiteFix.mediaExt(hit.url), hit.referer); return; } // 本来就有声音
                        sendToDm(hit.url, name + ".mp4", hit.referer, au.url); // 和别的下载一样：确认名字、进下载列表，下完把声音合进去
                    } else if (w == 1) {
                        com.dm.core.MediaProbe.Item s = au != null ? au : hit;
                        sendToDm(s.url, name + ".m4a", s.referer);
                    } else if (w == 2) {
                        t.web.evaluateJavascript("(function(d){var vs=[].slice.call(document.querySelectorAll('video'));var v=vs.filter(function(x){return Math.abs(x.duration-d)<0.6})[0]||vs[0];if(!v)return '';if(v.poster)return v.poster;var a=v.closest('article')||v.parentElement.parentElement||document;var best='',ba=0;a.querySelectorAll('img').forEach(function(i){var r=i.getBoundingClientRect(),ar=r.width*r.height,u=i.currentSrc||i.src;if(ar>ba&&/^https?:/.test(u)){ba=ar;best=u}});return best})(" + hd + ")", res -> {
                            String img = res == null ? "" : res.replaceAll("^\"|\"$", "").replace("\\u0026", "&");
                            if (!img.startsWith("http")) { Tr.toast(this, "这个视频没找到封面图片", Toast.LENGTH_SHORT).show(); return; }
                            sendToDm(img, name + ".jpg", t.url);
                        });
                    } else if (w == 3) {
                        ((android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(android.content.ClipData.newPlainText("video", hit.url));
                        Tr.toast(this, "已复制视频链接", Toast.LENGTH_SHORT).show();
                    } else {
                        try { startActivity(Intent.createChooser(new Intent(Intent.ACTION_VIEW).setDataAndType(Uri.parse(hit.url), "video/*"), Tr.t("用其他应用打开视频"))); }
                        catch (Exception e) { Tr.toast(this, "手机上没有能打开它的应用", Toast.LENGTH_SHORT).show(); }
                    }
                })
                .setNegativeButton("关闭", null).show();
    }

    /**
     * 点网页视频上的下载图标、认不出是哪一个时：只让你选这一个（没有“全集”，最近在播放的排在最前面），选了直接下载
     */
    private void pickOne(Tab t, List<com.dm.core.MediaProbe.Item> items, String title) {
        final List<com.dm.core.MediaProbe.Item> list = new ArrayList<>(items);
        synchronized (t.sniffed) {
            java.util.Collections.sort(list, (x, y) -> Long.compare(t.lastSeen.containsKey(y.url) ? t.lastSeen.get(y.url) : 0, t.lastSeen.containsKey(x.url) ? t.lastSeen.get(x.url) : 0));
        }
        String[] rows = new String[list.size()];
        for (int i = 0; i < rows.length; i++) {
            com.dm.core.MediaProbe.Item it = list.get(i);
            String name = com.dm.core.Util.nameFromUrl(it.url);
            if (name == null || name.length() > 40) name = (name == null ? "" : name.substring(0, Math.min(18, name.length())) + "…");
            StringBuilder lb = new StringBuilder(i == 0 ? Tr.t("最近在播放") : "");
            for (String part : it.label().split(" · ")) { if (part.isEmpty()) continue; if (lb.length() > 0) lb.append(" · "); lb.append(Tr.t(part)); }
            rows[i] = "[" + com.dm.core.SiteFix.mediaExt(it.url).toUpperCase(Locale.ROOT) + "]  " + name + (lb.length() > 0 ? "\n" + lb : "");
        }
        new Tr.Builder(this).setTitle("下载哪一个？")
                .setItems(rows, (d, w) -> {
                    com.dm.core.MediaProbe.Item it = list.get(w);
                    sendToDm(it.url, title != null && !title.isEmpty() ? title + "." + com.dm.core.SiteFix.mediaExt(it.url) : null, it.referer);
                })
                .setNegativeButton("取消", null).show();
    }

    /** 读过的地址记下来，再点“视频”不用重新读 */
    private final Map<String, com.dm.core.MediaProbe.Info> probed = new java.util.concurrent.ConcurrentHashMap<>();

    private void showSniffedList(final List<com.dm.core.MediaProbe.Item> list) {
        String[] items = new String[list.size()];
        for (int i = 0; i < items.length; i++) {
            com.dm.core.MediaProbe.Item it = list.get(i);
            String u = it.url;
            String path = u.replaceAll("[?#].*$", "");
            String ext = com.dm.core.SiteFix.mediaExt(u).toUpperCase(Locale.ROOT);
            if (!path.substring(path.lastIndexOf('/') + 1).contains(".")) ext = "视频"; // 地址里没有后缀
            String name = com.dm.core.Util.nameFromUrl(u);
            // 说明文字一段一段翻译（例如“▶ 正在播放 · 1080p · 时长 45:00”）
            StringBuilder lb = new StringBuilder();
            for (String part : it.label().split(" · ")) { if (part.isEmpty()) continue; if (lb.length() > 0) lb.append(" · "); lb.append(Tr.t(part)); }
            String label = lb.toString();
            boolean hlsU = path.toLowerCase(Locale.ROOT).matches(".*\\.m3u8?$");
            // 地址里没有文件名的（例如一串编号），用网页标题来显示
            if ("视频".equals(ext) && cur.web.getTitle() != null && !cur.web.getTitle().isEmpty()) name = cleanTitle(cur.web.getTitle());
            items[i] = (list.size() > 1 ? (i + 1) + ". " : "") + "[" + Tr.t(hlsU ? "视频流" : ext) + "]  " + (name == null ? u : name) + (label.isEmpty() ? "" : "\n" + label);
        }
        final List<Map.Entry<String, String>> entries = new ArrayList<>();
        for (com.dm.core.MediaProbe.Item it : list) entries.add(new java.util.AbstractMap.SimpleEntry<>(it.url, it.referer));
        final org.json.JSONObject serT = curSeries;
        AlertDialog.Builder b = new Tr.Builder(this).setTitle(serT != null
                        // 连续剧：标题写这部剧一共几集（检测到的视频只是正在播放的那一集）
                        ? Tr.t("全集 ") + serT.optInt("total") + Tr.t(" 集") + " · " + Tr.t("本页正在播放 ") + items.length + Tr.t(" 个视频")
                        : Tr.t("本页检测到 ") + items.length + Tr.t(" 个视频 / 音频"))
                .setItems(items, (d, w) -> mediaActions(list.get(w).url, list.get(w).referer))
                .setNegativeButton("关闭", null);
        final org.json.JSONObject ser = curSeries;
        // 三个按钮要排成一排：字短一点（太长了安卓会把按钮一个一个竖着排）
        if (ser != null) b.setPositiveButton(Tr.t("全集下载") + " " + ser.optInt("total") + Tr.t("集"), (d, w) -> downloadSeries(ser)); // 一共几集写在标题和下一步的对话框里
        else if (list.size() > 1) b.setPositiveButton(Tr.t("全部") + " " + list.size() + " " + Tr.t("个"), (d, w) -> downloadAll(entries)); // 不是连续剧：不叫“全集”
        b.setNeutralButton("重新检测", (d, w) -> clearSniffed());
        b.show();
    }

    /**
     * 去掉地址里“只读一段”的参数（Instagram、Facebook 的 bytestart / byteend）：
     * 同一个视频分成很多段来读时只算一个，下载时也下整个文件，不会只下到一小段
     */
    static String dropRange(String u) {
        if (u.indexOf("bytestart=") < 0 && u.indexOf("byteend=") < 0) return u;
        String r = u, prev;
        do { prev = r; r = r.replaceFirst("([?&])(bytestart|byteend)=\\d*&?", "$1"); } while (!r.equals(prev));
        return r.replaceAll("[?&]+$", "").replace("?&", "?");
    }

    /** 检测到一个音视频地址（调用时要锁着 t.sniffed）；第一次见到的视频流在后台读出里面的分片地址 */
    private void noteMedia(Tab t, String u, String ref) {
        if (!t.sniffed.containsKey(u)) t.sniffed.put(u, ref);
        t.lastSeen.put(u, System.currentTimeMillis());
        if (t.seenAll.containsKey(u)) return;
        t.seenAll.put(u, ref);
        if (!com.dm.core.Redetect.key(u).toLowerCase(Locale.ROOT).endsWith(".m3u8")) return;
        new Thread(() -> {
            try {
                com.dm.core.MediaProbe.Info in = com.dm.core.MediaProbe.probe(u, headersFor(t, u, ref));
                if (!in.ok) return;
                probed.put(u, in);
                synchronized (t.sniffed) {
                    if (!t.seenAll.containsKey(u)) return; // 已经换了网页
                    for (String sg : in.segments) t.segOwner.put(com.dm.core.Redetect.key(sg), u);
                    if (in.master) for (String v : in.variants) t.masterOf.put(com.dm.core.Redetect.key(v), u);
                }
            } catch (Throwable e) {
                com.dm.core.DmLog.w("读视频流出错（不影响使用）：" + e);
            }
        }, "DM-读视频流").start();
    }

    /** 清空检测到的视频，马上从网页里重新找出正在播放的（不用重新播放）；之后播放的也会继续检测到 */
    private void clearSniffed() {
        final Tab t = cur;
        synchronized (t.sniffed) {
            t.sniffed.clear();
            List<String> now = com.dm.core.Redetect.pick(new ArrayList<>(t.seenAll.keySet()), t.lastSeen, t.segAt, t.dirAt, t.masterOf);
            for (String u : now) t.sniffed.put(u, t.seenAll.get(u));
        }
        probed.clear();
        updateVideoBtn();
        if (prefs.getBoolean("sniff", true)) t.web.evaluateJavascript("window.__dms=0;" + com.dm.core.SiteFix.MEDIA_JS, null);
        // 网页里的视频地址报上来要一会儿，稍等再看检测到几个
        h.postDelayed(() -> {
            if (t != cur || isFinishing()) return;
            int n;
            synchronized (t.sniffed) { n = t.sniffed.size(); }
            updateVideoBtn();
            if (n > 0) Tr.toast(this, "已清除，重新检测到 " + n + " 个视频", Toast.LENGTH_SHORT).show();
            else Tr.toast(this, "已清除，网页里现在没有在播放的视频，播放后会自动检测到", Toast.LENGTH_LONG).show();
        }, 800);
    }

    // ================= 全集下载：网页上列出的所有集 =================
    // 网页上有选集时，“全集下载”一集一集在后台打开（和你自己点第 2 集、第 3 集一样），等网页开始放这一集，就把视频交给 DM。
    // 带锁的（付费、会员）不打开，已经下过的跳过。找集数的网页脚本 assets/episodes.js 和电脑 DM-player 是同一份。

    private static final java.util.Map<String, String> assetCache = new java.util.HashMap<>();
    /** 读 assets 里的网页脚本（读一次就记住） */
    private String assetJs(String name) {
        String s = assetCache.get(name);
        if (s == null) {
            try (java.io.InputStream in = getAssets().open(name)) {
                java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192]; int n;
                while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                s = bo.toString("UTF-8");
            } catch (Exception e) { s = ""; }
            assetCache.put(name, s);
        }
        return s.isEmpty() ? null : s;
    }
    private static String feedJs;
    /** Instagram 等信息流里标着“광고 / Sponsored / 广告”的帖子（assets/feedads.js，和电脑 DM-player 同一份） */
    private String feedAdsJs() {
        if (feedJs == null) {
            try (java.io.InputStream in = getAssets().open("feedads.js")) {
                java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192]; int n;
                while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                feedJs = bo.toString("UTF-8");
            } catch (Exception e) { feedJs = ""; }
        }
        return feedJs.isEmpty() ? null : feedJs;
    }

    private static String epJsCode;
    private String epJs() {
        if (epJsCode == null) {
            try (java.io.InputStream in = getAssets().open("episodes.js")) {
                java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192]; int n;
                while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                epJsCode = bo.toString("UTF-8").replaceAll("(?m)^if \\(typeof module.*$", "");
            } catch (Exception e) { epJsCode = ""; }
        }
        return epJsCode.isEmpty() ? null : epJsCode;
    }

    private void downloadSeries(org.json.JSONObject ser) { downloadSeries(ser, null, false); }

    /** 剧名比较：去掉书名号和空格（“《母上攻略》”和“母上攻略”是同一部） */
    private static String serNorm(String s) { return s == null ? "" : s.replaceAll("[《》\\s]", ""); }

    /** 全集下载的默认名字：网页标题去掉“第2集”这类集数和外面的书名号（在第 2 集的网页点全集下载，不能起成“《剧名》第2集-第1集”） */
    static String seriesBase(String title) {
        String s = title == null ? "" : title.trim();
        String k = com.dm.core.Series.key(s);
        if (!k.isEmpty()) s = k;
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("^《([^《》]+)》$").matcher(s);
        return (m.find() ? m.group(1) : s).trim();
    }

    /** 这部剧已经有的集数（列表里、下载里，名字写法不一样也算，例如“《母上攻略》1.ts”）：自动更新和自己点全集下载都跳过 */
    private java.util.Set<Integer> haveEps(String name) {
        java.util.Set<Integer> have = new java.util.HashSet<>();
        String want = serNorm(name);
        for (String n : existingNames()) if (!want.isEmpty() && want.equals(serNorm(com.dm.core.Series.key(n)))) { long e = com.dm.core.Series.episode(n); if (e > 0 && e < Integer.MAX_VALUE) have.add((int) e); }
        return have;
    }

    /** preset：名字（播放器里点“有 N 集新的 🔄”过来的，用原来的剧名，已经下过的自动跳过） */
    private void downloadSeries(org.json.JSONObject ser, String preset, boolean auto) {
        if (epJob != null && !epJob.over) { Tr.toast(this, "上一个全集下载还没完，请等它做完或先停止", Toast.LENGTH_LONG).show(); return; }
        final int total = ser.optInt("total");
        final java.util.Set<Integer> locked = new java.util.HashSet<>();
        org.json.JSONArray arr = ser.optJSONArray("eps");
        for (int i = 0; arr != null && i < arr.length(); i++) { org.json.JSONObject e = arr.optJSONObject(i); if (e != null && e.optBoolean("locked")) locked.add(e.optInt("n")); }
        if (auto && preset != null && !preset.isEmpty()) {
            // 播放器里点了“有 N 集新的 🔄”：不弹起名窗口，用原来的剧名和原来的起名方式（名字-第N集 / 名字N）直接下新出的集
            boolean plain = false, epStyle = false;
            String q = java.util.regex.Pattern.quote(preset);
            for (String n : existingNames()) { if (n.matches(q + "[\\s\\-_]*第.*")) epStyle = true; else if (n.matches(q + "\\d+(\\..*)?")) plain = true; }
            // 这一组已经有的集数（例如以前叫“《母上攻略》1.ts”）不再下
            java.util.Set<Integer> haveEp = haveEps(preset);
            java.util.Set<Integer> skipSet = new java.util.HashSet<>(locked);
            startSeries(cur, ser, preset, plain && !epStyle, total, skipSet, haveEp);
            return;
        }
        String t = cur.web.getTitle() != null ? seriesBase(cleanTitle(cur.web.getTitle())) : "";
        final String def = preset != null && !preset.isEmpty() ? preset : t.isEmpty() ? "视频" : t;
        android.widget.EditText et = new android.widget.EditText(this);
        et.setSingleLine();
        et.setText(def);
        et.setSelectAllOnFocus(true);
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 20), Ui.dp(this, 4), Ui.dp(this, 20), 0);
        box.addView(et);
        final android.widget.Spinner ep = new android.widget.Spinner(this);
        android.widget.ArrayAdapter<String> ea = new android.widget.ArrayAdapter<>(this, android.R.layout.simple_spinner_item, new String[]{Tr.t("第N集"), Tr.t("无")});
        ea.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        ep.setAdapter(ea);
        ep.setSelection("none".equals(prefs.getString("epMode", "ep")) ? 1 : 0);
        box.addView(ep);
        final TextView hint = Ui.text(this, "", 13, Ui.MUTED, false);
        box.addView(hint, Ui.margins(Ui.lp(-1, -2), this, 4, 6, 0, 0));
        final java.util.List<String> have = existingNames();
        Runnable upd = () -> {
            String n = com.dm.core.Util.sanitize(et.getText().toString().trim()); if (n.isEmpty()) n = def;
            String[] sr = com.dm.core.NameSeq.series(n, total, have, ep.getSelectedItemPosition() == 1);
            List<Integer> skip = new ArrayList<>(), lk = new ArrayList<>();
            List<String> todo = new ArrayList<>();
            for (int i = 0; i < sr.length; i++) { if (sr[i] == null) skip.add(i + 1); else if (locked.contains(i + 1)) lk.add(i + 1); else todo.add(sr[i]); }
            StringBuilder sb = new StringBuilder();
            if (!skip.isEmpty()) sb.append(Tr.t("已经下过的跳过：第 ")).append(epRanges(skip)).append(Tr.t(" 集")).append("\n");
            if (!lk.isEmpty()) sb.append(Tr.t("带锁的跳过（要付费或会员）：第 ")).append(epRanges(lk)).append(Tr.t(" 集")).append("\n");
            if (todo.isEmpty()) sb.append(Tr.t("没有要下载的集"));
            else sb.append(Tr.t("一集一集打开找视频，下载 ")).append(todo.size()).append(Tr.t(" 集：")).append(android.text.TextUtils.join("、", todo.subList(0, Math.min(3, todo.size())))).append(todo.size() > 3 ? "…" : "");
            hint.setText(sb.toString());
        };
        upd.run();
        ep.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(android.widget.AdapterView<?> p, View v, int pos, long id) { upd.run(); }
            @Override public void onNothingSelected(android.widget.AdapterView<?> p) { }
        });
        et.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence c, int a, int b2, int d) { }
            @Override public void onTextChanged(CharSequence c, int a, int b2, int d) { }
            @Override public void afterTextChanged(android.text.Editable e) { upd.run(); }
        });
        final Tab tab = cur;
        new Tr.Builder(this).setTitle(Tr.t("全集下载（共 ") + total + Tr.t(" 集）")).setView(box)
                .setNegativeButton("取消", null)
                .setPositiveButton("开始下载", (d, w) -> {
                    String base = com.dm.core.Util.sanitize(et.getText().toString().trim());
                    if (base.isEmpty()) base = def;
                    final boolean none = ep.getSelectedItemPosition() == 1;
                    prefs.edit().putString("epMode", none ? "none" : "ep").apply();
                    startSeries(tab, ser, base, none, total, locked, haveEps(base));
                }).show();
    }

    /** 开始全集下载：已经下过的、带锁的跳过 */
    private void startSeries(Tab tab, org.json.JSONObject ser, String base, boolean none, int total, java.util.Set<Integer> locked, java.util.Set<Integer> haveEp) {
        // 记下这部剧是从哪个网页下的：播放器里每天查 4 次有没有新出的集
        SeriesUpdate.save(this, base, tab.web.getUrl(), total, ser.optString("state"));
        String[] sr = com.dm.core.NameSeq.series(base, total, existingNames(), none);
        EpJob job = new EpJob();
        job.url = tab.web.getUrl();
        job.ua = uaOf(tab);
        for (int i = 0; i < sr.length; i++) {
            if (sr[i] == null || (haveEp != null && haveEp.contains(i + 1))) job.skipped.add(i + 1);
            else if (locked.contains(i + 1)) job.locked.add(i + 1);
            else { job.eps.add(i + 1); job.names.add(sr[i]); }
        }
        com.dm.core.DmLog.w("连续剧全集下载：" + base + " 网页共 " + total + " 集，要下 " + job.eps.size() + " 集，已经有的跳过 " + job.skipped.size() + " 集");
        if (job.eps.isEmpty()) { Tr.toast(this, "没有要下载的集（都已经下过了或带锁）", Toast.LENGTH_LONG).show(); return; }
        runEpJob(job);
    }

    /** 一次全集下载 */
    private static final class EpJob {
        String url, ua;
        final List<Integer> eps = new ArrayList<>();
        final List<String> names = new ArrayList<>();
        final List<Integer> done = new ArrayList<>(), skipped = new ArrayList<>(), locked = new ArrayList<>(), missing = new ArrayList<>();
        volatile boolean stop, over;
        final List<String[]> media = new ArrayList<>(); // 后台网页检测到的视频：{ 地址, 来源网页, 时间 }
        volatile long loadAt;
        volatile java.util.concurrent.CountDownLatch loaded;
    }
    private EpJob epJob;
    private WebView epWeb;
    private LinearLayout epBar;
    private TextView epText;

    private void epStatus(EpJob job, String text) {
        runOnUiThread(() -> {
            if (epBar == null) {
                epBar = Ui.row(this);
                epBar.setGravity(Gravity.CENTER_VERTICAL);
                epBar.setPadding(Ui.dp(this, 12), Ui.dp(this, 8), Ui.dp(this, 8), Ui.dp(this, 8));
                epBar.setBackgroundColor(0xF0FFFFFF);
                epBar.setElevation(Ui.dp(this, 6));
                epText = Ui.text(this, "", 13, Ui.TEXT, false);
                epBar.addView(epText, Ui.lp(0, -2, 1));
                android.widget.Button b = Ui.button(this, "停止", false);
                b.setTag("epStop");
                epBar.addView(b);
                FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM);
                webBox.addView(epBar, lp);
            }
            epBar.setVisibility(View.VISIBLE);
            epBar.bringToFront();
            epText.setText(text);
            android.widget.Button b = epBar.findViewWithTag("epStop");
            b.setText(Tr.t(job.over ? "关闭" : job.stop ? "正在停止…" : "停止"));
            b.setOnClickListener(v -> { if (job.over) epBar.setVisibility(View.GONE); else job.stop = true; epStatus(job, epText.getText().toString()); });
        });
    }

    @android.annotation.SuppressLint("SetJavaScriptEnabled")
    private void runEpJob(EpJob job) {
        epJob = job;
        // 后台打开网页用的窗口：在当前网页下面，看不见，不出声
        if (epWeb == null) {
            epWeb = new WebView(this);
            WebSettings s = epWeb.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setMediaPlaybackRequiresUserGesture(false);
            s.setUserAgentString(job.ua);
            CookieManager.getInstance().setAcceptThirdPartyCookies(epWeb, true);
            epWeb.setAlpha(0f);
            epWeb.setFocusable(false);
            webBox.addView(epWeb, 0, new FrameLayout.LayoutParams(-1, -1));
        }
        final WebView w = epWeb;
        w.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !r.getUrl().toString().startsWith("http"); } // 不打开别的应用
            @Override public void onPageFinished(WebView v, String u) { java.util.concurrent.CountDownLatch l = job.loaded; if (l != null) l.countDown(); }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                if (u.startsWith("http") && !r.isForMainFrame() && (MEDIA.matcher(u).matches() || MEDIA_Q.matcher(u).find()) && !SKIP.matcher(u).matches()) {
                    u = dropRange(u);
                    String ref = r.getRequestHeaders() != null ? r.getRequestHeaders().get("Referer") : null;
                    synchronized (job.media) { job.media.add(new String[]{u, ref != null ? ref : job.url, String.valueOf(System.currentTimeMillis())}); }
                }
                return null;
            }
        });
        new Thread(() -> {
            try { epWork(job, w); } catch (Throwable e) { com.dm.core.DmLog.w("全集下载出错：" + e); }
            job.over = true;
            runOnUiThread(() -> { try { w.loadUrl("about:blank"); } catch (Exception ignored) { /* */ } });
            StringBuilder sb = new StringBuilder(Tr.t(job.stop ? "全集下载已停止：交给 DM " : "全集下载完成：交给 DM ")).append(job.done.size()).append(Tr.t(" 集"));
            if (!job.skipped.isEmpty()) sb.append(Tr.t("；已经下过的第 ")).append(epRanges(job.skipped)).append(Tr.t(" 集跳过"));
            if (!job.locked.isEmpty()) { java.util.Collections.sort(job.locked); sb.append(Tr.t("；带锁的第 ")).append(epRanges(job.locked)).append(Tr.t(" 集要付费或会员才能看，跳过")); }
            if (!job.missing.isEmpty()) sb.append(Tr.t("；第 ")).append(epRanges(job.missing)).append(Tr.t(" 集没找到视频（可能要登录）"));
            com.dm.core.DmLog.w(sb.toString());
            epStatus(job, sb.toString());
            // 做完了：过 6 秒自动收起这一条（用户说的），没点“关闭”也一样
            runOnUiThread(() -> h.postDelayed(() -> { if (job.over && epJob == job && epBar != null) epBar.setVisibility(View.GONE); }, 6000));
        }, "DM-全集下载").start();
    }

    /** 在界面线程里跑一段网页脚本，等结果（后台线程用） */
    private String epEval(WebView w, String code) {
        final String[] out = {null};
        final java.util.concurrent.CountDownLatch l = new java.util.concurrent.CountDownLatch(1);
        runOnUiThread(() -> { try { w.evaluateJavascript(code, r -> { out[0] = r; l.countDown(); }); } catch (Exception e) { l.countDown(); } });
        try { l.await(10, java.util.concurrent.TimeUnit.SECONDS); } catch (InterruptedException ignored) { /* */ }
        String r = out[0];
        if (r == null || "null".equals(r)) return null;
        try { return String.valueOf(new org.json.JSONTokener(r).nextValue()); } catch (Exception e) { return r; }
    }

    private void epLoad(EpJob job, WebView w, String url) {
        job.loaded = new java.util.concurrent.CountDownLatch(1);
        job.loadAt = System.currentTimeMillis();
        runOnUiThread(() -> w.loadUrl(url));
        try { job.loaded.await(20, java.util.concurrent.TimeUnit.SECONDS); Thread.sleep(1200); } catch (InterruptedException ignored) { /* */ }
        epEval(w, "document.querySelectorAll('video,audio').forEach(function(v){v.muted=true})");
    }

    private void epWork(EpJob job, WebView w) throws InterruptedException {
        epStatus(job, Tr.t("全集下载：正在打开网页…"));
        epLoad(job, w, job.url);
        final String go = epJs() + ";dmEpGo(";
        java.util.Set<String> used = new java.util.HashSet<>();
        com.dm.core.TaskManager m = DmApp.get().manager();
        int th = (int) Math.max(1, m.num("threads"));
        for (int i = 0; i < job.eps.size() && !job.stop; i++) {
            int n = job.eps.get(i);
            epStatus(job, Tr.t("全集下载：正在找第 ") + n + Tr.t(" 集的视频（") + (i + 1) + " / " + job.eps.size() + Tr.t("）· 已交给 DM ") + job.done.size() + Tr.t(" 集"));
            int mark;
            synchronized (job.media) { mark = job.media.size(); }
            String r = null;
            for (int tries = 0; tries < 2 && !job.stop; tries++) {
                for (int k = 0; k < 6; k++) { r = epEval(w, go + n + ")"); if (!"retry".equals(r)) break; Thread.sleep(800); }
                if (r != null && !"notfound".equals(r) && !"retry".equals(r)) break;
                epLoad(job, w, job.url); // 网页变了：回到选集网页再找
            }
            if ("locked".equals(r)) { job.locked.add(n); continue; }
            if (r == null || "notfound".equals(r) || "retry".equals(r)) { job.missing.add(n); continue; }
            if (r.startsWith("href:")) epLoad(job, w, r.substring(5));
            epEval(w, "document.querySelectorAll('video,audio').forEach(function(v){v.muted=true})");
            // 等网页开始放这一集（最多 20 秒），再多等一下把画质列表等一起收齐
            long t0 = System.currentTimeMillis();
            List<String[]> cands = new ArrayList<>();
            while (!job.stop && System.currentTimeMillis() - t0 < 20000) {
                cands = epFresh(job, mark, 0, used);
                if (!cands.isEmpty()) { Thread.sleep(1500); cands = epFresh(job, mark, 0, used); break; }
                Thread.sleep(300);
            }
            // 点的就是正在放的这一集，网页没再加载新的视频：用打开网页时已经在放的
            if (cands.isEmpty() && "clicked-cur".equals(r)) cands = epFresh(job, 0, job.loadAt, used);
            if (cands.isEmpty()) { job.missing.add(n); continue; }
            Map<String, com.dm.core.MediaProbe.Info> infos = new HashMap<>();
            for (String[] c : cands) infos.put(c[0], com.dm.core.MediaProbe.probe(c[0], epHeaders(job, c[0], c[1])));
            double sec = 0;
            try { sec = Double.parseDouble(String.valueOf(epEval(w, "(function(){var b=0;document.querySelectorAll('video,audio').forEach(function(v){if(isFinite(v.duration)&&v.duration>0&&(!v.paused||b===0))b=v.duration;});return b;})()"))); } catch (Exception ignored) { /* */ }
            List<com.dm.core.MediaProbe.Item> items = com.dm.core.MediaProbe.arrange(cands, infos, sec);
            com.dm.core.MediaProbe.Item hit = items.get(0);
            for (com.dm.core.MediaProbe.Item it : items) if (it.playing) { hit = it; break; }
            for (String[] c : cands) used.add(c[0]);
            String u = hit.url;
            boolean hls = u.replaceAll("[?#].*$", "").toLowerCase(Locale.ROOT).matches(".*\\.m3u8?$");
            String ext = com.dm.core.SiteFix.mediaExt(u);
            String fn = job.names.get(i) + (ext.isEmpty() ? "" : "." + ext);
            try {
                m.add(u, fn, null, th, epHeaders(job, u, hit.referer), hls ? "hls" : null, true);
                job.done.add(n);
                com.dm.core.DmLog.w("全集下载：第 " + n + " 集 → " + fn);
                runOnUiThread(() -> DmApp.get().ensureService());
            } catch (Exception e) { job.missing.add(n); com.dm.core.DmLog.w("全集下载：第 " + n + " 集加不上：" + e.getMessage()); }
        }
    }

    /** mark 之后（或 since 时间以后）检测到、还没用过的视频 */
    private static List<String[]> epFresh(EpJob job, int mark, long since, java.util.Set<String> used) {
        List<String[]> out = new ArrayList<>();
        java.util.Set<String> seen = new java.util.HashSet<>();
        synchronized (job.media) {
            for (int i = mark; i < job.media.size(); i++) {
                String[] x = job.media.get(i);
                if (Long.parseLong(x[2]) < since || used.contains(x[0]) || !seen.add(x[0])) continue;
                out.add(new String[]{x[0], x[1]});
            }
        }
        return out;
    }

    private Map<String, String> epHeaders(EpJob job, String url, String referer) {
        Map<String, String> m = new HashMap<>();
        String c = CookieManager.getInstance().getCookie(url);
        if (c != null && !c.isEmpty()) m.put("Cookie", c);
        if (referer != null && referer.startsWith("http")) m.put("Referer", referer);
        m.put("User-Agent", job.ua);
        return m;
    }

    /** [1,2,3,5] → “1~3、5” */
    private static String epRanges(List<Integer> a) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < a.size(); i++) {
            int j = i;
            while (j + 1 < a.size() && a.get(j + 1) == a.get(j) + 1) j++;
            if (sb.length() > 0) sb.append("、");
            sb.append(j > i ? a.get(i) + "~" + a.get(j) : String.valueOf(a.get(i)));
            i = j;
        }
        return sb.toString();
    }

    /**
     * 全集下载：列表从上到下就是第 1 集到第 N 集，按顺序下载，文件名“名字-第1集、名字-第2集…”，选“无”就是“名字1、名字2…”。
     * 已经下过的集（全部 + 隐藏里有）跳过：连续剧以前下到第 3 集、更新到第 4 集时，只下第 4 集。
     */
    private void downloadAll(List<Map.Entry<String, String>> list) {
        String t = cur.web.getTitle() != null ? cleanTitle(cur.web.getTitle()) : "";
        String def = t.isEmpty() ? "视频" : t;
        android.widget.EditText et = new android.widget.EditText(this);
        et.setSingleLine();
        et.setText(def);
        et.setSelectAllOnFocus(true);
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 20), Ui.dp(this, 4), Ui.dp(this, 20), 0);
        box.addView(et);
        // 名字后面：第N集 / 无（记住上次选的，和新建窗口里的是同一个）
        final android.widget.Spinner ep = new android.widget.Spinner(this);
        android.widget.ArrayAdapter<String> ea = new android.widget.ArrayAdapter<>(this, android.R.layout.simple_spinner_item, new String[]{Tr.t("第N集"), Tr.t("无")});
        ea.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        ep.setAdapter(ea);
        ep.setSelection("none".equals(prefs.getString("epMode", "ep")) ? 1 : 0);
        box.addView(ep);
        final TextView hint = Ui.text(this, "", 13, Ui.MUTED, false);
        box.addView(hint, Ui.margins(Ui.lp(-1, -2), this, 4, 6, 0, 0));
        final java.util.List<String> have = existingNames();
        // 提示跟着名字和“第N集 / 无”变：哪些集已经下过（跳过），要下哪些
        Runnable upd = () -> {
            String n = com.dm.core.Util.sanitize(et.getText().toString().trim()); if (n.isEmpty()) n = def;
            String[] sr = com.dm.core.NameSeq.series(n, list.size(), have, ep.getSelectedItemPosition() == 1);
            List<Integer> skip = new ArrayList<>();
            List<String> todo = new ArrayList<>();
            for (int i = 0; i < sr.length; i++) { if (sr[i] == null) skip.add(i + 1); else todo.add(sr[i]); }
            StringBuilder sb = new StringBuilder();
            if (!skip.isEmpty()) sb.append(Tr.t("已经下过的跳过：第 ")).append(epRanges(skip)).append(Tr.t(" 集")).append("\n");
            if (todo.isEmpty()) sb.append(Tr.t("全部都已经下过了"));
            else sb.append(Tr.t("按顺序下载 ")).append(todo.size()).append(Tr.t(" 集：")).append(android.text.TextUtils.join("、", todo.subList(0, Math.min(3, todo.size())))).append(todo.size() > 3 ? "…" : "");
            hint.setText(sb.toString());
        };
        upd.run();
        ep.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(android.widget.AdapterView<?> p, View v, int pos, long id) { upd.run(); }
            @Override public void onNothingSelected(android.widget.AdapterView<?> p) { }
        });
        et.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence c, int a, int b2, int d) { }
            @Override public void onTextChanged(CharSequence c, int a, int b2, int d) { }
            @Override public void afterTextChanged(android.text.Editable e) { upd.run(); }
        });
        new Tr.Builder(this).setTitle(Tr.t("全部下载（") + list.size() + Tr.t(" 个）")).setView(box)
                .setNegativeButton("取消", null)
                .setPositiveButton("开始下载", (d, w) -> {
                    String base = com.dm.core.Util.sanitize(et.getText().toString().trim());
                    if (base.isEmpty()) base = def;
                    final boolean none = ep.getSelectedItemPosition() == 1;
                    prefs.edit().putString("epMode", none ? "none" : "ep").apply();
                    // 列表第 i 个就是第 i 集；已经下过的集跳过（连续剧更新了，只下新出的集）
                    String[] sr = com.dm.core.NameSeq.series(base, list.size(), existingNames(), none);
                    com.dm.core.TaskManager m = DmApp.get().manager();
                    int th = (int) Math.max(1, m.num("threads"));
                    int ok = 0, skipped = 0;
                    String err = null, first = null;
                    for (int i = 0; i < list.size(); i++) {
                        if (sr[i] == null) { skipped++; continue; }
                        if (first == null) first = sr[i];
                        String u = list.get(i).getKey();
                        String path = u.replaceAll("[?#].*$", "");
                        boolean hls = path.toLowerCase(Locale.ROOT).matches(".*\\.m3u8?$");
                        String ext = com.dm.core.SiteFix.mediaExt(u);
                        String fn = sr[i] + (ext.isEmpty() ? "" : "." + ext);
                        try {
                            m.add(u, fn, null, th, headersFor(u, list.get(i).getValue()), hls ? "hls" : null, true);
                            ok++;
                        } catch (Exception e) { err = e.getMessage(); }
                    }
                    com.dm.core.DmLog.w("全集下载：" + ok + " / " + list.size() + " 集，跳过已经下过的 " + skipped + " 集，第一个 " + first + (err == null ? "" : " 出错：" + err));
                    if (ok == 0 && err == null) { Tr.toast(this, Tr.t("全部 ") + list.size() + Tr.t(" 集都已经下过了"), Toast.LENGTH_LONG).show(); return; }
                    DmApp.get().ensureService();
                    Tr.toast(this, Tr.t("已开始按顺序下载 ") + ok + Tr.t(" 集") + (skipped > 0 ? Tr.t("（跳过已经下过的 ") + skipped + Tr.t(" 集）") : "") + (err == null ? "" : "（" + (list.size() - skipped - ok) + " 个没加上：" + err + "）"), Toast.LENGTH_LONG).show();
                }).show();
    }

    /** 已经用过的文件名：下载文件夹里的、已隐藏的、下载列表里的（包括还没下完的）——起名时接着编号用 */
    private java.util.List<String> existingNames() {
        java.util.List<String> out = new ArrayList<>();
        for (java.io.File dir : new java.io.File[]{DmApp.downloadDir(), LibraryActivity.hiddenDir()}) {
            String[] n = dir.list();
            if (n != null) java.util.Collections.addAll(out, n);
        }
        for (com.dm.core.Task t : DmApp.get().manager().list()) if (t.filename != null) out.add(t.filename);
        return out;
    }

    private void mediaActions(String url, String referer) {
        String title = cur.web.getTitle() != null ? cleanTitle(cur.web.getTitle()) : null;
        String[] items = {"用 DM 下载", "用 DM 播放器播放（倍速、按住快进）", "复制视频地址"};
        new Tr.Builder(this).setTitle(title != null ? title : url).setItems(items, (d, w) -> {
            if (w == 0) {
                sendToDm(url, title != null && !title.isEmpty() ? title + "." + com.dm.core.SiteFix.mediaExt(url) : null, referer);
            } else if (w == 1) {
                PlayerActivity.playUrl(this, url, title, headersFor(url, referer));
            } else {
                Actions.copy(this, url, "视频地址已复制");
            }
        }).show();
    }

    // ================= 网页视频倍速 =================
    private void applySpeed(Tab t) {
        float s = t.speed;
        t.web.evaluateJavascript("window.__dmRate=" + s + ";document.querySelectorAll('video,audio').forEach(function(v){v.playbackRate=" + s + ";});", null);
    }

    private void chooseWebSpeed() {
        final float[] sp = {0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f, 3f};
        String[] names = new String[sp.length];
        int c = 2;
        for (int i = 0; i < sp.length; i++) { names[i] = (sp[i] == (int) sp[i] ? String.valueOf((int) sp[i]) : String.valueOf(sp[i])) + " 倍"; if (sp[i] == cur.speed) c = i; }
        new Tr.Builder(this).setTitle("网页视频播放速度").setSingleChoiceItems(names, c, (d, w) -> {
            cur.speed = sp[w];
            applySpeed(cur);
            Tr.toast(this, "网页视频：" + names[w] + "速", Toast.LENGTH_SHORT).show();
            d.dismiss();
        }).show();
    }

    // ================= 菜单 =================
    /** 菜单：底部弹出的图标面板。开关类设置（屏蔽广告、常用网站、清除数据等）都在“浏览器设置”里 */
    private void showMenu() {
        boolean isPage = cur.url != null && cur.url.startsWith("http");
        List<Ui.SheetItem> it = new ArrayList<>();
        it.add(new Ui.SheetItem("新窗口", R.drawable.ic_m_tab, 0xFF3B82F6, () -> openInNewTab(null)));
        it.add(new Ui.SheetItem("书签", R.drawable.ic_m_bookmarks, 0xFFF59E0B, this::manageBookmarks));
        it.add(new Ui.SheetItem("历史记录", R.drawable.ic_m_history, 0xFF8B5CF6, this::showHistory));
        if (isPage) {
            boolean bm = isBookmarked(cur.url);
            it.add(new Ui.SheetItem(bm ? "取消书签" : "加入书签", R.drawable.ic_m_star, 0xFFEAB308, this::toggleBookmark));
        }
        it.add(new Ui.SheetItem("视频倍速", R.drawable.ic_m_speed, 0xFFEC4899, this::chooseWebSpeed));
        if (isPage) {
            it.add(new Ui.SheetItem("下载本页视频", R.drawable.ic_m_download, 0xFF10B981, () -> sendToDm(cur.url, null, null)));
            it.add(new Ui.SheetItem("复制网址", R.drawable.ic_m_copy, 0xFF64748B, () -> Actions.copy(this, cur.url, "网址已复制")));
            it.add(new Ui.SheetItem("分享网页", R.drawable.ic_m_share, 0xFF0EA5E9, () -> {
                Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, cur.url).putExtra(Intent.EXTRA_SUBJECT, cur.web.getTitle());
                startActivity(Intent.createChooser(i, "分享网页"));
            }));
            it.add(new Ui.SheetItem("其他浏览器打开", R.drawable.ic_m_open, 0xFF6366F1, () -> {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(cur.url))); } catch (Exception ignored) { }
            }));
            if (prefs.getBoolean("adblock", true)) {
                String host = hostOf(cur.url);
                boolean allowed = adAllowed(host);
                it.add(new Ui.SheetItem(allowed ? "本站恢复拦截" : "本站不拦广告", R.drawable.ic_m_shield, allowed ? 0xFF16A34A : 0xFF94A3B8, () -> {
                    java.util.Set<String> st = new java.util.HashSet<>(prefs.getStringSet("adAllow", new java.util.HashSet<String>()));
                    if (allowed) st.remove(host); else st.add(host);
                    prefs.edit().putStringSet("adAllow", st).apply();
                    Tr.toast(this, allowed ? "已对 " + host + " 恢复屏蔽广告" : host + " 不再屏蔽广告", Toast.LENGTH_SHORT).show();
                    cur.web.reload();
                }));
            }
        }
        if ("custom".equals(prefs.getString("homeMode", "dm"))) it.add(new Ui.SheetItem("DM 主页", R.drawable.ic_m_home, 0xFF3B82F6, () -> showDmHome(cur)));
        it.add(new Ui.SheetItem("浏览器设置", R.drawable.ic_m_settings, 0xFF475569, () -> startActivity(new Intent(this, PrefsActivity.class).putExtra("kind", "browser"))));
        String title = isPage ? (cur.web.getTitle() != null && !cur.web.getTitle().isEmpty() ? cur.web.getTitle() : cur.url) : "DM 浏览器";
        String sub;
        if (!isPage) sub = tabs.size() + " 个窗口";
        else if (!prefs.getBoolean("adblock", true)) sub = cur.url + "  ·  广告拦截已关闭";
        else sub = cur.url + "  ·  " + (adAllowed(hostOf(cur.url)) ? "本站不拦截广告" : "本页已拦截 " + cur.blocked + " 个广告");
        Ui.sheet(this, title, sub, it);
    }

    // ================= 书签、历史、常用网站（保存在手机上） =================
    private List<Map<String, Object>> loadList(String key) {
        Object o = Json.parse(prefs.getString(key, "[]"));
        List<Map<String, Object>> out = new ArrayList<>();
        if (o instanceof List) for (Object x : (List<?>) o) if (x instanceof Map) {
            @SuppressWarnings("unchecked") Map<String, Object> m = (Map<String, Object>) x;
            out.add(m);
        }
        return out;
    }

    private void saveList(String key, List<Map<String, Object>> list) {
        if ("bookmarks".equals(key)) trackBookmarks(loadList("bookmarks"), list);
        prefs.edit().putString(key, Json.write(list)).apply();
    }

    // ================= 书签同步（和电脑上的 DM-player，在家里的 Wi-Fi 里直接传） =================
    /** 每个书签最后一次改动的时间（加、改名、删除都记），同步时以最后一次改动为准，删掉的不会又冒出来 */
    @SuppressWarnings("unchecked")
    private Map<String, Object> bookmarkMeta() {
        Object o = Json.parse(prefs.getString("bookmarksMeta", "{}"));
        return o instanceof Map ? new LinkedHashMap<>((Map<String, Object>) o) : new LinkedHashMap<>();
    }

    private void trackBookmarks(List<Map<String, Object>> old, List<Map<String, Object>> now) {
        Map<String, Object> meta = bookmarkMeta();
        long t = System.currentTimeMillis();
        Map<String, String> o = new HashMap<>(), n = new HashMap<>();
        for (Map<String, Object> m : old) o.put(String.valueOf(m.get("url")), String.valueOf(m.get("title")));
        for (Map<String, Object> m : now) n.put(String.valueOf(m.get("url")), String.valueOf(m.get("title")));
        for (String u : o.keySet()) if (!n.containsKey(u)) { Map<String, Object> x = new LinkedHashMap<>(); x.put("t", t); x.put("del", 1); meta.put(u, x); }
        for (Map.Entry<String, String> e : n.entrySet()) {
            if (!o.containsKey(e.getKey()) || !o.get(e.getKey()).equals(e.getValue())) { Map<String, Object> x = new LinkedHashMap<>(); x.put("t", t); meta.put(e.getKey(), x); }
        }
        prefs.edit().putString("bookmarksMeta", Json.write(meta)).apply();
    }

    /** 和电脑同步书签：配对过的电脑直接同步（电脑开着 DM-player 就行，不用点任何东西）；没配对或找不到再用配对码 */
    private void syncBookmarks() {
        Map<String, Object> pair = loadPair();
        if (pair == null) { syncBookmarks("", false); return; }
        final String pcName = String.valueOf(pair.get("pcName"));
        Tr.toast(this, Tr.t("正在和电脑同步…") + " " + pcName, Toast.LENGTH_SHORT).show();
        final Map<String, Object> mine = mySyncData();
        new Thread(() -> {
            String hp = com.dm.core.BookmarkSync.findPaired(phoneId(), 2500, com.dm.core.BookmarkSync.UDP_PORT);
            if (hp == null && pair.get("host") != null) hp = String.valueOf(pair.get("host")); // 路由器不让互相发现：用上次的地址试一下
            try {
                if (hp == null) throw new java.io.IOException("not found");
                Map<String, Object> r = com.dm.core.BookmarkSync.syncPaired(hp, phoneId(), String.valueOf(pair.get("key")), mine);
                final String host = hp;
                h.post(() -> { pair.put("host", host); prefs.edit().putString("bmPair", Json.write(pair)).apply(); applySynced(r); });
            } catch (com.dm.core.BookmarkSync.PairRejected e) {
                com.dm.core.DmLog.w("书签同步：电脑那边取消了配对");
                h.post(() -> {
                    prefs.edit().remove("bmPair").apply();
                    Tr.toast(this, "电脑那边已经取消配对，请重新输入配对码", Toast.LENGTH_LONG).show();
                    syncBookmarks("", false);
                });
            } catch (Exception e) {
                com.dm.core.DmLog.w("书签同步：没找到配对的电脑 " + e.getMessage());
                h.post(() -> {
                    if (isFinishing()) return;
                    new Tr.Builder(this).setTitle("没找到电脑")
                            .setMessage(Tr.t("没找到配对的电脑") + "（" + pcName + "）。\n\n" + Tr.t("电脑上要开着 DM-player（缩在右下角也行），手机和电脑连同一个 Wi-Fi。"))
                            .setNegativeButton("知道了", null)
                            .setPositiveButton("用配对码同步", (d, w) -> syncBookmarks("", false)).show();
                });
            }
        }).start();
    }

    /** 这台手机的编号（配对用，装上 DM 时生成一次） */
    private String phoneId() {
        String id = prefs.getString("bmPhoneId", null);
        if (id == null) { id = java.util.UUID.randomUUID().toString().replace("-", ""); prefs.edit().putString("bmPhoneId", id).apply(); }
        return id;
    }

    /** 配对过的电脑：{pcId, pcName, key, host} */
    @SuppressWarnings("unchecked")
    private Map<String, Object> loadPair() {
        try { Object o = Json.parse(prefs.getString("bmPair", "")); return o instanceof Map && ((Map<String, Object>) o).get("key") != null ? (Map<String, Object>) o : null; } catch (Exception e) { return null; }
    }

    private Map<String, Object> mySyncData() {
        final Map<String, Object> mine = new LinkedHashMap<>();
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map<String, Object> m : loadList("bookmarks")) items.add(item(String.valueOf(m.get("title")), String.valueOf(m.get("url"))));
        mine.put("items", items);
        mine.put("meta", bookmarkMeta());
        return mine;
    }

    /** 存电脑发回的合并结果 */
    private void applySynced(Map<String, Object> r) {
        List<Map<String, Object>> got = new ArrayList<>();
        for (Object o : (List<?>) r.get("items")) if (o instanceof Map) {
            Map<?, ?> m = (Map<?, ?>) o;
            got.add(item(String.valueOf(m.get("title")), String.valueOf(m.get("url"))));
        }
        // 存合并结果（不再记改动时间：时间用电脑发回的）
        prefs.edit().putString("bookmarks", Json.write(got)).putString("bookmarksMeta", Json.write(r.get("meta") instanceof Map ? r.get("meta") : new LinkedHashMap<>())).apply();
        afterListChange();
        com.dm.core.DmLog.w("书签同步：完成，共 " + got.size() + " 个");
        Tr.toast(this, "已同步：现在两边都是 " + got.size() + " 个书签", Toast.LENGTH_LONG).show();
    }

    private void syncBookmarks(String code0, boolean askAddr) {
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 22), Ui.dp(this, 8), Ui.dp(this, 22), 0);
        TextView tip = Ui.text(this, "电脑和手机连同一个 Wi-Fi，在电脑 DM-player 的“书签”里点“和手机同步…”，手机会自动找到电脑并同步，不用输入。", 14, Ui.MUTED, false);
        box.addView(tip);
        final EditText code = new EditText(this);
        code.setInputType(InputType.TYPE_CLASS_NUMBER);
        code.setHint("配对码（自动找到电脑时不用填）");
        code.setText(code0);
        box.addView(code);
        final EditText addr = new EditText(this);
        addr.setSingleLine();
        addr.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        addr.setHint("电脑地址（填好配对码会自动找）");
        box.addView(addr);
        final TextView status = Ui.text(this, "", 13, Ui.MUTED, false);
        box.addView(status);
        if (askAddr) {
            status.setTextColor(0xFFD93025);
            status.setText(Tr.t("没找到电脑：有的路由器不让设备互相发现。请把电脑同步窗口里显示的地址填在上面。"));
            addr.requestFocus();
        }
        // 配对码填满 4 位就自动在 Wi-Fi 里找电脑，找到了把地址填上
        final String[] searching = {null};
        Runnable search = () -> {
            final String c = code.getText().toString().trim();
            if (!c.matches("\\d{4}") || c.equals(searching[0])) return;
            searching[0] = c;
            status.setTextColor(Ui.MUTED);
            status.setText(Tr.t("正在找电脑…"));
            new Thread(() -> {
                String hp = null;
                try { hp = com.dm.core.BookmarkSync.find(c, 3000, com.dm.core.BookmarkSync.UDP_PORT); } catch (Throwable e) { com.dm.core.DmLog.w("找电脑出错：" + e); }
                final String found = hp;
                h.post(() -> {
                    if (isFinishing() || !c.equals(code.getText().toString().trim())) return;
                    searching[0] = found == null ? null : c; // 没找到：改一下配对码或再填一次会再找
                    if (found != null) {
                        addr.setText(found);
                        status.setTextColor(0xFF1E8E3E);
                        status.setText(Tr.t("已找到电脑：") + " " + found + Tr.t("，点“同步”就行"));
                    } else {
                        status.setTextColor(0xFFD93025);
                        status.setText(Tr.t("没自动找到电脑：看看配对码对不对；还不行就把电脑同步窗口里显示的地址填在上面"));
                    }
                });
            }, "DM-找电脑").start();
        };
        code.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence x, int a1, int a2, int a3) { }
            @Override public void onTextChanged(CharSequence x, int a1, int a2, int a3) { }
            @Override public void afterTextChanged(android.text.Editable e) { search.run(); }
        });
        if (!askAddr) search.run();
        final AlertDialog dlg = new Tr.Builder(this).setTitle("和电脑同步书签").setView(box)
                .setNegativeButton("取消", null)
                .setPositiveButton("同步", (d, w) -> {
                    String c = code.getText().toString().trim();
                    String a = addr.getText().toString().trim().replaceFirst("(?i)^https?://", "").replaceAll("/.*$", "");
                    if (c.isEmpty() && a.isEmpty()) { syncBookmarks(); return; } // 没填：再自动找一次
                    if (!c.matches("\\d{4}")) { Tr.toast(this, "请填电脑上显示的 4 位配对码", Toast.LENGTH_LONG).show(); syncBookmarks(c, askAddr); return; }
                    doSync(c, a);
                }).show();
        // 不用输配对码：先找正在等同步的电脑（电脑上点了“和手机同步…”），找到就直接同步
        if (!askAddr && code0.isEmpty()) {
            status.setTextColor(Ui.MUTED);
            status.setText(Tr.t("正在找电脑…"));
            new Thread(() -> {
                String[] r = null;
                try { r = com.dm.core.BookmarkSync.findAny(3000, com.dm.core.BookmarkSync.UDP_PORT); } catch (Throwable e) { com.dm.core.DmLog.w("找电脑出错：" + e); }
                final String[] found = r;
                h.post(() -> {
                    if (isFinishing() || !dlg.isShowing() || !code.getText().toString().trim().isEmpty()) return; // 已经关了，或者开始自己填了
                    if (found != null) {
                        com.dm.core.DmLog.w("书签同步：自动找到电脑 " + found[0]);
                        dlg.dismiss();
                        doSync(found[1], found[0]);
                    } else {
                        status.setTextColor(0xFFD93025);
                        status.setText(Tr.t("没自动找到电脑：请在电脑 DM-player 的“书签”里点“和手机同步…”，再点这里的“同步”；或者填电脑上显示的配对码"));
                    }
                });
            }, "DM-找电脑").start();
        }
    }

    private void doSync(String code, String addr) {
        Tr.toast(this, addr.isEmpty() ? "正在 Wi-Fi 里找电脑…" : "正在同步…", Toast.LENGTH_SHORT).show();
        final Map<String, Object> mine = mySyncData();
        new Thread(() -> {
            String hp = addr.isEmpty() ? com.dm.core.BookmarkSync.find(code, 4000, com.dm.core.BookmarkSync.UDP_PORT) : (addr.contains(":") ? addr : null);
            if (hp == null) {
                com.dm.core.DmLog.w("书签同步：没找到电脑");
                h.post(() -> { if (!isFinishing()) syncBookmarks(code, true); });
                return;
            }
            try {
                // 顺便配对：电脑给一个密钥，以后手机点“同步”直接同步，电脑上不用点
                Map<String, Object> r = com.dm.core.BookmarkSync.sync(hp, code, mine, phoneId(), android.os.Build.MODEL);
                final String host = hp;
                h.post(() -> {
                    if (r.get("pair") instanceof Map) {
                        Map<String, Object> p = new LinkedHashMap<>();
                        for (Map.Entry<?, ?> e : ((Map<?, ?>) r.get("pair")).entrySet()) p.put(String.valueOf(e.getKey()), e.getValue());
                        p.put("host", host);
                        prefs.edit().putString("bmPair", Json.write(p)).apply();
                        com.dm.core.DmLog.w("书签同步：已和电脑配对 " + p.get("pcName"));
                    }
                    applySynced(r);
                    if (r.get("pair") instanceof Map) Tr.toast(this, "已配对：以后电脑开着 DM-player，点“同步”就直接同步", Toast.LENGTH_LONG).show();
                });
            } catch (com.dm.core.BookmarkSync.WrongCode e) {
                h.post(() -> { Tr.toast(this, "配对码不对，请看电脑上显示的配对码", Toast.LENGTH_LONG).show(); syncBookmarks("", !addr.isEmpty()); });
            } catch (Exception e) {
                com.dm.core.DmLog.w("书签同步失败 " + e);
                h.post(() -> new Tr.Builder(this).setTitle("同步失败")
                        .setMessage("连不上电脑：" + e.getMessage() + "\n\n请确认电脑上的同步窗口还开着、手机和电脑连的是同一个 Wi-Fi。电脑第一次同步时，Windows 可能会问是否允许 DM-player 访问网络，要选“允许”。")
                        .setPositiveButton("知道了", null).show());
            }
        }).start();
    }

    private static Map<String, Object> item(String title, String url) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("title", title == null || title.isEmpty() ? url : title);
        m.put("url", url);
        return m;
    }

    private void addHistory(String title, String url) {
        List<Map<String, Object>> l = loadList("history");
        for (int i = l.size() - 1; i >= 0; i--) if (url.equals(l.get(i).get("url"))) l.remove(i);
        l.add(0, item(title, url));
        while (l.size() > 300) l.remove(l.size() - 1);
        saveList("history", l);
    }

    private boolean isBookmarked(String url) {
        for (Map<String, Object> m : loadList("bookmarks")) if (url.equals(m.get("url"))) return true;
        return false;
    }

    /** 地址栏五角星：空心 → 加入书签（变实心）；实心 → 取消书签 */
    private void toggleBookmark() {
        String url = cur.url;
        if (url == null || !url.startsWith("http")) return;
        List<Map<String, Object>> l = loadList("bookmarks");
        boolean removed = false;
        for (int i = l.size() - 1; i >= 0; i--) if (url.equals(l.get(i).get("url"))) { l.remove(i); removed = true; }
        if (!removed) l.add(0, item(cleanTitle(String.valueOf(cur.web.getTitle())), url));
        saveList("bookmarks", l);
        refreshBar();
        Tr.toast(this, removed ? "已取消书签" : "已加入书签（主页和菜单里都能看到）", Toast.LENGTH_SHORT).show();
    }

    /**
     * 书签：点一下直接在当前页打开；“批量删除”（或长按）勾选后一起删，只选一个时可以改名；底部“同步 / 导入”。
     * 每一行：网站首字的圆形图标、书签名字（一行）、网址。
     */
    private void manageBookmarks() {
        if (loadList("bookmarks").isEmpty()) {
            new Tr.Builder(this).setTitle("还没有书签")
                    .setMessage("打开网页后点地址栏里的 ☆ 就能加入书签。\n\n也可以把 Chrome 里的书签导入进来。")
                    .setNegativeButton("关闭", null)
                    .setNeutralButton("和电脑同步", (d, w) -> syncBookmarks())
                    .setPositiveButton("导入 Chrome 书签", (d, w) -> importBookmarks()).show();
            return;
        }
        final List<Map<String, Object>> all = new ArrayList<>();
        final List<Map<String, Object>> shown = new ArrayList<>();
        final java.util.Set<String> sel = new java.util.LinkedHashSet<>();
        final boolean[] selecting = {false};
        final String[] query = {""};

        LinearLayout box = Ui.col(this);
        // 顶部：书签（N）· 批量删除 / 全选 · ✕
        LinearLayout head = Ui.row(this);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.setPadding(Ui.dp(this, 20), Ui.dp(this, 16), Ui.dp(this, 8), Ui.dp(this, 8));
        final TextView title = Ui.text(this, "", 18, Ui.TEXT, true);
        head.addView(title, Ui.lp(0, -2, 1));
        final TextView headBtn = Ui.text(this, "", 13, 0xFFE5484D, true);
        headBtn.setGravity(Gravity.CENTER);
        headBtn.setPadding(Ui.dp(this, 12), Ui.dp(this, 5), Ui.dp(this, 12), Ui.dp(this, 5));
        head.addView(headBtn);
        TextView close = Ui.text(this, "✕", 18, Ui.MUTED, false);
        close.setPadding(Ui.dp(this, 14), Ui.dp(this, 6), Ui.dp(this, 12), Ui.dp(this, 6));
        close.setContentDescription("关闭");
        head.addView(close);
        box.addView(head);
        // 搜索（书签多的时候）
        final EditText search = new EditText(this);
        search.setSingleLine();
        search.setHint("搜索书签");
        search.setTextSize(14);
        search.setBackground(Ui.pill(Ui.soft ? 0xFFE6EEEC : 0xFFF2F3F5, 0, this));
        search.setPadding(Ui.dp(this, 14), Ui.dp(this, 8), Ui.dp(this, 14), Ui.dp(this, 8));
        box.addView(search, Ui.margins(Ui.lp(-1, -2), this, 16, 0, 16, 6));
        // 列表
        final ListView lv = new ListView(this);
        lv.setDivider(null);
        lv.setSelector(new android.graphics.drawable.ColorDrawable(0));
        box.addView(lv, Ui.lp(-1, 0, 1));
        // 底部
        LinearLayout foot = Ui.row(this);
        foot.setGravity(Gravity.CENTER_VERTICAL);
        foot.setPadding(Ui.dp(this, 12), Ui.dp(this, 6), Ui.dp(this, 12), Ui.dp(this, 10));
        box.addView(foot);

        final AlertDialog dlg = new Tr.Builder(this).setView(box).create();
        final BaseAdapter[] ad = new BaseAdapter[1];
        final Runnable[] render = new Runnable[1];

        final Runnable reload = () -> {
            all.clear();
            all.addAll(loadList("bookmarks"));
            String q = query[0].toLowerCase(Locale.ROOT);
            shown.clear();
            for (Map<String, Object> m : all) {
                if (q.isEmpty() || String.valueOf(m.get("title")).toLowerCase(Locale.ROOT).contains(q) || String.valueOf(m.get("url")).toLowerCase(Locale.ROOT).contains(q)) shown.add(m);
            }
            java.util.Set<String> urls = new java.util.HashSet<>();
            for (Map<String, Object> m : all) urls.add(String.valueOf(m.get("url")));
            sel.retainAll(urls);
        };

        // 删除选中的
        final Runnable deleteSel = () -> {
            if (sel.isEmpty()) { Tr.toast(this, "请先勾选要删除的书签", Toast.LENGTH_SHORT).show(); return; }
            new Tr.Builder(this).setMessage("删除选中的 " + sel.size() + " 个书签？")
                    .setNegativeButton("取消", null)
                    .setPositiveButton("删除", (d2, w2) -> {
                        List<Map<String, Object>> l = loadList("bookmarks");
                        int n = 0;
                        for (int i = l.size() - 1; i >= 0; i--) if (sel.contains(String.valueOf(l.get(i).get("url")))) { l.remove(i); n++; }
                        saveList("bookmarks", l);
                        afterListChange();
                        sel.clear();
                        selecting[0] = false;
                        Tr.toast(this, "已删除 " + n + " 个书签", Toast.LENGTH_SHORT).show();
                        if (l.isEmpty()) { dlg.dismiss(); return; }
                        render[0].run();
                    }).show();
        };

        render[0] = () -> {
            reload.run();
            title.setText(Tr.t(selecting[0] ? "已选 " + sel.size() + " 个" : "书签（" + all.size() + " 个）"));
            headBtn.setText(Tr.t(selecting[0] ? (sel.size() == shown.size() && !shown.isEmpty() ? "全不选" : "全选") : "批量删除"));
            headBtn.setTextColor(selecting[0] ? Ui.ACCENT : 0xFFE5484D);
            headBtn.setBackground(selecting[0] ? Ui.pill(Ui.soft ? 0x1F3D8A7E : 0xFFEAF1FF, 0, this) : Ui.pill(0xFFFFF1F1, 0xFFFFC9C9, this));
            search.setVisibility(all.size() > 8 || !query[0].isEmpty() ? View.VISIBLE : View.GONE);
            foot.removeAllViews();
            if (selecting[0]) {
                TextView cancel = footBtn("取消", Ui.MUTED, false);
                cancel.setOnClickListener(v -> { selecting[0] = false; sel.clear(); render[0].run(); });
                foot.addView(cancel);
                foot.addView(new View(this), Ui.lp(0, 1, 1));
                if (sel.size() == 1) {
                    TextView rename = footBtn("改名", Ui.ACCENT, false);
                    rename.setOnClickListener(v -> {
                        String u = sel.iterator().next();
                        List<Map<String, Object>> l = loadList("bookmarks");
                        for (Map<String, Object> m : l) if (u.equals(String.valueOf(m.get("url")))) {
                            editPair("书签改名", String.valueOf(m.get("title")), u, (n, nu) -> {
                                m.put("title", n.isEmpty() ? nu : n);
                                m.put("url", nu);
                                saveList("bookmarks", l);
                                afterListChange();
                                sel.clear();
                                selecting[0] = false;
                                render[0].run();
                            });
                            break;
                        }
                    });
                    foot.addView(rename);
                }
                TextView del = footBtn(sel.isEmpty() ? "删除" : "删除（" + sel.size() + " 个）", Color.WHITE, true);
                del.setBackground(Ui.pill(sel.isEmpty() ? 0xFFF4A6A8 : 0xFFE5484D, 0, this));
                del.setOnClickListener(v -> deleteSel.run());
                foot.addView(del, Ui.margins(Ui.lp(-2, -2), this, 8, 0, 0, 0));
            } else {
                TextView sync = footBtn("同步 / 导入 / 导出", Ui.ACCENT, false);
                sync.setOnClickListener(v -> {
                    Map<String, Object> pr = loadPair();
                    List<String> opts = new ArrayList<>(java.util.Arrays.asList(
                            pr != null ? Tr.t("和电脑同步书签（已配对：") + pr.get("pcName") + "）" : Tr.t("和电脑同步书签（DM-player）"),
                            Tr.t("导入书签文件"), Tr.t("导出书签文件（Chrome、Edge 都能导入）")));
                    if (pr != null) opts.add(Tr.t("取消和电脑的配对"));
                    new Tr.Builder(this).setItems(opts.toArray(new String[0]), (d2, w2) -> {
                        dlg.dismiss();
                        if (w2 == 0) syncBookmarks(); else if (w2 == 1) importBookmarks(); else if (w2 == 2) exportBookmarks();
                        else { prefs.edit().remove("bmPair").apply(); Tr.toast(this, "已取消配对：下次同步要重新输入配对码", Toast.LENGTH_LONG).show(); }
                    }).show();
                });
                foot.addView(sync);
                foot.addView(new View(this), Ui.lp(0, 1, 1));
                TextView tip = Ui.text(this, "点书签直接打开 · 长按多选", 12, Ui.MUTED, false);
                foot.addView(tip);
            }
            ad[0].notifyDataSetChanged();
        };

        ad[0] = new BaseAdapter() {
            @Override public int getCount() { return shown.size(); }
            @Override public Object getItem(int i) { return shown.get(i); }
            @Override public long getItemId(int i) { return i; }
            @Override public View getView(int i, View cv, ViewGroup parent) {
                Map<String, Object> m = shown.get(i);
                String url = String.valueOf(m.get("url")), name = String.valueOf(m.get("title"));
                String host = hostOf(url);
                boolean on = sel.contains(url);
                LinearLayout row = Ui.row(BrowserActivity.this);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setPadding(Ui.dp(BrowserActivity.this, 20), Ui.dp(BrowserActivity.this, 9), Ui.dp(BrowserActivity.this, 16), Ui.dp(BrowserActivity.this, 9));
                row.setBackground(on ? Ui.round(Ui.soft ? 0x1F3D8A7E : 0xFFEAF1FF, 0) : null);
                if (selecting[0]) {
                    android.widget.CheckBox cb = new android.widget.CheckBox(BrowserActivity.this);
                    cb.setChecked(on);
                    cb.setClickable(false);
                    cb.setFocusable(false);
                    row.addView(cb, Ui.margins(Ui.lp(-2, -2), BrowserActivity.this, 0, 0, 6, 0));
                }
                // 网站首字的圆形图标（颜色按网站固定）
                String letterSrc = name.trim().isEmpty() || name.equals(url) ? host.replaceFirst("^www\\.", "") : name.trim();
                String letter = letterSrc.isEmpty() ? "?" : letterSrc.substring(0, letterSrc.offsetByCodePoints(0, 1)).toUpperCase(Locale.ROOT);
                int[] colors = {0xFF3D7EFB, 0xFF2F9E7E, 0xFFE07A2E, 0xFF8B5CF6, 0xFFE5484D, 0xFF0EA5B7, 0xFFB7791F, 0xFF64748B};
                TextView av = Ui.text(BrowserActivity.this, letter, 15, Color.WHITE, true);
                av.setTag(Tr.NO_TR);
                av.setGravity(Gravity.CENTER);
                av.setBackground(Ui.round(colors[Math.abs(host.hashCode()) % colors.length], Ui.dp(BrowserActivity.this, 18)));
                row.addView(av, Ui.margins(Ui.lp(Ui.dp(BrowserActivity.this, 36), Ui.dp(BrowserActivity.this, 36)), BrowserActivity.this, 0, 0, 14, 0));
                LinearLayout mid = Ui.col(BrowserActivity.this);
                TextView t = Ui.text(BrowserActivity.this, name.isEmpty() ? url : name, 15, Ui.TEXT, false);
                t.setTag(Tr.NO_TR);
                t.setSingleLine();
                t.setEllipsize(android.text.TextUtils.TruncateAt.END);
                mid.addView(t);
                TextView u = Ui.text(BrowserActivity.this, host.isEmpty() ? url : host, 12, Ui.MUTED, false);
                u.setTag(Tr.NO_TR);
                u.setSingleLine();
                u.setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
                mid.addView(u, Ui.margins(Ui.lp(-2, -2), BrowserActivity.this, 0, 2, 0, 0));
                row.addView(mid, Ui.lp(0, -2, 1));
                return row;
            }
        };
        lv.setAdapter(ad[0]);
        lv.setOnItemClickListener((p, v, i, id) -> {
            String url = String.valueOf(shown.get(i).get("url"));
            if (selecting[0]) { if (!sel.remove(url)) sel.add(url); render[0].run(); return; }
            dlg.dismiss();
            cur.web.loadUrl(url); // 直接在当前页打开
        });
        lv.setOnItemLongClickListener((p, v, i, id) -> {
            selecting[0] = true;
            sel.add(String.valueOf(shown.get(i).get("url")));
            render[0].run();
            return true;
        });
        headBtn.setOnClickListener(v -> {
            if (!selecting[0]) { selecting[0] = true; sel.clear(); render[0].run(); return; }
            boolean allOn = !shown.isEmpty() && sel.size() == shown.size();
            sel.clear();
            if (!allOn) for (Map<String, Object> m : shown) sel.add(String.valueOf(m.get("url")));
            render[0].run();
        });
        close.setOnClickListener(v -> dlg.dismiss());
        search.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence x, int a1, int a2, int a3) { }
            @Override public void onTextChanged(CharSequence x, int a1, int a2, int a3) { }
            @Override public void afterTextChanged(android.text.Editable e) { query[0] = e.toString().trim(); render[0].run(); }
        });
        render[0].run();
        dlg.show();
        if (dlg.getWindow() != null) dlg.getWindow().setLayout(-1, (int) (getResources().getDisplayMetrics().heightPixels * 0.72f));
    }

    /** 书签窗口底部的按钮 */
    private TextView footBtn(String text, int color, boolean filled) {
        TextView b = Ui.text(this, text, 14, color, true);
        b.setGravity(Gravity.CENTER);
        b.setPadding(Ui.dp(this, filled ? 18 : 12), Ui.dp(this, 8), Ui.dp(this, filled ? 18 : 12), Ui.dp(this, 8));
        if (!filled) b.setBackground(Ui.ripple(this));
        return b;
    }

    // ================= 导出书签 =================
    /** 存到“下载/DM/DM书签-日期.html”（Chrome 的书签文件格式），再弹出分享，可以发到电脑、导进 Chrome / Edge / DM-player */
    private void exportBookmarks() {
        List<Map<String, Object>> l = loadList("bookmarks");
        if (l.isEmpty()) { Tr.toast(this, "还没有书签", Toast.LENGTH_SHORT).show(); return; }
        List<String[]> items = new ArrayList<>();
        for (Map<String, Object> m : l) items.add(new String[]{String.valueOf(m.get("title")), String.valueOf(m.get("url"))});
        byte[] data = com.dm.core.BookmarkExport.toHtml(items).getBytes(java.nio.charset.StandardCharsets.UTF_8);
        String day = new java.text.SimpleDateFormat("yyyyMMdd", Locale.ROOT).format(new java.util.Date());
        String stamp = new java.text.SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(new java.util.Date());
        java.io.File dir = DmApp.downloadDir();
        dir.mkdirs();
        // 同名的旧文件可能是以前装的 DM 建的（没权限覆盖）：换个带时间的名字；下载文件夹写不进去就存在 DM 自己的文件夹里直接分享
        java.io.File out = null;
        for (java.io.File f : new java.io.File[]{new java.io.File(dir, "DM书签-" + day + ".html"), new java.io.File(dir, "DM书签-" + stamp + ".html"), new java.io.File(new java.io.File(getCacheDir(), "share"), "DM书签-" + stamp + ".html")}) {
            try {
                if (f.getParentFile() != null) f.getParentFile().mkdirs();
                try (java.io.FileOutputStream o = new java.io.FileOutputStream(f)) { o.write(data); }
                out = f;
                break;
            } catch (Exception e) { com.dm.core.DmLog.w("导出书签写文件失败：" + f.getName() + " " + e.getMessage()); }
        }
        if (out == null) { Tr.toast(this, "导出失败：没有地方能存文件", Toast.LENGTH_LONG).show(); return; }
        com.dm.core.DmLog.w("导出书签 " + l.size() + " 个：" + out.getAbsolutePath());
        if (out.getParentFile().equals(dir)) Tr.toast(this, Tr.t("已导出 " + l.size() + " 个书签：") + "下载/DM/" + out.getName(), Toast.LENGTH_LONG).show();
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/html")
                .putExtra(Intent.EXTRA_STREAM, FilesProvider.uriFor(out))
                .putExtra(Intent.EXTRA_SUBJECT, "DM 书签")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try { startActivity(Intent.createChooser(send, Tr.t("把书签文件发到…"))); } catch (Exception ignored) { /* 没有能分享的应用 */ }
    }

    // ================= 导入 Chrome 书签 =================
    private static final int REQ_BOOKMARKS = 7301;

    /** 手机上的 Chrome 不能导出书签、也不让别的软件读，所以从电脑上的 Chrome（同一个账号，书签是同步的）导出文件再导入 */
    private void importBookmarks() {
        new Tr.Builder(this).setTitle("导入 Chrome 书签")
                .setMessage("手机上的 Chrome 没有“导出书签”，也不让别的软件读取它的书签，所以要从电脑上导出：\n\n"
                        + "① 电脑上打开 Chrome（登录和手机同一个谷歌账号，书签会自动同步过去）\n"
                        + "② 按 Ctrl+Shift+O 打开书签管理器，点右上角 ⋮ →“导出书签”，得到一个 .html 文件\n"
                        + "③ 把这个文件发到手机（微信、QQ、邮件、数据线都行）\n"
                        + "④ 点下面的“选择书签文件”，选中它\n\n"
                        + "Edge、Firefox 导出的书签文件也可以。已经有的书签不会重复添加。")
                .setNegativeButton("取消", null)
                .setPositiveButton("选择书签文件", (d, w) -> {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                            .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"text/html", "application/json", "application/octet-stream", "text/plain", "*/*"});
                    try { startActivityForResult(i, REQ_BOOKMARKS); } catch (Exception e) { Tr.toast(this, "这台手机打不开文件选择器", Toast.LENGTH_LONG).show(); }
                }).show();
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != REQ_BOOKMARKS || res != RESULT_OK || data == null || data.getData() == null) return;
        final Uri uri = data.getData();
        new Thread(() -> {
            String msg;
            int added = 0;
            try (java.io.InputStream in = getContentResolver().openInputStream(uri)) {
                java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[65536];
                for (int n; (n = in.read(buf)) > 0; ) {
                    bo.write(buf, 0, n);
                    if (bo.size() > 20 * 1024 * 1024) throw new java.io.IOException("文件太大，不像书签文件");
                }
                List<String[]> found = com.dm.core.BookmarkImport.parse(bo.toString("UTF-8"));
                if (found.isEmpty()) {
                    msg = "这个文件里没有找到书签。请选电脑 Chrome“导出书签”得到的 .html 文件";
                } else {
                    final List<String[]> f = found;
                    final int[] r = new int[1];
                    // 书签存在主线程里改，免得和地址栏的 ☆ 同时改
                    final Object lock = new Object();
                    h.post(() -> {
                        List<Map<String, Object>> l = loadList("bookmarks");
                        java.util.Set<String> have = new java.util.HashSet<>();
                        for (Map<String, Object> m : l) have.add(String.valueOf(m.get("url")));
                        for (String[] b : f) if (have.add(b[1])) { l.add(item(b[0], b[1])); r[0]++; }
                        saveList("bookmarks", l);
                        afterListChange();
                        int skip = f.size() - r[0];
                        Tr.toast(this, r[0] > 0 ? "已导入 " + r[0] + " 个书签" + (skip > 0 ? "（" + skip + " 个已经有了，跳过）" : "")
                                : "这些书签都已经有了（" + f.size() + " 个）", Toast.LENGTH_LONG).show();
                        com.dm.core.DmLog.w("导入书签：文件里 " + f.size() + " 个，新加 " + r[0] + " 个");
                    });
                    return;
                }
            } catch (Exception e) {
                msg = "读取书签文件失败：" + e.getMessage();
                com.dm.core.DmLog.e("导入书签失败", e);
            }
            final String m2 = msg;
            h.post(() -> Tr.toast(this, m2, Toast.LENGTH_LONG).show());
        }).start();
    }


    private void showHistory() {
        List<Map<String, Object>> l = loadList("history");
        if (l.isEmpty()) { Tr.toast(this, "还没有历史记录", Toast.LENGTH_SHORT).show(); return; }
        String[] names = new String[l.size()];
        for (int i = 0; i < names.length; i++) names[i] = String.valueOf(l.get(i).get("title"));
        new Tr.Builder(this).setTitle("历史记录")
                .setItems(names, (d, w) -> cur.web.loadUrl(String.valueOf(l.get(w).get("url"))))
                .setNeutralButton("清空历史", (d, w) -> saveList("history", new ArrayList<>()))
                .setNegativeButton("关闭", null).show();
    }

    // ---------- 主页的常用网站：添加、修改、删除、排序 ----------
    private static final String[][] DEFAULT_SITES = {
            {"百度", "https://www.baidu.com"}, {"哔哩哔哩", "https://m.bilibili.com"},
            {"抖音", "https://www.douyin.com"}, {"西瓜视频", "https://www.ixigua.com"},
            {"腾讯视频", "https://m.v.qq.com"}, {"爱奇艺", "https://m.iqiyi.com"},
            {"优酷", "https://www.youku.com"}, {"必应", "https://cn.bing.com"}};
    private static final int[] SITE_COLORS = {0xFF2F6BFF, 0xFFFB7299, 0xFF111111, 0xFFF04142, 0xFFFF6A00, 0xFF00BE06, 0xFF1F8DFF, 0xFF008373, 0xFF8E44AD, 0xFF16A085};

    private List<Map<String, Object>> sites() {
        if (!prefs.contains("sites")) {
            List<Map<String, Object>> l = new ArrayList<>();
            for (String[] s : DEFAULT_SITES) l.add(item(s[0], s[1]));
            return l;
        }
        return loadList("sites");
    }

    private void manageSites() {
        List<Map<String, Object>> l = sites();
        List<String> names = new ArrayList<>();
        for (Map<String, Object> m : l) names.add(m.get("title") + "　" + m.get("url"));
        names.add("＋ 添加网站");
        names.add("恢复默认网站");
        new Tr.Builder(this).setTitle("编辑主页的常用网站（点一项修改或删除）")
                .setItems(names.toArray(new String[0]), (d, w) -> {
                    if (w < l.size()) siteActions(w);
                    else if (w == l.size()) addSite(); // 先从书签里挑，也可以手动输入
                    else { prefs.edit().remove("sites").apply(); afterListChange(); Tr.toast(this, "已恢复默认网站", Toast.LENGTH_SHORT).show(); }
                })
                .setNegativeButton("关闭", null).show();
    }

    /** 主页按钮。只会弹出对话框，由用户自己决定，所以网页里冒充的链接也做不了什么 */
    private long lastHomeAction;
    private void homeAction(String a) {
        long now = System.currentTimeMillis();
        if (now - lastHomeAction < 600) return; // 防止连点、网页刷对话框
        hideKeyboard();
        lastHomeAction = now;
        if (a.equals("addSite")) addSite();
        else if (a.equals("editSites")) manageSites();
        else if (a.equals("editBookmarks")) manageBookmarks();
        else if (a.startsWith("editSite/")) { try { siteActions(Integer.parseInt(a.substring(9))); } catch (NumberFormatException ignored) { } }
    }

    /** 主页“添加”：先选“添加网址”还是“添加书签” */
    private void addSite() {
        new Tr.Builder(this).setTitle("添加到主页")
                .setItems(new String[]{"添加网址", "添加书签（从书签里选）"}, (d, w) -> {
                    if (w == 0) addSiteByUrl();
                    else addSiteFromBookmarks();
                })
                .setNegativeButton("取消", null).show();
    }

    private void addSiteByUrl() {
        editPair("添加网址", "", "https://", (n, u) -> {
            List<Map<String, Object>> l = sites();
            l.add(item(n.isEmpty() ? u : n, u));
            saveList("sites", l);
            afterListChange();
            Tr.toast(this, "已添加到主页", Toast.LENGTH_SHORT).show();
        });
    }

    /** 从书签里选（可以多选）；已经在主页上的标出来 */
    private void addSiteFromBookmarks() {
        List<Map<String, Object>> bm = loadList("bookmarks");
        if (bm.isEmpty()) {
            new Tr.Builder(this).setTitle("还没有书签")
                    .setMessage("打开网页后，点地址栏里的 ☆ 就能加入书签。\n也可以直接添加网址。")
                    .setNegativeButton("取消", null)
                    .setPositiveButton("添加网址", (d, w) -> addSiteByUrl()).show();
            return;
        }
        List<Map<String, Object>> l = sites();
        java.util.Set<String> have = new java.util.HashSet<>();
        for (Map<String, Object> m : l) have.add(String.valueOf(m.get("url")));
        String[] names = new String[bm.size()];
        final boolean[] checked = new boolean[bm.size()];
        for (int k = 0; k < names.length; k++) {
            String t = cleanTitle(String.valueOf(bm.get(k).get("title")));
            boolean in = have.contains(String.valueOf(bm.get(k).get("url")));
            names[k] = in ? t + "（已在主页）" : t;
        }
        new Tr.Builder(this).setTitle("选择要添加到主页的书签（可多选）")
                .setMultiChoiceItems(names, checked, (d, w, on) -> checked[w] = on)
                .setNegativeButton("取消", null)
                .setPositiveButton("添加", (d, w) -> {
                    int n = 0;
                    for (int k = 0; k < checked.length; k++) {
                        String u = String.valueOf(bm.get(k).get("url"));
                        if (!checked[k] || have.contains(u)) continue;
                        l.add(item(cleanTitle(String.valueOf(bm.get(k).get("title"))), u));
                        have.add(u);
                        n++;
                    }
                    if (n == 0) { Tr.toast(this, "没有选新的书签", Toast.LENGTH_SHORT).show(); return; }
                    saveList("sites", l);
                    afterListChange();
                    Tr.toast(this, "已添加 " + n + " 个网站到主页", Toast.LENGTH_SHORT).show();
                }).show();
    }

    private void siteActions(int i) {
        List<Map<String, Object>> l = sites();
        if (i < 0 || i >= l.size()) return;
        Map<String, Object> m = l.get(i);
        String[] items = {"修改（替换成别的网站）", "删除", "移到最前面"};
        new Tr.Builder(this).setTitle(String.valueOf(m.get("title"))).setItems(items, (d, w) -> {
            if (w == 0) editPair("修改网站", String.valueOf(m.get("title")), String.valueOf(m.get("url")), (n, u) -> {
                m.put("title", n.isEmpty() ? u : n);
                m.put("url", u);
                saveList("sites", l);
                afterListChange();
            });
            else if (w == 1) { l.remove(i); saveList("sites", l); afterListChange(); Tr.toast(this, "已删除", Toast.LENGTH_SHORT).show(); }
            else { l.add(0, l.remove(i)); saveList("sites", l); afterListChange(); }
        }).show();
    }

    private interface PairDone { void done(String name, String url); }

    /** 输入“名称 + 网址”的对话框 */
    private void editPair(String title, String name, String url, PairDone cb) {
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 20), Ui.dp(this, 8), Ui.dp(this, 20), 0);
        EditText n = new EditText(this);
        n.setHint("名称，例如：哔哩哔哩");
        n.setText(name);
        n.setSingleLine();
        EditText u = new EditText(this);
        u.setHint("网址，例如：https://m.bilibili.com");
        u.setText(url);
        u.setSingleLine();
        u.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        box.addView(n);
        box.addView(u);
        new Tr.Builder(this).setTitle(title).setView(box)
                .setNegativeButton("取消", null)
                .setPositiveButton("保存", (d, w) -> {
                    String uu = u.getText().toString().trim();
                    if (!uu.matches("(?i)^https?://.+")) uu = "https://" + uu.replaceFirst("(?i)^https?://", "");
                    if (uu.length() <= "https://".length()) { Tr.toast(this, "请填写网址", Toast.LENGTH_SHORT).show(); return; }
                    cb.done(n.getText().toString().trim(), uu);
                }).show();
    }

    /** 书签 / 网站改动后：刷新星标；正在看主页的窗口重新显示主页 */
    private void afterListChange() {
        refreshBar();
        for (Tab t : tabs) if (isHome(t.url) && t.pending == null) showDmHome(t);
    }

    private void clearData() {
        new Tr.Builder(this).setMessage("清除浏览器的 Cookie（网站登录会退出）、缓存和历史记录？书签和常用网站会保留。")
                .setNegativeButton("取消", null)
                .setPositiveButton("清除", (d, w) -> {
                    CookieManager.getInstance().removeAllCookies(null);
                    for (Tab t : tabs) { t.web.clearCache(true); t.web.clearHistory(); }
                    saveList("history", new ArrayList<>());
                    Tr.toast(this, "已清除", Toast.LENGTH_SHORT).show();
                }).show();
    }

    // ================= 主页 =================
    private void showHome(Tab t) {
        String custom = prefs.getString("homeUrl", "");
        if ("custom".equals(prefs.getString("homeMode", "dm")) && custom.startsWith("http")) { t.web.loadUrl(custom); return; }
        showDmHome(t);
    }

    /** DM 主页：常用网站、书签、小技巧 */
    private void showDmHome(Tab t) {
        StringBuilder sb = new StringBuilder();
        sb.append("<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>")
          .append("<style>body{margin:0;font:15px system-ui,sans-serif;background:#f6f7fb;color:#222;-webkit-user-select:none;user-select:none}h1{font-size:22px;text-align:center;margin:30px 0 4px;color:#2f6bff}")
          .append("p.s{text-align:center;color:#888;font-size:12px;margin:0 0 14px}.hd{display:flex;justify-content:space-between;align-items:center;margin:16px 16px 8px}.hd b{font-size:14px;color:#666}.hd a{font-size:13px;color:#2f6bff;text-decoration:none}")
          .append(".g{display:grid;grid-template-columns:repeat(4,1fr);gap:12px 8px;padding:0 12px}.g a{display:flex;flex-direction:column;align-items:center;text-decoration:none;color:#333;font-size:12px;overflow:hidden}.g a span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}")
          .append(".g a b{width:48px;height:48px;border-radius:14px;display:flex;align-items:center;justify-content:center;color:#fff;font-size:20px;margin-bottom:6px}.g a.add b{background:#fff;color:#2f6bff;border:1.5px dashed #9db6ff}")
          .append(".l a{display:flex;align-items:center;gap:12px;padding:9px 16px;background:#fff;border-bottom:1px solid #eee;color:#222;text-decoration:none}")
          .append(".l a i{flex:none;width:32px;height:32px;border-radius:50%;color:#fff;font-style:normal;font-weight:600;font-size:14px;display:flex;align-items:center;justify-content:center}")
          .append(".l a span{flex:1;min-width:0;display:flex;flex-direction:column}.l a span b{font-weight:400;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.l a span small{color:#888;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}")
          .append(".tip{margin:22px 16px;padding:12px;border-radius:10px;background:#eaf1ff;color:#345;font-size:13px;line-height:1.7}</style></head><body>")
          .append("<h1>DM 浏览器</h1><p class='s'>点下载链接直接用 DM 下载 · 自动检测网页视频</p>")
          .append("<div class='hd'><b>常用网站</b><a href='dmact:editSites'>编辑</a></div><div class='g'>");
        List<Map<String, Object>> st = sites();
        for (int i = 0; i < st.size(); i++) {
            String n = String.valueOf(st.get(i).get("title"));
            int color = SITE_COLORS[Math.abs(n.hashCode()) % SITE_COLORS.length];
            for (int k = 0; k < DEFAULT_SITES.length; k++) if (DEFAULT_SITES[k][0].equals(n)) color = SITE_COLORS[k];
            sb.append("<a href='").append(esc(String.valueOf(st.get(i).get("url")))).append("' oncontextmenu='location.href=\"dmact:editSite/").append(i).append("\";return false'><b style='background:#")
              .append(String.format(Locale.ROOT, "%06X", color & 0xFFFFFF)).append("'>").append(esc(n.isEmpty() ? "?" : n.substring(0, 1))).append("</b><span>").append(esc(n)).append("</span></a>");
        }
        sb.append("<a href='dmact:addSite' class='add'><b>＋</b><span>添加</span></a></div>");
        List<Map<String, Object>> bm = loadList("bookmarks");
        if (!bm.isEmpty()) {
            sb.append("<div class='hd'><b>书签</b><a href='dmact:editBookmarks'>管理</a></div><div class='l'>");
            // 和书签窗口一样：首字圆标、名字、网址
            int[] colors = {0x3D7EFB, 0x2F9E7E, 0xE07A2E, 0x8B5CF6, 0xE5484D, 0x0EA5B7, 0xB7791F, 0x64748B};
            for (Map<String, Object> m : bm) {
                String u = String.valueOf(m.get("url")), name = String.valueOf(m.get("title")), host = hostOf(u).replaceFirst("^www\\.", "");
                String src = name.trim().isEmpty() || name.equals(u) ? host : name.trim();
                String letter = src.isEmpty() ? "?" : src.substring(0, src.offsetByCodePoints(0, 1)).toUpperCase(Locale.ROOT);
                sb.append("<a href='").append(esc(u)).append("'><i style='background:#").append(String.format("%06X", colors[Math.abs(hostOf(u).hashCode()) % colors.length])).append("'>")
                  .append(esc(letter)).append("</i><span><b>").append(esc(name.isEmpty() ? u : name)).append("</b><small>").append(esc(host.isEmpty() ? u : host)).append("</small></span></a>");
            }
            sb.append("</div>");
        }
        sb.append("<div class='tip'>小技巧：<br>· <b>长按</b>常用网站可以修改或删除；地址栏里的 <b>☆</b> 点一下加入书签<br>· 网页视频上<b>按住</b>倍速快进，<b>左右滑动</b>快进快退<br>· 底部<b>“视频”</b>显示检测到的视频，可下载或用 DM 播放器播放<br>· 地址栏右边的<b>数字</b>是窗口数，点它切换窗口<br>· 已开启<b>广告拦截</b>，右下角菜单里可以关闭，或设置某个网站不拦截</div></body></html>");
        t.url = HOME;
        t.title = "主页";
        synchronized (t.sniffed) { t.sniffed.clear(); }
        // 先记下“在主页”，地址栏也马上清掉上一个网站的网址
        t.atHome = true;
        t.url = HOME;
        t.title = "主页";
        if (t == cur) refreshBar();
        t.web.loadDataWithBaseURL(HOME, Tr.html(sb.toString()), "text/html", "utf-8", null);
        if (t == cur) refreshBar();
    }

    private static String esc(String s) {
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("'", "&#39;").replace("\"", "&quot;");
    }

    // ================= 其他 =================
    private void exitFull() {
        if (fullView == null) return;
        fullBox.removeView(fullView);
        fullBox.setVisibility(View.GONE);
        fullView = null;
        if (fullCallback != null) fullCallback.onCustomViewHidden();
        fullCallback = null;
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
    }

    private void hideKeyboard() {
        InputMethodManager im = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (im != null) im.hideSoftInputFromWindow(address.getWindowToken(), 0);
        address.clearFocus();
        if (cur != null) cur.web.requestFocus();
    }

    /** 全屏看网页视频时按 Home 键：变成小窗继续播放 */
    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (fullView != null && android.os.Build.VERSION.SDK_INT >= 26) {
            try {
                enterPictureInPictureMode(new android.app.PictureInPictureParams.Builder().setAspectRatio(new android.util.Rational(16, 9)).build());
            } catch (Exception ignored) { }
        }
    }

    private long lastBack;
    @Override
    public void onBackPressed() {
        if (fullView != null) { exitFull(); return; }
        if (switcher.getVisibility() == View.VISIBLE) { hideSwitcher(); return; }
        // 手机的返回键：按一次是网页后退；连着很快再按一次（1.5 秒内）就离开浏览器，回到上一个界面
        long now = System.currentTimeMillis();
        if (now - lastBack < 1500) { lastBack = 0; super.onBackPressed(); return; }
        lastBack = now;
        if (cur.web.canGoBack()) { cur.web.goBack(); Tr.toast(this, "已后退；再按一次返回键离开浏览器", Toast.LENGTH_SHORT).show(); return; }
        boolean atCustomHome = "custom".equals(prefs.getString("homeMode", "dm")) && cur.url != null && cur.url.equals(prefs.getString("homeUrl", ""));
        if (!isHome(cur.url) && !atCustomHome) { showHome(cur); return; }
        super.onBackPressed();
    }

    @Override
    protected void onPause() {
        super.onPause();
        boolean pip = android.os.Build.VERSION.SDK_INT >= 24 && isInPictureInPictureMode();
        if (cur != null && !pip) cur.web.onPause(); // 小窗播放时网页视频继续播
        saveTabs();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onResume() {
        super.onResume();
        UpdateGate.check(this); // 打开软件就检测版本（不管先打开哪个界面）
        for (Tab t : tabs) applyPrefs(t);
        if (cur != null) { cur.web.onResume(); refreshBar(); }
    }

    @Override
    protected void onDestroy() {
        for (Tab t : tabs) {
            ViewGroup p = (ViewGroup) t.web.getParent();
            if (p != null) p.removeView(t.web);
            t.web.destroy();
        }
        super.onDestroy();
    }
}
