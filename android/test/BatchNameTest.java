import com.dm.core.*;
import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.util.*;

/** 全部下载：按顺序下载，文件名 DM1、DM2、DM3（普通视频和 m3u8 视频流都一样） */
public class BatchNameTest {
    public static void main(String[] a) throws Exception {
        HttpServer srv = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 50);
        srv.createContext("/", ex -> {
            String p = ex.getRequestURI().getPath();
            byte[] b;
            String ct = "video/mp4";
            if (p.endsWith(".m3u8")) { b = "#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nseg0.ts\n#EXTINF:2,\nseg1.ts\n#EXT-X-ENDLIST\n".getBytes("UTF-8"); ct = "application/vnd.apple.mpegurl"; }
            else { b = new byte[50000]; Arrays.fill(b, (byte) p.length()); }
            ex.getResponseHeaders().add("Content-Type", ct);
            ex.sendResponseHeaders(200, "HEAD".equals(ex.getRequestMethod()) ? -1 : b.length);
            if (!"HEAD".equals(ex.getRequestMethod())) try (OutputStream o = ex.getResponseBody()) { o.write(b); }
            ex.close();
        });
        srv.start();
        String base = "http://127.0.0.1:" + srv.getAddress().getPort();
        File root = Files.createTempDirectory("dmbatch").toFile();
        File dl = new File(root, "dl"); dl.mkdirs();
        DmLog.init(new File(root, "log"));
        TaskManager m = new TaskManager(new File(root, "data"), dl.getPath());
        Map<String, Object> p = new HashMap<>(); p.put("maxConcurrent", 1L); m.updateSettings(p);
        String[] urls = {base + "/a/09ba35.m3u8", base + "/b/1a201c.mp4?x=1", base + "/c/4e9847.m3u8", base + "/d/play"};
        String[] kinds = {"hls", null, "hls", null};
        String[] exts = {".ts", ".mp4", ".ts", ""};
        for (int i = 0; i < urls.length; i++) m.add(urls[i], "DM" + (i + 1) + exts[i], dl.getPath(), 2, null, kinds[i], true);
        long s = System.currentTimeMillis();
        List<String> order = new ArrayList<>();
        while (System.currentTimeMillis() - s < 20000) {
            boolean all = true;
            for (Task t : m.list()) {
                if (Task.DONE.equals(t.state)) { if (!order.contains(t.filename)) order.add(t.filename); } else all = false;
            }
            if (all) break;
            Thread.sleep(20);
        }
        String[] names = dl.list(); Arrays.sort(names);
        System.out.println("下载顺序：" + order);
        for (String l : new String(Files.readAllBytes(DmLog.file().toPath()), "UTF-8").split("\n")) if (l.contains("开始下载") || l.contains("线程结束")) System.out.println(l.replaceAll("任务\\[[^]]*\\] ", "").replaceAll(" 网站=.*", ""));
        System.out.println("文件：" + Arrays.toString(names));
        List<String> starts = new ArrayList<>();
        for (String l : new String(Files.readAllBytes(DmLog.file().toPath()), "UTF-8").split("\n")) { java.util.regex.Matcher mm = java.util.regex.Pattern.compile("开始下载 任务\\[[^]]*\\] (DM\\d)").matcher(l); if (mm.find()) starts.add(mm.group(1)); }
        boolean okOrder = starts.equals(Arrays.asList("DM1", "DM2", "DM3", "DM4")) && order.size() == 4;
        boolean okNames = Arrays.asList(names).containsAll(Arrays.asList("DM1.ts", "DM2.mp4", "DM3.ts")) && Arrays.stream(names).anyMatch(n -> n.startsWith("DM4"));
        System.out.println((okOrder ? "✓ " : "✗ ") + "按列表从上到下依次开始下载：" + starts);
        System.out.println((okNames ? "✓ " : "✗ ") + "文件名依次是 DM1、DM2、DM3、DM4（视频流 .ts，普通视频保留扩展名）");
        System.out.println(okOrder && okNames ? "全部通过" : "有失败");
        System.exit(okOrder && okNames ? 0 : 1);
    }
}
