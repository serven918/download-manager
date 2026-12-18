package com.dm.core;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 内网快传（安卓 DM 播放器 ⇄ 电脑 DM-player）：同一个 Wi-Fi 里直接传文件，不经过任何服务器。和电脑 player/quicktransfer.js 规则一样。
 * 1. 打开“快传”时开始等待（关掉就停止）：一个 HTTP 端口收文件，UDP 47124 回应“找设备”
 * 2. 找设备：广播 “DMQT1 FIND”，开着快传的设备回 “DMQT1 HERE 端口 pc|phone 名字(URL 编码)”
 * 3. 发文件：POST /offer {from, files:[{name,size}]} → 对方问要不要接收；同意回 {ok:true, token}，不要回 403
 *    然后每个文件 POST /file?token=…&i=序号（内容就是文件本身），最后 POST /done?token=…
 */
public final class QuickTransfer {
    public static final int UDP_PORT = 47124;
    private static final int ASK_TIMEOUT_MS = 120 * 1000;

    public static final class FileInfo {
        public final String name; public final long size;
        public FileInfo(String name, long size) { this.name = name; this.size = size; }
    }
    public static final class Device {
        public final String host, kind, name; public final int port;
        Device(String host, int port, String kind, String name) { this.host = host; this.port = port; this.kind = kind; this.name = name; }
    }
    /** 接收这边的事情：ask 会在后台线程里调用，返回前可以等用户点按钮 */
    public interface Listener {
        boolean ask(String from, List<FileInfo> files, String ip);
        void progress(String from, String name, long got, long size);
        void file(File f, String from);
        void done(String from, int count);
    }
    /** 要发的一个文件：名字、大小、打开内容 */
    public interface Source {
        String name();
        long size();
        InputStream open() throws IOException;
    }
    public interface SendProgress { void on(int i, int count, String name, long totalSent, long total); }
    public static final class Result {
        public final boolean ok, refused; public final int sent;
        /** 还没和对方配对：要先配对（peerName：对方的名字） */
        public boolean needPair, stopped; public String peerId = "", peerName = "";
        Result(boolean ok, boolean refused, int sent) { this.ok = ok; this.refused = refused; this.sent = sent; }
    }
    /** 发送时的暂停、停止（界面上点按钮改它） */
    public static final class Control { public volatile boolean paused, stopped; }

    /** 配对记录（和电脑 quicktransfer.js 的 pairStore 一样）：自己的编号、和每个对方共用的密钥 */
    public interface Pairs {
        String id();
        /** 和这个对方的密钥，没配对过返回 null */
        String key(String peerId);
        void add(String peerId, String name, String key);
        void remove(String peerId);
    }
    /** 别人点了“连接”：显示 4 位配对码（code 是 null = 收起）；连好了 */
    public interface PairListener {
        void pairCode(String code, String from);
        void paired(String from);
    }
    private Pairs pairs;
    private PairListener pairListener;
    private final Map<String, Long> blocked = Collections.synchronizedMap(new HashMap<>()); // 拒绝过的：对方编号 → 到什么时候之前不能再来
    private volatile String[] pending; // 正在连接：{对方编号, 名字, 配对码, 错了几次, 时间}
    private static final long PAIR_TIMEOUT_MS = 3 * 60 * 1000;
    /** 点了“拒绝”：这次的配对码作废，3 分钟内它不能再来 */
    public void rejectPair() {
        String[] pd = pending;
        if (pd != null) { blocked.put(pd[0], System.currentTimeMillis() + BLOCK_MS); DmLog.w("快传：拒绝了 " + pd[1] + " 的连接"); }
        pending = null;
        if (pairListener != null) pairListener.pairCode(null, pd == null ? "" : pd[1]);
    }
    public static final long BLOCK_MS = 3 * 60 * 1000; // 拒绝配对后 3 分钟内不能再来
    /** 只收配对过的设备发来的文件 */
    public void setPairs(Pairs p, PairListener l) { pairs = p; pairListener = l; }

