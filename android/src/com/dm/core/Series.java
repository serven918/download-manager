package com.dm.core;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 播放列表按名字归组：“末世1、末世2、末世3”收成一个“末世”。
 * 去掉文件名结尾的集数（1、第2集、EP03、(4)、- 05），剩下的一样就是同一组。和电脑 DM-player 的 player/renderer/series.js 同样的规则。
 */
public final class Series {
    private Series() { }

    private static final Pattern QUALITY = Pattern.compile("[\\s._\\-—–·\\[(（【]*(?:2160p|1080p|720p|480p|360p|4k|hd|fhd|uhd|高清|超清|蓝光|标清|国语|粤语|中字|字幕版?)[\\])）】]?$", Pattern.CASE_INSENSITIVE);
    private static final Pattern EPISODE = Pattern.compile("[\\s._\\-—–·]*(?:第\\s*[0-9零一二三四五六七八九十百]+\\s*[集话話期回部季]|(?:ep|e|episode|part|pt|p|vol)\\.?\\s*\\d{1,4}|[(（\\[【]\\s*\\d{1,4}\\s*[)）\\]】]|\\d{1,4})(?:\\s*(?:完结|大结局|终|end))?$", Pattern.CASE_INSENSITIVE);

    /** 组名；文件名里没有集数（或者去掉集数后什么都不剩）就返回 "" */
    public static String key(String name) {
        String s = name == null ? "" : name.replaceAll("(?i)\\.[a-z0-9]{1,5}$", "").trim();
        for (int i = 0; i < 2; i++) s = QUALITY.matcher(s).replaceAll("").trim();
        String t = EPISODE.matcher(s).replaceAll("").replaceAll("[\\s._\\-—–·]+$", "").trim();
        return !t.isEmpty() && !t.equals(s) ? t : "";
    }

    public static final class Group {
        public final String key;                        // "" = 单独一项（不归组）
        public final List<Integer> items = new ArrayList<>();
        Group(String key) { this.key = key; }
    }

    /** 分组：只有 2 个以上同名的才算一组，顺序按第一次出现的位置 */
    public static List<Group> group(List<String> names) {
        List<String> keys = new ArrayList<>();
        Map<String, Integer> count = new HashMap<>();
        for (String n : names) {
            String k = key(n);
            keys.add(k);
            if (!k.isEmpty()) count.merge(k.toLowerCase(Locale.ROOT), 1, Integer::sum);
        }
        List<Group> out = new ArrayList<>();
        Map<String, Group> at = new HashMap<>();
        for (int i = 0; i < keys.size(); i++) {
            String k = keys.get(i), l = k.toLowerCase(Locale.ROOT);
            if (k.isEmpty() || count.get(l) < 2) { Group g = new Group(""); g.items.add(i); out.add(g); continue; }
            Group g = at.get(l);
            if (g == null) { g = new Group(k); at.put(l, g); out.add(g); }
            g.items.add(i);
        }
        return out;
    }
}
