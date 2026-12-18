package com.dm.core;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * 把“只有画面”和“只有声音”的两个分片 MP4（fMP4：Instagram、B 站等）合成一个 MP4。
 * 不重新编码，只重排封装：合并 moov 里的两条轨道，按时间交错写入两边的 moof+mdat 分片。
 * 和电脑 DM 的 src/engine/mp4mux.js 是同一个做法（安卓自带的 MediaExtractor 读不出 Instagram 的声音文件）。不依赖安卓，可以在电脑上测试。
 */
public final class Mp4Mux {
    private Mp4Mux() { }

    private static final Set<String> CONTAINERS = new HashSet<>(Arrays.asList("moov", "trak", "mdia", "minf", "stbl", "mvex", "moof", "traf", "edts", "dinf", "udta"));

    static final class Box {
        final String type; final long start, size; final int hdr;
        Box(String type, long start, long size, int hdr) { this.type = type; this.start = start; this.size = size; this.hdr = hdr; }
        long end() { return start + size; }
        Box withType(String t) { return new Box(t, start, size, hdr); }
    }

    static long u32(byte[] b, int o) { return ((b[o] & 0xFFL) << 24) | ((b[o + 1] & 0xFFL) << 16) | ((b[o + 2] & 0xFFL) << 8) | (b[o + 3] & 0xFFL); }
    static long u64(byte[] b, int o) { return (u32(b, o) << 32) | u32(b, o + 4); }
    static void w32(byte[] b, int o, long v) { b[o] = (byte) (v >>> 24); b[o + 1] = (byte) (v >>> 16); b[o + 2] = (byte) (v >>> 8); b[o + 3] = (byte) v; }
    static void w64(byte[] b, int o, long v) { w32(b, o, v >>> 32); w32(b, o + 4, v & 0xFFFFFFFFL); }
    static String type(byte[] b, int o) { return new String(b, o, 4, StandardCharsets.ISO_8859_1); }

    // ---------- 内存里的盒子 ----------
    static List<Box> boxes(byte[] b, int start, int end) {
        List<Box> out = new ArrayList<>();
        int p = start;
        while (p + 8 <= end) {
            long size = u32(b, p);
            String t = type(b, p + 4);
            int hdr = 8;
            if (size == 1) { size = u64(b, p + 8); hdr = 16; } else if (size == 0) size = end - p;
            if (size < hdr || p + size > end) break;
            out.add(new Box(t, p, size, hdr));
            p += (int) size;
        }
        return out;
    }
    static List<Box> children(byte[] b, Box box) { return boxes(b, (int) box.start + box.hdr, (int) box.end()); }
    static Box find(byte[] b, Box box, String... path) {
        Box cur = box;
        for (String t : path) {
            Box next = null;
            for (Box c : children(b, cur)) if (c.type.equals(t)) { next = c; break; }
            if (next == null) return null;
            cur = next;
        }
        return cur;
    }
    static List<Box> findAll(byte[] b, Box box, String t) {
        List<Box> out = new ArrayList<>();
        for (Box c : children(b, box)) {
            if (c.type.equals(t)) out.add(c);
            if (CONTAINERS.contains(c.type)) out.addAll(findAll(b, c, t));
        }
        return out;
    }
    static byte[] makeBox(String t, byte[] payload) {
        byte[] o = new byte[8 + payload.length];
        w32(o, 0, o.length);
        System.arraycopy(t.getBytes(StandardCharsets.ISO_8859_1), 0, o, 4, 4);
        System.arraycopy(payload, 0, o, 8, payload.length);
        return o;
    }
    static Box root(byte[] b) { return new Box("root", 0, b.length, 8); }
    static byte[] slice(byte[] b, Box x) { return Arrays.copyOfRange(b, (int) x.start, (int) x.end()); }

    // ---------- 轨道信息 ----------
    static final class Info { String handler; long timescale, movieScale; boolean fragmented; }

