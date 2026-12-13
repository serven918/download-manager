package com.dm.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Bundle;
import android.net.Uri;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;
import com.dm.core.Task;
import com.dm.core.TaskManager;
import com.dm.core.Util;
import com.dm.downloader.R;
import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 播放器主界面：下载好的视频、音频（DM 任务 + Download/DM 文件夹里的），点一下用 DM 播放器播放。 */
public final class LibraryActivity extends Activity implements TaskManager.Listener {
    private static final class Item {
        File file;
        Task task; // 不是 DM 任务（文件夹里的其他文件）时为 null
    }

    private final List<Item> all = new ArrayList<>();
    private final List<Item> shown = new ArrayList<>();
    private String filter = "all";
    private final List<TextView> chips = new ArrayList<>();
    private BaseAdapter adapter;
    private TextView empty, subtitle;
    private SharedPreferences pos;
    // 多选（批量删除）
    private boolean selecting;
    private final Set<String> selected = new HashSet<>();
    private LinearLayout normalBar, selectBar;
    private TextView selCount;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        pos = getSharedPreferences("player", MODE_PRIVATE);
        LinearLayout page = Ui.col(this);
        page.setBackgroundColor(0xFFF5F6F8);

        LinearLayout bar = Ui.topBar(this, "");
        bar.removeAllViews();
        normalBar = bar;
        LinearLayout titles = Ui.col(this);
        titles.addView(Ui.text(this, "DM 播放器", 20, Color.WHITE, true));
        subtitle = Ui.text(this, "", 12, 0xCCFFFFFF, false);
        titles.addView(subtitle);
        bar.addView(titles, Ui.lp(0, -2, 1));
        bar.addView(barBtn("播放网址", v -> askUrl()));
        bar.addView(barBtn("批量删除", v -> setSelecting(true)));
        bar.addView(barBtn("设置", v -> startActivity(new Intent(this, PrefsActivity.class).putExtra("kind", "player"))));
        page.addView(bar);

        // 多选时的顶栏：已选 N 个 · 全选 · 删除 · 取消
        LinearLayout sb = Ui.topBar(this, "");
        sb.removeAllViews();
        selectBar = sb;
        selCount = Ui.text(this, "", 18, Color.WHITE, true);
        sb.addView(selCount, Ui.lp(0, -2, 1));
        sb.addView(barBtn("全选", v -> {
            boolean all = selected.size() == shown.size();
            selected.clear();
            if (!all) for (Item it : shown) selected.add(it.file.getAbsolutePath());
            updateSelect();
        }));
        sb.addView(barBtn("删除", v -> {
            List<Item> l = new ArrayList<>();
            for (Item it : shown) if (selected.contains(it.file.getAbsolutePath())) l.add(it);
            if (l.isEmpty()) Toast.makeText(this, "请先勾选要删除的", Toast.LENGTH_SHORT).show();
            else askDelete(l);
        }));
        sb.addView(barBtn("取消", v -> setSelecting(false)));
        sb.setVisibility(View.GONE);
        page.addView(sb);

        LinearLayout tabBar = Ui.row(this);
        tabBar.setPadding(Ui.dp(this, 10), Ui.dp(this, 8), Ui.dp(this, 10), Ui.dp(this, 8));
        tabBar.setBackgroundColor(Color.WHITE);
        String[][] f = {{"all", "全部"}, {"video", "视频"}, {"audio", "音频"}, {"recent", "看过的"}};
        for (String[] x : f) {
            TextView t = Ui.text(this, x[1], 14, Ui.TEXT, false);
            t.setPadding(Ui.dp(this, 14), Ui.dp(this, 6), Ui.dp(this, 14), Ui.dp(this, 6));
            t.setTag(x[0]);
            t.setOnClickListener(v -> { filter = (String) v.getTag(); render(); });
            chips.add(t);
            tabBar.addView(t, Ui.margins(Ui.lp(-2, -2), this, 0, 0, 6, 0));
        }
        page.addView(tabBar);
        page.addView(Ui.divider(this));

