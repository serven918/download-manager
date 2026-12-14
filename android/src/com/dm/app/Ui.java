package com.dm.app;

import android.app.Activity;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.dm.core.Util;

/** 界面小工具：颜色、尺寸、常用控件（和电脑版同一套配色）。 */
public final class Ui {
    private Ui() {}

    public static final int PRIMARY = 0xFF335CF5;
    public static int ACCENT = 0xFF1A6EF5;
    public static final int TEXT = 0xFF1D2129;
    public static int MUTED = 0xFF7A808A;
    public static int LINE = 0xFFE3E5E9;
    public static int BG = 0xFFF4F5F7;

    // ================= 两种风格：经典（蓝色顶栏、白色卡片）、清新（灰绿底色、大圆角半透明卡片、悬浮胶囊底栏） =================
    public static boolean soft;
    /** 打开软件时读一次（设置里改了会重新打开界面） */
    public static void loadTheme(Context c) {
        soft = "soft".equals(c.getSharedPreferences("ui", Context.MODE_PRIVATE).getString("theme", "classic"));
        ACCENT = soft ? 0xFF2F3A3D : 0xFF1A6EF5;
        MUTED = soft ? 0xFF6B7678 : 0xFF7A808A;
        LINE = soft ? 0x1F000000 : 0xFFE3E5E9;
        BG = soft ? 0xFFDDE6E4 : 0xFFF4F5F7;
        GRAD_A = soft ? 0xFF6BB5A6 : 0xFF3B82F6;
        GRAD_B = soft ? 0xFF3D8A7E : 0xFF6366F1;
        CHIP = soft ? 0x141F2A2C : 0xFFF1F3F7;
    }
    public static void setTheme(Context c, String theme) {
        c.getSharedPreferences("ui", Context.MODE_PRIVATE).edit().putString("theme", theme).apply();
        loadTheme(c);
    }
    /** 开关的颜色：清新风格用深灰绿，经典风格保持系统蓝色 */
    public static void styleSwitch(android.widget.Switch s) {
        if (!soft) return;
        int[][] st = {{android.R.attr.state_checked}, {}};
        s.setThumbTintList(new ColorStateList(st, new int[]{0xFF2F3A3D, 0xFFF4F7F6}));
        s.setTrackTintList(new ColorStateList(st, new int[]{0x802F3A3D, 0x33000000}));
    }