    static String sign(String key, long ts, String body) {
        try {
            javax.crypto.Mac m = javax.crypto.Mac.getInstance("HmacSHA256");
            m.init(new javax.crypto.spec.SecretKeySpec(key.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] d = m.doFinal((ts + "\n" + body).getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format(Locale.ROOT, "%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }
    static String randomHex(int n) {
        byte[] b = new byte[n];
        new SecureRandom().nextBytes(b);
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format(Locale.ROOT, "%02x", x));
        return sb.toString();
    }

    private final String name, kind;
    private final File dir;
    private final Listener listener;
    private ServerSocket server;
    private DatagramSocket udp;
    private volatile boolean stopped;
    private final Map<String, Offer> offers = Collections.synchronizedMap(new HashMap<>());
    public int port;
    public boolean udpOk;

    private static final class Offer {
        final List<FileInfo> files; final String from; final Set<Integer> got = Collections.synchronizedSet(new HashSet<>());
        Offer(List<FileInfo> files, String from) { this.files = files; this.from = from; }
    }

    public QuickTransfer(String name, String kind, File dir, Listener listener) {
        this.name = name; this.kind = kind; this.dir = dir; this.listener = listener;
    }

    public void start() throws IOException { start(UDP_PORT); }

    public void start(int udpPort) throws IOException {
        server = new ServerSocket(0);
        port = server.getLocalPort();
        Thread t = new Thread(this::acceptLoop, "DM-快传");
        t.setDaemon(true);
        t.start();
        try {
            udp = new DatagramSocket(null);
            udp.setReuseAddress(true);
            udp.bind(new InetSocketAddress(udpPort));
            udpOk = true;
            Thread u = new Thread(this::udpLoop, "DM-快传-找设备");
            u.setDaemon(true);
            u.start();
        } catch (IOException e) {
            udpOk = false; // 自动发现用不了：对方手动填地址
        }
    }

    public void stop() {
        stopped = true;
        try { if (server != null) server.close(); } catch (IOException ignored) { }
        if (udp != null) udp.close();
    }

    private void udpLoop() {
        byte[] buf = new byte[512];
        while (!stopped) {
            try {
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                udp.receive(p);
                String s = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8).trim();
                if (!s.startsWith("DMQT1 FIND")) continue;
                byte[] r = ("DMQT1 HERE " + port + " " + kind + " " + URLEncoder.encode(name, "UTF-8").replace("+", "%20")).getBytes(StandardCharsets.UTF_8);
                udp.send(new DatagramPacket(r, r.length, p.getAddress(), p.getPort()));
            } catch (IOException e) {
                if (stopped) return;
            }
        }
    }

    private void acceptLoop() {
        while (!stopped) {
            try {
                Socket s = server.accept();
                Thread t = new Thread(() -> handle(s), "DM-快传-接收");
                t.setDaemon(true);
                t.start();
            } catch (IOException e) {
                if (stopped) return;
            }
        }
    }

    // ---------- 收 ----------
    private void handle(Socket s) {
        try (Socket sock = s) {
            sock.setSoTimeout(30 * 60 * 1000); // 对方暂停发送时连接一直连着，等久一点
            InputStream in = new BufferedInputStream(sock.getInputStream());
            OutputStream out = sock.getOutputStream();
            String line = readLine(in);
            if (line == null) return;
            String[] rl = line.split(" ");
            Map<String, String> h = new HashMap<>();
            for (String l; (l = readLine(in)) != null && !l.isEmpty(); ) {
                int c = l.indexOf(':');
                if (c > 0) h.put(l.substring(0, c).trim().toLowerCase(Locale.ROOT), l.substring(c + 1).trim());
            }
            if (rl.length < 2 || !"POST".equals(rl[0])) { reply(out, 404, "{\"error\":\"not found\"}"); return; }
            String target = rl[1], path = target, query = "";
            int q = target.indexOf('?');
            if (q >= 0) { path = target.substring(0, q); query = target.substring(q + 1); }
            Map<String, String> qs = parseQuery(query);
            long len = -1;
            try { len = Long.parseLong(h.getOrDefault("content-length", "-1")); } catch (NumberFormatException ignored) { }
            if ("/hello".equals(path)) {
                reply(out, 200, new JSONObject().put("id", pairs != null ? pairs.id() : "").put("name", name).put("kind", kind).toString());
                return;
            }
            if (("/pair-req".equals(path) || "/pair".equals(path)) && pairs != null) {
                // 别人点了“连接”：这边弹出 4 位配对码（可以点“拒绝”），对方输入配对码就连好；拒绝的话 3 分钟内它不能再来
                if (len < 0 || len > 4096) { reply(out, 400, "{\"error\":\"bad\"}"); return; }
                JSONObject o;
                try { o = new JSONObject(new String(readN(in, (int) len), StandardCharsets.UTF_8)); } catch (Exception e) { reply(out, 400, "{\"error\":\"bad\"}"); return; }
                String pid = o.optString("id", ""), from = o.optString("name", "");
                if (pid.length() > 64) pid = pid.substring(0, 64);
                if (from.length() > 60) from = from.substring(0, 60);
                if (from.isEmpty()) from = "对方";
                if (pid.isEmpty()) { reply(out, 400, "{\"error\":\"bad\"}"); return; }
                Long until = blocked.get(pid);
                boolean isReq = "/pair-req".equals(path);
                if (until != null && until > System.currentTimeMillis()) { reply(out, 403, "{\"error\":\"" + (isReq ? "blocked" : "rejected") + "\",\"wait\":" + ((until - System.currentTimeMillis()) / 1000 + 1) + "}"); return; }
                if (isReq) {
                    String code = newPairCode();
                    pending = new String[]{pid, from, code, "0", String.valueOf(System.currentTimeMillis())};
                    DmLog.w("快传：" + from + " 要连接");
                    if (pairListener != null) pairListener.pairCode(code, from);
                    reply(out, 200, "{\"ok\":true}");
                    return;
                }
                String[] pd = pending;
                if (pd == null || !pd[0].equals(pid) || System.currentTimeMillis() - Long.parseLong(pd[4]) > PAIR_TIMEOUT_MS) { reply(out, 403, "{\"error\":\"expired\"}"); return; }
                if (!pd[2].equals(o.optString("code", "").trim())) {
                    int w = Integer.parseInt(pd[3]) + 1;
                    if (w >= 5) { pending = null; if (pairListener != null) pairListener.pairCode(null, pd[1]); reply(out, 403, "{\"error\":\"expired\"}"); return; }
                    pd[3] = String.valueOf(w);
                    reply(out, 403, "{\"error\":\"code\"}");
                    return;
                }
                pending = null;
                String key = randomHex(24);
                pairs.add(pid, pd[1], key);
                if (pairListener != null) { pairListener.pairCode(null, pd[1]); pairListener.paired(pd[1]); }
                DmLog.w("快传：和 " + pd[1] + " 连好了");
                reply(out, 200, new JSONObject().put("ok", true).put("key", key).put("id", pairs.id()).put("name", name).toString());
                return;
            }
            if ("/offer".equals(path)) { handleOffer(in, out, len, sock.getInetAddress().getHostAddress(), h); return; }
            Offer offer = offers.get(qs.getOrDefault("token", ""));
            if (offer == null) { reply(out, 403, "{\"error\":\"token\"}"); return; }
            if ("/file".equals(path)) { handleFile(in, out, len, offer, qs); return; }
            if ("/done".equals(path)) {
                offers.remove(qs.get("token"));
                listener.done(offer.from, offer.got.size());
                reply(out, 200, "{\"ok\":true}");
                return;
            }
            reply(out, 404, "{\"error\":\"not found\"}");
        } catch (Exception e) {
            DmLog.w("快传：接收出错 " + e);
        }
    }

    private void handleOffer(InputStream in, OutputStream out, long len, String ip, Map<String, String> h) throws IOException {
        if (len < 0 || len > 1024 * 1024) { reply(out, 400, "{\"error\":\"bad\"}"); return; }
        String body = new String(readN(in, (int) len), StandardCharsets.UTF_8);
        List<FileInfo> files = new ArrayList<>();
        String from;
        try {
            JSONObject o = new JSONObject(body);
            from = o.optString("from", "");
            JSONArray a = o.optJSONArray("files");
            for (int i = 0; a != null && i < a.length() && i < 500; i++) {
                JSONObject f = a.getJSONObject(i);
                files.add(new FileInfo(safeName(f.optString("name")), Math.max(0, f.optLong("size"))));
            }
        } catch (Exception e) { reply(out, 400, "{\"error\":\"bad\"}"); return; }
        if (files.isEmpty()) { reply(out, 400, "{\"error\":\"no files\"}"); return; }
        if (from.length() > 60) from = from.substring(0, 60);
        if (from.isEmpty()) from = "对方";
        // 只收配对过的设备发来的
        if (pairs != null) {
            String pid = h.getOrDefault("x-dm-pair", ""), sig = h.getOrDefault("x-dm-sig", "");
            long ts = 0;
            try { ts = Long.parseLong(h.getOrDefault("x-dm-time", "0")); } catch (NumberFormatException ignored) { }
            String key = pid.isEmpty() ? null : pairs.key(pid);
            if (key == null || ts == 0 || Math.abs(System.currentTimeMillis() - ts) > 10 * 60 * 1000 || !java.security.MessageDigest.isEqual(sig.getBytes(StandardCharsets.UTF_8), sign(key, ts, body).getBytes(StandardCharsets.UTF_8))) {
                DmLog.w("快传：" + from + " 没有配对，不收");
                reply(out, 403, "{\"ok\":false,\"error\":\"pair\"}");
                return;
            }
        }
        DmLog.w("快传：" + from + " 想发来 " + files.size() + " 个文件");
        boolean yes;
        try { yes = listener.ask(from, files, ip); } catch (Exception e) { yes = false; }
        if (!yes) { DmLog.w("快传：没有接收"); reply(out, 403, "{\"ok\":false}"); return; }
        byte[] tb = new byte[16];
        new SecureRandom().nextBytes(tb);
        StringBuilder token = new StringBuilder();
        for (byte b : tb) token.append(String.format(Locale.ROOT, "%02x", b));
        offers.put(token.toString(), new Offer(files, from));
        reply(out, 200, "{\"ok\":true,\"token\":\"" + token + "\"}");
    }

    private void handleFile(InputStream in, OutputStream out, long len, Offer offer, Map<String, String> qs) throws IOException {
        int i;
        try { i = Integer.parseInt(qs.getOrDefault("i", "-1")); } catch (NumberFormatException e) { i = -1; }
        if (i < 0 || i >= offer.files.size() || !offer.got.add(i) || len < 0) { reply(out, 400, "{\"error\":\"index\"}"); return; }
        FileInfo f = offer.files.get(i);
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        File dest = unique(dir, f.name), tmp = new File(dest.getPath() + ".dmqt");
        long got = 0, last = 0;
        boolean ok = false;
        try (OutputStream fo = new FileOutputStream(tmp)) {
            byte[] buf = new byte[64 * 1024];
            while (got < len) {
                int n = in.read(buf, 0, (int) Math.min(buf.length, len - got));
                if (n < 0) break;
                fo.write(buf, 0, n);
                got += n;
                long now = System.currentTimeMillis();
                if (now - last > 300) { last = now; listener.progress(offer.from, f.name, got, f.size); }
            }
            ok = got == len && (f.size == 0 || got == f.size);
        } finally {
            if (!ok) { //noinspection ResultOfMethodCallIgnored
                tmp.delete(); offer.got.remove(i); }
        }
        if (!ok) { reply(out, 400, "{\"error\":\"size\"}"); return; }
        if (!tmp.renameTo(dest)) { //noinspection ResultOfMethodCallIgnored
            tmp.delete(); offer.got.remove(i); reply(out, 500, "{\"error\":\"rename\"}"); return; }
        listener.progress(offer.from, f.name, got, got);
        listener.file(dest, offer.from);
        DmLog.w("快传：收到 " + dest.getName() + " " + got);
        reply(out, 200, "{\"ok\":true}");
    }

    // ---------- 找设备 ----------
    public static List<Device> find(int timeoutMs, int udpPort, String... extraHosts) {
        Map<String, Device> found = new LinkedHashMap<>();
        try (DatagramSocket s = new DatagramSocket()) {
            s.setBroadcast(true);
            byte[] ping = "DMQT1 FIND".getBytes(StandardCharsets.UTF_8);
            List<InetAddress> to = new ArrayList<>();
            to.add(InetAddress.getByName("255.255.255.255"));
            try {
                for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                    if (!ni.isUp() || ni.isLoopback()) continue;
                    for (InterfaceAddress ia : ni.getInterfaceAddresses()) if (ia.getBroadcast() != null) to.add(ia.getBroadcast());
                }
            } catch (Exception ignored) { }
            for (String h : extraHosts) try { to.add(InetAddress.getByName(h)); } catch (Exception ignored) { }
            for (InetAddress a : to) try { s.send(new DatagramPacket(ping, ping.length, a, udpPort)); } catch (IOException ignored) { }
            long end = System.currentTimeMillis() + timeoutMs;
            byte[] buf = new byte[512];
            while (true) {
                long left = end - System.currentTimeMillis();
                if (left <= 0) break;
                s.setSoTimeout((int) left);
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                try { s.receive(p); } catch (SocketTimeoutException e) { break; }
                String[] m = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8).trim().split(" ");
                if (m.length < 4 || !"DMQT1".equals(m[0]) || !"HERE".equals(m[1])) continue;
                String host = p.getAddress().getHostAddress();
                String nm;
                try { nm = m.length > 4 ? URLDecoder.decode(m[4], "UTF-8") : host; } catch (Exception e) { nm = host; }
                try { found.put(host + ":" + m[2], new Device(host, Integer.parseInt(m[2]), m[3], nm.isEmpty() ? host : nm)); } catch (NumberFormatException ignored) { }
            }
        } catch (IOException ignored) { }
        return new ArrayList<>(found.values());
    }

    // ---------- 发 ----------
    /** 把“上传日志”的密钥发给电脑（用户在手机上点了“发给电脑”）；电脑收下返回 true */
    public static boolean sendKey(String host, int port, String from, String token) {
        try {
            byte[] bb = new JSONObject().put("from", from).put("token", token).toString().getBytes(StandardCharsets.UTF_8);
            HttpURLConnection c = (HttpURLConnection) new URL("http://" + host + ":" + port + "/logkey").openConnection();
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setConnectTimeout(5000);
            c.setReadTimeout(8000);
            c.setRequestProperty("Content-Type", "application/json");
            c.setFixedLengthStreamingMode(bb.length);
            try (OutputStream o = c.getOutputStream()) { o.write(bb); }
            int code = c.getResponseCode();
            c.disconnect();
            return code == 200;
        } catch (Exception e) {
            return false;
        }
    }

    /** 发一个小请求，返回 {状态码, 回来的内容} */
    static Object[] post(String host, int port, String path, String body) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL("http://" + host + ":" + port + path).openConnection();
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setConnectTimeout(8000);
        c.setReadTimeout(15000);
        c.setRequestProperty("Content-Type", "application/json");
        byte[] bb = body.getBytes(StandardCharsets.UTF_8);
        c.setFixedLengthStreamingMode(bb.length);
        try (OutputStream o = c.getOutputStream()) { o.write(bb); }
        int code = c.getResponseCode();
        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        String r = in == null ? "" : new String(readAll(in), StandardCharsets.UTF_8);
        c.disconnect();
        return new Object[]{code, r};
    }
    private static JSONObject json(String s) { try { return new JSONObject(s); } catch (Exception e) { return new JSONObject(); } }