        FrameLayout box = new FrameLayout(this);
        ListView lv = new ListView(this);
        lv.setDivider(null);
        lv.setClipToPadding(false);
        lv.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 12));
        lv.setSelector(new android.graphics.drawable.ColorDrawable(0));
        adapter = new Adapter();
        lv.setAdapter(adapter);
        lv.setOnItemClickListener((p, v, i, id) -> { if (selecting) toggle(shown.get(i)); else play(shown.get(i)); });
        lv.setOnItemLongClickListener((p, v, i, id) -> {
            // 长按：进入多选并选中这一项
            if (!selecting) setSelecting(true);
            toggle(shown.get(i));
            return true;
        });
        box.addView(lv, new FrameLayout.LayoutParams(-1, -1));
        empty = Ui.text(this, "", 15, Ui.MUTED, false);
        empty.setGravity(Gravity.CENTER);
        empty.setLineSpacing(0, 1.25f);
        empty.setOnClickListener(v -> startActivity(new Intent(this, BrowserActivity.class).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)));
        box.addView(empty, new FrameLayout.LayoutParams(-1, -1));
        page.addView(box, Ui.lp(-1, 0, 1));
        page.addView(Ui.sectionBar(this, 2));
        setContentView(page);
    }

    @Override
    public void onBackPressed() {
        if (selecting) { setSelecting(false); return; }
        super.onBackPressed();
    }

    @Override
    protected void onResume() {
        super.onResume();
        UpdateGate.check(this); // 打开软件就检测版本（不管先打开哪个界面）
        DmApp.get().manager().addListener(this);
        reload();
    }

    @Override
    protected void onPause() {
        super.onPause();
        DmApp.get().manager().removeListener(this);
    }

    @Override public void onUpdate() { }
    @Override public void onCompleted(Task t) { runOnUiThread(this::reload); }
    @Override public void onFailed(Task t) { }

    /** 收集：DM 下载完成的音视频 + 下载文件夹里的音视频文件，按修改时间从新到旧 */
    private void reload() {
        all.clear();
        Set<String> seen = new HashSet<>();
        for (Task t : DmApp.get().manager().list()) {
            if (!Task.DONE.equals(t.state)) continue;
            File f = new File(t.dir, t.filename);
            if (!PlayerActivity.isMedia(f.getName()) || !f.exists()) continue;
            Item it = new Item();
            it.file = f;
            it.task = t;
            all.add(it);
            seen.add(f.getAbsolutePath());
        }
        Set<String> hidden = pos.getStringSet("hidden", new HashSet<String>());
        File[] files = DmApp.downloadDir().listFiles();
        if (files != null) for (File f : files) {
            if (f.isFile() && PlayerActivity.isMedia(f.getName()) && !seen.contains(f.getAbsolutePath()) && !hidden.contains(f.getAbsolutePath())) {
                Item it = new Item();
                it.file = f;
                all.add(it);
            }
        }
        sortItems(all, getSharedPreferences("player", MODE_PRIVATE).getString("librarySort", "oldest"));
        render();
    }

    private TextView barBtn(String text, View.OnClickListener l) {
        TextView b = Ui.text(this, text, 14, Color.WHITE, true);
        b.setPadding(Ui.dp(this, 10), Ui.dp(this, 10), Ui.dp(this, 10), Ui.dp(this, 10));
        b.setOnClickListener(l);
        return b;
    }

    private void setSelecting(boolean on) {
        selecting = on;
        selected.clear();
        normalBar.setVisibility(on ? View.GONE : View.VISIBLE);
        selectBar.setVisibility(on ? View.VISIBLE : View.GONE);
        if (on && shown.isEmpty()) { Toast.makeText(this, "这里没有可删除的", Toast.LENGTH_SHORT).show(); setSelecting(false); return; }
        if (on) Toast.makeText(this, "点视频勾选，可以一次删除多个", Toast.LENGTH_SHORT).show();
        updateSelect();
    }

    private void toggle(Item it) {
        String k = it.file.getAbsolutePath();
        if (!selected.remove(k)) selected.add(k);
        updateSelect();
    }

    private void updateSelect() {
        selCount.setText("已选 " + selected.size() + " 个");
        adapter.notifyDataSetChanged();
    }

    /** 删除：可选只从列表里移除（文件留在手机上），或连文件一起删除 */
    private void askDelete(List<Item> list) {
        android.widget.CheckBox cb = new android.widget.CheckBox(this);
        cb.setText("同时删除手机里的文件（删除后无法恢复）");
        cb.setChecked(DmApp.get().manager().flag("deleteFilesDefault"));
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 20), Ui.dp(this, 4), Ui.dp(this, 20), 0);
        box.addView(cb);
        TextView note = Ui.text(this, "", 12, Ui.MUTED, false);
        box.addView(note);
        Runnable upd = () -> note.setText(cb.isChecked() ? "视频文件会从手机里删除。" : "只从列表里移除，文件还在“Download/DM”文件夹里。");
        upd.run();
        cb.setOnCheckedChangeListener((b, c) -> upd.run());
        new AlertDialog.Builder(this)
                .setTitle(list.size() == 1 ? "删除“" + list.get(0).file.getName() + "”" : "删除选中的 " + list.size() + " 个")
                .setView(box)
                .setNegativeButton("取消", null)
                .setPositiveButton("删除", (d, w) -> {
                    boolean delFiles = cb.isChecked();
                    List<String> ids = new ArrayList<>();
                    Set<String> hidden = new HashSet<>(pos.getStringSet("hidden", new HashSet<String>()));
                    SharedPreferences.Editor ed = pos.edit();
                    for (Item it : list) {
                        String path = it.file.getAbsolutePath();
                        if (it.task != null) ids.add(it.task.id);
                        else if (delFiles) it.file.delete();
                        else hidden.add(path); // 文件夹里的文件：只是不在列表里显示
                        ed.remove("pos:" + path);
                        all.remove(it);
                    }
                    ed.putStringSet("hidden", hidden).apply();
                    if (!ids.isEmpty()) Actions.bg(() -> DmApp.get().manager().remove(ids, delFiles));
                    if (delFiles != DmApp.get().manager().flag("deleteFilesDefault")) {
                        Map<String, Object> s = new HashMap<>();
                        s.put("deleteFilesDefault", delFiles);
                        Actions.bg(() -> DmApp.get().manager().updateSettings(s));
                    }
                    Toast.makeText(this, (delFiles ? "已删除 " : "已从列表移除 ") + list.size() + " 个", Toast.LENGTH_SHORT).show();
                    if (selecting) setSelecting(false); else render();
                    render();
                })
                .show();
    }

    /** 列表排序（播放器设置）：oldest = 最新下载的在最下面（默认），newest = 最新的在最上面，name = 按文件名 */
    private static void sortItems(List<Item> l, String mode) {
        if ("name".equals(mode)) Collections.sort(l, (x, y) -> PlayerActivity.naturalCompare(x.file.getName(), y.file.getName()));
        else if ("newest".equals(mode)) Collections.sort(l, (x, y) -> Long.compare(time(y), time(x)));
        else Collections.sort(l, (x, y) -> Long.compare(time(x), time(y)));
    }

    /** 下载完成的时间（DM 任务）或文件修改时间 */
    private static long time(Item it) {
        if (it.task != null && it.task.completedAt > 0) return it.task.completedAt;
        return it.file.lastModified();
    }

    private static boolean isAudio(String name) {
        return Util.extOf(name).matches("mp3|m4a|aac|flac|wav|ogg|oga|opus|amr|m4b");
    }

    private void render() {
        shown.clear();
        int v = 0, a = 0;
        for (Item it : all) {
            boolean audio = isAudio(it.file.getName());
            if (audio) a++; else v++;
            boolean ok = "all".equals(filter) || ("video".equals(filter) && !audio) || ("audio".equals(filter) && audio)
                    || ("recent".equals(filter) && pos.getInt("pos:" + it.file.getAbsolutePath(), 0) > 0);
            if (ok) shown.add(it);
        }
        subtitle.setText(v + " 个视频 · " + a + " 个音频");
        for (TextView t : chips) {
            boolean on = t.getTag().equals(filter);
            // 筛选：选中的是蓝紫渐变胶囊 + 白字，其他是浅灰胶囊
            t.setTextColor(on ? Color.WHITE : 0xFF4E5969);
            t.setBackground(on ? Ui.gradient(Ui.GRAD_A, Ui.GRAD_B, Ui.dp(this, 100)) : Ui.pill(0xFFF1F3F7, 0, this));
        }
        empty.setVisibility(shown.isEmpty() ? View.VISIBLE : View.GONE);
        empty.setText(all.isEmpty()
                ? "还没有下载好的视频或音频\n\n在“下载”里下载，或者\n点这里去 DM 浏览器找视频"
                : "这里没有");
        adapter.notifyDataSetChanged();
    }

    private ArrayList<String> playlist() {
        ArrayList<String> l = new ArrayList<>();
        for (Item it : shown) l.add(it.file.getAbsolutePath());
        return l;
    }

    private void play(Item it) { PlayerActivity.playFile(this, it.file, playlist()); }

    private void menu(Item it) {
        List<String> items = new ArrayList<>();
        List<Runnable> acts = new ArrayList<>();
        items.add("播放"); acts.add(() -> play(it));
        // 下载这个视频的网页：用 DM 浏览器打开
        String page = it.task != null ? it.task.headers.get("Referer") : null;
        if (page != null && page.startsWith("http")) {
            items.add("用浏览器访问下载页面"); acts.add(() -> openInBrowser(page));
        } else if (it.task != null && it.task.url.startsWith("http")) {
            String site = siteOf(it.task.url);
            items.add("用浏览器访问下载网站（" + Uri.parse(site).getHost() + "）"); acts.add(() -> openInBrowser(site));
        }
        if (it.task != null) { items.add("复制下载地址"); acts.add(() -> Actions.copy(this, it.task.url, "下载地址已复制")); }
        items.add("用其他应用打开"); acts.add(() -> {
            try { startActivity(Intent.createChooser(Actions.viewIntent(this, it.file), "打开方式")); } catch (Exception ignored) { }
        });
        items.add("分享"); acts.add(() -> {
            Intent i = new Intent(Intent.ACTION_SEND).setType(FilesProvider.mimeOf(it.file.getName()))
                    .putExtra(Intent.EXTRA_STREAM, FilesProvider.uriFor(it.file)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(i, "分享"));
        });
        if (pos.getInt("pos:" + it.file.getAbsolutePath(), 0) > 0) {
            items.add("从头播放"); acts.add(() -> { pos.edit().remove("pos:" + it.file.getAbsolutePath()).apply(); play(it); });
        }
        items.add("删除…"); acts.add(() -> askDelete(Collections.singletonList(it)));
        new AlertDialog.Builder(this).setTitle(it.file.getName()).setItems(items.toArray(new String[0]), (d, w) -> acts.get(w).run()).show();
    }

    private void openInBrowser(String url) {
        startActivity(new Intent(this, BrowserActivity.class).putExtra("url", url).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
    }

    private static String siteOf(String url) {
        Uri u = Uri.parse(url);
        return u.getScheme() + "://" + u.getHost() + "/";
    }

    private void askUrl() {
        EditText in = new EditText(this);
        in.setHint("https://… 视频地址（mp4、m3u8 等）");
        in.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 20), Ui.dp(this, 8), Ui.dp(this, 20), 0);
        box.addView(in);
        new AlertDialog.Builder(this).setTitle("播放网络视频").setView(box)
                .setNegativeButton("取消", null)
                .setPositiveButton("播放", (d, w) -> {
                    String u = Util.normalizeUrl(in.getText().toString()); // 没写 http:// 的自动补上
                    if (u == null) Toast.makeText(this, "这不像是一个视频地址", Toast.LENGTH_SHORT).show();
                    else PlayerActivity.playUrl(this, u, null, new HashMap<String, String>());
                }).show();
    }

    private final class Adapter extends BaseAdapter {
        @Override public int getCount() { return shown.size(); }
        @Override public Object getItem(int i) { return shown.get(i); }
        @Override public long getItemId(int i) { return i; }

        @Override
        public View getView(int i, View convert, ViewGroup parent) {
            Item it = shown.get(i);
            LibraryActivity a = LibraryActivity.this;
            boolean sel = selecting && selected.contains(it.file.getAbsolutePath());
            boolean audio = isAudio(it.file.getName());
            LinearLayout row = Ui.row(a);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setBackground(Ui.card(a, sel ? 0xFFE3EDFF : Color.WHITE));
            row.setElevation(Ui.dp(a, 1));
            row.setPadding(Ui.dp(a, 10), Ui.dp(a, 10), Ui.dp(a, 4), Ui.dp(a, 10));
            if (selecting) {
                android.widget.CheckBox cb = new android.widget.CheckBox(a);
                cb.setChecked(sel);
                cb.setClickable(false);
                cb.setFocusable(false);
                row.addView(cb);
            }
            // 左边：缩略图（16:9 圆角），右下角时长，下面看过的进度
            FrameLayout thumbBox = new FrameLayout(a);
            android.graphics.drawable.GradientDrawable ph = audio
                    ? Ui.gradient(0xFF8B5CF6, 0xFFEC4899, Ui.dp(a, 10))
                    : Ui.gradient(0xFF334155, 0xFF1E293B, Ui.dp(a, 10));
            thumbBox.setBackground(ph);
            thumbBox.setClipToOutline(true);
            android.widget.ImageView img = new android.widget.ImageView(a);
            img.setScaleType(android.widget.ImageView.ScaleType.CENTER_CROP);
            thumbBox.addView(img, new FrameLayout.LayoutParams(-1, -1));
            TextView icon = Ui.text(a, audio ? "♪" : "▶", audio ? 26 : 20, 0xCCFFFFFF, true);
            icon.setGravity(Gravity.CENTER);
            thumbBox.addView(icon, new FrameLayout.LayoutParams(-1, -1));
            TextView dur = Ui.text(a, "", 10, Color.WHITE, true);
            dur.setPadding(Ui.dp(a, 5), Ui.dp(a, 1), Ui.dp(a, 5), Ui.dp(a, 1));
            dur.setBackground(Ui.round(0xB3000000, Ui.dp(a, 4)));
            dur.setVisibility(View.GONE);
            FrameLayout.LayoutParams dl = new FrameLayout.LayoutParams(-2, -2, Gravity.END | Gravity.BOTTOM);
            dl.setMargins(0, 0, Ui.dp(a, 5), Ui.dp(a, 6));
            thumbBox.addView(dur, dl);
            int p = pos.getInt("pos:" + it.file.getAbsolutePath(), 0);
            long total = Thumbs.duration(a, it.file);
            if (total <= 0) total = pos.getInt("dur:" + it.file.getAbsolutePath(), 0);
            if (p > 0 && total > 0) {
                android.widget.ProgressBar pb = new android.widget.ProgressBar(a, null, android.R.attr.progressBarStyleHorizontal);
                pb.setMax(1000);
                pb.setProgressDrawable(Ui.progressDrawable(a, Ui.GRAD_A, 0xFFEC4899, 0x66FFFFFF, 0));
                pb.setProgress((int) Math.min(1000, (long) p * 1000 / total));
                thumbBox.addView(pb, new FrameLayout.LayoutParams(-1, Ui.dp(a, 3), Gravity.BOTTOM));
            }
            row.addView(thumbBox, Ui.margins(Ui.lp(Ui.dp(a, 118), Ui.dp(a, 66)), a, 0, 0, 12, 0));
            Thumbs.load(a, it.file, img, dur);
            img.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> icon.setVisibility(img.getDrawable() != null ? View.GONE : View.VISIBLE));

            // 右边：标题（两行）、大小 · 日期、看到哪里
            LinearLayout mid = Ui.col(a);
            TextView name = Ui.text(a, it.file.getName().replaceAll("\\.[^.]+$", ""), 14, Ui.TEXT, true);
            name.setMaxLines(2);
            name.setEllipsize(android.text.TextUtils.TruncateAt.END);
            name.setLineSpacing(Ui.dp(a, 1), 1f);
            mid.addView(name);
            String ext = Util.extOf(it.file.getName()).toUpperCase(java.util.Locale.ROOT);
            String date = new java.text.SimpleDateFormat("M月d日", java.util.Locale.CHINA).format(new java.util.Date(it.file.lastModified()));
            mid.addView(Ui.text(a, ext + " · " + Util.fmtBytes(it.file.length()) + " · " + date, 11, Ui.MUTED, false), Ui.margins(Ui.lp(-2, -2), a, 0, 4, 0, 0));
            if (p > 0) {
                TextView seen = Ui.text(a, "看到 " + PlayerActivity.fmt(p) + (total > 0 ? " / " + PlayerActivity.fmt(total) : ""), 11, Ui.ACCENT, true);
                seen.setPadding(Ui.dp(a, 7), Ui.dp(a, 1), Ui.dp(a, 7), Ui.dp(a, 1));
                seen.setBackground(Ui.pill(0xFFEAF1FF, 0, a));
                mid.addView(seen, Ui.margins(Ui.lp(-2, -2), a, 0, 5, 0, 0));
            }
            row.addView(mid, Ui.lp(0, -2, 1));
            ImageButton more = new ImageButton(a);
            more.setImageResource(R.drawable.ic_more);
            more.setColorFilter(0xFF8A94A6);
            more.setBackground(null);
            more.setFocusable(false);
            more.setContentDescription("更多");
            more.setOnClickListener(v -> menu(it)); // 更多：访问下载页面、用其他应用打开、分享、从头播放、删除
            more.setVisibility(selecting ? View.GONE : View.VISIBLE);
            row.addView(more, Ui.lp(Ui.dp(a, 40), Ui.dp(a, 44)));
            LinearLayout wrap = Ui.col(a);
            wrap.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
            wrap.setPadding(Ui.dp(a, 12), Ui.dp(a, 5), Ui.dp(a, 12), Ui.dp(a, 5));
            wrap.addView(row);
            return wrap;
        }
    }

    @SuppressWarnings("unused")
    private static Map<String, String> none() { return new HashMap<>(); }
}
