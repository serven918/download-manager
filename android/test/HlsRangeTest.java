import com.dm.core.*;
import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.util.*;

/**
 * 整部片子放在一个大文件里、视频头和每一段都只是其中一小块（EXT-X-MAP / EXT-X-BYTERANGE），
 * 用日志里闪退的那种视频的写法。以前取视频头时把整个大文件读进内存，手机内存不够就闪退。
 * 这里检查：只取需要的小块；服务器不按范围给数据也能下对；超大分片报错而不是闪退。
 */
public class HlsRangeTest {
    static int fail = 0;
    static void check(boolean ok, String msg) { System.out.println((ok ? "✓ " : "✗ ") + msg); if (!ok) fail++; }

    public static void main(String[] a) throws Exception {
        // 大文件：60MB，前 1000 字节是“视频头”，后面每 1MB 一段，只用前 5 段
        final int BIG = 60 * 1024 * 1024;
        final byte[] big = new byte[BIG];
        new Random(7).nextBytes(big);
        final long[] servedBytes = {0};
        final boolean[] honorRange = {true};
        HttpServer srv = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 50);
        srv.createContext("/", ex -> {
            String p = ex.getRequestURI().getPath();
            if (p.endsWith(".m3u8")) {
                StringBuilder s = new StringBuilder("#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:4\n#EXT-X-MAP:URI=\"big.mp4\",BYTERANGE=\"1000@0\"\n");
                long off = 1000;
                for (int i = 0; i < 5; i++) { s.append("#EXTINF:4.0,\n#EXT-X-BYTERANGE:1048576@").append(off).append("\nbig.mp4\n"); off += 1048576; }
                s.append("#EXT-X-ENDLIST\n");
                byte[] b = s.toString().getBytes("UTF-8");
                ex.sendResponseHeaders(200, b.length);
                ex.getResponseBody().write(b);
                ex.close();
                return;
            }
            String r = ex.getRequestHeaders().getFirst("Range");
            try (OutputStream os = ex.getResponseBody()) {
                if (r != null && honorRange[0]) {
                    String[] se = r.replace("bytes=", "").split("-");
                    int st = Integer.parseInt(se[0]), en = Integer.parseInt(se[1]);
                    ex.getResponseHeaders().set("Content-Range", "bytes " + st + "-" + en + "/" + BIG);
                    ex.sendResponseHeaders(206, en - st + 1);
                    for (int o = st; o <= en; o += 65536) os.write(big, o, Math.min(65536, en - o + 1));
                    synchronized (servedBytes) { servedBytes[0] += en - st + 1; }
                } else {
                    // 不按范围：整个文件都发
                    ex.sendResponseHeaders(200, BIG);
                    try { for (int o = 0; o < BIG; o += 65536) { os.write(big, o, Math.min(65536, BIG - o)); synchronized (servedBytes) { servedBytes[0] += Math.min(65536, BIG - o); } } } catch (IOException ignored) { /* 下载端读够就断开 */ }
                }
            } catch (IOException ignored) { /* 客户端断开 */ }
        });
        srv.setExecutor(java.util.concurrent.Executors.newCachedThreadPool());
        srv.start();
        String base = "http://127.0.0.1:" + srv.getAddress().getPort() + "/";

        byte[] want = new byte[1000 + 5 * 1048576];
        System.arraycopy(big, 0, want, 0, want.length);

        for (boolean honor : new boolean[]{true, false}) {
            honorRange[0] = honor;
            servedBytes[0] = 0;
            File root = Files.createTempDirectory("dmrange").toFile();
            File dl = new File(root, "dl"); dl.mkdirs();
            DmLog.init(new File(root, "log"));
            TaskManager m = new TaskManager(new File(root, "data"), dl.getPath());
            Task t = m.add(base + "v.m3u8", "范围测试.mp4", dl.getPath(), 4, null, "hls", true);
            long end = System.currentTimeMillis() + 60000;
            while (System.currentTimeMillis() < end && !Task.DONE.equals(m.find(t.id).state) && !Task.ERROR.equals(m.find(t.id).state)) Thread.sleep(200);
            Task r = m.find(t.id);
            File out = new File(dl, r.filename);
            boolean same = out.exists() && Arrays.equals(Files.readAllBytes(out.toPath()), want);
            check(Task.DONE.equals(r.state) && same,
                    (honor ? "服务器按范围给数据" : "服务器不按范围给数据（每次都发整个 60MB 文件）") + "：下载完成，内容和原片完全一样（" + r.state + (r.error == null || r.error.isEmpty() ? "" : " " + r.error) + "）");
            if (honor) check(servedBytes[0] < want.length + 100000, "只取了需要的小块，没有把整个大文件读进来（共取 " + servedBytes[0] / 1024 + " KB）");
        }

