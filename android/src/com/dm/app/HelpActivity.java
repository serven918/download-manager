package com.dm.app;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.WebView;
import android.widget.LinearLayout;

/** 使用说明（内置网页，离线可看）。 */
public final class HelpActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout page = Ui.col(this);
        String title = getIntent().getStringExtra("title");
        page.addView(Ui.topBar(this, title != null ? title : "DM 使用说明"));
        WebView w = new WebView(this);
        w.getSettings().setJavaScriptEnabled(false);
        w.getSettings().setAllowFileAccess(true);
        String section = getIntent().getStringExtra("section");
        String file = "legal.html".equals(getIntent().getStringExtra("page")) ? "legal.html" : "help.html";
        w.loadUrl("file:///android_asset/" + file + (section != null ? "#" + section : ""));
        page.addView(w, Ui.lp(-1, 0, 1));
        setContentView(page);
    }
}
