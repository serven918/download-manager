package com.dm.core;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;

/** 任务队列、并发数、限速、测速、保存进度（和电脑版 manager.js 同样的规则）。不依赖安卓，可以在电脑上测试。 */
public final class TaskManager {
    /** 下载完以后还要做的事（安卓那边设置：画面和声音分开的视频，把声音合进去）。抛出异常就算这个任务出错 */
    public interface PostProcess { void run(Task t) throws Exception; }
    public volatile PostProcess postProcess;
    /** 文件删掉了、改名了：告诉手机的媒体库（“我的文件”、相册靠它显示），不然会留下已经没了的旧记录 */
    public interface MediaChanged { void paths(String... paths); }
    public volatile MediaChanged mediaChanged;
    private void media(String... paths) { MediaChanged m = mediaChanged; if (m != null) try { m.paths(paths); } catch (Exception ignored) { } }

    public interface Listener {
        void onUpdate();
        void onCompleted(Task t);
        void onFailed(Task t);
    }

    private final File tasksFile;
    private final File settingsFile;
    public final Map<String, Object> settings = new LinkedHashMap<>();
    // 界面线程读列表时不加锁（CopyOnWriteArrayList），避免后台拿着锁时界面卡住出现“应用无响应”
    private final List<Task> tasks = new java.util.concurrent.CopyOnWriteArrayList<>(); // 新的在前
    private final Map<String, Engine> active = new java.util.concurrent.ConcurrentHashMap<>();
    private final Map<String, long[]> samples = new HashMap<>(); // id -> {bytes, time}
    private final Throttle limiter = new Throttle(0);
    private final List<Listener> listeners = new CopyOnWriteArrayList<>();
    private volatile boolean closing;
    private volatile boolean dirty;
    private final Thread ticker;

    public TaskManager(File dataDir, String defaultDir) {
        dataDir.mkdirs();
        tasksFile = new File(dataDir, "tasks.json");
        trashFile = new File(dataDir, "trash.json");
        settingsFile = new File(dataDir, "settings.json");
        settings.put("downloadDir", defaultDir);
        settings.put("threads", 8L);
        settings.put("maxConcurrent", 3L);
        settings.put("speedLimitKB", 0L);
        settings.put("clipboardDetect", true);
        settings.put("allowExtChange", false);
        settings.put("deleteFilesDefault", false);
        settings.put("notifyOnComplete", true);
        settings.put("schedOn", false);
        settings.put("schedStart", "02:00");
        settings.put("schedStop", "07:00");
        settings.put("lastSeenVersion", "");
        Map<String, Object> saved = readMap(settingsFile);
        if (saved != null) settings.putAll(saved);
        limiter.setRate(num("speedLimitKB") * 1024);
        Object list = readAny(tasksFile);
        if (list instanceof List) {
            for (Object o : (List<?>) list) {
                try {
                    @SuppressWarnings("unchecked") Task t = Task.fromMap((Map<String, Object>) o);
                    DmLog.w("读取 " + DmLog.brief(t));
                    if (Task.DOWNLOADING.equals(t.state)) t.state = Task.QUEUED;
                    // 旧版本下载的没有扩展名的文件：按内容补上扩展名
                    if (Task.DONE.equals(t.state) && Util.extOf(t.filename).isEmpty()) {
                        File old = new File(t.dir, t.filename);
                        String e = old.exists() ? Util.extFromMagic(old) : "";
                        if (!e.isEmpty()) {
                            String nn = Util.uniqueName(new File(t.dir), t.filename + "." + e, null);
                            if (old.renameTo(new File(t.dir, nn))) { t.filename = nn; dirty = true; }
                        }
                    }
                    tasks.add(t);
                } catch (Exception ex) { DmLog.e("读取一个任务出错", ex); }
            }
        }
        DmLog.w("任务列表读取完成，共 " + tasks.size() + " 个");
        Object tl = readAny(trashFile);
        if (tl instanceof List) for (Object o : (List<?>) tl) {
            try {
                @SuppressWarnings("unchecked") Map<String, Object> mm = (Map<String, Object>) o;
                Task t = Task.fromMap(mm);
                t.wasState = mm.get("wasState") instanceof String ? (String) mm.get("wasState") : t.state;
                t.deletedAt = mm.get("deletedAt") instanceof Number ? ((Number) mm.get("deletedAt")).longValue() : 0;
                trash.add(t);
            } catch (Exception ignored) { }
        }
        ticker = new Thread(this::tickLoop, "dm-tick");
        ticker.setDaemon(true);
        ticker.start();
        pump();
    }

