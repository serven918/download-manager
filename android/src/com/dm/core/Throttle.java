package com.dm.core;

/** 令牌桶限速（所有下载线程共用，实现全局限速）。rate 为 字节/秒，0 表示不限速。 */
public final class Throttle {
    private double rate;
    private double tokens;
    private long last = System.nanoTime();

    public Throttle(long rate) { setRate(rate); }

    public synchronized void setRate(long r) {
        rate = Math.max(0, r);
        tokens = Math.min(rate, 256 * 1024);
        last = System.nanoTime();
    }

    public void consume(int bytes) {
        long waitMs;
        synchronized (this) {
            if (rate <= 0) return;
            long now = System.nanoTime();
            tokens = Math.min(rate, tokens + (now - last) / 1e9 * rate);
            last = now;
            tokens -= bytes;
            waitMs = tokens < 0 ? (long) (-tokens / rate * 1000) : 0;
        }
        if (waitMs > 0) Util.sleep(waitMs);
    }
}