    static Info trackInfo(byte[] moov) {
        Box r = root(moov);
        Info i = new Info();
        Box mvhd = find(moov, r, "mvhd");
        if (mvhd == null) throw new IllegalStateException("文件里没有 mvhd");
        int mv = moov[(int) mvhd.start + mvhd.hdr];
        i.movieScale = u32(moov, (int) mvhd.start + mvhd.hdr + (mv == 1 ? 20 : 12));
        Box trak = null;
        for (Box c : children(moov, r)) if (c.type.equals("trak")) { trak = c; break; }
        if (trak == null) throw new IllegalStateException("文件里没有音视频轨道");
        Box hdlr = find(moov, trak, "mdia", "hdlr");
        i.handler = hdlr == null ? "" : type(moov, (int) hdlr.start + hdlr.hdr + 8);
        Box mdhd = find(moov, trak, "mdia", "mdhd");
        int v = moov[(int) mdhd.start + mdhd.hdr];
        i.timescale = u32(moov, (int) mdhd.start + mdhd.hdr + (v == 1 ? 20 : 12));
        i.fragmented = find(moov, r, "mvex") != null;
        return i;
    }

    static void setTrackId(byte[] b, Box r, long id) {
        for (Box x : findAll(b, r, "tkhd")) { int v = b[(int) x.start + x.hdr]; w32(b, (int) x.start + x.hdr + (v == 1 ? 20 : 12), id); }
        for (Box x : findAll(b, r, "trex")) w32(b, (int) x.start + x.hdr + 4, id);
        for (Box x : findAll(b, r, "tfhd")) w32(b, (int) x.start + x.hdr + 4, id);
    }

    /** 声音文件的 moov 时间刻度可能和画面不同：把 tkhd 时长和 elst 段时长换算到画面的刻度 */
    static void rescaleMovieTimes(byte[] b, Box trak, long from, long to) {
        if (from == to || from == 0) return;
        Box tkhd = find(b, trak, "tkhd");
        if (tkhd != null) {
            int v = b[(int) tkhd.start + tkhd.hdr];
            if (v == 1) { int at = (int) tkhd.start + tkhd.hdr + 28; w64(b, at, Math.round((double) u64(b, at) * to / from)); }
            else { int at = (int) tkhd.start + tkhd.hdr + 20; long d = u32(b, at); if (d != 0xFFFFFFFFL) w32(b, at, Math.min(0xFFFFFFFEL, Math.round((double) d * to / from))); }
        }
        Box elst = find(b, trak, "edts", "elst");
        if (elst != null) {
            int p = (int) elst.start + elst.hdr;
            int v = b[p];
            long n = u32(b, p + 4);
            int q = p + 8;
            for (long i = 0; i < n; i++) {
                if (v == 1) { w64(b, q, Math.round((double) u64(b, q) * to / from)); q += 20; }
                else { w32(b, q, Math.round((double) u32(b, q) * to / from)); q += 12; }
            }
        }
    }

    // ---------- 文件 ----------
    static byte[] readAt(RandomAccessFile f, long pos, int len) throws IOException {
        byte[] b = new byte[len];
        f.seek(pos);
        int got = 0;
        while (got < len) { int n = f.read(b, got, len - got); if (n < 0) break; got += n; }
        return got == len ? b : Arrays.copyOf(b, got);
    }

    static List<Box> topLevel(RandomAccessFile f) throws IOException {
        List<Box> out = new ArrayList<>();
        long size = f.length(), p = 0;
        while (p + 8 <= size) {
            byte[] h = readAt(f, p, 16);
            long s = u32(h, 0);
            String t = type(h, 4);
            int hdr = 8;
            if (s == 1) { s = u64(h, 8); hdr = 16; } else if (s == 0) s = size - p;
            if (s < hdr) throw new IOException("文件格式错误");
            out.add(new Box(t, p, s, hdr));
            p += s;
        }
        return out;
    }

    static final class Frag { Box moof; final List<Box> tail = new ArrayList<>(); byte[] buf; long decode = -1; }
    static final class Source { RandomAccessFile f; byte[] ftyp, moov; Info info; final List<Frag> frags = new ArrayList<>(); }