    // ---------- 设置 ----------
    public long num(String k) {
        Object v = settings.get(k);
        return v instanceof Number ? ((Number) v).longValue() : 0;
    }

    public boolean flag(String k) { return Boolean.TRUE.equals(settings.get(k)); }

    public String str(String k) {
        Object v = settings.get(k);
        return v == null ? "" : v.toString();
    }

    public synchronized void updateSettings(Map<String, Object> patch) {
        settings.putAll(patch);
        settings.put("threads", Math.max(1, Math.min(32, num("threads"))));
        settings.put("maxConcurrent", Math.max(1, Math.min(10, num("maxConcurrent"))));
        settings.put("speedLimitKB", Math.max(0, num("speedLimitKB")));
        limiter.setRate(num("speedLimitKB") * 1024);
        writeFile(settingsFile, Json.write(settings));
        pump();
        fire();
    }

    // ---------- 任务 ----------
    public List<Task> list() { return new ArrayList<>(tasks); }

    public Task find(String id) {
        for (Task t : tasks) if (t.id.equals(id)) return t;
        return null;
    }

    private Set<String> reserved(Task except) {
        Set<String> s = new HashSet<>();
        for (Task t : tasks) if (t != except && !Task.DONE.equals(t.state)) s.add(new File(t.dir, t.filename).getAbsolutePath().toLowerCase(Locale.ROOT));
        return s;
    }

    public synchronized Task add(String url, String filename, String dir, int threads, Map<String, String> headers, String kind, boolean start) {
        return add(url, filename, dir, threads, headers, kind, start, null);
    }

    /** audioUrl：画面和声音分开的视频（Instagram 等），下完画面后把这个声音文件合进去 */
    public synchronized Task add(String url, String filename, String dir, int threads, Map<String, String> headers, String kind, boolean start, String audioUrl) {
        if (url == null || !url.matches("(?i)^https?://\\S+$")) throw new IllegalArgumentException("只支持 http / https 链接");
        Task t = new Task();
        t.id = UUID.randomUUID().toString();
        t.url = url;
        t.dir = dir == null || dir.isEmpty() ? str("downloadDir") : dir;
        String name = filename != null && !filename.trim().isEmpty() ? filename : Util.nameFromUrl(url);
        t.filename = Util.sanitize(name == null ? "download" : name);
        t.userFilename = filename != null && !filename.trim().isEmpty();
        t.threads = threads > 0 ? threads : (int) num("threads");
        if (headers != null) t.headers.putAll(headers);
        if (audioUrl != null && audioUrl.matches("(?i)^https?://\\S+$")) t.audioUrl = audioUrl;
        t.kind = "hls".equals(kind) || url.matches("(?i).*\\.m3u8([?#].*)?$") ? "hls" : "file";
        if ("hls".equals(t.kind)) t.filename = t.filename.replaceAll("(?i)\\.(m3u8|m3u|ts|mp4)$", "") + ".ts";
        t.state = start ? Task.QUEUED : Task.PAUSED;
        t.createdAt = System.currentTimeMillis();
        t.filename = Util.uniqueName(new File(t.dir), t.filename, reserved(null));
        tasks.add(0, t);
        dirty = true;
        save();
        pump();
        fire();
        return t;
    }

    public synchronized void start(List<String> ids) {
        for (String id : ids) {
            Task t = find(id);
            if (t != null && (Task.PAUSED.equals(t.state) || Task.ERROR.equals(t.state))) { t.state = Task.QUEUED; t.error = ""; }
        }
        dirty = true;
        pump();
        fire();
    }

    public void pause(List<String> ids) {
        List<Engine> stops = new ArrayList<>();
        synchronized (this) {
            for (String id : ids) {
                Task t = find(id);
                if (t == null) continue;
                if (Task.QUEUED.equals(t.state)) t.state = Task.PAUSED;
                Engine e = active.get(id);
                if (e != null) { t.pauseTo = Task.PAUSED; stops.add(e); }
            }
        }
        for (Engine e : stops) e.stop();
        waitStopped(ids);
        dirty = true;
        fire();
    }

