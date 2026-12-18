import com.dm.core.Mp4Mux;
import java.io.File;

/** Instagram 这种画面、声音分开的分片 MP4：合成一个普通 MP4（fixtures 里是 3 秒的小文件；有 ffprobe 的话再检查一遍） */
public class Mp4MuxTest {
    static int fails = 0;
    static void check(boolean ok, String msg) { System.out.println((ok ? "✓ " : "✗ ") + msg); if (!ok) fails++; }

    public static void main(String[] a) throws Exception {
        File v = new File("test/fixtures/ig-video.mp4"), au = new File("test/fixtures/ig-audio.m4a");
        File out = File.createTempFile("dm-mux", ".mp4");
        check(Mp4Mux.isFragmented(v) && Mp4Mux.isFragmented(au), "认出是分片 MP4");
        int[] n = Mp4Mux.muxFlat(v, au, out);
        check(n[0] == 30 && n[1] > 100, "合成：画面 " + n[0] + " 帧、声音 " + n[1] + " 段");
        byte[] head = java.nio.file.Files.readAllBytes(out.toPath());
        String t1 = new String(head, 4, 4, "ISO-8859-1"), t2 = new String(head, (head[3] & 0xFF) + 4, 4, "ISO-8859-1");
        check("ftyp".equals(t1) && "moov".equals(t2), "普通 MP4：开头是 ftyp、moov（" + t1 + " " + t2 + "）");
        try {
            Process p = new ProcessBuilder("ffprobe", "-v", "error", "-count_packets", "-show_entries", "stream=codec_type,nb_read_packets", "-of", "csv=p=0", out.getPath()).redirectErrorStream(true).start();
            String s = new String(p.getInputStream().readAllBytes(), "UTF-8").trim().replace('\n', ' ');
            p.waitFor();
            check(s.contains("video,30") && s.contains("audio,"), "ffprobe 读得出画面和声音：" + s);
        } catch (java.io.IOException e) { System.out.println("（没有 ffprobe，跳过）"); }
        out.delete();
        System.out.println(fails == 0 ? "全部通过" : "有失败");
        System.exit(fails == 0 ? 0 : 1);
    }
}
