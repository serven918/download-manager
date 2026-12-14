package com.dm.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.text.InputType;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.security.MessageDigest;
import java.security.SecureRandom;

/**
 * 隐藏视频的密码：设置了密码后，要输入密码才能打开“已隐藏”。
 * 忘记密码时输入管理密码可以清除密码，再重新设置。
 * 管理密码没有默认值：第一次打开播放器时提醒自己设置（也可以以后在播放器设置里设）。
 * 密码不保存原文，只保存加盐后的 SHA-256。
 */
final class HideLock {
    private HideLock() {}

    private static SharedPreferences sp(Context c) { return c.getSharedPreferences("hideLock", Context.MODE_PRIVATE); }

    static boolean hasPassword(Context c) { return sp(c).contains("hash"); }

    private static String sha(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(s.getBytes("UTF-8"));
            StringBuilder b = new StringBuilder();
            for (byte x : d) b.append(String.format("%02x", x));
            return b.toString();
        } catch (Exception e) { return ""; }
    }

    static boolean check(Context c, String pw) {
        String salt = sp(c).getString("salt", "");
        return pw != null && sha(salt + ":" + pw).equals(sp(c).getString("hash", null));
    }

    /** 管理密码单独保存（清除隐藏密码时不受影响）；没有默认的，要自己设置 */
    private static SharedPreferences adm(Context c) { return c.getSharedPreferences("hideAdmin", Context.MODE_PRIVATE); }

    static boolean adminChanged(Context c) { return adm(c).contains("hash"); }

    static boolean isAdmin(Context c, String pw) {
        if (pw == null) return false;
        String p = pw.trim();
        return adminChanged(c) && sha(adm(c).getString("salt", "") + ":" + p).equals(adm(c).getString("hash", null));
    }

    private static void setAdmin(Context c, String pw) {
        byte[] r = new byte[16];
        new SecureRandom().nextBytes(r);
        StringBuilder salt = new StringBuilder();
        for (byte x : r) salt.append(String.format("%02x", x));
        adm(c).edit().putString("salt", salt.toString()).putString("hash", sha(salt + ":" + pw.trim())).apply();
    }

    /** 设置 / 修改管理密码：还没有就直接输两遍；有了要先输现在的管理密码 */
    static void changeAdmin(Activity a, Runnable done) {
        final boolean has = adminChanged(a);
        LinearLayout b = box(a);
        EditText e0 = pwField(a, "现在的管理密码");
        EditText e1 = pwField(a, has ? "新的管理密码（至少 6 位）" : "管理密码（至少 6 位）");
        EditText e2 = pwField(a, "再输一次");
        if (has) b.addView(e0);
        b.addView(e1);
        b.addView(e2);
        b.addView(Ui.text(a, "管理密码用来在忘记隐藏密码时清除它。请记好新的管理密码：忘了就只能卸载重装才能重置。", 12, Ui.MUTED, false));
        AlertDialog d = new Tr.Builder(a).setTitle(has ? "修改管理密码" : "设置管理密码").setView(b)
                .setNegativeButton("取消", null)
                .setPositiveButton("保存", null).create();
        d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String p1 = e1.getText().toString().trim(), p2 = e2.getText().toString().trim();
            if (has && !isAdmin(a, e0.getText().toString())) { e0.setText(""); e0.setError("现在的管理密码不对"); return; }
            if (p1.length() < 6) { e1.setError("至少 6 位"); return; }
            if (!p1.equals(p2)) { e2.setText(""); e2.setError("两次输入的不一样"); return; }
            setAdmin(a, p1);
            com.dm.core.DmLog.w(has ? "管理密码已修改" : "管理密码已设置");
            d.dismiss();
            Tr.toast(a, has ? "管理密码已修改，请记好新密码" : "管理密码已设置，请记好", Toast.LENGTH_LONG).show();
            if (done != null) done.run();
        }));
        d.show();
        focusFirst(d, has ? e0 : e1); // 光标直接在密码框里，键盘弹出来
    }

    static void set(Context c, String pw) {
        byte[] r = new byte[16];
        new SecureRandom().nextBytes(r);
        StringBuilder salt = new StringBuilder();
        for (byte x : r) salt.append(String.format("%02x", x));
        sp(c).edit().putString("salt", salt.toString()).putString("hash", sha(salt + ":" + pw)).apply();
    }

    static void clear(Context c) { sp(c).edit().clear().apply(); }

    /** 密码框：右边有个眼睛，点一下显示密码，再点一下不显示 */
    @android.annotation.SuppressLint("ClickableViewAccessibility")
    private static EditText pwField(Activity a, String hint) {
        EditText e = new EditText(a);
        e.setHint(hint);
        e.setSingleLine(true);
        final int hidden = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD;
        final int shown = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD;
        e.setInputType(hidden);
        e.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0, com.dm.downloader.R.drawable.ic_eye, 0);
        e.setCompoundDrawablePadding(Ui.dp(a, 6));
        e.setOnTouchListener((v, ev) -> {
            android.graphics.drawable.Drawable d = e.getCompoundDrawablesRelative()[2];
            if (d == null || ev.getActionMasked() != android.view.MotionEvent.ACTION_UP) return false;
            boolean rtl = e.getLayoutDirection() == android.view.View.LAYOUT_DIRECTION_RTL;
            int w = d.getBounds().width() + e.getCompoundDrawablePadding() + Ui.dp(a, 8);
            boolean onEye = rtl ? ev.getX() <= e.getPaddingStart() + w : ev.getX() >= e.getWidth() - e.getPaddingEnd() - w;
            if (!onEye) return false;
            int sel = e.getSelectionEnd();
            boolean nowShown = e.getInputType() != shown;
            e.setInputType(nowShown ? shown : hidden);
            e.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0, nowShown ? com.dm.downloader.R.drawable.ic_eye_off : com.dm.downloader.R.drawable.ic_eye, 0);
            e.setSelection(Math.max(0, Math.min(sel, e.length())));
            return true;
        });
        e.setContentDescription(Tr.t("密码，点右边的眼睛显示或不显示"));
        return e;
    }

    private static LinearLayout box(Activity a) {
        LinearLayout b = Ui.col(a);
        b.setPadding(Ui.dp(a, 22), Ui.dp(a, 8), Ui.dp(a, 22), 0);
        return b;
    }

    private static void showKeyboard(AlertDialog d) {
        if (d.getWindow() != null) d.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE);
    }

    /** 窗口一打开就把光标放进第一个密码框、弹出键盘（不用再点一下输入框） */
    private static void focusFirst(AlertDialog d, EditText e) {
        showKeyboard(d);
        e.requestFocus();
        e.postDelayed(() -> {
            if (!d.isShowing()) return;
            e.requestFocus();
            android.view.inputmethod.InputMethodManager im = (android.view.inputmethod.InputMethodManager) e.getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
            if (im != null) im.showSoftInput(e, android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT);
        }, 200);
    }

    /** 要打开隐藏的视频：有密码就先输入密码，没有密码直接通过 */
    static void unlock(Activity a, Runnable ok) {
        if (!hasPassword(a)) { ok.run(); return; }
        LinearLayout b = box(a);
        EditText e = pwField(a, "隐藏密码");
        b.addView(e);
        AlertDialog d = new Tr.Builder(a).setTitle("输入隐藏密码").setView(b)
                .setNegativeButton("取消", null)
                .setNeutralButton("忘记密码", (x, w) -> forgot(a, ok))
                .setPositiveButton("打开", null).create();
        d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String pw = e.getText().toString();
            if (check(a, pw)) { d.dismiss(); ok.run(); }
            else { e.setText(""); e.setError("密码不对"); }
        }));
        // 输对了就自动打开，不用再点“打开”
        final boolean[] done = {false};
        e.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence c, int s1, int b1, int a1) { }
            @Override public void onTextChanged(CharSequence c, int s1, int b1, int a1) { }
            @Override public void afterTextChanged(android.text.Editable t) {
                if (done[0] || t.length() < 4 || !check(a, t.toString())) return;
                done[0] = true;
                d.dismiss();
                ok.run();
            }
        });
        d.show();
        focusFirst(d, e); // 光标直接在密码框里，键盘弹出来
    }

    /** 忘记密码：输入管理密码后清除密码，接着可以设置新密码 */
    static void forgot(Activity a, Runnable afterReset) {
        if (!adminChanged(a)) {
            new Tr.Builder(a).setTitle("忘记密码")
                    .setMessage("还没有设置管理密码，没办法清除隐藏密码。\n\n隐藏的视频还在手机存储的“Download/DM/.hidden”文件夹里，用手机的文件管理（打开“显示隐藏文件”）可以找到。")
                    .setPositiveButton("知道了", null).show();
            return;
        }
        LinearLayout b = box(a);
        TextView t = Ui.text(a, "输入管理密码后会清除隐藏密码，隐藏的视频不受影响。", 13, Ui.MUTED, false);
        b.addView(t);
        EditText e = pwField(a, "管理密码");
        b.addView(e);
        AlertDialog d = new Tr.Builder(a).setTitle("忘记密码").setView(b)
                .setNegativeButton("取消", null)
                .setPositiveButton("确定", null).create();
        d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (!isAdmin(a, e.getText().toString())) { e.setText(""); e.setError("管理密码不对"); return; }
            d.dismiss();
            clear(a);
            Tr.toast(a, "已清除隐藏密码，请设置新密码", Toast.LENGTH_LONG).show();
            setNew(a, afterReset);
        }));
        d.show();
        focusFirst(d, e); // 光标直接在密码框里，键盘弹出来
    }

    /** 设置新密码（输两遍）。done 在设置成功后执行，可以为 null */
    static void setNew(Activity a, Runnable done) {
        LinearLayout b = box(a);
        EditText e1 = pwField(a, "新密码（至少 4 位）");
        EditText e2 = pwField(a, "再输一次");
        b.addView(e1);
        b.addView(e2);
        b.addView(Ui.text(a, "忘记密码时可以用管理密码清除。", 12, Ui.MUTED, false));
        AlertDialog d = new Tr.Builder(a).setTitle("设置隐藏密码").setView(b)
                .setNegativeButton("取消", null)
                .setPositiveButton("保存", null).create();
        d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String p1 = e1.getText().toString(), p2 = e2.getText().toString();
            if (p1.length() < 4) { e1.setError("至少 4 位"); return; }
            if (!p1.equals(p2)) { e2.setText(""); e2.setError("两次输入的不一样"); return; }
            set(a, p1);
            d.dismiss();
            Tr.toast(a, "已设置隐藏密码", Toast.LENGTH_SHORT).show();
            if (done != null) done.run();
        }));
        d.show();
        focusFirst(d, e1); // 光标直接在密码框里，键盘弹出来
    }

    /**
     * 第一次打开播放器：提醒设置隐藏密码和管理密码（只提醒一次；“以后再说”之后可以在播放器设置里设）。
     * 已经设过的那一个不再问。
     */
    static void firstRun(Activity a, Runnable done) {
        boolean needHide = !hasPassword(a), needAdmin = !adminChanged(a);
        if (adm(a).getBoolean("setupAsked", false) || (!needHide && !needAdmin)) return;
        adm(a).edit().putBoolean("setupAsked", true).apply();
        LinearLayout b = box(a);
        b.addView(Ui.text(a, "隐藏的视频在相册和其他播放器里看不到。设置隐藏密码后，打开“已隐藏”要输入密码；"
                + "管理密码用来在忘记隐藏密码时清除它，没有默认的，请自己设一个并记好。", 13, Ui.MUTED, false));
        EditText h1 = pwField(a, "隐藏密码（至少 4 位）"), h2 = pwField(a, "再输一次隐藏密码");
        EditText m1 = pwField(a, "管理密码（至少 6 位）"), m2 = pwField(a, "再输一次管理密码");
        if (needHide) { b.addView(h1); b.addView(h2); }
        if (needAdmin) { b.addView(m1); b.addView(m2); }
        AlertDialog d = new Tr.Builder(a).setTitle(needHide && needAdmin ? "设置隐藏密码和管理密码" : needHide ? "设置隐藏密码" : "设置管理密码").setView(b)
                .setNegativeButton("以后再说", (x, w) -> Tr.toast(a, "以后可以在播放器的“设置”里设置", Toast.LENGTH_LONG).show())
                .setPositiveButton("保存", null).create();
        d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String p1 = h1.getText().toString(), p2 = h2.getText().toString();
            String q1 = m1.getText().toString().trim(), q2 = m2.getText().toString().trim();
            if (needHide && p1.length() < 4) { h1.setError("至少 4 位"); return; }
            if (needHide && !p1.equals(p2)) { h2.setText(""); h2.setError("两次输入的不一样"); return; }
            if (needAdmin && q1.length() < 6) { m1.setError("至少 6 位"); return; }
            if (needAdmin && !q1.equals(q2)) { m2.setText(""); m2.setError("两次输入的不一样"); return; }
            if (needHide && needAdmin && p1.equals(q1)) { m1.setText(""); m2.setText(""); m1.setError("管理密码不要和隐藏密码一样"); return; }
            if (needHide) set(a, p1);
            if (needAdmin) setAdmin(a, q1);
            com.dm.core.DmLog.w("第一次使用：已设置" + (needHide ? "隐藏密码" : "") + (needAdmin ? " 管理密码" : ""));
            d.dismiss();
            Tr.toast(a, "已设置，请记好密码", Toast.LENGTH_LONG).show();
            if (done != null) done.run();
        }));
        d.show();
        focusFirst(d, needHide ? h1 : m1);
    }

    /** 设置里点“隐藏视频密码”：没有就设置；有就修改或关闭（都要先输入旧密码） */
    static void manage(Activity a, Runnable changed) {
        if (!hasPassword(a)) { setNew(a, changed); return; }
        new Tr.Builder(a).setTitle("隐藏视频密码")
                .setItems(new String[]{"修改密码", "关闭密码（打开“已隐藏”不再需要密码）"}, (x, w) -> unlock(a, () -> {
                    if (w == 0) setNew(a, changed);
                    else { clear(a); Tr.toast(a, "已关闭隐藏密码", Toast.LENGTH_SHORT).show(); if (changed != null) changed.run(); }
                }))
                .setNegativeButton("取消", null).show();
    }
}
