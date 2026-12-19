package com.dm.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.ImageView;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;
import android.widget.VideoView;
import com.dm.downloader.R;
import java.io.File;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * DM 专用播放器：播放下载好的视频 / 音频，或浏览器里嗅探到的视频地址。
 * 手势：左右滑动快进快退；按住屏幕倍速快进（松开恢复）；左边上下滑调亮度、右边上下滑调音量；
 * 点一下暂停 / 播放；双击左右两侧后退 / 快进 10 秒，双击中间显示 / 隐藏控制栏。还有倍速、锁屏、旋转、上一个 / 下一个、记住播放位置。
 */
public final class PlayerActivity extends Activity {
    public static final String EXTRA_PATH = "path";        // 本地文件
    public static final String EXTRA_URL = "url";          // 网络地址
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_HEADERS = "headers";  // Bundle：网络地址需要的请求头
    public static final String EXTRA_PLAYLIST = "playlist"; // 同一列表里的其他文件（上一个 / 下一个）

    private static final float[] SPEEDS = {0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f, 3f};

    private final Handler h = new Handler(Looper.getMainLooper());
    private ScaleVideoView video;
    private MediaPlayer mp;
    private View controls, topBar, bottomBar;
    private ImageButton playBtn, lockBtn, prevBtn, nextBtn, listBtn;
    private TextView title, timeCur, timeAll, hint, speedBtn, audioCover;
    private SeekBar seek;
    private boolean locked, prepared, userSeeking;
    private float speed = 1f;
    private ArrayList<String> playlist = new ArrayList<>();
    private int index = -1;
    private String curKey; // 记住播放位置用
    private SharedPreferences prefs;
    private AudioManager audio;

    // 手势状态
    private int gesture; // 0 无，1 快进快退，2 亮度，3 音量
    private float downX, downY;
    private int seekBase, seekTarget;
    private float brightBase;
    private int volBase;
    private boolean longPressing;
    private float speedBeforeHold = 1f;

    public static void playFile(Context c, File f, ArrayList<String> playlist) {
        Intent i = new Intent(c, PlayerActivity.class).putExtra(EXTRA_PATH, f.getAbsolutePath());
        if (playlist != null) i.putStringArrayListExtra(EXTRA_PLAYLIST, playlist);
        c.startActivity(i);
    }

