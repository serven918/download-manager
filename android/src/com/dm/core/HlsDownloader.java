package com.dm.core;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** HLS（m3u8）视频流：选最高画质、多线程下载分片、AES-128 解密、按分片续传、合并（和电脑版 hls.js 同样的规则）。 */
public final class HlsDownloader implements Engine {
    private static final int MAX_RETRY = 6;

    static final class Key { String method, uri, iv; }
    static final class Seg { String url; long seq; Key key; long rStart = -1, rEnd = -1; }
    static final class Playlist {
        boolean master, ended;
        List<String[]> variants = new ArrayList<>(); // {url, bandwidth, resolution}
        List<Seg> segs = new ArrayList<>();
        String mapUrl;
        long mapStart = -1, mapEnd = -1;
        double duration;
    }

    private final Task t;
    private final Throttle limiter;
    private final Listener listener;
    private volatile boolean stopped;
    private volatile Exception failed;
    private final Map<String, byte[]> keys = new HashMap<>();
    private final List<HttpURLConnection> conns = Collections.synchronizedList(new ArrayList<HttpURLConnection>());

    public HlsDownloader(Task t, Throttle limiter, Listener listener) {
        this.t = t;
        this.limiter = limiter;
        this.listener = listener;
    }

    private static Map<String, String> attrs(String s) {
        Map<String, String> out = new HashMap<>();
        Matcher m = Pattern.compile("([A-Z0-9-]+)=(\"[^\"]*\"|[^,]*)").matcher(s);
        while (m.find()) out.put(m.group(1), m.group(2).replaceAll("^\"|\"$", ""));
        return out;
    }

    static String resolve(String base, String rel) throws IOException { return new URL(new URL(base), rel).toString(); }

