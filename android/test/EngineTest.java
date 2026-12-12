import com.dm.core.*;
import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.InetSocketAddress;
import java.nio.file.*;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.*;
import javax.crypto.Cipher;
import javax.crypto.spec.*;

/** 安卓版下载引擎在电脑上的真实下载测试：java -cp ... EngineTest */
public class EngineTest {
    static final int SIZE = 24 * 1024 * 1024 + 4321;
    static byte[] DATA = new byte[SIZE];
    static String SHA;
    static volatile int parallel, maxParallel;
    static final Random rnd = new Random();
    // HLS
    static final int N = 40;
    static byte[][] plain = new byte[N][], enc = new byte[N][];
    static byte[] KEY = new byte[16];
    static String HLS_SHA;
    static volatile String refererSeen = "";

    static String sha(byte[] b) throws Exception {
        StringBuilder sb = new StringBuilder();
        for (byte x : MessageDigest.getInstance("SHA-256").digest(b)) sb.append(String.format("%02x", x));
        return sb.toString();
    }
    static String shaFile(File f) throws Exception { return sha(Files.readAllBytes(f.toPath())); }
    static void ok(boolean c, String m) { if (!c) throw new AssertionError(m); }

    static void send(com.sun.net.httpserver.HttpExchange ex, byte[] body, int off, int len, boolean flakey) throws IOException {
        synchronized (EngineTest.class) { parallel++; maxParallel = Math.max(maxParallel, parallel); }
        try (OutputStream os = ex.getResponseBody()) {
            int p = off;
            while (p < off + len) {
                if (flakey && rnd.nextInt(100) < 3) { ex.close(); return; }
                int n = Math.min(256 * 1024, off + len - p);
                os.write(body, p, n);
                p += n;
                Thread.sleep(2);
            }
        } catch (Exception ignored) {
        } finally {
            synchronized (EngineTest.class) { parallel--; }
        }
    }

    public static void main(String[] args) throws Exception {
        try { run(); } catch (Throwable e) { e.printStackTrace(); System.exit(1); }
    }

    static void run() throws Exception {
        new SecureRandom().nextBytes(DATA);
        SHA = sha(DATA);
        new SecureRandom().nextBytes(KEY);
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        byte[] iv2 = new byte[16];
        new SecureRandom().nextBytes(iv2);
        for (int i = 0; i < N; i++) {
            plain[i] = new byte[100000 + rnd.nextInt(50000)];
            new SecureRandom().nextBytes(plain[i]);
            all.write(plain[i]);
            byte[] iv = new byte[16];
            if (i < N / 2) { long q = 100 + i; for (int k = 15; k >= 8; k--) { iv[k] = (byte) (q & 0xff); q >>= 8; } } else iv = iv2;
            Cipher c = Cipher.getInstance("AES/CBC/PKCS5Padding");
            c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(KEY, "AES"), new IvParameterSpec(iv));
            enc[i] = c.doFinal(plain[i]);
        }
        HLS_SHA = sha(all.toByteArray());
        final StringBuilder ivHex = new StringBuilder();
        for (byte b : iv2) ivHex.append(String.format("%02x", b));

