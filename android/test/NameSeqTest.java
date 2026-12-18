import com.dm.core.NameSeq;
import java.util.*;

/** 下载起名接着编号（和 test/nameseq.test.js 同样的例子） */
public class NameSeqTest {
    static int fail = 0;
    static void eq(String got, String want, String msg) { boolean ok = got.equals(want); System.out.println((ok ? "✓ " : "✗ ") + msg + "：" + got + (ok ? "" : "（应该是 " + want + "）")); if (!ok) fail++; }
    public static void main(String[] a) {
        List<String> none = new ArrayList<>();
        eq(NameSeq.plan("小李", none).name("小李", 0), "小李-第1集", "一个都没有：从第1集开始（小李-第1集）");
        eq(NameSeq.plan("小李", Arrays.asList("小李1.mp4", "小李5.ts", "小李3.mp4", "别的.mp4")).name("小李", 0), "小李-第6集", "已有小李5：接着从第6集");
        eq(NameSeq.plan("小李", Arrays.asList("小李 - 5.mp4", "小李 - 2.mp4")).name("小李", 1), "小李-第7集", "已有“小李 - 5”：第二个是第7集");
        eq(NameSeq.plan("小李", Arrays.asList("小李第8集.mp4", "小李 第 九 集.ts")).name("小李", 0), "小李-第10集", "已有“小李第8集”“小李 第 九 集”：接着从第10集");
        eq(NameSeq.plan("小李", Arrays.asList("小李子1.mp4", "老小李9.mp4")).name("小李", 0), "小李-第1集", "名字只是像（小李子、老小李）不算");
        eq(NameSeq.single("小李", none), "小李-第1集", "单个下载也带集数：第一个是小李-第1集");
        eq(NameSeq.single("小李", Arrays.asList("小李.mp4")), "小李-第1集", "单个下载、已经有“小李”：变成小李-第1集");
        eq(NameSeq.single("小李", Arrays.asList("小李.mp4", "小李 - 5.ts")), "小李-第6集", "单个下载、已经有“小李 - 5”：变成小李-第6集");
        eq(NameSeq.single("小李", Arrays.asList("小李第2集.mp4")), "小李-第3集", "单个下载、已经有“小李第2集”：变成小李-第3集");
        eq(NameSeq.single("小李", Arrays.asList("小李-第7集.mp4")), "小李-第8集", "已经有整组改名后的“小李-第7集”：接着变成小李-第8集");
        eq(NameSeq.single("小李", Arrays.asList("小李第5集.mp4", "小李第五集.ts")), "小李-第6集", "已经有“小李第5集”“小李第五集”（中文数字也认）：变成小李-第6集");
        eq(NameSeq.single("示例剧集 第3集", none), "示例剧集-第3集", "标题本来就带集数（第3集）：名字和集数之间加“-”");
        eq(NameSeq.single("示例剧集 第3集", Arrays.asList("示例剧集 第3集.mp4")), "示例剧集-第4集", "这一集已经有了：接着往后编（第4集）");
        eq(NameSeq.single("小李第6集", Arrays.asList("小李-第6集.ts", "小李5.mp4")), "小李-第7集", "已有“小李-第6集”：自动变成“小李-第7集”");
        eq(NameSeq.single("小李第六集", Arrays.asList("小李-第2集.ts")), "小李-第6集", "中文数字的集数也认：小李第六集 → 小李-第6集");
        eq(Arrays.toString(NameSeq.series("时停手表", 5, Arrays.asList("时停手表-第1集.ts", "时停手表第2集.mp4", "时停手表3.ts", "别的-第4集.ts"), false)), "[null, null, null, 时停手表-第4集, 时停手表-第5集]", "全集下载：已经下过第1~3集，只下第4、5集");
        eq(Arrays.toString(NameSeq.series("小李", 3, none, true)), "[小李1, 小李2, 小李3]", "全集下载选“无”：小李1、小李2、小李3");
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }
}
