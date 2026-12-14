package com.dm.core;

import java.util.List;

/** 导出书签：Chrome 的书签文件格式（Netscape Bookmark File），Chrome、Edge、Firefox、电脑 DM-player 和 DM 自己都能导入 */
public final class BookmarkExport {
    private BookmarkExport() { }

    private static String h(String s) {
        return String.valueOf(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    /** items：每个是 {名字, 网址} */
    public static String toHtml(List<String[]> items) {
        long now = System.currentTimeMillis() / 1000;
        StringBuilder b = new StringBuilder();
        b.append("<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<!-- This is an automatically generated file. -->\n")
         .append("<META HTTP-EQUIV=\"Content-Type\" CONTENT=\"text/html; charset=UTF-8\">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n")
         .append("    <DT><H3 ADD_DATE=\"").append(now).append("\">DM 书签</H3>\n    <DL><p>\n");
        for (String[] it : items) {
            String title = it[0] == null || it[0].isEmpty() ? it[1] : it[0];
            b.append("        <DT><A HREF=\"").append(h(it[1])).append("\" ADD_DATE=\"").append(now).append("\">").append(h(title)).append("</A>\n");
        }
        return b.append("    </DL><p>\n</DL><p>\n").toString();
    }
}
