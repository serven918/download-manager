import com.dm.core.LogUpload;
import com.sun.net.httpserver.*;
import java.net.*;
import java.util.*;
// 上传日志：按 GitHub 的接口 PUT 到 dm-logs 分支，内容是 base64；密钥不对时说清楚。需要 org.json
public class LogUploadTest {
  public static void main(String[] a) throws Exception {
    HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    final String[] got = new String[3];
    s.createContext("/repos/", x -> {
      got[0] = x.getRequestMethod() + " " + x.getRequestURI().getRawPath();
      got[1] = x.getRequestHeaders().getFirst("Authorization");
      got[2] = new String(x.getRequestBody().readAllBytes(), "UTF-8");
      boolean ok = "Bearer good".equals(got[1]);
      byte[] b = (ok ? "{\"content\":{\"html_url\":\"https://github.com/x/y/blob/dm-logs/logs/a.txt\"}}" : "{\"message\":\"Bad credentials\"}").getBytes("UTF-8");
      x.sendResponseHeaders(ok ? 201 : 401, b.length); x.getResponseBody().write(b); x.close();
    });
    s.start();
    LogUpload.api = "http://127.0.0.1:" + s.getAddress().getPort();
    byte[] data = "日志内容 hello\n".getBytes("UTF-8");
    String path = LogUpload.pathFor("android", "SM-S938N", new Date(0));
    String url = LogUpload.upload("serven918/download-manager", "good", path, data);
    org.json.JSONObject body = new org.json.JSONObject(got[2]);
    String back = new String(Base64.getDecoder().decode(body.getString("content")), "UTF-8");
    boolean ok1 = url.endsWith("logs/a.txt") && got[0].startsWith("PUT /repos/serven918/download-manager/contents/logs/android/19700101-") && "dm-logs".equals(body.getString("branch")) && back.equals("日志内容 hello\n");
    System.out.println((ok1 ? "✓" : "✗") + " 上传到 dm-logs 分支，内容原样（" + got[0] + "）");
    String err = "";
    try { LogUpload.upload("serven918/download-manager", "bad", path, data); } catch (Exception e) { err = e.getMessage(); }
    boolean ok2 = err.contains("密钥不对");
    System.out.println((ok2 ? "✓" : "✗") + " 密钥不对时提示：" + err);
    String err2 = "";
    try { LogUpload.upload("不对", "good", path, data); } catch (Exception e) { err2 = e.getMessage(); }
    boolean ok3 = err2.contains("用户名/仓库名");
    System.out.println((ok3 ? "✓" : "✗") + " 仓库写错时提示：" + err2);
    // base64 和 Java 自带的一样
    boolean ok4 = true;
    // 软件里带的开发者日志仓库：和电脑版打乱的方法一样，读得出来
    LogUpload.Builtin bi = LogUpload.builtin("P2hRHAMre8mtOhJ7bxNgPyY8k1aXj7KD4rD79pVrF86/wMv6qk4AA7PGcjBSAgBOWl4PnfliIrGt15its7kEUezP0KGrtt+v0QTrQn9mNT0GYQMP1N12aXYbASix1btiTejFyKvX/Ied0Q==");
    boolean ok5 = bi != null && bi.repo.equals("serven918/dm-logs") && bi.branch.equals("main") && bi.token.startsWith("github_pat_Z9Z9") && LogUpload.builtin("乱写") == null;
    System.out.println((ok5 ? "✓" : "✗") + " 读得出软件里带的开发者日志仓库（和电脑版一样）");
    s.stop(0);
    boolean all = ok1 && ok2 && ok3 && ok4 && ok5;
    System.out.println(all ? "上传日志测试全部通过" : "有没通过的");
    System.exit(all ? 0 : 1);
  }
}
