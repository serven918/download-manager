package com.dm.core;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * 广告拦截扩展的拦截规则（例如 AdGuard 的 declarativeNetRequest 规则）。
 * 安卓的网页组件不能运行 Chrome 扩展，这里只把扩展里的拦截规则文件读出来，由 DM 浏览器按规则拦截请求。
 * 导入后规则存在 DM 自己的数据目录里，只在本机使用。
 */
public final class ExtRules {
    /** 一个导入的扩展 */
    public static final class Set {
        public String id, name, version;
        public int count;
        public boolean enabled = true;
        final Map<String, List<Rule>> byDomain = new HashMap<>();
        final Map<String, List<Rule>> byToken = new HashMap<>(); // 网址里的关键词 → 规则
        final List<Rule> generic = new ArrayList<>(); // 找不到关键词的规则（每次都要检查）
    }

    static final class Rule {
        String type; // block / allow / allowAllRequests / upgradeScheme
        int prio = 1;
        String urlFilter, regexFilter, lit, domain, token;
        boolean caseSensitive;
        List<String> requestDomains, excludedRequestDomains, initiatorDomains, excludedInitiatorDomains, resourceTypes, excludedResourceTypes, methods;
        String domainType;
        Pattern re;
        boolean bad;

        Pattern re() {
            if (re == null && !bad) {
                try {
                    if (regexFilter != null) re = Pattern.compile(regexFilter, caseSensitive ? 0 : Pattern.CASE_INSENSITIVE);
                    else if (urlFilter != null) re = Pattern.compile(filterToRegex(urlFilter), caseSensitive ? 0 : Pattern.CASE_INSENSITIVE);
                } catch (Exception e) { bad = true; }
            }
            return re;
        }
    }

    private static final List<Set> sets = new ArrayList<>();
    private static File base;

    private ExtRules() { }

    // ---------------- 规则写法 → 正则 ----------------
    public static String filterToRegex(String f) {
        String s = f;
        StringBuilder b = new StringBuilder();
        String end = "";
        if (s.startsWith("||")) { b.append("^[a-z][a-z0-9+.-]*://(?:[^/?#]*\\.)?"); s = s.substring(2); }
        else if (s.startsWith("|")) { b.append('^'); s = s.substring(1); }
        if (s.endsWith("|")) { end = "$"; s = s.substring(0, s.length() - 1); }
        for (char ch : s.toCharArray()) {
            if (ch == '*') b.append(".*");
            else if (ch == '^') b.append("(?:[^a-zA-Z0-9_.%-]|$)");
            else if ("\\.+?$^{}()|[]/".indexOf(ch) >= 0) b.append('\\').append(ch);
            else b.append(ch);
        }
        return b.append(end).toString();
    }

    @SuppressWarnings("unchecked")
    private static List<String> strs(Map<String, Object> m, String k) {
        Object v = m.get(k);
        if (!(v instanceof List)) return null;
        List<String> out = new ArrayList<>();
        for (Object o : (List<Object>) v) if (o != null) out.add(o.toString().toLowerCase(Locale.ROOT));
        return out;
    }

    @SuppressWarnings("unchecked")
    static Rule compile(Map<String, Object> rule) {
        Object a = rule.get("action"), c = rule.get("condition");
        if (!(a instanceof Map) || !(c instanceof Map)) return null;
        Map<String, Object> am = (Map<String, Object>) a, cm = (Map<String, Object>) c;
        String type = Json.str(am, "type", "");
        if (!type.equals("block") && !type.equals("allow") && !type.equals("allowAllRequests") && !type.equals("upgradeScheme")) return null;
        Rule r = new Rule();
        r.type = type;
        r.prio = (int) Json.num(rule, "priority", 1);
        r.urlFilter = cm.get("urlFilter") instanceof String ? (String) cm.get("urlFilter") : null;
        r.regexFilter = cm.get("regexFilter") instanceof String ? (String) cm.get("regexFilter") : null;
        r.caseSensitive = Json.bool(cm, "isUrlFilterCaseSensitive", false);
        r.requestDomains = strs(cm, "requestDomains");
        r.excludedRequestDomains = strs(cm, "excludedRequestDomains");
        r.initiatorDomains = strs(cm, "initiatorDomains");
        if (r.initiatorDomains == null) r.initiatorDomains = strs(cm, "domains");
        r.excludedInitiatorDomains = strs(cm, "excludedInitiatorDomains");
        if (r.excludedInitiatorDomains == null) r.excludedInitiatorDomains = strs(cm, "excludedDomains");
        r.resourceTypes = strs(cm, "resourceTypes");
        r.excludedResourceTypes = strs(cm, "excludedResourceTypes");
        r.methods = strs(cm, "requestMethods");
        r.domainType = cm.get("domainType") instanceof String ? (String) cm.get("domainType") : null;
        if (r.urlFilter != null) {
            // 先用里面最长的一段普通文字快速筛一下
            String lit = "";
            for (String p : r.urlFilter.replaceFirst("^\\|\\|?", "").split("[*^|]")) if (p.length() > lit.length()) lit = p;
            if (lit.length() >= 3) r.lit = r.caseSensitive ? lit : lit.toLowerCase(Locale.ROOT);
            java.util.regex.Matcher dm = Pattern.compile("^\\|\\|([a-zA-Z0-9.-]+)(?:\\^|/|$)").matcher(r.urlFilter);
            if (dm.find()) r.domain = dm.group(1).toLowerCase(Locale.ROOT);
            r.token = token(r.urlFilter);
        }
        return r;
    }

