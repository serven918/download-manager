import com.dm.core.*;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.zip.*;

/** 从 .crx 导入广告拦截扩展的拦截规则，按规则拦截 */
public class ExtRulesTest {
    static int fail = 0;
    static void check(boolean ok, String m) { System.out.println((ok ? "✓ " : "✗ ") + m); if (!ok) fail++; }

    public static void main(String[] a) throws Exception {
        File root = Files.createTempDirectory("dmext").toFile();
        DmLog.init(new File(root, "log"));
        // 做一个像 AdGuard 那样的扩展：名字在 _locales 里，两个规则文件（一个启用、一个没启用），放在子文件夹里打包成 .crx
        ByteArrayOutputStream zb = new ByteArrayOutputStream();
        try (ZipOutputStream z = new ZipOutputStream(zb)) {
            put(z, "ext/manifest.json", "{\"manifest_version\":3,\"name\":\"__MSG_name__\",\"version\":\"5.6.2.32\",\"default_locale\":\"en\",\"declarative_net_request\":{\"rule_resources\":[{\"id\":\"r1\",\"enabled\":true,\"path\":\"filters/r1.json\"},{\"id\":\"r2\",\"enabled\":false,\"path\":\"filters/r2.json\"}]}}");
            put(z, "ext/_locales/zh_CN/messages.json", "{\"name\":{\"message\":\"AdGuard 广告拦截器\"}}");
            put(z, "ext/filters/r1.json", "[" +
                "{\"id\":1,\"priority\":1,\"action\":{\"type\":\"block\"},\"condition\":{\"urlFilter\":\"||ads.example.com^\"}}," +
                "{\"id\":2,\"priority\":1,\"action\":{\"type\":\"block\"},\"condition\":{\"urlFilter\":\"/banner/*.gif\",\"resourceTypes\":[\"image\"]}}," +
                "{\"id\":3,\"priority\":2,\"action\":{\"type\":\"allow\"},\"condition\":{\"urlFilter\":\"||ads.example.com/ok.js\"}}," +
                "{\"id\":4,\"priority\":1,\"action\":{\"type\":\"block\"},\"condition\":{\"regexFilter\":\"^https?://[^/]+/track\\\\?id=\\\\d+\"}}," +
                "{\"id\":5,\"priority\":1,\"action\":{\"type\":\"block\"},\"condition\":{\"urlFilter\":\"||cdn.stat.net^\",\"domainType\":\"thirdParty\"}}," +
                "{\"id\":6,\"priority\":3,\"action\":{\"type\":\"allowAllRequests\"},\"condition\":{\"urlFilter\":\"||trusted.com^\",\"resourceTypes\":[\"main_frame\"]}}," +
                "{\"id\":8,\"priority\":1,\"action\":{\"type\":\"block\"},\"condition\":{\"urlFilter\":\"/pagead/ads?\"}},{\"id\":7,\"priority\":1,\"action\":{\"type\":\"block\"},\"condition\":{\"urlFilter\":\"popunder\",\"excludedInitiatorDomains\":[\"good.com\"]}}]");
            put(z, "ext/filters/r2.json", "[{\"id\":1,\"action\":{\"type\":\"block\"},\"condition\":{\"urlFilter\":\"||site.com^\"}}]");
        }
        byte[] zip = zb.toByteArray();
        ByteArrayOutputStream crx = new ByteArrayOutputStream();
        crx.write(new byte[]{'C', 'r', '2', '4', 3, 0, 0, 0, 4, 0, 0, 0, 1, 2, 3, 4});
        crx.write(zip);
        File f = new File(root, "AdGuard.crx");
        Files.write(f.toPath(), crx.toByteArray());

        ExtRules.init(new File(root, "rules"));
        ExtRules.Set s = ExtRules.importFile(f);
        check(s.name.equals("AdGuard 广告拦截器") && s.version.equals("5.6.2.32") && s.count == 8, "从 .crx 导入：" + s.name + " v" + s.version + "，" + s.count + " 条规则（没启用的规则文件不导入）");
        String page = "https://news.site.com/a.html";
        check(ExtRules.shouldBlock("https://ads.example.com/x.js", page, "script"), "拦截广告服务器的请求");
        check(ExtRules.shouldBlock("https://sub.ads.example.com/a.png", page, null), "子域名也拦（不知道请求类型时）");
        check(!ExtRules.shouldBlock("https://ads.example.com/ok.js", page, "script"), "优先级更高的放行规则生效");
        check(ExtRules.shouldBlock("https://img.site.com/banner/1.gif", page, "image") && !ExtRules.shouldBlock("https://img.site.com/banner/1.gif", page, "script"), "按请求类型拦截（只拦图片）");
        check(ExtRules.shouldBlock("https://x.com/track?id=12", page, null) && !ExtRules.shouldBlock("https://x.com/track?id=ab", page, null), "正则规则");
        check(ExtRules.shouldBlock("https://cdn.stat.net/s.js", page, "script") && !ExtRules.shouldBlock("https://cdn.stat.net/s.js", "https://www.stat.net/", "script"), "只拦第三方网站的请求");
        check(!ExtRules.shouldBlock("https://ads.example.com/x.js", "https://www.trusted.com/", "script"), "整个网站放行（allowAllRequests）");
        check(ExtRules.shouldBlock("https://a.com/popunder.js", page, null) && !ExtRules.shouldBlock("https://a.com/popunder.js", "https://good.com/", null) && ExtRules.shouldBlock("https://a.com/xpopunderx.js", page, null), "排除指定网站；词的一部分也能匹配（popunder）");
        check(ExtRules.shouldBlock("https://g.doubleclick.net/pagead/ads?x=1", page, null) && !ExtRules.shouldBlock("https://g.com/pageadx/ads?x=1", page, null), "按网址里的关键词找规则（/pagead/ads?）");
        check(!ExtRules.shouldBlock("https://www.site.com/main.css", page, "stylesheet"), "没启用的规则文件不生效，正常请求不拦");
        check(!ExtRules.shouldBlock("https://ads.example.com/", null, "main_frame"), "不拦网页本身");
        // 关掉、重新打开软件、删除
        ExtRules.setEnabled(s.id, false);
        check(!ExtRules.shouldBlock("https://ads.example.com/x.js", page, "script"), "关掉后不再拦截");
        ExtRules.setEnabled(s.id, true);
        ExtRules.init(new File(root, "rules"));
        check(ExtRules.list().size() == 1 && ExtRules.shouldBlock("https://ads.example.com/x.js", page, "script"), "重新打开软件：规则还在、开关状态记住");
        ExtRules.importFile(f);
        check(ExtRules.list().size() == 1, "同一个扩展再导入一次：替换，不会有两份");
        // 不是广告拦截扩展
        ByteArrayOutputStream zb2 = new ByteArrayOutputStream();
        try (ZipOutputStream z = new ZipOutputStream(zb2)) { put(z, "manifest.json", "{\"manifest_version\":3,\"name\":\"翻译\",\"version\":\"1\"}"); }
        File f2 = new File(root, "t.zip");
        Files.write(f2.toPath(), zb2.toByteArray());
        String err = "";
        try { ExtRules.importFile(f2); } catch (Exception e) { err = e.getMessage(); }
        check(err.contains("没有拦截规则"), "不是广告拦截扩展：提示“" + err + "”");
        // 性能：8 万条规则
        StringBuilder big = new StringBuilder("[");
        for (int i = 0; i < 80000; i++) { if (i > 0) big.append(','); big.append(i % 3 == 0 ? "{\"id\":" + i + ",\"action\":{\"type\":\"block\"},\"condition\":{\"urlFilter\":\"/adpath" + i + "/\"}}" : "{\"id\":" + i + ",\"action\":{\"type\":\"block\"},\"condition\":{\"urlFilter\":\"||adhost" + i + ".com^\"}}"); }
        big.append(']');
        ByteArrayOutputStream zb3 = new ByteArrayOutputStream();
        try (ZipOutputStream z = new ZipOutputStream(zb3)) {
            put(z, "manifest.json", "{\"manifest_version\":3,\"name\":\"大规则\",\"version\":\"1\",\"declarative_net_request\":{\"rule_resources\":[{\"id\":\"a\",\"enabled\":true,\"path\":\"r.json\"}]}}");
            put(z, "r.json", big.toString());
        }
        File f3 = new File(root, "big.zip");
        Files.write(f3.toPath(), zb3.toByteArray());
        long t0 = System.currentTimeMillis();
        ExtRules.importFile(f3);
        long t1 = System.currentTimeMillis();
        for (int i = 0; i < 2000; i++) ExtRules.shouldBlock("https://www.normal" + i + ".com/static/app" + i + ".js?v=" + i, page, "script");
        long t2 = System.currentTimeMillis();
        check(ExtRules.shouldBlock("https://adhost301.com/x", page, null) && ExtRules.shouldBlock("https://q.com/adpath3/x", page, null), "8 万条规则：导入 " + (t1 - t0) + " 毫秒，判断 2000 个请求 " + (t2 - t1) + " 毫秒");
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }

    static void put(ZipOutputStream z, String n, String s) throws IOException {
        z.putNextEntry(new ZipEntry(n));
        z.write(s.getBytes("UTF-8"));
        z.closeEntry();
    }
}
