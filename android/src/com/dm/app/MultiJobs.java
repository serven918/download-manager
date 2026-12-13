package com.dm.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import com.dm.core.Json;
import com.dm.core.Task;
import com.dm.core.TaskManager;
import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * 多平台下载的任务：一次下载可能是 1 个文件（完整视频），也可能是画面 + 声音 2 个文件。
 * 文件交给 DM 下载引擎下（多线程、断点续传、在“下载”里也看得到），
 * 都下完后按“保存模式”合成或提取；平台拒绝时按“风控冷却时间”暂停后自动重试。
 */
final class MultiJobs {
    private MultiJobs() {}

    static final String[][] MODES = {
            {"merged", "仅保留合成 MP4（默认）"},
            {"both", "合成文件 + 视频轨 + 音频轨"},
            {"separate", "视频轨 + 音频轨，不合成"},
            {"video", "仅视频轨（没有声音）"},
            {"audio", "仅音频轨"},
    };

    static final class Job {
        String id, name, platform, mode, page;
        String state = "down";   // down 下载中 / merge 合成中 / cool 冷却中 / done 完成 / error 出错
        String error = "";
        String out = "";         // 最后得到的文件（主文件）
        final List<String> tasks = new ArrayList<>(); // DM 任务 id；画面 + 声音时第一个是画面
        boolean split;           // 画面、声音分开下载
        long createdAt, coolUntil;
    }

    private static final List<Job> jobs = new ArrayList<>();
    private static boolean loaded;
    private static final Handler main = new Handler(Looper.getMainLooper());
    interface Watcher { void changed(); }
    private static final List<Watcher> watchers = new ArrayList<>();