    static Source load(File file) throws IOException {
        Source s = new Source();
        s.f = new RandomAccessFile(file, "r");
        List<Box> top = topLevel(s.f);
        Box ftyp = null, moov = null;
        for (Box b : top) { if (b.type.equals("ftyp") && ftyp == null) ftyp = b; if (b.type.equals("moov") && moov == null) moov = b; }
        if (moov == null) throw new IOException("文件里没有 moov");
        if (ftyp != null) s.ftyp = readAt(s.f, ftyp.start, (int) ftyp.size);
        s.moov = readAt(s.f, moov.start, (int) moov.size);
        s.info = trackInfo(s.moov);
        if (!s.info.fragmented) throw new IOException("不是分片格式的 MP4");
        // 每个分片：moof + 它后面的盒子（通常是 mdat），保持原来的相对位置，trun 里的偏移就仍然有效
        Frag cur = null;
        for (Box b : top) {
            if (b.type.equals("moof")) { cur = new Frag(); cur.moof = b; s.frags.add(cur); }
            else if (cur != null && !b.type.equals("sidx") && !b.type.equals("mfra") && !b.type.equals("styp")) cur.tail.add(b);
            else if (cur != null) cur = null; // sidx 等索引盒子：引用原文件偏移，丢弃
        }
        for (Frag fr : s.frags) {
            fr.buf = readAt(s.f, fr.moof.start, (int) fr.moof.size);
            List<Box> tf = findAll(fr.buf, new Box("moof", 0, fr.buf.length, fr.moof.hdr), "tfdt");
            if (!tf.isEmpty()) {
                Box t = tf.get(0);
                int v = fr.buf[(int) t.start + t.hdr];
                fr.decode = v == 1 ? u64(fr.buf, (int) t.start + t.hdr + 4) : u32(fr.buf, (int) t.start + t.hdr + 4);
            }
        }
        return s;
    }

    /** 文件是不是分片格式的 MP4（能用这里的办法合成） */
    public static boolean isFragmented(File file) {
        try (RandomAccessFile f = new RandomAccessFile(file, "r")) {
            for (Box b : topLevel(f)) if (b.type.equals("moov")) return trackInfo(readAt(f, b.start, (int) b.size)).fragmented;
        } catch (Exception ignored) { /* 读不了 */ }
        return false;
    }

