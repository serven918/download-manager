package com.dm.app;

import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.nio.ByteBuffer;
import java.util.Map;

/**
 * 画面和声音是两个文件的视频（Instagram 等）：两个都下下来，用安卓自带的 MediaMuxer 合成一个有声音的 mp4（不重新编码，很快）。
 * 电脑 DM 的同样功能在 src/engine/dash.js + mp4mux.js。
 */
final class AvMerge {
    private AvMerge() { }

    interface Progress { void update(String text); }

    /** 在后台线程里调用。成功返回合好的文件，失败抛出异常（说明出错原因） */
    static File run(String videoUrl, Map<String, String> vh, String audioUrl, Map<String, String> ah, File out, File cacheDir, Progress p) throws Exception {
        long t = System.currentTimeMillis();
        File v = new File(cacheDir, "merge-v-" + t + ".mp4"), a = new File(cacheDir, "merge-a-" + t + ".m4a");
        try {
            p.update("正在下载画面…");
            fetch(videoUrl, vh, v);
            p.update("正在下载声音…");
            fetch(audioUrl, ah, a);
            p.update("正在合成…");
            File tmp = new File(out.getParentFile(), out.getName() + ".part");
            mux(v, a, tmp);
            if (out.exists() && !out.delete()) throw new Exception("删不掉旧文件");
            if (!tmp.renameTo(out)) throw new Exception("改不了文件名");
            return out;
        } finally {
            //noinspection ResultOfMethodCallIgnored
            v.delete();
            //noinspection ResultOfMethodCallIgnored
            a.delete();
        }
    }

    /** 下载好的画面文件 video：下载声音、合进去，换掉原来的文件（下载任务完成前调用） */
    static void addAudio(File video, String audioUrl, Map<String, String> headers, File cacheDir) throws Exception {
        File a = new File(cacheDir, "merge-a-" + System.currentTimeMillis() + ".m4a");
        File tmp = new File(video.getParentFile(), video.getName() + ".merge");
        try {
            fetch(audioUrl, headers, a);
            com.dm.core.DmLog.w("声音文件下载好了：" + a.length() + " 字节");
            mux(video, a, tmp);
            if (!video.delete() || !tmp.renameTo(video)) throw new Exception("换不了文件");
            com.dm.core.DmLog.w("合成完成：" + video.getName() + " " + video.length() + " 字节");
        } catch (Exception e) {
            com.dm.core.DmLog.w("合成声音失败：" + video.getName() + " " + e);
            throw new java.io.IOException("视频下好了，但合进声音失败：" + e.getMessage());
        } finally {
            //noinspection ResultOfMethodCallIgnored
            a.delete();
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    static void fetch(String url, Map<String, String> headers, File to) throws Exception {
        HttpURLConnection c = com.dm.core.Http.open(url, headers, null);
        try (InputStream in = c.getInputStream(); FileOutputStream o = new FileOutputStream(to)) {
            byte[] buf = new byte[65536];
            for (int n; (n = in.read(buf)) > 0; ) o.write(buf, 0, n);
        } finally {
            c.disconnect();
        }
    }

    private static int pick(MediaExtractor e, String prefix) {
        for (int i = 0; i < e.getTrackCount(); i++) {
            String mime = e.getTrackFormat(i).getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith(prefix)) return i;
        }
        return -1;
    }

    /** 画面文件里的画面 + 声音文件里的声音，按时间交替写进一个 mp4 */
    static void mux(File video, File audio, File out) throws Exception {
        // Instagram 等的分片 MP4：自己合成普通 MP4（安卓自带的 MediaExtractor 读不出 Instagram 的声音文件，日志里“声音 0 段”）
        if (com.dm.core.Mp4Mux.isFragmented(video) && com.dm.core.Mp4Mux.isFragmented(audio)) {
            int[] n = com.dm.core.Mp4Mux.muxFlat(video, audio, out);
            com.dm.core.DmLog.w("合成：写了画面 " + n[0] + " 帧、声音 " + n[1] + " 段");
            return;
        }
        muxSystem(video, audio, out);
    }

    /** 普通 MP4：用安卓自带的 MediaMuxer */
    static void muxSystem(File video, File audio, File out) throws Exception {
        MediaExtractor ev = new MediaExtractor(), ea = new MediaExtractor();
        MediaMuxer mx = null;
        try {
            ev.setDataSource(video.getPath());
            ea.setDataSource(audio.getPath());
            int vi = pick(ev, "video/"), ai = pick(ea, "audio/");
            if (vi < 0) throw new Exception("画面文件里没有画面");
            if (ai < 0) throw new Exception("声音文件里没有声音");
            ev.selectTrack(vi);
            ea.selectTrack(ai);
            MediaFormat vf = ev.getTrackFormat(vi), af = ea.getTrackFormat(ai);
            mx = new MediaMuxer(out.getPath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            int vt = mx.addTrack(vf), at = mx.addTrack(af);
            mx.start();
            int cap = 4 * 1024 * 1024;
            if (vf.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) cap = Math.max(cap, vf.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE));
            ByteBuffer buf = ByteBuffer.allocate(cap);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            // 两个文件的时间各自从 0 开始算（有的声音文件开头时间不是 0，合进去会对不上、听不到）
            final long v0 = Math.max(0, ev.getSampleTime()), a0 = Math.max(0, ea.getSampleTime());
            com.dm.core.DmLog.w("合成：画面 " + vf.getString(MediaFormat.KEY_MIME) + " 从 " + v0 + "，声音 " + af.getString(MediaFormat.KEY_MIME) + " 从 " + a0);
            int nv = 0, na = 0;
            boolean vDone = false, aDone = false;
            while (!vDone || !aDone) {
                long tv = vDone ? Long.MAX_VALUE : ev.getSampleTime() - v0, ta = aDone ? Long.MAX_VALUE : ea.getSampleTime() - a0;
                if (!vDone && ev.getSampleTime() < 0) { vDone = true; continue; }
                if (!aDone && ea.getSampleTime() < 0) { aDone = true; continue; }
                boolean useV = tv <= ta;
                MediaExtractor e = useV ? ev : ea;
                buf.clear();
                int n = e.readSampleData(buf, 0);
                if (n < 0) { if (useV) vDone = true; else aDone = true; continue; }
                info.offset = 0;
                info.size = n;
                info.presentationTimeUs = Math.max(0, e.getSampleTime() - (useV ? v0 : a0));
                if (useV) nv++; else na++;
                info.flags = (e.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0 ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
                mx.writeSampleData(useV ? vt : at, buf, info);
                e.advance();
            }
            mx.stop();
            com.dm.core.DmLog.w("合成：写了画面 " + nv + " 帧、声音 " + na + " 段");
            if (na == 0) throw new Exception("声音文件里读不到声音");
        } finally {
            ev.release();
            ea.release();
            if (mx != null) { try { mx.release(); } catch (Exception ignored) { /* 已经出错了 */ } }
        }
    }
}
