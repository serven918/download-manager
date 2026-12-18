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
    // 4. 配对：手机（Java）只收配对过的；电脑（node）先要配对码再发；手机发给配对过的电脑
    QuickTransfer q2 = new QuickTransfer("配对手机", "phone", recv, l);
    final Map<String, String[]> mem = new HashMap<>();
    QuickTransfer.Pairs jp = new QuickTransfer.Pairs() {
      public String id() { return "phone01"; }
      public String key(String pid) { String[] v = mem.get(pid); return v == null ? null : v[1]; }
      public void add(String pid, String name, String key) { mem.put(pid, new String[]{name, key}); }
      public void remove(String pid) { mem.remove(pid); }
    };
    final String[] shownCode = {null};
    final List<String> askedP = new ArrayList<>();
    q2.setPairs(jp, new QuickTransfer.PairListener() { public void pairCode(String code, String from) { shownCode[0] = code; if (code != null) askedP.add(from); } public void paired(String from) { } });
    q2.start(47996);
    File pf = tmp.resolve("pc-pairs.json").toFile();
    String nodeJs = "const qt=require('../player/quicktransfer');const pa=qt.pairStore(process.argv[2]);const t={host:'127.0.0.1',port:" + q2.port + "};"
      + "(async()=>{const r0=await qt.send({...t,files:[process.argv[1]],from:'电脑',pairs:pa});console.log('R0 '+JSON.stringify(r0));"
      + "await qt.pairRequest({...t,pairs:pa,name:'电脑'});console.log('ASKED');const code=await new Promise(r=>process.stdin.once('data',d=>r(String(d).trim())));"
      + "const c=await qt.pairConfirm({...t,pairs:pa,name:'电脑',code});console.log('C '+JSON.stringify(c));"
      + "const bad=qt.pairStore(process.argv[2]+'.bad');await qt.pairRequest({...t,pairs:bad,name:'坏电脑'});console.log('REJ');await new Promise(r=>process.stdin.once('data',r));const b1=await qt.pairConfirm({...t,pairs:bad,name:'坏电脑',code:'0000'});const b2=await qt.pairRequest({...t,pairs:bad,name:'坏电脑'});console.log('B '+JSON.stringify([b1,b2]));"
      + "const r1=await qt.send({...t,files:[process.argv[1]],from:'电脑',pairs:pa});console.log('R1 '+JSON.stringify(r1));"
      + "const s=await qt.start({name:'电脑',kind:'pc',dir:process.argv[3],udpPort:47995,ask:async()=>true,pairs:pa});console.log('PORT '+s.port);})().catch(e=>console.log('ERR '+e.message))";
    File pcDir2 = tmp.resolve("pc2").toFile();
    Process n2 = new ProcessBuilder("node", "-e", nodeJs, src.getPath(), pf.getPath(), pcDir2.getPath()).redirectErrorStream(true).start();
    BufferedReader b2 = new BufferedReader(new InputStreamReader(n2.getInputStream(), "UTF-8"));
    String r0 = "", c1 = "", r1 = "", bres = "";
    int port2 = 0;
    for (String line; (line = b2.readLine()) != null; ) {
      if (line.startsWith("R0 ")) r0 = line;
      if (line.startsWith("B ")) bres = line;
      if (line.equals("ASKED")) { n2.getOutputStream().write((shownCode[0] + "\n").getBytes("UTF-8")); n2.getOutputStream().flush(); }
      if (line.equals("REJ")) { q2.rejectPair(); n2.getOutputStream().write("x\n".getBytes("UTF-8")); n2.getOutputStream().flush(); }
      if (line.startsWith("C ")) c1 = line;
      if (line.startsWith("R1 ")) r1 = line;
      if (line.startsWith("PORT ")) { port2 = Integer.parseInt(line.substring(5)); break; }
      if (line.startsWith("ERR")) { System.out.println(line); break; }
    }
    check(r0.contains("\"needPair\":true") && c1.contains("\"ok\":true") && r1.contains("\"ok\":true") && mem.size() == 1, "连接：电脑没连发不进手机，手机弹出配对码，电脑输入后直接收（" + r0 + " " + c1 + " " + r1 + "）");
    check(bres.contains("\"rejected\":true") && bres.contains("\"blocked\":true") && askedP.size() == 2, "手机点“拒绝”：配对码作废，3 分钟内再来不弹（" + bres + "）");
    QuickTransfer.Result r2 = QuickTransfer.send("127.0.0.1", port2, "配对手机", jp, Collections.singletonList(s), null);
    check(r2.ok && new File(pcDir2, "手机拍的.mp4").exists(), "配对后手机发给电脑也直接收（用同一个密钥）");
    // 暂停后停止：不发了，电脑那边没收完的删掉
    QuickTransfer.Control cc = new QuickTransfer.Control();
    cc.paused = true;
    new Thread(() -> { try { Thread.sleep(500); } catch (InterruptedException ignored) { } cc.stopped = true; }).start();
    QuickTransfer.Source s3 = new QuickTransfer.Source() {
      public String name() { return "停止的.mp4"; }
      public long size() { return f2.length(); }
      public InputStream open() throws IOException { return new FileInputStream(f2); }
    };
    QuickTransfer.Result r3 = QuickTransfer.send("127.0.0.1", port2, "配对手机", jp, Collections.singletonList(s3), null, cc);
    Thread.sleep(300);
    check(r3.stopped && !r3.ok && r3.sent == 0 && !new File(pcDir2, "停止的.mp4").exists() && !new File(pcDir2, "停止的.mp4.dmqt").exists(), "手机发送时暂停、停止：不发了，电脑上没收完的删掉");
    n2.destroy();
    q2.stop();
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