    private void waitStopped(List<String> ids) {
        for (int i = 0; i < 200; i++) {
            boolean any = false;
            synchronized (this) { for (String id : ids) if (active.containsKey(id)) any = true; }
            if (!any) return;
            Util.sleep(50);
        }
    }

    public void startAll() {
        List<String> ids = new ArrayList<>();
        for (Task t : list()) if (!Task.DONE.equals(t.state)) ids.add(t.id);
        start(ids);
    }

    public void pauseAll() {
        List<String> ids = new ArrayList<>();
        for (Task t : list()) if (Task.DOWNLOADING.equals(t.state) || Task.QUEUED.equals(t.state)) ids.add(t.id);
        pause(ids);
    }

    public void remove(List<String> ids, boolean deleteFiles) {
        // 先从列表里拿掉（马上就看不到了），再停下载线程：连不上服务器的任务停下来可能要等很久，不能让人以为删不掉
        DmLog.w("删除开始：" + ids + " 同时删文件=" + deleteFiles);
        List<Task> gone = new ArrayList<>();
        List<Engine> stops = new ArrayList<>();
        synchronized (this) {
            for (String id : ids) {
                Task t = find(id);
                if (t == null) { DmLog.w("删除：列表里找不到 " + id + "（列表共 " + tasks.size() + " 个）"); continue; }
                DmLog.w("删除：找到 " + DmLog.brief(t) + " 正在下载=" + active.containsKey(id));
                tasks.remove(t);
                t.removed = true;
                t.pauseTo = Task.PAUSED;
                gone.add(t);
                toTrash(t);
                Engine e = active.get(id);
                if (e != null) stops.add(e);
            }
            dirty = true;
        }
        fire();
        save();
        DmLog.w("删除：已从列表去掉并保存，列表剩 " + tasks.size() + " 个");
        for (Engine e : stops) e.stop();
        waitStopped(ids);
        synchronized (this) { for (String id : ids) if (active.containsKey(id)) DmLog.w("删除：下载线程 10 秒内没停下 " + id); }
        // 删除临时文件、分片文件夹（可能有上千个分片）和下载好的文件：不占着锁
        for (Task t : gone) {
            new File(t.dir, t.filename + ".dm").delete();
            HlsDownloader.deleteDir(new File(t.dir, t.filename + ".dm.parts"));
            if (deleteFiles && Task.DONE.equals(t.state)) { File f = new File(t.dir, t.filename); f.delete(); media(f.getAbsolutePath()); }
        }
    }

    // ---------- 删除过的任务（和电脑 DM 的“删除过”一样）：可以重新下载；在这里再删就永久删除，最多留 500 个 ----------
    private final File trashFile;
    private final List<Task> trash = new ArrayList<>();

    private synchronized void toTrash(Task t) {
        try {
            Map<String, Object> m = t.toMap();
            Task c = Task.fromMap(m);
            c.wasState = t.state;
            c.deletedAt = System.currentTimeMillis();
            trash.removeIf(x -> x.id.equals(c.id));
            trash.add(0, c);
            while (trash.size() > 500) trash.remove(trash.size() - 1);
            saveTrash();
        } catch (Exception e) { DmLog.e("放进“删除过”出错", e); }
    }

    private void saveTrash() {
        List<Object> out = new ArrayList<>();
        synchronized (this) { for (Task t : trash) { Map<String, Object> m = t.toMap(); m.put("wasState", t.wasState); m.put("deletedAt", t.deletedAt); out.add(m); } }
        String json = Json.write(out);
        synchronized (writeLock) { writeFile(trashFile, json); }
    }

    /** 删除过的任务（新删的在前面） */
    public synchronized List<Task> trash() { return new ArrayList<>(trash); }

    /** 重新下载删除过的任务：从“删除过”里拿出来，重新从头下载 */
    public Task restoreFromTrash(String id) {
        Task old;
        synchronized (this) {
            old = null;
            for (Task t : trash) if (t.id.equals(id)) old = t;
            if (old == null) return null;
            trash.remove(old);
        }
        saveTrash();
        DmLog.w("重新下载删除过的任务：" + DmLog.brief(old));
        return add(old.url, old.filename, old.dir, (int) num("threads"), old.headers, old.kind, true, old.audioUrl);
    }

