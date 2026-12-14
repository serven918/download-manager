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

        // 清除重新检测：不用重新播放，找出最近还在加载分片的那个
        long now = 1_000_000;
        List<String> urls = Arrays.asList(four);
        Map<String, Long> last = new HashMap<>(), seg = new HashMap<>();
        last.put(four[0], now - 60_000); last.put(four[1], now - 55_000); last.put(four[2], now - 40_000); last.put(four[3], now - 70_000);
        List<String> none = com.dm.core.Redetect.pick(urls, last, seg);
        check(none.size() == 1 && none.get(0).equals(four[2]), "没有分片记录时：取最后加载的那个（" + none + "）");
        String a1 = "https://cdn.test/ep4/index.m3u8", a2 = "https://ad.test/x/ad.m3u8", a3 = "https://cdn.test/ep3/index.m3u8";
        Map<String, Long> l2 = new HashMap<>(), s2 = new HashMap<>();
        l2.put(a3, now - 300_000); l2.put(a2, now - 200_000); l2.put(a1, now - 180_000);
        s2.put("https://cdn.test/ep3/", now - 250_000); s2.put("https://ad.test/x/", now - 190_000); s2.put("https://cdn.test/ep4/", now - 2_000);
        List<String> got = com.dm.core.Redetect.pick(Arrays.asList(a3, a2, a1), l2, s2);
        check(got.size() == 1 && got.get(0).equals(a1), "正在播放第4集（分片一直在下）：只检测出第4集，广告和上一集不出来（" + got + "）");
        check(com.dm.core.Redetect.pick(new ArrayList<>(), l2, s2).isEmpty(), "网页里没加载过视频：什么也不检测出来");
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }
}
