import com.dm.core.NameSeq;
import java.util.*;

/** 下载起名接着编号（和 test/nameseq.test.js 同样的例子） */
public class NameSeqTest {
    static int fail = 0;
    static void eq(String got, String want, String msg) { boolean ok = got.equals(want); System.out.println((ok ? "✓ " : "✗ ") + msg + "：" + got + (ok ? "" : "（应该是 " + want + "）")); if (!ok) fail++; }
    public static void main(String[] a) {
        List<String> none = new ArrayList<>();
        eq(NameSeq.plan("小李", none).name("小李", 0), "小李1", "一个都没有：从 1 开始");
        eq(NameSeq.plan("小李", Arrays.asList("小李1.mp4", "小李5.ts", "小李3.mp4", "别的.mp4")).name("小李", 0), "小李6", "已有小李5：接着从 6");
        eq(NameSeq.plan("小李", Arrays.asList("小李 - 5.mp4", "小李 - 2.mp4")).name("小李", 1), "小李 - 7", "已有“小李 - 5”：写法跟着走，第二个是 7");
        eq(NameSeq.plan("小李", Arrays.asList("小李子1.mp4", "老小李9.mp4")).name("小李", 0), "小李1", "名字只是像（小李子、老小李）不算");
        eq(NameSeq.single("小李", none), "小李1", "单个下载也带编号：第一个是小李1");
        eq(NameSeq.single("小李", Arrays.asList("小李.mp4")), "小李1", "单个下载、已经有“小李”：变成小李1");
        eq(NameSeq.single("小李", Arrays.asList("小李.mp4", "小李 - 5.ts")), "小李 - 6", "单个下载、已经有“小李 - 5”：变成小李 - 6");
        eq(NameSeq.single("示例剧集 第3集", none), "示例剧集 第3集", "标题本来就带集数（第3集）：不再加 1");
        eq(NameSeq.single("示例剧集 第3集", Arrays.asList("示例剧集 第3集.mp4")), "示例剧集 第3集 - 1", "带集数的重名了：接“ - 1”");
        eq(NameSeq.single("示例剧集 第3集", Arrays.asList("示例剧集 第3集.mp4", "示例剧集 第3集 - 1.mp4")), "示例剧集 第3集 - 2", "再重名：接“ - 2”");
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }
}