    /** 永久删除（从“删除过”里去掉） */
    public void purgeTrash(List<String> ids) {
        synchronized (this) { trash.removeIf(t -> ids.contains(t.id)); }
        saveTrash();
        fire();
    }

    public synchronized void clearCompleted() { clearCompleted(false); }

    /** 清除已完成；deleteFiles = true 时同时删除磁盘上的文件 */
    public void clearCompleted(boolean deleteFiles) {
        List<Task> done = new ArrayList<>();
        synchronized (this) {
            for (Task t : tasks) if (Task.DONE.equals(t.state)) done.add(t);
            tasks.removeAll(done);
            for (Task t : done) toTrash(t);
            dirty = true;
        }
        fire();
        save();
        if (deleteFiles) for (Task t : done) { File f = new File(t.dir, t.filename); f.delete(); media(f.getAbsolutePath()); }
    }

    /** 重命名：已完成的改磁盘上的文件；没完成的连临时文件一起改 */
    public synchronized void rename(String id, String newName) throws IOException {
        Task t = find(id);
        if (t == null) throw new IOException("任务不存在");
        if (newName == null || newName.trim().isEmpty()) throw new IOException("文件名不能为空");
        String name = Util.sanitize(newName.trim());
        if (name.equals(t.filename)) return;
        if (active.containsKey(id)) throw new IOException("正在下载的任务请先暂停，再重命名");
        File target = new File(t.dir, name);
        if (target.exists() || new File(t.dir, name + ".dm").exists() || reserved(t).contains(target.getAbsolutePath().toLowerCase(Locale.ROOT))) {
            throw new IOException("该文件夹里已经有同名文件");
        }
        if (Task.DONE.equals(t.state)) {
            File old = new File(t.dir, t.filename);
            if (old.exists() && !old.renameTo(target)) throw new IOException("重命名失败");
            media(old.getAbsolutePath(), target.getAbsolutePath());
        } else {
            for (String suffix : new String[]{".dm", ".dm.parts"}) {
                File old = new File(t.dir, t.filename + suffix);
                if (old.exists()) old.renameTo(new File(t.dir, name + suffix));
            }
        }
        t.filename = name;
        t.userFilename = true;
        dirty = true;
        save();
        fire();
    }

    public synchronized void setUrl(String id, String url) throws IOException {
        Task t = find(id);
        if (t == null) throw new IOException("任务不存在");
        url = url == null ? "" : url.trim();
        if (!url.matches("(?i)^https?://\\S+$")) throw new IOException("下载地址必须以 http:// 或 https:// 开头");
        if (url.equals(t.url)) return;
        if (active.containsKey(id)) throw new IOException("正在下载的任务请先暂停，再修改地址");
        t.url = url;
        t.finalUrl = null;
        if (url.matches("(?i).*\\.m3u8([?#].*)?$")) t.kind = "hls";
        dirty = true;
        save();
        fire();
    }

    /** 重新下载：清空进度从头开始 */
    public void restart(String id, boolean deleteFile) {
        pause(java.util.Collections.singletonList(id));
        synchronized (this) {
            Task t = find(id);
            if (t == null) return;
            new File(t.dir, t.filename + ".dm").delete();
            HlsDownloader.deleteDir(new File(t.dir, t.filename + ".dm.parts"));
            File fin = new File(t.dir, t.filename);
            if (Task.DONE.equals(t.state) && fin.exists()) {
                if (deleteFile) fin.delete();
                else t.filename = Util.uniqueName(new File(t.dir), t.filename, reserved(t));
            }
            t.state = Task.QUEUED;
            t.segments.clear();
            t.downloaded = 0;
            t.size = -1;
            t.finalUrl = null;
            t.resumable = null;
            t.error = "";
            t.completedAt = 0;
            t.hlsTotal = 0;
            t.hlsDone = 0;
            dirty = true;
            save();
            pump();
        }
        fire();
    }

    // ---------- 调度 ----------
    private synchronized void pump() {
        if (closing) return;
        int running = active.size();
        for (int i = tasks.size() - 1; i >= 0 && running < num("maxConcurrent"); i--) {
            Task t = tasks.get(i);
            if (Task.QUEUED.equals(t.state) && !active.containsKey(t.id)) {
                launch(t);
                running++;
            }
        }
    }

