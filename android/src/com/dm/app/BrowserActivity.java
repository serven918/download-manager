package com.dm.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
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
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import com.dm.downloader.R;
import com.dm.core.Json;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * DM 浏览器：能浏览网页、看视频，点下载链接直接交给 DM。
 * - 自动嗅探网页里的视频 / 音频（m3u8、mp4 等），底部“视频”按钮显示数量，可下载或用 DM 播放器播放
 * - 网页里的视频：按住视频倍速快进，左右滑动快进快退；“倍速”菜单可设置网页视频的播放速度
 * - 书签、历史记录、复制链接、用其他浏览器打开
 */
public final class BrowserActivity extends Activity {
    private static final String HOME = "dm://home";
    private static final Pattern MEDIA = Pattern.compile("(?i)^[^?#]*\\.(m3u8|mp4|m4v|webm|flv|mkv|mov|mp3|m4a|aac|flac|ogg)([?#].*)?$");
    private static final Pattern SKIP = Pattern.compile("(?i)^[^?#]*\\.(ts|m4s|key)([?#].*)?$");

    private final Handler h = new Handler(Looper.getMainLooper());
    private WebView web;
    private EditText address;
    private ProgressBar progress;
    private ImageButton back, fwd, reload;
    private TextView videoBtn, hint;
    private FrameLayout fullBox;
    private View fullView;
    private WebChromeClient.CustomViewCallback fullCallback;
    private SharedPreferences prefs;
    private float webSpeed = 1f;

    /** 嗅探到的音视频：地址 → 来源网页 */
    private final LinkedHashMap<String, String> sniffed = new LinkedHashMap<>();
    private String pageUrl = "";

