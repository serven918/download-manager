package com.dm.core;

import java.util.Collection;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 下载起名接着编号（和电脑 DM-player 的 player/renderer/nameseq.js 同样的规则）：
 * 名字填“小李”，下载成“小李-第1集、小李-第2集…”。先看已有的文件（全部 + 已隐藏）里有没有
 * “小李5”“小李 - 5”“小李第5集”“小李-第5集”这样的，有就从最大的号往后接（小李-第6集），没有就从第1集开始。
 */
public final class NameSeq {
    private NameSeq() { }

    /** 起名用的第一个号 */
    public static final class Plan {
        public final int start;
        Plan(int start) { this.start = start; }
        public String name(String base, int k) {
            // 名字和集数之间用“-”连起来：小李-第1集（名字自己已经以“-”“_”结尾的就不再加）
            String t = base.trim();
            return t + (t.matches("(?s).*[\\-_—–·~]$") ? "" : "-") + "第" + (start + k) + "集";
        }
        /** 选了“无”（不要“第N集”）的批量下载：小李1、小李2…（好几个不能同名，只接数字） */
        public String plain(String base, int k) { return base.trim() + (start + k); }
    }

    private static String stem(String name) { return name == null ? "" : name.replaceAll("(?i)\\.[a-z0-9]{1,5}$", "").trim(); }

    /** 已有文件里最大的号：[0] 所有写法里最大的，[1] 只算“小李5 / 小李 - 5”这种 */
    private static int[] scan(String b, Collection<String> existing) {
        Pattern p = Pattern.compile("^" + Pattern.quote(b) + "(?:\\s*-?\\s*(\\d{1,6})|\\s*-?\\s*第\\s*(\\d{1,6}|[零一二两三四五六七八九十百]+)\\s*集)$", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
        int max = 0, plain = 0;
        for (String n : existing) {
            Matcher m = p.matcher(stem(n));
            if (!m.matches()) continue;
            int v;
            try { v = m.group(1) != null ? Integer.parseInt(m.group(1)) : m.group(2).matches("\\d+") ? Integer.parseInt(m.group(2)) : Series.cnNum(m.group(2)); } catch (NumberFormatException e) { continue; }
            max = Math.max(max, v);
            if (m.group(1) != null) plain = Math.max(plain, v);
        }
        return new int[]{max, plain};
    }

    public static Plan plan(String base, Collection<String> existing) {
        return new Plan(scan(base.trim(), existing)[0] + 1);
    }

    /** 单个下载也一律带集数：第一个就是“小李-第1集”，已经有的接着往后编；标题结尾本来就是集数（第3集、EP03、05）的，没重名就原样用，重名才接“ - 1” */
    /** 已经有的集数（小李5、小李 - 5、小李第5集、小李-第五集 都算第 5 集） */
    private static java.util.Set<Integer> usedEps(String b, Collection<String> existing) {
        Pattern p = Pattern.compile("^" + Pattern.quote(b) + "(?:\\s*-?\\s*(\\d{1,6})|\\s*-?\\s*第\\s*(\\d{1,6}|[零一二两三四五六七八九十百]+)\\s*集)$", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
        java.util.Set<Integer> set = new java.util.HashSet<>();
        for (String n : existing) {
            Matcher m = p.matcher(stem(n));
            if (!m.matches()) continue;
            try { set.add(m.group(1) != null ? Integer.parseInt(m.group(1)) : m.group(2).matches("\\d+") ? Integer.parseInt(m.group(2)) : Series.cnNum(m.group(2))); } catch (NumberFormatException ignored) { }
        }
        return set;
    }

    /**
     * 全集下载：列表里第 i 个就是第 i 集（从 1 开始）。这一集已经下过了（全部 + 已隐藏里有“小李-第3集”“小李第3集”“小李3”这样的）就跳过：
     * 返回每一集的名字，跳过的是 null。none：名字后面选了“无”，就是“小李3”。
     */
    public static String[] series(String base, int count, Collection<String> existing, boolean none) {
        String b = base.trim();
        java.util.Set<Integer> have = usedEps(b, existing);
        String[] out = new String[count];
        for (int k = 1; k <= count; k++) {
            String name = none ? b + k : b + (b.matches("(?s).*[\\-_—–·~]$") ? "" : "-") + "第" + k + "集";
            out[k - 1] = have.contains(k) ? null : name;
        }
        return out;
    }

    public static String single(String base, Collection<String> existing) {
        String b = base.trim();
        // 标题本来就带“第N集”（小李第6集）：名字和集数之间加“-”（小李-第6集）；这一集已经有了，就接着往后编（小李-第7集）
        Matcher ep = Pattern.compile("^(.+?)[\\s\\-_—–·~]*第\\s*(\\d{1,6}|[零一二两三四五六七八九十百]+)\\s*集$").matcher(b);
        if (ep.matches() && !ep.group(1).trim().isEmpty()) {
            String nb = ep.group(1).trim();
            int n = ep.group(2).matches("\\d+") ? Integer.parseInt(ep.group(2)) : Series.cnNum(ep.group(2));
            if (!usedEps(nb, existing).contains(n)) return nb + "-第" + n + "集";
            return plan(nb, existing).name(nb, 0);
        }
        if (b.matches("(?s).*(\\d|[集话話期回])\\s*$")) {
            boolean used = false;
            for (String n : existing) if (stem(n).equalsIgnoreCase(b)) { used = true; break; }
            if (!used) return b;
            return b + " - " + (scan(b, existing)[1] + 1);
        }
        return plan(b, existing).name(b, 0);
    }
}