    static void add(Set s, Rule r) {
        s.count++;
        List<String> keys = null;
        if (r.domain != null) { keys = new ArrayList<>(); keys.add(r.domain); }
        else if (r.urlFilter == null && r.regexFilter == null && r.requestDomains != null && !r.requestDomains.isEmpty()) keys = r.requestDomains;
        if (keys == null) {
            if (r.token != null) {
                List<Rule> l = s.byToken.get(r.token);
                if (l == null) { l = new ArrayList<>(); s.byToken.put(r.token, l); }
                l.add(r);
            } else s.generic.add(r);
            return;
        }
        for (String k : keys) {
            List<Rule> l = s.byDomain.get(k);
            if (l == null) { l = new ArrayList<>(); s.byDomain.put(k, l); }
            l.add(r);
        }
    }

    // ---------------- 判断请求 ----------------
    private static boolean hostIn(String host, List<String> list) {
        if (host == null || host.isEmpty() || list == null) return false;
        for (String d : list) if (host.equals(d) || host.endsWith("." + d)) return true;
        return false;
    }

    private static String reg(String h) {
        String[] p = h.split("\\.");
        return p.length <= 2 ? h : p[p.length - 2] + "." + p[p.length - 1];
    }

    /** type 为 null 表示不知道请求的类型（安卓网页组件不告诉我们），按“除了网页本身都可能”处理 */
    static boolean hits(Rule r, String url, String lower, String host, String init, String type) {
        if (r.lit != null && !(r.caseSensitive ? url : lower).contains(r.lit)) return false;
        if (r.urlFilter != null || r.regexFilter != null) {
            Pattern p = r.re();
            if (p == null || !p.matcher(url).find()) return false;
        }
        if (r.requestDomains != null && !hostIn(host, r.requestDomains)) return false;
        if (r.excludedRequestDomains != null && hostIn(host, r.excludedRequestDomains)) return false;
        if (r.initiatorDomains != null && !hostIn(init, r.initiatorDomains)) return false;
        if (r.excludedInitiatorDomains != null && hostIn(init, r.excludedInitiatorDomains)) return false;
        if (type != null) {
            if (r.resourceTypes != null) { if (!r.resourceTypes.contains(type)) return false; }
            else if (type.equals("main_frame") && !r.type.equals("allowAllRequests")) return false;
            if (r.excludedResourceTypes != null && r.excludedResourceTypes.contains(type)) return false;
        } else if (r.resourceTypes != null) {
            boolean any = false;
            for (String t : r.resourceTypes) if (!t.equals("main_frame")) any = true;
            if (!any) return false;
        }
        if (r.domainType != null && init != null && !init.isEmpty()) {
            boolean third = !reg(init).equals(reg(host));
            if (r.domainType.equals("thirdParty") != third) return false;
        }
        if (r.methods != null && !r.methods.contains("get")) return false;
        return true;
    }

