package com.dm.core;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 书签局域网同步（手机这边）：和电脑上的 DM-player 在家里的 Wi-Fi 里直接传，不经过任何服务器。
 * 1. 在 Wi-Fi 里广播 “DMSYNC1 FIND 配对码” 到 UDP 47123，电脑核对配对码后回 “DMSYNC1 HERE 端口”
 * 2. 把手机的书签 POST 到 http://电脑:端口/sync（请求头 X-DM-Code 带配对码），电脑合并后发回结果，手机存这份
 * 合并在电脑上做（规则见 player/bmsync.js），两边结果一定一样。
 */
public final class BookmarkSync {
    private BookmarkSync() { }

    public static final int UDP_PORT = 47123;
    private static final Pattern HERE = Pattern.compile("^DMSYNC1 HERE (\\d+)(?: (\\d{4}))?$");

    /** 在 Wi-Fi 里找配对码对得上的电脑；找到返回 “地址:端口”，找不到返回 null */
    public static String find(String code, int timeoutMs, int udpPort) {
        String[] r = search(code, timeoutMs, udpPort);
        return r == null ? null : r[0];
    }

    /**
     * 不用输配对码：找正在等同步的电脑（电脑上点了“和手机同步”、窗口开着）。
     * 找到返回 {“地址:端口”, 配对码}；电脑是旧版本（不回配对码）或找不到返回 null。
     */
    public static String[] findAny(int timeoutMs, int udpPort) {
        String[] r = search("ANY", timeoutMs, udpPort);
        return r == null || r[1] == null ? null : r;
    }

    private static String[] search(String code, int timeoutMs, int udpPort) {
        return searchMsg("DMSYNC1 FIND " + code, timeoutMs, udpPort);
    }

