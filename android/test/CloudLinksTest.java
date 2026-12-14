import com.dm.core.CloudLinks;

/** 网盘分享链接换成直接下载地址 */
public class CloudLinksTest {
    static int fail = 0;
    static void eq(String got, String want, String what) {
        if (want == null ? got == null : want.equals(got)) System.out.println("✓ " + what + "：" + got);
        else { System.out.println("✗ " + what + "：得到 " + got + "，应该是 " + want); fail++; }
    }
    public static void main(String[] a) {
        eq(CloudLinks.direct("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing"), "https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOp&export=download&confirm=t", "Google Drive 分享页");
        eq(CloudLinks.direct("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp"), "https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOp&export=download&confirm=t", "Google Drive open?id=");
        eq(CloudLinks.direct("https://www.dropbox.com/s/abc123/file.zip?dl=0"), "https://www.dropbox.com/s/abc123/file.zip?dl=1", "Dropbox dl=0 → dl=1");
        eq(CloudLinks.direct("https://www.dropbox.com/scl/fi/xyz/file.zip?rlkey=k&dl=0"), "https://www.dropbox.com/scl/fi/xyz/file.zip?rlkey=k&dl=1", "Dropbox 新版链接");
        eq(CloudLinks.direct("https://www.dropbox.com/s/abc123/file.zip?dl=1"), null, "已经是下载链接的不动");
        // OneDrive 官方文档里的例子
        eq(CloudLinks.direct("https://onedrive.live.com/redir?resid=1231244193912!12&authKey=1201919!12921!1"), "https://api.onedrive.com/v1.0/shares/u!aHR0cHM6Ly9vbmVkcml2ZS5saXZlLmNvbS9yZWRpcj9yZXNpZD0xMjMxMjQ0MTkzOTEyITEyJmF1dGhLZXk9MTIwMTkxOSExMjkyMSEx/root/content", "OneDrive 分享链接（和微软文档里的例子一致）");
        eq(CloudLinks.direct("https://pan.baidu.com/s/1abc"), null, "百度网盘不转换");
        eq(CloudLinks.direct("https://example.com/a.zip"), null, "普通地址不动");
        eq(CloudLinks.name("https://1drv.ms/u/s!abc"), "OneDrive", "认出 OneDrive");
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }
}
