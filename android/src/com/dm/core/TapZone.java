package com.dm.core;

/**
 * 播放器单击的区域（和电脑 DM-player 一样）：只有点中间三分之一才暂停 / 播放。
 * 横屏（宽比高大）按左、中、右分；竖屏按上、中、下分。
 */
public final class TapZone {
    private TapZone() { }

    public static boolean middle(float x, float y, int w, int h) {
        if (w <= 0 || h <= 0) return true;
        return w >= h ? x >= w / 3f && x <= w * 2 / 3f : y >= h / 3f && y <= h * 2 / 3f;
    }
}
