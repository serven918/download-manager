package com.dm.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * 网页标题 → 文件名：去掉网站加在标题里的“短剧视频 在线观看 | 某某短剧”这类字。
 * 0. 有“|”的，它后面的都不要；
 * 1. 结尾用 - _ 隔开的一段里有屏蔽词，整段去掉（可以连着去几段）；
 * 2. 结尾一段很短、比前面短的，当成网站名去掉一次（“片名 - 某某网”；“LULU-068 - 再婚して…”这种后面长的不动）；
 * 3. 剩下的文字里再把屏蔽词本身删掉。
 * 屏蔽词可以在“浏览器设置 → 文件名过滤词”（播放器设置里也有）里改，空着就用默认的。
 */
public final class TitleClean {
    private TitleClean() { }

    public static final String DEFAULT = "短剧视频，在线观看，在线播放，免费观看，免费在线观看，高清在线观看，高清完整版，完整版在线观看，"
            + "全集在线观看，全集免费观看，免费播放，高清播放，在线看，免费看，官方网站，官网，黄果原创";

    private static volatile List<String> current = words(null);

    /** 设置里的屏蔽词（用逗号、顿号或换行隔开）；空的就用默认的 */
    public static List<String> words(String setting) {
        String s = setting == null || setting.trim().isEmpty() ? DEFAULT : setting;
        List<String> out = new ArrayList<>();
        for (String w : s.split("[,，、;；\\n]+")) { w = w.trim(); if (!w.isEmpty() && !out.contains(w)) out.add(w); }
        // 长的先删（“免费在线观看”要在“在线观看”之前）
        Collections.sort(out, (a, b) -> b.length() - a.length());
        return out;
    }

    public static void setWords(String setting) { current = words(setting); }

    public static List<String> current() { return current; }

    public static String clean(String title) { return clean(title, current); }

    private static final String[] SEPS = {" | ", "｜", "|", " - ", " – ", " — ", "_"};

    public static String clean(String title, List<String> junk) {
        if (title == null) return null;
        String s = title.replaceAll("\\s+", " ").trim();
        if (s.isEmpty()) return s;
        // 有“|”的：它后面的都不要（前面没字的话就留后面）
        int bar = -1;
        for (int i = 0; i < s.length(); i++) if (s.charAt(i) == '|' || s.charAt(i) == '｜') { bar = i; break; }
        if (bar > 0 && !s.substring(0, bar).trim().isEmpty()) s = s.substring(0, bar).trim();
        s = dropJunkTails(s, junk);
        // 结尾的网站名去掉一次
        int[] at = lastSep(s);
        if (at != null) {
            String tail = s.substring(at[0] + at[1]).trim();
            if (tail.length() <= 20 && tail.length() < at[0]) s = s.substring(0, at[0]).trim();
        }
        s = dropJunkTails(s, junk);
        String kept = s;
        // 屏蔽词删掉的地方当成分隔：“末世 第4集-短剧视频在线观看-黄果短剧”里，屏蔽词后面那段短的（网站名）也去掉
        for (String w : junk) s = replaceIgnoreCase(s, w);
        String[] parts = s.split(MARK, -1);
        StringBuilder out = new StringBuilder();
        for (String p : parts) {
            String t = trimSeps(p);
            if (t.isEmpty()) continue;
            if (out.length() == 0) { out.append(t); continue; }
            if (t.length() <= 20 && t.length() < out.length()) continue; // 后面短的一段：网站名
            out.append(' ').append(t);
        }
        s = trimSeps(out.toString());
        if (s.isEmpty()) s = kept.isEmpty() ? title.trim() : kept;
        return s;
    }

    private static String dropJunkTails(String s, List<String> junk) {
        for (int guard = 0; guard < 10; guard++) {
            int[] at = lastSep(s);
            if (at == null) break;
            String tail = s.substring(at[0] + at[1]).trim();
            if (!hasJunk(tail, junk)) break;
            s = s.substring(0, at[0]).trim();
        }
        return s;
    }

    private static boolean hasJunk(String part, List<String> junk) {
        String low = part.toLowerCase(Locale.ROOT);
        for (String w : junk) if (low.contains(w.toLowerCase(Locale.ROOT))) return true;
        return false;
    }

    /** 最后一个分隔符的位置和长度；在开头（前面不到 2 个字）的不算 */
    private static int[] lastSep(String s) {
        int best = -1, len = 0;
        for (String sep : SEPS) {
            int i = s.lastIndexOf(sep);
            if (i >= 2 && i > best) { best = i; len = sep.length(); }
        }
        return best < 0 ? null : new int[]{best, len};
    }

    private static final String MARK = "\u0001";

    private static String trimSeps(String s) {
        return s.replace(MARK, " ").replaceAll("\\s+", " ").replaceAll("^[\\s|｜\\-–—_·:：,，]+|[\\s|｜\\-–—_·:：,，]+$", "").trim();
    }

    private static String replaceIgnoreCase(String s, String w) {
        if (w.isEmpty()) return s;
        StringBuilder b = new StringBuilder();
        String low = s.toLowerCase(Locale.ROOT), lw = w.toLowerCase(Locale.ROOT);
        if (low.length() != s.length() || lw.length() != w.length()) { low = s; lw = w; } // 个别字母变小写后长度会变，就按原样比
        int from = 0;
        for (int i; (i = low.indexOf(lw, from)) >= 0; from = i + w.length()) b.append(s, from, i).append(MARK);
        return b.append(s.substring(from)).toString();
    }
}
