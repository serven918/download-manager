package com.dm.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.DialogInterface;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.widget.EditText;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.WeakHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 界面语言：中文是原文；英文、韩文按 assets/locales 里的词典翻译（和电脑版用的是同一套词典）。
 * 默认跟着手机语言：中文用中文，韩文用韩文，其他一律英文；设置里可以自己选。
 * 词典里可以有带 {0} {1} 的句子，用来翻译拼出来的话（例如“删除 3 个”）。
 */
public final class Tr {
    private Tr() { }

    private static final Pattern HAN = Pattern.compile("[\\u3400-\\u9fff]");
    private static final Pattern PH = Pattern.compile("\\{(\\d+)\\}");
    private static String lang = "zh";
    private static String setting = "auto";
    private static Map<String, String> exact = new HashMap<>();
    private static final List<Tpl> tpls = new ArrayList<>();
    private static final Map<String, String> cache = Collections.synchronizedMap(new HashMap<>());

    private static final class Tpl {
        Pattern re; int[] order; String v; int len;
    }

    /** 读设置和词典（程序启动、换语言时调用） */
    public static synchronized void init(Context c) {
        setting = c.getSharedPreferences("ui", Context.MODE_PRIVATE).getString("lang", "auto");
        String sys = java.util.Locale.getDefault().getLanguage();
        lang = pick(setting, sys);
        exact = new HashMap<>();
        tpls.clear();
        cache.clear();
        if ("zh".equals(lang)) return;
        try (InputStream in = c.getAssets().open("locales/" + lang + ".json")) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] b = new byte[16384];
            int n;
            while ((n = in.read(b)) > 0) bo.write(b, 0, n);
            load(lang, bo.toString("UTF-8"));
        } catch (Exception e) {
            lang = "zh"; // 没有词典就用中文
        }
    }

    /** 读一份词典（测试也用它） */
    public static synchronized void load(String l, String json) {
        lang = l;
        exact = new HashMap<>();
        tpls.clear();
        cache.clear();
        Object o = com.dm.core.Json.parse(json);
        if (!(o instanceof Map)) { lang = "zh"; return; }
        for (Map.Entry<?, ?> e : ((Map<?, ?>) o).entrySet()) add(String.valueOf(e.getKey()), String.valueOf(e.getValue()));
        Collections.sort(tpls, (x, y) -> y.len - x.len);
    }

    public static String pick(String setting, String sys) {
        if ("zh".equals(setting) || "en".equals(setting) || "ko".equals(setting)) return setting;
        String s = sys == null ? "" : sys.toLowerCase(java.util.Locale.ROOT);
        if (s.startsWith("zh")) return "zh";
        if (s.startsWith("ko")) return "ko";
        return "en";
    }

    public static String lang() { return lang; }
    public static String setting() { return setting; }
    public static boolean on() { return !"zh".equals(lang); }

    /** 保存语言设置并重新读词典 */
    public static void set(Context c, String v) {
        c.getSharedPreferences("ui", Context.MODE_PRIVATE).edit().putString("lang", v).apply();
        init(c);
    }

    private static void add(String k, String v) {
        k = k.replaceAll("\\s+", " ").trim();
        if (v.isEmpty()) return;
        if (!PH.matcher(k).find()) { exact.put(k, v); return; }
        String lit = PH.matcher(k).replaceAll("");
        if (!HAN.matcher(lit).find()) return;
        StringBuilder re = new StringBuilder("^");
        List<Integer> order = new ArrayList<>();
        Matcher m = PH.matcher(k);
        int last = 0;
        while (m.find()) {
            re.append(quote(k.substring(last, m.start())));
            re.append("([\\s\\S]*?)");
            order.add(Integer.parseInt(m.group(1)));
            last = m.end();
        }
        re.append(quote(k.substring(last))).append("$");
        Tpl t = new Tpl();
        t.re = Pattern.compile(re.toString());
        t.order = new int[order.size()];
        for (int i = 0; i < order.size(); i++) t.order[i] = order.get(i);
        t.v = v;
        t.len = lit.length();
        tpls.add(t);
    }

    private static String quote(String s) {
        if (s.isEmpty()) return "";
        StringBuilder b = new StringBuilder();
        boolean first = true;
        for (String part : s.split(" ", -1)) {
            if (!first) b.append("\\s*"); // 空格：有没有、几个都行
            first = false;
            if (!part.isEmpty()) b.append(Pattern.quote(part));
        }
        return b.toString();
    }

    /** 翻译一句话（中文界面原样返回） */
    public static String t(CharSequence cs) {
        if (cs == null) return null;
        String s = cs.toString();
        if (!on() || !HAN.matcher(s).find()) return s;
        String c = cache.get(s);
        if (c != null) return c;
        String r = tr(s, 0);
        if (cache.size() > 3000) cache.clear(); // 速度、百分比一直在变，记太多会占内存
        cache.put(s, r);
        return r;
    }

    private static String tr(String s, int depth) {
        if (!HAN.matcher(s).find()) return s;
        int a = 0, z = s.length();
        while (a < z && Character.isWhitespace(s.charAt(a))) a++;
        while (z > a && Character.isWhitespace(s.charAt(z - 1))) z--;
        String lead = s.substring(0, a), trail = s.substring(z);
        String core = s.substring(a, z).replaceAll("[ \\t]+", " ");
        String r = exact.get(core);
        if (r == null && depth < 4) {
            for (Tpl t : tpls) {
                Matcher m = t.re.matcher(core);
                if (!m.matches()) continue;
                String[] vals = new String[10];
                for (int j = 0; j < t.order.length && j < m.groupCount(); j++) {
                    if (t.order[j] < vals.length) vals[t.order[j]] = tr(m.group(j + 1), depth + 1);
                }
                Matcher pm = PH.matcher(t.v);
                StringBuffer sb = new StringBuffer();
                while (pm.find()) {
                    int n = Integer.parseInt(pm.group(1));
                    pm.appendReplacement(sb, Matcher.quoteReplacement(n < vals.length && vals[n] != null ? vals[n] : ""));
                }
                pm.appendTail(sb);
                r = sb.toString();
                break;
            }
        }
        if (r == null && depth < 4 && core.indexOf('\n') >= 0) {
            String[] lines = core.split("\n", -1);
            StringBuilder b = new StringBuilder();
            boolean changed = false;
            for (int i = 0; i < lines.length; i++) {
                String x = tr(lines[i], depth + 1);
                if (!x.equals(lines[i])) changed = true;
                if (i > 0) b.append('\n');
                b.append(x);
            }
            if (changed) r = b.toString();
        }
        return r == null ? s : lead + r + trail;
    }

    public static CharSequence[] arr(CharSequence[] a) {
        if (a == null || !on()) return a;
        CharSequence[] o = new CharSequence[a.length];
        for (int i = 0; i < a.length; i++) o[i] = t(a[i]);
        return o;
    }

    /** 翻译网页代码里的文字（标签之间的文字和 placeholder、title） */
    public static String html(String h) {
        if (h == null || !on()) return h;
        Matcher m = Pattern.compile(">([^<]+)<").matcher(h);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String txt = m.group(1);
            String raw = txt.replace("&nbsp;", " ");
            String tt = t(raw);
            m.appendReplacement(sb, Matcher.quoteReplacement(">" + (tt.equals(raw) ? txt : tt) + "<"));
        }
        m.appendTail(sb);
        Matcher a = Pattern.compile("(placeholder|title)=(['\"])([^'\"]*)\\2").matcher(sb.toString());
        StringBuffer sb2 = new StringBuffer();
        while (a.find()) a.appendReplacement(sb2, Matcher.quoteReplacement(a.group(1) + "=" + a.group(2) + t(a.group(3)) + a.group(2)));
        a.appendTail(sb2);
        return sb2.toString();
    }

    public static Toast toast(Context c, CharSequence s, int dur) {
        return Toast.makeText(c, t(s), dur);
    }

    // ---------- 页面上的文字：每次画之前看一遍，有新的中文就翻译 ----------
    private static final WeakHashMap<TextView, CharSequence> seen = new WeakHashMap<>();

    /** 给一个窗口装上自动翻译（中文界面什么都不做） */
    public static void watch(final View root) {
        if (!on() || root == null) return;
        final ViewTreeObserver.OnPreDrawListener l = () -> !walk(root);
        root.getViewTreeObserver().addOnPreDrawListener(l);
        walk(root);
    }

    public static void watch(Activity a) {
        if (a != null && a.getWindow() != null) watch(a.getWindow().getDecorView());
    }

    /** 翻译这棵树里所有文字；返回是否改了（改了就让这一帧重画） */
    /** 给 TextView setTag(Tr.NO_TR)：它的文字（例如书签名字）不翻译 */
    static final String NO_TR = "dm-no-tr";

    private static boolean walk(View v) {
        boolean changed = false;
        if (v instanceof TextView) {
            TextView tv = (TextView) v;
            CharSequence hint = tv.getHint();
            if (hint != null && HAN.matcher(hint).find()) {
                String h = t(hint);
                if (!h.contentEquals(hint)) { tv.setHint(h); changed = true; }
            }
            if (!(v instanceof EditText) && !NO_TR.equals(v.getTag())) { // 书签名字这类用户自己的文字不翻译
                CharSequence cur = tv.getText();
                if (cur != null && seen.get(tv) != cur && cur.length() > 0 && HAN.matcher(cur).find()) {
                    String n = t(cur);
                    if (!n.contentEquals(cur)) { tv.setText(n); changed = true; }
                    seen.put(tv, tv.getText());
                }
            }
            CharSequence cd = v.getContentDescription();
            if (cd != null && HAN.matcher(cd).find()) { String n = t(cd); if (!n.contentEquals(cd)) v.setContentDescription(n); }
        } else if (v != null) {
            CharSequence cd = v.getContentDescription();
            if (cd != null && HAN.matcher(cd).find()) { String n = t(cd); if (!n.contentEquals(cd)) v.setContentDescription(n); }
        }
        if (v instanceof ViewGroup) {
            ViewGroup g = (ViewGroup) v;
            for (int i = 0; i < g.getChildCount(); i++) changed |= walk(g.getChildAt(i));
        }
        return changed;
    }

    /** 弹框：标题、内容、按钮、列表都翻译，自定义的内容也自动翻译 */
    public static class Builder extends AlertDialog.Builder {
        public Builder(Context c) { super(c); }
        public Builder(Context c, int theme) { super(c, theme); }
        @Override public AlertDialog.Builder setTitle(CharSequence s) { return super.setTitle(t(s)); }
        @Override public AlertDialog.Builder setMessage(CharSequence s) { return super.setMessage(t(s)); }
        @Override public AlertDialog.Builder setPositiveButton(CharSequence s, DialogInterface.OnClickListener l) { return super.setPositiveButton(t(s), l); }
        @Override public AlertDialog.Builder setNegativeButton(CharSequence s, DialogInterface.OnClickListener l) { return super.setNegativeButton(t(s), l); }
        @Override public AlertDialog.Builder setNeutralButton(CharSequence s, DialogInterface.OnClickListener l) { return super.setNeutralButton(t(s), l); }
        @Override public AlertDialog.Builder setItems(CharSequence[] items, DialogInterface.OnClickListener l) { return super.setItems(arr(items), l); }
        @Override public AlertDialog.Builder setMultiChoiceItems(CharSequence[] items, boolean[] checked, DialogInterface.OnMultiChoiceClickListener l) { return super.setMultiChoiceItems(arr(items), checked, l); }
        @Override public AlertDialog.Builder setSingleChoiceItems(CharSequence[] items, int checked, DialogInterface.OnClickListener l) { return super.setSingleChoiceItems(arr(items), checked, l); }
        @Override public AlertDialog create() {
            AlertDialog d = super.create();
            if (on() && d.getWindow() != null) watch(d.getWindow().getDecorView());
            return d;
        }
    }
}