    /** 问对方是谁：{编号, 名字}；连不上抛错 */
    public static String[] hello(String host, int port) throws IOException {
        JSONObject hi = json((String) post(host, port, "/hello", "")[1]);
        return new String[]{hi.optString("id"), hi.optString("name")};
    }

    /** 配对的结果 */
    public static final class PairResult {
        public boolean ok, rejected, blocked, busy, timeout, wrong; public int wait; public String name = "";
    }
    /** 请对方配对：对方点“接受”就配好；“拒绝”的话 3 分钟内不能再来（等对方点，最多 2 分钟多） */
    /** 4 位配对码（两边屏幕上都显示，用来确认是同一台设备，不用输入） */
    public static String newPairCode() { return String.format(Locale.ROOT, "%04d", new SecureRandom().nextInt(10000)); }

    /** 请对方弹出配对码：ok；3 分钟内被拒绝过 blocked（wait 秒） */
    public static PairResult pairRequest(String host, int port, Pairs pairs, String name) throws IOException {
        Object[] r;
        try { r = post(host, port, "/pair-req", new JSONObject().put("id", pairs.id()).put("name", name).toString()); } catch (org.json.JSONException e) { throw new IOException(e.getMessage()); }
        int st = (Integer) r[0];
        if (st == 404) throw new IOException("对方的 DM 版本太旧，请先更新");
        JSONObject o = json((String) r[1]);
        PairResult pr = new PairResult();
        pr.ok = st == 200 && o.optBoolean("ok");
        pr.blocked = "blocked".equals(o.optString("error"));
        pr.wait = o.optInt("wait");
        return pr;
    }
    /** 输入对方屏幕上的配对码：ok = 连好了；wrong = 码不对；rejected = 对方点了拒绝；其他 = 作废了（超时、错太多次） */
    public static PairResult pairConfirm(String host, int port, Pairs pairs, String name, String code) throws IOException {
        Object[] r;
        try { r = post(host, port, "/pair", new JSONObject().put("id", pairs.id()).put("name", name).put("code", code == null ? "" : code.trim()).toString()); } catch (org.json.JSONException e) { throw new IOException(e.getMessage()); }
        JSONObject o = json((String) r[1]);
        PairResult pr = new PairResult();
        if ((Integer) r[0] == 200 && o.optBoolean("ok") && !o.optString("key").isEmpty() && !o.optString("id").isEmpty()) {
            pairs.add(o.optString("id"), o.optString("name", ""), o.optString("key"));
            pr.ok = true;
            pr.name = o.optString("name", "");
            return pr;
        }
        String e = o.optString("error");
        pr.wrong = "code".equals(e);
        pr.rejected = "rejected".equals(e);
        pr.timeout = !pr.wrong && !pr.rejected;
        pr.wait = o.optInt("wait");
        return pr;
    }