    private void launch(final Task t) {
        DmLog.w("开始下载 " + DmLog.brief(t));
        t.state = Task.DOWNLOADING;
        t.error = "";
        t.pauseTo = null;
        Engine.Listener named = task -> {
            synchronized (TaskManager.this) {
                task.filename = Util.uniqueName(new File(task.dir), task.filename, reserved(task));
                dirty = true;
            }
        };
        final Engine e = "hls".equals(t.kind) ? new HlsDownloader(t, limiter, named) : new FileDownloader(t, limiter, named);
        active.put(t.id, e);
        samples.put(t.id, new long[]{t.downloaded, System.currentTimeMillis()});
        Thread th = new Thread(() -> {
            String result = null;
            Exception err = null;
            try {
                result = e.run();
                PostProcess pp = postProcess;
                if ("done".equals(result) && t.audioUrl != null && pp != null && !t.removed) {
                    DmLog.w("画面下完，合进声音 " + DmLog.brief(t));
                    pp.run(t);
                }
            } catch (Exception ex) {
                err = ex;
            } catch (OutOfMemoryError oom) {
                // 内存不够：这个任务出错就行，软件不闪退（闪退后重开又会自动继续下载，变成一直崩溃）
                err = new java.io.IOException("手机内存不够，无法下载这个视频");
            }
            boolean completed = false, failedNow = false;
            DmLog.w("下载线程结束 " + DmLog.brief(t) + " 结果=" + result + (err == null ? "" : " 出错=" + err));
            synchronized (TaskManager.this) {
                if (t.removed) {
                    // 下载中被删掉的任务：线程结束就行，不再改状态、不通知
                    active.remove(t.id);
                    pump();
                    return;
                }
                if (err instanceof FileDownloader.IsHls) {
                    // 链接其实是 m3u8 视频流：换引擎重来
                    t.kind = "hls";
                    t.segments.clear();
                    t.filename = t.filename.replaceAll("(?i)\\.(m3u8|m3u|ts|mp4)$", "") + ".ts";
                    t.state = Task.QUEUED;
                } else if (err != null) {
                    t.state = Task.ERROR;
                    t.error = Http.friendly(err);
                    failedNow = true;
                } else if ("done".equals(result)) {
                    t.state = Task.DONE;
                    t.completedAt = System.currentTimeMillis();
                    completed = true;
                } else {
                    t.state = t.pauseTo != null ? t.pauseTo : Task.PAUSED;
                }
                t.pauseTo = null;
                t.speed = 0;
                t.eta = -1;
                t.activeConnections = 0;
                active.remove(t.id);
                dirty = true;
                pump();
            }
            save(); // 写文件不占着锁
            final boolean c = completed, f = failedNow;
            if (c || f) events.execute(() -> {
                for (Listener l : listeners) {
                    try { if (c) l.onCompleted(t); else l.onFailed(t); } catch (Throwable ignored) { }
                }
            });
            fire();
        }, "dm-task");
        th.start();
    }

    /** 定时（和电脑 DM 一样）：每天到了开始时间全部开始，到了停止时间全部暂停；同一分钟只做一次 */
    private String lastSchedKey = "";
    public interface ScheduleListener { void fired(boolean start); }
    public volatile ScheduleListener scheduleListener;
    private void checkSchedule() {
        if (!flag("schedOn")) return;
        java.util.Calendar c = java.util.Calendar.getInstance();
        String hhmm = String.format(java.util.Locale.ROOT, "%02d:%02d", c.get(java.util.Calendar.HOUR_OF_DAY), c.get(java.util.Calendar.MINUTE));
        String key = c.get(java.util.Calendar.DAY_OF_YEAR) + " " + hhmm;
        if (key.equals(lastSchedKey)) return;
        if (hhmm.equals(str("schedStart"))) { lastSchedKey = key; DmLog.w("定时：到了开始时间，全部开始"); startAll(); if (scheduleListener != null) scheduleListener.fired(true); }
        else if (hhmm.equals(str("schedStop"))) { lastSchedKey = key; DmLog.w("定时：到了停止时间，全部暂停"); pauseAll(); if (scheduleListener != null) scheduleListener.fired(false); }
    }

