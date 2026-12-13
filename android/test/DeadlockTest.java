import com.dm.core.*;
import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.util.*;

/** 很多任务同时开始下载、同时不停保存：不能互等卡死，卡住的任务也要能删掉 */
public class DeadlockTest {
    public static void main(String[] a) throws Exception {
        HttpServer srv = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 100);
        srv.createContext("/", ex -> {
            try { Thread.sleep(30); } catch (InterruptedException ignored) { }
            byte[] b = new byte[200000];
            ex.getResponseHeaders().add("Accept-Ranges", "bytes");
            ex.getResponseHeaders().add("Content-Type", "video/mp4");
            ex.sendResponseHeaders(200, "HEAD".equals(ex.getRequestMethod()) ? -1 : b.length);
            if (!"HEAD".equals(ex.getRequestMethod())) { try (OutputStream o = ex.getResponseBody()) { o.write(b); } catch (IOException ignored) { } }
            ex.close();
        });
        srv.setExecutor(java.util.concurrent.Executors.newFixedThreadPool(40));
        srv.start();
        File root = Files.createTempDirectory("dmdl").toFile();
        File dl = new File(root, "dl"); dl.mkdirs();
        TaskManager m = new TaskManager(new File(root, "data"), dl.getPath());
        Map<String, Object> p = new HashMap<>(); p.put("maxConcurrent", 40L); m.updateSettings(p);
        Thread saver = new Thread(() -> { for (int i = 0; i < 4000; i++) m.save(); });
        saver.start();
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < 60; i++) ids.add(m.add("http://127.0.0.1:" + srv.getAddress().getPort() + "/v" + i + ".mp4", "v" + i + ".mp4", dl.getPath(), 2, null, "file", true).id);
        long s = System.currentTimeMillis();
        boolean done = false;
        while (System.currentTimeMillis() - s < 30000) {
            done = true;
            for (Task t : m.list()) if (!Task.DONE.equals(t.state)) done = false;
            if (done) break;
            Thread.sleep(100);
        }
        saver.join(30000);
        System.out.println((done ? "✓ " : "✗ ") + "60 个任务同时下载、同时不停保存：全部完成，没有卡死（" + (System.currentTimeMillis() - s) + " 毫秒）");
        Thread del = new Thread(() -> m.remove(ids, true));
        del.start(); del.join(5000);
        boolean ok = !del.isAlive() && m.list().isEmpty();
        System.out.println((ok ? "✓ " : "✗ ") + "删除全部 60 个任务：5 秒内完成");
        System.out.println(done && ok ? "全部通过" : "有失败");
        System.exit(done && ok ? 0 : 1);
    }
}
