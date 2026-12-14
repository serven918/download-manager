import com.dm.core.TitleClean;
import java.util.*;

/** 网页标题变文件名：去掉“短剧视频 在线观看 | 某某短剧”这类字 */
public class TitleCleanTest {
    static int fail = 0;
    static void eq(String title, String want) {
        String got = TitleClean.clean(title);
        boolean ok = want.equals(got);
        System.out.println((ok ? "✓ " : "✗ ") + "“" + title + "” → “" + got + "”" + (ok ? "" : "（应该是“" + want + "”）"));
        if (!ok) fail++;
    }

    public static void main(String[] a) {
        eq("女总裁的贴身保镖 第4集 短剧视频 在线观看 | 黄果 短剧", "女总裁的贴身保镖 第4集");
        eq("女总裁的贴身保镖第4集短剧视频在线观看|黄果短剧", "女总裁的贴身保镖第4集");
        eq("某剧 第3集_免费在线观看_某某影院", "某剧 第3集");
        eq("剧名 - 第4集 - 黄果短剧", "剧名 - 第4集");
        eq("LULU-068 - 再婚して幸せな新婚生活を送っていた私の元に", "LULU-068 - 再婚して幸せな新婚生活を送っていた私の元に");
        eq("一部电影的片名 - 某某网", "一部电影的片名");
        eq("在线观看", "在线观看");
        eq("Movie Title 在线观看 - 官网", "Movie Title");
        eq("普通的标题", "普通的标题");
        // 自己加的屏蔽词
        TitleClean.setWords("高清，抢先版");
        eq("大电影 高清抢先版 | 某站", "大电影");
        TitleClean.setWords("");
        eq("某剧 在线观看", "某剧");
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }
}