    static void watch(Watcher w) { watchers.add(w); }
    static void unwatch(Watcher w) { watchers.remove(w); }
    private static void fire() { main.post(() -> { for (Watcher w : new ArrayList<>(watchers)) w.changed(); }); }

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("multi", Context.MODE_PRIVATE); }

    static synchronized List<Job> list(Context c) { load(c); return new ArrayList<>(jobs); }

    @SuppressWarnings("unchecked")
    private static synchronized void load(Context c) {
        if (loaded) return;
        loaded = true;
        Object o = Json.parse(prefs(c).getString("jobs", "[]"));
        if (!(o instanceof List)) return;
        for (Object x : (List<Object>) o) {
            if (!(x instanceof Map)) continue;
            Map<String, Object> m = (Map<String, Object>) x;
            Job j = new Job();
            j.id = Json.str(m, "id", "");
            j.name = Json.str(m, "name", "");
            j.platform = Json.str(m, "platform", "");
            j.mode = Json.str(m, "mode", "merged");
            j.page = Json.str(m, "page", "");
            j.state = Json.str(m, "state", "down");
            j.error = Json.str(m, "error", "");
            j.out = Json.str(m, "out", "");
            j.split = Json.bool(m, "split", false);
            j.createdAt = Json.num(m, "createdAt", 0);
            j.coolUntil = Json.num(m, "coolUntil", 0);
            Object t = m.get("tasks");
            if (t instanceof List) for (Object id : (List<Object>) t) j.tasks.add(String.valueOf(id));
            jobs.add(j);
        }
    }

    private static synchronized void save(Context c) {
        List<Object> l = new ArrayList<>();
        for (Job j : jobs) {
            Map<String, Object> m = new java.util.LinkedHashMap<>();
            m.put("id", j.id); m.put("name", j.name); m.put("platform", j.platform); m.put("mode", j.mode); m.put("page", j.page);
            m.put("state", j.state); m.put("error", j.error); m.put("out", j.out); m.put("split", j.split);
            m.put("createdAt", j.createdAt); m.put("coolUntil", j.coolUntil); m.put("tasks", new ArrayList<Object>(j.tasks));
            l.add(m);
        }
        prefs(c).edit().putString("jobs", Json.write(l)).apply();
    }

    static synchronized void add(Context c, Job j) {
        load(c);
        jobs.add(0, j);
        while (jobs.size() > 100) jobs.remove(jobs.size() - 1);
        save(c);
        fire();
    }

    static synchronized void remove(Context c, Job j) {
        load(c);
        jobs.remove(j);
        save(c);
        fire();
    }

    static Job byTask(Context c, String taskId) {
        for (Job j : list(c)) if (j.tasks.contains(taskId)) return j;
        return null;
    }

    /** 下载引擎的回调（在 DmApp 里注册） */
    static TaskManager.Listener listener(Context app) {
        return new TaskManager.Listener() {
            @Override public void onUpdate() { if (!watchers.isEmpty()) fire(); }
            @Override public void onCompleted(Task t) {
                Job j = byTask(app, t.id);
                if (j == null) return;
                TaskManager m = DmApp.get().manager();
                for (String id : j.tasks) { Task x = m.find(id); if (x == null || !Task.DONE.equals(x.state)) return; }
                finish(app, j); // 这一组都下完了
            }
            @Override public void onFailed(Task t) {
                Job j = byTask(app, t.id);
                if (j == null) return;
                String e = t.error == null ? "" : t.error;
                if (e.contains("403") || e.contains("429") || e.contains("412")) cool(app, j, e);
                else { j.state = "error"; j.error = e; save(app); fire(); }
            }
        };
    }

    /** 风控冷却：平台拒绝下载时暂停这个平台的任务，过几分钟自动重试（最多 3 次） */
    private static void cool(Context c, Job j, String err) {
        int min = prefs(c).getInt("cool_" + j.platform, defaultCool(j.platform));
        int tries = prefs(c).getInt("coolTries_" + j.id, 0);
        if (tries >= 3) { j.state = "error"; j.error = err + "（已重试 3 次，可以在 DM 浏览器里重新打开这个作品再下载）"; save(c); fire(); return; }
        prefs(c).edit().putInt("coolTries_" + j.id, tries + 1).apply();
        j.state = "cool";
        j.coolUntil = System.currentTimeMillis() + min * 60_000L;
        j.error = err;
        save(c);
        fire();
        main.postDelayed(() -> {
            TaskManager m = DmApp.get().manager();
            List<String> again = new ArrayList<>();
            for (String id : j.tasks) { Task x = m.find(id); if (x != null && Task.ERROR.equals(x.state)) again.add(id); }
            j.state = "down";
            j.error = "";
            save(c);
            fire();
            Actions.bg(() -> m.start(again));
            DmApp.get().ensureService();
        }, min * 60_000L);
    }

    static int defaultCool(String platform) {
        switch (platform == null ? "" : platform) {
            case "youtube": case "instagram": return 10;
            case "xiaohongshu": return 8;
            default: return 5;
        }
    }

    /** 下完了：按保存模式合成 / 提取 */
    private static void finish(Context c, Job j) {
        j.state = "merge";
        save(c);
        fire();
        Actions.bg(() -> {
            TaskManager m = DmApp.get().manager();
            List<File> files = new ArrayList<>();
            for (String id : j.tasks) { Task x = m.find(id); files.add(x == null ? null : new File(x.dir, x.filename)); }
            try {
                File first = files.get(0);
                File dir = first.getParentFile();
                String base = j.name;
                if (j.split && files.size() >= 2) {
                    File v = files.get(0), a = files.get(1);
                    switch (j.mode) {
                        case "both": {
                            File out = new File(dir, com.dm.core.Util.uniqueName(dir, base + ".mp4", null));
                            Merger.merge(v, a, out);
                            rename(v, base + "_视频轨.mp4");
                            rename(a, base + "_音频轨.m4a");
                            j.out = out.getAbsolutePath();
                            break;
                        }
                        case "separate":
                            j.out = rename(v, base + "_视频轨.mp4").getAbsolutePath();
                            rename(a, base + "_音频轨.m4a");
                            break;
                        case "video":
                            j.out = rename(v, base + ".mp4").getAbsolutePath();
                            a.delete();
                            break;
                        case "audio":
                            j.out = rename(a, base + ".m4a").getAbsolutePath();
                            v.delete();
                            break;
                        default: {
                            File out = new File(dir, com.dm.core.Util.uniqueName(dir, base + ".mp4", null));
                            Merger.merge(v, a, out);
                            v.delete();
                            a.delete();
                            j.out = out.getAbsolutePath();
                        }
                    }
                } else {
                    File f = first;
                    if ("audio".equals(j.mode) && f.getName().matches("(?i).*\\.(mp4|m4v|mov)$")) {
                        File out = new File(dir, com.dm.core.Util.uniqueName(dir, base + ".m4a", null));
                        Merger.audioOnly(f, out);
                        f.delete();
                        j.out = out.getAbsolutePath();
                    } else if ("video".equals(j.mode) && f.getName().matches("(?i).*\\.(mp4|m4v|mov)$")) {
                        File out = new File(dir, com.dm.core.Util.uniqueName(dir, base + "_无声.mp4", null));
                        Merger.videoOnly(f, out);
                        f.delete();
                        j.out = out.getAbsolutePath();
                    } else j.out = f.getAbsolutePath();
                }
                // 合成用过的任务从下载列表里去掉（文件已经处理好），留下最后的文件
                if (j.split || !j.out.equals(first.getAbsolutePath())) m.remove(new ArrayList<>(j.tasks), false);
                j.state = "done";
                j.error = "";
                android.media.MediaScannerConnection.scanFile(c, new String[]{j.out}, null, null);
            } catch (Exception e) {
                j.state = "error";
                j.error = "合成失败：" + e.getMessage() + "（画面和声音文件已保留在下载文件夹里）";
            }
            save(c);
            fire();
        });
    }

    private static File rename(File f, String name) {
        File dir = f.getParentFile();
        File t = new File(dir, com.dm.core.Util.uniqueName(dir, name, null));
        return f.renameTo(t) ? t : f;
    }

    static String statusText(Job j) {
        switch (j.state) {
            case "merge": return "正在合成…";
            case "done": return "已完成";
            case "cool": {
                long left = Math.max(0, j.coolUntil - System.currentTimeMillis());
                return "平台限制了下载，风控冷却中，约 " + Math.max(1, (left + 59_999) / 60_000) + " 分钟后自动继续";
            }
            case "error": return "失败：" + j.error;
            default: {
                TaskManager m = DmApp.get().manager();
                long done = 0, total = 0;
                boolean known = true;
                for (String id : j.tasks) {
                    Task t = m.find(id);
                    if (t == null) continue;
                    done += t.downloaded;
                    if (t.size > 0) total += t.size; else known = false;
                    if (Task.PAUSED.equals(t.state)) return "已暂停";
                }
                return known && total > 0 ? "下载中 " + (done * 100 / total) + "% · " + com.dm.core.Util.fmtBytes(done) + " / " + com.dm.core.Util.fmtBytes(total)
                        : "下载中 " + com.dm.core.Util.fmtBytes(done);
            }
        }
    }

    static void sortNewest(List<Job> l) { Collections.sort(l, (a, b) -> Long.compare(b.createdAt, a.createdAt)); }
}
