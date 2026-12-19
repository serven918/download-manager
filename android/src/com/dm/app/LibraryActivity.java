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
        boolean hid; // 已隐藏（在隐藏文件夹里，相册看不到）
    }

    private final List<Item> all = new ArrayList<>();
    private final List<Item> shown = new ArrayList<>();
    // 列表里显示的每一行：按名字归组后，一组是一行（点开后下面是这一组的每一集）
    private static final class Row {
        Item item;            // 一个视频（组标题时是 null）
        String group;         // 组名（“末世”）
        List<Item> members;   // 组里的视频
        boolean child;        // 展开后组里的一集
    }
    private final List<Row> rows = new ArrayList<>();
    private final java.util.Set<String> openGroups = new java.util.HashSet<>();
    private TextView foldBtn;
    private final List<Item> hiddenItems = new ArrayList<>(); // 已隐藏的视频
    private TextView hideBtn; // 多选栏里的“隐藏 / 恢复”
    private boolean unlocked;   // 已输入隐藏密码（离开播放器界面后重新上锁；去播放视频不算离开）
    private boolean keepUnlock;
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
        final SharedPreferences pm = pos;
        new Thread(() -> Progress.migrate(pm), "DM-进度整理").start(); // 旧的进度补记按文件指纹的一份
        LinearLayout page = Ui.col(this);
        if (Ui.soft) Ui.pageBg(page); else page.setBackgroundColor(0xFFF5F6F8);

        LinearLayout bar = Ui.topBar(this, "");
        bar.removeAllViews();
        normalBar = bar;
        LinearLayout titles = Ui.col(this);
        titles.addView(Ui.text(this, "DM 播放器", 20, Color.WHITE, true));
        subtitle = Ui.text(this, "", 12, 0xCCFFFFFF, false);
        titles.addView(subtitle);
        bar.addView(titles, Ui.lp(0, -2, 1));
        bar.addView(barBtn("快传", v -> startActivity(new Intent(this, QuickActivity.class)))); // 内网快传：和电脑互相传视频
        bar.addView(barBtn("导入", v -> askImport()));
        bar.addView(barBtn("多选", v -> setSelecting(true)));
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
        hideBtn = barBtn("隐藏", v -> {
            List<Item> l = new ArrayList<>();
            for (Item it : shown) if (selected.contains(it.file.getAbsolutePath())) l.add(it);
            if (l.isEmpty()) { Tr.toast(this, "请先勾选视频", Toast.LENGTH_SHORT).show(); return; }
            if ("hidden".equals(filter)) restore(l); else askHide(l);
        });
        sb.addView(hideBtn);
        sb.addView(barBtn("快传", v -> {
            ArrayList<String> l = new ArrayList<>();
            for (Item it : shown) if (selected.contains(it.file.getAbsolutePath())) l.add(it.file.getAbsolutePath());
            if (l.isEmpty()) { Tr.toast(this, "请先勾选要发的视频", Toast.LENGTH_SHORT).show(); return; }
            startActivity(new Intent(this, QuickActivity.class).putStringArrayListExtra(QuickActivity.EXTRA_FILES, l));
            setSelecting(false);
        }));
        sb.addView(barBtn("删除", v -> {
            List<Item> l = new ArrayList<>();
            for (Item it : shown) if (selected.contains(it.file.getAbsolutePath())) l.add(it);
            if (l.isEmpty()) Tr.toast(this, "请先勾选要删除的", Toast.LENGTH_SHORT).show();
            else askDelete(l);
        }));
        sb.addView(barBtn("取消", v -> setSelecting(false)));
        sb.setVisibility(View.GONE);
        page.addView(sb);

        LinearLayout tabBar = Ui.row(this);
        tabBar.setPadding(Ui.dp(this, 8), Ui.dp(this, 8), Ui.dp(this, 8), Ui.dp(this, 8)); // 一行放得下：全部、视频、音频、看过、隐藏、🔄、收起
        tabBar.setBackgroundColor(Ui.soft ? Color.TRANSPARENT : Color.WHITE);
        String[][] f = {{"all", "全部"}, {"video", "视频"}, {"audio", "音频"}, {"recent", "看过"}, {"hidden", "隐藏"}};
        for (String[] x : f) {
            TextView t = Ui.text(this, x[1], 14, Ui.TEXT, false);
            t.setPadding(Ui.dp(this, 10), Ui.dp(this, 6), Ui.dp(this, 10), Ui.dp(this, 6));
            t.setTag(x[0]);
            t.setOnClickListener(v -> {
                String want = (String) v.getTag();
                Runnable go = () -> { filter = want; if (selecting) setSelecting(false); render(); };
                // 打开“隐藏”：设置了密码就要先输入密码
                if ("hidden".equals(want) && !unlocked && HideLock.hasPassword(this)) HideLock.unlock(this, () -> { unlocked = true; go.run(); });
                else go.run();
            });
            chips.add(t);
            tabBar.addView(t, Ui.margins(Ui.lp(-2, -2), this, 0, 0, 4, 0));
        }
        // “展开”前面：刷新，马上查所有连续剧有没有新出的集（平时每天自动查 4 次）
        TextView serBtn = Ui.text(this, Tr.t("更新"), 14, Ui.ACCENT, true);
        serBtn.setPadding(Ui.dp(this, 6), Ui.dp(this, 6), Ui.dp(this, 6), Ui.dp(this, 6));
        serBtn.setBackground(Ui.ripple(this));
        serBtn.setOnClickListener(v -> { SeriesUpdate.adopt(this, groupNames); SeriesUpdate.checkNow(this, this::render); });
        tabBar.addView(serBtn, Ui.margins(Ui.lp(-2, -2), this, 2, 0, 0, 0));
        // “隐藏”后面：收起 / 展开列表里所有的组
        foldBtn = Ui.text(this, "收起", 14, Ui.ACCENT, true);
        foldBtn.setPadding(Ui.dp(this, 8), Ui.dp(this, 6), Ui.dp(this, 8), Ui.dp(this, 6));
        foldBtn.setBackground(Ui.ripple(this));
        foldBtn.setOnClickListener(v -> foldAll());
        tabBar.addView(foldBtn, Ui.margins(Ui.lp(-2, -2), this, 0, 0, 0, 0));
        // 筛选项多，窄屏手机可以左右滑动
        android.widget.HorizontalScrollView tabScroll = new android.widget.HorizontalScrollView(this);
        tabScroll.setHorizontalScrollBarEnabled(false);
        tabScroll.setBackgroundColor(Ui.soft ? Color.TRANSPARENT : Color.WHITE);
        tabScroll.addView(tabBar);
        page.addView(tabScroll);
        page.addView(Ui.divider(this));

        FrameLayout box = new FrameLayout(this);
        ListView lv = new ListView(this);
        lv.setDivider(null);
        lv.setClipToPadding(false);
        lv.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 12));
        lv.setSelector(new android.graphics.drawable.ColorDrawable(0));
        adapter = new Adapter();
        lv.setAdapter(adapter);
        lv.setOnItemClickListener((p, v, i, id) -> {
            Row r = rows.get(i);
            if (r.group != null) { if (selecting) toggleGroup(r.members); else toggleOpen(r.group); return; }
            if (selecting) toggle(r.item); else play(r.item);
        });
        lv.setOnItemLongClickListener((p, v, i, id) -> {
            // 长按：进入多选并选中这一项（组：选中整组）
            Row r = rows.get(i);
            if (!selecting) setSelecting(true);
            if (r.group != null) toggleGroup(r.members); else toggle(r.item);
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
        HideLock.firstRun(this, null); // 第一次打开播放器：提醒设置隐藏密码和管理密码（只提醒一次）
        // 连续剧更新：每天查 4 次网页上有没有新出的集，有就在“展开”前面提示
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> { if (!isFinishing()) { SeriesUpdate.adopt(this, groupNames); SeriesUpdate.checkDue(this, this::render); } }, 3000);
    }

    @Override
    protected void onPause() {
        super.onPause();
        DmApp.get().manager().removeListener(this);
    }

    @Override
    protected void onStop() {
        super.onStop();
        // 离开播放器界面（回桌面、切到别的界面）：重新上锁，隐藏的视频不再显示
        if (!keepUnlock && HideLock.hasPassword(this)) {
            unlocked = false;
            if ("hidden".equals(filter)) { filter = "all"; if (selecting) setSelecting(false); render(); }
        }
        keepUnlock = false;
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
        // “导入 → 加入手机里所有视频”：不复制，直接显示手机里原来的视频（新拍、新下的也会出现）
        if (pos.getBoolean("phoneVideos", false) && canReadVideos()) {
            for (String p : phoneVideos()) {
                if (seen.contains(p) || hidden.contains(p) || p.startsWith(DmApp.downloadDir().getAbsolutePath() + "/")) continue;
                File f = new File(p);
                if (!f.isFile()) continue;
                Item it = new Item();
                it.file = f;
                all.add(it);
                seen.add(p);
            }
        }
        File[] files = DmApp.downloadDir().listFiles();
        if (files != null) for (File f : files) {
            if (f.isFile() && PlayerActivity.isMedia(f.getName()) && !seen.contains(f.getAbsolutePath()) && !hidden.contains(f.getAbsolutePath())) {
                Item it = new Item();
                it.file = f;
                all.add(it);
            }
        }
        hiddenItems.clear();
        File[] hf = hiddenDir().listFiles();
        if (hf != null) for (File f : hf) {
            if (f.isFile() && PlayerActivity.isMedia(f.getName())) {
                if (pos.getStringSet("hidden", java.util.Collections.<String>emptySet()).contains(f.getAbsolutePath())) continue; // 从隐藏列表里去掉了的
                Item it = new Item();
                it.file = f;
                it.hid = true;
                hiddenItems.add(it);
            }
        }
        SharedPreferences pp = getSharedPreferences("player", MODE_PRIVATE);
        // 默认按文件名（第1集、第2集…）；以前的版本默认是“最新下载的在最下面”，升级时改成按文件名一次
        if (!pp.getBoolean("sortNameV2", false)) pp.edit().putBoolean("sortNameV2", true).putString("librarySort", "name").apply();
        String sort = pp.getString("librarySort", "name");
        sortItems(all, sort);
        sortItems(hiddenItems, sort);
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
        if (on && shown.isEmpty()) { Tr.toast(this, "这里没有视频", Toast.LENGTH_SHORT).show(); setSelecting(false); return; }
        hideBtn.setText("hidden".equals(filter) ? "恢复" : "隐藏");
        if (on) Tr.toast(this, "hidden".equals(filter) ? "点视频勾选，可以一次恢复或删除多个" : "点视频勾选，可以一次隐藏或删除多个", Toast.LENGTH_SHORT).show();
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

    /** 这个文件对应的下载任务：按现在的位置找，隐藏了的按隐藏前原来的位置找 */
    String taskIdFor(File f) {
        String p = f.getAbsolutePath();
        String orig = getSharedPreferences("hiddenMap", MODE_PRIVATE).getString(f.getName(), null);
        for (Task t : DmApp.get().manager().list()) {
            String tp = new File(t.dir, t.filename).getAbsolutePath();
            if (tp.equals(p) || tp.equals(orig)) return t.id;
        }
        return null;
    }

    /** 删除：可选只从列表里移除（文件留在手机上），或连文件一起删除 */
    private void askDelete(List<Item> list) {
        int files = 0;
        for (Item it : list) if (it.file.exists()) files++;
        Actions.askDelete3(this, "删除 " + list.size() + " 个",
                (list.size() == 1 ? "“" + list.get(0).file.getName() + "”\n" : "") + "“只从列表删除”文件还在；“连文件一起删除”会把文件从手机里删掉，删除后无法恢复。",
                files, "只从列表删除", (delFiles) -> {
                    List<String> ids = new ArrayList<>(), keepFileIds = new ArrayList<>();
                    Set<String> hidden = new HashSet<>(pos.getStringSet("hidden", new HashSet<String>()));
                    SharedPreferences.Editor ed = pos.edit();
                    int notDeleted = 0;
                    for (Item it : list) {
                        String path = it.file.getAbsolutePath();
                        String tid = it.task != null ? it.task.id : taskIdFor(it.file);
                        if (it.hid) {
                            // 隐藏的视频：文件已经挪进隐藏文件夹，自己删文件；下载列表里的任务一起去掉；马上从隐藏列表里消失
                            if (delFiles) {
                                if (!it.file.delete() && it.file.exists()) { notDeleted++; hidden.add(path); } else DmApp.mediaChanged(this, path);
                                getSharedPreferences("hiddenMap", MODE_PRIVATE).edit().remove(it.file.getName()).apply();
                            } else hidden.add(path);
                            if (tid != null) keepFileIds.add(tid);
                            hiddenItems.remove(it);
                        }
                        else if (tid != null) ids.add(tid);
                        else if (delFiles) {
                            // 手机里其他应用的视频（“加入手机里所有视频”）：安卓 11 以上 DM 没权限删，改成只从列表去掉
                            if (!it.file.delete() && it.file.exists()) { notDeleted++; hidden.add(path); } else DmApp.mediaChanged(this, path);
                        }
                        else hidden.add(path); // 文件夹里的文件：只是不在列表里显示
                        Progress.forget(ed, path);
                        all.remove(it);
                    }
                    ed.putStringSet("hidden", hidden).apply();
                    if (!ids.isEmpty()) Actions.bg(() -> DmApp.get().manager().remove(ids, delFiles));
                    if (!keepFileIds.isEmpty()) Actions.bg(() -> DmApp.get().manager().remove(keepFileIds, false));
                    if (!ids.isEmpty() || !keepFileIds.isEmpty()) com.dm.core.DmLog.w("播放器列表删除：下载列表里的任务也一起去掉 " + (ids.size() + keepFileIds.size()) + " 个");
                    if (notDeleted > 0) Tr.toast(this, "有 " + notDeleted + " 个是其他应用的视频，DM 没有权限删除文件，已从列表去掉（文件还在手机里）", Toast.LENGTH_LONG).show();
                    else Tr.toast(this, (delFiles ? "已删除 " : "已从列表移除 ") + list.size() + " 个", Toast.LENGTH_SHORT).show();
                    if (selecting) setSelecting(false); else render();
                    render();
                });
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

    /** 列表里所有组的名字（查连续剧更新时，从下载记录里找以前下的剧的网页） */
    private final java.util.Map<String, Integer> groupNames = new java.util.HashMap<>();

    private void render() {
        shown.clear();
        int v = 0, a = 0;
        if ("hidden".equals(filter)) shown.addAll(hiddenItems);
        else for (Item it : all) {
            boolean audio = isAudio(it.file.getName());
            boolean ok = "all".equals(filter) || ("video".equals(filter) && !audio) || ("audio".equals(filter) && audio)
                    || ("recent".equals(filter) && Progress.seen(pos, it.file) > 0); // 看过的（看完了的也算）
            if (ok) shown.add(it);
        }
        for (Item it : all) { if (isAudio(it.file.getName())) a++; else v++; }
        subtitle.setText(v + " 个视频 · " + a + " 个音频" + (hiddenItems.isEmpty() ? "" : " · " + hiddenItems.size() + " 个隐藏"));
        for (TextView t : chips) {
            boolean on = t.getTag().equals(filter);
            // 筛选：选中的是蓝紫渐变胶囊 + 白字，其他是浅灰胶囊
            t.setTextColor(on ? Color.WHITE : 0xFF4E5969);
            t.setBackground(on ? Ui.gradient(Ui.GRAD_A, Ui.GRAD_B, Ui.dp(this, 100)) : Ui.pill(Ui.CHIP, 0, this));
        }
        buildRows();
        empty.setVisibility(shown.isEmpty() ? View.VISIBLE : View.GONE);
        empty.setText(all.isEmpty()
                ? "还没有视频或音频\n\n点右上角“导入”，把手机里的视频导进来\n或者点这里去 DM 浏览器找视频"
                : "hidden".equals(filter) ? "没有隐藏的视频\n\n点右上角“多选”勾选视频，再点“隐藏”\n隐藏后手机相册里就看不到了" : "这里没有");
        adapter.notifyDataSetChanged();
    }

    /** 播放器的上一个 / 下一个：按列表显示的顺序（同一组按集数） */
    private ArrayList<String> playlist() {
        ArrayList<String> l = new ArrayList<>();
        for (Item it : ordered.isEmpty() ? shown : ordered) l.add(it.file.getAbsolutePath());
        return l;
    }
    private final List<Item> ordered = new ArrayList<>(); // 归组后的顺序（组里按集数）

    // ================= 改名 =================
    /** 单个视频改名：只改前面的名字，扩展名不变 */
    /** 来源：从哪个网站下的（网站名取 DM 浏览器浏览记录里那个网页的标题最后一段，例如“黄果短剧”）；没有下载记录写“快传收到或导入” */
    private String srcOf(String url, String page) {
        String p = !page.isEmpty() ? page : url;
        if (p.isEmpty()) return Tr.t("快传收到或导入的文件");
        String host = android.net.Uri.parse(p).getHost();
        String site = "";
        try {
            org.json.JSONArray h = new org.json.JSONArray(getSharedPreferences("browser", MODE_PRIVATE).getString("history", "[]"));
            for (int i = 0; i < h.length() && site.isEmpty(); i++) {
                org.json.JSONObject o = h.optJSONObject(i);
                if (o == null || host == null || !host.equals(android.net.Uri.parse(o.optString("url")).getHost())) continue;
                String[] parts = o.optString("title").split("\\s+[|｜\\-—–_]\\s+");
                if (parts.length > 1) site = parts[parts.length - 1].trim();
            }
        } catch (Exception ignored) { }
        return Tr.t("网页下载 · ") + (site.isEmpty() ? (host == null ? p : host) : site + "（" + host + "）");
    }

    /** 属性：名字、来源、文件位置、大小、下载地址、视频网页（下载地址和视频网页从下载记录里找） */
    private void showProps(Item it) {
        String name = it.file.getName();
        String url = "", page = "";
        try {
            for (com.dm.core.Task t : DmApp.get().manager().list()) {
                if (t.filename != null && t.filename.equalsIgnoreCase(name)) { url = t.url == null ? "" : t.url; String r = t.headers == null ? null : t.headers.get("Referer"); page = r == null ? "" : r; break; }
            }
        } catch (Exception ignored) { }
        final String fu = url, fp = page;
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 20), Ui.dp(this, 8), Ui.dp(this, 20), 0);
        String[][] rows = {{"名字", name}, {"来源", srcOf(fu, fp)}, {"文件位置", it.file.getAbsolutePath()}, {"大小", com.dm.core.Util.fmtBytes(it.file.length())}, {"下载地址", fu.isEmpty() ? "—" : fu}, {"视频网页", fp.isEmpty() ? "—" : fp}};
        for (String[] r : rows) {
            box.addView(Ui.text(this, Tr.t(r[0]), 12, Ui.MUTED, false), Ui.margins(Ui.lp(-1, -2), this, 0, 8, 0, 2));
            TextView v = Ui.text(this, r[1], 14, Ui.TEXT, false);
            v.setTextIsSelectable(true);
            box.addView(v, Ui.lp(-1, -2));
        }
        android.widget.ScrollView sv = new android.widget.ScrollView(this);
        sv.addView(box);
        android.app.AlertDialog.Builder b = new Tr.Builder(this).setTitle("属性").setView(sv).setNegativeButton("关闭", null);
        android.content.ClipboardManager cm = (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (!fu.isEmpty()) b.setNeutralButton("复制下载地址", (d, w) -> { cm.setPrimaryClip(android.content.ClipData.newPlainText("url", fu)); Tr.toast(this, "已复制下载地址", Toast.LENGTH_SHORT).show(); });
        if (!fp.isEmpty()) b.setPositiveButton("打开视频网页", (d, w) -> startActivity(new android.content.Intent(this, BrowserActivity.class).putExtra("url", fp)));
        b.show();
    }

    private void askRename(Item it) {
        String full = it.file.getName();
        String ext = Util.extOf(full);
        String stem = ext.isEmpty() ? full : full.substring(0, full.length() - ext.length() - 1);
        nameDialog("改名", stem, ext.isEmpty() ? "" : "." + ext, (n) -> {
            String nn = n + (ext.isEmpty() ? "" : "." + ext);
            Runnable go = () -> {
                String r = renameItem(it, nn, true);
                if (r != null) Tr.toast(this, r, Toast.LENGTH_LONG).show(); else Tr.toast(this, "已改名", Toast.LENGTH_SHORT).show();
                reload();
            };
            if (clash(it, nn)) askReplace(java.util.Collections.singletonList(nn), false, go, null); else go.run();
        });
    }

    /** 整组改名：“《西游记》”改成“西游记”，组里的“《西游记》1、2…”都变成“西游记-第1集、西游记-第2集…” */
    private void askRenameGroup(String key, List<Item> members) {
        // 组名不变也照样整理：“小李 - 1”→“小李-第1集”
        nameDialog("整组改名（" + members.size() + " 个）", key, "", true, (n) -> {
            List<Item> todo = new ArrayList<>();
            List<String> names = new ArrayList<>(), clashes = new ArrayList<>();
            for (Item it : members) {
                String nn = com.dm.core.Series.renameInGroup(it.file.getName(), key, n);
                if (nn == null || nn.equals(it.file.getName())) continue;
                todo.add(it);
                names.add(nn);
                if (clash(it, nn)) clashes.add(nn);
            }
            java.util.function.Consumer<Boolean> go = (replace) -> {
                int ok = 0;
                List<String> bad = new ArrayList<>();
                for (int k = 0; k < todo.size(); k++) {
                    String r = renameItem(todo.get(k), names.get(k), replace);
                    if (r == null) ok++; else bad.add(todo.get(k).file.getName() + "：" + r);
                }
                if (openGroups.remove(key)) { openGroups.add(n); pos.edit().putStringSet("openGroups", new java.util.HashSet<>(openGroups)).apply(); }
                com.dm.core.DmLog.w("整组改名：" + key + " → " + n + "，改了 " + ok + " 个" + (replace ? "（同名的旧文件删掉了）" : "") + (bad.isEmpty() ? "" : "，没改：" + bad));
                if (bad.isEmpty()) Tr.toast(this, "已改名 " + ok + " 个", Toast.LENGTH_SHORT).show();
                else new Tr.Builder(this).setTitle("有 " + bad.size() + " 个没改").setMessage(android.text.TextUtils.join("\n", bad)).setPositiveButton("知道了", null).show();
                reload();
            };
            if (clashes.isEmpty()) go.accept(false);
            else askReplace(clashes, clashes.size() < todo.size(), () -> go.accept(true), () -> go.accept(false));
        });
    }

    /** 新名字已经有别的文件占着（大小写不同的算同一个文件，不算） */
    private boolean clash(Item it, String newName) {
        if (newName.equalsIgnoreCase(it.file.getName())) return false;
        return new File(it.file.getParentFile(), newName).exists();
    }

    /**
     * 新名字已经有同名文件（多半是以前直接卸载 DM 时没删掉、重新安装后又显示出来的重复旧文件）：
     * 问一下要不要删掉旧文件再改名。skipOthers 不为空时多一个“只改其他的”。
     */
    private void askReplace(List<String> names, boolean canSkip, Runnable replace, Runnable skipOthers) {
        int show = Math.min(names.size(), 12);
        String list = android.text.TextUtils.join("\n", names.subList(0, show)) + (names.size() > show ? "\n…" : "");
        android.app.AlertDialog.Builder b = new Tr.Builder(this).setTitle(names.size() + Tr.t(" 个新名字已经有同名的文件"))
                .setMessage(Tr.t("这些同名的文件多半是以前直接卸载 DM 时没删掉、重新安装后又显示出来的旧文件。删掉这些旧文件，再改名？删掉后不能恢复。") + "\n\n" + list)
                .setNegativeButton("取消", null)
                .setPositiveButton("删掉旧文件并改名", (d, w) -> replace.run());
        if (canSkip && skipOthers != null) b.setNeutralButton("只改其他的", (d, w) -> skipOthers.run());
        b.show();
    }

    /** 改名输入框：后面显示不能改的扩展名 */
    private void nameDialog(String title, String value, String suffix, java.util.function.Consumer<String> done) { nameDialog(title, value, suffix, false, done); }

    /** allowSame：名字没改也执行（整组改名时用来整理集数前面的“ - ”） */
    private void nameDialog(String title, String value, String suffix, boolean allowSame, java.util.function.Consumer<String> done) {
        android.widget.EditText et = new android.widget.EditText(this);
        et.setSingleLine();
        et.setText(value);
        et.setSelectAllOnFocus(true);
        LinearLayout row = Ui.row(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(Ui.dp(this, 20), Ui.dp(this, 8), Ui.dp(this, 20), 0);
        row.addView(et, Ui.lp(0, -2, 1));
        if (!suffix.isEmpty()) row.addView(Ui.text(this, suffix, 15, Ui.MUTED, false));
        AlertDialog d = new Tr.Builder(this).setTitle(title).setView(row)
                .setNegativeButton("取消", null)
                .setPositiveButton("改名", null).create();
        d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String n = Util.sanitize(et.getText().toString().trim());
            if (n.isEmpty()) { et.setError(Tr.t("名字不能为空")); return; }
            d.dismiss();
            if (allowSame || !n.equals(value)) done.accept(n);
        }));
        if (d.getWindow() != null) d.getWindow().setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE);
        d.show();
        et.requestFocus();
    }

    /**
     * 改一个文件的名字（同一个文件夹里）：DM 下载的连下载列表一起改；看到哪里、已隐藏的原来位置都跟着改。
     * 成功返回 null，失败返回原因。
     */
    private String renameItem(Item it, String newName, boolean replace) {
        File src = it.file, dst = new File(src.getParentFile(), newName);
        if (dst.getName().equals(src.getName())) return null;
        if (clash(it, newName)) {
            if (!replace) return "已经有同名的文件";
            // 用户同意了：先删掉同名的旧文件（看到哪里、已隐藏的记录一起清掉）
            if (!dst.delete()) return "同名的旧文件删不掉（DM 没有权限删除它）";
            DmApp.mediaChanged(this, dst.getAbsolutePath());
            forget(dst);
            com.dm.core.DmLog.w("改名前删掉同名的旧文件：" + dst.getAbsolutePath());
        }
        try {
            if (it.task != null) DmApp.get().manager().rename(it.task.id, newName);
            else if (!src.renameTo(dst)) return "改名失败（可能是其他应用的视频，DM 没有权限）";
        } catch (Exception e) { return e.getMessage(); }
        String sp = src.getAbsolutePath(), dp = dst.getAbsolutePath();
        if (it.task == null) DmApp.mediaChanged(this, sp, dp); // 下载器里的任务改名时下载器自己会通知
        SharedPreferences.Editor pe = pos.edit();
        for (String k : new String[]{"pos:", "dur:"}) {
            int v = pos.getInt(k + sp, 0);
            if (v > 0) pe.putInt(k + dp, v);
            pe.remove(k + sp);
        }
        Set<String> hidden = new HashSet<>(pos.getStringSet("hidden", new HashSet<String>()));
        if (hidden.remove(sp)) { hidden.add(dp); pe.putStringSet("hidden", hidden); }
        pe.apply();
        if (it.hid) {
            // 已隐藏的：记着的原来位置也换成新名字（恢复时用新名字）
            SharedPreferences hm = getSharedPreferences("hiddenMap", MODE_PRIVATE);
            String orig = hm.getString(src.getName(), null);
            SharedPreferences.Editor he = hm.edit().remove(src.getName());
            if (orig != null) he.putString(dst.getName(), new File(new File(orig).getParentFile(), newName).getAbsolutePath());
            he.apply();
        }
        com.dm.core.DmLog.w("改名：" + src.getName() + " → " + newName);
        return null;
    }

    /** 删掉的文件：看到哪里、已隐藏的记录都清掉 */
    private void forget(File f) {
        String p = f.getAbsolutePath();
        Set<String> hidden = new HashSet<>(pos.getStringSet("hidden", new HashSet<String>()));
        SharedPreferences.Editor pe = pos.edit().remove("pos:" + p).remove("dur:" + p);
        if (hidden.remove(p)) pe.putStringSet("hidden", hidden);
        pe.apply();
        if (f.getParentFile() != null && f.getParentFile().equals(hiddenDir())) getSharedPreferences("hiddenMap", MODE_PRIVATE).edit().remove(f.getName()).apply();
    }

    /** 按名字归组：“末世1、末世2、末世3”收成一行“末世”，点开才显示每一集（播放器设置里可以关掉） */
    private void buildRows() {
        rows.clear();
        ordered.clear();
        if (openGroups.isEmpty()) openGroups.addAll(pos.getStringSet("openGroups", new java.util.HashSet<String>()));
        boolean on = pos.getBoolean("groupSeries", true); // “隐藏”里也归组
        List<String> names = new ArrayList<>();
        for (Item it : shown) names.add(it.file.getName());
        List<com.dm.core.Series.Group> gs = on ? com.dm.core.Series.group(names) : null;
        if (gs == null) {
            for (Item it : shown) { Row r = new Row(); r.item = it; rows.add(r); }
            ordered.addAll(shown);
            updateFoldBtn();
            return;
        }
        for (com.dm.core.Series.Group g : gs) {
            if (g.key.isEmpty()) { Row r = new Row(); r.item = shown.get(g.items.get(0)); rows.add(r); ordered.add(r.item); continue; }
            Row h = new Row();
            h.group = g.key;
            groupNames.put(g.key, Math.max(groupNames.containsKey(g.key) ? groupNames.get(g.key) : 0, g.items.size()));
            h.members = new ArrayList<>();
            for (int i : g.items) h.members.add(shown.get(i)); // 已经按集数排好
            ordered.addAll(h.members);
            rows.add(h);
            if (openGroups.contains(g.key)) for (Item it : h.members) { Row r = new Row(); r.item = it; r.child = true; rows.add(r); }
        }
        updateFoldBtn();
    }

    /** “收起 / 展开”：有展开的组就全部收起，都收着就全部展开 */
    private void foldAll() {
        List<String> keys = new ArrayList<>();
        for (Row r : rows) if (r.group != null) keys.add(r.group);
        if (keys.isEmpty()) { Tr.toast(this, "列表里没有可以收起的组", Toast.LENGTH_SHORT).show(); return; }
        boolean anyOpen = false;
        for (String k : keys) if (openGroups.contains(k)) { anyOpen = true; break; }
        if (anyOpen) openGroups.removeAll(keys); else openGroups.addAll(keys);
        pos.edit().putStringSet("openGroups", new java.util.HashSet<>(openGroups)).apply();
        buildRows();
        adapter.notifyDataSetChanged();
    }

    /** 收起 / 展开按钮的字：有展开的组显示“收起”，都收着显示“展开” */
    private void updateFoldBtn() {
        if (foldBtn == null) return;
        boolean anyGroup = false, anyOpen = false;
        for (Row r : rows) if (r.group != null) { anyGroup = true; if (openGroups.contains(r.group)) anyOpen = true; }
        foldBtn.setText(Tr.t(anyOpen ? "收起" : "展开"));
        foldBtn.setAlpha(anyGroup ? 1f : 0.4f);
    }

    private void toggleOpen(String g) {
        if (!openGroups.remove(g)) openGroups.add(g);
        pos.edit().putStringSet("openGroups", new java.util.HashSet<>(openGroups)).apply();
        buildRows();
        adapter.notifyDataSetChanged();
    }

    /** 多选时点组：整组选中 / 取消 */
    private void toggleGroup(List<Item> members) {
        boolean all = true;
        for (Item it : members) if (!selected.contains(it.file.getAbsolutePath())) { all = false; break; }
        for (Item it : members) { String k = it.file.getAbsolutePath(); if (all) selected.remove(k); else selected.add(k); }
        updateSelect();
    }

    private void play(Item it) { keepUnlock = true; PlayerActivity.playFile(this, it.file, playlist()); }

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
            try { startActivity(Intent.createChooser(FilesProvider.shareIntent(it.file), "分享")); } catch (Exception ignored) { /* 没有能分享的应用 */ }
        });
        if ("recent".equals(filter) && Progress.seen(pos, it.file) > 0) {
            items.add("从“看过”里去掉"); acts.add(() -> { SharedPreferences.Editor ce = pos.edit(); Progress.unseen(ce, it.file.getAbsolutePath()); ce.apply(); render(); });
        }
        if (Progress.pos(pos, it.file) > 0) {
            items.add("从头播放"); acts.add(() -> { { SharedPreferences.Editor ce = pos.edit(); Progress.clearPos(ce, it.file.getAbsolutePath()); ce.apply(); } play(it); });
        }
        items.add("改名…"); acts.add(() -> askRename(it));
        items.add("属性"); acts.add(() -> showProps(it));
        if (it.hid) { items.add("恢复显示（相册里重新看得到）"); acts.add(() -> restore(Collections.singletonList(it))); }
        else { items.add("隐藏（相册里看不到）"); acts.add(() -> askHide(Collections.singletonList(it))); }
        items.add("删除…"); acts.add(() -> askDelete(Collections.singletonList(it)));
        new Tr.Builder(this).setTitle(it.file.getName()).setItems(items.toArray(new String[0]), (d, w) -> acts.get(w).run()).show();
    }

    private void openInBrowser(String url) {
        startActivity(new Intent(this, BrowserActivity.class).putExtra("url", url).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
    }

    private static String siteOf(String url) {
        Uri u = Uri.parse(url);
        return u.getScheme() + "://" + u.getHost() + "/";
    }

    // ================= 隐藏 / 恢复 =================
    /** 隐藏文件夹：Download/DM/.hidden，里面放 .nomedia，相册和音乐软件都不会扫描 */
    static File hiddenDir() { return new File(DmApp.downloadDir(), ".hidden"); }

    private void askHide(List<Item> list) {
        new Tr.Builder(this)
                .setTitle(list.size() == 1 ? "隐藏“" + list.get(0).file.getName() + "”" : "隐藏选中的 " + list.size() + " 个")
                .setMessage("隐藏后，手机相册和其他播放器里都看不到这些视频。\n在这里点“隐藏”可以继续播放，也可以随时恢复。")
                .setNegativeButton("取消", null)
                .setPositiveButton("隐藏", (d, w) -> moveItems(list, true))
                .show();
    }

    private void restore(List<Item> list) { moveItems(list, false); }

    /** hide=true：移到隐藏文件夹；false：移回原来的位置 */
    private void moveItems(List<Item> list, boolean hide) {
        Tr.toast(this, hide ? "正在隐藏…" : "正在恢复…", Toast.LENGTH_SHORT).show();
        SharedPreferences hm = getSharedPreferences("hiddenMap", MODE_PRIVATE); // 隐藏后的文件名 → 原来的路径
        Actions.bg(() -> {
            int ok = 0, fail = 0;
            File hd = hiddenDir();
            if (hide) {
                hd.mkdirs();
                File nm = new File(hd, ".nomedia");
                try { if (!nm.exists()) nm.createNewFile(); } catch (Exception ignored) { }
            }
            List<String> scan = new ArrayList<>();
            SharedPreferences.Editor ed = hm.edit(), pe = pos.edit();
            for (Item it : list) {
                File src = it.file;
                File dest;
                if (hide) dest = new File(hd, Util.uniqueName(hd, src.getName(), null));
                else {
                    String orig = hm.getString(src.getName(), null);
                    File o = orig == null ? new File(DmApp.downloadDir(), src.getName()) : new File(orig);
                    File dir = o.getParentFile() == null ? DmApp.downloadDir() : o.getParentFile();
                    dir.mkdirs();
                    dest = o.exists() ? new File(dir, Util.uniqueName(dir, o.getName(), null)) : o;
                }
                if (!moveFile(src, dest)) { fail++; continue; }
                ok++;
                // 看到哪里跟着文件走
                int p = pos.getInt("pos:" + src.getAbsolutePath(), 0);
                if (p > 0) pe.putInt("pos:" + dest.getAbsolutePath(), p);
                pe.remove("pos:" + src.getAbsolutePath());
                int du = pos.getInt("dur:" + src.getAbsolutePath(), 0); // 总时长也跟着走（进度条要用）
                if (du > 0) pe.putInt("dur:" + dest.getAbsolutePath(), du);
                pe.remove("dur:" + src.getAbsolutePath());
                if (hide) ed.putString(dest.getName(), src.getAbsolutePath()); else ed.remove(src.getName());
                scan.add(src.getAbsolutePath()); // 旧位置：从相册里去掉
                if (!hide) scan.add(dest.getAbsolutePath()); // 恢复：相册里重新出现
                if (hide) forgetInMediaStore(src);
            }
            ed.apply();
            pe.apply();
            if (!scan.isEmpty()) android.media.MediaScannerConnection.scanFile(this, scan.toArray(new String[0]), null, null);
            final int fok = ok, ffail = fail;
            runOnUiThread(() -> {
                if (selecting) setSelecting(false);
                reload();
                if (hide && fok > 0 && !HideLock.hasPassword(this) && !pos.getBoolean("askedHidePw", false)) {
                    pos.edit().putBoolean("askedHidePw", true).apply();
                    new Tr.Builder(this).setTitle("设置隐藏密码？")
                            .setMessage("设置后，要输入密码才能打开“隐藏”。以后也可以在播放器设置里设置。")
                            .setNegativeButton("以后再说", null)
                            .setPositiveButton("设置密码", (d, w) -> HideLock.setNew(this, () -> unlocked = true)).show();
                }
                Tr.toast(this, (hide ? "已隐藏 " : "已恢复 ") + fok + " 个" + (ffail > 0 ? "，" + ffail + " 个失败（文件可能不是 DM 下载或导入的）" : "")
                        + (hide ? "\n点“隐藏”可以查看和恢复" : ""), Toast.LENGTH_LONG).show();
            });
        });
    }

    /** 移动文件：同一个存储里直接改名；不行就复制后删掉原文件 */
    /** 卸载 DM 前：把所有隐藏的视频放回原来的位置（相册里重新出现），返回放回去的个数。要在后台线程调用 */
    static int restoreAllHidden(android.content.Context c) {
        File hd = hiddenDir();
        File[] fs = hd.listFiles();
        if (fs == null) return 0;
        SharedPreferences hm = c.getSharedPreferences("hiddenMap", MODE_PRIVATE);
        SharedPreferences.Editor ed = hm.edit();
        List<String> scan = new ArrayList<>();
        int ok = 0;
        for (File src : fs) {
            if (!src.isFile() || src.getName().equals(".nomedia")) continue;
            String orig = hm.getString(src.getName(), null);
            File o = orig == null ? new File(DmApp.downloadDir(), src.getName()) : new File(orig);
            File dir = o.getParentFile() == null ? DmApp.downloadDir() : o.getParentFile();
            dir.mkdirs();
            File dest = o.exists() ? new File(dir, Util.uniqueName(dir, o.getName(), null)) : o;
            if (!moveFile(src, dest)) continue;
            ed.remove(src.getName());
            scan.add(dest.getAbsolutePath());
            ok++;
        }
        ed.apply();
        File[] left = hd.listFiles();
        if (left == null || left.length <= 1) { new File(hd, ".nomedia").delete(); hd.delete(); }
        if (!scan.isEmpty()) android.media.MediaScannerConnection.scanFile(c, scan.toArray(new String[0]), null, null);
        com.dm.core.DmLog.w("卸载前放回隐藏的视频 " + ok + " 个");
        return ok;
    }

    private static boolean moveFile(File src, File dest) {
        if (src.renameTo(dest)) return true;
        try (java.io.InputStream in = new java.io.FileInputStream(src); java.io.OutputStream out = new java.io.FileOutputStream(dest)) {
            byte[] buf = new byte[256 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        } catch (Exception e) { dest.delete(); return false; }
        if (!src.delete()) { dest.delete(); return false; } // 原文件删不掉：不留两份
        dest.setLastModified(System.currentTimeMillis());
        return true;
    }

    /** 让相册马上忘掉这个文件（不用等系统重新扫描） */
    private void forgetInMediaStore(File f) {
        try {
            getContentResolver().delete(android.provider.MediaStore.Files.getContentUri("external"),
                    android.provider.MediaStore.MediaColumns.DATA + "=?", new String[]{f.getAbsolutePath()});
        } catch (Exception ignored) { }
    }

    // ================= 导入视频 =================
    private static final int REQ_FILES = 41, REQ_FOLDER = 42;

    private static final int REQ_READ_VIDEOS = 43;

    /** 读手机里视频的权限：安卓 13 以上是“视频”，以前是“存储” */
    private String readVideoPermission() {
        return android.os.Build.VERSION.SDK_INT >= 33 ? "android.permission.READ_MEDIA_VIDEO" : android.Manifest.permission.READ_EXTERNAL_STORAGE;
    }

    private boolean canReadVideos() {
        return android.os.Build.VERSION.SDK_INT < 23 || checkSelfPermission(readVideoPermission()) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    /** 手机里所有视频的路径（系统媒体库） */
    private List<String> phoneVideos() {
        List<String> out = new ArrayList<>();
        try (android.database.Cursor c = getContentResolver().query(android.provider.MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                new String[]{android.provider.MediaStore.MediaColumns.DATA}, null, null, null)) {
            if (c != null) while (c.moveToNext()) { String p = c.getString(0); if (p != null) out.add(p); }
        } catch (Exception e) { com.dm.core.DmLog.w("读手机里的视频出错：" + e); }
        return out;
    }

    /** 打开 / 关闭“加入手机里所有视频” */
    private void togglePhoneVideos() {
        if (pos.getBoolean("phoneVideos", false)) {
            pos.edit().putBoolean("phoneVideos", false).apply();
            reload();
            Tr.toast(this, "已不再显示手机里的其他视频（视频文件还在手机里）", Toast.LENGTH_LONG).show();
            return;
        }
        if (!canReadVideos()) { requestPermissions(new String[]{readVideoPermission()}, REQ_READ_VIDEOS); return; }
        enablePhoneVideos();
    }

    private void enablePhoneVideos() {
        pos.edit().putBoolean("phoneVideos", true).apply();
        int before = all.size();
        reload();
        com.dm.core.DmLog.w("加入手机里所有视频：多了 " + (all.size() - before) + " 个");
        Tr.toast(this, "已加入手机里的视频 " + Math.max(0, all.size() - before) + " 个（没有复制，不占空间）", Toast.LENGTH_LONG).show();
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] res) {
        super.onRequestPermissionsResult(req, perms, res);
        if (req != REQ_READ_VIDEOS) return;
        if (res.length > 0 && res[0] == android.content.pm.PackageManager.PERMISSION_GRANTED) enablePhoneVideos();
        else Tr.toast(this, "没有允许读取手机里的视频，加不进来。可以在系统设置 → 应用 → DM → 权限里打开", Toast.LENGTH_LONG).show();
    }

    /** “导入”：从手机里选视频和音频、导入整个文件夹、加入手机里所有视频 */
    private void askImport() {
        boolean on = pos.getBoolean("phoneVideos", false);
        String[] items = {"从手机里选视频和音频（可多选）", "导入整个文件夹", on ? "不再显示手机里所有视频" : "加入手机里所有视频（不复制，不占空间）"};
        new Tr.Builder(this).setTitle("导入视频")
                .setItems(items, (d, w) -> {
                    if (w == 0) {
                        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                                .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"video/*", "audio/*"})
                                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                        try { startActivityForResult(i, REQ_FILES); } catch (Exception e) { Tr.toast(this, "这台手机打不开文件选择器", Toast.LENGTH_LONG).show(); }
                    } else if (w == 1) {
                        try { startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), REQ_FOLDER); } catch (Exception e) { Tr.toast(this, "这台手机打不开文件夹选择器", Toast.LENGTH_LONG).show(); }
                    } else if (w == 2) togglePhoneVideos();
                })
                .setNegativeButton("取消", null).show();
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (res != RESULT_OK || data == null) return;
        List<Uri> uris = new ArrayList<>();
        if (req == REQ_FILES) {
            if (data.getClipData() != null) for (int k = 0; k < data.getClipData().getItemCount(); k++) uris.add(data.getClipData().getItemAt(k).getUri());
            else if (data.getData() != null) uris.add(data.getData());
            importUris(uris);
        } else if (req == REQ_FOLDER && data.getData() != null) {
            // 列出文件夹里（含子文件夹）的视频和音频
            final Uri tree = data.getData();
            new Thread(() -> {
                List<Uri> found = new ArrayList<>();
                listTree(tree, android.provider.DocumentsContract.getTreeDocumentId(tree), found, 0);
                runOnUiThread(() -> {
                    if (found.isEmpty()) Tr.toast(this, "这个文件夹里没有视频或音频", Toast.LENGTH_LONG).show();
                    else importUris(found);
                });
            }).start();
        }
    }

    private void listTree(Uri tree, String docId, List<Uri> out, int depth) {
        if (depth > 4 || out.size() > 2000) return;
        Uri kids = android.provider.DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId);
        try (android.database.Cursor c = getContentResolver().query(kids, new String[]{
                android.provider.DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                android.provider.DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                android.provider.DocumentsContract.Document.COLUMN_MIME_TYPE}, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext()) {
                String id = c.getString(0), name = c.getString(1), mime = c.getString(2);
                if (android.provider.DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) listTree(tree, id, out, depth + 1);
                else if ((mime != null && (mime.startsWith("video/") || mime.startsWith("audio/"))) || (name != null && PlayerActivity.isMedia(name)))
                    out.add(android.provider.DocumentsContract.buildDocumentUriUsingTree(tree, id));
            }
        } catch (Exception ignored) { }
    }

    /** 复制到 DM 的下载文件夹（Download/DM），导入后在播放器里就能看到 */
    private void importUris(List<Uri> uris) {
        if (uris.isEmpty()) return;
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 22), Ui.dp(this, 12), Ui.dp(this, 22), Ui.dp(this, 4));
        TextView msg = Ui.text(this, "准备导入 " + uris.size() + " 个文件…", 14, Ui.TEXT, false);
        box.addView(msg);
        android.widget.ProgressBar pb = new android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        Ui.styleProgress(pb, 0);
        pb.setMax(1000);
        box.addView(pb, Ui.margins(Ui.lp(-1, Ui.dp(this, 8)), this, 0, 14, 0, 6));
        TextView detail = Ui.text(this, "", 12, Ui.MUTED, false);
        box.addView(detail);
        final boolean[] cancel = {false};
        AlertDialog dlg = new Tr.Builder(this).setTitle("导入视频").setView(box).setCancelable(false)
                .setNegativeButton("取消", (d, w) -> cancel[0] = true).show();
        new Thread(() -> {
            File dir = DmApp.downloadDir();
            dir.mkdirs();
            int ok = 0, skip = 0, fail = 0;
            File last = null;
            for (int k = 0; k < uris.size() && !cancel[0]; k++) {
                Uri u = uris.get(k);
                String name = displayName(u);
                long size = sizeOf(u);
                final int idx = k;
                final String shownName = name;
                runOnUiThread(() -> msg.setText("正在导入 " + (idx + 1) + " / " + uris.size() + "\n" + shownName));
                if (!PlayerActivity.isMedia(name)) {
                    String mime = getContentResolver().getType(u);
                    String ext = mime == null ? null : android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
                    if (ext != null) name = name + "." + ext;
                }
                File target = new File(dir, name);
                // 同名同大小的已经导入过：跳过
                if (target.exists() && size > 0 && target.length() == size) { skip++; continue; }
                target = new File(dir, Util.uniqueName(dir, name, null));
                File part = new File(target.getPath() + ".importing");
                try (java.io.InputStream in = getContentResolver().openInputStream(u);
                     java.io.OutputStream out = new java.io.FileOutputStream(part)) {
                    if (in == null) throw new java.io.IOException("打不开");
                    byte[] buf = new byte[256 * 1024];
                    long done = 0, lastUi = 0;
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        if (cancel[0]) throw new java.io.IOException("已取消");
                        out.write(buf, 0, n);
                        done += n;
                        long now = System.currentTimeMillis();
                        if (now - lastUi > 200) {
                            lastUi = now;
                            final long fd = done;
                            runOnUiThread(() -> {
                                pb.setProgress(size > 0 ? (int) (fd * 1000 / size) : 0);
                                detail.setText(Util.fmtBytes(fd) + (size > 0 ? " / " + Util.fmtBytes(size) : ""));
                            });
                        }
                    }
                    out.close();
                    if (!part.renameTo(target)) throw new java.io.IOException("保存失败");
                    target.setLastModified(System.currentTimeMillis());
                    last = target;
                    ok++;
                } catch (Exception e) {
                    part.delete();
                    if (!cancel[0]) fail++;
                }
            }
            final int fok = ok, fskip = skip, ffail = fail;
            runOnUiThread(() -> {
                try { dlg.dismiss(); } catch (Exception ignored) { }
                // 之前在列表里隐藏过的同名文件，导入后重新显示
                Set<String> hidden = new HashSet<>(pos.getStringSet("hidden", new HashSet<String>()));
                if (hidden.removeIf(h -> new File(h).exists())) pos.edit().putStringSet("hidden", hidden).apply();
                reload();
                StringBuilder r = new StringBuilder();
                if (cancel[0]) r.append("已取消。");
                r.append("导入了 ").append(fok).append(" 个");
                if (fskip > 0) r.append("，").append(fskip).append(" 个之前已经导入过");
                if (ffail > 0) r.append("，").append(ffail).append(" 个失败");
                r.append("\n文件保存在 Download/DM 文件夹");
                Tr.toast(this, r.toString(), Toast.LENGTH_LONG).show();
            });
        }).start();
    }

    private String displayName(Uri u) {
        try (android.database.Cursor c = getContentResolver().query(u, new String[]{android.provider.OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0).replaceAll("[\\\\/:*?\"<>|]", "_");
        } catch (Exception ignored) { }
        String p = u.getLastPathSegment();
        return p == null ? "导入的视频" : p.replaceAll(".*[/:]", "");
    }

    private long sizeOf(Uri u) {
        try (android.database.Cursor c = getContentResolver().query(u, new String[]{android.provider.OpenableColumns.SIZE}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getLong(0);
        } catch (Exception ignored) { }
        return -1;
    }

    private void askUrl() {
        EditText in = new EditText(this);
        in.setHint("https://… 视频地址（mp4、m3u8 等）");
        in.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(this, 20), Ui.dp(this, 8), Ui.dp(this, 20), 0);
        box.addView(in);
        new Tr.Builder(this).setTitle("播放网络视频").setView(box)
                .setNegativeButton("取消", null)
                .setPositiveButton("播放", (d, w) -> {
                    String u = Util.normalizeUrl(in.getText().toString()); // 没写 http:// 的自动补上
                    if (u == null) Tr.toast(this, "这不像是一个视频地址", Toast.LENGTH_SHORT).show();
                    else PlayerActivity.playUrl(this, u, null, new HashMap<String, String>());
                }).show();
    }

    private final class Adapter extends BaseAdapter {
        @Override public int getCount() { return rows.size(); }
        @Override public Object getItem(int i) { return rows.get(i); }
        @Override public long getItemId(int i) { return i; }

        @Override
        public View getView(int i, View convert, ViewGroup parent) {
            Row rw = rows.get(i);
            if (rw.group != null) return groupView(rw);
            Item it = rw.item;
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
            int p = Progress.pos(pos, it.file);
            long total = Thumbs.duration(a, it.file);
            if (total <= 0) total = Progress.dur(pos, it.file);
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
                TextView seen = Ui.text(a, Progress.label(p, (int) total), 11, Ui.ACCENT, true);
                seen.setPadding(Ui.dp(a, 7), Ui.dp(a, 1), Ui.dp(a, 7), Ui.dp(a, 1));
                seen.setBackground(Ui.pill(Ui.soft ? 0x1F3D8A7E : 0xFFEAF1FF, 0, a));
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
            wrap.setPadding(Ui.dp(a, rw.child ? 30 : 12), Ui.dp(a, 5), Ui.dp(a, 12), Ui.dp(a, 5));
            wrap.addView(row);
            return wrap;
        }

        /** 组标题：▸ 末世 · 3 个（看过几个），点开 / 收起 */
        private View groupView(Row rw) {
            LibraryActivity a = LibraryActivity.this;
            boolean open = openGroups.contains(rw.group);
            int sel = 0, seen = 0;
            for (Item it : rw.members) {
                if (selected.contains(it.file.getAbsolutePath())) sel++;
                if (Progress.seen(pos, it.file) > 0) seen++;
            }
            LinearLayout row = Ui.row(a);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setBackground(Ui.card(a, selecting && sel == rw.members.size() ? 0xFFE3EDFF : Color.WHITE));
            row.setElevation(Ui.dp(a, 1));
            row.setPadding(Ui.dp(a, 10), Ui.dp(a, 10), Ui.dp(a, 4), Ui.dp(a, 10));
            if (selecting) {
                android.widget.CheckBox cb = new android.widget.CheckBox(a);
                cb.setChecked(sel == rw.members.size());
                cb.setClickable(false);
                cb.setFocusable(false);
                row.addView(cb);
            }
            // 直接写名字，后面写这一组有几个视频（用户要求：不要方块、不要图片）
            LinearLayout mid = Ui.col(a);
            LinearLayout line = Ui.row(a);
            line.setGravity(Gravity.CENTER_VERTICAL);
            TextView name = Ui.text(a, rw.group, 15, Ui.TEXT, true);
            name.setMaxLines(2);
            name.setEllipsize(android.text.TextUtils.TruncateAt.END);
            line.addView(name, new LinearLayout.LayoutParams(0, -2, 1));
            TextView cnt = Ui.text(a, rw.members.size() + Tr.t(" 个视频"), 13, Ui.MUTED, false);
            line.addView(cnt, Ui.margins(Ui.lp(-2, -2), a, 8, 0, 0, 0));
            mid.addView(line, Ui.lp(-1, -2));
            row.addView(mid, Ui.lp(0, -2, 1));
            // 连续剧更新：网页上比这里多就显示“有 N 集新的 🔄”（点了去下载新的）；还在更新写“更新中”，全了写“已完结”
            org.json.JSONObject si = SeriesUpdate.get(a, rw.group);
            if (si != null) {
                int more = si.optInt("total") - rw.members.size();
                TextView sb;
                if (more > 0) {
                    sb = Ui.text(a, Tr.t("有 ") + more + Tr.t(" 集新的 🔄"), 12, Color.WHITE, true);
                    sb.setPadding(Ui.dp(a, 9), Ui.dp(a, 5), Ui.dp(a, 9), Ui.dp(a, 5));
                    sb.setBackground(Ui.gradient(0xFFF59E0B, 0xFFEF4444, Ui.dp(a, 14)));
                    final String gname = rw.group;
                    final String surl = si.optString("url");
                    sb.setOnClickListener(v -> startActivity(new android.content.Intent(a, BrowserActivity.class).putExtra("url", surl).putExtra("action", "seriesUpdate").putExtra("seriesName", gname)));
                } else if ("ended".equals(si.optString("state"))) {
                    sb = statePill(a, Tr.t("已完结"), true);
                } else if ("updating".equals(si.optString("state"))) {
                    sb = statePill(a, Tr.t("更新中"), false);
                } else sb = null;
                if (sb != null) row.addView(sb, Ui.margins(Ui.lp(-2, -2), a, 6, 0, 0, 0));
            }
            // 不写“展开”两个字（用户要求）：点这一行就展开 / 收起，右边小箭头表示
            TextView arr = Ui.text(a, open ? "－" : "＋", 18, 0xFFE5484D, true);
            arr.setGravity(Gravity.CENTER);
            row.addView(arr, Ui.margins(Ui.lp(Ui.dp(a, 22), -2), a, 6, 0, 0, 0));
            if (!selecting) {
                // 组的“⋮”：整组改名
                ImageButton more = new ImageButton(a);
                more.setImageResource(R.drawable.ic_more);
                more.setColorFilter(0xFF8A94A6);
                more.setBackground(null);
                more.setFocusable(false);
                more.setContentDescription("更多");
                more.setOnClickListener(v -> new Tr.Builder(a).setTitle(rw.group)
                        .setItems(new String[]{"整组改名…", "播放第一集"}, (d, w) -> {
                            if (w == 0) askRenameGroup(rw.group, rw.members);
                            else play(rw.members.get(0));
                        }).show());
                row.addView(more, Ui.lp(Ui.dp(a, 40), Ui.dp(a, 44)));
            }
            LinearLayout wrap = Ui.col(a);
            wrap.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
            wrap.setPadding(Ui.dp(a, 12), Ui.dp(a, 5), Ui.dp(a, 12), Ui.dp(a, 5));
            wrap.addView(row);
            return wrap;
        }
    }

    @SuppressWarnings("unused")
    private static Map<String, String> none() { return new HashMap<>(); }

    /** “更新中”（橙字、浅橙底、细橙边的小胶囊，和电脑播放器一样）/“已完结”（灰色） */
    static TextView statePill(android.content.Context c, String text, boolean ended) {
        TextView t = Ui.text(c, text, 11.5f, ended ? 0xFF9CA3AF : 0xFFF59E0B, true);
        t.setPadding(Ui.dp(c, 8), Ui.dp(c, 3), Ui.dp(c, 8), Ui.dp(c, 3));
        android.graphics.drawable.GradientDrawable g = new android.graphics.drawable.GradientDrawable();
        g.setColor(ended ? 0x249CA3AF : 0x24F59E0B);
        g.setStroke(Ui.dp(c, 1), ended ? 0x449CA3AF : 0x55F59E0B);
        g.setCornerRadius(Ui.dp(c, 12));
        t.setBackground(g);
        return t;
    }
}