    public static void playUrl(Context c, String url, String title, Map<String, String> headers) {
        Bundle b = new Bundle();
        if (headers != null) for (Map.Entry<String, String> e : headers.entrySet()) if (e.getValue() != null) b.putString(e.getKey(), e.getValue());
        c.startActivity(new Intent(c, PlayerActivity.class).putExtra(EXTRA_URL, url).putExtra(EXTRA_TITLE, title).putExtra(EXTRA_HEADERS, b)
                .putExtra("from", c instanceof BrowserActivity ? "browser" : "library"));
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("player", MODE_PRIVATE);
        audio = (AudioManager) getSystemService(AUDIO_SERVICE);
        PrefsActivity.migrateSpeed(prefs);
        speed = pf("speed", 1f);
        if (prefs.getBoolean("keepOn", true)) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // 屏幕方向（播放器设置）：默认跟着手机自动旋转（横过来横屏、竖起来竖屏）
        String ori = prefs.getString("orientation", "sensor");
        if ("landscape".equals(ori)) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        else if ("portrait".equals(ori)) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        else if ("sensor".equals(ori)) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR);
        startOrientationWatch();
        immersive();
        build();
        openFromIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        savePos();
        video.stopPlayback();
        playlist = new ArrayList<>();
        index = -1;
        prevBtn.setVisibility(View.VISIBLE);
        nextBtn.setVisibility(View.VISIBLE);
        openFromIntent(intent);
    }

    private void openFromIntent(Intent it) {
        ArrayList<String> pl = it.getStringArrayListExtra(EXTRA_PLAYLIST);
        if (pl != null) playlist = pl;
        String path = it.getStringExtra(EXTRA_PATH);
        if (path != null) {
            index = playlist.indexOf(path);
            if (index < 0) { playlist.add(0, path); index = 0; }
            openFile(path);
        } else {
            String url = it.getStringExtra(EXTRA_URL);
            Bundle hb = it.getBundleExtra(EXTRA_HEADERS);
            Map<String, String> headers = new HashMap<>();
            if (hb != null) for (String k : hb.keySet()) headers.put(k, hb.getString(k));
            openUrl(url, it.getStringExtra(EXTRA_TITLE), headers);
        }
    }

    // ---------- 界面 ----------
    private void build() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        video = new ScaleVideoView(this);
        // 默认“原比例”：横屏、竖屏都正常播放，不拉伸（1.21.x 默认是拉伸 / 自动，升级时改回原比例，之后按用户自己的选择）
        if (!prefs.getBoolean("scaleFitV3", false)) prefs.edit().putBoolean("scaleFitV3", true).putString("videoScale", ScaleVideoView.FIT).apply();
        video.setMode(prefs.getString("videoScale", ScaleVideoView.FIT));
        root.addView(video, new FrameLayout.LayoutParams(-1, -1, Gravity.CENTER));

        audioCover = Ui.text(this, "", 18, Color.WHITE, true);
        audioCover.setGravity(Gravity.CENTER);
        audioCover.setPadding(Ui.dp(this, 32), 0, Ui.dp(this, 32), 0);
        audioCover.setVisibility(View.GONE);
        root.addView(audioCover, new FrameLayout.LayoutParams(-1, -2, Gravity.CENTER));

        // 手势层（覆盖整个画面）
        View touch = new View(this);
        root.addView(touch, new FrameLayout.LayoutParams(-1, -1));
        // 全面屏手势：从屏幕左右边缘往里滑会被系统当成“返回”，把中间区域留给播放器的滑动快进
        if (Build.VERSION.SDK_INT >= 29) {
            touch.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
                int hgt = b - t, w = r - l, band = Math.min(hgt, Ui.dp(this, 200)), top = (hgt - band) / 2;
                java.util.List<android.graphics.Rect> ex = new java.util.ArrayList<>();
                ex.add(new android.graphics.Rect(0, top, Ui.dp(this, 48), top + band));
                ex.add(new android.graphics.Rect(w - Ui.dp(this, 48), top, w, top + band));
                v.setSystemGestureExclusionRects(ex);
            });
        }
        GestureDetector gd = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onDown(MotionEvent e) { return true; }
            // 点一下：暂停 / 播放（锁屏时只显示解锁按钮）
            // 单击：只有点中间三分之一才暂停 / 播放，其他地方只显示 / 隐藏控制栏（双击左右照样快退 / 快进）
            // 横屏按左、中、右分；竖屏按上、中、下分
            @Override public boolean onSingleTapConfirmed(MotionEvent e) {
                if (locked || !prepared) { toggleControls(); return true; }
                if (!inMiddleThird(e)) { toggleControls(); return true; }
                togglePlay();
                if (video.isPlaying()) { showControls(); autoHide(); }
                return true;
            }
            // 双击：左边后退 10 秒，右边快进 10 秒，中间显示 / 隐藏控制栏
            @Override public boolean onDoubleTap(MotionEvent e) {
                if (locked) return true;
                int w = getWindow().getDecorView().getWidth();
                if (prepared && w > 0) {
                    if (e.getX() < w / 3f) { video.seekTo(Math.max(0, video.getCurrentPosition() - 10000)); flash("◀◀ 10 秒"); return true; }
                    if (e.getX() > w * 2 / 3f) { video.seekTo(Math.min(video.getDuration(), video.getCurrentPosition() + 10000)); flash("▶▶ 10 秒"); return true; }
                }
                toggleControls();
                return true;
            }
            @Override public void onLongPress(MotionEvent e) { if (!locked && gesture == 0) startHoldSpeed(); }
        });
        touch.setOnTouchListener((v, e) -> { gd.onTouchEvent(e); onTouch(e, v.getWidth(), v.getHeight()); return true; });

        // 中间提示（快进到哪、亮度、音量、倍速）
        hint = Ui.text(this, "", 17, Color.WHITE, true);
        hint.setGravity(Gravity.CENTER);
        hint.setLineSpacing(Ui.dp(this, 3), 1f);
        hint.setPadding(Ui.dp(this, 24), Ui.dp(this, 14), Ui.dp(this, 24), Ui.dp(this, 14));
        hint.setBackground(Ui.round(0xB3101318, Ui.dp(this, 18)));
        hint.setFontFeatureSettings("tnum");
        hint.setMinWidth(Ui.dp(this, 168)); // 宽度固定，滑动时文字变化不会让画面反复重新排版
        hint.setVisibility(View.GONE);
        root.addView(hint, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));

        // 控制栏
        FrameLayout ctl = new FrameLayout(this);
        controls = ctl;

        LinearLayout top = Ui.row(this);
        top.setPadding(Ui.dp(this, 6), Ui.dp(this, 6), Ui.dp(this, 10), Ui.dp(this, 18));
        top.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0xCC000000, 0x66000000, 0x00000000}));
        top.addView(icon(R.drawable.ic_pl_back, v -> goBack()), Ui.lp(Ui.dp(this, 44), Ui.dp(this, 44)));
        title = Ui.text(this, "", 15, Color.WHITE, true);
        title.setSingleLine();
        title.setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
        top.addView(title, Ui.lp(0, -2, 1));
        speedBtn = Ui.text(this, "", 14, Color.WHITE, true);
        speedBtn.setPadding(Ui.dp(this, 12), Ui.dp(this, 5), Ui.dp(this, 12), Ui.dp(this, 5));
        speedBtn.setBackground(Ui.pill(0x26FFFFFF, 0x55FFFFFF, this));
        speedBtn.setOnClickListener(v -> chooseSpeed());
        top.addView(speedBtn, Ui.margins(Ui.lp(-2, -2), this, 6, 0, 4, 0));
        scaleBtn = Ui.text(this, "", 14, Color.WHITE, true);
        scaleBtn.setPadding(Ui.dp(this, 12), Ui.dp(this, 5), Ui.dp(this, 12), Ui.dp(this, 5));
        scaleBtn.setBackground(Ui.pill(0x26FFFFFF, 0x55FFFFFF, this));
        scaleBtn.setOnClickListener(v -> cycleScale());
        top.addView(scaleBtn, Ui.margins(Ui.lp(-2, -2), this, 2, 0, 4, 0));
        updateScaleText();
        if (Build.VERSION.SDK_INT >= 26 && getPackageManager().hasSystemFeature(android.content.pm.PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            top.addView(icon(R.drawable.ic_pl_pip, v -> enterPip()), Ui.lp(Ui.dp(this, 44), Ui.dp(this, 44)));
        }
        listBtn = icon(R.drawable.ic_pl_list, v -> showPlaylist());
        top.addView(listBtn, Ui.lp(Ui.dp(this, 44), Ui.dp(this, 44)));
        top.addView(icon(R.drawable.ic_pl_rotate, v -> rotate()), Ui.lp(Ui.dp(this, 44), Ui.dp(this, 44)));
        topBar = top;
        ctl.addView(top, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));

        LinearLayout bottom = Ui.col(this);
        bottom.setPadding(Ui.dp(this, 12), Ui.dp(this, 22), Ui.dp(this, 12), Ui.dp(this, 8));
        bottom.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, new int[]{0xDD000000, 0x66000000, 0x00000000}));
        bottom.setPadding(Ui.dp(this, 14), Ui.dp(this, 36), Ui.dp(this, 14), Ui.dp(this, 14));
        LinearLayout seekRow = Ui.row(this);
        timeCur = Ui.text(this, "00:00", 12, Color.WHITE, true);
        timeAll = Ui.text(this, "00:00", 12, 0xCCFFFFFF, false);
        timeCur.setFontFeatureSettings("tnum");
        timeAll.setFontFeatureSettings("tnum");
        seek = new SeekBar(this);
        seek.setMax(1000);
        seek.setProgressDrawable(Ui.progressDrawable(this, Ui.GRAD_A, 0xFF8B5CF6, 0x40FFFFFF, 0x66FFFFFF));
        seek.setThumb(Ui.thumb(this, 14));
        seek.setSplitTrack(false);
        seek.setMinimumHeight(Ui.dp(this, 4));
        seek.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int p, boolean fromUser) {
                if (fromUser && prepared) timeCur.setText(fmt((long) video.getDuration() * p / 1000));
            }
            @Override public void onStartTrackingTouch(SeekBar s) { userSeeking = true; keepControls(); s.setThumb(Ui.thumb(PlayerActivity.this, 20)); }
            @Override public void onStopTrackingTouch(SeekBar s) {
                userSeeking = false;
                s.setThumb(Ui.thumb(PlayerActivity.this, 14));
                if (prepared) fastSeek((int) ((long) video.getDuration() * s.getProgress() / 1000));
                autoHide();
            }
        });
        seekRow.addView(timeCur);
        seekRow.addView(seek, Ui.lp(0, -2, 1));
        seekRow.addView(timeAll);
        bottom.addView(seekRow);
        LinearLayout btns = Ui.row(this);
        btns.setGravity(Gravity.CENTER);
        prevBtn = icon(R.drawable.ic_pl_prev, v -> playAt(index - 1));
        playBtn = icon(R.drawable.ic_pl_pause, v -> togglePlay());
        nextBtn = icon(R.drawable.ic_pl_next, v -> playAt(index + 1));
        android.graphics.drawable.GradientDrawable pb = Ui.gradient(Ui.GRAD_A, 0xFF8B5CF6, Ui.dp(this, 100));
        playBtn.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x40FFFFFF), pb, null));
        playBtn.setElevation(Ui.dp(this, 4));
        for (ImageButton x : new ImageButton[]{prevBtn, nextBtn}) {
            x.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x33FFFFFF), null, Ui.pill(0xFFFFFFFF, 0, this)));
        }
        btns.addView(prevBtn, Ui.lp(Ui.dp(this, 48), Ui.dp(this, 48)));
        btns.addView(playBtn, Ui.margins(Ui.lp(Ui.dp(this, 58), Ui.dp(this, 58)), this, 26, 2, 26, 2));
        btns.addView(nextBtn, Ui.lp(Ui.dp(this, 48), Ui.dp(this, 48)));
        bottom.addView(btns);
        bottomBar = bottom;
        ctl.addView(bottom, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        root.addView(ctl, new FrameLayout.LayoutParams(-1, -1));

        // 锁屏按钮（锁住后只显示它）
        lockBtn = icon(R.drawable.ic_pl_unlock, v -> setLocked(!locked));
        lockBtn.setBackground(Ui.pill(0x66101318, 0x40FFFFFF, this));
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(Ui.dp(this, 44), Ui.dp(this, 44), Gravity.START | Gravity.CENTER_VERTICAL);
        lp.leftMargin = Ui.dp(this, 16);
        root.addView(lockBtn, lp);

        // 触摸穿透：控制栏空白处交给手势层
        ctl.setClickable(false);
        // 画面铺到导航栏下面，但播放按钮、进度条要让开导航栏，不然点不到
        final int bl = bottom.getPaddingLeft(), bt = bottom.getPaddingTop(), br = bottom.getPaddingRight(), bb = bottom.getPaddingBottom();
        final int tl = top.getPaddingLeft(), tt = top.getPaddingTop(), tr = top.getPaddingRight(), tb = top.getPaddingBottom();
        ctl.setOnApplyWindowInsetsListener((v, ins) -> {
            int l = ins.getSystemWindowInsetLeft(), r = ins.getSystemWindowInsetRight(), b = ins.getSystemWindowInsetBottom(), t = ins.getSystemWindowInsetTop();
            bottom.setPadding(bl + l, bt, br + r, bb + b);
            top.setPadding(tl + l, tt + t, tr + r, tb);
            return ins;
        });

        // 右上角一直显示时间和电量（全屏看视频时状态栏没了，也能看到几点、还剩多少电）
        clock = Ui.text(this, "", 12, 0xE6FFFFFF, true);
        clock.setShadowLayer(Ui.dp(this, 3), 0, Ui.dp(this, 1), 0xCC000000);
        clock.setTag(Tr.NO_TR);
        clock.setClickable(false);
        final FrameLayout.LayoutParams clp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.END);
        clp.topMargin = Ui.dp(this, 6);
        clp.rightMargin = Ui.dp(this, 14);
        root.addView(clock, clp);
        clock.setOnApplyWindowInsetsListener((v, ins) -> {
            FrameLayout.LayoutParams l = (FrameLayout.LayoutParams) v.getLayoutParams();
            l.topMargin = Ui.dp(this, 6) + ins.getSystemWindowInsetTop();
            l.rightMargin = Ui.dp(this, 14) + ins.getSystemWindowInsetRight();
            v.setLayoutParams(l);
            return ins;
        });
        // 控制栏出来时挪到顶栏下面，不挡右上角的按钮
        root.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
            float ty = controls.getVisibility() == View.VISIBLE ? topBar.getBottom() : 0;
            if (clock.getTranslationY() != ty) clock.setTranslationY(ty);
        });
        tickClock.run();

        setContentView(root);
        updateSpeedText();

        video.setOnPreparedListener(p -> {
            mp = p;
            prepared = true;
            int w = p.getVideoWidth(), hh = p.getVideoHeight();
            video.setVideoSize(w, hh);
            durCache = video.getDuration();
            p.setOnSeekCompleteListener(x -> seekBusy = false);
            p.setOnVideoSizeChangedListener((x, vw2, vh2) -> video.setVideoSize(vw2, vh2));
            audioCover.setVisibility(w == 0 ? View.VISIBLE : View.GONE);
            if ("auto".equals(prefs.getString("orientation", "portrait")) && w > 0 && hh > 0) {
                setRequestedOrientation(w >= hh ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
            }
            p.setLooping(prefs.getBoolean("loop", false));
            timeAll.setText(fmt(video.getDuration()));
            int pos = curKey == null || !prefs.getBoolean("resume", true) ? 0 : Progress.pos(prefs, curKey); // 文件挪过位置、改过名也找得到
            if (pos > 5000 && video.getDuration() > 0 && pos < video.getDuration() - 5000) {
                preciseSeek(pos); // 精确跳到上次看到的地方（普通跳转会退到前面的关键帧，早好几秒）
                Tr.toast(this, "已从上次的位置 " + fmt(pos) + " 继续播放", Toast.LENGTH_SHORT).show();
            }
            video.start();
            applySpeed(speed);
            playBtn.setImageResource(R.drawable.ic_pl_pause);
            showControls();
        });
        video.setOnCompletionListener(p -> {
            if (curKey != null) { SharedPreferences.Editor ce = prefs.edit(); int d = video.getDuration(); if (d > 0) { Progress.putDur(ce, curKey, d); Progress.putPos(ce, curKey, d); } Progress.markSeen(ce, curKey); ce.apply(); } // 看完了：记成看到结尾
            playBtn.setImageResource(R.drawable.ic_pl_play);
            if (prefs.getBoolean("autoNext", true) && index >= 0 && index + 1 < playlist.size()) playAt(index + 1);
            else showControls();
        });
        video.setOnErrorListener((p, what, extra) -> {
            prepared = false;
            new Tr.Builder(this)
                    .setTitle("无法播放")
                    .setMessage("DM 播放器不支持这个文件的格式或编码。要用手机上的其他应用打开吗？")
                    .setNegativeButton("关闭", (d, w) -> finish())
                    .setPositiveButton("用其他应用打开", (d, w) -> { openExternal(); finish(); })
                    .setCancelable(false)
                    .show();
            return true;
        });
        h.post(tick);
    }

    private ImageButton icon(int res, View.OnClickListener l) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(res);
        b.setBackground(null);
        b.setOnClickListener(l);
        return b;
    }

    // ---------- 播放 ----------
    private void openFile(String path) {
        File f = new File(path);
        prepared = false;
        durCache = 0;
        curKey = path;
        title.setText(f.getName());
        audioCover.setText("♪\n\n" + f.getName());
        video.setVideoURI(Uri.fromFile(f));
        updateNavButtons();
    }

    /** 列表按钮、上一个 / 下一个的状态 */
    private void updateNavButtons() {
        listBtn.setVisibility(playlist.size() > 1 ? View.VISIBLE : View.GONE);
        prevBtn.setAlpha(index > 0 ? 1f : 0.35f);
        nextBtn.setAlpha(index >= 0 && index + 1 < playlist.size() ? 1f : 0.35f);
    }

    private void openUrl(String url, String t, Map<String, String> headers) {
        prepared = false;
        durCache = 0;
        curKey = url != null ? url.replaceAll("[?#].*$", "") : null;
        String name = t != null && !t.isEmpty() ? t : com.dm.core.Util.nameFromUrl(url);
        title.setText(name == null ? "网络视频" : name);
        audioCover.setText("♪\n\n" + title.getText());
        prevBtn.setVisibility(View.GONE);
        nextBtn.setVisibility(View.GONE);
        listBtn.setVisibility(View.GONE);
        video.setVideoURI(Uri.parse(url), headers);
    }

    private void playAt(int i) {
        if (i < 0 || i >= playlist.size()) { Tr.toast(this, i < 0 ? "已经是第一个了" : "已经是最后一个了", Toast.LENGTH_SHORT).show(); return; }
        savePos();
        index = i;
        video.stopPlayback();
        openFile(playlist.get(i));
    }

    // ---------- 播放列表面板：横屏从右边滑出，竖屏从底部弹出 ----------
    private FrameLayout plRoot;
    private android.widget.ScrollView plScroll;
    private LinearLayout plList;
    private LinearLayout plPanel;
    private TextView plTitle;

    private void showPlaylist() {
        if (playlist.isEmpty()) return;
        keepControls();
        FrameLayout root = (FrameLayout) video.getParent();
        if (plRoot == null) {
            plRoot = new FrameLayout(this);
            plRoot.setBackgroundColor(0x55000000);
            plRoot.setOnClickListener(v -> hidePlaylist()); // 点面板外面关闭
            plPanel = Ui.col(this);
            plPanel.setClickable(true);
            LinearLayout head = Ui.row(this);
            head.setGravity(Gravity.CENTER_VERTICAL);
            head.setPadding(Ui.dp(this, 18), Ui.dp(this, 14), Ui.dp(this, 6), Ui.dp(this, 8));
            plTitle = Ui.text(this, "", 16, Color.WHITE, true);
            head.addView(plTitle, Ui.lp(0, -2, 1));
            TextView close = Ui.text(this, "✕", 18, 0xCCFFFFFF, false);
            close.setPadding(Ui.dp(this, 14), Ui.dp(this, 6), Ui.dp(this, 14), Ui.dp(this, 6));
            close.setOnClickListener(v -> hidePlaylist());
            head.addView(close);
            plPanel.addView(head);
            plScroll = new android.widget.ScrollView(this);
            plList = Ui.col(this);
            plList.setPadding(Ui.dp(this, 10), 0, Ui.dp(this, 10), Ui.dp(this, 14));
            plScroll.addView(plList);
            plPanel.addView(plScroll, Ui.lp(-1, 0, 1));
            plRoot.addView(plPanel);
            root.addView(plRoot, new FrameLayout.LayoutParams(-1, -1));
        }
        boolean land = getResources().getConfiguration().orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE;
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0xF0181B22);
        float r = Ui.dp(this, 18);
        bg.setCornerRadii(land ? new float[]{r, r, 0, 0, 0, 0, r, r} : new float[]{r, r, r, r, 0, 0, 0, 0});
        plPanel.setBackground(bg);
        FrameLayout.LayoutParams lp = land
                ? new FrameLayout.LayoutParams(Ui.dp(this, 360), -1, Gravity.END)
                : new FrameLayout.LayoutParams(-1, (int) (getResources().getDisplayMetrics().heightPixels * 0.62f), Gravity.BOTTOM);
        plPanel.setLayoutParams(lp);
        View curRow = fillPlaylist();
        plRoot.setVisibility(View.VISIBLE);
        controls.setVisibility(View.GONE);
        lockBtn.setVisibility(View.GONE);
        // 滑入动画
        plRoot.setAlpha(0f);
        plRoot.animate().alpha(1f).setDuration(160).start();
        if (land) { plPanel.setTranslationX(Ui.dp(this, 360)); plPanel.animate().translationX(0).setDuration(220).start(); }
        else { plPanel.setTranslationY(lp.height); plPanel.animate().translationY(0).setDuration(220).start(); }
        final View target = curRow;
        if (target != null) plScroll.post(() -> plScroll.scrollTo(0, Math.max(0, target.getTop() - Ui.dp(this, 80))));
    }

    /** 播放时的列表：同一部剧收成一组（和播放器列表一样：名字、几个视频、更新中 / 有 N 集新的、＋ / －），正在播放的那组打开 */
    private final java.util.Set<String> plOpen = new java.util.HashSet<>(), plClosed = new java.util.HashSet<>();

    /** 把播放列表的每一行放进面板，返回正在播放的那一行 */
    private View fillPlaylist() {
        plTitle.setText("播放列表 · " + playlist.size() + " 个");
        plList.removeAllViews();
        // 分组：名字去掉集数一样的（至少 2 个）是一组，按第一次出现的顺序
        java.util.LinkedHashMap<String, List<Integer>> groups = new java.util.LinkedHashMap<>();
        String[] keys = new String[playlist.size()];
        for (int i = 0; i < playlist.size(); i++) {
            keys[i] = com.dm.core.Series.key(new File(playlist.get(i)).getName());
            if (!keys[i].isEmpty()) { List<Integer> l = groups.get(keys[i]); if (l == null) groups.put(keys[i], l = new ArrayList<>()); l.add(i); }
        }
        String curKey = index >= 0 && index < keys.length ? keys[index] : "";
        View curRow = null;
        java.util.Set<String> done = new java.util.HashSet<>();
        for (int i = 0; i < playlist.size(); i++) {
            String k = keys[i];
            List<Integer> g = k.isEmpty() ? null : groups.get(k);
            if (g == null || g.size() < 2) {
                View row = playlistRow(i);
                if (i == index) curRow = row;
                plList.addView(row);
                continue;
            }
            if (!done.add(k)) continue;
            boolean hasCur = k.equals(curKey);
            boolean open = hasCur ? !plClosed.contains(k) : plOpen.contains(k);
            View head = groupHead(k, g, open, hasCur);
            plList.addView(head);
            if (hasCur && !open) curRow = head;
            if (!open) continue;
            LinearLayout box = Ui.col(this);
            box.setPadding(Ui.dp(this, 12), 0, 0, Ui.dp(this, 4));
            for (int j : g) {
                View row = playlistRow(j);
                if (j == index) curRow = row;
                box.addView(row);
            }
            plList.addView(box);
        }
        return curRow;
    }

    /** 一组的标题行：剧名、几个视频、连续剧更新的标记、＋ / －（点这一行展开 / 收起） */
    private View groupHead(String key, List<Integer> g, boolean open, boolean hasCur) {
        LinearLayout row = Ui.row(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(Ui.dp(this, 12), Ui.dp(this, 12), Ui.dp(this, 12), Ui.dp(this, 12));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(hasCur ? 0x222F6BFF : 0x14FFFFFF);
        bg.setCornerRadius(Ui.dp(this, 12));
        GradientDrawable mask = new GradientDrawable();
        mask.setColor(Color.WHITE);
        mask.setCornerRadius(Ui.dp(this, 12));
        row.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x33FFFFFF), bg, mask));
        TextView ic = Ui.text(this, hasCur ? "▶" : "📁", hasCur ? 15 : 15, 0xFF5B8CFF, true);
        ic.setGravity(Gravity.CENTER);
        row.addView(ic, Ui.lp(Ui.dp(this, 30), -2));
        LinearLayout mid = Ui.col(this);
        TextView name = Ui.text(this, key, 15, hasCur ? 0xFF8FB0FF : Color.WHITE, true);
        name.setSingleLine();
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        mid.addView(name);
        // 看到第几集：这组里看过的最后一集
        int seen = 0;
        for (int j : g) if (Progress.pos(prefs, playlist.get(j)) > 0) seen++;
        String sub = g.size() + Tr.t(" 个视频") + (seen > 0 ? " · " + Tr.t("看过 ") + seen + Tr.t(" 个") : "");
        mid.addView(Ui.text(this, sub, 12, 0x88FFFFFF, false), Ui.margins(Ui.lp(-2, -2), this, 0, 3, 0, 0));
        row.addView(mid, Ui.lp(0, -2, 1));
        // 连续剧更新：和播放器列表一样
        org.json.JSONObject si = SeriesUpdate.get(this, key);
        if (si != null) {
            int more = si.optInt("total") - g.size();
            TextView tag = null;
            if (more > 0) {
                tag = Ui.text(this, Tr.t("有 ") + more + Tr.t(" 集新的 🔄"), 12, Color.WHITE, true);
                tag.setBackground(Ui.gradient(0xFFF59E0B, 0xFFEF4444, Ui.dp(this, 14)));
                final String surl = si.optString("url");
                tag.setOnClickListener(v -> startActivity(new android.content.Intent(this, BrowserActivity.class).putExtra("url", surl).putExtra("action", "seriesUpdate").putExtra("seriesName", key)));
            } else if ("updating".equals(si.optString("state"))) {
                tag = LibraryActivity.statePill(this, Tr.t("更新中"), false);
            } else if ("ended".equals(si.optString("state"))) {
                tag = LibraryActivity.statePill(this, Tr.t("已完结"), true);
            }
            if (tag != null) {
                if (more > 0) tag.setPadding(Ui.dp(this, 9), Ui.dp(this, 5), Ui.dp(this, 9), Ui.dp(this, 5));
                row.addView(tag, Ui.margins(Ui.lp(-2, -2), this, 6, 0, 0, 0));
            }
        }
        TextView arr = Ui.text(this, open ? "－" : "＋", 18, 0xFFE5484D, true);
        arr.setGravity(Gravity.CENTER);
        row.addView(arr, Ui.margins(Ui.lp(Ui.dp(this, 24), -2), this, 6, 0, 0, 0));
        row.setOnClickListener(v -> {
            if (hasCur) { if (open) plClosed.add(key); else plClosed.remove(key); }
            else { if (open) plOpen.remove(key); else plOpen.add(key); }
            int y = plScroll.getScrollY();
            fillPlaylist();
            plScroll.post(() -> plScroll.scrollTo(0, y));
        });
        LinearLayout wrap = Ui.col(this);
        wrap.setPadding(0, Ui.dp(this, 3), 0, Ui.dp(this, 3));
        wrap.addView(row);
        return wrap;
    }

    /** 播放列表里删除一个：可以只从列表删除（文件还在），或连文件一起删除 */
    private void askDeleteAt(int i) {
        if (i < 0 || i >= playlist.size()) return;
        final String path = playlist.get(i);
        final File f = new File(path);
        Actions.askDelete3(this, "删除 1 个",
                "“" + f.getName() + "”\n" + "“只从列表删除”文件还在；“连文件一起删除”会把文件从手机里删掉，删除后无法恢复。",
                f.exists() ? 1 : 0, "只从列表删除", (delFiles) -> {
                    int at = playlist.indexOf(path);
                    if (at < 0) return;
                    boolean wasCur = at == index;
                    if (wasCur) { video.stopPlayback(); curKey = null; prepared = false; }
                    // DM 下载的文件：和下载列表一起删；文件夹里的文件：只从列表删就是不再显示
                    String taskId = null;
                    // 按现在的位置找，隐藏了的按隐藏前原来的位置找
                    String orig = getSharedPreferences("hiddenMap", MODE_PRIVATE).getString(f.getName(), null);
                    boolean inHidden = orig != null && f.getParentFile() != null && f.getParentFile().equals(LibraryActivity.hiddenDir());
                    for (com.dm.core.Task t : DmApp.get().manager().list()) {
                        String tp = new File(t.dir, t.filename).getAbsolutePath();
                        if (tp.equals(f.getAbsolutePath()) || (inHidden && tp.equals(orig))) { taskId = t.id; break; }
                    }
                    SharedPreferences.Editor ed = prefs.edit();
                    Progress.forget(ed, path); // 删文件之前算指纹
                    if (taskId != null && inHidden) {
                        // 隐藏的视频：自己删文件，下载列表里的任务一起去掉
                        if (delFiles) { if (!f.delete() && f.exists()) com.dm.core.DmLog.w("播放器里删除文件失败：" + path); else DmApp.mediaChanged(this, path); if (!f.exists()) getSharedPreferences("hiddenMap", MODE_PRIVATE).edit().remove(f.getName()).apply(); }
                        final List<String> ids = java.util.Collections.singletonList(taskId);
                        Actions.bg(() -> DmApp.get().manager().remove(ids, false));
                    } else if (taskId != null) {
                        final List<String> ids = java.util.Collections.singletonList(taskId);
                        Actions.bg(() -> DmApp.get().manager().remove(ids, delFiles));
                    } else if (delFiles) {
                        if (!f.delete() && f.exists()) com.dm.core.DmLog.w("播放器里删除文件失败：" + path);
                        else DmApp.mediaChanged(this, path);
                    } else {
                        java.util.Set<String> hidden = new java.util.HashSet<>(prefs.getStringSet("hidden", new java.util.HashSet<String>()));
                        hidden.add(path);
                        ed.putStringSet("hidden", hidden);
                    }
                    ed.apply();
                    com.dm.core.DmLog.w("播放器列表" + (delFiles ? "连文件一起删除：" : "只从列表删除：") + path);
                    playlist.remove(at);
                    Tr.toast(this, delFiles ? "已删除" : "已从列表移除", Toast.LENGTH_SHORT).show();
                    if (playlist.isEmpty()) { finish(); return; }
                    if (at < index) index--;
                    else if (wasCur) { index = Math.min(at, playlist.size() - 1); openFile(playlist.get(index)); }
                    updateNavButtons();
                    if (plRoot != null && plRoot.getVisibility() == View.VISIBLE) fillPlaylist();
                });
    }

    /** 播放列表里的一行：序号 / 播放中标记、文件名、大小、看到哪里 + 进度条 */
    private View playlistRow(int i) {
        String path = playlist.get(i);
        File f = new File(path);
        boolean playing = i == index;
        LinearLayout row = Ui.row(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(Ui.dp(this, 10), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        GradientDrawable g = new GradientDrawable();
        g.setColor(playing ? 0x332F6BFF : 0x00000000);
        g.setCornerRadius(Ui.dp(this, 12));
        GradientDrawable mask = new GradientDrawable();
        mask.setColor(Color.WHITE);
        mask.setCornerRadius(Ui.dp(this, 12));
        row.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x33FFFFFF), g, mask));

        TextView num = Ui.text(this, playing ? "▶" : String.valueOf(i + 1), playing ? 16 : 14, playing ? 0xFF5B8CFF : 0x99FFFFFF, true);
        num.setGravity(Gravity.CENTER);
        row.addView(num, Ui.lp(Ui.dp(this, 34), -2));

        LinearLayout mid = Ui.col(this);
        TextView name = Ui.text(this, f.getName(), 14, playing ? 0xFF8FB0FF : Color.WHITE, playing);
        name.setMaxLines(2);
        name.setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
        mid.addView(name);
        int pos = Progress.pos(prefs, path), dur = Progress.dur(prefs, path);
        String sub = com.dm.core.Util.fmtBytes(f.length());
        if (playing) sub += " · 正在播放";
        else if (pos > 0) sub += " · " + Progress.label(pos, dur);
        mid.addView(Ui.text(this, sub, 12, playing ? 0xCC8FB0FF : 0x88FFFFFF, false), Ui.margins(Ui.lp(-2, -2), this, 0, 3, 0, 0));
        if (!playing && pos > 0 && dur > 0) {
            android.widget.ProgressBar pb = new android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
            pb.setMax(1000);
            pb.setProgress((int) ((long) pos * 1000 / dur));
            pb.setProgressDrawable(Ui.progressDrawable(this, Ui.GRAD_A, 0xFF8B5CF6, 0x33FFFFFF, 0));
            mid.addView(pb, Ui.margins(Ui.lp(-1, Ui.dp(this, 3)), this, 0, 6, 0, 0));
        }
        row.addView(mid, Ui.lp(0, -2, 1));
        ImageView del = new ImageView(this);
        del.setImageResource(R.drawable.ic_delete);
        del.setColorFilter(0x99FFFFFF);
        int dp = Ui.dp(this, 9);
        del.setPadding(dp, dp, dp, dp);
        del.setContentDescription(Tr.t("删除"));
        del.setOnClickListener(v -> askDeleteAt(playlist.indexOf(path)));
        row.addView(del, Ui.lp(Ui.dp(this, 40), Ui.dp(this, 40)));
        row.setOnClickListener(v -> { hidePlaylist(); if (i != index) playAt(i); });
        LinearLayout wrap = Ui.col(this);
        wrap.setPadding(0, Ui.dp(this, 2), 0, Ui.dp(this, 2));
        wrap.addView(row);
        return wrap;
    }

    private void hidePlaylist() {
        if (plRoot == null || plRoot.getVisibility() != View.VISIBLE) return;
        plRoot.animate().alpha(0f).setDuration(150).withEndAction(() -> { plRoot.setVisibility(View.GONE); plRoot.setAlpha(1f); }).start();
        showControls();
        immersive();
    }

    @Override
    public void onBackPressed() {
        if (plRoot != null && plRoot.getVisibility() == View.VISIBLE) { hidePlaylist(); return; }
        goBack();
    }

    /** 返回：关掉播放器，回到播放器列表（从浏览器打开的回到浏览器）。
     *  播放器单独占一个任务（为了画中画），直接关掉会回到桌面，所以要把列表叫到前面来 */
    private void goBack() {
        if (inPip()) { finish(); return; }
        if ("share".equals(getIntent().getStringExtra("from"))) { finish(); return; } // 从相册、文件管理分享过来的：直接回到原来的应用
        Class<?> to = "browser".equals(getIntent().getStringExtra("from")) ? BrowserActivity.class : LibraryActivity.class;
        try {
            startActivity(new Intent(this, to).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT).putExtra("fromPlayer", true));
            overridePendingTransition(0, 0);
        } catch (Exception ignored) { }
        finish();
    }

    private void togglePlay() {
        if (!prepared) return;
        if (inPip()) {
            if (video.isPlaying()) video.pause(); else { video.start(); applySpeed(speed); }
            playBtn.setImageResource(video.isPlaying() ? R.drawable.ic_pl_pause : R.drawable.ic_pl_play);
            return;
        }
        if (video.isPlaying()) { video.pause(); playBtn.setImageResource(R.drawable.ic_pl_play); showControls(); }
        else { video.start(); applySpeed(speed); playBtn.setImageResource(R.drawable.ic_pl_pause); autoHide(); }
    }

    private void applySpeed(float s) {
        if (mp == null) return;
        try {
            boolean playing = video.isPlaying();
            PlaybackParams p = mp.getPlaybackParams();
            p.setSpeed(s);
            mp.setPlaybackParams(p); // 暂停时设置会自动开始播放，所以下面再暂停回去
            if (!playing) mp.pause();
        } catch (Exception ignored) { }
    }

    private void chooseSpeed() {
        String[] names = new String[SPEEDS.length];
        int cur = 2;
        for (int i = 0; i < SPEEDS.length; i++) { names[i] = fmtSpeed(SPEEDS[i]) + "倍"; if (SPEEDS[i] == speed) cur = i; }
        new Tr.Builder(this).setTitle("播放速度")
                .setSingleChoiceItems(names, cur, (d, w) -> {
                    speed = SPEEDS[w];
                    prefs.edit().putString("speed", fmtSpeed(speed)).apply(); // 记住，下次也用这个速度
                    applySpeed(speed);
                    updateSpeedText();
                    flash(fmtSpeed(speed) + " 倍速");
                    d.dismiss();
                }).show();
    }

    private void updateSpeedText() { speedBtn.setText(speed == 1f ? "倍速" : fmtSpeed(speed) + "x"); }

    /** 读取播放器设置里的数字（保存为文字） */
    private float pf(String key, float def) {
        try { return Float.parseFloat(prefs.getString(key, String.valueOf(def))); } catch (Exception e) { return def; }
    }

    private static String fmtSpeed(float s) {
        return s == (int) s ? String.valueOf((int) s) : String.valueOf(s);
    }

    /** 按住屏幕：临时倍速快进（当前速度的 2 倍，至少 2 倍、最多 3 倍），松开恢复 */
    private void startHoldSpeed() {
        if (!prepared || !video.isPlaying()) return;
        longPressing = true;
        speedBeforeHold = speed;
        float s = pf("holdSpeed", 2f);
        if (s <= speed) s = Math.min(3f, speed * 2);
        applySpeed(s);
        hint.setText("▶▶  " + fmtSpeed(s) + " 倍速快进中");
        hint.setVisibility(View.VISIBLE);
        hideControls();
    }

    private void stopHoldSpeed() {
        if (!longPressing) return;
        longPressing = false;
        applySpeed(speedBeforeHold);
        hint.setVisibility(View.GONE);
    }

    // ---------- 手势 ----------
    private void onTouch(MotionEvent e, int w, int hh) {
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downX = e.getX();
                downY = e.getY();
                gesture = 0;
                break;
            case MotionEvent.ACTION_MOVE: {
                if (locked || longPressing || !prepared) break;
                float dx = e.getX() - downX, dy = e.getY() - downY;
                int slop = Ui.dp(this, 18);
                if (gesture == 0) {
                    if (Math.abs(dx) > slop && Math.abs(dx) > Math.abs(dy)) {
                        gesture = 1;
                        seekBase = video.getCurrentPosition();
                        seekTarget = seekBase;
                        // 默认：视频照常播放，只显示要跳到的时间，松手再跳（不卡）
                        // 设置里打开“滑动时预览画面”：先暂停，边滑边看画面
                        seekPreview = prefs.getBoolean("seekPreview", false);
                        resumeAfterSeek = seekPreview && video.isPlaying();
                        if (resumeAfterSeek) video.pause();
                        lastX = e.getX();
                        lastMoveAt = System.currentTimeMillis();
                        userSeeking = true;          // 进度条跟着手指走，不被播放进度覆盖
                        controls.setVisibility(View.VISIBLE);
                        keepControls();
                    }
                    else if (Math.abs(dy) > slop && Math.abs(dy) > Math.abs(dx)) {
                        if (downX < w / 2f) {
                            if (!prefs.getBoolean("gestureBright", true)) break;
                            gesture = 2;
                            float cur = getWindow().getAttributes().screenBrightness;
                            brightBase = cur >= 0 ? cur : 0.5f;
                        } else {
                            if (!prefs.getBoolean("gestureVolume", true)) break;
                            gesture = 3;
                            volBase = audio.getStreamVolume(AudioManager.STREAM_MUSIC);
                        }
                    }
                }
                if (gesture == 1) {
                    int dur = durCache > 0 ? durCache : (durCache = video.getDuration()); // 不在每次手指移动时都问系统播放器
                    // 滑满一屏快进多少：自动 = 按视频长短（短视频约 1 分钟，长剧集最多约 4 分钟）
                    String rs = prefs.getString("seekRange", "auto");
                    int full = "auto".equals(rs) || rs.isEmpty()
                            ? (int) Math.max(60_000, Math.min(240_000, dur * 0.12))
                            : (int) (pf("seekRange", 90f) * 1000);
                    int range = dur > 0 ? Math.min(Math.max(dur, 1), full) : full;
                    // 按每次移动累加：慢慢滑可以细调，滑得快走得多（最多 3 倍）
                    long now = System.currentTimeMillis();
                    float step = e.getX() - lastX;
                    float dt = Math.max(1, now - lastMoveAt);
                    float speedPx = Math.abs(step) / dt * 1000f;           // 每秒移动的像素
                    float accel = Math.min(3f, Math.max(0.5f, speedPx / (w * 0.8f)));
                    lastX = e.getX();
                    lastMoveAt = now;
                    seekTarget = Math.max(0, Math.min(dur > 0 ? dur : Integer.MAX_VALUE, seekTarget + (int) (step / w * range * accel)));
                    int diff = (seekTarget - seekBase) / 1000;
                    hint.setText((diff >= 0 ? "▶▶  +" : "◀◀  -") + fmt(Math.abs(diff) * 1000L) + "\n" + fmt(seekTarget) + " / " + fmt(dur));
                    hint.setVisibility(View.VISIBLE);
                    if (dur > 0) { seek.setProgress((int) ((long) seekTarget * 1000 / dur)); timeCur.setText(fmt(seekTarget)); }
                    // 边滑边看：上一次跳转完成了才跳下一次（不排队），最快每 150 毫秒一次
                    if (seekPreview && now - lastLiveSeek > 150 && (!seekBusy || now - lastLiveSeek > 1500) && Math.abs(seekTarget - lastLiveTarget) > 300) {
                        lastLiveSeek = now;
                        lastLiveTarget = seekTarget;
                        seekBusy = true;
                        quickSeek(seekTarget);
                    }
                } else if (gesture == 2) {
                    float v = Math.max(0.01f, Math.min(1f, brightBase - dy / hh));
                    WindowManager.LayoutParams lp = getWindow().getAttributes();
                    lp.screenBrightness = v;
                    getWindow().setAttributes(lp);
                    hint.setText("☀ 亮度 " + Math.round(v * 100) + "%");
                    hint.setVisibility(View.VISIBLE);
                } else if (gesture == 3) {
                    int max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                    int v = Math.max(0, Math.min(max, volBase + Math.round(-dy / hh * max * 1.2f)));
                    audio.setStreamVolume(AudioManager.STREAM_MUSIC, v, 0);
                    hint.setText("🔊 音量 " + Math.round(v * 100f / max) + "%");
                    hint.setVisibility(View.VISIBLE);
                }
                break;
            }
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                if (gesture == 1 && prepared) {
                    if (seekPreview) preciseSeek(seekTarget); else fastSeek(seekTarget);
                    userSeeking = false;
                    if (resumeAfterSeek) { video.start(); resumeAfterSeek = false; }
                    autoHide();
                }
                if (gesture != 0) hint.setVisibility(View.GONE);
                gesture = 0;
                stopHoldSpeed();
                break;
            default:
                break;
        }
    }

    private float lastX;
    private long lastMoveAt, lastLiveSeek;
    private int lastLiveTarget = -1;
    private volatile boolean seekBusy;     // 上一次跳转还没完成
    private boolean resumeAfterSeek;       // 滑动前在播放，松手后继续播放
    private boolean seekPreview;           // 滑动时预览画面（设置里打开）

    /** 滑动时的快速定位（跳到最近的关键帧，画面马上更新） */
    private void quickSeek(int ms) {
        try {
            if (Build.VERSION.SDK_INT >= 26 && mp != null) mp.seekTo(ms, MediaPlayer.SEEK_PREVIOUS_SYNC);
            else video.seekTo(ms);
        } catch (Exception ignored) { }
    }

    /** 滑动松手：跳到离目标最近的关键帧，画面马上出来，不会停顿 */
    private void fastSeek(int ms) {
        pendingSeek = ms;
        seekBusy = true;
        try {
            if (Build.VERSION.SDK_INT >= 26 && mp != null) mp.seekTo(ms, MediaPlayer.SEEK_CLOSEST_SYNC);
            else video.seekTo(ms);
        } catch (Exception ignored) { video.seekTo(ms); }
        savePos();
    }

    /** 精确定位（继续播放、预览模式松手） */
    private void preciseSeek(int ms) {
        pendingSeek = ms;
        seekBusy = true;
        try {
            if (Build.VERSION.SDK_INT >= 26 && mp != null) mp.seekTo(ms, MediaPlayer.SEEK_CLOSEST);
            else video.seekTo(ms);
        } catch (Exception ignored) { video.seekTo(ms); }
    }

    private void flash(String text) {
        hint.setText(text);
        hint.setVisibility(View.VISIBLE);
        h.removeCallbacks(hideHint);
        h.postDelayed(hideHint, 1200);
    }

    private final Runnable hideHint = () -> { if (!longPressing && gesture == 0) hint.setVisibility(View.GONE); };

    // ---------- 小窗播放（画中画） ----------
    private static final String PIP_ACTION = "com.dm.downloader.PIP_PLAY_PAUSE";
    private android.content.BroadcastReceiver pipReceiver;

    private void enterPip() {
        if (Build.VERSION.SDK_INT < 26 || !prepared) return;
        try { enterPictureInPictureMode(pipParams()); }
        catch (Exception e) { Tr.toast(this, "这台手机不支持小窗播放，或在系统设置里关闭了 DM 的“画中画”权限", Toast.LENGTH_LONG).show(); }
    }

    @android.annotation.TargetApi(26)
    private android.app.PictureInPictureParams pipParams() {
        int w = mp != null ? mp.getVideoWidth() : 16, hh = mp != null ? mp.getVideoHeight() : 9;
        if (w <= 0 || hh <= 0) { w = 16; hh = 9; }
        float r = w / (float) hh;
        if (r > 2.3f) { w = 23; hh = 10; } else if (r < 0.45f) { w = 9; hh = 20; } // 系统限制的宽高比范围
        boolean playing = video.isPlaying();
        android.content.Intent i = new android.content.Intent(PIP_ACTION).setPackage(getPackageName());
        android.app.PendingIntent pi = android.app.PendingIntent.getBroadcast(this, 1, i, android.app.PendingIntent.FLAG_UPDATE_CURRENT | android.app.PendingIntent.FLAG_IMMUTABLE);
        android.app.RemoteAction act = new android.app.RemoteAction(
                android.graphics.drawable.Icon.createWithResource(this, playing ? R.drawable.ic_pl_pause : R.drawable.ic_pl_play),
                playing ? "暂停" : "播放", playing ? "暂停" : "播放", pi);
        java.util.ArrayList<android.app.RemoteAction> acts = new java.util.ArrayList<>();
        acts.add(act);
        return new android.app.PictureInPictureParams.Builder().setAspectRatio(new android.util.Rational(w, hh)).setActions(acts).build();
    }

    /** 播放中按 Home 键：自动变成小窗继续播放 */
    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (Build.VERSION.SDK_INT >= 26 && prefs.getBoolean("autoPip", true) && prepared && video.isPlaying() && !locked) enterPip();
    }

    /** 点的位置在不在中间三分之一：横屏看左右，竖屏看上下 */
    private boolean inMiddleThird(MotionEvent e) {
        View d = getWindow().getDecorView();
        int w = d.getWidth(), hgt = d.getHeight();
        if (w <= 0 || hgt <= 0) return true;
        return com.dm.core.TapZone.middle(e.getX(), e.getY(), w, hgt);
    }

    // ---------- 右上角的时间和电量 ----------
    private TextView clock;
    private final Runnable tickClock = new Runnable() {
        @Override public void run() {
            if (clock == null) return;
            String time = new java.text.SimpleDateFormat("HH:mm", java.util.Locale.ROOT).format(new java.util.Date());
            String bat = "";
            try {
                android.content.Intent b = registerReceiver(null, new android.content.IntentFilter(android.content.Intent.ACTION_BATTERY_CHANGED));
                if (b != null) {
                    int lv = b.getIntExtra(android.os.BatteryManager.EXTRA_LEVEL, -1), sc = b.getIntExtra(android.os.BatteryManager.EXTRA_SCALE, 100);
                    int st = b.getIntExtra(android.os.BatteryManager.EXTRA_STATUS, -1);
                    boolean charging = st == android.os.BatteryManager.BATTERY_STATUS_CHARGING || st == android.os.BatteryManager.BATTERY_STATUS_FULL;
                    if (lv >= 0 && sc > 0) bat = "  " + (charging ? "⚡" : "🔋") + (lv * 100 / sc) + "%";
                }
            } catch (Exception ignored) { /* 读不到电量就只显示时间 */ }
            clock.setText(time + bat);
            // 下一分钟开始时再更新（电量也顺便更新）
            long now = System.currentTimeMillis();
            h.postDelayed(this, Math.max(1000, 60_000 - now % 60_000 + 200));
        }
    };

    @Override
    public void onPictureInPictureModeChanged(boolean inPip, android.content.res.Configuration cfg) {
        super.onPictureInPictureModeChanged(inPip, cfg);
        if (clock != null) clock.setVisibility(inPip ? View.GONE : View.VISIBLE); // 画中画小窗口里不显示
        if (inPip) {
            controls.setVisibility(View.GONE);
            lockBtn.setVisibility(View.GONE);
            hint.setVisibility(View.GONE);
            pipReceiver = new android.content.BroadcastReceiver() {
                @Override public void onReceive(Context c, android.content.Intent i) {
                    togglePlay();
                    if (Build.VERSION.SDK_INT >= 26) setPictureInPictureParams(pipParams());
                }
            };
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(pipReceiver, new android.content.IntentFilter(PIP_ACTION), Context.RECEIVER_NOT_EXPORTED);
            else registerReceiver(pipReceiver, new android.content.IntentFilter(PIP_ACTION));
        } else {
            if (pipReceiver != null) { try { unregisterReceiver(pipReceiver); } catch (Exception ignored) { } pipReceiver = null; }
            showControls();
            immersive();
        }
    }

    private boolean inPip() { return Build.VERSION.SDK_INT >= 24 && isInPictureInPictureMode(); }

    @Override
    protected void onStop() {
        super.onStop();
        // 关掉小窗（划走）时停止播放
        if (inPip() || (Build.VERSION.SDK_INT >= 24 && isInPictureInPictureMode())) return;
        if (prepared && video.isPlaying()) { video.pause(); playBtn.setImageResource(R.drawable.ic_pl_play); }
    }

    // ---------- 控制栏显示 / 隐藏、锁屏 ----------
    private final Runnable hideRun = this::hideControls;

    private void toggleControls() {
        if (locked) { lockBtn.setVisibility(lockBtn.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE); autoHide(); return; }
        if (controls.getVisibility() == View.VISIBLE) hideControls(); else showControls();
    }

    private void showControls() {
        if (locked) return;
        controls.setVisibility(View.VISIBLE);
        lockBtn.setVisibility(View.VISIBLE);
        autoHide();
    }

    private void keepControls() { h.removeCallbacks(hideRun); }

    private void autoHide() {
        h.removeCallbacks(hideRun);
        h.postDelayed(hideRun, 3500);
    }

    private void hideControls() {
        if (userSeeking || (prepared && !video.isPlaying() && !locked)) return;
        controls.setVisibility(View.GONE);
        lockBtn.setVisibility(View.GONE);
        immersive();
    }

    private void setLocked(boolean on) {
        locked = on;
        if (on) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LOCKED); // 锁住时屏幕方向也不转
        else if (autoRotate() && forced == 0) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR);
        lockBtn.setImageResource(on ? R.drawable.ic_pl_lock : R.drawable.ic_pl_unlock);
        controls.setVisibility(on ? View.GONE : View.VISIBLE);
        flash(on ? "已锁定，点锁图标解锁" : "已解锁");
        autoHide();
    }

    /** 旋转按钮：先固定到另一个方向；等手机真的转到这个方向后，恢复自动旋转 */
    private int forced = 0; // 0 没有手动固定，1 固定竖屏，2 固定横屏
    private android.view.OrientationEventListener orientWatch;

    private void rotate() {
        boolean land = getResources().getConfiguration().orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE;
        forced = land ? 1 : 2;
        setRequestedOrientation(land ? ActivityInfo.SCREEN_ORIENTATION_PORTRAIT : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        flash(land ? "竖屏" : "横屏");
    }

    private boolean autoRotate() { return "sensor".equals(prefs.getString("orientation", "sensor")); }

    private void startOrientationWatch() {
        orientWatch = new android.view.OrientationEventListener(this) {
            @Override public void onOrientationChanged(int deg) {
                if (deg < 0 || forced == 0 || locked || !autoRotate()) return;
                boolean devPortrait = deg < 30 || deg > 330 || (deg > 150 && deg < 210);
                boolean devLand = (deg > 60 && deg < 120) || (deg > 240 && deg < 300);
                // 手机已经转到按钮选的方向：交还给自动旋转
                if ((forced == 1 && devPortrait) || (forced == 2 && devLand)) {
                    forced = 0;
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR);
                }
            }
        };
        if (orientWatch.canDetectOrientation()) orientWatch.enable();
    }

    /** 只隐藏顶部状态栏；手机底部的 Home、返回（导航条）一直保留，随时可以用 */
    @SuppressWarnings("deprecation")
    /**
     * 播放时：隐藏状态栏；底部导航栏变透明，画面一直铺到屏幕最下面，
     * 看着像没有导航栏，但 Home、返回键（或手势条）还在、还能用
     */
    private TextView scaleBtn;
    private static final String[][] SCALES = {{ScaleVideoView.FIT, "原比例", "正常播放，保持原来的比例"}, {ScaleVideoView.STRETCH, "全屏", "拉伸铺满整个屏幕"}, {ScaleVideoView.CROP, "裁剪", "铺满屏幕，多出来的裁掉"}, {ScaleVideoView.AUTO, "自动", "横屏铺满，竖屏原比例"}};

    private void updateScaleText() {
        for (String[] x : SCALES) if (x[0].equals(video.mode())) scaleBtn.setText(x[1]);
    }

    /** 点“画面”：全屏拉伸 → 裁剪铺满 → 原比例，记住选择 */
    private void cycleScale() {
        int i = 0;
        for (int k = 0; k < SCALES.length; k++) if (SCALES[k][0].equals(video.mode())) i = k;
        String[] n = SCALES[(i + 1) % SCALES.length];
        video.setMode(n[0]);
        prefs.edit().putString("videoScale", n[0]).apply();
        updateScaleText();
        flash("画面：" + n[2]);
        keepControls();
    }

    private void immersive() {
        android.view.Window w = getWindow();
        // 老主题下要先允许 App 自己画系统栏背景，不然导航栏颜色设置不生效（三星等手机会是灰色）
        w.clearFlags(android.view.WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION | android.view.WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
        w.addFlags(android.view.WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        w.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) { w.setNavigationBarContrastEnforced(false); w.setStatusBarContrastEnforced(false); }
        if (Build.VERSION.SDK_INT >= 28) {
            android.view.WindowManager.LayoutParams lp = w.getAttributes();
            lp.layoutInDisplayCutoutMode = android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES; // 刘海屏也铺满
            w.setAttributes(lp);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) immersive();
    }

    // 进度刷新
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (prepared && !userSeeking) {
                int dur = video.getDuration(), pos = video.getCurrentPosition();
                if (dur > 0) seek.setProgress((int) ((long) pos * 1000 / dur));
                seek.setSecondaryProgress(video.getBufferPercentage() * 10);
                timeCur.setText(fmt(pos));
                timeAll.setText(fmt(dur));
                long now = System.currentTimeMillis();
                if (video.isPlaying() && now - lastSaveAt > 2000) { lastSaveAt = now; savePos(); } // 每 2 秒记一次，DM 在后台被系统关掉也差不了多少
            }
            h.postDelayed(this, 500);
        }
    };

    static String fmt(long ms) {
        if (ms < 0) ms = 0;
        long s = ms / 1000, hh = s / 3600, m = s % 3600 / 60, sec = s % 60;
        return hh > 0 ? String.format(Locale.ROOT, "%d:%02d:%02d", hh, m, sec) : String.format(Locale.ROOT, "%02d:%02d", m, sec);
    }

    private long lastSaveAt;

    /** 记下看到哪里。刚拖动过进度、跳转还没完成时，用要跳到的位置（getCurrentPosition 这时还是旧位置） */
    private void savePos() {
        if (curKey != null && prepared && prefs.getBoolean("resume", true)) {
            int pos = seekBusy && pendingSeek >= 0 ? pendingSeek : video.getCurrentPosition(), dur = video.getDuration();
            SharedPreferences.Editor e = prefs.edit();
            if (dur > 0) Progress.putDur(e, curKey, dur);
            // 只看了一两秒也记下来；快看完、看完了的也记着（列表上显示“看完了”，下次从头播）
            if (pos >= 1000) { Progress.markSeen(e, curKey); Progress.putPos(e, curKey, pos); }
            e.apply();
        }
    }
    private int pendingSeek = -1;
    private int durCache;

    private void openExternal() {
        String path = getIntent().getStringExtra(EXTRA_PATH);
        if (index >= 0 && index < playlist.size()) path = playlist.get(index);
        try {
            if (path != null) startActivity(Intent.createChooser(Actions.viewIntent(this, new File(path)), "打开方式"));
            else startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(Uri.parse(getIntent().getStringExtra(EXTRA_URL)), "video/*"));
        } catch (Exception ignored) { }
    }

    @Override
    protected void onPause() {
        super.onPause();
        savePos();
        if (inPip()) return; // 小窗播放时继续播
        if (prepared && video.isPlaying()) { video.pause(); playBtn.setImageResource(R.drawable.ic_pl_play); }
    }

    @Override
    protected void onDestroy() {
        h.removeCallbacksAndMessages(null);
        if (orientWatch != null) orientWatch.disable();
        if (pipReceiver != null) { try { unregisterReceiver(pipReceiver); } catch (Exception ignored) { } }
        video.stopPlayback();
        super.onDestroy();
    }

    /** 文件名自然排序：第2集 排在 第10集 前面 */
    static int naturalCompare(String a, String b) {
        java.util.regex.Matcher x = java.util.regex.Pattern.compile("\\d+|\\D+").matcher(a), y = java.util.regex.Pattern.compile("\\d+|\\D+").matcher(b);
        while (x.find() && y.find()) {
            String p = x.group(), q = y.group();
            int c;
            if (Character.isDigit(p.charAt(0)) && Character.isDigit(q.charAt(0))) {
                c = new java.math.BigInteger(p).compareTo(new java.math.BigInteger(q));
            } else c = p.compareToIgnoreCase(q);
            if (c != 0) return c;
        }
        return a.length() - b.length();
    }

    /** 下载列表里所有已下载完成的音视频（播放器“上一个 / 下一个”用）：最早下载的在前，最新的在最后 */
    static ArrayList<String> mediaPlaylist(List<com.dm.core.Task> tasks) {
        ArrayList<String> out = new ArrayList<>();
        List<com.dm.core.Task> ordered = new ArrayList<>(tasks);
        java.util.Collections.sort(ordered, (x, y) -> Long.compare(x.completedAt > 0 ? x.completedAt : x.createdAt, y.completedAt > 0 ? y.completedAt : y.createdAt));
        for (com.dm.core.Task t : ordered) {
            if (!com.dm.core.Task.DONE.equals(t.state)) continue;
            File f = new File(t.dir, t.filename);
            if (isMedia(f.getName()) && f.exists()) out.add(f.getAbsolutePath());
        }
        return out;
    }

    static boolean isMedia(String name) {
        String e = com.dm.core.Util.extOf(name);
        return e.matches("mp4|m4v|mkv|webm|3gp|ts|m2ts|mov|avi|flv|mpg|mpeg|mp3|m4a|aac|flac|wav|ogg|oga|opus|amr|m4b");
    }

    @SuppressWarnings("unused")
    private static void unused(ViewGroup g) { }
}
