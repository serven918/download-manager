package com.dm.core;

import java.util.Collection;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 下载起名接着编号（和电脑 DM-player 的 player/renderer/nameseq.js 同样的规则）：
 * 名字填“小李”，先看已有的文件（全部 + 已隐藏）里有没有“小李”“小李5”“小李 - 5”这样的，
 * 有就从最大的号往后接（小李6 / 小李 - 6，写法跟着已有的走），没有就从 1 开始。
 */
public final class NameSeq {
    private NameSeq() { }

    /** 起名用的写法和第一个号 */
    public static final class Plan {
        public final String sep; // "" → 小李6；" - " → 小李 - 6
        public final int start;
        Plan(String sep, int start) { this.sep = sep; this.start = start; }
        public String name(String base, int k) { return base + sep + (start + k); }
    }

    private static String stem(String name) { return name == null ? "" : name.replaceAll("(?i)\\.[a-z0-9]{1,5}$", "").trim(); }

    public static Plan plan(String base, Collection<String> existing) {
        String b = base.trim();
        Pattern p = Pattern.compile("^" + Pattern.quote(b) + "(\\s*-\\s*)?(\\d{1,6})$", Pattern.CASE_INSENSITIVE);
        int max = 0;
        String sep = "";
        int maxDash = -1, maxPlain = -1;
        for (String n : existing) {
            String s = stem(n);
            if (s.equalsIgnoreCase(b)) { max = Math.max(max, 0); continue; }
            Matcher m = p.matcher(s);
            if (!m.matches()) continue;
            int v;
            try { v = Integer.parseInt(m.group(2)); } catch (NumberFormatException e) { continue; }
            if (m.group(1) != null) maxDash = Math.max(maxDash, v); else maxPlain = Math.max(maxPlain, v);
            max = Math.max(max, v);
        }
        // 写法跟着号最大的那种走
        if (maxDash >= 0 && maxDash >= maxPlain) sep = " - ";
        return new Plan(sep, max + 1);
    }

    /** 单个下载也一律带编号：第一个就是“小李1”，已经有的接着往后编；标题结尾本来就是集数（第3集、EP03、05）的，没重名就原样用，重名才接“ - 1” */
    public static String single(String base, Collection<String> existing) {
        String b = base.trim();
        if (b.matches("(?s).*(\\d|[集话話期回])\\s*$")) {
            boolean used = false;
            for (String n : existing) if (stem(n).equalsIgnoreCase(b)) { used = true; break; }
            if (!used) return b;
            Plan p = plan(b, existing);
            return !p.sep.isEmpty() || p.start > 1 ? p.name(b, 0) : b + " - " + p.start;
        }
        return plan(b, existing).name(b, 0);
    }
}