    /** 分组卡片的背景 */
    public static GradientDrawable panel(Context c) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(soft ? 0xF0F6F9F8 : Color.WHITE);
        g.setCornerRadius(dp(c, soft ? 26 : 14));
        return g;
    }
    /** 页面背景（清新风格是上浅下深的灰绿渐变） */
    public static void pageBg(View v) {
        if (soft) v.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0xFFE6EEEC, 0xFFD3DFDC}));
        else v.setBackgroundColor(BG);
    }
    /** 清新风格：顶栏是浅色的，原来白色的文字、图标改成深色 */
    static void darken(View v) {
        if (v instanceof TextView) {
            TextView t = (TextView) v;
            int c = t.getCurrentTextColor();
            if ((c & 0xFFFFFF) == 0xFFFFFF) t.setTextColor(((c >>> 24) & 0xFF) >= 0xF0 ? TEXT : MUTED);
        } else if (v instanceof android.widget.ImageView && !"keep".equals(v.getTag())) {
            ((android.widget.ImageView) v).setColorFilter(TEXT); // 彩色图标（tag = keep）不改
        }
        if (v instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) v).getChildCount(); i++) darken(((ViewGroup) v).getChildAt(i));
    }
    public static final int OK = 0xFF15A35B;
    public static final int ERR = 0xFFD93A3A;
    public static final int WARN = 0xFFD98B00;

    public static int dp(Context c, float v) { return Math.round(DmApp.dp(c, v)); }

    public static TextView text(Context c, String s, float sp, int color, boolean bold) {
        TextView t = new TextView(c);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    /** 下载 / 浏览器 / 播放器 三个主界面底部的切换栏。current：0 下载，1 浏览器，2 播放器 */
    public static LinearLayout sectionBar(Activity a, int current) {
        LinearLayout bar = row(a);
        if (soft) {
            // 清新：悬浮在底部的半透明胶囊，当前项是深一点的胶囊
            GradientDrawable pillBg = new GradientDrawable();
            pillBg.setColor(0xE6E3EAE8);
            pillBg.setCornerRadius(dp(a, 40));
            pillBg.setStroke(dp(a, 1), 0x14000000);
            // 贴近底部：页面延伸到系统导航栏（三条竖杠那一排）后面，导航栏透明，胶囊刚好接在导航栏上面
            bar.setBackground(new android.graphics.drawable.InsetDrawable(pillBg, dp(a, 16), dp(a, 4), dp(a, 16), dp(a, 2)));
            bar.setPadding(dp(a, 22), dp(a, 10), dp(a, 22), dp(a, 8));
            drawBehindNavBar(a);
            bar.setOnApplyWindowInsetsListener((v, in) -> {
                int nav = in.getStableInsetBottom(); // 只算导航栏（不算弹出的键盘）
                int below = Math.max(0, nav - dp(a, NAV_OVERLAP_DP)); // 胶囊下面留出导航栏的高度：胶囊刚好接在导航栏上面
                bar.setBackground(new android.graphics.drawable.InsetDrawable(pillBg, dp(a, 16), dp(a, 4), dp(a, 16), below));
                bar.setPadding(dp(a, 22), dp(a, 10), dp(a, 22), dp(a, 6) + below);
                navInset = nav;
                return in;
            });
        } else {
            bar.setBackgroundColor(0xFFFFFFFF);
            bar.setElevation(dp(a, 8));
        }
        // 底部：下载 / 浏览器 / 播放器
        String[] names = {"下载", "浏览器", "播放器"};
        int[] icons = {com.dm.downloader.R.drawable.ic_tab_dl, com.dm.downloader.R.drawable.ic_tab_web, com.dm.downloader.R.drawable.ic_tab_play};
        Class<?>[] cls = {MainActivity.class, BrowserActivity.class, LibraryActivity.class};
        final java.util.List<View> iconViews = new java.util.ArrayList<>();
        for (int i = 0; i < names.length; i++) {
            final int k = i;
            LinearLayout item = col(a);
            item.setGravity(android.view.Gravity.CENTER);
            item.setPadding(0, dp(a, 6), 0, dp(a, 5));
            android.widget.ImageView ic = new android.widget.ImageView(a);
            ic.setImageResource(icons[i]);
            if (soft) {
                if (i == current) item.setBackground(round(0x1F000000, dp(a, 30)));
                else item.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x22000000), null, round(0xFF000000, dp(a, 30)))); // 只有按下时才有圆角的点击效果，平时透明
                ic.setColorFilter(i == current ? TEXT : 0xFF4A5557);
                ic.setPadding(dp(a, 14), dp(a, 2), dp(a, 14), dp(a, 2));
            } else {
                item.setBackground(ripple(a));
                ic.setColorFilter(i == current ? 0xFFFFFFFF : 0xFF8A94A6);
                ic.setPadding(dp(a, 14), dp(a, 3), dp(a, 14), dp(a, 3));
                if (i == current) ic.setBackground(gradient(GRAD_A, GRAD_B, dp(a, 100))); // 当前界面：图标在渐变胶囊里
            }
            item.addView(ic, lp(dp(a, 56), dp(a, 30)));
            iconViews.add(ic);
            TextView t = text(a, names[i], soft ? 12 : 11, soft ? (i == current ? TEXT : 0xFF4A5557) : (i == current ? ACCENT : 0xFF8A94A6), i == current);
            t.setGravity(android.view.Gravity.CENTER);
            item.addView(t);
            item.setOnClickListener(v -> {
                if (k == current) return;
                a.startActivity(new android.content.Intent(a, cls[k]).addFlags(android.content.Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
                a.overridePendingTransition(0, 0);
            });
            bar.addView(item, lp(0, -2, 1));
        }
        compactWhenIdle(a, bar, iconViews);
        return bar;
    }

    /** 一会儿不碰屏幕：底部栏收起图标，只显示文字（变矮）；一碰屏幕就恢复 */
    static final long IDLE_MS = 4000;

    /** 底部栏往导航栏里压多少：0 = 刚好接在导航栏上面（往里压的话，有的手机会在导航栏画一层底色把它的下半截盖住） */
    static final int NAV_OVERLAP_DP = 0;
    /** 系统导航栏的高度（底部栏量到的），“＋”按钮之类贴底的东西用它往上让 */
    static volatile int navInset = 0;

    /** 清新风格有底部栏的页面：画到系统导航栏后面（导航栏变透明），底部栏自己让出位置 */
    static void drawBehindNavBar(Activity a) {
        android.view.Window w = a.getWindow();
        w.setNavigationBarColor(0x00000000);
        if (android.os.Build.VERSION.SDK_INT >= 29) w.setNavigationBarContrastEnforced(false);
        View d = w.getDecorView();
        int ui = d.getSystemUiVisibility() | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
        // 清新风格是浅色页面：状态栏、导航栏也用浅色（深色图标）。不然有的手机（例如三星）会在导航栏垫一层深灰色，
        // 把底部栏的下半截盖住（浏览器页没有顶栏，以前就是这样）
        w.setStatusBarColor(0xFFE6EEEC);
        if (android.os.Build.VERSION.SDK_INT >= 29) w.setStatusBarContrastEnforced(false);
        if (android.os.Build.VERSION.SDK_INT >= 23) ui |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        if (android.os.Build.VERSION.SDK_INT >= 26) ui |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        d.setSystemUiVisibility(ui);
        // 有的手机（例如三星新系统）这样设置后页面顶部也会跑到状态栏下面，标题被压住：顶部空出状态栏的高度
        View content = a.findViewById(android.R.id.content);
        if (content != null) {
            content.setOnApplyWindowInsetsListener((v, in) -> {
                int top = in.getSystemWindowInsetTop();
                if (v.getPaddingTop() != top) v.setPadding(v.getPaddingLeft(), top, v.getPaddingRight(), v.getPaddingBottom());
                return in; // 不吃掉：底部栏还要用导航栏的高度
            });
            content.requestApplyInsets();
        }
    }

    private static void compactWhenIdle(Activity a, LinearLayout bar, java.util.List<View> icons) {
        final android.os.Handler h = new android.os.Handler(android.os.Looper.getMainLooper());
        final boolean[] compact = {false};
        final Runnable shrink = () -> {
            if (compact[0] || !bar.isAttachedToWindow()) return;
            compact[0] = true;
            android.transition.TransitionManager.beginDelayedTransition(bar);
            for (View v : icons) v.setVisibility(View.GONE);
        };
        final Runnable grow = () -> {
            if (!compact[0]) return;
            compact[0] = false;
            android.transition.TransitionManager.beginDelayedTransition(bar);
            for (View v : icons) v.setVisibility(View.VISIBLE);
        };
        final Runnable touched = () -> { h.removeCallbacks(shrink); grow.run(); h.postDelayed(shrink, IDLE_MS); };
        // 整个界面的触摸都算（包括网页里）：包一层窗口回调，只看不拦
        final android.view.Window w = a.getWindow();
        final android.view.Window.Callback old = w.getCallback();
        if (old != null && !java.lang.reflect.Proxy.isProxyClass(old.getClass())) {
            w.setCallback((android.view.Window.Callback) java.lang.reflect.Proxy.newProxyInstance(
                    android.view.Window.Callback.class.getClassLoader(), new Class<?>[]{android.view.Window.Callback.class},
                    (proxy, m, args) -> {
                        if ("dispatchTouchEvent".equals(m.getName()) && args != null && args[0] instanceof android.view.MotionEvent
                                && ((android.view.MotionEvent) args[0]).getActionMasked() == android.view.MotionEvent.ACTION_DOWN) {
                            try { touched.run(); } catch (Throwable ignored) { /* 只是外观，出错也不影响点击 */ }
                        }
                        try { return m.invoke(old, args); }
                        catch (java.lang.reflect.InvocationTargetException e) { throw e.getCause(); }
                    }));
        }
        bar.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener() {
            @Override public void onViewAttachedToWindow(View v) { h.postDelayed(shrink, IDLE_MS); }
            @Override public void onViewDetachedFromWindow(View v) { h.removeCallbacksAndMessages(null); }
        });
    }

    // ================= 美化用的公共样式 =================
    public static int GRAD_A = 0xFF3B82F6, GRAD_B = 0xFF6366F1; // 品牌渐变：蓝 → 靛（清新风格是青绿）
    public static int CHIP = 0xFFF1F3F7; // 没选中的筛选标签

    /** 渐变圆角背景 */
    public static GradientDrawable gradient(int a, int b, float radius) {
        GradientDrawable g = new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, new int[]{a, b});
        g.setCornerRadius(radius);
        return g;
    }

    /** 圆角进度条：浅灰底 + 渐变进度（可选缓冲进度） */
    public static android.graphics.drawable.Drawable progressDrawable(Context c, int a, int b, int track, int buffer) {
        float r = dp(c, 8);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(track);
        bg.setCornerRadius(r);
        GradientDrawable buf = new GradientDrawable();
        buf.setColor(buffer);
        buf.setCornerRadius(r);
        GradientDrawable fg = gradient(a, b, r);
        android.graphics.drawable.LayerDrawable ld = new android.graphics.drawable.LayerDrawable(new android.graphics.drawable.Drawable[]{
                bg, new android.graphics.drawable.ClipDrawable(buf, Gravity.START, android.graphics.drawable.ClipDrawable.HORIZONTAL),
                new android.graphics.drawable.ClipDrawable(fg, Gravity.START, android.graphics.drawable.ClipDrawable.HORIZONTAL)});
        ld.setId(0, android.R.id.background);
        ld.setId(1, android.R.id.secondaryProgress);
        ld.setId(2, android.R.id.progress);
        return ld;
    }

    /** 任务列表等处的进度条：按状态换颜色 */
    public static void styleProgress(android.widget.ProgressBar p, int state) {
        Context c = p.getContext();
        int a, b;
        switch (state) {
            case 1: a = 0xFF16A34A; b = 0xFF22C55E; break;  // 完成：绿
            case 2: a = 0xFFDC2626; b = 0xFFF87171; break;  // 出错：红
            case 3: a = 0xFFA0A8B5; b = 0xFFB8BFCA; break;  // 暂停：灰
            default: a = GRAD_A; b = GRAD_B;                // 下载中：蓝紫渐变
        }
        Object tag = p.getTag();
        if (tag instanceof Integer && (Integer) tag == state) return;
        p.setTag(state);
        p.setProgressTintList(null);
        p.setProgressBackgroundTintList(null);
        int prog = p.getProgress();
        p.setProgressDrawable(progressDrawable(c, a, b, 0xFFEDF0F5, 0x00000000));
        p.setProgress(prog);
    }

    /** 圆形拖动块：白色圆点 + 品牌色外圈 */
    public static android.graphics.drawable.Drawable thumb(Context c, int sizeDp) {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.OVAL);
        g.setColor(0xFFFFFFFF);
        g.setStroke(dp(c, 3), GRAD_A);
        g.setSize(dp(c, sizeDp), dp(c, sizeDp));
        return g;
    }

    /** 胶囊形标签（倍速、筛选等） */
    public static GradientDrawable pill(int color, int stroke, Context c) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(c, 100));
        if (stroke != 0) g.setStroke(dp(c, 1), stroke);
        return g;
    }

    /** 列表卡片：白色圆角 + 点按水波纹 + 轻微阴影 */
    public static android.graphics.drawable.Drawable card(Context c, int color) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(soft && color == Color.WHITE ? 0xF0F6F9F8 : soft && color == 0xFFE3EDFF ? 0x263D8A7E : color); // 清新：卡片更实、选中是浅青绿
        float r = dp(c, soft ? 24 : 12);
        g.setCornerRadius(r);
        GradientDrawable mask = new GradientDrawable();
        mask.setColor(0xFFFFFFFF);
        mask.setCornerRadius(r);
        return new android.graphics.drawable.RippleDrawable(ColorStateList.valueOf(0x14000000), g, mask);
    }

    /** 底部弹出面板的一项：图标 + 文字 + 点了做什么 */
    public static final class SheetItem {
        final String label;
        final int icon, color;
        final Runnable run;
        public SheetItem(String label, int icon, int color, Runnable run) { this.label = label; this.icon = icon; this.color = color; this.run = run; }
    }

    /**
     * 底部弹出面板：上面是标题和说明，下面是每行 4 个的圆形彩色图标（像手机系统的分享面板）
     */
    public static android.app.Dialog sheet(Activity a, String title, String subtitle, java.util.List<SheetItem> items) {
        android.app.Dialog d = new android.app.Dialog(a);
        d.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE);
        if (d.getWindow() != null) Tr.watch(d.getWindow().getDecorView()); // 英文、韩文界面自动翻译
        LinearLayout box = col(a);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.WHITE);
        float r = dp(a, 22);
        bg.setCornerRadii(new float[]{r, r, r, r, 0, 0, 0, 0});
        box.setBackground(bg);
        box.setPadding(dp(a, 16), dp(a, 10), dp(a, 16), dp(a, 18));
        // 顶部小横条
        View handle = new View(a);
        handle.setBackground(round(0xFFDADDE3, dp(a, 3)));
        LinearLayout.LayoutParams hl = lp(dp(a, 40), dp(a, 5));
        hl.gravity = Gravity.CENTER_HORIZONTAL;
        box.addView(handle, hl);
        if (title != null && !title.isEmpty()) {
            TextView t = text(a, title, 16, TEXT, true);
            t.setSingleLine();
            t.setEllipsize(TextUtils.TruncateAt.END);
            box.addView(t, margins(lp(-1, -2), a, 6, 14, 6, 0));
        }
        if (subtitle != null && !subtitle.isEmpty()) {
            TextView s = text(a, subtitle, 12, MUTED, false);
            s.setSingleLine();
            s.setEllipsize(TextUtils.TruncateAt.MIDDLE);
            box.addView(s, margins(lp(-1, -2), a, 6, 3, 6, 0));
        }
        LinearLayout row = null;
        for (int i = 0; i < items.size(); i++) {
            final SheetItem it = items.get(i);
            if (i % 4 == 0) {
                row = row(a);
                row.setGravity(Gravity.TOP);
                box.addView(row, margins(lp(-1, -2), a, 0, i == 0 ? 16 : 10, 0, 0));
            }
            LinearLayout cell = col(a);
            cell.setGravity(Gravity.CENTER_HORIZONTAL);
            cell.setPadding(0, dp(a, 6), 0, dp(a, 6));
            cell.setBackground(ripple(a));
            android.widget.ImageView ic = new android.widget.ImageView(a);
            ic.setImageResource(it.icon);
            ic.setColorFilter(Color.WHITE);
            ic.setPadding(dp(a, 13), dp(a, 13), dp(a, 13), dp(a, 13));
            GradientDrawable c = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[]{lighten(it.color), it.color});
            c.setShape(GradientDrawable.OVAL);
            ic.setBackground(c);
            ic.setElevation(dp(a, 2));
            cell.addView(ic, lp(dp(a, 50), dp(a, 50)));
            TextView l = text(a, it.label, 12, TEXT, false);
            l.setGravity(Gravity.CENTER);
            l.setMaxLines(2);
            cell.addView(l, margins(lp(-2, -2), a, 2, 7, 2, 0));
            cell.setOnClickListener(v -> { d.dismiss(); it.run.run(); });
            row.addView(cell, lp(0, -2, 1));
        }
        if (row != null) for (int k = items.size() % 4; k > 0 && k < 4; k++) row.addView(new View(a), lp(0, 1, 1));
        d.setContentView(box);
        android.view.Window w = d.getWindow();
        if (w != null) {
            w.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(Color.TRANSPARENT));
            w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            w.setGravity(Gravity.BOTTOM);
            w.setWindowAnimations(android.R.style.Animation_InputMethod); // 从下往上滑出
        }
        d.show();
        return d;
    }

    /** 白底 + 点按水波纹 */
    public static android.graphics.drawable.Drawable ripple(Context c) {
        // 平时透明、按下才有点击效果：以前垫着白底，清新风格下会出现一块块白色
        return new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x22000000),
                null, new android.graphics.drawable.ColorDrawable(0xFFFFFFFF));
    }

    public static GradientDrawable round(int color, float radiusPx) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(radiusPx);
        return g;
    }

    public static GradientDrawable stroke(int fill, int line, float radiusPx, int width) {
        GradientDrawable g = round(fill, radiusPx);
        g.setStroke(width, line);
        return g;
    }

    public static Button button(Context c, String s, boolean primary) {
        Button b = new Button(c, null, android.R.attr.borderlessButtonStyle);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(15);
        b.setPadding(dp(c, 16), 0, dp(c, 16), 0);
        b.setMinHeight(dp(c, 42));
        b.setMinimumHeight(dp(c, 42));
        if (primary) {
            b.setTextColor(Color.WHITE);
            GradientDrawable mask = new GradientDrawable();
            mask.setColor(Color.WHITE);
            mask.setCornerRadius(dp(c, 12));
            mask.setCornerRadius(dp(c, soft ? 22 : 12));
            b.setBackground(new android.graphics.drawable.RippleDrawable(ColorStateList.valueOf(0x33FFFFFF),
                    soft ? round(0xFF2F3A3D, dp(c, 22)) : gradient(GRAD_A, GRAD_B, dp(c, 12)), mask));
            if (!soft) b.setElevation(dp(c, 2));
        } else {
            b.setTextColor(TEXT);
            b.setBackground(soft ? round(0x14000000, dp(c, 22)) : stroke(Color.WHITE, LINE, dp(c, 12), dp(c, 1)));
        }
        return b;
    }

    public static LinearLayout.LayoutParams lp(int w, int h) { return new LinearLayout.LayoutParams(w, h); }

    public static LinearLayout.LayoutParams lp(int w, int h, float weight) { return new LinearLayout.LayoutParams(w, h, weight); }

    public static LinearLayout.LayoutParams margins(LinearLayout.LayoutParams p, Context c, int l, int t, int r, int b) {
        p.setMargins(dp(c, l), dp(c, t), dp(c, r), dp(c, b));
        return p;
    }

    public static LinearLayout row(Context c) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.HORIZONTAL);
        l.setGravity(Gravity.CENTER_VERTICAL);
        return l;
    }

    public static LinearLayout col(Context c) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    /** 文件类型小标签（MP4、ZIP…），颜色按分类 */
    public static TextView extBadge(Context c, String filename) {
        String ext = Util.extOf(filename);
        TextView t = text(c, ext.isEmpty() ? "?" : ext.toUpperCase().substring(0, Math.min(4, ext.length())), 10, Color.WHITE, true);
        t.setGravity(Gravity.CENTER);
        int base = extColor(ext);
        GradientDrawable g = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[]{lighten(base), base});
        g.setCornerRadius(dp(c, 8));
        t.setBackground(g);
        t.setSingleLine();
        return t;
    }

    /** 颜色调亮一点（渐变的起点） */
    static int lighten(int c) {
        int r = (c >> 16) & 0xFF, g = (c >> 8) & 0xFF, b = c & 0xFF;
        r = r + (255 - r) / 4; g = g + (255 - g) / 4; b = b + (255 - b) / 4;
        return 0xFF000000 | (r << 16) | (g << 8) | b;
    }

    public static int extColor(String ext) {
        if (ext.matches("mp4|mkv|avi|mov|wmv|flv|webm|m4v|rmvb|rm|3gp|mpg|mpeg|ts|m2ts|vob")) return 0xFFC2410C;
        if (ext.matches("mp3|flac|wav|aac|m4a|ogg|oga|opus|wma|ape|amr|m4b|mid")) return 0xFF9333EA;
        if (ext.matches("zip|rar|7z|tar|gz|bz2|xz|tgz|iso")) return 0xFFB7791F;
        if (ext.matches("apk|xapk|exe|msi|dmg|pkg|deb|rpm")) return 0xFF0F766E;
        if (ext.matches("pdf|doc|docx|xls|xlsx|ppt|pptx|txt|epub|csv")) return 0xFF2563EB;
        if (ext.matches("jpg|jpeg|png|gif|webp|bmp|svg")) return 0xFFDB2777;
        return 0xFF8A94A6;
    }

    public static void ellipsizeMiddle(TextView t) {
        t.setSingleLine();
        t.setEllipsize(TextUtils.TruncateAt.MIDDLE);
    }

    /** 蓝色顶栏 */
    public static LinearLayout topBar(Activity a, String title) {
        LinearLayout bar = row(a);
        if (soft) {
            // 清新：顶栏和页面同色、大号深色标题；状态栏也浅色
            bar.setBackgroundColor(0xFFE6EEEC);
            a.getWindow().setStatusBarColor(0xFFE6EEEC);
            // 底部导航栏也换成浅色（不再是黑条），按键变深色
            a.getWindow().setNavigationBarColor(0xFFD3DFDC);
            int ui = 0;
            if (android.os.Build.VERSION.SDK_INT >= 23) ui |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (android.os.Build.VERSION.SDK_INT >= 26) ui |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            a.getWindow().getDecorView().setSystemUiVisibility(ui);
            bar.setPadding(dp(a, 20), dp(a, 14), dp(a, 8), dp(a, 8));
            bar.setMinimumHeight(dp(a, 64));
            TextView t = text(a, title, 26, TEXT, true);
            bar.addView(t, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
            // 之后加进来的白色文字、图标自动改成深色
            bar.setOnHierarchyChangeListener(new ViewGroup.OnHierarchyChangeListener() {
                @Override public void onChildViewAdded(View p, View child) { darken(child); }
                @Override public void onChildViewRemoved(View p, View child) { }
            });
            return bar;
        }
        GradientDrawable g = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[]{0xFF458FFF, PRIMARY, 0xFF4D38DB});
        bar.setBackground(g);
        bar.setPadding(dp(a, 16), dp(a, 10), dp(a, 8), dp(a, 10));
        bar.setMinimumHeight(dp(a, 56));
        TextView t = text(a, title, 20, Color.WHITE, true);
        bar.addView(t, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        return bar;
    }

    public static void tintProgress(android.widget.ProgressBar p, int color) {
        p.setProgressTintList(ColorStateList.valueOf(color));
        p.setProgressBackgroundTintList(ColorStateList.valueOf(0xFFE9ECF0));
    }

    public static View divider(Context c) {
        View v = new View(c);
        v.setBackgroundColor(LINE);
        v.setLayoutParams(lp(ViewGroup.LayoutParams.MATCH_PARENT, 1));
        return v;
    }
}
