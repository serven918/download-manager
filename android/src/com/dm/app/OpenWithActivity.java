package com.dm.app;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.widget.Toast;

import java.util.HashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 微信等“更多打开方式”、分享里的“DM浏览器”“DM播放器”（清单里的 OpenBrowser、OpenPlayer 两个入口都到这里）：
 * DM浏览器 → 在 DM 浏览器里打开这个网址；DM播放器 → 视频地址直接播放，网页就用 DM 浏览器打开（检测到视频后可以播放）。
 * “DM+”是新建下载（AddActivity）。
 */
public final class OpenWithActivity extends Activity {
    private static final Pattern URL = Pattern.compile("https?://[^\\s\"'<>，。；！）)]+");

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Intent in = getIntent();
        String url = null;
        if (in.getData() != null) url = in.getData().toString();
        if (url == null) {
            String text = in.getStringExtra(Intent.EXTRA_TEXT);
            if (text != null) { Matcher m = URL.matcher(text); if (m.find()) url = m.group(); }
        }
        String who = getComponentName() != null ? getComponentName().getClassName() : "";
        com.dm.core.DmLog.w("更多打开方式：" + (who.endsWith("OpenPlayer") ? "DM播放器" : "DM浏览器") + " " + url);
        if (url == null) {
            Tr.toast(this, "没有找到网址", Toast.LENGTH_SHORT).show();
        } else if (who.endsWith("OpenPlayer") && PlayerActivity.isMedia(url.replaceAll("[?#].*$", ""))) {
            PlayerActivity.playUrl(this, url, null, new HashMap<String, String>());
        } else {
            if (who.endsWith("OpenPlayer")) Tr.toast(this, "这是网页：在 DM 浏览器里打开，播放后点下面的“视频”就能用 DM 播放器看", Toast.LENGTH_LONG).show();
            startActivity(new Intent(this, BrowserActivity.class).putExtra("url", url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
        }
        finish();
    }
}
