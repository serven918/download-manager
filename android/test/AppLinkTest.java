import com.dm.core.AppLink;

/** 网页想打开其他 App 的链接：认出是哪个 App、打开后要去的网址 */
public class AppLinkTest {
    static int fail = 0;
    static void check(boolean ok, String what) { System.out.println((ok ? "✓ " : "✗ ") + what); if (!ok) fail++; }
    public static void main(String[] a) {
        String bd = "baiduboxlite://v1/browser/open?url=https%3A%2F%2Fwww.baidu.com%2Ffrom%3D844b%2Fs%3Fword%3Dai%25E6%258E%2592%25E5%2590%258D%26ts%3D0&simple=1&fromwise=1";
        AppLink.Info r = AppLink.parse(bd);
        check("百度极速版".equals(r.app), "认出百度极速版：" + r.app);
        check(r.webUrl != null && r.webUrl.startsWith("https://www.baidu.com/from=844b/s?word="), "打开后要去的网址：" + r.webUrl);
        check("ai排名".equals(r.query), "搜索词：" + r.query);
        AppLink.Info i = AppLink.parse("intent://open#Intent;scheme=snssdk1128;package=com.ss.android.ugc.aweme;S.browser_fallback_url=https%3A%2F%2Fwww.douyin.com%2Fvideo%2F1;end");
        check("抖音".equals(i.app) && "com.ss.android.ugc.aweme".equals(i.pkg) && "https://www.douyin.com/video/1".equals(i.webUrl), "intent 链接：" + i.app + " " + i.pkg + " " + i.webUrl);
        AppLink.Info u = AppLink.parse("someapp://x?y=1");
        check(u.app == null && u.webUrl == null && "someapp".equals(u.scheme), "认不出来的 App：只给链接开头 " + u.scheme);
        check(AppLink.shortUrl("https://www.baidu.com/s?word=abc").equals("www.baidu.com/s?word=abc"), "网址缩短：" + AppLink.shortUrl("https://www.baidu.com/s?word=abc"));
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        if (fail > 0) System.exit(1);
    }
}
