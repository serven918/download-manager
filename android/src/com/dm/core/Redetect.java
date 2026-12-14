package com.dm.core;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * “清除重新检测”：不用重新播放，从这个网页加载过的视频地址里只挑出现在正在播放的那一个。
 * 怎么认：网页正在（或暂停前最后）下载哪个视频流的分片，就是在播哪个。
 * 每个视频流读出里面的分片地址，网页下载分片时就知道是哪个视频流的（segAt）；
 * 认不出分片的（例如分片伪装成图片、还没读完列表），退一步看同文件夹的 .ts / .m4s（dirAt）；
 * 都没有，就取最后加载的那一个。总列表（几种画质）跟着它的画质一起带上（列表里会合成一项）。
 */
public final class Redetect {
    private Redetect() { }

    /** 视频和音频分开两个流时，两个都在下载，差几秒以内都算 */
    public static final long WINDOW_MS = 3_000;

    /** 去掉 ? 和 # 后面的部分，用来比对地址 */
    public static String key(String url) { return url.replaceAll("[?#].*$", ""); }

    /** 地址的文件夹部分：https://a.com/v/1/index.m3u8?x=1 → https://a.com/v/1/ */
    public static String dir(String url) {
        String p = key(url);
        return p.substring(0, p.lastIndexOf('/') + 1);
    }

    static boolean playlist(String url) {
        return key(url).toLowerCase(Locale.ROOT).matches(".*\\.(m3u8?|mpd)$");
    }

    /**
     * @param urls     这个网页检测到过的地址（按检测到的先后）
     * @param lastSeen 地址 → 最后一次请求它的时间
     * @param segAt    视频流地址 → 最后一次下载它的分片的时间
     * @param dirAt    文件夹 → 最后一次下载这个文件夹里 .ts / .m4s 的时间
     * @param masterOf 画质列表地址（key）→ 它所在的总列表地址
     * @return 现在正在播放的地址（按检测到的先后），一个都没有就是空的
     */
    public static List<String> pick(List<String> urls, Map<String, Long> lastSeen, Map<String, Long> segAt,
                                    Map<String, Long> dirAt, Map<String, String> masterOf) {
        List<String> out = new ArrayList<>();
        if (urls.isEmpty()) return out;
        // 1. 分片认得出是哪个视频流的
        Set<String> chosen = within(urls, segAt, null);
        // 2. 同文件夹的分片（直接的 mp4 这类文件本身就是一边播一边下载，也算）
        if (chosen.isEmpty()) {
            long[] act = new long[urls.size()];
            for (int i = 0; i < urls.size(); i++) {
                String u = urls.get(i);
                Long d = playlist(u) ? dirAt.get(dir(u)) : lastSeen.get(u);
                act[i] = d == null ? 0 : d;
            }
            chosen = best(urls, act, WINDOW_MS);
        }
        // 3. 都没有：最后加载的那一个
        if (chosen.isEmpty()) chosen = within(urls, lastSeen, 0L);
        // 总列表跟着它的画质
        Set<String> withMaster = new HashSet<>(chosen);
        for (String c : chosen) { String m = masterOf.get(key(c)); if (m != null) withMaster.add(m); }
        for (String u : urls) if (withMaster.contains(u)) out.add(u);
        return out;
    }

    private static Set<String> within(List<String> urls, Map<String, Long> times, Long window) {
        long[] act = new long[urls.size()];
        for (int i = 0; i < urls.size(); i++) { Long t = times.get(urls.get(i)); act[i] = t == null ? 0 : t; }
        return best(urls, act, window == null ? WINDOW_MS : window);
    }

    private static Set<String> best(List<String> urls, long[] act, long window) {
        long max = 0;
        for (long a : act) if (a > max) max = a;
        Set<String> s = new HashSet<>();
        if (max == 0) return s;
        for (int i = 0; i < urls.size(); i++) {
            if (act[i] <= 0) continue;
            if (window == 0 ? act[i] == max : act[i] >= max - window) s.add(urls.get(i));
        }
        // 一样新的好几个：只留最后检测到的那一个
        if (window == 0 && s.size() > 1) {
            String last = null;
            for (String u : urls) if (s.contains(u)) last = u;
            s.clear();
            s.add(last);
        }
        return s;
    }
}
