package com.dm.app;

import android.content.Context;
import android.widget.VideoView;

/**
 * 能选画面比例的 VideoView：
 *  fit 保持原比例（默认，正常播放）、stretch 拉伸铺满整个屏幕、crop 铺满（多出来的裁掉）、auto 横屏铺满竖屏原比例
 */
final class ScaleVideoView extends VideoView {
    static final String AUTO = "auto", STRETCH = "stretch", FIT = "fit", CROP = "crop";
    private String mode = FIT;
    private int vw, vh;

    ScaleVideoView(Context c) { super(c); }

    void setMode(String m) { mode = m == null ? FIT : m; requestLayout(); }
    String mode() { return mode; }
    void setVideoSize(int w, int h) { vw = w; vh = h; requestLayout(); }

    @Override
    protected void onMeasure(int wSpec, int hSpec) {
        int pw = MeasureSpec.getSize(wSpec), ph = MeasureSpec.getSize(hSpec);
        String mode = this.mode;
        if (AUTO.equals(mode)) mode = pw > ph ? STRETCH : FIT; // 横屏铺满，竖屏正常比例
        if (FIT.equals(mode) || vw <= 0 || vh <= 0 || pw <= 0 || ph <= 0) { super.onMeasure(wSpec, hSpec); return; }
        if (STRETCH.equals(mode)) { setMeasuredDimension(pw, ph); return; }
        // 裁剪铺满：按较大的缩放比例放大，超出屏幕的部分被裁掉
        float s = Math.max(pw / (float) vw, ph / (float) vh);
        setMeasuredDimension(Math.round(vw * s), Math.round(vh * s));
    }
}