    private void tickLoop() {
        long lastSave = 0;
        int n = 0;
        while (true) {
            Util.sleep(500);
            if (++n % 20 == 0) { try { checkSchedule(); } catch (Exception e) { DmLog.e("定时出错", e); } }
            boolean anyActive, doSave = false;
            synchronized (this) {
                long now = System.currentTimeMillis();
                for (String id : active.keySet()) {
                    Task t = find(id);
                    if (t == null) continue;
                    long[] s = samples.get(id);
                    if (s == null) s = new long[]{t.downloaded, now};
                    double dt = (now - s[1]) / 1000.0;
                    if (dt > 0) {
                        double inst = Math.max(0, (t.downloaded - s[0]) / dt);
                        t.speed = t.speed > 0 ? t.speed * 0.7 + inst * 0.3 : inst;
                        long total = t.displaySize();
                        t.eta = total > 0 && t.speed > 1 ? Math.max(0, total - t.downloaded) / t.speed : -1;
                    }
                    samples.put(id, new long[]{t.downloaded, now});
                }
                anyActive = !active.isEmpty();
                if ((anyActive || dirty) && now - lastSave > 2000) {
                    doSave = true;
                    lastSave = now;
                }
            }
            if (doSave) save(); // 写文件不占着锁
            if (anyActive) fire();
        }
    }

    public boolean isBusy() {
        if (!active.isEmpty()) return true;
        for (Task t : tasks) if (Task.QUEUED.equals(t.state)) return true;
        return false;
    }

    public double totalSpeed() {
        double s = 0;
        for (String id : active.keySet()) { Task t = find(id); if (t != null) s += t.speed; }
        return s;
    }

    public void addListener(Listener l) { listeners.add(l); }
    public void removeListener(Listener l) { listeners.remove(l); }

    /** 通知界面刷新：交给单独的线程，不在锁里调用界面代码；连续多次只通知一次 */
    private final java.util.concurrent.ExecutorService events = java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
        Thread th = new Thread(r, "dm-events");
        th.setDaemon(true);
        return th;
    });
    private final java.util.concurrent.atomic.AtomicBoolean firePending = new java.util.concurrent.atomic.AtomicBoolean();

    private void fire() {
        if (!firePending.compareAndSet(false, true)) return;
        events.execute(() -> {
            firePending.set(false);
            for (Listener l : listeners) {
                try { l.onUpdate(); } catch (Throwable ignored) { }
            }
        });
    }

    private final Object writeLock = new Object();

    public void save() {
        // 先复制一份列表就放开锁，再逐个读任务：不能拿着管理器的锁去等任务的锁（会和下载线程互等卡死）
        List<Task> copy;
        synchronized (this) {
            dirty = false;
            copy = new ArrayList<>(tasks);
        }
        List<Object> out = new ArrayList<>();
        for (Task t : copy) out.add(t.toMap());
        String json = Json.write(out);
        synchronized (writeLock) { writeFile(tasksFile, json); }
    }

    /** 退出前：暂停正在下载的任务，下次打开自动继续 */
    public void shutdown() {
        List<String> ids = new ArrayList<>();
        List<Engine> stops = new ArrayList<>();
        synchronized (this) {
            closing = true;
            for (Map.Entry<String, Engine> e : active.entrySet()) {
                Task t = find(e.getKey());
                if (t != null) t.pauseTo = Task.QUEUED;
                ids.add(e.getKey());
                stops.add(e.getValue());
            }
        }
        for (Engine e : stops) e.stop();
        waitStopped(ids);
        save();
    }

    // ---------- 文件 ----------
    private static void writeFile(File f, String s) {
        try {
            File tmp = new File(f.getPath() + ".tmp");
            try (OutputStream os = new FileOutputStream(tmp)) { os.write(s.getBytes(StandardCharsets.UTF_8)); }
            if (!tmp.renameTo(f)) { f.delete(); tmp.renameTo(f); }
        } catch (IOException e) { DmLog.e("保存 " + f.getName() + " 失败", e); }
    }

    private static Object readAny(File f) {
        try {
            if (!f.exists()) return null;
            byte[] b = new byte[(int) f.length()];
            try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
                int off = 0, n;
                while (off < b.length && (n = in.read(b, off, b.length - off)) > 0) off += n;
            }
            return Json.parse(new String(b, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> readMap(File f) {
        Object o = readAny(f);
        return o instanceof Map ? (Map<String, Object>) o : null;
    }
}
