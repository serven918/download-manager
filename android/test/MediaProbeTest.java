import com.dm.core.MediaProbe;
import java.util.*;

/** 检测到好几个视频地址时：同一个视频只留一项，正在播放的排第一，短的标“可能是广告” */
public class MediaProbeTest {
    static int fail = 0;
    static void check(boolean ok, String msg) { System.out.println((ok ? "✓ " : "✗ ") + msg); if (!ok) fail++; }

    public static void main(String[] a) {
        // 截图里的情况：master.m3u8（总列表）和 index-v1-a1.m3u8（它里面的一种画质），还有一段 15 秒的广告
        String master = "https://v.test/vod/master.m3u8", variant = "https://v.test/vod/index-v1-a1.m3u8", ad = "https://ad.test/ad.m3u8";
        MediaProbe.Info m = new MediaProbe.Info();
        MediaProbe.parse(m, "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720\nindex-v2-a1.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1920x1080\nindex-v1-a1.m3u8\n", master);
        m.duration = 2700; m.ok = true;
        MediaProbe.Info v = new MediaProbe.Info();
        MediaProbe.parse(v, "#EXTM3U\n#EXTINF:1350.0,\na.ts\n#EXTINF:1350.0,\nb.ts\n#EXT-X-ENDLIST\n", variant); v.ok = true;
        MediaProbe.Info ad1 = new MediaProbe.Info();
        MediaProbe.parse(ad1, "#EXTM3U\n#EXTINF:15.0,\nad.ts\n#EXT-X-ENDLIST\n", ad); ad1.ok = true;
        check(m.master && m.variants.get(0).equals(variant) && "1920x1080".equals(m.resolution), "总列表：最清晰的是 1080p，排在第一（" + m.variants + "）");
        check(Math.round(v.duration) == 2700, "画质列表时长 45:00");

        Map<String, MediaProbe.Info> infos = new HashMap<>();
        infos.put(master, m); infos.put(variant, v); infos.put(ad, ad1);
        List<String[]> found = Arrays.asList(new String[]{ad, "p"}, new String[]{master, "p"}, new String[]{variant, "p"});
        List<MediaProbe.Item> out = MediaProbe.arrange(found, infos, 2699.6);
        check(out.size() == 2, "同一个视频的总列表和画质列表合成一项（剩 " + out.size() + " 项）");
        check(out.get(0).url.equals(ad) && out.get(1).url.equals(master), "按检测到的先后排，不挪位置");
        check(out.get(1).playing && !out.get(0).playing, "和网页正在播放的视频时长对得上的标“正在播放”：" + out.get(1).label());
        check(out.get(1).label().equals("▶ 正在播放 · 1080p · 2 种画质，自动选最清晰 · 时长 45:00"), "说明文字：" + out.get(1).label());
        check(out.get(0).label().contains("可能是广告") && out.get(0).label().contains("0:15"), "15 秒的标“可能是广告”：" + out.get(0).label());

        // 网页里拿不到正在播放的时长：不标“正在播放”
        List<MediaProbe.Item> out2 = MediaProbe.arrange(found, infos, 0);
        check(!out2.get(0).playing && !out2.get(1).playing, "拿不到播放时长：不乱标“正在播放”");

        // 截图里的情况：1:40、1:39、2:45、0:44 四个，网页在播 99.7 秒的 → 只标 1:40 那个，顺序不变
        String[] four = {"https://v.test/6e86.m3u8", "https://v.test/f85e.m3u8", "https://v.test/029a.m3u8", "https://v.test/6801.m3u8"};
        double[] dur = {100, 99, 165, 44};
        Map<String, MediaProbe.Info> in3 = new HashMap<>();
        List<String[]> f3 = new ArrayList<>();
        for (int i = 0; i < four.length; i++) { MediaProbe.Info x = new MediaProbe.Info(); x.ok = true; x.duration = dur[i]; in3.put(four[i], x); f3.add(new String[]{four[i], "p"}); }
        List<MediaProbe.Item> o3 = MediaProbe.arrange(f3, in3, 99.7);
        int marked = 0;
        for (MediaProbe.Item it : o3) if (it.playing) marked++;
        check(marked == 1 && o3.get(0).playing && o3.get(0).url.equals(four[0]) && o3.get(3).url.equals(four[3]), "时长差不多的两个：只标最接近的 1:40，顺序不变");

        // 清除重新检测：不用重新播放，只找出正在播放的那一个
        long now = 1_000_000;
        // 截图里的情况：四个视频流几乎同时加载（相差不到 10 秒），分片伪装成别的地址、认不出 → 取最后加载的一个
        List<String> urls = Arrays.asList(four);
        Map<String, Long> last = new HashMap<>(), none0 = new HashMap<>();
        Map<String, String> noMaster = new HashMap<>();
        last.put(four[0], now - 6_000); last.put(four[1], now - 5_000); last.put(four[2], now - 4_000); last.put(four[3], now - 7_000);
        List<String> r1 = com.dm.core.Redetect.pick(urls, last, none0, none0, noMaster);
        check(r1.size() == 1 && r1.get(0).equals(four[2]), "认不出分片：只取最后加载的那一个（" + r1 + "）");
        // 读出了分片：网页最后下载的是第一个视频流的分片 → 只检测出它，哪怕别的后加载
        Map<String, Long> seg = new HashMap<>();
        seg.put(four[0], now - 1_000);
        List<String> r2 = com.dm.core.Redetect.pick(urls, last, seg, none0, noMaster);
        check(r2.size() == 1 && r2.get(0).equals(four[0]), "认得出分片：只检测出正在下载分片的那一个（" + r2 + "）");
        // 暂停了很久：还是最后下载分片的那个
        seg.put(four[0], now - 600_000); seg.put(four[3], now - 900_000);
        List<String> r3 = com.dm.core.Redetect.pick(urls, last, seg, none0, noMaster);
        check(r3.size() == 1 && r3.get(0).equals(four[0]), "暂停很久后：还是它（" + r3 + "）");
        // 总列表跟着它的画质一起（列表里合成一项）
        Map<String, String> mo = new HashMap<>();
        mo.put(com.dm.core.Redetect.key(variant), master);
        Map<String, Long> seg2 = new HashMap<>();
        seg2.put(variant, now);
        List<String> r4 = com.dm.core.Redetect.pick(Arrays.asList(ad, master, variant), last, seg2, none0, mo);
        check(r4.size() == 2 && r4.contains(master) && r4.contains(variant) && !r4.contains(ad), "总列表跟着画质一起，广告不出来（" + r4 + "）");
        // 分片 .ts 和视频流在同一个文件夹（列表还没读完时）
        Map<String, Long> dirs = new HashMap<>();
        dirs.put("https://cdn.test/ep4/", now - 2_000); dirs.put("https://ad.test/x/", now - 190_000);
        List<String> r5 = com.dm.core.Redetect.pick(Arrays.asList("https://cdn.test/ep3/index.m3u8", "https://ad.test/x/ad.m3u8", "https://cdn.test/ep4/index.m3u8"), last, none0, dirs, noMaster);
        check(r5.size() == 1 && r5.get(0).equals("https://cdn.test/ep4/index.m3u8"), "按同文件夹的分片认：只检测出第4集（" + r5 + "）");
        check(com.dm.core.Redetect.pick(new ArrayList<>(), last, seg, dirs, mo).isEmpty(), "网页里没加载过视频：什么也不检测出来");
        // 读视频流时记下分片地址
        MediaProbe.Info sv = new MediaProbe.Info();
        MediaProbe.parse(sv, "#EXTM3U\n#EXTINF:5,\nseg-1.jpg?t=1\n#EXTINF:5,\nhttps://img.test/a/seg-2.png\n#EXT-X-ENDLIST\n", "https://v.test/p/index.m3u8");
        check(sv.segments.size() == 2 && sv.segments.get(0).equals("https://v.test/p/seg-1.jpg?t=1") && sv.segments.get(1).equals("https://img.test/a/seg-2.png"), "读出分片地址（伪装成图片的也行）：" + sv.segments);
        check(m.segments.isEmpty(), "总列表本身没有分片");
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }
}
