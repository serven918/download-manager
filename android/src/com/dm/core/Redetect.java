package com.dm.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * “清除重新检测”：不用重新播放，从这个网页加载过的视频地址里挑出现在正在播放的。
 * 每个地址记着最后一次请求它的时间；视频流（m3u8）还看同一个文件夹里分片（.ts / .m4s）最后一次下载的时间，
 * 正在播放（或刚暂停）的那个最近，取最近的那个和它前后 10 秒内还在加载的。
 */
public final class Redetect {
    private Redetect() { }

    public static final long WINDOW_MS = 10_000;

    /** 地址的文件夹部分：https://a.com/v/1/index.m3u8?x=1 → https://a.com/v/1/ */
    public static String dir(String url) {
        String p = url.replaceAll("[?#].*$", "");
        return p.substring(0, p.lastIndexOf('/') + 1);
    }

    static boolean playlist(String url) {
        return url.replaceAll("[?#].*$", "").toLowerCase(Locale.ROOT).matches(".*\\.(m3u8?|mpd)$");
    }

    /**
     * @param urls     这个网页检测到过的地址（按检测到的先后）
     * @param lastSeen 地址 → 最后一次请求它的时间
     * @param segAt    文件夹 → 最后一次下载这个文件夹里分片的时间
     * @return 现在正在播放的地址（按检测到的先后），一个都没有就是空的
     */
    public static List<String> pick(List<String> urls, Map<String, Long> lastSeen, Map<String, Long> segAt) {
        long max = 0;
        long[] act = new long[urls.size()];
        for (int i = 0; i < urls.size(); i++) {
            String u = urls.get(i);
            Long a = lastSeen.get(u);
            long t = a == null ? 0 : a;
            if (playlist(u)) { Long s = segAt.get(dir(u)); if (s != null && s > t) t = s; }
            act[i] = t;
            if (t > max) max = t;
        }
        List<String> out = new ArrayList<>();
        if (max == 0) return out;
        for (int i = 0; i < urls.size(); i++) if (act[i] > 0 && act[i] >= max - WINDOW_MS) out.add(urls.get(i));
        return out;
    }
}