        HttpServer srv = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 200);
        srv.setExecutor(java.util.concurrent.Executors.newCachedThreadPool());
        srv.createContext("/", ex -> {
            String u = ex.getRequestURI().getPath();
            try {
                if (u.equals("/master.m3u8")) {
                    byte[] b = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nhigh.m3u8\n".getBytes();
                    ex.getResponseHeaders().add("Content-Type", "application/vnd.apple.mpegurl");
                    ex.sendResponseHeaders(200, b.length); ex.getResponseBody().write(b); ex.close(); return;
                }
                if (u.equals("/high.m3u8")) {
                    refererSeen = String.valueOf(ex.getRequestHeaders().getFirst("Referer"));
                    StringBuilder s = new StringBuilder("#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:100\n#EXT-X-KEY:METHOD=AES-128,URI=\"/key.bin\"\n");
                    for (int i = 0; i < N; i++) {
                        if (i == N / 2) s.append("#EXT-X-KEY:METHOD=AES-128,URI=\"/key.bin\",IV=0x").append(ivHex).append("\n");
                        s.append("#EXTINF:4.0,\n/seg").append(i).append(".ts\n");
                    }
                    s.append("#EXT-X-ENDLIST\n");
                    byte[] b = s.toString().getBytes();
                    ex.sendResponseHeaders(200, b.length); ex.getResponseBody().write(b); ex.close(); return;
                }
                if (u.equals("/key.bin")) { ex.sendResponseHeaders(200, 16); ex.getResponseBody().write(KEY); ex.close(); return; }
                if (u.startsWith("/seg")) {
                    int i = Integer.parseInt(u.replaceAll("\\D", ""));
                    ex.sendResponseHeaders(200, enc[i].length);
                    Thread.sleep(30);
                    ex.getResponseBody().write(enc[i]); ex.close(); return;
                }
                boolean flakey = u.contains("flakey");
                if (u.startsWith("/norange")) {
                    ex.getResponseHeaders().add("Content-Disposition", "attachment; filename=\"plain.bin\"");
                    ex.sendResponseHeaders(200, SIZE);
                    send(ex, DATA, 0, SIZE, false); ex.close(); return;
                }
                if (u.startsWith("/noext")) {
                    ex.getResponseHeaders().add("Content-Type", "video/mp4");
                }
                String range = ex.getRequestHeaders().getFirst("Range");
                java.util.regex.Matcher m = java.util.regex.Pattern.compile("bytes=(\\d+)-(\\d*)").matcher(range == null ? "" : range);
                if (!m.find()) {
                    ex.getResponseHeaders().add("Accept-Ranges", "bytes");
                    ex.sendResponseHeaders(200, SIZE);
                    send(ex, DATA, 0, SIZE, flakey); ex.close(); return;
                }
                int st = Integer.parseInt(m.group(1));
                int en = m.group(2).isEmpty() ? SIZE - 1 : Integer.parseInt(m.group(2));
                ex.getResponseHeaders().add("Content-Range", "bytes " + st + "-" + en + "/" + SIZE);
                ex.getResponseHeaders().add("Accept-Ranges", "bytes");
                if (!u.startsWith("/noext")) ex.getResponseHeaders().add("Content-Disposition", "attachment; filename*=UTF-8''%E6%B5%8B%E8%AF%95%E6%96%87%E4%BB%B6.bin");
                ex.sendResponseHeaders(206, en - st + 1);
                send(ex, DATA, st, en - st + 1, flakey);
                ex.close();
            } catch (Exception e) {
                ex.close();
            }
        });
        srv.start();
        String base = "http://127.0.0.1:" + srv.getAddress().getPort();
        File tmp = Files.createTempDirectory("dm-and-").toFile();
        File dl = new File(tmp, "dl");
        File data = new File(tmp, "data");

        TaskManager m = new TaskManager(data, dl.getPath());
        // 1. 多线程 + 中文文件名
        long t0 = System.currentTimeMillis();
        Task a = m.add(base + "/file.bin", null, null, 8, null, null, true);
        waitState(m, a, 60);
        ok(Task.DONE.equals(a.state), "下载失败：" + a.error);
        ok(a.filename.equals("测试文件.bin"), "文件名 " + a.filename);
        ok(shaFile(new File(dl, a.filename)).equals(SHA), "校验失败");
        System.out.println("✓ 8 线程下载，校验通过，分段数 " + a.segments.size() + "，最大并发连接 " + maxParallel + "，用时 " + (System.currentTimeMillis() - t0) + "ms，中文文件名“" + a.filename + "”");

        // 2. 暂停 → 重启 → 续传
        Map<String, Object> lim = new HashMap<>();
        lim.put("speedLimitKB", 6000L);
        m.updateSettings(lim);
        Task b = m.add(base + "/file2.bin", "resume.bin", null, 6, null, null, true);
        while (b.downloaded < SIZE * 0.3) Thread.sleep(50);
        m.pause(Collections.singletonList(b.id));
        long part = b.downloaded;
        ok(Task.PAUSED.equals(b.state), "没有暂停");
        m.shutdown();
        TaskManager m2 = new TaskManager(data, dl.getPath());
        lim.put("speedLimitKB", 0L);
        m2.updateSettings(lim);
        Task b2 = m2.find(b.id);
        ok(b2.downloaded == part, "重启后进度不对");
        m2.start(Collections.singletonList(b2.id));
        waitState(m2, b2, 60);
        ok(Task.DONE.equals(b2.state) && shaFile(new File(dl, "resume.bin")).equals(SHA), "续传失败 " + b2.error);
        System.out.println("✓ 下载到 " + (part * 100 / SIZE) + "% 暂停，重启程序后续传完成，校验通过");

        // 3. 随机断线
        Task c = m2.add(base + "/flakey.bin", "flakey.bin", null, 8, null, null, true);
        waitState(m2, c, 120);
        ok(Task.DONE.equals(c.state) && shaFile(new File(dl, "flakey.bin")).equals(SHA), "断线重连失败 " + c.error);
        System.out.println("✓ 随机断线自动重连，校验通过");

        // 4. 不支持分段
        Task d = m2.add(base + "/norange", null, null, 8, null, null, true);
        waitState(m2, d, 60);
        ok(Task.DONE.equals(d.state) && Boolean.FALSE.equals(d.resumable) && shaFile(new File(dl, "plain.bin")).equals(SHA), "单线程失败 " + d.error);
        System.out.println("✓ 不支持分段的服务器自动用单线程，校验通过");

        // 5. 没扩展名时按类型补上
        Task e = m2.add(base + "/noext/media-video-hvc1", null, null, 4, null, null, true);
        waitState(m2, e, 60);
        ok(e.filename.equals("media-video-hvc1.mp4"), "扩展名 " + e.filename);
        System.out.println("✓ 服务器没给扩展名，按文件类型补上：" + e.filename);

        // 6. HLS：主列表选最高画质 + AES-128 + 来源页
        Map<String, String> h = new HashMap<>();
        h.put("Referer", "https://example.com/page");
        Task f = m2.add(base + "/master.m3u8", "测试视频", null, 8, h, null, true);
        waitState(m2, f, 60);
        ok(Task.DONE.equals(f.state), "HLS 失败 " + f.error);
        ok(f.filename.equals("测试视频.ts"), "HLS 文件名 " + f.filename);
        ok(shaFile(new File(dl, f.filename)).equals(HLS_SHA), "HLS 解密合并后校验失败");
        ok(refererSeen.equals("https://example.com/page"), "来源页没带上");
        System.out.println("✓ m3u8：自动选 " + f.hlsResolution + "，" + f.hlsTotal + " 个分片，AES-128 解密（两种 IV）+ 合并，校验通过，来源页已带上");

        // 7. HLS 暂停续传
        lim.put("speedLimitKB", 800L);
        m2.updateSettings(lim);
        Task g = m2.add(base + "/high.m3u8", "hls-resume", null, 4, null, null, true);
        while (g.hlsDone < 12) Thread.sleep(50);
        m2.pause(Collections.singletonList(g.id));
        int doneBefore = g.hlsDone;
        lim.put("speedLimitKB", 0L);
        m2.updateSettings(lim);
        m2.start(Collections.singletonList(g.id));
        waitState(m2, g, 60);
        ok(Task.DONE.equals(g.state) && shaFile(new File(dl, "hls-resume.ts")).equals(HLS_SHA), "HLS 续传失败 " + g.error);
        System.out.println("✓ m3u8 暂停于 " + doneBefore + "/" + N + " 分片，继续后只下剩下的，校验通过");

        // 8. 限速
        lim.put("speedLimitKB", 4096L);
        m2.updateSettings(lim);
        Task s = m2.add(base + "/limit.bin", "limit.bin", null, 4, null, null, true);
        Thread.sleep(500);
        long b0 = s.downloaded, tt = System.currentTimeMillis();
        Thread.sleep(3000);
        double rate = (s.downloaded - b0) / ((System.currentTimeMillis() - tt) / 1000.0) / 1048576;
        m2.pause(Collections.singletonList(s.id));
        ok(rate < 4.6, "限速无效 " + rate);
        System.out.printf("✓ 限速 4 MB/s，实测 %.2f MB/s%n", rate);

        // 9. 重命名、重新下载
        m2.rename(a.id, "改名后.bin");
        ok(new File(dl, "改名后.bin").exists() && !new File(dl, "测试文件.bin").exists(), "重命名失败");
        lim.put("speedLimitKB", 0L);
        m2.updateSettings(lim);
        m2.restart(a.id, true);
        Task a2 = m2.find(a.id);
        waitState(m2, a2, 60);
        ok(Task.DONE.equals(a2.state) && shaFile(new File(dl, a2.filename)).equals(SHA), "重新下载失败");
        System.out.println("✓ 重命名（磁盘文件一起改）、重新下载，校验通过");

        // 10. 剪贴板地址识别
        ok(Util.looksDownloadable("https://a.com/x/setup.EXE?t=1") && Util.looksDownloadable("https://a.com/v/index.m3u8") && !Util.looksDownloadable("https://a.com/page.html"), "地址识别");
        ok(Util.findUrls("看这个 https://a.com/a.zip，还有 https://b.com/b.mp4。").size() == 2, "文字里找网址");
        System.out.println("✓ 剪贴板 / 分享文字里识别下载地址");

        m2.shutdown();
        srv.stop(0);
        System.out.println("全部通过");
        System.exit(0);
    }

    static void waitState(TaskManager m, Task t, int seconds) throws Exception {
        long end = System.currentTimeMillis() + seconds * 1000L;
        while (System.currentTimeMillis() < end) {
            if (Task.DONE.equals(t.state) || Task.ERROR.equals(t.state)) return;
            Thread.sleep(50);
        }
        throw new AssertionError("超时：" + t.filename + " 状态 " + t.state);
    }
}
