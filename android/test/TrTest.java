import com.dm.app.Tr;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

/**
 * 安卓界面翻译：用真的词典，把界面上会出现的句子（包括拼出来的）翻成英文、韩文，检查结果。
 * 运行：javac -cp android.jar -d out src/com/dm/core/Json.java src/com/dm/app/Tr.java test/TrTest.java && java -cp out:android.jar TrTest
 */
public class TrTest {
    static int fail = 0;

    static void eq(String got, String want, String what) {
        if (want.equals(got)) System.out.println("✓ " + what + "：" + got);
        else { System.out.println("✗ " + what + "：得到“" + got + "”，应该是“" + want + "”"); fail++; }
    }

    public static void main(String[] a) throws Exception {
        String en = new String(Files.readAllBytes(Paths.get("assets/locales/en.json")), StandardCharsets.UTF_8);
        String ko = new String(Files.readAllBytes(Paths.get("assets/locales/ko.json")), StandardCharsets.UTF_8);

        // 跟着手机语言：中文、韩文照用，其他一律英文
        eq(Tr.pick("auto", "zh"), "zh", "中文手机");
        eq(Tr.pick("auto", "ko"), "ko", "韩文手机");
        eq(Tr.pick("auto", "fr"), "en", "法语手机用英文");
        eq(Tr.pick("en", "zh"), "en", "自己选了英文");

        Tr.load("en", en);
        eq(Tr.t("全部开始"), "Start all", "菜单");
        eq(Tr.t("连文件一起删除（3 个）"), "Delete with files (3)", "带数字的按钮");
        eq(Tr.t("删除 3 个"), "Delete 3", "删除框标题");
        eq(Tr.t("DM 正在下载 2 个任务"), "DM is downloading 2 tasks", "通知");
        eq(Tr.t("已暂停 · 37% · 1.2 MB"), "Paused · 37% · 1.2 MB", "任务状态");
        eq(Tr.t("  取消 "), "  Cancel ", "前后空格保留");
        eq(Tr.t("我的视频.mp4"), "我的视频.mp4", "文件名不翻译");
        eq(Tr.t("取消\n确定"), "Cancel\nOK", "多行");
        eq(Tr.html("<div class='hd'><b>书签</b><a href='x'>管理</a></div>"), "<div class='hd'><b>Bookmarks</b><a href='x'>Manage</a></div>", "浏览器主页网页里的文字");

        Tr.load("ko", ko);
        eq(Tr.t("全部开始"), "모두 시작", "韩文菜单");
        eq(Tr.t("删除 3 个"), "3개 삭제", "韩文删除框标题（词序和中文不同）");
        eq(Tr.t("隐藏选中的 2 个"), "선택한 2개 숨기기", "韩文隐藏");

        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }
}