    /**
     * 规则里一个“完整的词”（两边都是分隔符，不是开头结尾可能被截断的半截），网址里有这个词才可能匹配。
     * 例如 /adpath123/ → adpath123。挑最长的。
     */
    static String token(String f) {
        String t = f.toLowerCase(Locale.ROOT);
        boolean dom = t.startsWith("||");
        if (dom) t = t.substring(2);
        else if (t.startsWith("|")) t = t.substring(1);
        String best = null;
        int n = t.length();
        for (int i = 0; i < n; ) {
            if (!isW(t.charAt(i))) { i++; continue; }
            int j = i;
            while (j < n && isW(t.charAt(j))) j++;
            boolean leftOk = i > 0 ? t.charAt(i - 1) != '*' : (dom || f.startsWith("|"));
            boolean rightOk = j < n ? t.charAt(j) != '*' : f.endsWith("|");
            if (leftOk && rightOk && j - i >= 3 && (best == null || j - i > best.length())) best = t.substring(i, j);
            i = j;
        }
        return best;
    }

    private static boolean isW(char c) { return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '%'; }

    /** 网址里的词 */
    static List<String> words(String lower) {
        List<String> out = new ArrayList<>();
        int n = lower.length();
        for (int i = 0; i < n; ) {
            if (!isW(lower.charAt(i))) { i++; continue; }
            int j = i;
            while (j < n && isW(lower.charAt(j))) j++;
            if (j - i >= 3) out.add(lower.substring(i, j));
            i = j;
        }
        return out;
    }

    private static void candidates(Set s, String host, String lowerUrl, List<Rule> out) {
        if (lowerUrl != null && !s.byToken.isEmpty()) {
            for (String w : words(lowerUrl)) { List<Rule> l = s.byToken.get(w); if (l != null) out.addAll(l); }
        }
        String[] parts = host.split("\\.");
        for (int i = 0; i < parts.length - 1; i++) {
            StringBuilder b = new StringBuilder();
            for (int k = i; k < parts.length; k++) { if (b.length() > 0) b.append('.'); b.append(parts[k]); }
            List<Rule> l = s.byDomain.get(b.toString());
            if (l != null) out.addAll(l);
        }
        out.addAll(s.generic);
    }

    /** 要拦截这个请求吗？pageUrl：发起请求的网页；type：Chrome 的请求类型（script、image…），不知道就传 null */
    public static boolean shouldBlock(String url, String pageUrl, String type) {
        List<Set> on = new ArrayList<>();
        synchronized (sets) { for (Set s : sets) if (s.enabled) on.add(s); }
        if (on.isEmpty()) return false;
        String host, init = "";
        try { host = new java.net.URL(url).getHost().toLowerCase(Locale.ROOT); } catch (Exception e) { return false; }
        try { if (pageUrl != null) init = new java.net.URL(pageUrl).getHost().toLowerCase(Locale.ROOT); } catch (Exception ignored) { }
        String lower = url.toLowerCase(Locale.ROOT), pageLower = pageUrl == null ? "" : pageUrl.toLowerCase(Locale.ROOT);
        int bestPrio = -1;
        String best = null;
        List<Rule> cand = new ArrayList<>();
        for (Set s : on) {
            if (pageUrl != null && !init.isEmpty()) {
                cand.clear();
                candidates(s, init, pageLower, cand);
                for (Rule r : cand) if (r.type.equals("allowAllRequests") && hits(r, pageUrl, pageLower, init, init, "main_frame") && r.prio >= bestPrio) { bestPrio = r.prio; best = "allow"; }
            }
            cand.clear();
            candidates(s, host, lower, cand);
            for (Rule r : cand) {
                if (r.type.equals("allowAllRequests") || r.type.equals("upgradeScheme")) continue;
                if (!hits(r, url, lower, host, init, type)) continue;
                if (r.prio > bestPrio || (r.prio == bestPrio && r.type.equals("allow"))) { bestPrio = r.prio; best = r.type; }
            }
        }
        return "block".equals(best);
    }

    /** 按地址和请求头猜请求类型（安卓网页组件不提供类型） */
    public static String guessType(String url, String accept, boolean mainFrame) {
        if (mainFrame) return "main_frame";
        String p = url.replaceAll("[?#].*$", "").toLowerCase(Locale.ROOT);
        if (p.matches(".*\\.m?js$")) return "script";
        if (p.endsWith(".css")) return "stylesheet";
        if (p.matches(".*\\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)$")) return "image";
        if (p.matches(".*\\.(woff2?|ttf|otf|eot)$")) return "font";
        if (p.matches(".*\\.(mp4|webm|m3u8|ts|m4s|mp3|m4a|aac|ogg|flv)$")) return "media";
        String a = accept == null ? "" : accept.toLowerCase(Locale.ROOT);
        if (a.startsWith("text/html")) return "sub_frame";
        if (a.startsWith("image/")) return "image";
        if (a.startsWith("text/css")) return "stylesheet";
        return null;
    }