    public static Result send(String host, int port, String from, List<Source> files, SendProgress cb) throws IOException { return send(host, port, from, null, files, cb); }

    /** pairs 不是 null：先问对方是谁，配对过才发（带签名）；没配对过返回 needPair */
    public static Result send(String host, int port, String from, Pairs pairs, List<Source> files, SendProgress cb) throws IOException { return send(host, port, from, pairs, files, cb, new Control()); }

    public static Result send(String host, int port, String from, Pairs pairs, List<Source> files, SendProgress cb, Control ctl) throws IOException {
        JSONArray a = new JSONArray();
        long total = 0;
        try {
            for (Source f : files) { a.put(new JSONObject().put("name", f.name()).put("size", f.size())); total += f.size(); }
            String body = new JSONObject().put("from", from).put("files", a).toString();
            String peerKey = null;
            if (pairs != null) {
                JSONObject hi = json((String) post(host, port, "/hello", "")[1]);
                peerKey = hi.optString("id").isEmpty() ? null : pairs.key(hi.optString("id"));
                if (peerKey == null) { Result nr = new Result(false, false, 0); nr.needPair = true; nr.peerId = hi.optString("id"); nr.peerName = hi.optString("name"); return nr; }
            }
            HttpURLConnection c = (HttpURLConnection) new URL("http://" + host + ":" + port + "/offer").openConnection();
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setConnectTimeout(8000);
            c.setReadTimeout(ASK_TIMEOUT_MS + 10000);
            c.setRequestProperty("Content-Type", "application/json");
            if (pairs != null) {
                long ts = System.currentTimeMillis();
                c.setRequestProperty("X-DM-Pair", pairs.id());
                c.setRequestProperty("X-DM-Time", String.valueOf(ts));
                c.setRequestProperty("X-DM-Sig", sign(peerKey, ts, body));
            }
            byte[] bb = body.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(bb.length);
            try (OutputStream o = c.getOutputStream()) { o.write(bb); }
            int code = c.getResponseCode();
            if (code == 403) {
                InputStream es = c.getErrorStream();
                JSONObject eo = json(es == null ? "" : new String(readAll(es), StandardCharsets.UTF_8));
                if (pairs != null && "pair".equals(eo.optString("error"))) {
                    // 对方那边没有这个配对了（重装、取消配对）：这边也删掉，重新配
                    JSONObject hi = json((String) post(host, port, "/hello", "")[1]);
                    if (!hi.optString("id").isEmpty()) pairs.remove(hi.optString("id"));
                    Result nr = new Result(false, false, 0); nr.needPair = true; nr.peerId = hi.optString("id"); nr.peerName = hi.optString("name"); return nr;
                }
                return new Result(false, true, 0);
            }
            if (code != 200) throw new IOException("对方出错了（" + code + "）");
            String token = new JSONObject(new String(readAll(c.getInputStream()), StandardCharsets.UTF_8)).optString("token");
            if (token.isEmpty()) throw new IOException("对方没有回应");
            long sentAll = 0;
            int sent = 0;
            for (int i = 0; i < files.size(); i++) {
                if (ctl.stopped) break;
                Source f = files.get(i);
                HttpURLConnection fc = (HttpURLConnection) new URL("http://" + host + ":" + port + "/file?token=" + token + "&i=" + i).openConnection();
                fc.setRequestMethod("POST");
                fc.setDoOutput(true);
                fc.setConnectTimeout(8000);
                fc.setReadTimeout(60000);
                fc.setRequestProperty("Content-Type", "application/octet-stream");
                fc.setFixedLengthStreamingMode(f.size());
                long mine = 0, last = 0;
                try {
                try (InputStream in = f.open(); OutputStream o = fc.getOutputStream()) {
                    byte[] buf = new byte[64 * 1024];
                    for (int n; (n = in.read(buf)) > 0; ) {
                        // 暂停：停在这里不往下发；停止：断开，对方删掉没收完的这个
                        while (ctl.paused && !ctl.stopped) { try { Thread.sleep(150); } catch (InterruptedException ie) { ctl.stopped = true; } }
                        if (ctl.stopped) { fc.disconnect(); break; }
                        o.write(buf, 0, n);
                        mine += n;
                        long now = System.currentTimeMillis();
                        if (cb != null && now - last > 250) { last = now; cb.on(i, files.size(), f.name(), sentAll + mine, total); }
                    }
                }
                } catch (IOException e) {
                    if (ctl.stopped) break; // 点了停止：没写完就断开了
                    throw e;
                }
                if (ctl.stopped) break;
                if (fc.getResponseCode() != 200) throw new IOException("对方没收好“" + f.name() + "”（" + fc.getResponseCode() + "）");
                readAll(fc.getInputStream());
                sentAll += f.size();
                sent++;
                if (cb != null) cb.on(i, files.size(), f.name(), sentAll, total);
            }
            try {
                HttpURLConnection dc = (HttpURLConnection) new URL("http://" + host + ":" + port + "/done?token=" + token).openConnection();
                dc.setRequestMethod("POST");
                dc.setDoOutput(true);
                dc.setFixedLengthStreamingMode(0);
                dc.getOutputStream().close();
                dc.getResponseCode();
            } catch (IOException ignored) { }
            if (ctl.stopped) { Result sr = new Result(false, false, sent); sr.stopped = true; return sr; }
            return new Result(true, false, sent);
        } catch (org.json.JSONException e) {
            throw new IOException("对方回的内容看不懂");
        }
    }

