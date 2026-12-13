package com.dm.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.widget.ImageView;
import android.widget.TextView;
import java.io.File;
import java.io.FileOutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 视频库的缩略图和时长：在后台从视频里取一帧，存到缓存，下次直接用 */
final class Thumbs {
    private Thumbs() {}

    private static final LruCache<String, Bitmap> MEM = new LruCache<String, Bitmap>(12 * 1024 * 1024) {
        @Override protected int sizeOf(String k, Bitmap b) { return b.getByteCount(); }
    };
    private static final ExecutorService POOL = Executors.newFixedThreadPool(2);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    static String key(File f) { return Integer.toHexString((f.getAbsolutePath() + ":" + f.length() + ":" + f.lastModified()).hashCode()); }

    /** 时长（毫秒），没取到返回 0 */
    static long duration(Context c, File f) {
        return c.getSharedPreferences("thumbs", Context.MODE_PRIVATE).getLong("dur:" + key(f), 0);
    }

    /** 把缩略图放进 img，时长写进 dur（取到后回调到界面线程） */
    static void load(Context c, File f, ImageView img, TextView dur) {
        final String k = key(f);
        img.setTag(k);
        Bitmap b = MEM.get(k);
        long d = duration(c, f);
        if (d > 0 && dur != null) { dur.setText(PlayerActivity.fmt(d)); dur.setVisibility(android.view.View.VISIBLE); }
        if (b != null) { img.setImageBitmap(b); return; }
        final Context app = c.getApplicationContext();
        POOL.execute(() -> {
            Bitmap bm = null;
            long ms = 0;
            File dir = new File(app.getCacheDir(), "thumbs");
            File cache = new File(dir, k + ".jpg");
            SharedPreferences sp = app.getSharedPreferences("thumbs", Context.MODE_PRIVATE);
            if (cache.exists()) {
                bm = BitmapFactory.decodeFile(cache.getPath());
                ms = sp.getLong("dur:" + k, 0);
            }
            if (bm == null && !sp.getBoolean("fail:" + k, false)) {
                MediaMetadataRetriever r = new MediaMetadataRetriever();
                try {
                    r.setDataSource(f.getAbsolutePath());
                    String ds = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
                    ms = ds == null ? 0 : Long.parseLong(ds);
                    Bitmap frame = r.getFrameAtTime(Math.max(1000, ms / 7) * 1000, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                    if (frame == null) {
                        byte[] art = r.getEmbeddedPicture(); // 音乐的封面
                        if (art != null) frame = BitmapFactory.decodeByteArray(art, 0, art.length);
                    }
                    if (frame != null) {
                        int w = 320, hgt = Math.max(1, frame.getHeight() * w / Math.max(1, frame.getWidth()));
                        bm = Bitmap.createScaledBitmap(frame, w, hgt, true);
                        if (bm != frame) frame.recycle();
                        dir.mkdirs();
                        try (FileOutputStream o = new FileOutputStream(cache)) { bm.compress(Bitmap.CompressFormat.JPEG, 82, o); }
                    }
                    sp.edit().putLong("dur:" + k, ms).apply();
                } catch (Exception e) {
                    sp.edit().putBoolean("fail:" + k, true).apply(); // 取不到就不再反复尝试
                } finally {
                    try { r.release(); } catch (Exception ignored) { }
                }
            }
            if (bm != null) MEM.put(k, bm);
            final Bitmap fb = bm;
            final long fms = ms;
            MAIN.post(() -> {
                if (!k.equals(img.getTag())) return; // 这一行已经换成别的视频了
                if (fb != null) img.setImageBitmap(fb);
                if (fms > 0 && dur != null) { dur.setText(PlayerActivity.fmt(fms)); dur.setVisibility(android.view.View.VISIBLE); }
            });
        });
    }
}