    /** 合成：返回写了几个分片 */
    public static int muxAV(File videoFile, File audioFile, File outFile) throws IOException {
        Source V = load(videoFile), A = null;
        try (RandomAccessFile out = new RandomAccessFile(outFile, "rw")) {
            A = load(audioFile);
            out.setLength(0);
            byte[] vm = V.moov, am = A.moov;
            Box vr = root(vm), ar = root(am);
            List<Box> vKids = children(vm, vr), aKids = children(am, ar);
            Box vTrakBox = null, aTrakBox = null, mvhdBox = null, vMvex = null, aMvex = null;
            for (Box b : vKids) { if (b.type.equals("trak") && vTrakBox == null) vTrakBox = b; if (b.type.equals("mvhd")) mvhdBox = b; if (b.type.equals("mvex")) vMvex = b; }
            for (Box b : aKids) { if (b.type.equals("trak") && aTrakBox == null) aTrakBox = b; if (b.type.equals("mvex")) aMvex = b; }
            if (vTrakBox == null || aTrakBox == null || mvhdBox == null || vMvex == null || aMvex == null) throw new IOException("文件结构不完整");
            byte[] vTrak = slice(vm, vTrakBox), aTrak = slice(am, aTrakBox);
            setTrackId(vTrak, root(vTrak), 1);
            setTrackId(aTrak, root(aTrak), 2);
            rescaleMovieTimes(aTrak, root(aTrak), A.info.movieScale, V.info.movieScale);
            byte[] mvhd = slice(vm, mvhdBox);
            w32(mvhd, mvhd.length - 4, 3); // next_track_ID

            ByteArrayOutputStream mvexParts = new ByteArrayOutputStream();
            for (Box b : children(vm, vMvex)) {
                byte[] part = slice(vm, b);
                if (b.type.equals("trex")) w32(part, b.hdr + 4, 1);
                mvexParts.write(part);
            }
            for (Box b : children(am, aMvex)) {
                if (!b.type.equals("trex")) continue;
                byte[] t = slice(am, b);
                w32(t, 12, 2);
                mvexParts.write(t);
                break;
            }
            ByteArrayOutputStream moovBody = new ByteArrayOutputStream();
            moovBody.write(mvhd);
            for (Box b : vKids) if (!b.type.equals("mvhd") && !b.type.equals("trak") && !b.type.equals("mvex")) moovBody.write(slice(vm, b));
            moovBody.write(vTrak);
            moovBody.write(aTrak);
            moovBody.write(makeBox("mvex", mvexParts.toByteArray()));
            byte[] moov = makeBox("moov", moovBody.toByteArray());

            long pos = 0;
            if (V.ftyp != null) { out.write(V.ftyp); pos += V.ftyp.length; }
            out.write(moov);
            pos += moov.length;

            // ---- 按时间交错写入分片 ----
            final class Item { Source src; Frag f; int track; double t; }
            List<Item> list = new ArrayList<>();
            for (int i = 0; i < V.frags.size(); i++) { Item it = new Item(); it.src = V; it.f = V.frags.get(i); it.track = 1; it.t = it.f.decode >= 0 ? (double) it.f.decode / V.info.timescale : i; list.add(it); }
            for (int i = 0; i < A.frags.size(); i++) { Item it = new Item(); it.src = A; it.f = A.frags.get(i); it.track = 2; it.t = it.f.decode >= 0 ? (double) it.f.decode / A.info.timescale : i; list.add(it); }
            list.sort((x, y) -> x.t != y.t ? Double.compare(x.t, y.t) : Integer.compare(x.track, y.track));

            byte[] copy = new byte[1024 * 1024];
            long seq = 0;
            for (Item it : list) {
                byte[] moof = it.f.buf.clone();
                Box r = new Box("moof", 0, moof.length, it.f.moof.hdr);
                List<Box> mfhd = findAll(moof, r, "mfhd");
                if (!mfhd.isEmpty()) w32(moof, (int) mfhd.get(0).start + mfhd.get(0).hdr + 4, ++seq);
                long newMoofPos = pos;
                for (Box tfhd : findAll(moof, r, "tfhd")) {
                    int p = (int) tfhd.start + tfhd.hdr;
                    w32(moof, p + 4, it.track);
                    long flags = u32(moof, p) & 0xFFFFFF;
                    if ((flags & 0x000001) != 0) { // 绝对偏移：随分片新位置平移
                        long old = u64(moof, p + 8);
                        w64(moof, p + 8, old - it.f.moof.start + newMoofPos);
                    }
                }
                out.write(moof);
                pos += moof.length;
                for (Box b : it.f.tail) {
                    long left = b.size, from = b.start;
                    it.src.f.seek(from);
                    while (left > 0) {
                        int n = it.src.f.read(copy, 0, (int) Math.min(left, copy.length));
                        if (n <= 0) throw new IOException("读取分片失败");
                        out.write(copy, 0, n);
                        pos += n;
                        left -= n;
                    }
                }
            }
            return list.size();
        } finally {
            try { V.f.close(); } catch (IOException ignored) { /* */ }
            if (A != null) try { A.f.close(); } catch (IOException ignored) { /* */ }
        }
    }

    // ================= 合成成普通 MP4（不分段，所有播放器都认） =================
    /** 一个样本（一帧画面或一段声音）在源文件里的位置和时间 */
    static final class Sample { long off; int size; long dur; long cto; boolean sync; }
    /** 一块连续的样本（来自一个 trun） */
    static final class Chunk { final List<Sample> s = new ArrayList<>(); long decode; int track; Source src; }

    static final class Track {
        Source src; byte[] trak; long timescale; final List<Chunk> chunks = new ArrayList<>();
        long defDur, defSize, defFlags; // trex 默认值
    }

