package com.dm.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.text.InputType;
import android.view.ViewGroup;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import com.dm.core.Task;
import com.dm.core.TaskManager;
import com.dm.core.Util;
import java.io.File;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** 任务上的各种操作（长按菜单、属性、重命名、删除…），和电脑版一致。 */
public final class Actions {
    private Actions() {}

    static TaskManager m() { return DmApp.get().manager(); }

    static void bg(Runnable r) { new Thread(r, "dm-action").start(); }

    public static Intent viewIntent(Context c, File f) {
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(FilesProvider.uriFor(f), FilesProvider.mimeOf(f.getName()));
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        return i;
    }

    /** 打开下载好的文件：视频、音频用 DM 播放器，其他文件交给手机上的应用 */
    public static void open(Activity a, Task t) {
        File f = new File(t.dir, t.filename);
        if (!f.exists()) { Tr.toast(a, "文件已不在原来的位置，可能已被移动或删除", Toast.LENGTH_LONG).show(); return; }
        if (PlayerActivity.isMedia(f.getName())) {
            PlayerActivity.playFile(a, f, PlayerActivity.mediaPlaylist(m().list()));
            return;
        }
        openExternal(a, t);
    }

    /** 用手机上的其他应用打开 */
    public static void openExternal(Activity a, Task t) {
        File f = new File(t.dir, t.filename);
        if (!f.exists()) { Tr.toast(a, "文件已不在原来的位置，可能已被移动或删除", Toast.LENGTH_LONG).show(); return; }
        Intent v = viewIntent(a, f);
        // 找不到能打开这个类型的 App 时，退一步按大类（video/*）或任意类型（*/*）让用户自己选
        if (v.resolveActivity(a.getPackageManager()) == null) {
            String mime = FilesProvider.mimeOf(f.getName());
            String wide = mime.contains("/") && !mime.startsWith("application/") ? mime.substring(0, mime.indexOf('/')) + "/*" : "*/*";
            v.setDataAndType(v.getData(), wide);
            if (v.resolveActivity(a.getPackageManager()) == null) v.setDataAndType(v.getData(), "*/*");
        }
        try {
            a.startActivity(Intent.createChooser(v, "打开 " + t.filename));
        } catch (Exception e) {
            Tr.toast(a, "手机上没有能打开这种文件的 App", Toast.LENGTH_LONG).show();
        }
    }

    public static void share(Activity a, Task t) {
        File f = new File(t.dir, t.filename);
        Intent i = FilesProvider.shareIntent(f);
        try { a.startActivity(Intent.createChooser(i, "分享 " + t.filename)); }
        catch (Exception e) { Tr.toast(a, "手机上没有能分享的应用", Toast.LENGTH_SHORT).show(); }
    }

    public static void copy(Context c, String text, String toast) {
        ClipboardManager cm = (ClipboardManager) c.getSystemService(Context.CLIPBOARD_SERVICE);
        cm.setPrimaryClip(ClipData.newPlainText("DM", text));
        MainActivity.ignoreClip = text; // DM 自己复制的不提示
        Tr.toast(c, toast, Toast.LENGTH_SHORT).show();
    }

    /** 主要操作：已完成 → 打开；下载中 → 暂停；其他 → 开始 */
    public static void primary(Activity a, Task t) {
        if (t.deletedAt > 0) { trashMenu(a, t); return; } // “删除过”里的
        if (Task.DONE.equals(t.state)) open(a, t);
        else if (Task.DOWNLOADING.equals(t.state) || Task.QUEUED.equals(t.state)) bg(() -> m().pause(Collections.singletonList(t.id)));
        else { m().start(Collections.singletonList(t.id)); DmApp.get().ensureService(); }
    }

