import com.dm.core.*;
import java.io.File;
import java.util.Collections;

/** 后台删除大量分片、保存进度时，界面线程读任务列表不能被卡住（之前会出现“应用无响应”） */
public class LockTest {
    public static void main(String[] a) throws Exception {
        File root = new File(System.getProperty("java.io.tmpdir"), "dm-lock-" + System.nanoTime());
        File data = new File(root, "data"), dl = new File(root, "dl");
        dl.mkdirs();
        TaskManager m = new TaskManager(data, dl.getAbsolutePath());
        Task t = m.add("http://127.0.0.1:1/video.m3u8", "大视频.ts", null, 8, null, "hls", false);
        // 模拟一个下了很多分片的视频流任务
        File parts = new File(dl, t.filename + ".dm.parts");
        parts.mkdirs();
        byte[] buf = new byte[2048];
        for (int i = 0; i < 20000; i++) java.nio.file.Files.write(new File(parts, i + ".ts").toPath(), buf);
        for (int i = 0; i < 200; i++) m.add("http://127.0.0.1:1/f" + i + ".zip", null, null, 4, null, null, false);
        Thread bg = new Thread(() -> m.remove(Collections.singletonList(t.id), true));
        long worst = 0;
        bg.start();
        long end = System.currentTimeMillis() + 60000;
        while (bg.isAlive() && System.currentTimeMillis() < end) {
            long s = System.nanoTime();
            m.list();
            m.isBusy();
            m.find(t.id);
            worst = Math.max(worst, (System.nanoTime() - s) / 1_000_000);
            Thread.sleep(2);
        }
        bg.join();
        if (worst > 100) throw new AssertionError("界面读列表被卡住了 " + worst + "ms");
        if (parts.exists()) throw new AssertionError("分片文件夹没删掉");
        System.out.println("✓ 后台删除 2 万个分片时，界面读任务列表最长只等了 " + worst + "ms（不会出现应用无响应）");
        System.exit(0);
    }
}