    static Track readTrack(Source src) throws IOException {
        Track t = new Track();
        t.src = src;
        Box r = root(src.moov);
        for (Box c : children(src.moov, r)) if (c.type.equals("trak")) { t.trak = slice(src.moov, c); break; }
        t.timescale = src.info.timescale;
        Box trex = find(src.moov, r, "mvex", "trex");
        if (trex != null) {
            int p = (int) trex.start + trex.hdr;
            t.defDur = u32(src.moov, p + 12); t.defSize = u32(src.moov, p + 16); t.defFlags = u32(src.moov, p + 20);
        }
        long decode = 0;
        for (Frag f : src.frags) {
            byte[] b = f.buf;
            Box moof = new Box("moof", 0, b.length, f.moof.hdr);
            for (Box traf : findAll(b, moof, "traf")) {
                Box tfhd = find(b, traf, "tfhd");
                if (tfhd == null) continue;
                int p = (int) tfhd.start + tfhd.hdr;
                long fl = u32(b, p) & 0xFFFFFF;
                int q = p + 8;
                long base = f.moof.start; // 没写的时候：从 moof 开头算
                if ((fl & 0x1) != 0) { base = u64(b, q); q += 8; }
                if ((fl & 0x2) != 0) q += 4;
                long dDur = t.defDur, dSize = t.defSize, dFlags = t.defFlags;
                if ((fl & 0x8) != 0) { dDur = u32(b, q); q += 4; }
                if ((fl & 0x10) != 0) { dSize = u32(b, q); q += 4; }
                if ((fl & 0x20) != 0) { dFlags = u32(b, q); }
                Box tfdt = find(b, traf, "tfdt");
                if (tfdt != null) { int v = b[(int) tfdt.start + tfdt.hdr]; decode = v == 1 ? u64(b, (int) tfdt.start + tfdt.hdr + 4) : u32(b, (int) tfdt.start + tfdt.hdr + 4); }
                long dataPos = base;
                for (Box trun : findAll(b, traf, "trun")) {
                    int x = (int) trun.start + trun.hdr;
                    int ver = b[x];
                    long tf = u32(b, x) & 0xFFFFFF;
                    long n = u32(b, x + 4);
                    int y = x + 8;
                    if ((tf & 0x1) != 0) { dataPos = base + (int) u32(b, y); y += 4; } // data_offset（有符号 32 位）
                    long firstFlags = -1;
                    if ((tf & 0x4) != 0) { firstFlags = u32(b, y); y += 4; }
                    Chunk ch = new Chunk();
                    ch.decode = decode;
                    ch.src = src;
                    for (long i = 0; i < n; i++) {
                        Sample sm = new Sample();
                        sm.dur = dDur; sm.size = (int) dSize;
                        long sf = (i == 0 && firstFlags >= 0) ? firstFlags : dFlags;
                        if ((tf & 0x100) != 0) { sm.dur = u32(b, y); y += 4; }
                        if ((tf & 0x200) != 0) { sm.size = (int) u32(b, y); y += 4; }
                        if ((tf & 0x400) != 0) { sf = u32(b, y); y += 4; if (i == 0 && firstFlags >= 0) sf = firstFlags; }
                        if ((tf & 0x800) != 0) { long c = u32(b, y); sm.cto = ver == 1 ? (int) c : c; y += 4; }
                        sm.sync = (sf & 0x10000) == 0;
                        sm.off = dataPos;
                        dataPos += sm.size;
                        decode += sm.dur;
                        ch.s.add(sm);
                    }
                    if (!ch.s.isEmpty()) t.chunks.add(ch);
                }
            }
        }
        return t;
    }

    static void put32(ByteArrayOutputStream o, long v) { o.write((int) (v >>> 24)); o.write((int) (v >>> 16)); o.write((int) (v >>> 8)); o.write((int) v); }
    static void put64(ByteArrayOutputStream o, long v) { put32(o, v >>> 32); put32(o, v & 0xFFFFFFFFL); }
    static byte[] full(String type, int ver, ByteArrayOutputStream body) {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        put32(o, (long) ver << 24);
        byte[] b = body.toByteArray();
        o.write(b, 0, b.length);
        return makeBox(type, o.toByteArray());
    }