        // 一个分片超过 48MB：边下边写进文件，不占内存，照样下完（测试时把内存限制在 192MB 跑，服务器那边就占了 60MB）
        honorRange[0] = true;
        File root = Files.createTempDirectory("dmbig").toFile();
        File dl = new File(root, "dl"); dl.mkdirs();
        srv.createContext("/huge.m3u8", ex -> {
            byte[] b = "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nbig.mp4\n#EXT-X-ENDLIST\n".getBytes("UTF-8");
            ex.sendResponseHeaders(200, b.length); ex.getResponseBody().write(b); ex.close();
        });
        TaskManager m = new TaskManager(new File(root, "data"), dl.getPath());
        Task t = m.add(base + "huge.m3u8", "超大分片.mp4", dl.getPath(), 2, null, "hls", true);
        long end = System.currentTimeMillis() + 60000;
        while (System.currentTimeMillis() < end && !Task.ERROR.equals(m.find(t.id).state) && !Task.DONE.equals(m.find(t.id).state)) Thread.sleep(200);
        Task r = m.find(t.id);
        long outLen = 0;
        File[] outs = dl.listFiles();
        if (outs != null) for (File f : outs) if (f.isFile()) outLen = Math.max(outLen, f.length());
        check(Task.DONE.equals(r.state) && outLen == BIG, "分片超过 48MB：边下边写进文件，不占内存，照样下完（" + r.state + "，" + outLen / 1048576 + "MB）" + (r.error == null ? "" : r.error));

        // 像日志里那样：5 集同时下，每集 8 条线程，每个分片 4MB（以前每个分片要占 4～5 倍内存，会把手机内存撑爆、一直闪退）
        srv.createContext("/four.m3u8", ex -> {
            StringBuilder q = new StringBuilder("#EXTM3U\n#EXT-X-TARGETDURATION:4\n");
            for (int i = 0; i < 12; i++) q.append("#EXTINF:4.0,\n#EXT-X-BYTERANGE:4194304@").append((long) i * 4194304).append("\nbig.mp4\n");
            q.append("#EXT-X-ENDLIST\n");
            byte[] b = q.toString().getBytes("UTF-8");
            ex.sendResponseHeaders(200, b.length); ex.getResponseBody().write(b); ex.close();
        });
        File root2 = Files.createTempDirectory("dmmany").toFile();
        File dl2 = new File(root2, "dl"); dl2.mkdirs();
        TaskManager m2 = new TaskManager(new File(root2, "data"), dl2.getPath());
        List<Task> many = new ArrayList<>();
        for (int k = 1; k <= 5; k++) many.add(m2.add(base + "four.m3u8", "时停手表-第" + k + "集.mp4", dl2.getPath(), 8, null, "hls", true));
        long end2 = System.currentTimeMillis() + 120000;
        boolean allDone = false;
        while (System.currentTimeMillis() < end2 && !allDone) {
            Thread.sleep(300);
            allDone = true;
            for (Task x : many) { String st = m2.find(x.id).state; if (!Task.DONE.equals(st) && !Task.ERROR.equals(st)) allDone = false; }
        }
        int ok5 = 0;
        for (Task x : many) if (Task.DONE.equals(m2.find(x.id).state)) ok5++;
        check(ok5 == 5, "5 集同时下（每集 8 条线程、4MB 分片，内存限制 192MB）：" + ok5 + " / 5 集下完，没有爆内存");

        srv.stop(0);
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }
}
