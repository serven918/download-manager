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
        check(out.get(0).url.equals(master) && out.get(0).playing, "和网页正在播放的视频时长对得上的排第一：" + out.get(0).label());
        check(out.get(0).label().equals("▶ 正在播放 · 1080p · 2 种画质，自动选最清晰 · 时长 45:00"), "说明文字：" + out.get(0).label());
        check(out.get(1).label().contains("可能是广告") && out.get(1).label().contains("0:15"), "15 秒的标“可能是广告”：" + out.get(1).label());

        // 网页里拿不到正在播放的时长：不标“正在播放”，按时长从长到短
        List<MediaProbe.Item> out2 = MediaProbe.arrange(found, infos, 0);
        check(!out2.get(0).playing && out2.get(0).url.equals(master), "拿不到播放时长：不乱标，广告排后面");
        // 好几集：按集数正序（第1、2、3、10集），短广告放最后，不按时长从长到短
        Map<String, MediaProbe.Info> in3 = new HashMap<>();
        String[] eps = {"https://v.test/%E7%AC%AC3%E9%9B%86.mp4", "https://v.test/ad.mp4", "https://v.test/%E7%AC%AC10%E9%9B%86.mp4", "https://v.test/%E7%AC%AC1%E9%9B%86.mp4", "https://v.test/%E7%AC%AC2%E9%9B%86.mp4"};
        double[] dur = {1500, 20, 1800, 1200, 1600};
        List<String[]> f3 = new ArrayList<>();
        for (int i = 0; i < eps.length; i++) { MediaProbe.Info x = new MediaProbe.Info(); x.ok = true; x.duration = dur[i]; in3.put(eps[i], x); f3.add(new String[]{eps[i], "p"}); }
        List<MediaProbe.Item> o3 = MediaProbe.arrange(f3, in3, 0);
        StringBuilder sb = new StringBuilder();
        for (MediaProbe.Item it : o3) sb.append(it.url.substring(it.url.lastIndexOf('/') + 1)).append(' ');
        check(o3.get(0).url.equals(eps[3]) && o3.get(1).url.equals(eps[4]) && o3.get(2).url.equals(eps[0]) && o3.get(3).url.equals(eps[2]) && o3.get(4).url.equals(eps[1]), "按集数正序，广告最后：" + sb);
        // 认不出集数的：保持网页里出现的先后顺序
        Map<String, MediaProbe.Info> in4 = new HashMap<>();
        String[] ids = {"https://v.test/a8f3k.m3u8", "https://v.test/zz01q.m3u8", "https://v.test/b77x.m3u8"};
        List<String[]> f4 = new ArrayList<>();
        for (int i = 0; i < ids.length; i++) { MediaProbe.Info x = new MediaProbe.Info(); x.ok = true; x.duration = 900 + i * 300; in4.put(ids[i], x); f4.add(new String[]{ids[i], "p"}); }
        List<MediaProbe.Item> o4 = MediaProbe.arrange(f4, in4, 0);
        check(o4.get(0).url.equals(ids[0]) && o4.get(1).url.equals(ids[1]) && o4.get(2).url.equals(ids[2]), "认不出集数：按检测到的先后顺序（正序）");
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }
}