    // 注入网页的脚本：网页视频按住倍速快进、左右滑动快进快退
    private static final String VIDEO_JS = "(function(){if(window.__dmv)return;window.__dmv=1;"
            + "function vAt(x,y){var vs=document.querySelectorAll('video');for(var i=0;i<vs.length;i++){var r=vs[i].getBoundingClientRect();if(r.width>40&&r.height>40&&x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom)return vs[i];}return null;}"
            + "function f(s){s=Math.max(0,Math.floor(s));var m=Math.floor(s/60),c=s%60;return (m<10?'0':'')+m+':'+(c<10?'0':'')+c;}"
            + "var v=null,sx=0,sy=0,st=0,mode=0,lp=false,base=1,tm=null,target=0;"
            + "document.addEventListener('touchstart',function(e){if(e.touches.length!==1){v=null;return;}var t=e.touches[0];v=vAt(t.clientX,t.clientY);if(!v)return;sx=t.clientX;sy=t.clientY;st=v.currentTime;mode=0;lp=false;clearTimeout(tm);"
            + "tm=setTimeout(function(){if(v&&!mode&&!v.paused){lp=true;base=v.playbackRate||1;v.playbackRate=Math.min(3,Math.max(2,base*2));DM.hint('\\u25b6\\u25b6  '+v.playbackRate+' \\u500d\\u901f\\u5feb\\u8fdb\\u4e2d');}},500);},{capture:true,passive:true});"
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
        String start = getIntent().getStringExtra("url");
        if (start == null && getIntent().getData() != null) start = getIntent().getData().toString();
        if (start != null) go(start); else showHome();
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void build() {
        FrameLayout root = new FrameLayout(this);
        LinearLayout page = Ui.col(this);
        page.setBackgroundColor(Color.WHITE);

        // 地址栏
        LinearLayout bar = Ui.row(this);
        bar.setPadding(Ui.dp(this, 8), Ui.dp(this, 6), Ui.dp(this, 4), Ui.dp(this, 6));
        bar.setBackgroundColor(0xFFF3F5F9);
        address = new EditText(this);
        address.setSingleLine();
        address.setTextSize(14);
        address.setHint("搜索或输入网址");
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setSelectAllOnFocus(true);
        address.setBackground(Ui.round(Color.WHITE, Ui.dp(this, 18)));
        address.setPadding(Ui.dp(this, 14), Ui.dp(this, 7), Ui.dp(this, 14), Ui.dp(this, 7));
        address.setOnEditorActionListener((v, id, e) -> {
            if (id == EditorInfo.IME_ACTION_GO || (e != null && e.getKeyCode() == KeyEvent.KEYCODE_ENTER)) {
                go(address.getText().toString());
                hideKeyboard();
                return true;
            }
            return false;
        });
        bar.addView(address, Ui.lp(0, Ui.dp(this, 38), 1));
        reload = icon(R.drawable.ic_nav_refresh, v -> { if (progress.getVisibility() == View.VISIBLE) web.stopLoading(); else web.reload(); });
        bar.addView(reload, Ui.lp(Ui.dp(this, 44), Ui.dp(this, 44)));
        page.addView(bar);

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        Ui.tintProgress(progress, Ui.ACCENT);
        page.addView(progress, Ui.lp(-1, Ui.dp(this, 3)));

        web = new WebView(this);
        page.addView(web, Ui.lp(-1, 0, 1));

        // 底部工具栏
        LinearLayout nav = Ui.row(this);
        nav.setGravity(Gravity.CENTER_VERTICAL);
        nav.setBackgroundColor(0xFFF8F9FB);
        back = icon(R.drawable.ic_nav_back, v -> { if (web.canGoBack()) web.goBack(); });
        fwd = icon(R.drawable.ic_nav_fwd, v -> { if (web.canGoForward()) web.goForward(); });
        ImageButton home = icon(R.drawable.ic_nav_home, v -> showHome());
        videoBtn = Ui.text(this, "视频", 13, Ui.ACCENT, true);
        videoBtn.setGravity(Gravity.CENTER);
        videoBtn.setCompoundDrawablesWithIntrinsicBounds(R.drawable.ic_nav_video, 0, 0, 0);
        videoBtn.setCompoundDrawablePadding(Ui.dp(this, 4));
        videoBtn.setOnClickListener(v -> showSniffed());
        ImageButton menu = icon(R.drawable.ic_nav_menu, this::showMenu);
        nav.addView(back, Ui.lp(0, Ui.dp(this, 48), 1));
        nav.addView(fwd, Ui.lp(0, Ui.dp(this, 48), 1));
        nav.addView(home, Ui.lp(0, Ui.dp(this, 48), 1));
        nav.addView(videoBtn, Ui.lp(0, Ui.dp(this, 48), 1.3f));
        nav.addView(menu, Ui.lp(0, Ui.dp(this, 48), 1));
        page.addView(Ui.divider(this));
        page.addView(nav);
        root.addView(page, new FrameLayout.LayoutParams(-1, -1));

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

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setSupportMultipleWindows(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setAllowFileAccess(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.addJavascriptInterface(new Bridge(), "DM");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return handleScheme(r.getUrl().toString());
            }

            @Override
            public void onPageStarted(WebView v, String url, Bitmap icon) {
                if (!url.equals(pageUrl) && !HOME.equals(url) && !url.startsWith("data:")) {
                    synchronized (sniffed) { sniffed.clear(); }
                    updateVideoBtn();
                }
                pageUrl = url;
                if (!url.startsWith("data:") && !url.startsWith("about:")) address.setText(url);
                progress.setVisibility(View.VISIBLE);
                reload.setImageResource(R.drawable.ic_nav_close);
                updateNav();
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                progress.setVisibility(View.GONE);
                reload.setImageResource(R.drawable.ic_nav_refresh);
                v.evaluateJavascript(VIDEO_JS, null);
                if (webSpeed != 1f) setWebSpeed(webSpeed);
                updateNav();
                if (url.startsWith("http")) addHistory(v.getTitle(), url);
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                if (u.startsWith("http") && MEDIA.matcher(u).matches() && !SKIP.matcher(u).matches()) {
                    String ref = r.getRequestHeaders() != null ? r.getRequestHeaders().get("Referer") : null;
                    synchronized (sniffed) { if (!sniffed.containsKey(u)) sniffed.put(u, ref != null ? ref : pageUrl); }
                    h.post(BrowserActivity.this::updateVideoBtn);
                }
                return null;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView v, int p) { progress.setProgress(p); }

            @Override
            public void onShowCustomView(View view, CustomViewCallback cb) {
                // 网页视频全屏：横屏、隐藏状态栏，手势仍然可用
                fullView = view;
                fullCallback = cb;
                fullBox.addView(view, new FrameLayout.LayoutParams(-1, -1));
                fullBox.setVisibility(View.VISIBLE);
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            }

            @Override
            public void onHideCustomView() { exitFull(); }
        });
        // 点下载链接：交给 DM（带上网站的 Cookie、来源页、浏览器标识）
        web.setDownloadListener((url, ua, disposition, mime, length) -> {
            String name = URLUtil.guessFileName(url, disposition, mime);
            sendToDm(url, name, pageUrl);
        });
        // 长按链接 / 图片
        web.setOnLongClickListener(v -> {
            WebView.HitTestResult r = web.getHitTestResult();
            String u = r.getExtra();
            if (u == null || !u.startsWith("http")) return false;
            int t = r.getType();
            if (t != WebView.HitTestResult.SRC_ANCHOR_TYPE && t != WebView.HitTestResult.IMAGE_TYPE && t != WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE) return false;
            String[] items = {"用 DM 下载", "在当前页打开", "复制链接地址"};
            new AlertDialog.Builder(this).setTitle(u).setItems(items, (d, w) -> {
                if (w == 0) sendToDm(u, null, pageUrl);
                else if (w == 1) web.loadUrl(u);
                else Actions.copy(this, u, "链接已复制");
            }).show();
            return true;
        });
        updateVideoBtn();
    }

    private ImageButton icon(int res, View.OnClickListener l) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(res);
        b.setBackground(Ui.ripple(this));
        b.setOnClickListener(l);
        return b;
    }

    /** 网页里的脚本通过它显示提示（只能显示文字） */
    private final class Bridge {
        @JavascriptInterface
        public void hint(String text) {
            h.post(() -> {
                if (text == null || text.isEmpty()) hint.setVisibility(View.GONE);
                else { hint.setText(text); hint.setVisibility(View.VISIBLE); }
            });
        }
    }

    // ---------- 打开网址 ----------
    private void go(String input) {
        String t = input == null ? "" : input.trim();
        if (t.isEmpty()) return;
        String url;
        if (t.matches("(?i)^https?://.*")) url = t;
        else if (t.matches("(?i)^[\\w-]+(\\.[\\w-]+)+(:\\d+)?(/.*)?$") && !t.contains(" ")) url = "https://" + t;
        else url = "https://www.baidu.com/s?wd=" + Uri.encode(t);
        web.loadUrl(url);
    }

    /** 非 http 链接（打开某个 App 的链接）：问一下再打开，不让网页偷偷跳走 */
    private boolean handleScheme(String url) {
        if (url.startsWith("http://") || url.startsWith("https://")) return false;
        if (url.startsWith("intent:")) {
            try {
                Intent i = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                String fb = i.getStringExtra("browser_fallback_url");
                if (fb != null && fb.startsWith("http")) { web.loadUrl(fb); return true; }
            } catch (Exception ignored) { }
            return true;
        }
        if (url.startsWith("dm:") || url.startsWith("about:") || url.startsWith("data:") || url.startsWith("javascript:")) return true;
        new AlertDialog.Builder(this).setMessage("这个网页想打开其他应用，要打开吗？\n" + url)
                .setNegativeButton("不打开", null)
                .setPositiveButton("打开", (d, w) -> {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
                    catch (Exception e) { Toast.makeText(this, "手机上没有能打开它的应用", Toast.LENGTH_SHORT).show(); }
                }).show();
        return true;
    }

    // ---------- 交给 DM ----------
    private Map<String, String> headersFor(String url, String referer) {
        Map<String, String> m = new HashMap<>();
        String c = CookieManager.getInstance().getCookie(url);
        if (c != null && !c.isEmpty()) m.put("Cookie", c);
        if (referer != null && referer.startsWith("http")) m.put("Referer", referer);
        m.put("User-Agent", web.getSettings().getUserAgentString());
        return m;
    }

    private void sendToDm(String url, String filename, String referer) {
        Map<String, String> hd = headersFor(url, referer);
        Bundle hb = new Bundle();
        for (Map.Entry<String, String> e : hd.entrySet()) hb.putString(e.getKey(), e.getValue());
        Intent i = new Intent(this, AddActivity.class)
                .putExtra(Intent.EXTRA_TEXT, url)
                .putExtra("source", "browser")
                .putExtra("headers", hb);
        if (filename != null) i.putExtra("filename", filename);
        String title = web.getTitle();
        if (title != null && !title.isEmpty() && PlayerActivity.isMedia(filename != null ? filename : url.replaceAll("[?#].*$", ""))) i.putExtra(Intent.EXTRA_SUBJECT, cleanTitle(title));
        startActivity(i);
    }

    static String cleanTitle(String t) {
        String s = t.replaceAll("\\s+", " ").trim();
        for (String sep : new String[]{" - ", " | ", "_", " – ", "｜"}) {
            int i = s.lastIndexOf(sep);
            if (i >= 2) { s = s.substring(0, i).trim(); break; }
        }
        return s;
    }

    // ---------- 嗅探到的视频 ----------
    private void updateVideoBtn() {
        int n;
        synchronized (sniffed) { n = sniffed.size(); }
        videoBtn.setText(n > 0 ? "视频 " + n : "视频");
        videoBtn.setTextColor(n > 0 ? Ui.ACCENT : Ui.MUTED);
    }

    private void showSniffed() {
        final List<Map.Entry<String, String>> list;
        synchronized (sniffed) { list = new ArrayList<>(sniffed.entrySet()); }
        if (list.isEmpty()) {
            new AlertDialog.Builder(this).setTitle("还没有检测到视频")
                    .setMessage("打开有视频的网页，点播放后，DM 会自动检测到视频地址，这里会显示数量。\n\n检测到后可以用 DM 下载，或用 DM 播放器播放（支持倍速、按住快进、滑动快进）。")
                    .setPositiveButton("知道了", null).show();
            return;
        }
        String[] items = new String[list.size()];
        for (int i = 0; i < items.length; i++) {
            String u = list.get(i).getKey();
            String path = u.replaceAll("[?#].*$", "");
            String ext = path.substring(path.lastIndexOf('.') + 1).toUpperCase(Locale.ROOT);
            String name = com.dm.core.Util.nameFromUrl(u);
            items[i] = "[" + ("M3U8".equals(ext) ? "视频流" : ext) + "]  " + (name == null ? u : name);
        }
        new AlertDialog.Builder(this).setTitle("本页检测到 " + items.length + " 个视频 / 音频")
                .setItems(items, (d, w) -> mediaActions(list.get(w).getKey(), list.get(w).getValue()))
                .setNegativeButton("关闭", null).show();
    }

    private void mediaActions(String url, String referer) {
        String title = web.getTitle() != null ? cleanTitle(web.getTitle()) : null;
        String[] items = {"用 DM 下载", "用 DM 播放器播放（倍速、按住快进）", "复制视频地址"};
        new AlertDialog.Builder(this).setTitle(title != null ? title : url).setItems(items, (d, w) -> {
            if (w == 0) {
                String path = url.replaceAll("[?#].*$", "");
                String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
                String name = title != null && !title.isEmpty() ? title + "." + ("m3u8".equals(ext) ? "ts" : ext) : null;
                sendToDm(url, name, referer);
            } else if (w == 1) {
                PlayerActivity.playUrl(this, url, title, headersFor(url, referer));
            } else {
                Actions.copy(this, url, "视频地址已复制");
            }
        }).show();
    }

    // ---------- 网页视频倍速 ----------
    private void setWebSpeed(float s) {
        webSpeed = s;
        web.evaluateJavascript("window.__dmRate=" + s + ";document.querySelectorAll('video,audio').forEach(function(v){v.playbackRate=" + s + ";});", null);
    }

    private void chooseWebSpeed() {
        final float[] sp = {0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f, 3f};
        String[] names = new String[sp.length];
        int cur = 2;
        for (int i = 0; i < sp.length; i++) { names[i] = (sp[i] == (int) sp[i] ? String.valueOf((int) sp[i]) : String.valueOf(sp[i])) + " 倍"; if (sp[i] == webSpeed) cur = i; }
        new AlertDialog.Builder(this).setTitle("网页视频播放速度").setSingleChoiceItems(names, cur, (d, w) -> {
            setWebSpeed(sp[w]);
            Toast.makeText(this, "网页视频：" + names[w] + "速", Toast.LENGTH_SHORT).show();
            d.dismiss();
        }).show();
    }

    // ---------- 菜单：书签、历史、复制链接… ----------
    private void showMenu(View anchor) {
        boolean isPage = web.getUrl() != null && web.getUrl().startsWith("http");
        List<String> items = new ArrayList<>();
        List<Runnable> acts = new ArrayList<>();
        items.add("网页视频倍速播放…"); acts.add(this::chooseWebSpeed);
        if (isPage) { items.add(isBookmarked(web.getUrl()) ? "取消书签" : "加入书签"); acts.add(this::toggleBookmark); }
        items.add("书签"); acts.add(this::showBookmarks);
        items.add("历史记录"); acts.add(this::showHistory);
        if (isPage) {
            items.add("复制网址"); acts.add(() -> Actions.copy(this, web.getUrl(), "网址已复制"));
            items.add("用 DM 下载本页（找网页里的视频）"); acts.add(() -> sendToDm(web.getUrl(), null, null));
            items.add("用其他浏览器打开"); acts.add(() -> {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(web.getUrl()))); } catch (Exception ignored) { }
            });
        }
        items.add("清除浏览数据（Cookie、缓存、历史）"); acts.add(this::clearData);
        items.add("返回 DM 下载列表"); acts.add(() -> startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)));
        new AlertDialog.Builder(this).setItems(items.toArray(new String[0]), (d, w) -> acts.get(w).run()).show();
    }

    private List<Map<String, Object>> loadList(String key) {
        Object o = Json.parse(prefs.getString(key, "[]"));
        List<Map<String, Object>> out = new ArrayList<>();
        if (o instanceof List) for (Object x : (List<?>) o) if (x instanceof Map) {
            @SuppressWarnings("unchecked") Map<String, Object> m = (Map<String, Object>) x;
            out.add(m);
        }
        return out;
    }

    private void saveList(String key, List<Map<String, Object>> list) { prefs.edit().putString(key, Json.write(list)).apply(); }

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

    private void toggleBookmark() {
        String url = web.getUrl();
        List<Map<String, Object>> l = loadList("bookmarks");
        boolean removed = false;
        for (int i = l.size() - 1; i >= 0; i--) if (url.equals(l.get(i).get("url"))) { l.remove(i); removed = true; }
        if (!removed) l.add(0, item(cleanTitle(String.valueOf(web.getTitle())), url));
        saveList("bookmarks", l);
        Toast.makeText(this, removed ? "已取消书签" : "已加入书签（主页上也能看到）", Toast.LENGTH_SHORT).show();
    }

    private void showList(String key, String title) {
        List<Map<String, Object>> l = loadList(key);
        if (l.isEmpty()) { Toast.makeText(this, "还没有" + title, Toast.LENGTH_SHORT).show(); return; }
        String[] names = new String[l.size()];
        for (int i = 0; i < names.length; i++) names[i] = String.valueOf(l.get(i).get("title"));
        AlertDialog.Builder b = new AlertDialog.Builder(this).setTitle(title)
                .setItems(names, (d, w) -> web.loadUrl(String.valueOf(l.get(w).get("url"))))
                .setNegativeButton("关闭", null);
        b.setNeutralButton("history".equals(key) ? "清空历史" : "清空书签", (d, w) -> { saveList(key, new ArrayList<>()); if (HOME.equals(pageUrl)) showHome(); });
        b.show();
    }

    private void showBookmarks() { showList("bookmarks", "书签"); }

    private void showHistory() { showList("history", "历史记录"); }

    private void clearData() {
        new AlertDialog.Builder(this).setMessage("清除浏览器的 Cookie（网站登录会退出）、缓存和历史记录？书签会保留。")
                .setNegativeButton("取消", null)
                .setPositiveButton("清除", (d, w) -> {
                    CookieManager.getInstance().removeAllCookies(null);
                    web.clearCache(true);
                    web.clearHistory();
                    saveList("history", new ArrayList<>());
                    Toast.makeText(this, "已清除", Toast.LENGTH_SHORT).show();
                }).show();
    }

    // ---------- 主页 ----------
    private void showHome() {
        StringBuilder sb = new StringBuilder();
        sb.append("<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>")
          .append("<style>body{margin:0;font:15px system-ui,sans-serif;background:#f6f7fb;color:#222}h1{font-size:22px;text-align:center;margin:34px 0 4px;color:#2f6bff}")
          .append("p.s{text-align:center;color:#888;font-size:12px;margin:0 0 20px}.g{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;padding:0 16px}")
          .append(".g a{display:flex;flex-direction:column;align-items:center;text-decoration:none;color:#333;font-size:12px}.g a b{width:48px;height:48px;border-radius:14px;display:flex;align-items:center;justify-content:center;color:#fff;font-size:20px;margin-bottom:6px}")
          .append("h2{font-size:14px;color:#666;margin:24px 16px 8px}.l a{display:block;padding:10px 16px;background:#fff;border-bottom:1px solid #eee;color:#222;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}")
          .append(".tip{margin:24px 16px;padding:12px;border-radius:10px;background:#eaf1ff;color:#345;font-size:13px;line-height:1.7}</style></head><body>")
          .append("<h1>DM 浏览器</h1><p class='s'>点下载链接直接用 DM 下载 · 自动检测网页视频</p><div class='g'>");
        String[][] sites = {
                {"百度", "https://www.baidu.com", "#2f6bff"}, {"哔哩哔哩", "https://m.bilibili.com", "#fb7299"},
                {"抖音", "https://www.douyin.com", "#111111"}, {"西瓜视频", "https://www.ixigua.com", "#f04142"},
                {"腾讯视频", "https://m.v.qq.com", "#ff6a00"}, {"爱奇艺", "https://m.iqiyi.com", "#00be06"},
                {"优酷", "https://www.youku.com", "#1f8dff"}, {"必应", "https://cn.bing.com", "#008373"}};
        for (String[] s : sites) sb.append("<a href='").append(s[1]).append("'><b style='background:").append(s[2]).append("'>").append(s[0].charAt(0)).append("</b>").append(s[0]).append("</a>");
        sb.append("</div>");
        List<Map<String, Object>> bm = loadList("bookmarks");
        if (!bm.isEmpty()) {
            sb.append("<h2>书签</h2><div class='l'>");
            for (Map<String, Object> m : bm) sb.append("<a href='").append(esc(String.valueOf(m.get("url")))).append("'>").append(esc(String.valueOf(m.get("title")))).append("</a>");
            sb.append("</div>");
        }
        sb.append("<div class='tip'>小技巧：<br>· 网页视频上<b>按住</b>可以倍速快进，<b>左右滑动</b>快进快退<br>· 底部<b>“视频”</b>按钮显示检测到的视频，可以下载或用 DM 播放器播放<br>· 右下角菜单里可以设置网页视频<b>倍速</b>、加书签</div></body></html>");
        pageUrl = HOME;
        address.setText("");
        web.loadDataWithBaseURL(HOME, sb.toString(), "text/html", "utf-8", null);
        synchronized (sniffed) { sniffed.clear(); }
        updateVideoBtn();
    }

    private static String esc(String s) {
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("'", "&#39;").replace("\"", "&quot;");
    }

    // ---------- 其他 ----------
    private void updateNav() {
        back.setAlpha(web.canGoBack() ? 1f : 0.35f);
        fwd.setAlpha(web.canGoForward() ? 1f : 0.35f);
    }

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
        web.requestFocus();
    }

    @Override
    public void onBackPressed() {
        if (fullView != null) { exitFull(); return; }
        if (web.canGoBack()) { web.goBack(); return; }
        if (!HOME.equals(pageUrl)) { showHome(); return; }
        super.onBackPressed();
    }

    @Override protected void onPause() { super.onPause(); web.onPause(); CookieManager.getInstance().flush(); }

    @Override protected void onResume() { super.onResume(); web.onResume(); }

    @Override
    protected void onDestroy() {
        ViewGroup p = (ViewGroup) web.getParent();
        if (p != null) p.removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
