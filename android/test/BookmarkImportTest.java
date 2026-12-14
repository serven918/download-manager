import com.dm.core.BookmarkImport;
import java.util.*;

/** 导入书签：Chrome 导出的 .html、Chrome 的 Bookmarks 文件都能读；重复的、javascript: 小书签不要 */
public class BookmarkImportTest {
    static int fail = 0;
    static void check(boolean ok, String msg) { System.out.println((ok ? "✓ " : "✗ ") + msg); if (!ok) fail++; }

    public static void main(String[] a) {
        String html = "<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV=\"Content-Type\" CONTENT=\"text/html; charset=UTF-8\">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n"
                + "    <DT><H3 ADD_DATE=\"1\" PERSONAL_TOOLBAR_FOLDER=\"true\">书签栏</H3>\n    <DL><p>\n"
                + "        <DT><A HREF=\"https://hongguoduanju.com/rank/hot-drama\" ADD_DATE=\"1\" ICON=\"data:image/png;base64,AAA\">红果热播榜_热门短剧排行榜</A>\n"
                + "        <DT><A HREF=\"https://www.baidu.com/s?wd=a&amp;b=1\">百度 &amp; 搜索</A>\n"
                + "        <DT><A HREF=\"javascript:alert(1)\">小书签</A>\n"
                + "        <DT><H3>文件夹</H3>\n        <DL><p>\n            <DT><A HREF=\"https://hongguoduanju.com/rank/hot-drama\">重复的</A>\n            <DT><A HREF=\"https://m.youtube.com/\"></A>\n        </DL><p>\n"
                + "    </DL><p>\n</DL><p>\n";
        List<String[]> r = BookmarkImport.parse(html);
        check(r.size() == 3, "Chrome 导出的 .html：读到 3 个（重复的、javascript: 小书签不要）：" + r.size());
        check(r.get(0)[0].equals("红果热播榜_热门短剧排行榜") && r.get(0)[1].equals("https://hongguoduanju.com/rank/hot-drama"), "名字和网址对：" + Arrays.toString(r.get(0)));
        check(r.get(1)[0].equals("百度 & 搜索") && r.get(1)[1].equals("https://www.baidu.com/s?wd=a&b=1"), "&amp; 还原成 &：" + Arrays.toString(r.get(1)));
        check(r.get(2)[0].equals("https://m.youtube.com/"), "没有名字的用网址当名字");

        String json = "{\"roots\":{\"bookmark_bar\":{\"children\":[{\"type\":\"url\",\"name\":\"红果\",\"url\":\"https://hongguoduanju.com/\"},"
                + "{\"type\":\"folder\",\"name\":\"视频\",\"children\":[{\"type\":\"url\",\"name\":\"B站\",\"url\":\"https://m.bilibili.com/\"}]}]},"
                + "\"other\":{\"children\":[{\"type\":\"url\",\"name\":\"设置\",\"url\":\"chrome://settings\"}]}},\"version\":1}";
        List<String[]> j = BookmarkImport.parse(json);
        check(j.size() == 2 && j.get(1)[0].equals("B站"), "Chrome 的 Bookmarks 文件：读到 2 个（文件夹里的也读，chrome:// 不要）");
        check(BookmarkImport.parse("随便一段文字").isEmpty(), "不是书签文件：读到 0 个");
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }
}
