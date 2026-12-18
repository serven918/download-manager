import com.dm.core.Translate;
import java.util.*;
import com.sun.net.httpserver.*;
import java.net.*;
// 双语翻译的翻译服务（谷歌、连不上换微软）。需要 org.json：javac -cp json.jar …
public class TranslateTest {
  public static void main(String[] a) throws Exception {
    HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    s.createContext("/g", x -> { byte[] b = "boom".getBytes(); x.sendResponseHeaders(500, b.length); x.getResponseBody().write(b); x.close(); });
    s.createContext("/auth", x -> { byte[] b = "TOKEN".getBytes(); x.sendResponseHeaders(200, b.length); x.getResponseBody().write(b); x.close(); });
    s.createContext("/ms", x -> { String q = new String(x.getRequestBody().readAllBytes(), "UTF-8"); boolean auth = "Bearer TOKEN".equals(x.getRequestHeaders().getFirst("Authorization"));
      org.json.JSONArray in = new org.json.JSONArray(q), out = new org.json.JSONArray();
      for (int i = 0; i < in.length(); i++) out.put(new org.json.JSONObject().put("translations", new org.json.JSONArray().put(new org.json.JSONObject().put("text", (auth ? "微软：" : "?") + in.getJSONObject(i).getString("Text")))));
      byte[] b = out.toString().getBytes("UTF-8"); x.sendResponseHeaders(200, b.length); x.getResponseBody().write(b); x.close(); });
    s.createContext("/ok", x -> { String q = URLDecoder.decode(x.getRequestURI().getRawQuery().replaceAll(".*q=", ""), "UTF-8");
      byte[] b = new org.json.JSONArray().put(new org.json.JSONArray().put(new org.json.JSONArray().put("谷歌：" + q).put(q))).toString().getBytes("UTF-8"); x.sendResponseHeaders(200, b.length); x.getResponseBody().write(b); x.close(); });
    s.start();
    String base = "http://127.0.0.1:" + s.getAddress().getPort();
    Translate.googleUrl = base + "/ok"; Translate.msAuthUrl = base + "/auth"; Translate.msUrl = base + "/ms";
    String[] r = Translate.translate(Arrays.asList("Hello", "World"), "zh-CN");
    System.out.println((Arrays.equals(r, new String[]{"谷歌：Hello", "谷歌：World"}) ? "✓ " : "✗ ") + "谷歌翻译：" + Arrays.toString(r));
    Translate.googleUrl = base + "/g";
    r = Translate.translate(Arrays.asList("Hello", "World"), "zh-CN");
    System.out.println((Arrays.equals(r, new String[]{"微软：Hello", "微软：World"}) && "microsoft".equals(Translate.engine()) ? "✓ " : "✗ ") + "谷歌连不上换微软：" + Arrays.toString(r));
    s.stop(0);
  }
}
