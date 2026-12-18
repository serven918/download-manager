package com.dm.app;

import android.content.SharedPreferences;

import java.io.File;

/**
 * 播放进度（看到哪里、总时长）。按文件位置记一份，再按“文件指纹”（大小 + 修改时间）记一份：
 * 文件挪了位置、隐藏、恢复、改名，大小和修改时间都不变，进度照样找得到。
 * 全部、视频、音频、看过、隐藏里都用这一份，所以哪里看的进度到哪里都通用。
 */
final class Progress {
    private Progress() { }

    /** 文件指纹：大小 + 修改时间（秒）。文件不存在时没有指纹 */
    static String fp(File f) {
        if (f == null || !f.isFile()) return null;
        return f.length() + ":" + (f.lastModified() / 1000);
    }

    private static File fileOf(String key) {
        if (key == null || key.startsWith("http://") || key.startsWith("https://") || key.startsWith("content:")) return null;
        return new File(key);
    }

    /** 看到哪里（毫秒），没看过是 0 */
    /**
     * 这个位置记的是不是现在这个文件：记的时候存了文件指纹（pfp:），对不上就是换成了别的视频（删了重下、改成了以前用过的名字），
     * 不用位置上的旧记录，改按文件指纹找
     */
    static boolean same(SharedPreferences sp, String key, String f) {
        String s = sp.getString("pfp:" + key, null);
        return f == null || s == null || s.equals(f);
    }

    static int pos(SharedPreferences sp, String key) {
        String f = fp(fileOf(key));
        if (same(sp, key, f) && sp.contains("pos:" + key)) return sp.getInt("pos:" + key, 0);
        if (f != null) return sp.getInt("fpos:" + f, 0);
        return same(sp, key, null) ? sp.getInt("pos:" + key, 0) : 0;
    }

    static int pos(SharedPreferences sp, File f) { return pos(sp, f.getAbsolutePath()); }

    /** 总时长（毫秒），不知道是 0 */
    static int dur(SharedPreferences sp, String key) {
        String f = fp(fileOf(key));
        if (same(sp, key, f) && sp.contains("dur:" + key)) return sp.getInt("dur:" + key, 0);
        return f == null ? 0 : sp.getInt("fdur:" + f, 0);
    }

    /** 最后一次看的时间（0 = 没看过）。看完了的也算看过，“看过”里一直有它 */
    static long seen(SharedPreferences sp, String key) {
        String f = fp(fileOf(key));
        long t = same(sp, key, f) ? sp.getLong("seen:" + key, 0) : 0;
        if (t == 0 && f != null) t = sp.getLong("fseen:" + f, 0);
        if (t == 0 && pos(sp, key) > 0) t = 1; // 以前的版本只记了看到哪里
        return t;
    }

    static long seen(SharedPreferences sp, File f) { return seen(sp, f.getAbsolutePath()); }

    /** 看过了（播放超过 5 秒或看完） */
    /** 列表上显示的进度：看到 02:08 / 05:56；看完了（离结尾不到 5 秒）显示“看完了 · 07:00” */
    static String label(int pos, int dur) {
        if (dur > 0 && pos >= dur - 5000) return Tr.t("看完了") + " · " + PlayerActivity.fmt(dur);
        return Tr.t("看到 ") + PlayerActivity.fmt(pos) + (dur > 0 ? " / " + PlayerActivity.fmt(dur) : "");
    }

    static void markSeen(SharedPreferences.Editor e, String key) {
        long now = System.currentTimeMillis();
        e.putLong("seen:" + key, now);
        String f = fp(fileOf(key));
        if (f != null) { e.putLong("fseen:" + f, now); e.putString("pfp:" + key, f); }
    }

    /** 从“看过”里去掉（进度也去掉） */
    static void unseen(SharedPreferences.Editor e, String key) {
        clearPos(e, key);
        e.remove("seen:" + key);
        String f = fp(fileOf(key));
        if (f != null) e.remove("fseen:" + f);
    }

    static int dur(SharedPreferences sp, File f) { return dur(sp, f.getAbsolutePath()); }

    static void putPos(SharedPreferences.Editor e, String key, int p) {
        e.putInt("pos:" + key, p);
        String f = fp(fileOf(key));
        if (f != null) { e.putInt("fpos:" + f, p); e.putString("pfp:" + key, f); }
    }

    static void putDur(SharedPreferences.Editor e, String key, int d) {
        e.putInt("dur:" + key, d);
        String f = fp(fileOf(key));
        if (f != null) e.putInt("fdur:" + f, d);
    }

    /** 以前只按位置记的进度：补记一份按指纹的（只做一次），以后文件挪了位置也找得到 */
    static void migrate(SharedPreferences sp) {
        if (sp.getBoolean("fpMigrated", false)) return;
        SharedPreferences.Editor e = sp.edit();
        for (java.util.Map.Entry<String, ?> en : sp.getAll().entrySet()) {
            String k = en.getKey();
            if (!(en.getValue() instanceof Integer)) continue;
            boolean isPos = k.startsWith("pos:"), isDur = k.startsWith("dur:");
            if (!isPos && !isDur) continue;
            String f = fp(fileOf(k.substring(4)));
            if (f != null) e.putInt((isPos ? "fpos:" : "fdur:") + f, (Integer) en.getValue());
        }
        e.putBoolean("fpMigrated", true).apply();
    }

    /** 从头播 / 看完了：去掉看到哪里（总时长留着） */
    static void clearPos(SharedPreferences.Editor e, String key) {
        e.remove("pos:" + key);
        String f = fp(fileOf(key));
        if (f != null) e.remove("fpos:" + f);
    }

    /** 文件删掉了：进度和时长都去掉（要在删文件之前调用，删了就算不出指纹） */
    static void forget(SharedPreferences.Editor e, String key) {
        unseen(e, key);
        e.remove("dur:" + key);
        String f = fp(fileOf(key));
        if (f != null) e.remove("fdur:" + f);
    }
}
