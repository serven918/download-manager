package com.dm.core;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 普通文件下载：多线程分段 + 动态拆分 + 断点续传（和电脑版 downloader.js 同样的算法）。
 * 进度直接写在 Task 的 segments 里，由管理器定时保存。
 */
public final class FileDownloader implements Engine {
    private static final long MIN_SPLIT = 512 * 1024;
    private static final int MAX_RETRY = 6;

    private final Task t;
    private final Throttle limiter;
    private final Listener listener;
    private volatile boolean stopped;
    private volatile Exception failed;
    private final List<HttpURLConnection> conns = Collections.synchronizedList(new ArrayList<HttpURLConnection>());
    private final List<long[]> active = Collections.synchronizedList(new ArrayList<long[]>());
    private FileChannel channel;

    public FileDownloader(Task t, Throttle limiter, Listener listener) {
        this.t = t;
        this.limiter = limiter;
        this.listener = listener;
    }

    private File part() { return new File(t.dir, t.filename + ".dm"); }

    /** 探测：大小、是否支持分段、文件名 */
    public static Object[] probe(String url, java.util.Map<String, String> headers) throws IOException {
        HttpURLConnection c = Http.open(url, headers, "bytes=0-");
        try {
            long size = -1;
            boolean resumable = false;
            if (c.getResponseCode() == 206) {
                Matcher m = Pattern.compile("/(\\d+)\\s*$").matcher(String.valueOf(c.getHeaderField("Content-Range")));
                if (m.find()) { size = Long.parseLong(m.group(1)); resumable = true; }
            } else {
                size = c.getContentLengthLong();
                resumable = String.valueOf(c.getHeaderField("Accept-Ranges")).toLowerCase().contains("bytes") && size > 0;
            }
            if (size <= 0) resumable = false;
            String ct = c.getContentType();
            String name = Util.parseDisposition(c.getHeaderField("Content-Disposition"));
            if (name == null) name = Util.nameFromUrl(c.getURL().toString());
            if (name == null) name = Util.nameFromUrl(url);
            if (name == null) name = "download";
            name = Util.ensureExtension(Util.sanitize(name), ct);
            return new Object[]{size, resumable, name, c.getURL().toString(), ct == null ? "" : ct};
        } finally {
            c.disconnect();
        }
    }

    @Override
    public String run() throws Exception {
        new File(t.dir).mkdirs();
        // 注意：联网和通知改名时都不能拿着任务的锁。
        // 以前拿着任务的锁去通知管理器（要拿管理器的锁），同时管理器保存时拿着自己的锁来读任务 → 两边互等，任务永远卡住、删不掉。
        boolean fresh;
        synchronized (t) { fresh = t.segments.isEmpty() || t.resumable == null; }
        if (fresh) {
            Object[] info = probe(t.url, t.headers);
            if (String.valueOf(info[4]).toLowerCase().contains("mpegurl")) throw new IsHls();
            synchronized (t) {
                t.size = (Long) info[0];
                t.resumable = (Boolean) info[1];
                t.finalUrl = (String) info[3];
                if (!t.userFilename) t.filename = (String) info[2];
                else t.filename = Util.ensureExtension(t.filename, (String) info[4]);
            }
            if (listener != null) listener.onNamed(t);
            synchronized (t) {
                t.segments.clear();
                t.segments.add(new long[]{0, t.size > 0 ? t.size - 1 : -1, 0});
                t.downloaded = 0;
            }
        }
        if (stopped) return "paused";
        boolean exists = part().exists();
        if (!exists || !Boolean.TRUE.equals(t.resumable)) {
            synchronized (t) {
                t.segments.clear();
                t.segments.add(new long[]{0, t.size > 0 ? t.size - 1 : -1, 0});
            }
            if (exists) part().delete();
            exists = false;
        }
        synchronized (t) {
            long d = 0;
            for (long[] s : t.segments) d += s[2] - s[0];
            t.downloaded = d;
        }
        RandomAccessFile raf = new RandomAccessFile(part(), "rw");
        channel = raf.getChannel();
        try {
            if (!exists && t.size > 0 && Boolean.TRUE.equals(t.resumable)) raf.setLength(t.size);
            if (Boolean.TRUE.equals(t.resumable)) {
                try {
                    runSegmented();
                } catch (NoRange e) {
                    t.resumable = false;
                    failed = null;
                    runSingle(raf);
                }
            } else runSingle(raf);
        } finally {
            try { channel.close(); } catch (IOException ignored) { }
            try { raf.close(); } catch (IOException ignored) { }
        }
        if (stopped) return "paused";
        long len = part().length();
        if (t.size > 0 && len != t.size) throw new IOException("文件大小不符（" + len + " / " + t.size + "）");
        if (t.size <= 0) t.size = len;
        if (Util.extOf(t.filename).isEmpty()) {
            // 服务器没说是什么类型：看文件开头的内容补上扩展名
            String e = Util.extFromMagic(part());
            if (!e.isEmpty()) t.filename = t.filename + "." + e;
        }
        File dest = new File(t.dir, t.filename);
        if (dest.exists()) {
            t.filename = Util.uniqueName(new File(t.dir), t.filename, null);
            dest = new File(t.dir, t.filename);
        }
        if (!part().renameTo(dest)) throw new IOException("无法保存文件");
        t.downloaded = t.size;
        return "done";
    }

    static final class NoRange extends IOException { NoRange() { super("服务器不支持分段下载"); } }
    public static final class IsHls extends IOException { IsHls() { super("IS_HLS"); } }