    static Playlist parse(String text, String base) throws IOException {
        if (!text.trim().replace(String.valueOf((char) 0xFEFF), "").startsWith("#EXTM3U")) throw new IOException("不是有效的 m3u8 播放列表");
        Playlist pl = new Playlist();
        Map<String, String> stream = null;
        Key key = null;
        long seq0 = 0;
        double inf = -1;
        long rangeNext = 0;
        long[] range = null;
        for (String raw : text.split("\\r?\\n")) {
            String line = raw.trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("#EXT-X-STREAM-INF:")) { stream = attrs(line.substring(18)); continue; }
            if (line.startsWith("#EXT-X-MEDIA-SEQUENCE:")) { seq0 = Long.parseLong(line.substring(22).trim()); continue; }
            if (line.startsWith("#EXT-X-KEY:")) {
                Map<String, String> a = attrs(line.substring(11));
                String method = a.get("METHOD");
                if (method == null || "NONE".equals(method)) key = null;
                else { key = new Key(); key.method = method; key.uri = a.get("URI") == null ? "" : resolve(base, a.get("URI")); key.iv = a.get("IV"); }
                continue;
            }
            if (line.startsWith("#EXT-X-MAP:")) {
                Map<String, String> ma = attrs(line.substring(11));
                pl.mapUrl = resolve(base, ma.get("URI"));
                // 视频头信息也可能只是大文件里的一小段（BYTERANGE="长度@开始位置"），只取这一段
                String br = ma.get("BYTERANGE");
                if (br != null && !br.isEmpty()) {
                    try {
                        String[] p = br.split("@");
                        long len = Long.parseLong(p[0].trim());
                        long st = p.length > 1 ? Long.parseLong(p[1].trim()) : 0;
                        pl.mapStart = st; pl.mapEnd = st + len - 1;
                    } catch (NumberFormatException ignored) { /* 格式不对就整段取 */ }
                }
                continue;
            }
            if (line.startsWith("#EXTINF:")) {
                try { inf = Double.parseDouble(line.substring(8).split(",")[0].trim()); } catch (Exception e) { inf = 0; }
                continue;
            }
            if (line.startsWith("#EXT-X-BYTERANGE:")) {
                String[] p = line.substring(17).split("@");
                long len = Long.parseLong(p[0].trim());
                long st = p.length > 1 ? Long.parseLong(p[1].trim()) : rangeNext;
                range = new long[]{st, st + len - 1};
                rangeNext = st + len;
                continue;
            }
            if (line.equals("#EXT-X-ENDLIST")) { pl.ended = true; continue; }
            if (line.startsWith("#")) continue;
            String url = resolve(base, line);
            if (stream != null) {
                pl.variants.add(new String[]{url, stream.containsKey("BANDWIDTH") ? stream.get("BANDWIDTH") : "0", stream.containsKey("RESOLUTION") ? stream.get("RESOLUTION") : ""});
                stream = null;
                continue;
            }
            Seg s = new Seg();
            s.url = url;
            s.seq = seq0 + pl.segs.size();
            s.key = key;
            if (range != null) { s.rStart = range[0]; s.rEnd = range[1]; range = null; }
            pl.segs.add(s);
            pl.duration += Math.max(0, inf);
            inf = -1;
        }
        if (!pl.variants.isEmpty()) {
            pl.master = true;
            Collections.sort(pl.variants, (a, b) -> Long.compare(Long.parseLong(b[1]), Long.parseLong(a[1])));
        }
        return pl;
    }

    private String fetchText(String url) throws IOException {
        HttpURLConnection c = Http.open(url, t.headers, null);
        try {
            return new String(readAll(c.getInputStream(), false, -1), StandardCharsets.UTF_8);
        } finally {
            c.disconnect();
        }
    }

    /** 一个分片最多放进内存这么多；再大就是服务器给错了（例如把整部片子都发过来），停下报错，不让手机内存爆掉 */
    static final long MAX_SEG = 48L * 1024 * 1024;

    /** limit：只要这么多字节（服务器不按范围给数据时，多出来的不要）；-1 表示全要 */
    private byte[] readAll(InputStream in, boolean count, long limit) throws IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[64 * 1024];
        int n;
        long got = 0;
        try {
            while ((n = in.read(buf, 0, limit >= 0 ? (int) Math.min(buf.length, limit - bo.size()) : buf.length)) > 0) {
                if (stopped) throw new IOException("stopped");
                if (bo.size() + n > MAX_SEG) throw new Fatal("视频分片太大（超过 48MB），手机内存放不下，无法下载这个视频");
                if (count && limiter != null) limiter.consume(n);
                bo.write(buf, 0, n);
                if (count) { got += n; synchronized (t) { t.downloaded += n; } }
            }
        } catch (IOException e) {
            if (count) synchronized (t) { t.downloaded -= got; } // 没下完的分片不计入
            throw e;
        }
        return bo.toByteArray();
    }

    private File partsDir() { return new File(t.dir, t.filename + ".dm.parts"); }
    private File segFile(int i) { return new File(partsDir(), String.format("%06d.seg", i)); }

    @Override
    public String run() throws Exception {
        new File(t.dir).mkdirs();
        String mediaUrl = t.url;
        Playlist pl = parse(fetchText(t.url), t.url);
        String resolution = "";
        if (pl.master) {
            String[] v = pl.variants.get(0);
            mediaUrl = v[0];
            resolution = v[2];
            pl = parse(fetchText(mediaUrl), mediaUrl);
        }
        if (!pl.ended) throw new Fatal("这是直播流，暂不支持下载");
        if (pl.segs.isEmpty()) throw new IOException("播放列表里没有视频分片");
        for (Seg s : pl.segs) if (s.key != null && !"AES-128".equals(s.key.method)) throw new Fatal("视频使用了 " + s.key.method + " 加密（DRM 保护），无法下载");
        boolean first = t.hlsTotal == 0;
        if (!first && t.hlsTotal != pl.segs.size()) deleteDir(partsDir());
        if (first) {
            String base = t.filename.replaceAll("(?i)\\.(m3u8|m3u|ts|mp4)$", "");
            t.filename = (base.isEmpty() ? "video" : base) + (pl.mapUrl != null ? ".mp4" : ".ts");
            if (listener != null) listener.onNamed(t);
        }
        t.hlsTotal = pl.segs.size();
        t.hlsDuration = Math.round(pl.duration);
        if (!resolution.isEmpty()) t.hlsResolution = resolution;
        t.finalUrl = mediaUrl;
        t.resumable = true;
        t.size = -1;
        if (stopped) return "paused";
        partsDir().mkdirs();

        final int total = pl.segs.size();
        final boolean[] done = new boolean[total];
        long bytes = 0;
        int doneCount = 0;
        for (int i = 0; i < total; i++) {
            File f = segFile(i);
            if (f.exists()) { done[i] = true; bytes += f.length(); doneCount++; }
        }
        t.downloaded = bytes;
        t.hlsDone = doneCount;

        if (pl.mapUrl != null) {
            File init = new File(partsDir(), "init.seg");
            if (!init.exists()) {
                Seg s = new Seg();
                s.url = pl.mapUrl;
                s.rStart = pl.mapStart;
                s.rEnd = pl.mapEnd;
                byte[] b = fetchWithRetry(s, false);
                writeFile(init, b);
            }
        }

        final List<Seg> segs = pl.segs;
        final AtomicInteger cursor = new AtomicInteger(0);
        final AtomicInteger running = new AtomicInteger();
        List<Thread> workers = new ArrayList<>();
        int threads = Math.max(1, Math.min(32, t.threads));
        for (int w = 0; w < threads; w++) {
            Thread th = new Thread(() -> {
                t.activeConnections = running.incrementAndGet();
                try {
                    while (!stopped && failed == null) {
                        int i;
                        while (true) {
                            i = cursor.getAndIncrement();
                            if (i >= total) return;
                            if (!done[i]) break;
                        }
                        try {
                            // 边下边写进文件（加密的边下边解密）：不再把整个分片放进内存，好几集一起下也不会把手机内存撑爆
                            File tmp = new File(segFile(i).getPath() + ".tmp");
                            fetchToFile(segs.get(i), tmp);
                            if (stopped) { tmp.delete(); return; }
                            if (!tmp.renameTo(segFile(i))) throw new IOException("无法保存分片");
                            done[i] = true;
                            synchronized (t) { t.hlsDone++; }
                        } catch (Exception e) {
                            if (!stopped && failed == null) { failed = e; disconnectAll(); }
                            return;
                        } catch (OutOfMemoryError e) {
                            // 万一手机内存还是不够：只让这一集出错暂停，不让整个 DM 闪退（以前会一直闪退、重开、再闪退）
                            if (!stopped && failed == null) { failed = new IOException("手机内存不够，这一集先暂停了，过一会儿点继续就行"); disconnectAll(); }
                            return;
                        }
                    }
                } finally {
                    t.activeConnections = running.decrementAndGet();
                }
            }, "dm-hls-" + w);
            workers.add(th);
            th.start();
        }
        for (Thread th : workers) th.join();
        if (stopped) return "paused";
        if (failed != null) throw failed;

        // 合并
        // 只和已存在的成品文件比较（自己的临时分片文件夹不算重名）
        String finalName = t.filename;
        String ext = Util.extOf(finalName);
        String stem = ext.isEmpty() ? finalName : finalName.substring(0, finalName.length() - ext.length() - 1);
        for (int n = 1; new File(t.dir, finalName).exists(); n++) finalName = stem + " (" + n + ")" + (ext.isEmpty() ? "" : "." + ext);
        File out = new File(t.dir, finalName + ".merging");
        try (OutputStream os = new FileOutputStream(out)) {
            byte[] buf = new byte[256 * 1024];
            List<File> list = new ArrayList<>();
            if (pl.mapUrl != null) list.add(new File(partsDir(), "init.seg"));
            for (int i = 0; i < total; i++) list.add(segFile(i));
            for (File f : list) {
                try (InputStream in = new FileInputStream(f)) {
                    int n;
                    while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
                }
            }
        }
        File dest = new File(t.dir, finalName);
        if (!out.renameTo(dest)) throw new IOException("无法保存文件");
        deleteDir(partsDir());
        t.filename = finalName;
        t.size = dest.length();
        t.downloaded = t.size;
        return "done";
    }

    public static final class Fatal extends IOException { Fatal(String m) { super(m); } }

    private byte[] key(String uri) throws IOException {
        synchronized (keys) { if (keys.containsKey(uri)) return keys.get(uri); }
        HttpURLConnection c = Http.open(uri, t.headers, null);
        try {
            byte[] k = readAll(c.getInputStream(), false, 4096);
            if (k.length != 16) throw new Fatal("解密密钥格式不对，可能受 DRM 保护");
            synchronized (keys) { keys.put(uri, k); }
            return k;
        } finally {
            c.disconnect();
        }
    }

    private byte[] fetchWithRetry(Seg s, boolean count) throws Exception {
        int attempts = 0;
        while (true) {
            try {
                HttpURLConnection c = Http.open(s.url, t.headers, s.rStart >= 0 ? "bytes=" + s.rStart + "-" + s.rEnd : null);
                conns.add(c);
                byte[] b;
                try {
                    InputStream in = c.getInputStream();
                    long limit = -1;
                    if (s.rStart >= 0) {
                        limit = s.rEnd - s.rStart + 1;
                        // 服务器没按范围给（返回整个文件）：先跳过前面不要的部分
                        if (c.getResponseCode() == 200 && s.rStart > 0) {
                            long skip = s.rStart;
                            while (skip > 0) {
                                if (stopped) throw new IOException("stopped");
                                long k = in.skip(skip);
                                if (k <= 0) { if (in.read() < 0) throw new IOException("分片读取失败"); k = 1; }
                                skip -= k;
                            }
                        }
                    }
                    b = readAll(in, count, limit);
                } finally {
                    conns.remove(c);
                    c.disconnect();
                }
                if (b.length == 0) throw new IOException("分片为空");
                if (s.key != null) {
                    byte[] iv = new byte[16];
                    if (s.key.iv != null) {
                        String hex = s.key.iv.replaceFirst("(?i)^0x", "");
                        while (hex.length() < 32) hex = "0" + hex;
                        for (int i = 0; i < 16; i++) iv[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
                    } else {
                        long q = s.seq;
                        for (int i = 15; i >= 8; i--) { iv[i] = (byte) (q & 0xff); q >>= 8; }
                    }
                    Cipher cipher = Cipher.getInstance("AES/CBC/PKCS5Padding");
                    cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key(s.key.uri), "AES"), new IvParameterSpec(iv));
                    b = cipher.doFinal(b);
                }
                return b;
            } catch (Fatal e) {
                throw e;
            } catch (Http.HttpError e) {
                if (e.fatal() || ++attempts > MAX_RETRY) throw e;
            } catch (Exception e) {
                if (stopped || failed != null) throw e;
                if (++attempts > MAX_RETRY) throw e;
            }
            Util.sleep(Math.min(8000, 800L * attempts));
        }
    }

    /** 下载一个分片直接写进文件：边下边写，加密的边下边解密，内存里只有 64KB 的缓冲 */
    private void fetchToFile(Seg s, File out) throws Exception {
        int attempts = 0;
        while (true) {
            long got = 0;
            try {
                HttpURLConnection c = Http.open(s.url, t.headers, s.rStart >= 0 ? "bytes=" + s.rStart + "-" + s.rEnd : null);
                conns.add(c);
                try {
                    InputStream in = c.getInputStream();
                    long limit = -1;
                    if (s.rStart >= 0) {
                        limit = s.rEnd - s.rStart + 1;
                        // 服务器没按范围给（返回整个文件）：先跳过前面不要的部分
                        if (c.getResponseCode() == 200 && s.rStart > 0) {
                            long skip = s.rStart;
                            while (skip > 0) {
                                if (stopped) throw new IOException("stopped");
                                long k = in.skip(skip);
                                if (k <= 0) { if (in.read() < 0) throw new IOException("分片读取失败"); k = 1; }
                                skip -= k;
                            }
                        }
                    }
                    Cipher cipher = null;
                    if (s.key != null) {
                        byte[] iv = new byte[16];
                        if (s.key.iv != null) {
                            String hex = s.key.iv.replaceFirst("(?i)^0x", "");
                            while (hex.length() < 32) hex = "0" + hex;
                            for (int i = 0; i < 16; i++) iv[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
                        } else {
                            long q = s.seq;
                            for (int i = 15; i >= 8; i--) { iv[i] = (byte) (q & 0xff); q >>= 8; }
                        }
                        cipher = Cipher.getInstance("AES/CBC/PKCS5Padding");
                        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key(s.key.uri), "AES"), new IvParameterSpec(iv));
                    }
                    byte[] buf = new byte[64 * 1024];
                    try (OutputStream os = new java.io.BufferedOutputStream(new FileOutputStream(out), 64 * 1024)) {
                        int n;
                        while ((n = in.read(buf, 0, limit >= 0 ? (int) Math.min(buf.length, limit - got) : buf.length)) > 0) {
                            if (stopped) throw new IOException("stopped");
                            if (limiter != null) limiter.consume(n);
                            if (cipher != null) { byte[] p = cipher.update(buf, 0, n); if (p != null) os.write(p); } else os.write(buf, 0, n);
                            got += n;
                            synchronized (t) { t.downloaded += n; }
                        }
                        if (cipher != null) os.write(cipher.doFinal());
                    }
                } finally {
                    conns.remove(c);
                    c.disconnect();
                }
                if (got == 0) throw new IOException("分片为空");
                return;
            } catch (Exception e) {
                if (got > 0) synchronized (t) { t.downloaded -= got; } // 没下完的分片不计入
                out.delete();
                if (e instanceof Fatal) throw e;
                if (e instanceof Http.HttpError && (((Http.HttpError) e).fatal() || ++attempts > MAX_RETRY)) throw e;
                if (!(e instanceof Http.HttpError) && (stopped || failed != null || ++attempts > MAX_RETRY)) throw e;
            }
            Util.sleep(Math.min(8000, 800L * attempts));
        }
    }

    private static void writeFile(File f, byte[] b) throws IOException {
        try (OutputStream os = new FileOutputStream(f)) { os.write(b); }
    }

    static void deleteDir(File d) {
        File[] fs = d.listFiles();
        if (fs != null) for (File f : fs) f.delete();
        d.delete();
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
        new Thread(this::disconnectAll).start();
    }
}
