import com.dm.core.BookmarkExport;
import com.dm.core.BookmarkImport;
import java.util.*;

/** 导出书签再导入回来，一个不少（名字里的 & < > 也没坏） */
public class BookmarkExportTest {
    public static void main(String[] a) {
        List<String[]> in = Arrays.asList(new String[]{"导出测试一 & <特殊字符>", "https://ex1.test/?a=1&b=2"}, new String[]{"导出测试二", "https://ex2.test/"});
        String html = BookmarkExport.toHtml(in);
        List<String[]> back = BookmarkImport.parse(html);
        boolean ok = html.startsWith("<!DOCTYPE NETSCAPE-Bookmark-file-1>") && back.size() == 2
                && back.get(0)[0].equals("导出测试一 & <特殊字符>") && back.get(0)[1].equals("https://ex1.test/?a=1&b=2") && back.get(1)[1].equals("https://ex2.test/");
        StringBuilder sb = new StringBuilder();
        for (String[] x : back) sb.append(x[0]).append('|').append(x[1]).append("  ");
        System.out.println((ok ? "✓ " : "✗ ") + "导出书签再导入回来：" + sb);
        System.out.println(ok ? "全部通过" : "有失败");
        System.exit(ok ? 0 : 1);
    }
}