    /** 新的 stbl：stsd 照搬，其余按样本重新写；chunkOffsets 是每块在输出文件里的位置 */
    static byte[] stbl(byte[] stsd, Track t, long[] chunkOffsets) {
        List<Sample> all = new ArrayList<>();
        for (Chunk c : t.chunks) all.addAll(c.s);
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        o.write(stsd, 0, stsd.length);
        // stts
        ByteArrayOutputStream e = new ByteArrayOutputStream();
        List<long[]> runs = new ArrayList<>();
        for (Sample s : all) { if (!runs.isEmpty() && runs.get(runs.size() - 1)[1] == s.dur) runs.get(runs.size() - 1)[0]++; else runs.add(new long[]{1, s.dur}); }
        put32(e, runs.size()); for (long[] r : runs) { put32(e, r[0]); put32(e, r[1]); }
        byte[] b = full("stts", 0, e); o.write(b, 0, b.length);
        // ctts
        boolean anyCto = false, neg = false;
        for (Sample s : all) { if (s.cto != 0) anyCto = true; if (s.cto < 0) neg = true; }
        if (anyCto) {
            e = new ByteArrayOutputStream(); runs.clear();
            for (Sample s : all) { if (!runs.isEmpty() && runs.get(runs.size() - 1)[1] == s.cto) runs.get(runs.size() - 1)[0]++; else runs.add(new long[]{1, s.cto}); }
            put32(e, runs.size()); for (long[] r : runs) { put32(e, r[0]); put32(e, r[1] & 0xFFFFFFFFL); }
            b = full("ctts", neg ? 1 : 0, e); o.write(b, 0, b.length);
        }
        // stss（全是关键帧的不写）
        boolean allSync = true;
        for (Sample s : all) if (!s.sync) { allSync = false; break; }
        if (!allSync) {
            e = new ByteArrayOutputStream();
            List<Integer> ks = new ArrayList<>();
            for (int i = 0; i < all.size(); i++) if (all.get(i).sync) ks.add(i + 1);
            put32(e, ks.size()); for (int k : ks) put32(e, k);
            b = full("stss", 0, e); o.write(b, 0, b.length);
        }
        // stsc
        e = new ByteArrayOutputStream();
        List<long[]> sc = new ArrayList<>();
        for (int i = 0; i < t.chunks.size(); i++) { int n = t.chunks.get(i).s.size(); if (sc.isEmpty() || sc.get(sc.size() - 1)[1] != n) sc.add(new long[]{i + 1, n}); }
        put32(e, sc.size()); for (long[] r : sc) { put32(e, r[0]); put32(e, r[1]); put32(e, 1); }
        b = full("stsc", 0, e); o.write(b, 0, b.length);
        // stsz
        e = new ByteArrayOutputStream();
        put32(e, 0); put32(e, all.size()); for (Sample s : all) put32(e, s.size);
        b = full("stsz", 0, e); o.write(b, 0, b.length);
        // co64
        e = new ByteArrayOutputStream();
        put32(e, chunkOffsets.length); for (long c : chunkOffsets) put64(e, c);
        b = full("co64", 0, e); o.write(b, 0, b.length);
        return makeBox("stbl", o.toByteArray());
    }

    /** 递归复制盒子，把 stbl 换成新的、去掉 edts 以外不需要改的都照搬；同时改 tkhd / mdhd 的时长 */
    static byte[] rebuild(byte[] b, Box box, byte[] newStbl, long trackId, long mdhdDur, long tkhdDur) {
        if (box.type.equals("stbl")) return newStbl;
        byte[] me = slice(b, box);
        if (box.type.equals("tkhd")) {
            int v = me[box.hdr];
            w32(me, box.hdr + (v == 1 ? 20 : 12), trackId);
            if (v == 1) w64(me, box.hdr + 28, tkhdDur); else w32(me, box.hdr + 20, Math.min(0xFFFFFFFEL, tkhdDur));
            return me;
        }
        if (box.type.equals("mdhd")) {
            int v = me[box.hdr];
            if (v == 1) w64(me, box.hdr + 24, mdhdDur); else w32(me, box.hdr + 16, Math.min(0xFFFFFFFEL, mdhdDur));
            return me;
        }
        if (!CONTAINERS.contains(box.type) || box.type.equals("udta") || box.type.equals("edts")) return me;
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        for (Box c : children(b, box)) { byte[] x = rebuild(b, c, newStbl, trackId, mdhdDur, tkhdDur); o.write(x, 0, x.length); }
        return makeBox(box.type, o.toByteArray());
    }

