package com.dm.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Bundle;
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

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        pos = getSharedPreferences("player", MODE_PRIVATE);
        LinearLayout page = Ui.col(this);
        page.setBackgroundColor(0xFFF5F6F8);

        LinearLayout bar = Ui.topBar(this, "");
        bar.removeAllViews();
        LinearLayout titles = Ui.col(this);
        titles.addView(Ui.text(this, "DM 播放器", 20, Color.WHITE, true));
        subtitle = Ui.text(this, "", 12, 0xCCFFFFFF, false);
        titles.addView(subtitle);
        bar.addView(titles, Ui.lp(0, -2, 1));
        TextView openUrl = Ui.text(this, "播放网址", 14, Color.WHITE, true);
        openUrl.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        openUrl.setOnClickListener(v -> askUrl());
        bar.addView(openUrl);
        page.addView(bar);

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
        adapter = new Adapter();
        lv.setAdapter(adapter);
        lv.setOnItemClickListener((p, v, i, id) -> play(shown.get(i)));
        lv.setOnItemLongClickListener((p, v, i, id) -> { menu(shown.get(i)); return true; });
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
    protected void onResume() {
        super.onResume();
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
        File[] files = DmApp.downloadDir().listFiles();
        if (files != null) for (File f : files) {
            if (f.isFile() && PlayerActivity.isMedia(f.getName()) && !seen.contains(f.getAbsolutePath())) {
                Item it = new Item();
                it.file = f;
                all.add(it);
            }
        }
        Collections.sort(all, (x, y) -> Long.compare(y.file.lastModified(), x.file.lastModified()));
        render();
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
            t.setTextColor(on ? Ui.ACCENT : Ui.TEXT);
            t.setBackground(on ? Ui.round(0xFFE8F0FE, Ui.dp(this, 16)) : null);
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
        items.add("删除文件…"); acts.add(() -> new AlertDialog.Builder(this)
                .setMessage("删除“" + it.file.getName() + "”？删除后无法恢复。")
                .setNegativeButton("取消", null)
                .setPositiveButton("删除", (d, w) -> {
                    if (it.task != null) Actions.bg(() -> DmApp.get().manager().remove(Collections.singletonList(it.task.id), true));
                    else it.file.delete();
                    pos.edit().remove("pos:" + it.file.getAbsolutePath()).apply();
                    all.remove(it);
                    render();
                }).show());
        new AlertDialog.Builder(this).setTitle(it.file.getName()).setItems(items.toArray(new String[0]), (d, w) -> acts.get(w).run()).show();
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
                    List<String> u = Util.findUrls(in.getText().toString());
                    if (u.isEmpty()) Toast.makeText(this, "请输入以 http:// 或 https:// 开头的地址", Toast.LENGTH_SHORT).show();
                    else PlayerActivity.playUrl(this, u.get(0), null, new HashMap<String, String>());
                }).show();
    }

    private final class Adapter extends BaseAdapter {
        @Override public int getCount() { return shown.size(); }
        @Override public Object getItem(int i) { return shown.get(i); }
        @Override public long getItemId(int i) { return i; }

        @Override
        public View getView(int i, View convert, ViewGroup parent) {
            Item it = shown.get(i);
            LinearLayout row = Ui.row(LibraryActivity.this);
            row.setBackgroundColor(Color.WHITE);
            row.setPadding(Ui.dp(LibraryActivity.this, 14), Ui.dp(LibraryActivity.this, 12), Ui.dp(LibraryActivity.this, 10), Ui.dp(LibraryActivity.this, 12));
            FrameLayout badge = new FrameLayout(LibraryActivity.this);
            badge.addView(Ui.extBadge(LibraryActivity.this, it.file.getName()), new FrameLayout.LayoutParams(-1, -1));
            row.addView(badge, Ui.margins(Ui.lp(Ui.dp(LibraryActivity.this, 40), Ui.dp(LibraryActivity.this, 28)), LibraryActivity.this, 0, 0, 12, 0));
            LinearLayout mid = Ui.col(LibraryActivity.this);
            TextView name = Ui.text(LibraryActivity.this, it.file.getName(), 15, Ui.TEXT, true);
            Ui.ellipsizeMiddle(name);
            mid.addView(name);
            int p = pos.getInt("pos:" + it.file.getAbsolutePath(), 0);
            String info = Util.fmtBytes(it.file.length()) + (p > 0 ? " · 上次看到 " + PlayerActivity.fmt(p) : "");
            mid.addView(Ui.text(LibraryActivity.this, info, 12, p > 0 ? Ui.ACCENT : Ui.MUTED, false));
            row.addView(mid, Ui.lp(0, -2, 1));
            ImageButton playBtn = new ImageButton(LibraryActivity.this);
            playBtn.setImageResource(R.drawable.ic_play);
            playBtn.setBackground(null);
            playBtn.setFocusable(false);
            playBtn.setOnClickListener(v -> play(it));
            row.addView(playBtn, Ui.lp(Ui.dp(LibraryActivity.this, 44), Ui.dp(LibraryActivity.this, 44)));
            LinearLayout wrap = Ui.col(LibraryActivity.this);
            wrap.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
            wrap.addView(row);
            wrap.addView(Ui.divider(LibraryActivity.this));
            return wrap;
        }
    }

    @SuppressWarnings("unused")
    private static Map<String, String> none() { return new HashMap<>(); }
}
