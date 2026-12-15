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

    private static final String CN = "零一二三四五六七八九";

    /** 中文数字：十二 → 12，二十三 → 23，一百零五 → 105 */
    static int cnNum(String t) {
        int n = 0, cur = 0;
        for (char c : t.toCharArray()) {
            int d = c == '两' ? 2 : CN.indexOf(c);
            if (d >= 0) cur = d;
            else if (c == '十') { n += (cur == 0 ? 1 : cur) * 10; cur = 0; }
            else if (c == '百') { n += (cur == 0 ? 1 : cur) * 100; cur = 0; }
        }
        return n + cur;
    }

    /** 文件名结尾的集数：“蜜桃臀 -2.ts” → 2，“末世 第十集” → 10；没有返回 Long.MAX_VALUE（排在后面） */
    public static long episode(String name) {
        String s = name == null ? "" : name.replaceAll("(?i)\\.[a-z0-9]{1,5}$", "").trim();
        for (int i = 0; i < 2; i++) s = QUALITY.matcher(s).replaceAll("").trim();
        java.util.regex.Matcher m = EPISODE.matcher(s);
        if (!m.find()) return Long.MAX_VALUE;
        String part = m.group();
        java.util.regex.Matcher d = Pattern.compile("\\d+").matcher(part);
        if (d.find()) { try { return Long.parseLong(d.group()); } catch (NumberFormatException e) { return Long.MAX_VALUE; } }
        java.util.regex.Matcher c = Pattern.compile("第\\s*([零一二两三四五六七八九十百]+)").matcher(part);
        return c.find() ? cnNum(c.group(1)) : Long.MAX_VALUE;
    }

    /**
     * 整组改名：“《西游记》1.ts”这一组从“《西游记》”改成“西游记” → “西游记-第1集.ts”（集数、扩展名不变）。
     * 组名和集数之间的“ - ”“-”“_”空格去掉，集数统一写成“-第N集”：“小李 - 1.mp4”“小李第1集.mp4” → “小李-第1集.mp4”（组名不变也照样整理）。
     * 文件名开头不是旧组名的（大小写不同也算是），原样返回 null。
     */
    public static String renameInGroup(String fileName, String oldKey, String newKey) {
        if (fileName == null || oldKey == null || newKey == null || oldKey.isEmpty()) return null;
        if (!fileName.toLowerCase(Locale.ROOT).startsWith(oldKey.toLowerCase(Locale.ROOT))) return null;
        String rest = fileName.substring(oldKey.length());
        rest = rest.replaceFirst("^[\\s\\-_—–·~]+(?=[0-9０-９第零一二两三四五六七八九十百])", "");
        // 光是数字的集数写成“第N集”：小李1 → 小李第1集（本来就是“第3集”这样的不动）
        java.util.regex.Matcher d = Pattern.compile("^(\\d{1,6})(?![\\d集话話期回])").matcher(rest);
        if (d.find()) rest = "第" + Integer.parseInt(d.group(1)) + "集" + rest.substring(d.end());
        String nk = Util.sanitize(newKey.trim());
        // 组名和集数之间用“-”连起来：小李-第1集（组名自己已经以“-”“_”结尾的就不再加）
        if (rest.startsWith("第") && !nk.matches("(?s).*[\\-_—–·~]$")) rest = "-" + rest;
        return nk + rest;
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
        // 组里按集数排（1、2、3、4），不管加进来的先后；认不出集数的放后面，保持原来的先后（排序是稳定的）
        for (Group g : out) if (!g.key.isEmpty()) g.items.sort((x, y) -> Long.compare(episode(names.get(x)), episode(names.get(y))));
        return out;
    }
}
