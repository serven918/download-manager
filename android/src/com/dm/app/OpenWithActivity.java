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
        String who0 = getComponentName() != null ? getComponentName().getClassName() : "";
        // 相册、文件管理分享或“打开方式”过来的视频、音频文件：直接用 DM 播放器放
        if (who0.endsWith("OpenPlayer") && playShared(in)) { finish(); return; }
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

    /** 别的应用给的视频、音频（content:// 或 file://，可以一次分享好几个）：交给 DM 播放器，读文件的许可一起转过去 */
    private boolean playShared(Intent in) {
        java.util.ArrayList<android.net.Uri> uris = new java.util.ArrayList<>();
        String act = in.getAction();
        try {
            if (Intent.ACTION_SEND_MULTIPLE.equals(act)) {
                java.util.ArrayList<android.net.Uri> l = in.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (l != null) uris.addAll(l);
            } else if (Intent.ACTION_SEND.equals(act)) {
                android.net.Uri u = in.getParcelableExtra(Intent.EXTRA_STREAM);
                if (u != null) uris.add(u);
            } else if (in.getData() != null) {
                String sc = in.getData().getScheme();
                if ("content".equals(sc) || "file".equals(sc)) uris.add(in.getData());
            }
        } catch (Exception ignored) { }
        if (uris.isEmpty()) return false;
        android.net.Uri u = uris.get(0);
        String name = displayName(u);
        com.dm.core.DmLog.w("分享 / 打开方式：DM播放器 播放 " + name + (uris.size() > 1 ? "（一共 " + uris.size() + " 个，先放第一个）" : ""));
        Intent p = new Intent(this, PlayerActivity.class).putExtra(PlayerActivity.EXTRA_URL, u.toString()).putExtra(PlayerActivity.EXTRA_TITLE, name)
                .putExtra(PlayerActivity.EXTRA_HEADERS, new Bundle()).putExtra("from", "share")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        android.content.ClipData cd = android.content.ClipData.newRawUri("", u);
        for (int i = 1; i < uris.size(); i++) cd.addItem(new android.content.ClipData.Item(uris.get(i)));
        p.setClipData(cd);
        try { startActivity(p); } catch (Exception e) { Tr.toast(this, "打不开这个文件", Toast.LENGTH_SHORT).show(); }
        if (uris.size() > 1) Tr.toast(this, "一次分享了 " + uris.size() + " 个，先放第一个", Toast.LENGTH_SHORT).show();
        return true;
    }

    /** 文件名（相册给的地址里看不出名字，要问一下） */
    private String displayName(android.net.Uri u) {
        try (android.database.Cursor c = getContentResolver().query(u, new String[]{android.provider.OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) { String n = c.getString(0); if (n != null && !n.isEmpty()) return n; }
        } catch (Exception ignored) { }
        String s = u.getLastPathSegment();
        return s == null ? "视频" : s.substring(s.lastIndexOf('/') + 1);
    }
}
