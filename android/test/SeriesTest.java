import com.dm.core.Series;
import java.util.*;

/** 播放列表按名字归组（和 test/series.test.js 同样的例子） */
public class SeriesTest {
    static int fail = 0;
    public static void main(String[] a) {
        String[][] cases = {
            {"末世1.mp4", "末世"}, {"末世2.mp4", "末世"}, {"末世 第3集.mp4", "末世"}, {"末世-04.mp4", "末世"}, {"末世 EP05 1080p.mkv", "末世"},
            {"未来(2).mp4", "未来"}, {"未来【3】.mp4", "未来"}, {"女总裁的贴身保镖 第12集.mp4", "女总裁的贴身保镖"}, {"Show.S01E02.mp4", "Show.S01"},
            {"第01集.mp4", ""}, {"歌曲.mp3", ""}, {"2024.mp4", ""}, {"电影.mp4", ""}, {"末世 第十集.mp4", "末世"}, {"末世 大结局.mp4", ""},
        };
        for (String[] c : cases) {
            String got = Series.key(c[0]);
            boolean ok = got.equals(c[1]);
            System.out.println((ok ? "✓ " : "✗ ") + "“" + c[0] + "” → “" + got + "”" + (ok ? "" : "（应该是“" + c[1] + "”）"));
            if (!ok) fail++;
        }
        List<Series.Group> g = Series.group(Arrays.asList("末世1.mp4", "电影.mp4", "未来1.mp4", "末世2.mp4", "末世3.mp4", "未来2.mp4", "独1.mp4"));
        StringBuilder sb = new StringBuilder();
        for (Series.Group x : g) sb.append(x.key).append(x.items).append(' ');
        boolean ok = sb.toString().trim().equals("末世[0, 3, 4] [1] 未来[2, 5] [6]");
        System.out.println((ok ? "✓ " : "✗ ") + "分组：" + sb);
        if (!ok) fail++;
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }
}
