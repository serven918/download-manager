package com.dm.core;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 一个下载任务。字段和电脑版一致，保存成 JSON。 */
public final class Task {
    public static final String QUEUED = "queued", DOWNLOADING = "downloading", PAUSED = "paused", DONE = "done", ERROR = "error";
    /** 在“删除过”里的：删除前的状态、删除的时间 */
    public transient String wasState;
    public transient long deletedAt;

    public String id;
    public String url;
    public String finalUrl;
    public String dir;
    public String filename;
    public boolean userFilename;
    public int threads = 8;
    public Map<String, String> headers = new LinkedHashMap<>();
    public String kind = "file"; // file / hls
    public String audioUrl;      // 画面和声音分开的视频（Instagram 等）：声音文件的地址，画面下完后把声音合进去
    public volatile long size = -1;
    public Boolean resumable;
    public volatile long downloaded;
    public final List<long[]> segments = new ArrayList<>(); // {start, end, pos}
    public volatile String state = QUEUED;
    public String error = "";
    public long createdAt;
    public long completedAt;
    // HLS
    public int hlsTotal;
    public volatile int hlsDone;
    public long hlsDuration;
    public String hlsResolution = "";
    // 运行时（不保存）
    public volatile double speed;
    public volatile double eta = -1;
    public volatile int activeConnections;
    public volatile String pauseTo;
    public volatile boolean removed; // 已经从列表里删掉（线程可能还没停）

    public synchronized Map<String, Object> toMap() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", id);
        m.put("url", url);
        m.put("finalUrl", finalUrl);
        m.put("dir", dir);
        m.put("filename", filename);
        m.put("userFilename", userFilename);
        m.put("threads", threads);
        m.put("headers", new LinkedHashMap<String, Object>(headers));
        m.put("kind", kind);
        if (audioUrl != null) m.put("audioUrl", audioUrl);
        m.put("size", size);
        m.put("resumable", resumable);
        m.put("downloaded", downloaded);
        List<Object> segs = new ArrayList<>();
        for (long[] s : segments) segs.add(new long[]{s[0], s[1], s[2]});
        m.put("segments", segs);
        m.put("state", state);
        m.put("error", error);
        m.put("createdAt", createdAt);
        m.put("completedAt", completedAt);
        m.put("hlsTotal", hlsTotal);
        m.put("hlsDone", hlsDone);
        m.put("hlsDuration", hlsDuration);
        m.put("hlsResolution", hlsResolution);
        return m;
    }

    @SuppressWarnings("unchecked")
    public static Task fromMap(Map<String, Object> m) {
        Task t = new Task();
        t.id = Json.str(m, "id", java.util.UUID.randomUUID().toString());
        t.url = Json.str(m, "url", "");
        t.audioUrl = Json.str(m, "audioUrl", null);
        t.finalUrl = Json.str(m, "finalUrl", null);
        t.dir = Json.str(m, "dir", "");
        t.filename = Json.str(m, "filename", "download");
        t.userFilename = Json.bool(m, "userFilename", false);
        t.threads = (int) Json.num(m, "threads", 8);
        Object h = m.get("headers");
        if (h instanceof Map) for (Map.Entry<String, Object> e : ((Map<String, Object>) h).entrySet()) t.headers.put(e.getKey(), String.valueOf(e.getValue()));
        t.kind = Json.str(m, "kind", "file");
        t.size = Json.num(m, "size", -1);
        Object r = m.get("resumable");
        t.resumable = r instanceof Boolean ? (Boolean) r : null;
        t.downloaded = Json.num(m, "downloaded", 0);
        Object segs = m.get("segments");
        if (segs instanceof List) {
            for (Object o : (List<Object>) segs) {
                List<Object> a = (List<Object>) o;
                t.segments.add(new long[]{((Number) a.get(0)).longValue(), ((Number) a.get(1)).longValue(), ((Number) a.get(2)).longValue()});
            }
        }
        t.state = Json.str(m, "state", PAUSED);
        t.error = Json.str(m, "error", "");
        t.createdAt = Json.num(m, "createdAt", System.currentTimeMillis());
        t.completedAt = Json.num(m, "completedAt", 0);
        t.hlsTotal = (int) Json.num(m, "hlsTotal", 0);
        t.hlsDone = (int) Json.num(m, "hlsDone", 0);
        t.hlsDuration = Json.num(m, "hlsDuration", 0);
        t.hlsResolution = Json.str(m, "hlsResolution", "");
        return t;
    }

    /** 进度 0~1 */
    public double progress() {
        if (DONE.equals(state)) return 1;
        if ("hls".equals(kind) && hlsTotal > 0) return (double) hlsDone / hlsTotal;
        if (size > 0) return Math.min(1, (double) downloaded / size);
        return 0;
    }

    /** 视频流的总大小只能估算 */
    public long displaySize() {
        if ("hls".equals(kind) && !DONE.equals(state)) {
            if (hlsDone > 0 && hlsTotal > 0) return downloaded / Math.max(1, hlsDone) * hlsTotal;
            return -1;
        }
        return size;
    }
}