    /** “删除过”里的任务：重新下载、永久删除、复制下载地址（和电脑 DM 一样） */
    static void trashMenu(Activity a, Task t) {
        String[] items = {Tr.t("重新下载"), Tr.t("复制下载地址"), Tr.t("永久删除")};
        new Tr.Builder(a).setTitle(t.filename).setItems(items, (d, w) -> {
            if (w == 0) { bg(() -> m().restoreFromTrash(t.id)); DmApp.get().ensureService(); Tr.toast(a, "已重新开始下载", Toast.LENGTH_SHORT).show(); }
            else if (w == 1) { ((android.content.ClipboardManager) a.getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(android.content.ClipData.newPlainText("url", t.url)); Tr.toast(a, "下载地址已复制", Toast.LENGTH_SHORT).show(); }
            else m().purgeTrash(Collections.singletonList(t.id));
        }).show();
    }

    public static void menu(Activity a, Task t) {
        if (t.deletedAt > 0) { trashMenu(a, t); return; }
        List<String> items = new ArrayList<>();
        List<Runnable> acts = new ArrayList<>();
        if (Task.DONE.equals(t.state)) {
            if (PlayerActivity.isMedia(t.filename)) {
                items.add("用 DM 播放器播放"); acts.add(() -> open(a, t));
                items.add("用其他应用打开"); acts.add(() -> openExternal(a, t));
            } else {
                items.add("打开文件"); acts.add(() -> open(a, t));
            }
            items.add("分享文件"); acts.add(() -> share(a, t));
        } else if (Task.DOWNLOADING.equals(t.state) || Task.QUEUED.equals(t.state)) {
            items.add("暂停"); acts.add(() -> primary(a, t));
        } else {
            items.add("开始"); acts.add(() -> primary(a, t));
        }
        items.add("重命名…"); acts.add(() -> rename(a, t));
        items.add("复制下载链接"); acts.add(() -> copy(a, t.url, "下载链接已复制"));
        items.add("重新下载…"); acts.add(() -> redownload(a, t));
        items.add("属性 / 修改下载地址…"); acts.add(() -> properties(a, t));
        items.add("删除…"); acts.add(() -> delete(a, Collections.singletonList(t)));
        new Tr.Builder(a)
                .setTitle(t.filename)
                .setItems(items.toArray(new String[0]), (d, w) -> acts.get(w).run())
                .show();
    }

    // ---------- 重命名（扩展名默认锁定） ----------
    public static void rename(Activity a, Task t) {
        boolean lock = !m().flag("allowExtChange");
        String ext = Util.extOf(t.filename);
        boolean split = lock && !ext.isEmpty() && t.filename.length() > ext.length() + 1;
        LinearLayout box = Ui.row(a);
        box.setPadding(Ui.dp(a, 20), Ui.dp(a, 8), Ui.dp(a, 20), 0);
        EditText in = new EditText(a);
        in.setSingleLine();
        in.setText(split ? t.filename.substring(0, t.filename.length() - ext.length() - 1) : t.filename);
        in.setSelection(0, split ? in.getText().length() : Math.max(0, t.filename.lastIndexOf('.') > 0 ? t.filename.lastIndexOf('.') : t.filename.length()));
        box.addView(in, Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        if (split) {
            TextView e = Ui.text(a, "." + ext, 16, Ui.MUTED, false);
            box.addView(e);
        }
        AlertDialog d = new Tr.Builder(a)
                .setTitle("重命名")
                .setMessage(Task.DONE.equals(t.state) ? "会同时重命名手机里已下载的文件。" : Task.DOWNLOADING.equals(t.state) ? "正在下载的任务需要先暂停。" : "下载完成后的文件会使用新名字。")
                .setView(box)
                .setNegativeButton("取消", null)
                .setPositiveButton("确定", null)
                .create();
        d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String name = in.getText().toString().trim();
            if (name.isEmpty()) { in.setError("文件名不能为空"); return; }
            try {
                m().rename(t.id, split ? name + "." + ext : name);
                d.dismiss();
            } catch (Exception ex) {
                in.setError(ex.getMessage());
            }
        }));
        d.show();
    }

    // ---------- 删除框：右上角 ✕ 关闭，下面“只从列表删除 / 连文件一起删除（N 个）”排成一排 ----------
    public interface DelChoice { void go(boolean withFiles); }

    /** files：有几个文件可以一起删（0 个就不显示“连文件一起删除”） */
    public static void askDelete3(Activity a, String title, String msg, int files, String listLabel, DelChoice cb) {
        // 三个按钮自己排成一排：系统的按钮字一长就会竖着排，这里按文字长短分宽度，放不下就把字自动缩小
        final AlertDialog[] dlg = new AlertDialog[1];
        android.widget.LinearLayout row = new android.widget.LinearLayout(a);
        row.setOrientation(android.widget.LinearLayout.HORIZONTAL);
        row.setGravity(android.view.Gravity.CENTER_VERTICAL);
        row.setPadding(Ui.dp(a, 16), Ui.dp(a, 12), Ui.dp(a, 16), Ui.dp(a, 8));
        String fileLabel = "连文件一起删除（" + files + " 个）";
        // “取消”改成标题右边的 ✕，下面只留两个按钮
        String[] labels = files > 0 ? new String[]{listLabel, fileLabel} : new String[]{listLabel};
        int[] colors = {Ui.ACCENT, 0xFFE5484D};
        for (int i = 0; i < labels.length; i++) {
            final int k = i;
            TextView bt = new TextView(a);
            String label = Tr.t(labels[i]);
            bt.setText(label);
            bt.setTextColor(colors[i]);
            bt.setTextSize(14);
            bt.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
            bt.setGravity(android.view.Gravity.CENTER);
            bt.setMaxLines(1);
            bt.setPadding(Ui.dp(a, 4), Ui.dp(a, 10), Ui.dp(a, 4), Ui.dp(a, 10));
            if (android.os.Build.VERSION.SDK_INT >= 26) bt.setAutoSizeTextTypeUniformWithConfiguration(9, 14, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
            android.util.TypedValue tv = new android.util.TypedValue();
            if (a.getTheme().resolveAttribute(android.R.attr.selectableItemBackground, tv, true)) bt.setBackgroundResource(tv.resourceId);
            bt.setOnClickListener(v -> {
                if (dlg[0] != null) dlg[0].dismiss();
                cb.go(k == 1);
            });
            // 宽度按字数分，长的按钮宽一些
            row.addView(bt, new android.widget.LinearLayout.LayoutParams(0, android.view.ViewGroup.LayoutParams.WRAP_CONTENT, Math.max(2, label.length())));
        }
        // 标题这一行：左边标题，右边 ✕（离右上角留一点距离，和其他关闭按钮一样）
        android.widget.LinearLayout head = new android.widget.LinearLayout(a);
        head.setOrientation(android.widget.LinearLayout.HORIZONTAL);
        head.setGravity(android.view.Gravity.CENTER_VERTICAL);
        head.setPadding(Ui.dp(a, 24), Ui.dp(a, 16), Ui.dp(a, 16), 0);
        TextView tt = new TextView(a);
        tt.setText(Tr.t(title));
        tt.setTextSize(20);
        tt.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        tt.setTextColor(0xFF1F2430);
        head.addView(tt, new android.widget.LinearLayout.LayoutParams(0, android.view.ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        TextView x = new TextView(a);
        x.setText("✕");
        x.setTextSize(18);
        x.setTextColor(0xFF6B7280);
        x.setGravity(android.view.Gravity.CENTER);
        x.setContentDescription(Tr.t("关闭"));
        android.util.TypedValue xb = new android.util.TypedValue();
        if (a.getTheme().resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, xb, true)) x.setBackgroundResource(xb.resourceId);
        x.setOnClickListener(v -> { if (dlg[0] != null) dlg[0].dismiss(); });
        head.addView(x, new android.widget.LinearLayout.LayoutParams(Ui.dp(a, 36), Ui.dp(a, 36)));
        dlg[0] = new Tr.Builder(a).setCustomTitle(head).setMessage(msg).setView(row).create();
        dlg[0].show();
    }

    public static void delete(Activity a, List<Task> list) { delete(a, list, null); }

    /** 删除任务（可选同时删除文件，记住上次的选择）；after：删除后要做的事（例如退出多选） */
    public static void delete(Activity a, List<Task> list, Runnable after) {
        if (list.isEmpty()) return;
        int files = 0;
        for (Task t : list) if (Task.DONE.equals(t.state)) files++;
        com.dm.core.DmLog.w("弹出删除确认框：" + list.size() + " 个任务");
        askDelete3(a, "删除 " + list.size() + " 个",
                (list.size() == 1 ? "“" + list.get(0).filename + "”\n" : "") + (files > 0 ? "“只从列表删除”文件还在；“连文件一起删除”会把下载好的文件从手机里删掉。" : "确定删除？"),
                files, "只从列表删除", (del) -> {
                    com.dm.core.DmLog.w("删除确认框：" + (del ? "连文件一起删除" : "只从列表删除"));
                    List<String> ids = new ArrayList<>();
                    for (Task t : list) ids.add(t.id);
                    bg(() -> {
                        try {
                            m().remove(ids, del);
                        } catch (Throwable e) {
                            com.dm.core.DmLog.e("删除出错", e);
                            a.runOnUiThread(() -> Tr.toast(a, "删除出错：" + e, Toast.LENGTH_LONG).show());
                            return;
                        }
                    });
                    if (after != null) after.run();
                });
    }

    // ---------- 检查更新（从 GitHub 仓库获取） ----------
    public static void checkUpdate(Activity a, TextView state) {
        state.setText("正在检查…");
        new Thread(() -> {
            com.dm.core.Updater.Info info = null;
            String err = null;
            try { info = com.dm.core.Updater.check(BuildInfo.VERSION); }
            catch (Exception e) { err = e.getMessage() != null && e.getMessage().contains("GitHub") ? e.getMessage() : "连接 GitHub 失败：" + com.dm.core.Http.friendly(e); }
            final com.dm.core.Updater.Info fi = info;
            final String fe = err;
            a.runOnUiThread(() -> {
                if (a.isFinishing()) return;
                if (fi == null) {
                    state.setText("检查失败");
                    new Tr.Builder(a).setTitle("检查更新失败").setMessage(fe).setPositiveButton("知道了", null).show();
                    return;
                }
                if (!fi.newer) {
                    state.setText("已是最新版本（v" + fi.current + "）");
                    Tr.toast(a, "已经是最新版本（v" + fi.current + "）", Toast.LENGTH_SHORT).show();
                    return;
                }
                state.setText("发现新版本 v" + fi.latest);
                StringBuilder sb = new StringBuilder("当前版本 v" + fi.current + "\n");
                for (com.dm.core.Updater.Entry e : fi.notes) {
                    sb.append("\nv").append(e.version).append("（").append(e.date).append("）\n");
                    for (String it : e.items) sb.append("• ").append(it).append("\n");
                }
                new Tr.Builder(a)
                        .setTitle("发现新版本 v" + fi.latest)
                        .setMessage(sb.toString().trim())
                        .setNegativeButton("以后再说", null)
                        .setNeutralButton("在 GitHub 查看", (d, w) -> {
                            try { a.startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(fi.page))); } catch (Exception ignored) { }
                        })
                        .setPositiveButton("下载新版", (d, w) -> a.startActivity(new Intent(a, AddActivity.class)
                                .putExtra(Intent.EXTRA_TEXT, fi.apk).putExtra("source", "update")))
                        .show();
            });
        }).start();
    }

    // ---------- 批量删除：勾选要删除的任务 ----------
    public static void deletePick(Activity a, List<Task> from) {
        final List<Task> list = new ArrayList<>(from);
        if (list.isEmpty()) { Tr.toast(a, "这里没有任务", Toast.LENGTH_SHORT).show(); return; }
        final String[] names = new String[list.size()];
        final boolean[] checked = new boolean[list.size()];
        for (int i = 0; i < names.length; i++) names[i] = list.get(i).filename;
        final AlertDialog d = new Tr.Builder(a)
                .setTitle("删除任务（勾选要删除的）")
                .setMultiChoiceItems(names, checked, (dd, which, on) -> checked[which] = on)
                .setNegativeButton("取消", null)
                .setNeutralButton("全选", null)
                .setPositiveButton("删除", (dd, w) -> {
                    List<Task> sel = new ArrayList<>();
                    for (int i = 0; i < checked.length; i++) if (checked[i]) sel.add(list.get(i));
                    if (sel.isEmpty()) Tr.toast(a, "没有勾选任务", Toast.LENGTH_SHORT).show();
                    else delete(a, sel);
                })
                .create();
        d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v -> {
            boolean all = true;
            for (boolean c : checked) all &= c;
            for (int i = 0; i < checked.length; i++) { checked[i] = !all; d.getListView().setItemChecked(i, !all); }
        }));
        d.show();
    }

    // ---------- 清除已完成（询问是否同时删除文件） ----------
    public static void clearCompleted(Activity a) {
        int n = 0;
        for (Task t : m().list()) if (Task.DONE.equals(t.state)) n++;
        if (n == 0) { Tr.toast(a, "没有已完成的任务", Toast.LENGTH_SHORT).show(); return; }
        askDelete3(a, "清除已完成 " + n + " 个", "“只从列表清除”文件还在；“连文件一起删除”会把下载好的文件从手机里删掉。",
                n, "只从列表清除", (del) -> bg(() -> m().clearCompleted(del)));
    }

    // ---------- 卸载 DM ----------
    public static void uninstall(Activity a) {
        int n = 0;
        for (Task t : m().list()) if (Task.DONE.equals(t.state) && new java.io.File(t.dir, t.filename).exists()) n++;
        CheckBox cb = new CheckBox(a);
        cb.setText("同时删除已下载的文件（" + n + " 个）");
        cb.setEnabled(n > 0);
        LinearLayout box = Ui.col(a);
        box.setPadding(Ui.dp(a, 20), Ui.dp(a, 4), Ui.dp(a, 20), 0);
        box.addView(cb);
        new Tr.Builder(a)
                .setTitle("卸载 DM")
                .setMessage("将从手机上移除 DM，任务记录和设置会一起删除。\n已下载的文件默认保留在“Download/DM”文件夹里；隐藏的视频会先放回原来的位置、取消隐藏。")
                .setView(box)
                .setNegativeButton("取消", null)
                .setPositiveButton("卸载", (d, w) -> {
                    boolean del = cb.isChecked();
                    bg(() -> {
                        int back = LibraryActivity.restoreAllHidden(a); // 隐藏的视频先放回原处
                        if (back > 0) a.runOnUiThread(() -> Tr.toast(a, "已把 " + back + " 个隐藏的视频放回原来的位置", Toast.LENGTH_SHORT).show());
                        m().pauseAll();
                        if (del) {
                            List<String> ids = new ArrayList<>();
                            for (Task t : m().list()) ids.add(t.id);
                            m().remove(ids, true);
                        }
                        a.runOnUiThread(() -> {
                            android.content.Intent it = new android.content.Intent(android.content.Intent.ACTION_DELETE,
                                    android.net.Uri.parse("package:" + a.getPackageName()));
                            try { a.startActivity(it); }
                            catch (Exception e) { Tr.toast(a, "请到系统设置 → 应用 → DM 里卸载", Toast.LENGTH_LONG).show(); }
                        });
                    });
                })
                .show();
    }

    // ---------- 重新下载 ----------
    public static void redownload(Activity a, Task t) {
        boolean done = Task.DONE.equals(t.state);
        CheckBox cb = new CheckBox(a);
        cb.setText("删除已下载的旧文件（不勾选则新文件另存为“文件名 (1)”）");
        cb.setChecked(true);
        LinearLayout box = Ui.col(a);
        box.setPadding(Ui.dp(a, 20), Ui.dp(a, 4), Ui.dp(a, 20), 0);
        if (done) box.addView(cb);
        new Tr.Builder(a)
                .setTitle("重新下载")
                .setMessage("从头重新下载“" + t.filename + "”？已下载的进度会清空。")
                .setView(box)
                .setNegativeButton("取消", null)
                .setPositiveButton("重新下载", (d, w) -> bg(() -> {
                    m().restart(t.id, done && cb.isChecked());
                    DmApp.get().ensureService();
                }))
                .show();
    }

    // ---------- 属性 ----------
    public static void properties(Activity a, Task t) {
        ScrollView sv = new ScrollView(a);
        LinearLayout box = Ui.col(a);
        box.setPadding(Ui.dp(a, 20), Ui.dp(a, 8), Ui.dp(a, 20), Ui.dp(a, 8));
        sv.addView(box);
        SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.CHINA);
        String state = stateText(t);
        long size = t.displaySize();
        String[][] rows = {
                {"状态", state + (t.error.isEmpty() ? "" : "：" + t.error)},
                {"保存位置", new File(t.dir, t.filename).getAbsolutePath()},
                {"文件大小", "hls".equals(t.kind) && !Task.DONE.equals(t.state) ? (size > 0 ? "约 " + Util.fmtBytes(size) : "视频流（下载中估算）") : Util.fmtBytes(size)},
                {"已下载", Util.fmtBytes(t.downloaded) + "（" + Math.round(t.progress() * 100) + "%）"},
                {"类型", "hls".equals(t.kind) ? "HLS 视频流" + (t.hlsResolution.isEmpty() ? "" : " · " + t.hlsResolution) + (t.hlsDuration > 0 ? " · 时长 " + Util.fmtDuration(t.hlsDuration) : "") + (t.hlsTotal > 0 ? " · " + t.hlsTotal + " 个分片" : "") : "普通文件"},
                {"线程数", String.valueOf(t.threads)},
                {"断点续传", "hls".equals(t.kind) ? "支持（按分片续传）" : Boolean.TRUE.equals(t.resumable) ? "支持" : Boolean.FALSE.equals(t.resumable) ? "不支持" : "待检测"},
                {"添加时间", fmt.format(new Date(t.createdAt))},
                {"完成时间", t.completedAt > 0 ? fmt.format(new Date(t.completedAt)) : "—"},
                {"实际地址", t.finalUrl == null || t.finalUrl.equals(t.url) ? "—" : t.finalUrl},
                {"来源页面", t.headers.containsKey("Referer") ? t.headers.get("Referer") : "—"},
        };
        for (String[] r : rows) {
            TextView k = Ui.text(a, r[0], 12, Ui.MUTED, false);
            TextView v = Ui.text(a, r[1], 14, Ui.TEXT, false);
            v.setTextIsSelectable(true);
            box.addView(k, Ui.margins(Ui.lp(-1, -2), a, 0, 8, 0, 0));
            box.addView(v);
        }
        TextView k = Ui.text(a, "下载地址（链接过期时可以换成新地址，保存后继续下载）", 12, Ui.MUTED, false);
        box.addView(k, Ui.margins(Ui.lp(-1, -2), a, 0, 12, 0, 0));
        EditText url = new EditText(a);
        url.setText(t.url);
        url.setTextSize(13);
        url.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        url.setMaxLines(4);
        url.setEnabled(!Task.DOWNLOADING.equals(t.state));
        box.addView(url);
        AlertDialog d = new Tr.Builder(a)
                .setTitle(t.filename)
                .setView(sv)
                .setNeutralButton("重新下载…", null)
                .setNegativeButton("复制地址", null)
                .setPositiveButton("保存", null)
                .create();
        d.setOnShowListener(x -> {
            d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
                try { m().setUrl(t.id, url.getText().toString()); d.dismiss(); } catch (Exception e) { url.setError(e.getMessage()); }
            });
            d.getButton(AlertDialog.BUTTON_NEGATIVE).setOnClickListener(v -> copy(a, url.getText().toString().trim(), "下载地址已复制"));
            d.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v -> {
                try { m().setUrl(t.id, url.getText().toString()); } catch (Exception e) { url.setError(e.getMessage()); return; }
                d.dismiss();
                redownload(a, t);
            });
        });
        d.show();
    }

    public static String stateText(Task t) {
        switch (t.state) {
            case Task.QUEUED: return "排队中";
            case Task.DOWNLOADING: return "下载中";
            case Task.PAUSED: return "已暂停";
            case Task.DONE: return "已完成";
            default: return "出错";
        }
    }

    static int stateColor(Task t) {
        switch (t.state) {
            case Task.DOWNLOADING: return Ui.ACCENT;
            case Task.QUEUED: return Ui.WARN;
            case Task.DONE: return Ui.OK;
            case Task.ERROR: return Ui.ERR;
            default: return Ui.MUTED;
        }
    }

}
