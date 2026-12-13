import com.dm.core.*;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.util.*;

/** 连不上 / 服务器不回应、停在 0 B 的任务：要能删掉，重新打开也不会回来 */
public class StuckDeleteTest {
    static int fail = 0;
    static void check(boolean ok, String msg) { System.out.println((ok ? "✓ " : "✗ ") + msg); if (!ok) fail++; }

    public static void main(String[] a) throws Exception {
        // 接受连接但永远不回应的服务器
        ServerSocket ss = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        List<Socket> keep = new ArrayList<>();
        Thread acc = new Thread(() -> { while (true) { try { keep.add(ss.accept()); } catch (IOException e) { return; } } });
        acc.setDaemon(true); acc.start();
        File root = Files.createTempDirectory("dmstuck").toFile();
        File data = new File(root, "data"); File dl = new File(root, "dl");
        DmLog.init(new File(root, "log"));
        dl.mkdirs();
        String url = "http://127.0.0.1:" + ss.getLocalPort() + "/v.mp4";

        // 1) 先模拟上次退出时任务停在“下载中”（就像截图里那样），重新打开后它会自动接着下，然后卡住
        TaskManager m0 = new TaskManager(data, dl.getPath());
        Task t0 = m0.add(url, "复制打开抖音，测试 08_2.mp4", dl.getPath(), 8, null, "file", true);
        Thread.sleep(1500);
        check(Task.DOWNLOADING.equals(m0.find(t0.id).state), "任务卡在下载中、0 B（服务器不回应）");
        // 上次退出时任务停在“下载中”：直接写这份记录（测试里不留一个旧的软件在后台跑）
        Map<String, Object> rec = t0.toMap();
        rec.put("state", Task.DOWNLOADING);
        java.nio.file.Files.write(new File(data, "tasks.json").toPath(), Json.write(Collections.singletonList(rec)).getBytes("UTF-8"));
        data = new File(root, "data2");
        data.mkdirs();
        java.nio.file.Files.write(new File(data, "tasks.json").toPath(), Json.write(Collections.singletonList(rec)).getBytes("UTF-8"));

        TaskManager m = new TaskManager(data, dl.getPath());
        Thread.sleep(1500);
        Task t = m.find(t0.id);
        check(t != null, "重新打开后任务还在：" + (t == null ? "" : t.state));
        long s = System.currentTimeMillis();
        Thread del = new Thread(() -> m.remove(Collections.singletonList(t0.id), true));
        del.start();
        Thread.sleep(300);
        check(m.find(t0.id) == null, "点删除后 0.3 秒内就从列表里消失");
        del.join(15000);
        check(!del.isAlive(), "删除在后台结束（用了 " + (System.currentTimeMillis() - s) + " 毫秒）");
        Thread.sleep(2500); // 等下载线程收尾、定时保存
        check(m.find(t0.id) == null && m.list().isEmpty(), "下载线程停下后任务没有回来");
        TaskManager m2 = new TaskManager(data, dl.getPath());
        Thread.sleep(300);
        check(m2.find(t0.id) == null, "再重新打开软件：任务没有回来");
        String log = new String(java.nio.file.Files.readAllBytes(DmLog.file().toPath()), "UTF-8");
        check(log.contains("删除开始") && log.contains("删除：找到") && log.contains("已从列表去掉并保存"), "日志记下了删除的每一步");
        System.out.println(log.replaceAll("(?m)^.*读取 .*$\\n", ""));
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }
}
