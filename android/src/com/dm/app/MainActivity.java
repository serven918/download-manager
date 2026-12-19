package com.dm.app;

import com.dm.downloader.R;
import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.PopupMenu;
import android.widget.ProgressBar;
import android.widget.TextView;
import com.dm.core.Task;
import com.dm.core.TaskManager;
import com.dm.core.Util;
import java.util.ArrayList;
import java.util.List;

/** 主界面：任务列表。点一下：打开 / 暂停 / 开始；长按或点右边按钮：更多操作。 */
public final class MainActivity extends Activity implements TaskManager.Listener {
    static String ignoreClip = "";
    private static String lastOfferedClip = "";
    private TaskManager m;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<Task> shown = new ArrayList<>();
    private String filter = "all";
    private Adapter adapter;
    private TextView subtitle, empty;
    private android.widget.Switch silentSw;
    private final List<TextView> tabs = new ArrayList<>();
    private boolean pending;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        m = DmApp.get().manager();
        build();
        askPermissions();
        showNews();
    }

    private void build() {
        FrameLayout root = new FrameLayout(this);
        LinearLayout page = Ui.col(this);
        Ui.pageBg(page);
        root.addView(page, new FrameLayout.LayoutParams(-1, -1));

        // 顶栏
        LinearLayout bar = Ui.topBar(this, "");
        bar.removeAllViews();
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher);
        logo.setTag("keep"); // 清新风格下也保持彩色
        bar.addView(logo, Ui.margins(Ui.lp(Ui.dp(this, 32), Ui.dp(this, 32)), this, 0, 0, 10, 0));
        LinearLayout titles = Ui.col(this);
        titles.addView(Ui.text(this, "DM", 20, Color.WHITE, true));
        subtitle = Ui.text(this, "Download Manager", 12, 0xCCFFFFFF, false);
        titles.addView(subtitle);
        bar.addView(titles, Ui.lp(0, -2, 1));
        // 我的软件：介绍 DM 安卓版、电脑版、DM-player，点了打开下载页
        ImageButton apps = new ImageButton(this);
        apps.setImageResource(R.drawable.ic_apps);
        apps.setBackground(null);
        apps.setContentDescription("我的软件");
        apps.setOnClickListener(v -> showApps());
        bar.addView(apps, Ui.lp(Ui.dp(this, 44), Ui.dp(this, 48)));
        ImageButton about = new ImageButton(this);
        about.setImageResource(R.drawable.ic_info);
        about.setBackground(null);
        about.setContentDescription("关于 DM");
        about.setOnClickListener(v -> startActivity(new Intent(this, AboutActivity.class)));
        bar.addView(about, Ui.lp(Ui.dp(this, 44), Ui.dp(this, 48)));
        ImageButton more = new ImageButton(this);
        more.setImageResource(R.drawable.ic_more);
        more.setBackground(null);
        more.setOnClickListener(this::showMenu);
        bar.addView(more, Ui.lp(Ui.dp(this, 48), Ui.dp(this, 48)));
        page.addView(bar);
        normalBar = bar;

        // 批量删除时的顶栏：已选 N 个 · 已完成 · 全选 · 删除 · 取消
        LinearLayout sb = Ui.topBar(this, "");
        sb.removeAllViews();
        selectBar = sb;
        selCount = Ui.text(this, "", 18, Color.WHITE, true);
        sb.addView(selCount, Ui.lp(0, -2, 1));
        sb.addView(barBtn("已完成", v -> { selected.clear(); for (Task t : shown) if (Task.DONE.equals(t.state)) selected.add(t.id); updateSelect(); }));
        sb.addView(barBtn("全选", v -> {
            boolean all = selected.size() == shown.size();
            selected.clear();
            if (!all) for (Task t : shown) selected.add(t.id);
            updateSelect();
        }));
        sb.addView(barBtn("删除", v -> {
            List<Task> l = new ArrayList<>();
            for (Task t : shown) if (selected.contains(t.id)) l.add(t);
            if (l.isEmpty()) { Tr.toast(this, "请先勾选要删除的任务", android.widget.Toast.LENGTH_SHORT).show(); return; }
            Actions.delete(this, l, () -> setSelecting(false));
        }));
        sb.addView(barBtn("取消", v -> setSelecting(false)));
        sb.setVisibility(View.GONE);
        page.addView(sb);

        // 筛选
        LinearLayout tabBar = Ui.row(this);
        tabBar.setBackgroundColor(Ui.soft ? Color.TRANSPARENT : Color.WHITE);
        tabBar.setPadding(Ui.dp(this, 8), Ui.dp(this, 6), Ui.dp(this, 8), Ui.dp(this, 6));
        // 全部、下载中、未完成、已完成、删除过（不分类型：用户要求）
        String[][] fs = {{"all", "全部"}, {"active", "下载中"}, {"unfinished", "未完成"}, {"done", "已完成"}, {"trash", "删除过"}};
        android.widget.HorizontalScrollView chipScroll = new android.widget.HorizontalScrollView(this);
        chipScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout chipRow = Ui.row(this);
        chipScroll.addView(chipRow);
        for (String[] f : fs) {
            TextView t = Ui.text(this, f[1], 13.5f, Ui.TEXT, false);
            t.setGravity(Gravity.CENTER);
            t.setPadding(Ui.dp(this, 11), Ui.dp(this, 6), Ui.dp(this, 11), Ui.dp(this, 6));
            t.setTag(f[0]);
            t.setOnClickListener(v -> { filter = (String) v.getTag(); render(); });
            tabs.add(t);
            chipRow.addView(t, Ui.margins(Ui.lp(-2, -2), this, 0, 0, 5, 0));
        }
        tabBar.addView(chipScroll, Ui.lp(0, -2, 1));
        TextView batch = Ui.text(this, "批量删除", 12.5f, 0xFFE5484D, true);
        batch.setGravity(Gravity.CENTER);
        batch.setPadding(Ui.dp(this, 10), Ui.dp(this, 5), Ui.dp(this, 10), Ui.dp(this, 5));
        batch.setBackground(Ui.pill(0xFFFFF1F1, 0xFFFFC9C9, this));
        batch.setOnClickListener(v -> setSelecting(true));
        tabBar.addView(batch);
        page.addView(tabBar);
        // 搜索文件名（和电脑 DM 一样）
        // 搜索框：圆角、左边放大镜、有字时右边出现 ✕ 一键清空
        android.widget.EditText search = new android.widget.EditText(this);
        search.setHint(Tr.t("搜索文件名"));
        search.setSingleLine(true);
        search.setTextSize(14);
        search.setHintTextColor(0xFF9AA4B2);
        search.setTextColor(Ui.TEXT);
        search.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH);
        search.setPadding(Ui.dp(this, 6), Ui.dp(this, 9), Ui.dp(this, 6), Ui.dp(this, 9));
        search.setBackground(null);
        TextView mag = Ui.text(this, "🔍", 14, Ui.MUTED, false);
        TextView clr = Ui.text(this, "✕", 15, 0xFF9AA4B2, true);
        clr.setPadding(Ui.dp(this, 8), Ui.dp(this, 4), Ui.dp(this, 4), Ui.dp(this, 4));
        clr.setVisibility(View.GONE);
        clr.setOnClickListener(v -> search.setText(""));
        search.addTextChangedListener(new android.text.TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            public void onTextChanged(CharSequence s, int a, int b, int c) { query = s.toString().trim().toLowerCase(java.util.Locale.ROOT); clr.setVisibility(s.length() > 0 ? View.VISIBLE : View.GONE); render(); }
            public void afterTextChanged(android.text.Editable s) { }
        });
        LinearLayout sBox = Ui.row(this);
        sBox.setGravity(Gravity.CENTER_VERTICAL);
        sBox.setPadding(Ui.dp(this, 14), 0, Ui.dp(this, 10), 0);
        sBox.setBackground(Ui.pill(Ui.soft ? 0xCCFFFFFF : 0xFFF2F4F7, Ui.soft ? 0x22000000 : 0, this));
        sBox.addView(mag);
        sBox.addView(search, Ui.lp(0, -2, 1));
        sBox.addView(clr);
        LinearLayout sRow = Ui.row(this);
        sRow.setBackgroundColor(Ui.soft ? Color.TRANSPARENT : Color.WHITE);
        sRow.setPadding(Ui.dp(this, 12), Ui.dp(this, 2), Ui.dp(this, 12), Ui.dp(this, 8));
        sRow.addView(sBox, Ui.lp(-1, -2));
        page.addView(sRow);
        // 静默下载：浏览器里点下载、别的 App 分享过来时不弹“新建下载任务”，直接开始下载
        LinearLayout silentRow = Ui.row(this);
        silentRow.setGravity(Gravity.CENTER_VERTICAL);
        // 静默下载：做成一张圆角小卡片
        silentRow.setBackground(Ui.panel(this));
        if (!Ui.soft) silentRow.setElevation(Ui.dp(this, 1));
        silentRow.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 10), Ui.dp(this, 10));
        LinearLayout st = Ui.col(this);
        st.addView(Ui.text(this, "静默下载", 14, Ui.TEXT, true));
        st.addView(Ui.text(this, "点下载链接后不弹出新建窗口，直接开始下载，下载完成也不弹通知（下载视频还是会先问名字）", 12, Ui.MUTED, false));
        silentRow.addView(st, Ui.lp(0, -2, 1));
        silentSw = new android.widget.Switch(this);
        silentSw.setChecked(m.flag("silentDownload"));
        silentSw.setOnCheckedChangeListener((b, on) -> {
            java.util.Map<String, Object> patch = new java.util.HashMap<>();
            patch.put("silentDownload", on);
            m.updateSettings(patch);
            com.dm.core.DmLog.w("静默下载：" + (on ? "打开" : "关闭"));
            Tr.toast(this, on ? "已打开静默下载：点下载链接直接开始下载，下载完成也不弹通知（下载视频还是会先问名字）" : "已关闭静默下载：下载前会弹出新建窗口确认", android.widget.Toast.LENGTH_SHORT).show();
        });
        silentRow.addView(silentSw);
        silentRow.setOnClickListener(v -> silentSw.toggle());
        page.addView(silentRow, Ui.margins(Ui.lp(-1, -2), this, 12, 0, 12, 4));

        // 列表
        FrameLayout listBox = new FrameLayout(this);
        ListView lv = new ListView(this);
        lv.setDivider(null);
        lv.setClipToPadding(false);
        lv.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 88));
        lv.setBackgroundColor(Color.TRANSPARENT); // 透出页面背景（清新风格是渐变）
        lv.setSelector(new android.graphics.drawable.ColorDrawable(0));
        adapter = new Adapter();
        lv.setAdapter(adapter);
        lv.setOnItemClickListener((p, v, pos, id) -> Actions.primary(this, shown.get(pos)));
        lv.setOnItemLongClickListener((p, v, pos, id) -> { Actions.menu(this, shown.get(pos)); return true; });
        listBox.addView(lv, new FrameLayout.LayoutParams(-1, -1));
        empty = Ui.text(this, "还没有下载任务\n\n点右下角的 ＋ 新建任务\n或者在浏览器里把链接“分享”给 DM\n复制下载地址后打开 DM 也会提示", 15, Ui.MUTED, false);
        empty.setGravity(Gravity.CENTER);
        empty.setLineSpacing(0, 1.2f);
        listBox.addView(empty, new FrameLayout.LayoutParams(-1, -1));
        page.addView(listBox, Ui.lp(-1, 0, 1));
        page.addView(Ui.sectionBar(this, 0)); // 底部：下载 / 浏览器 / 播放器

        // 新建按钮
        ImageButton fab = new ImageButton(this);
        fab.setImageResource(R.drawable.ic_add);
        android.graphics.drawable.GradientDrawable fg = new android.graphics.drawable.GradientDrawable(android.graphics.drawable.GradientDrawable.Orientation.TL_BR, new int[]{Ui.GRAD_A, Ui.GRAD_B});
        fg.setShape(android.graphics.drawable.GradientDrawable.OVAL);
        fab.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x40FFFFFF), fg, null));
        fab.setElevation(Ui.dp(this, 6));
        fab.setOnClickListener(v -> startActivity(new Intent(this, AddActivity.class)));
        FrameLayout.LayoutParams flp = new FrameLayout.LayoutParams(Ui.dp(this, 56), Ui.dp(this, 56), Gravity.BOTTOM | Gravity.END);
        flp.setMargins(0, 0, Ui.dp(this, 20), Ui.dp(this, Ui.soft ? 96 : 76)); // 清新风格的导航栏更高，“＋”放在它上面，不压住
        root.addView(fab, flp);
        if (Ui.soft) {
            // 页面画到了系统导航栏后面（见 Ui.drawBehindNavBar）：“＋”跟着底部栏，让出导航栏的高度
            final int base = flp.bottomMargin;
            fab.setOnApplyWindowInsetsListener((v, in) -> {
                FrameLayout.LayoutParams l = (FrameLayout.LayoutParams) v.getLayoutParams();
                int m = base + Math.max(0, in.getStableInsetBottom() - Ui.dp(this, Ui.NAV_OVERLAP_DP));
                if (l.bottomMargin != m) { l.bottomMargin = m; v.setLayoutParams(l); }
                return in;
            });
        }
        setContentView(root);
    }

    /** 我的软件：三款软件的介绍，点“下载”打开下载页（GitHub 上放安装包的页面，里面总是最新版） */
    private void showApps() {
        String[][] apps = {
                {"DM 安卓版（就是这个）", "手机上的下载器 + 浏览器 + 播放器：网页视频下载、广告拦截、隐藏视频"},
                {"Download Manager（DM）电脑版", "多线程下载器：网页视频一键下载、断点续传、m3u8 视频流、桌面悬浮窗、浏览器扩展"},
                {"DM-player 播放器（电脑）", "视频播放器 + 浏览器：常见格式都能放，网页视频直接播放、交给 DM 下载，可以隐藏视频"},
        };
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 20), Ui.dp(this, 4), Ui.dp(this, 20), Ui.dp(this, 4));
        box.addView(Ui.text(this, "都是 serven918 开发的，免费无广告，下载页里总是最新版。", 13, Ui.MUTED, false));
        for (String[] a : apps) {
            LinearLayout r = Ui.col(this);
            r.setPadding(0, Ui.dp(this, 12), 0, 0);
            r.addView(Ui.text(this, a[0], 15, Ui.TEXT, true));
            r.addView(Ui.text(this, a[1], 12, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 0, 3, 0, 0));
            box.addView(r);
        }
        new Tr.Builder(this).setTitle("我的软件").setView(box)
                .setNegativeButton("关闭", null)
                .setPositiveButton("打开下载页", (d, w) -> {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse("https://github.com/serven918/download-manager/tree/main/release"))); }
                    catch (Exception e) { Tr.toast(this, "没有找到浏览器", android.widget.Toast.LENGTH_SHORT).show(); }
                }).show();
    }

    // ---------- 批量删除（多选） ----------
    private boolean selecting;
    private final java.util.Set<String> selected = new java.util.HashSet<>();
    private LinearLayout normalBar, selectBar;
    private TextView selCount;

    private TextView barBtn(String text, View.OnClickListener l) {
        TextView b = Ui.text(this, text, 14, Color.WHITE, true);
        b.setPadding(Ui.dp(this, 9), Ui.dp(this, 10), Ui.dp(this, 9), Ui.dp(this, 10));
        b.setOnClickListener(l);
        return b;
    }

    private void setSelecting(boolean on) {
        if (on && shown.isEmpty()) { Tr.toast(this, "这里没有任务", android.widget.Toast.LENGTH_SHORT).show(); return; }
        selecting = on;
        selected.clear();
        normalBar.setVisibility(on ? View.GONE : View.VISIBLE);
        selectBar.setVisibility(on ? View.VISIBLE : View.GONE);
        if (on) Tr.toast(this, "点任务勾选，“已完成”一次选中所有下载完的", android.widget.Toast.LENGTH_SHORT).show();
        updateSelect();
    }

    private void toggleSelect(Task t) {
        if (!selected.remove(t.id)) selected.add(t.id);
        updateSelect();
    }

    private void updateSelect() {
        selCount.setText("已选 " + selected.size() + " 个");
        adapter.notifyDataSetChanged();
    }

    @Override
    public void onBackPressed() {
        if (selecting) { setSelecting(false); return; }
        super.onBackPressed();
    }

    private void showMenu(View anchor) {
        PopupMenu p = new PopupMenu(this, anchor);
        // 按编号判断点了哪一项（文字会被翻译成英文、韩文）
        p.getMenu().add(0, 1, 0, Tr.t("全部开始"));
        p.getMenu().add(0, 2, 0, Tr.t("全部暂停"));
        p.getMenu().add(0, 3, 0, Tr.t("下载设置"));
        p.getMenu().add(0, 4, 0, Tr.t("使用说明"));
        p.setOnMenuItemClickListener(item -> {
            int id = item.getItemId();
            if (id == 1) { m.startAll(); DmApp.get().ensureService(); }
            else if (id == 2) Actions.bg(m::pauseAll);
            else if (id == 3) startActivity(new Intent(this, SettingsActivity.class));
            else startActivity(new Intent(this, HelpActivity.class));
            return true;
        });
        p.show();
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (silentSw != null && silentSw.isChecked() != m.flag("silentDownload")) silentSw.setChecked(m.flag("silentDownload"));
        m.addListener(this);
        DmApp.get().ensureService();
        render();
        if (m.isBusy()) Background.askOnce(this); // 有下载时：第一次提示允许后台运行
        UpdateGate.check(this); // 打开软件时检查更新，有新版本就强制更新
    }

    @Override
    protected void onStop() {
        m.removeListener(this);
        super.onStop();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) main.postDelayed(this::checkClipboard, 300); // 安卓 10 起只有拿到焦点时才能读剪贴板
    }

    /** 打开 DM 时，剪贴板里有下载地址就问要不要新建任务 */
    private void checkClipboard() {
        if (!m.flag("clipboardDetect") || isFinishing()) return;
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData clip = cm.getPrimaryClip();
            if (clip == null || clip.getItemCount() == 0) return;
            CharSequence cs = clip.getItemAt(0).coerceToText(this);
            String text = cs == null ? "" : cs.toString();
            if (text.isEmpty() || text.equals(lastOfferedClip) || text.equals(ignoreClip)) return;
            List<String> urls = new ArrayList<>();
            for (String u : Util.findUrls(text)) {
                if (!Util.looksDownloadable(u)) continue;
                boolean exists = false;
                for (Task t : m.list()) if (t.url.equals(u)) exists = true;
                if (!exists) urls.add(u);
            }
            if (urls.isEmpty()) return;
            lastOfferedClip = text;
            String names = urls.size() == 1 ? Util.nameFromUrl(urls.get(0)) : urls.size() + " 个下载地址";
            new Tr.Builder(this)
                    .setTitle("检测到下载地址")
                    .setMessage("剪贴板里有：" + names + "\n要新建下载任务吗？")
                    .setNegativeButton("不用", null)
                    .setPositiveButton("新建任务", (d, w) -> {
                        Intent i = new Intent(this, AddActivity.class);
                        i.putExtra(Intent.EXTRA_TEXT, android.text.TextUtils.join("\n", urls));
                        i.putExtra("source", "clipboard");
                        startActivity(i);
                    })
                    .show();
        } catch (Exception ignored) { }
    }

    // ---------- 刷新 ----------
    @Override public void onUpdate() { schedule(); }
    @Override public void onCompleted(Task t) { schedule(); }
    @Override public void onFailed(Task t) { schedule(); }

    private void schedule() {
        if (pending) return;
        pending = true;
        main.postDelayed(() -> { pending = false; render(); }, 300);
    }

    private String query = "";

    /** 按扩展名分类（和电脑 DM 的分类一样） */
    static String catOf(String name) {
        String e = Util.extOf(name == null ? "" : name).toLowerCase(java.util.Locale.ROOT);
        String[][] cats = {{"video", "mp4 mkv avi mov wmv flv webm m4v ts rmvb 3gp"}, {"audio", "mp3 flac wav aac m4a ogg wma ape opus"},
                {"archive", "zip rar 7z tar gz bz2 xz tgz iso cab"}, {"program", "exe msi apk dmg pkg deb rpm appimage bat"},
                {"document", "pdf doc docx xls xlsx ppt pptx txt epub csv md"}};
        for (String[] c : cats) for (String x : c[1].split(" ")) if (x.equals(e)) return c[0];
        return "";
    }

    private boolean matches(Task t) {
        if (!query.isEmpty() && (t.filename == null || !t.filename.toLowerCase(java.util.Locale.ROOT).contains(query))) return false;
        if (filter.startsWith("cat:")) return catOf(t.filename).equals(filter.substring(4));
        switch (filter) {
            case "active": return Task.DOWNLOADING.equals(t.state) || Task.QUEUED.equals(t.state);
            case "unfinished": return !Task.DONE.equals(t.state);
            case "done": return Task.DONE.equals(t.state);
            default: return true;
        }
    }

    private void render() {
        List<Task> all = m.list();
        shown.clear();
        int active = 0;
        double speed = 0;
        if ("trash".equals(filter)) for (Task t : m.trash()) if (query.isEmpty() || (t.filename != null && t.filename.toLowerCase(java.util.Locale.ROOT).contains(query))) shown.add(t);
        for (Task t : all) {
            if (!"trash".equals(filter) && matches(t)) shown.add(t);
            if (Task.DOWNLOADING.equals(t.state)) { active++; speed += t.speed; }
        }
        adapter.notifyDataSetChanged();
        empty.setVisibility(shown.isEmpty() ? View.VISIBLE : View.GONE);
 empty.setText("trash".equals(filter) ? Tr.t("没有删除过的任务") : all.isEmpty() ? "还没有下载任务\n\n点右下角的 ＋ 新建任务\n或者在浏览器里把链接“分享”给 DM\n复制下载地址后打开 DM 也会提示" : "这里没有任务");
        subtitle.setText(active > 0 ? active + " 个下载中 · ↓ " + Util.fmtBytes((long) speed) + "/s" : "Download Manager · " + all.size() + " 个任务");
        for (TextView t : tabs) {
            boolean on = t.getTag().equals(filter);
            // 筛选：选中的是蓝紫渐变胶囊 + 白字，其他是浅灰胶囊
            t.setTextColor(on ? Color.WHITE : 0xFF4E5969);
            t.setBackground(on ? Ui.gradient(Ui.GRAD_A, Ui.GRAD_B, Ui.dp(this, 100)) : Ui.pill(Ui.CHIP, 0, this));
        }
    }

    private final class Adapter extends BaseAdapter {
        @Override public int getCount() { return shown.size(); }
        @Override public Object getItem(int i) { return shown.get(i); }
        @Override public long getItemId(int i) { return i; }

        @Override
        public View getView(int pos, View convert, ViewGroup parent) {
            Holder h;
            if (convert == null) {
                h = new Holder();
                LinearLayout row = Ui.row(MainActivity.this);
                row.setBackground(Ui.card(MainActivity.this, Color.WHITE));
                row.setElevation(Ui.dp(MainActivity.this, 1));
                row.setPadding(Ui.dp(MainActivity.this, 14), Ui.dp(MainActivity.this, 12), Ui.dp(MainActivity.this, 6), Ui.dp(MainActivity.this, 12));
                h.check = new android.widget.CheckBox(MainActivity.this);
                h.check.setClickable(false);
                h.check.setFocusable(false);
                row.addView(h.check);
                h.badgeBox = new FrameLayout(MainActivity.this);
                row.addView(h.badgeBox, Ui.margins(Ui.lp(Ui.dp(MainActivity.this, 40), Ui.dp(MainActivity.this, 28)), MainActivity.this, 0, 0, 12, 0));
                LinearLayout mid = Ui.col(MainActivity.this);
                h.name = Ui.text(MainActivity.this, "", 15, Ui.TEXT, true);
                Ui.ellipsizeMiddle(h.name);
                mid.addView(h.name);
                h.bar = new ProgressBar(MainActivity.this, null, android.R.attr.progressBarStyleHorizontal);
                h.bar.setMax(1000);
                mid.addView(h.bar, Ui.margins(Ui.lp(-1, Ui.dp(MainActivity.this, 7)), MainActivity.this, 0, 8, 0, 6));
                h.info = Ui.text(MainActivity.this, "", 12, Ui.MUTED, false);
                h.info.setSingleLine();
                mid.addView(h.info);
                row.addView(mid, Ui.lp(0, -2, 1));
                h.action = new ImageButton(MainActivity.this);
                h.action.setBackground(null);
                row.addView(h.action, Ui.lp(Ui.dp(MainActivity.this, 44), Ui.dp(MainActivity.this, 44)));
                h.del = new ImageButton(MainActivity.this);
                h.del.setBackground(null);
                h.del.setImageResource(R.drawable.ic_delete);
                h.del.setContentDescription("删除");
                // 行里的按钮默认会抢走焦点，导致点整行没反应：按钮不抢焦点，整行自己处理点击
                h.action.setFocusable(false);
                h.del.setFocusable(false);
                row.addView(h.del, Ui.lp(Ui.dp(MainActivity.this, 40), Ui.dp(MainActivity.this, 44)));
                LinearLayout wrap = Ui.col(MainActivity.this);
                wrap.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
                wrap.setPadding(Ui.dp(MainActivity.this, 12), Ui.dp(MainActivity.this, 5), Ui.dp(MainActivity.this, 12), Ui.dp(MainActivity.this, 5));
                h.row = row;
                wrap.addView(row);
                convert = wrap;
                convert.setTag(h);
            } else h = (Holder) convert.getTag();
            final Task t = shown.get(pos);
            h.badgeBox.removeAllViews();
            h.badgeBox.addView(Ui.extBadge(MainActivity.this, t.filename), new FrameLayout.LayoutParams(-1, -1));
            h.name.setText(t.filename);
            h.bar.setProgress((int) Math.round(t.progress() * 1000));
            Ui.styleProgress(h.bar, Task.DONE.equals(t.state) ? 1 : Task.ERROR.equals(t.state) ? 2 : Task.DOWNLOADING.equals(t.state) ? 0 : 3);
            h.info.setText(info(t));
            h.info.setTextColor(Task.ERROR.equals(t.state) ? Ui.ERR : Ui.MUTED);
            int icon = Task.DONE.equals(t.state) ? R.drawable.ic_open : Task.DOWNLOADING.equals(t.state) || Task.QUEUED.equals(t.state) ? R.drawable.ic_pause : Task.ERROR.equals(t.state) ? R.drawable.ic_retry : R.drawable.ic_play;
            h.action.setImageResource(icon);
            h.action.setOnClickListener(v -> Actions.primary(MainActivity.this, t));
            h.action.setOnLongClickListener(v -> { Actions.menu(MainActivity.this, t); return true; });
            h.del.setOnClickListener(v -> {
                com.dm.core.DmLog.w("点了删除按钮：" + com.dm.core.DmLog.brief(t) + " 列表里还有=" + (m.find(t.id) != null));
                Actions.delete(MainActivity.this, java.util.Collections.singletonList(t));
            });
            // 点整行：已完成 → 打开文件；其他 → 开始 / 暂停。长按：更多操作
            h.row.setOnClickListener(v -> { if (selecting) toggleSelect(t); else Actions.primary(MainActivity.this, t); });
            h.row.setOnLongClickListener(v -> {
                // 长按：进入批量删除并选中这一项
                if (!selecting) setSelecting(true);
                toggleSelect(t);
                return true;
            });
            boolean sel = selecting && selected.contains(t.id);
            h.check.setVisibility(selecting ? View.VISIBLE : View.GONE);
            h.check.setChecked(sel);
            h.action.setVisibility(selecting ? View.GONE : View.VISIBLE);
            h.del.setVisibility(selecting ? View.GONE : View.VISIBLE);
            h.row.setBackground(Ui.card(MainActivity.this, sel ? 0xFFE3EDFF : Color.WHITE));
            return convert;
        }
    }

    static String info(Task t) {
        long size = t.displaySize();
        String sz = size > 0 ? ("hls".equals(t.kind) && !Task.DONE.equals(t.state) ? "约 " : "") + Util.fmtBytes(size) : "hls".equals(t.kind) ? "视频流" : "大小未知";
        switch (t.state) {
            case Task.DOWNLOADING:
                return Util.fmtBytes(t.downloaded) + " / " + sz + " · " + Util.fmtBytes((long) t.speed) + "/s" + (t.eta >= 0 ? " · 剩余 " + Util.fmtEta(t.eta) : "");
            case Task.DONE:
                return "已完成 · " + Util.fmtBytes(t.size);
            case Task.ERROR:
                return "出错：" + t.error + "（点 ↻ 重试）";
            case Task.QUEUED:
                return "排队中 · " + sz;
            default:
                return "已暂停 · " + Math.round(t.progress() * 100) + "% · " + sz;
        }
    }

    static final class Holder {
        FrameLayout badgeBox;
        TextView name, info;
        ProgressBar bar;
        ImageButton action, del;
        LinearLayout row;
        android.widget.CheckBox check;
    }

    // ---------- 权限、更新内容 ----------
    private void askPermissions() {
        List<String> need = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.POST_NOTIFICATIONS);
        if (Build.VERSION.SDK_INT <= 29 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
        if (!need.isEmpty()) requestPermissions(need.toArray(new String[0]), 1);
    }

    private void showNews() {
        String ver = BuildInfo.VERSION;
        String last = m.str("lastSeenVersion");
        java.util.Map<String, Object> p = new java.util.HashMap<>();
        p.put("lastSeenVersion", ver);
        if (last.isEmpty()) {
            m.updateSettings(p);
            new Tr.Builder(this)
                    .setTitle("欢迎使用 DM")
                    .setMessage("新建下载的三种方法：\n\n① 点右下角 ＋，粘贴下载地址\n② 在浏览器里长按链接 →“分享”→ 选“用 DM 下载”\n③ 复制下载地址后打开 DM，会自动提示新建\n\n下载的文件保存在手机存储的 Download/DM 文件夹。")
                    .setPositiveButton("知道了", null)
                    .setNeutralButton("查看使用说明", (d, w) -> startActivity(new Intent(this, HelpActivity.class)))
                    .show();
        } else if (!last.equals(ver)) {
            m.updateSettings(p);
            new Tr.Builder(this)
                    .setTitle("DM 已更新到 v" + ver)
                    .setMessage(BuildInfo.NEWS)
                    .setPositiveButton("知道了", null)
                    .setNeutralButton("全部更新记录", (d, w) -> startActivity(new Intent(this, HelpActivity.class).putExtra("section", "changelog")))
                    .show();
        }
    }
}
