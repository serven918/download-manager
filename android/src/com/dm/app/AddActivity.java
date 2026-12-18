package com.dm.app;

import com.dm.downloader.R;
import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;
import com.dm.core.FileDownloader;
import com.dm.core.TaskManager;
import com.dm.core.Util;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 新建下载任务（对话框样式）：＋按钮、浏览器“分享”、“用 DM 打开”、剪贴板提示都会打开它。 */
public final class AddActivity extends Activity {
    private TaskManager m;
    private EditText urls, name;
    private TextView probe, ext, source;
    private LinearLayout nameRow;
    private Spinner threads;
    /** 名字后面的“第N集 / 无”：名字是“小李-第1集”这样的才显示 */
    private Spinner epSpin;
    private String epSuffix = "";
    private boolean epInit;
    private boolean nameTouched;
    private String lockedExt = "";
    private String kind;
    private int seq;
    private boolean replacingUrl;
    private String pendingName;
    private String pageTitle;   // 从网页里找到视频时，用网页标题命名
    private boolean silent;
    private boolean submitted;
    private String audioUrl;           // 点了下载（日志用）
    private String closeWhy = "返回键或点了窗口外面";     // 静默下载：不显示这个窗口，读完文件信息直接开始下载
    private float dim = -1;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, String> headers = new LinkedHashMap<>();
    private static final String[] THREADS = {"1", "2", "4", "8", "16", "32"};

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        m = DmApp.get().manager();
        build();
        load(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        load(intent);
    }

    private void build() {
        ScrollView sv = new ScrollView(this);
        LinearLayout box = Ui.col(this);
        int p = Ui.dp(this, 20);
        box.setPadding(p, Ui.dp(this, 18), p, Ui.dp(this, 16));
        sv.addView(box);

        LinearLayout head = Ui.row(this);
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher);
        head.addView(logo, Ui.margins(Ui.lp(Ui.dp(this, 28), Ui.dp(this, 28)), this, 0, 0, 10, 0));
        head.addView(Ui.text(this, "新建下载任务", 18, Ui.TEXT, true), Ui.lp(0, -2, 1));
        source = Ui.text(this, "", 12, Ui.MUTED, false);
        head.addView(source);
        box.addView(head);

