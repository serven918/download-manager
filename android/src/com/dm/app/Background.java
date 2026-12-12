package com.dm.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.widget.Toast;

/** 后台运行：让系统不要在后台把 DM 的下载杀掉（关闭电池优化 + 各品牌手机的设置提示） */
final class Background {
    private Background() {}

    /** DM 是否已经不受电池优化限制 */
    static boolean allowed(Context c) {
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName());
    }

    /** 弹出系统的“允许在后台运行”窗口 */
    static void request(Activity a) {
        try {
            a.startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + a.getPackageName())));
        } catch (Exception e) {
            try { a.startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); }
            catch (Exception e2) { appSettings(a); }
        }
    }

    /** 打开 DM 的应用详情页（省电策略、自启动、后台活动在这里设置） */
    static void appSettings(Activity a) {
        try { a.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + a.getPackageName()))); }
        catch (Exception e) { Toast.makeText(a, "请到 系统设置 → 应用 → DM 里设置", Toast.LENGTH_LONG).show(); }
    }

    /** 当前手机品牌对应的额外设置提示 */
    static String brandTip() {
        String b = (Build.MANUFACTURER + " " + Build.BRAND).toLowerCase(java.util.Locale.ROOT);
        if (b.contains("xiaomi") || b.contains("redmi") || b.contains("poco")) return "小米 / 红米：应用详情 → 省电策略 选“无限制”；最近任务里下拉 DM 卡片加锁。";
        if (b.contains("huawei") || b.contains("honor")) return "华为 / 荣耀：应用详情 → 电池 → 关闭“自动管理”，打开“允许后台活动”。";
        if (b.contains("oppo") || b.contains("realme") || b.contains("oneplus")) return "OPPO / 一加 / realme：应用详情 → 耗电管理 → 打开“允许后台运行”。";
        if (b.contains("vivo") || b.contains("iqoo")) return "vivo / iQOO：设置 → 电池 → 后台耗电管理 → DM 选“允许后台高耗电”。";
        if (b.contains("samsung")) return "三星：应用详情 → 电池 → 选“不受限制”；设置 → 电池 → 后台使用限制里不要把 DM 加入“休眠应用”。";
        return "部分手机还需要在 应用详情 → 电池 / 耗电 里把 DM 设为“不受限制”或“允许后台运行”。";
    }

    /** 第一次有下载时问一次（之后可在 设置 → 后台运行 里随时打开） */
    static void askOnce(Activity a) {
        if (allowed(a)) return;
        android.content.SharedPreferences p = a.getSharedPreferences("ui", Context.MODE_PRIVATE);
        if (p.getBoolean("askedBackground", false)) return;
        p.edit().putBoolean("askedBackground", true).apply();
        new AlertDialog.Builder(a)
                .setTitle("允许 DM 在后台下载")
                .setMessage("锁屏或切到别的 App 后，有些手机会为了省电把下载停掉。\n\n点“允许”，在弹出的窗口里选“允许”，DM 就能在后台一直下载。\n\n" + brandTip())
                .setNegativeButton("以后再说", null)
                .setPositiveButton("允许", (d, w) -> request(a))
                .show();
    }
}