    /**
     * 画面 + 声音（两个分片 MP4）合成一个普通 MP4（moov 在前、样本表完整，所有播放器都认，也能拖进度条）。返回写了多少帧画面、多少段声音。
     */
    public static int[] muxFlat(File videoFile, File audioFile, File outFile) throws IOException {
        Source V = load(videoFile), A = null;
        try (RandomAccessFile out = new RandomAccessFile(outFile, "rw")) {
            A = load(audioFile);
            out.setLength(0);
            Track vt = readTrack(V), at = readTrack(A);
            if (vt.chunks.isEmpty()) throw new IOException("画面文件里没有画面");
            if (at.chunks.isEmpty()) throw new IOException("声音文件里没有声音");
            for (Chunk c : vt.chunks) c.track = 1;
            for (Chunk c : at.chunks) c.track = 2;
            // 两边的块按时间交错排
            List<Chunk> order = new ArrayList<>();
            order.addAll(vt.chunks); order.addAll(at.chunks);
            order.sort((x, y) -> {
                double tx = (double) x.decode / (x.track == 1 ? vt.timescale : at.timescale), ty = (double) y.decode / (y.track == 1 ? vt.timescale : at.timescale);
                return tx != ty ? Double.compare(tx, ty) : Integer.compare(x.track, y.track);
            });
            // 每块在 mdat 里的相对位置
            java.util.Map<Chunk, Long> rel = new java.util.IdentityHashMap<>();
            long p = 0;
            for (Chunk c : order) { rel.put(c, p); for (Sample s : c.s) p += s.size; }
            long mdatLen = p;

            long vDur = 0, aDur = 0;
            int nv = 0, na = 0;
            for (Chunk c : vt.chunks) for (Sample s : c.s) { vDur += s.dur; nv++; }
            for (Chunk c : at.chunks) for (Sample s : c.s) { aDur += s.dur; na++; }
            long movieScale = V.info.movieScale > 0 ? V.info.movieScale : 1000;
            long vMovie = Math.round((double) vDur * movieScale / vt.timescale), aMovie = Math.round((double) aDur * movieScale / at.timescale);

            byte[] moov = null;
            long base = 0;
            for (int pass = 0; pass < 2; pass++) { // 第一遍算出 moov 多大，第二遍写真正的位置
                long[] vOff = new long[vt.chunks.size()], aOff = new long[at.chunks.size()];
                for (int i = 0; i < vOff.length; i++) vOff[i] = base + rel.get(vt.chunks.get(i));
                for (int i = 0; i < aOff.length; i++) aOff[i] = base + rel.get(at.chunks.get(i));
                byte[] vStsd = slice(vt.trak, find(vt.trak, root(vt.trak), "mdia", "minf", "stbl", "stsd"));
                byte[] aStsd = slice(at.trak, find(at.trak, root(at.trak), "mdia", "minf", "stbl", "stsd"));
                byte[] vTrak = rebuild(vt.trak, root(vt.trak).withType("trak"), stbl(vStsd, vt, vOff), 1, vDur, vMovie);
                byte[] aTrak = rebuild(at.trak, root(at.trak).withType("trak"), stbl(aStsd, at, aOff), 2, aDur, aMovie);
                Box r = root(V.moov);
                ByteArrayOutputStream mo = new ByteArrayOutputStream();
                for (Box c : children(V.moov, r)) {
                    if (c.type.equals("mvhd")) {
                        byte[] mv = slice(V.moov, c);
                        int v = mv[c.hdr];
                        long d = Math.max(vMovie, aMovie);
                        if (v == 1) w64(mv, c.hdr + 24, d); else w32(mv, c.hdr + 16, Math.min(0xFFFFFFFEL, d));
                        w32(mv, mv.length - 4, 3);
                        mo.write(mv, 0, mv.length);
                    } else if (c.type.equals("trak")) {
                        mo.write(vTrak, 0, vTrak.length);
                        mo.write(aTrak, 0, aTrak.length);
                    } else if (!c.type.equals("mvex")) {
                        byte[] x = slice(V.moov, c);
                        mo.write(x, 0, x.length);
                    }
                }
                moov = makeBox("moov", mo.toByteArray());
                base = (V.ftyp != null ? V.ftyp.length : 0) + moov.length + 16;
            }
            if (V.ftyp != null) out.write(V.ftyp);
            out.write(moov);
            byte[] mh = new byte[16];
            w32(mh, 0, 1);
            System.arraycopy("mdat".getBytes(StandardCharsets.ISO_8859_1), 0, mh, 4, 4);
            w64(mh, 8, mdatLen + 16);
            out.write(mh);
            byte[] copy = new byte[1024 * 1024];
            for (Chunk c : order) {
                for (Sample s : c.s) {
                    c.src.f.seek(s.off);
                    int left = s.size;
                    while (left > 0) {
                        int n = c.src.f.read(copy, 0, Math.min(left, copy.length));
                        if (n <= 0) throw new IOException("读取样本失败");
                        out.write(copy, 0, n);
                        left -= n;
                    }
                }
            }
            return new int[]{nv, na};
        } finally {
            try { V.f.close(); } catch (IOException ignored) { /* */ }
            if (A != null) try { A.f.close(); } catch (IOException ignored) { /* */ }
        }
    }
}
