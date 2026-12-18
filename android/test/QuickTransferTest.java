import com.dm.core.QuickTransfer;
import java.io.*;
import java.nio.file.*;
import java.util.*;
// 内网快传：手机（Java）和电脑（node，player/quicktransfer.js）互相发文件。需要 org.json 和 node：在 android/ 下运行
public class QuickTransferTest {
  static int fails = 0;
  static void check(boolean ok, String what) { System.out.println((ok ? "✓ " : "✗ ") + what); if (!ok) fails++; }
  public static void main(String[] a) throws Exception {
    Path tmp = Files.createTempDirectory("qtj");
    File recv = tmp.resolve("recv").toFile();
    List<String> asked = new ArrayList<>();
    QuickTransfer.Listener l = new QuickTransfer.Listener() {
      public boolean ask(String from, List<QuickTransfer.FileInfo> files, String ip) { asked.add(from + ":" + files.size()); return !from.contains("拒绝"); }
      public void progress(String from, String name, long got, long size) { }
      public void file(File f, String from) { }
      public void done(String from, int count) { }
    };
    QuickTransfer q = new QuickTransfer("测试手机", "phone", recv, l);
    q.start(47998);
    // 1. 找得到
    List<QuickTransfer.Device> ds = QuickTransfer.find(800, 47998, "127.0.0.1");
    check(ds.stream().anyMatch(d -> d.port == q.port && "测试手机".equals(d.name) && "phone".equals(d.kind)), "找得到开着快传的手机（" + ds.size() + " 个）");
    // 2. 电脑（node）发给手机
    File src = tmp.resolve("电脑视频.mp4").toFile();
    byte[] data = new byte[2 * 1024 * 1024 + 77]; new Random(1).nextBytes(data);
    Files.write(src.toPath(), data);
    String js = "require('../player/quicktransfer').send({host:'127.0.0.1',port:" + q.port + ",files:[process.argv[1]],from:process.argv[2]}).then(r=>{console.log(JSON.stringify(r));process.exit(0)},e=>{console.log('ERR '+e.message);process.exit(1)})";
    String out = run("node", "-e", js, src.getPath(), "我的电脑");
    File got = new File(recv, "电脑视频.mp4");
    check(out.contains("\"ok\":true") && got.exists() && Arrays.equals(Files.readAllBytes(got.toPath()), data), "电脑发给手机：先问一声，收到的内容一样（" + out.trim() + "）");
    out = run("node", "-e", js, src.getPath(), "拒绝的电脑");
    check(out.contains("\"refused\":true") && !new File(recv, "电脑视频 (1).mp4").exists(), "手机点“不接收”：不传");
    // 3. 手机发给电脑（node 收）
    File pcDir = tmp.resolve("pc").toFile();
    Process node = new ProcessBuilder("node", "-e", "require('../player/quicktransfer').start({name:'电脑',kind:'pc',dir:process.argv[1],udpPort:47997,ask:async()=>true}).then(s=>console.log('PORT '+s.port))", pcDir.getPath()).redirectErrorStream(true).start();
    BufferedReader br = new BufferedReader(new InputStreamReader(node.getInputStream(), "UTF-8"));
    int pcPort = 0;
    for (String line; (line = br.readLine()) != null; ) if (line.startsWith("PORT ")) { pcPort = Integer.parseInt(line.substring(5)); break; }
    final File f2 = src;
    QuickTransfer.Source s = new QuickTransfer.Source() {
      public String name() { return "手机拍的.mp4"; }
      public long size() { return f2.length(); }
      public InputStream open() throws IOException { return new FileInputStream(f2); }
    };
    long[] last = {0};
    QuickTransfer.Result r = QuickTransfer.send("127.0.0.1", pcPort, "我的手机", Collections.singletonList(s), (i, n, nm, sent, total) -> last[0] = sent);
    File pcGot = new File(pcDir, "手机拍的.mp4");
    check(r.ok && r.sent == 1 && last[0] == data.length && pcGot.exists() && Arrays.equals(Files.readAllBytes(pcGot.toPath()), data), "手机发给电脑：收到的内容一样，进度走到 100%");
    node.destroy();
    check("passwd".equals(QuickTransfer.safeName("../../etc/passwd")), "文件名里带路径的去掉");
    q.stop();
    System.out.println(fails == 0 ? "快传测试全部通过" : "有 " + fails + " 项没通过");
    System.exit(fails == 0 ? 0 : 1);
  }
  static String run(String... cmd) throws Exception {
    Process p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
    String s = new String(p.getInputStream().readAllBytes(), "UTF-8");
    p.waitFor();
    return s;
  }
}