    private long[] nextSegment() {
        synchronized (t) {
            for (long[] s : t.segments) if (s[2] <= s[1] && !active.contains(s)) { active.add(s); return s; }
            // 动态拆分：把剩余最多的分段一分为二
            long[] best = null;
            long bestRemain = 0;
            for (long[] s : t.segments) {
                long remain = s[1] - s[2] + 1;
                if (remain > bestRemain) { best = s; bestRemain = remain; }
            }
            if (best == null || bestRemain < MIN_SPLIT * 2) return null;
            long mid = best[2] + bestRemain / 2;
            long[] seg = {mid, best[1], mid};
            best[1] = mid - 1;
            t.segments.add(seg);
            Collections.sort(t.segments, (a, b) -> Long.compare(a[0], b[0]));
            active.add(seg);
            return seg;
        }
    }

    private void runSegmented() throws Exception {
        int threads = Math.max(1, Math.min(32, t.threads));
        final AtomicInteger running = new AtomicInteger();
        List<Thread> workers = new ArrayList<>();
        for (int i = 0; i < threads; i++) {
            Thread th = new Thread(() -> {
                running.incrementAndGet();
                t.activeConnections = running.get();
                try {
                    while (!stopped && failed == null) {
                        long[] seg = nextSegment();
                        if (seg == null) return;
                        try {
                            fetchSegment(seg);
                        } catch (Exception e) {
                            if (!stopped && failed == null) {
                                failed = e;
                                disconnectAll();
                            }
                        } finally {
                            active.remove(seg);
                        }
                    }
                } finally {
                    t.activeConnections = running.decrementAndGet();
                }
            }, "dm-seg-" + i);
            workers.add(th);
            th.start();
        }
        for (Thread th : workers) th.join();
        if (failed != null && !stopped) throw failed;
    }

    private void fetchSegment(long[] seg) throws Exception {
        int attempts = 0;
        while (!stopped && failed == null) {
            synchronized (t) { if (seg[2] > seg[1]) return; }
            long got = 0;
            try {
                got = streamRange(seg);
            } catch (NoRange e) {
                throw e;
            } catch (Http.HttpError e) {
                if (e.fatal()) throw e;
            } catch (IOException e) {
                if (stopped || failed != null) return;
            }
            if (got > 0) attempts = 0;
            else {
                synchronized (t) { if (seg[2] > seg[1]) return; }
                if (++attempts > MAX_RETRY) throw new IOException("多次重试仍无法连接服务器");
                Util.sleep(Math.min(8000, 800L * attempts));
            }
        }
    }

    private long streamRange(long[] seg) throws IOException {
        long from, to;
        synchronized (t) { from = seg[2]; to = seg[1]; }
        HttpURLConnection c = Http.open(t.finalUrl != null ? t.finalUrl : t.url, t.headers, "bytes=" + from + "-" + to);
        conns.add(c);
        long read = 0;
        try {
            if (c.getResponseCode() == 200 && from != 0) throw new NoRange();
            InputStream in = c.getInputStream();
            byte[] buf = new byte[64 * 1024];
            int n;
            while (!stopped && (n = in.read(buf)) > 0) {
                if (limiter != null) limiter.consume(n);
                long at;
                int len;
                synchronized (t) {
                    long remain = seg[1] - seg[2] + 1; // 拆分可能缩短了这一段
                    if (remain <= 0) break;
                    len = (int) Math.min(n, remain);
                    at = seg[2];
                    seg[2] += len; // 先占位，防止拆分点落在正在写的数据里
                    t.downloaded += len;
                }
                ByteBuffer bb = ByteBuffer.wrap(buf, 0, len);
                long p = at;
                while (bb.hasRemaining()) p += channel.write(bb, p);
                read += len;
                synchronized (t) { if (seg[2] > seg[1]) break; }
            }
            return read;
        } finally {
            conns.remove(c);
            c.disconnect();
        }
    }

    /** 不支持分段：单线程，失败只能从头再来 */
    private void runSingle(RandomAccessFile raf) throws Exception {
        int attempts = 0;
        while (!stopped) {
            synchronized (t) {
                t.downloaded = 0;
                t.segments.clear();
                t.segments.add(new long[]{0, t.size > 0 ? t.size - 1 : -1, 0});
            }
            raf.setLength(0);
            try {
                HttpURLConnection c = Http.open(t.finalUrl != null ? t.finalUrl : t.url, t.headers, null);
                conns.add(c);
                try {
                    InputStream in = c.getInputStream();
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    long pos = 0;
                    while (!stopped && (n = in.read(buf)) > 0) {
                        if (limiter != null) limiter.consume(n);
                        ByteBuffer bb = ByteBuffer.wrap(buf, 0, n);
                        while (bb.hasRemaining()) pos += channel.write(bb, pos);
                        synchronized (t) { t.segments.get(0)[2] = pos; t.downloaded = pos; }
                    }
                    if (stopped) return;
                    if (t.size > 0 && pos < t.size) throw new IOException("连接提前断开");
                    return;
                } finally {
                    conns.remove(c);
                    c.disconnect();
                }
            } catch (Http.HttpError e) {
                if (e.fatal() || ++attempts > MAX_RETRY) throw e;
            } catch (IOException e) {
                if (stopped) return;
                if (++attempts > MAX_RETRY) throw e;
            }
            Util.sleep(Math.min(8000, 800L * attempts));
        }
    }

    private void disconnectAll() {
        synchronized (conns) {
            for (HttpURLConnection c : conns) {
                try { c.disconnect(); } catch (Exception ignored) { }
            }
        }
    }

    @Override
    public void stop() {
        stopped = true;
        new Thread(this::disconnectAll).start(); // disconnect 可能阻塞，放到别的线程
    }
}
