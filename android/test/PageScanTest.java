import com.dm.core.*;
import java.io.*;
public class PageScanTest {
  static void ok(boolean c, String m){ if(!c) throw new AssertionError(m); System.out.println("✓ "+m); }
  public static void main(String[] a) throws Exception {
    String html = "<html><head><title>欲望公路 - 短剧网</title></head><body><script>var player={\"url\":\"https:\\/\\/cdn.example.com\\/v\\/293\\/2\\/index.m3u8?sign=abc\",\"poster\":\"/p.jpg\"};</script><video src=\"/media/ep2.mp4\"></video></body></html>";
    PageScan.Result r = PageScan.parse(html, "https://site.cc/video/293/ep-2/");
    ok(r.videos.size()==2 && r.videos.get(0).equals("https://cdn.example.com/v/293/2/index.m3u8?sign=abc") && r.videos.get(1).equals("https://site.cc/media/ep2.mp4"), "网页里找到视频地址（JSON 里转义的 m3u8 优先、相对路径的 mp4）："+r.videos);
    ok(r.title.equals("欲望公路"), "网页标题去掉网站名：" + r.title);
    ok("欲望公路 第2集".equals(PageScan.episodeTitle(r.title, "https://site.cc/video/293/ep-2/")), "按网址补上集数：欲望公路 第2集");
    ok("剧 第3集".equals(PageScan.episodeTitle("剧 第3集", "https://x/ep-3")), "标题里已有集数时不重复");
    ok(Util.ensureExtension("ep-2", "text/html; charset=utf-8").equals("ep-2.html"), "网页类型补 .html");
    ok(Util.ensureExtension("a", "video/x-foo").equals("a.foo"), "未知视频类型用子类型");
    File d = new File("/tmp/pst/f"); d.mkdirs();
    byte[][] samples = { {0,0,0,0x18,'f','t','y','p','i','s','o','m'}, {(byte)0x89,'P','N','G',13,10,26,10}, {(byte)0xFF,(byte)0xD8,(byte)0xFF,(byte)0xE0}, "<!DOCTYPE html><html>".getBytes(), {'P','K',3,4,0,0}, "#EXTM3U\n#EXT".getBytes(), {'I','D','3',4,0}};
    String[] exp = {"mp4","png","jpg","html","zip","m3u8","mp3"};
    for (int i=0;i<samples.length;i++){ File f=new File(d,"s"+i); try(FileOutputStream o=new FileOutputStream(f)){o.write(samples[i]); o.write(new byte[300]);} ok(Util.extFromMagic(f).equals(exp[i]), "按内容识别 ."+exp[i]+"（得到 "+Util.extFromMagic(f)+"）"); }
    ok(Updater.cmp("1.10.0", "1.9.9") > 0 && Updater.cmp("1.9.0", "1.9.0") == 0 && Updater.cmp("1.8.6", "1.9.0") < 0, "版本号比较（1.10.0 比 1.9.9 新）");
    java.util.List<Updater.Entry> cl = Updater.parseChangelog("# 更新\n\n## 1.10.0（2026-12-13）\n\n- 新功能A\n- 新功能B\n\n## 1.9.0（2026-12-12）\n\n- 旧功能\n");
    ok(cl.size() == 2 && cl.get(0).version.equals("1.10.0") && cl.get(0).items.size() == 2 && cl.get(1).items.get(0).equals("旧功能"), "解析更新记录");
    byte[] ts = new byte[400]; ts[0]=0x47; ts[188]=0x47; File f=new File(d,"ts"); try(FileOutputStream o=new FileOutputStream(f)){o.write(ts);} ok(Util.extFromMagic(f).equals("ts"), "按内容识别 .ts");
  }
}
