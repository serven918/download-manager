import com.dm.core.TapZone;

/** 播放器单击区域：横屏左中右，竖屏上中下 */
public class TapZoneTest {
    static int fail = 0;
    static void check(boolean ok, String m) { System.out.println((ok ? "✓ " : "✗ ") + m); if (!ok) fail++; }
    public static void main(String[] a) {
        check(TapZone.middle(960, 100, 1920, 1080) && !TapZone.middle(200, 540, 1920, 1080) && !TapZone.middle(1800, 540, 1920, 1080), "横屏：点中间那一列暂停 / 播放，左右两边不暂停");
        check(TapZone.middle(100, 1200, 1080, 2340) && !TapZone.middle(540, 300, 1080, 2340) && !TapZone.middle(540, 2100, 1080, 2340), "竖屏：点中间那一段暂停 / 播放，上下两段不暂停");
        System.out.println(fail == 0 ? "全部通过" : "有失败");
        System.exit(fail == 0 ? 0 : 1);
    }
}
