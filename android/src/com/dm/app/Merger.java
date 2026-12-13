package com.dm.app;

import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;

/** 用手机自带的音视频工具：把分开的画面、声音合成一个 MP4；或者从视频里只取画面 / 只取声音 */
final class Merger {
    private Merger() {}

    /** 合成：video 里取画面，audio 里取声音（audio 为空时只取 video 的画面）→ out */
    static void merge(File video, File audio, File out) throws IOException { write(out, video, "video/", audio, "audio/"); }

    /** 只取声音（例如从 mp4 里取出 m4a） */
    static void audioOnly(File src, File out) throws IOException { write(out, null, null, src, "audio/"); }

    /** 只取画面（去掉声音） */
    static void videoOnly(File src, File out) throws IOException { write(out, src, "video/", null, null); }

    private static void write(File out, File vf, String vKind, File af, String aKind) throws IOException {
        File tmp = new File(out.getPath() + ".merging");
        MediaMuxer mx = null;
        MediaExtractor ve = null, ae = null;
        boolean ok = false;
        try {
            mx = new MediaMuxer(tmp.getPath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            int vt = -1, at = -1, ovt = -1, oat = -1;
            int bufSize = 2 * 1024 * 1024;
            if (vf != null) {
                ve = new MediaExtractor();
                ve.setDataSource(vf.getPath());
                vt = track(ve, vKind);
                if (vt < 0) throw new IOException("视频文件里没有画面");
                ve.selectTrack(vt);
                MediaFormat f = ve.getTrackFormat(vt);
                ovt = mx.addTrack(f);
                if (f.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) bufSize = Math.max(bufSize, f.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE));
            }
            if (af != null) {
                ae = new MediaExtractor();
                ae.setDataSource(af.getPath());
                at = track(ae, aKind);
                if (at >= 0) {
                    ae.selectTrack(at);
                    MediaFormat f = ae.getTrackFormat(at);
                    oat = mx.addTrack(f);
                    if (f.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) bufSize = Math.max(bufSize, f.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE));
                } else if (vf == null) throw new IOException("文件里没有声音");
            }
            mx.start();
            ByteBuffer buf = ByteBuffer.allocateDirect(bufSize);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            boolean vDone = ve == null, aDone = ae == null || oat < 0;
            // 按时间先后交替写入画面和声音
            while (!vDone || !aDone) {
                boolean takeV = !vDone && (aDone || ve.getSampleTime() <= ae.getSampleTime());
                MediaExtractor ex = takeV ? ve : ae;
                int size = ex.readSampleData(buf, 0);
                if (size < 0) { if (takeV) vDone = true; else aDone = true; continue; }
                info.set(0, size, ex.getSampleTime(), (ex.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0 ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0);
                mx.writeSampleData(takeV ? ovt : oat, buf, info);
                ex.advance();
            }
            mx.stop();
            ok = true;
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("合成失败：" + e.getMessage(), e);
        } finally {
            if (mx != null) try { mx.release(); } catch (Exception ignored) { }
            if (ve != null) ve.release();
            if (ae != null) ae.release();
            if (!ok) tmp.delete();
        }
        if (out.exists()) out.delete();
        if (!tmp.renameTo(out)) throw new IOException("保存合成的文件失败");
    }

    private static int track(MediaExtractor ex, String kind) {
        for (int i = 0; i < ex.getTrackCount(); i++) {
            String mime = ex.getTrackFormat(i).getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith(kind)) return i;
        }
        return -1;
    }
}