        box.addView(Ui.text(this, "下载链接（每行一个，可批量）", 12, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 0, 14, 0, 4));
        urls = new EditText(this);
        urls.setHint("https://example.com/file.zip");
        urls.setTextSize(14);
        urls.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        urls.setMinLines(2);
        urls.setMaxLines(5);
        urls.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int c, int d) { }
            public void onTextChanged(CharSequence s, int a, int c, int d) { }
            public void afterTextChanged(Editable e) { if (!replacingUrl) pageTitle = null; onUrlsChanged(); }
        });
        box.addView(urls);
        probe = Ui.text(this, "", 12, Ui.MUTED, false);
        box.addView(probe, Ui.margins(Ui.lp(-1, -2), this, 4, 2, 0, 0));

        nameRow = Ui.col(this);
        nameRow.addView(Ui.text(this, "文件名", 12, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 0, 12, 0, 4));
        LinearLayout nr = Ui.row(this);
        name = new EditText(this);
        name.setHint("自动识别");
        name.setSingleLine();
        name.setTextSize(15);
        name.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int c, int d) { }
            public void onTextChanged(CharSequence s, int a, int c, int d) { if (name.hasFocus()) nameTouched = true; }
            public void afterTextChanged(Editable e) { }
        });
        nr.addView(name, Ui.lp(0, -2, 1));
        ext = Ui.text(this, "", 15, Ui.MUTED, false);
        nr.addView(ext);
        // 第N集 / 无：选“无”就去掉名字后面的“-第1集”（记住上次选的）
        epSpin = new Spinner(this);
        ArrayAdapter<String> ea = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, new String[]{Tr.t("第N集"), Tr.t("无")});
        ea.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        epSpin.setAdapter(ea);
        epSpin.setVisibility(View.GONE);
        epSpin.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(android.widget.AdapterView<?> p, View v, int pos, long id) {
                if (epInit) { epInit = false; return; }
                applyEp(pos == 1);
                getSharedPreferences("browser", MODE_PRIVATE).edit().putString("epMode", pos == 1 ? "none" : "ep").apply();
            }
            @Override public void onNothingSelected(android.widget.AdapterView<?> p) { }
        });
        nr.addView(epSpin);
        nameRow.addView(nr);
        box.addView(nameRow);

        LinearLayout tr = Ui.row(this);
        tr.addView(Ui.text(this, "线程数", 14, Ui.TEXT, false), Ui.lp(0, -2, 1));
        threads = new Spinner(this);
        threads.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, THREADS));
        String def = String.valueOf(m.num("threads"));
        for (int i = 0; i < THREADS.length; i++) if (THREADS[i].equals(def)) threads.setSelection(i);
        tr.addView(threads);
        box.addView(tr, Ui.margins(Ui.lp(-1, -2), this, 0, 12, 0, 0));
        box.addView(Ui.text(this, "保存到：手机存储 / Download / DM", 12, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 0, 6, 0, 0));

        LinearLayout btns = Ui.row(this);
        btns.setGravity(android.view.Gravity.END);
        Button cancel = Ui.button(this, "取消", false);
        cancel.setOnClickListener(v -> { closeWhy = "点了取消"; finish(); });
        Button later = Ui.button(this, "稍后下载", false);
        later.setOnClickListener(v -> submit(false));
        Button now = Ui.button(this, "开始下载", true);
        now.setOnClickListener(v -> submit(true));
        btns.addView(cancel, Ui.margins(Ui.lp(-2, -2), this, 0, 0, 8, 0));
        btns.addView(later, Ui.margins(Ui.lp(-2, -2), this, 0, 0, 8, 0));
        btns.addView(now);
        box.addView(btns, Ui.margins(Ui.lp(-1, -2), this, 0, 18, 0, 0));
        setContentView(sv);
    }

    private void load(Intent intent) {
        List<String> list = new ArrayList<>();
        String src = intent.getStringExtra("source");
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) {
            list.add(intent.getData().toString());
            if (src == null) src = "open";
        } else {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            list.addAll(Util.findUrls(text));
            if (src == null && Intent.ACTION_SEND.equals(intent.getAction())) src = "share";
        }
        // DM 浏览器交过来的：网站 Cookie、来源页、浏览器标识（需要登录的下载也能下）、建议的文件名
        Bundle hb = intent.getBundleExtra("headers");
        if (hb != null) { headers.clear(); for (String k : hb.keySet()) if (hb.getString(k) != null) headers.put(k, hb.getString(k)); }
        audioUrl = intent.getStringExtra("audioUrl"); // 画面和声音分开的视频：下完画面把声音合进去
        String fname = intent.getStringExtra("filename");
        if (fname != null && list.size() == 1 && !fname.trim().isEmpty()) {
            String cleaned = Util.sanitize(fname.trim());
            String subj = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            if (subj != null && !subj.trim().isEmpty() && PlayerActivity.isMedia(cleaned)) cleaned = Util.sanitize(com.dm.core.TitleClean.clean(subj.trim())) + "." + Util.extOf(cleaned);
            pendingName = cleaned;
        }
        String cur = urls.getText().toString().trim();
        if (!cur.isEmpty() && !list.isEmpty()) {
            for (String u : list) if (!cur.contains(u)) cur += "\n" + u;
            urls.setText(cur);
        } else {
            urls.setText(android.text.TextUtils.join("\n", list));
            // 分享时附带的标题（例如网页标题）作为文件名
            if (list.size() == 1 && subject != null && !subject.trim().isEmpty() && Util.isMediaExt(Util.extOf(Util.nameFromUrl(list.get(0)) == null ? "" : Util.nameFromUrl(list.get(0))))) {
                setName(Util.sanitize(com.dm.core.TitleClean.clean(subject.trim())) + "." + Util.extOf(Util.nameFromUrl(list.get(0))));
                nameTouched = true;
            }
        }
        if (pendingName != null) { setName(pendingName); nameTouched = true; pendingName = null; }
        source.setText("browser".equals(src) ? "来自 DM 浏览器" : "update".equals(src) ? "DM 新版本安装包，下载完成后点它安装" : "share".equals(src) ? "来自分享" : "clipboard".equals(src) ? "来自剪贴板" : "open".equals(src) ? "来自其他 App" : "");
        if (list.isEmpty()) urls.requestFocus();
        // 静默下载（下载页上的开关）：有链接就不显示窗口，直接下载；DM 自己的更新包照常显示
        // 浏览器里下载单个视频、音频：开着静默下载也显示窗口，让你确认名字（普通文件、一次好几个的照样直接下载）
        boolean askName = intent.getBooleanExtra("askName", false) && list.size() == 1;
        silent = m.flag("silentDownload") && !list.isEmpty() && !"update".equals(src) && !askName;
        if (silent) hideSelf(); else showSelf();
        // 浏览器交过来的：点到窗口外面不关掉（以前点外面会悄悄关掉，像是没反应）
        setFinishOnTouchOutside(!"browser".equals(src));
        com.dm.core.DmLog.w("新建下载窗口：" + (src == null ? "手动" : src) + "，" + list.size() + " 个链接" + (askName ? "，确认名字" : "") + (silent ? "，静默下载" : ""));
        onUrlsChanged();
        if (silent && parse().size() > 1) submit(true);
    }

    private void hideSelf() {
        android.view.Window w = getWindow();
        if (dim < 0) dim = w.getAttributes().dimAmount;
        w.setDimAmount(0f);
        w.getDecorView().setAlpha(0f);
        w.addFlags(android.view.WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE | android.view.WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE);
    }

    private void showSelf() {
        if (dim < 0) return; // 没隐藏过
        android.view.Window w = getWindow();
        w.setDimAmount(dim);
        w.getDecorView().setAlpha(1f);
        w.clearFlags(android.view.WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE | android.view.WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE);
    }

    /** 输入框里是哪家网盘的分享链接（只有一个链接时） */
    private static String cloudName(String text) {
        String[] p = text.trim().split("\\s+");
        return p.length == 1 ? com.dm.core.CloudLinks.name(Util.normalizeUrl(p[0])) : null;
    }

    private List<String> parse() {
        List<String> out = new ArrayList<>();
        // 没写 http:// 的地址（例如 github.com/xxx/file.zip）自动补上 https://
        for (String s : urls.getText().toString().split("\\s+")) {
            String u = Util.normalizeUrl(s);
            if (u == null) continue;
            // Google Drive / OneDrive / Dropbox 的公开分享链接：换成官方的直接下载地址
            String d = com.dm.core.CloudLinks.direct(u);
            if (d != null) u = d;
            if (!out.contains(u)) out.add(u);
        }
        return out;
    }

    /** 扩展名默认锁定：只能改前面的文件名 */
    private void setName(String full) {
        if (m.flag("allowExtChange")) {
            lockedExt = "";
            name.setText(full);
        } else {
            String e = Util.extOf(full);
            lockedExt = e.isEmpty() ? "" : "." + e;
            name.setText(e.isEmpty() ? full : full.substring(0, full.length() - lockedExt.length()));
        }
        ext.setText(lockedExt);
        ext.setVisibility(lockedExt.isEmpty() ? View.GONE : View.VISIBLE);
        // 名字是“小李-第1集”这样的：显示“第N集 / 无”，按上次选的
        java.util.regex.Matcher em = java.util.regex.Pattern.compile("^(.+?)(-第\\d+集)$").matcher(name.getText().toString());
        if (em.matches()) {
            epSuffix = em.group(2);
            boolean none = "none".equals(getSharedPreferences("browser", MODE_PRIVATE).getString("epMode", "ep"));
            epInit = epSpin.getSelectedItemPosition() != (none ? 1 : 0);
            epSpin.setSelection(none ? 1 : 0);
            epSpin.setVisibility(View.VISIBLE);
            if (none) applyEp(true);
        } else {
            epSuffix = "";
            epSpin.setVisibility(View.GONE);
        }
    }

    /** 选“无”：去掉名字后面的“-第1集”；选“第N集”：加回去 */
    private void applyEp(boolean none) {
        if (epSuffix.isEmpty()) return;
        String n = name.getText().toString();
        if (none && n.endsWith(epSuffix)) name.setText(n.substring(0, n.length() - epSuffix.length()));
        else if (!none && !n.endsWith(epSuffix)) name.setText(n + epSuffix);
        nameTouched = true;
    }

    private void onUrlsChanged() {
        final List<String> list = parse();
        nameRow.setVisibility(list.size() > 1 ? View.GONE : View.VISIBLE);
        final int my = ++seq;
        if (list.size() != 1) {
            probe.setTextColor(Ui.MUTED);
            probe.setText(list.size() > 1 ? "共 " + list.size() + " 个链接，文件名自动识别" : "");
            return;
        }
        probe.setTextColor(Ui.MUTED);
        probe.setText("正在获取文件信息…");
        final String u = list.get(0);
        final String cloud = cloudName(urls.getText().toString());
        new Thread(() -> {
            String msg;
            int color;
            String suggested = null;
            String k = null;
            String foundVideo = null, foundTitle = null;
            try {
                if (u.matches("(?i).*\\.m3u8([?#].*)?$")) {
                    k = "hls";
                    msg = "m3u8 视频流：下载全部分片后自动合并为一个视频文件";
                    String n = Util.nameFromUrl(u);
                    suggested = (n == null ? "video" : n.replaceAll("(?i)\\.m3u8$", "")) + ".ts";
                    color = Ui.OK;
                } else {
                    Object[] info = FileDownloader.probe(u, headers);
                    if (String.valueOf(info[4]).toLowerCase().contains("mpegurl")) {
                        k = "hls";
                        msg = "m3u8 视频流：下载全部分片后自动合并为一个视频文件";
                        suggested = String.valueOf(info[2]).replaceAll("(?i)\\.(m3u8|m3u)$", "") + ".ts";
                    } else if (String.valueOf(info[4]).toLowerCase().contains("text/html")) {
                        // 这是一个网页（不是文件）：在网页里找视频地址
                        com.dm.core.PageScan.Result r = null;
                        try { r = com.dm.core.PageScan.scan(u, headers); } catch (Exception ignored) { }
                        if (r != null && !r.videos.isEmpty()) {
                            foundVideo = r.videos.get(0);
                            foundTitle = com.dm.core.PageScan.episodeTitle(com.dm.core.TitleClean.clean(r.title), u);
                            msg = "这是一个网页，已从网页里找到视频" + (r.videos.size() > 1 ? "（共 " + r.videos.size() + " 个，用第一个）" : "") + "，正在获取视频信息…";
                        } else {
                            msg = "这是一个网页，不是视频文件，网页里也没找到视频地址（会保存为 .html 网页）。\n可以在浏览器里播放视频后，长按视频复制视频地址再试。";
                            suggested = (String) info[2];
                            color = Ui.ERR;
                            final String fm0 = msg, fs0 = suggested;
                            main.post(() -> {
                                if (my != seq) return;
                                probe.setText(fm0);
                                probe.setTextColor(Ui.ERR);
                                kind = null;
                                if (!nameTouched) setName(fs0);
                                // 静默下载也要问一下：这是网页不是视频
                                if (silent) { silent = false; showSelf(); }
                            });
                            return;
                        }
                    } else {
                        long size = (Long) info[0];
                        msg = info[2] + " · " + Util.fmtBytes(size) + " · " + ((Boolean) info[1] ? "支持多线程与断点续传" : "不支持断点续传（将单线程下载）");
                        suggested = (String) info[2];
                    }
                    color = Ui.OK;
                }
            } catch (Exception e) {
                msg = "无法获取文件信息：" + com.dm.core.Http.friendly(e) + "（仍可尝试下载）";
                color = Ui.ERR;
            }
            if (cloud != null) msg = cloud + " 分享链接，已换成下载地址 · " + msg;
            final String fm = msg, fk = k, fv = foundVideo, ft = foundTitle;
            String fs1 = suggested;
            if (fs1 != null && pageTitle != null && !pageTitle.isEmpty()) {
                String e = Util.extOf(fs1);
                fs1 = pageTitle + (e.isEmpty() ? ".mp4" : "." + e);
            }
            final String fs = fs1;
            final int fc = color;
            main.post(() -> {
                if (my != seq) return;
                if (fv != null) {
                    // 换成网页里找到的视频地址，重新获取信息；文件名用网页标题
                    probe.setText(fm);
                    probe.setTextColor(Ui.OK);
                    replacingUrl = true;
                    pageTitle = ft;
                    urls.setText(fv);
                    replacingUrl = false;
                    return;
                }
                probe.setText(fm);
                probe.setTextColor(fc);
                kind = fk;
                if (fs != null && !nameTouched) setName(fs);
                else if (fs != null && lockedExt.isEmpty() && !m.flag("allowExtChange")) {
                    String e = Util.extOf(fs);
                    if (!e.isEmpty()) { lockedExt = "." + e; ext.setText(lockedExt); ext.setVisibility(View.VISIBLE); }
                }
                if (silent) submit(true);
            });
        }).start();
    }

    private void submit(boolean start) {
        submitted = true;
        List<String> list = parse();
        if (list.isEmpty()) {
            probe.setTextColor(Ui.ERR);
            probe.setText("请输入下载地址，例如 github.com/xxx/file.zip 或 https://…");
            return;
        }
        String base = name.getText().toString().trim();
        String filename = list.size() == 1 && nameTouched && !base.isEmpty() ? base + lockedExt : null;
        int th = Integer.parseInt(THREADS[threads.getSelectedItemPosition()]);
        try {
            for (String u : list) m.add(u, filename, null, th, headers, list.size() == 1 ? kind : null, start, list.size() == 1 ? audioUrl : null);
        } catch (Exception e) {
            Tr.toast(this, e.getMessage(), Toast.LENGTH_LONG).show();
            if (silent) { silent = false; showSelf(); }
            return;
        }
        DmApp.get().ensureService();
        if (silent) { String nm = filename != null ? filename : (name.getText().toString().trim() + lockedExt); Toast.makeText(this, Tr.t("已开始下载") + "：" + nm, Toast.LENGTH_SHORT).show(); }
        else Tr.toast(this, start ? "已开始下载" : "已加入列表", Toast.LENGTH_SHORT).show();
        finish();
    }

    @Override
    protected void onDestroy() {
        if (!submitted) com.dm.core.DmLog.w("新建下载窗口关掉了，没有下载（" + closeWhy + "）");
        super.onDestroy();
    }
}