    // ---------- 小工具 ----------
    public static String safeName(String n) {
        String s = n == null ? "" : n;
        s = s.substring(Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1).replaceAll("[\\x00-\\x1f<>:\"|?*]", "_").trim();
        if (s.length() > 200) s = s.substring(0, 200);
        return s.isEmpty() || ".".equals(s) || "..".equals(s) ? "file" : s;
    }

    static File unique(File dir, String name) {
        File f = new File(dir, name);
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name, ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 1; f.exists(); i++) f = new File(dir, stem + " (" + i + ")" + ext);
        return f;
    }

    /** 本机在 Wi-Fi 里的地址（给对方手动填用） */
    public static List<String> lanIPs() {
        List<String> out = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress a = ia.getAddress();
                    if (a instanceof java.net.Inet4Address && !a.isLinkLocalAddress()) out.add(a.getHostAddress());
                }
            }
        } catch (Exception ignored) { }
        return out;
    }

    private static Map<String, String> parseQuery(String q) {
        Map<String, String> m = new HashMap<>();
        for (String p : q.split("&")) {
            int e = p.indexOf('=');
            if (e <= 0) continue;
            try { m.put(URLDecoder.decode(p.substring(0, e), "UTF-8"), URLDecoder.decode(p.substring(e + 1), "UTF-8")); } catch (Exception ignored) { }
        }
        return m;
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        for (int c; (c = in.read()) >= 0; ) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (b.size() > 8192) throw new IOException("line too long");
        }
        return b.size() == 0 && in.available() < 0 ? null : b.toString("UTF-8");
    }

    private static byte[] readN(InputStream in, int n) throws IOException {
        byte[] b = new byte[n];
        int off = 0;
        while (off < n) { int r = in.read(b, off, n - off); if (r < 0) throw new IOException("对方断开了"); off += r; }
        return b;
    }

    private static byte[] readAll(InputStream in) throws IOException {
        try (InputStream x = in) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = x.read(buf)) > 0; ) b.write(buf, 0, n);
            return b.toByteArray();
        }
    }

    private static void reply(OutputStream out, int status, String json) throws IOException {
        byte[] b = json.getBytes(StandardCharsets.UTF_8);
        String head = "HTTP/1.1 " + status + (status == 200 ? " OK" : " Error") + "\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: " + b.length + "\r\nConnection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.UTF_8));
        out.write(b);
        out.flush();
    }
}