    // ---------------- 导入 ----------------
    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        for (int n; (n = in.read(buf)) > 0; ) o.write(buf, 0, n);
        return o.toByteArray();
    }

    /** .crx 去掉文件头就是 zip */
    static byte[] crxToZip(byte[] b) {
        if (b.length > 16 && b[0] == 'C' && b[1] == 'r' && b[2] == '2' && b[3] == '4') {
            int ver = le(b, 4);
            int off = ver == 3 ? 12 + le(b, 8) : 16 + le(b, 8) + le(b, 12);
            byte[] z = new byte[b.length - off];
            System.arraycopy(b, off, z, 0, z.length);
            return z;
        }
        return b;
    }

    private static int le(byte[] b, int i) { return (b[i] & 0xff) | (b[i + 1] & 0xff) << 8 | (b[i + 2] & 0xff) << 16 | (b[i + 3] & 0xff) << 24; }

    @SuppressWarnings("unchecked")
    private static String msg(Map<String, byte[]> files, String root, Map<String, Object> man, String s) {
        if (s == null || !s.startsWith("__MSG_")) return s;
        String key = s.replaceAll("^__MSG_|__$", "");
        String dl = Json.str(man, "default_locale", "en");
        for (String loc : new String[]{"zh_CN", "zh", dl, "en"}) {
            byte[] mb = files.get(root + "_locales/" + loc + "/messages.json");
            if (mb == null) continue;
            try {
                Map<String, Object> mm = (Map<String, Object>) Json.parse(new String(mb, StandardCharsets.UTF_8).replace("\uFEFF", ""));
                for (Map.Entry<String, Object> e : mm.entrySet()) {
                    if (e.getKey().equalsIgnoreCase(key) && e.getValue() instanceof Map) return Json.str((Map<String, Object>) e.getValue(), "message", s);
                }
            } catch (Exception ignored) { }
        }
        return s;
    }

    /** 导入一个 .crx / .zip 扩展里的拦截规则，返回导入的扩展；没有拦截规则时抛出说明 */
    @SuppressWarnings("unchecked")
    public static Set importFile(File f) throws Exception {
        byte[] raw;
        try (InputStream in = new FileInputStream(f)) { raw = readAll(in); }
        Map<String, byte[]> files = new HashMap<>();
        try (ZipInputStream z = new ZipInputStream(new ByteArrayInputStream(crxToZip(raw)))) {
            for (ZipEntry e; (e = z.getNextEntry()) != null; ) {
                if (e.isDirectory()) continue;
                String n = e.getName().replace('\\', '/');
                if (n.endsWith("manifest.json") || n.endsWith("messages.json") || n.endsWith(".json")) files.put(n, readAll(z));
            }
        }
        String manPath = null;
        for (String n : files.keySet()) if (n.endsWith("manifest.json") && (manPath == null || n.length() < manPath.length())) manPath = n;
        if (manPath == null) throw new IOException("这个文件里没有 manifest.json，不是 Chrome 扩展");
        String root = manPath.substring(0, manPath.length() - "manifest.json".length());
        Map<String, Object> man = (Map<String, Object>) Json.parse(new String(files.get(manPath), StandardCharsets.UTF_8).replace("\uFEFF", ""));
        String name = msg(files, root, man, Json.str(man, "name", "扩展"));
        String version = Json.str(man, "version", "");
        Object dnr = man.get("declarative_net_request");
        List<Object> res = dnr instanceof Map && ((Map<String, Object>) dnr).get("rule_resources") instanceof List ? (List<Object>) ((Map<String, Object>) dnr).get("rule_resources") : new ArrayList<>();
        List<byte[]> ruleFiles = new ArrayList<>();
        for (Object o : res) {
            if (!(o instanceof Map)) continue;
            Map<String, Object> rm = (Map<String, Object>) o;
            if (!Json.bool(rm, "enabled", false)) continue;
            byte[] b = files.get(root + Json.str(rm, "path", "").replaceFirst("^/+", ""));
            if (b != null) ruleFiles.add(b);
        }
        if (ruleFiles.isEmpty()) throw new IOException("“" + name + "”里没有拦截规则（DM 浏览器只能用广告拦截类扩展的拦截规则，例如 AdGuard）");
        // 存起来：每个扩展一个文件夹
        String id = hex(MessageDigest.getInstance("SHA-256").digest(name.getBytes(StandardCharsets.UTF_8))).substring(0, 16);
        File dir = new File(base, id);
        deleteDir(dir);
        dir.mkdirs();
        for (int i = 0; i < ruleFiles.size(); i++) try (FileOutputStream o = new FileOutputStream(new File(dir, "rules" + i + ".json"))) { o.write(ruleFiles.get(i)); }
        Map<String, Object> meta = new LinkedHashMap<>();
        meta.put("name", name);
        meta.put("version", version);
        meta.put("enabled", true);
        try (FileOutputStream o = new FileOutputStream(new File(dir, "meta.json"))) { o.write(Json.write(meta).getBytes(StandardCharsets.UTF_8)); }
        Set s = loadOne(dir);
        if (s == null || s.count == 0) { deleteDir(dir); throw new IOException("“" + name + "”的拦截规则读不出来"); }
        synchronized (sets) {
            for (int i = sets.size() - 1; i >= 0; i--) if (sets.get(i).id.equals(id)) sets.remove(i);
            sets.add(s);
        }
        DmLog.w("导入扩展拦截规则：" + name + " v" + version + "，" + s.count + " 条");
        return s;
    }

    @SuppressWarnings("unchecked")
    private static Set loadOne(File dir) {
        try {
            Map<String, Object> meta;
            try (InputStream in = new FileInputStream(new File(dir, "meta.json"))) { meta = (Map<String, Object>) Json.parse(new String(readAll(in), StandardCharsets.UTF_8)); }
            Set s = new Set();
            s.id = dir.getName();
            s.name = Json.str(meta, "name", "扩展");
            s.version = Json.str(meta, "version", "");
            s.enabled = Json.bool(meta, "enabled", true);
            for (int i = 0; ; i++) {
                File rf = new File(dir, "rules" + i + ".json");
                if (!rf.exists()) break;
                Object arr;
                try (InputStream in = new FileInputStream(rf)) { arr = Json.parse(new String(readAll(in), StandardCharsets.UTF_8).replace("\uFEFF", "")); }
                if (!(arr instanceof List)) continue;
                for (Object o : (List<Object>) arr) {
                    if (!(o instanceof Map)) continue;
                    Rule r = compile((Map<String, Object>) o);
                    if (r != null) add(s, r);
                }
            }
            return s;
        } catch (Exception e) {
            DmLog.e("读取扩展拦截规则失败 " + dir.getName(), e);
            return null;
        }
    }

    /** 打开软件时读出已导入的规则（在后台线程调用） */
    public static void init(File dir) {
        base = dir;
        dir.mkdirs();
        List<Set> out = new ArrayList<>();
        File[] ds = dir.listFiles();
        if (ds != null) for (File d : ds) { if (d.isDirectory()) { Set s = loadOne(d); if (s != null) out.add(s); } }
        synchronized (sets) { sets.clear(); sets.addAll(out); }
    }

    public static List<Set> list() { synchronized (sets) { return new ArrayList<>(sets); } }

    public static void setEnabled(String id, boolean on) {
        synchronized (sets) { for (Set s : sets) if (s.id.equals(id)) s.enabled = on; }
        File mf = new File(new File(base, id), "meta.json");
        try {
            @SuppressWarnings("unchecked") Map<String, Object> meta = (Map<String, Object>) Json.parse(new String(readAll(new FileInputStream(mf)), StandardCharsets.UTF_8));
            meta.put("enabled", on);
            try (FileOutputStream o = new FileOutputStream(mf)) { o.write(Json.write(meta).getBytes(StandardCharsets.UTF_8)); }
        } catch (Exception e) { DmLog.e("保存扩展拦截规则开关失败", e); }
    }

    public static void remove(String id) {
        synchronized (sets) { for (int i = sets.size() - 1; i >= 0; i--) if (sets.get(i).id.equals(id)) sets.remove(i); }
        deleteDir(new File(base, id));
    }

    private static void deleteDir(File d) {
        File[] fs = d.listFiles();
        if (fs != null) for (File f : fs) { if (f.isDirectory()) deleteDir(f); else f.delete(); }
        d.delete();
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format(Locale.ROOT, "%02x", x));
        return s.toString();
    }
}
