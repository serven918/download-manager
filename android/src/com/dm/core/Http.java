package com.dm.core;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Map;

/** 打开 HTTP 连接：带上请求头，自己处理跳转（HttpURLConnection 不会从 http 跳到 https）。 */
public final class Http {
    private Http() {}

    public static final int CONNECT_TIMEOUT = 20000;
    public static final int READ_TIMEOUT = 30000; // 30 秒没有数据算超时，会自动重连

    public static class HttpError extends IOException {
        public final int status;
        public HttpError(int status) {
            super(message(status));
            this.status = status;
        }
        /** 出错说明：被拒绝、找不到时说清楚原因和怎么办（电脑 DM 的 downloader.js 里是同样的话） */
        public static String message(int status) {
            String m = "服务器返回 HTTP " + status;
            if (status == 401 || status == 403) return m + "：网站拒绝了下载。下载链接可能已经过期，或者网站只允许在它自己的页面里下载：回到网页重新点一次下载链接试试";
            if (status == 404 || status == 410) return m + "：文件不存在或已被删除";
            return m;
        }
        public boolean fatal() { return status == 401 || status == 403 || status == 404 || status == 410; }
    }

    public static HttpURLConnection open(String url, Map<String, String> headers, String range) throws IOException {
        String cur = url;
        for (int hop = 0; hop < 10; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(cur).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(CONNECT_TIMEOUT);
            c.setReadTimeout(READ_TIMEOUT);
            c.setRequestProperty("User-Agent", Util.DEFAULT_UA);
            c.setRequestProperty("Accept-Encoding", "identity");
            if (headers != null) {
                for (Map.Entry<String, String> e : headers.entrySet()) {
                    if (e.getValue() != null && !e.getValue().isEmpty()) c.setRequestProperty(e.getKey(), e.getValue());
                }
            }
            if (range != null) c.setRequestProperty("Range", range);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) {
                cur = new URL(new URL(cur), c.getHeaderField("Location")).toString();
                c.disconnect();
                continue;
            }
            if (code >= 400) {
                c.disconnect();
                throw new HttpError(code);
            }
            return c;
        }
        throw new IOException("跳转次数太多");
    }

    /** 把网络错误翻译成看得懂的话 */
    public static String friendly(Throwable e) {
        if (e == null) return "未知错误";
        String n = e.getClass().getSimpleName();
        String m = e.getMessage() == null ? "" : e.getMessage();
        if (e instanceof HttpError) return m;
        if (n.contains("UnknownHost")) return "找不到服务器（域名解析失败），请检查网址或网络";
        if (n.contains("SocketTimeout")) return "连接超时";
        if (n.contains("ConnectException")) return "无法连接服务器";
        if (n.contains("SSL") || m.contains("Certificate")) return "安全连接失败（证书问题）";
        if (m.contains("ENOSPC") || m.contains("No space")) return "手机存储空间不足";
        return m.isEmpty() ? n : m;
    }
}
