package com.dm.core;

import java.io.File;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** 运行日志：记下关键操作和出错，用户可以在“关于 DM”里导出发给开发者。只存在手机上，不会上传。 */
public final class DmLog {
    private static File file;
    private static final long MAX = 512 * 1024; // 超过 512 KB 就把旧的挪到 .old，只留两份

    private DmLog() { }

    public static synchronized void init(File dir) {
        dir.mkdirs();
        file = new File(dir, "dm-log.txt");
    }

    public static File file() { return file; }

    public static synchronized void w(String msg) {
        if (file == null) return;
        try {
            if (file.length() > MAX) {
                File old = new File(file.getParentFile(), "dm-log.old.txt");
                old.delete();
                file.renameTo(old);
            }
            String line = new SimpleDateFormat("MM-dd HH:mm:ss.SSS", Locale.ROOT).format(new Date()) + " [" + Thread.currentThread().getName() + "] " + msg + "\n";
            try (FileOutputStream o = new FileOutputStream(file, true)) { o.write(line.getBytes(StandardCharsets.UTF_8)); }
        } catch (Throwable ignored) { }
    }

    public static void e(String msg, Throwable t) {
        StringWriter sw = new StringWriter();
        t.printStackTrace(new PrintWriter(sw));
        w(msg + "：" + sw);
    }

    /** 任务的简要信息（不记链接里的参数，只记网站） */
    public static String brief(Task t) {
        String host = "";
        try { host = new java.net.URL(t.url).getHost(); } catch (Exception ignored) { }
        return "任务[" + t.id + "] " + t.filename + " 状态=" + t.state + " 类型=" + t.kind + " 已下=" + t.downloaded + " 大小=" + t.size
                + " 网站=" + host + (t.error == null || t.error.isEmpty() ? "" : " 错误=" + t.error) + (t.removed ? " 已删" : "");
    }
}