    private static String[] searchMsg(String text, int timeoutMs, int udpPort) {
        try (DatagramSocket s = new DatagramSocket()) {
            s.setBroadcast(true);
            byte[] msg = text.getBytes(StandardCharsets.UTF_8);
            long end = System.currentTimeMillis() + timeoutMs;
            byte[] buf = new byte[256];
            int round = 0;
            while (System.currentTimeMillis() < end) {
                // 每 700 毫秒喊一次（UDP 可能丢）
                for (InetAddress to : targets()) {
                    try { s.send(new DatagramPacket(msg, msg.length, to, udpPort)); } catch (IOException ignored) { /* 这个网卡发不出去 */ }
                }
                round++;
                long until = Math.min(end, System.currentTimeMillis() + 700);
                while (System.currentTimeMillis() < until) {
                    s.setSoTimeout((int) Math.max(1, until - System.currentTimeMillis()));
                    DatagramPacket p = new DatagramPacket(buf, buf.length);
                    try { s.receive(p); } catch (SocketTimeoutException e) { break; }
                    Matcher m = HERE.matcher(new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8).trim());
                    if (m.matches()) return new String[]{p.getAddress().getHostAddress() + ":" + m.group(1), m.group(2)};
                }
            }
            DmLog.w("书签同步：广播 " + round + " 次没找到电脑");
        } catch (IOException e) {
            DmLog.w("书签同步：广播出错 " + e);
        }
        return null;
    }

    /** 要喊的地址：每个网卡的广播地址，再加上 255.255.255.255 */
    static List<InetAddress> targets() {
        Set<InetAddress> out = new LinkedHashSet<>();
        try {
            for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!n.isUp() || n.isLoopback()) continue;
                for (InterfaceAddress a : n.getInterfaceAddresses()) if (a.getBroadcast() != null) out.add(a.getBroadcast());
            }
        } catch (Exception ignored) { /* 读不到网卡就只用 255.255.255.255 */ }
        try { out.add(InetAddress.getByName("255.255.255.255")); } catch (Exception ignored) { /* */ }
        try { out.add(InetAddress.getByName("127.0.0.1")); } catch (Exception ignored) { /* 测试时电脑和手机是同一台 */ }
        return new ArrayList<>(out);
    }

    /** 配对码错了 */
    public static final class WrongCode extends IOException { WrongCode() { super("配对码不对"); } }

    /** 把手机的书签发给电脑，返回合并后的书签（{items:[{title,url}], meta:{url:{t,del}}}） */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> sync(String hostPort, String code, Map<String, Object> mine) throws IOException {
        return sync(hostPort, code, mine, null, null);
    }

    /**
     * 用配对码同步。phoneId 不为空时顺便请求配对：电脑在结果的 "pair" 里给一个密钥（pcId、pcName、key），
     * 以后用 syncPaired 直接同步，电脑上不用点任何东西。
     */
    public static Map<String, Object> sync(String hostPort, String code, Map<String, Object> mine, String phoneId, String phoneName) throws IOException {
        Map<String, String> h = new java.util.LinkedHashMap<>();
        h.put("X-DM-Code", code);
        if (phoneId != null) {
            h.put("X-DM-Pair-Req", phoneId);
            h.put("X-DM-Name", java.net.URLEncoder.encode(phoneName == null ? "手机" : phoneName, "UTF-8"));
        }
        return post(hostPort, Json.write(mine), h, false);
    }

    /** 配对过的：带签名直接同步（密钥不在网上传）；电脑那边取消了配对会抛 PairRejected */
    public static Map<String, Object> syncPaired(String hostPort, String phoneId, String key, Map<String, Object> mine) throws IOException {
        String body = Json.write(mine);
        long ts = System.currentTimeMillis();
        Map<String, String> h = new java.util.LinkedHashMap<>();
        h.put("X-DM-Pair", phoneId);
        h.put("X-DM-Time", String.valueOf(ts));
        h.put("X-DM-Sig", sign(key, ts, body));
        return post(hostPort, body, h, true);
    }

    /** HMAC-SHA256(密钥, 时间 + 换行 + 内容)，和电脑 DM-player 的 bmsync.js 一样 */
    public static String sign(String key, long ts, String body) {
        try {
            javax.crypto.Mac mac = javax.crypto.Mac.getInstance("HmacSHA256");
            mac.init(new javax.crypto.spec.SecretKeySpec(key.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] d = mac.doFinal((ts + "\n" + body).getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte x : d) sb.append(String.format("%02x", x));
            return sb.toString();
        } catch (Exception e) { throw new IllegalStateException(e); }
    }

    /** 找配对过的电脑：电脑开着 DM-player（缩在托盘里也行）就会回应；找到返回 “地址:端口” */
    public static String findPaired(String phoneId, int timeoutMs, int udpPort) {
        String[] r = searchMsg("DMSYNC1 FINDP " + phoneId, timeoutMs, udpPort);
        return r == null ? null : r[0];
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> post(String hostPort, String body, Map<String, String> headers, boolean paired) throws IOException {
        URL url = new URL("http://" + hostPort + "/sync");
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        c.setConnectTimeout(5000);
        c.setReadTimeout(15000);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        for (Map.Entry<String, String> e : headers.entrySet()) c.setRequestProperty(e.getKey(), e.getValue());
        try {
            try (OutputStream o = c.getOutputStream()) { o.write(body.getBytes(StandardCharsets.UTF_8)); }
            int st = c.getResponseCode();
            if (st == 403) { if (paired) throw new PairRejected(); throw new WrongCode(); }
            if (st != 200) throw new IOException("电脑返回 " + st);
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] b = new byte[65536];
                for (int n; (n = in.read(b)) > 0; ) bo.write(b, 0, n);
            }
            Object r = Json.parse(bo.toString("UTF-8"));
            if (!(r instanceof Map) || !(((Map<String, Object>) r).get("items") instanceof List)) throw new IOException("电脑发回的内容不对");
            return (Map<String, Object>) r;
        } finally {
            c.disconnect();
        }
    }

    /** 电脑那边取消了配对（或者换了电脑）：要重新用配对码 */
    public static final class PairRejected extends IOException { PairRejected() { super("电脑那边已经取消配对"); } }
}
