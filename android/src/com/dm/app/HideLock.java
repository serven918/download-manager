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
 * 密码不保存原文，只保存加盐后的 SHA-256。
 */
final class HideLock {
    private HideLock() {}

    /** 管理密码的 SHA-256（不在代码里放原文） */
    private static final String ADMIN_HASH = "8c5d04fde8a02e1308ff926347e85ec22c7dd2370ba43144acfa536daf58cf01";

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

    /** 改过的管理密码单独保存（清除隐藏密码时不受影响）；没改过就用默认的 */
    private static SharedPreferences adm(Context c) { return c.getSharedPreferences("hideAdmin", Context.MODE_PRIVATE); }

    static boolean adminChanged(Context c) { return adm(c).contains("hash"); }

    static boolean isAdmin(Context c, String pw) {
        if (pw == null) return false;
        String p = pw.trim();
        if (adminChanged(c)) return sha(adm(c).getString("salt", "") + ":" + p).equals(adm(c).getString("hash", null));
        return sha("dm-hide:" + p).equals(ADMIN_HASH);
    }

    private static void setAdmin(Context c, String pw) {
        byte[] r = new byte[16];
        new SecureRandom().nextBytes(r);
        StringBuilder salt = new StringBuilder();
        for (byte x : r) salt.append(String.format("%02x", x));
        adm(c).edit().putString("salt", salt.toString()).putString("hash", sha(salt + ":" + pw.trim())).apply();
    }

    /** 修改管理密码：先输现在的管理密码，再输两遍新的 */
    static void changeAdmin(Activity a, Runnable done) {
        LinearLayout b = box(a);
        EditText e0 = pwField(a, "现在的管理密码");
        EditText e1 = pwField(a, "新的管理密码（至少 6 位）");
        EditText e2 = pwField(a, "再输一次");
        b.addView(e0);
        b.addView(e1);
        b.addView(e2);
        b.addView(Ui.text(a, "管理密码用来在忘记隐藏密码时清除它。请记好新的管理密码：忘了就只能卸载重装才能重置。", 12, Ui.MUTED, false));
        AlertDialog d = new AlertDialog.Builder(a).setTitle("修改管理密码").setView(b)
                .setNegativeButton("取消", null)
                .setPositiveButton("保存", null).create();
        d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String p1 = e1.getText().toString().trim(), p2 = e2.getText().toString().trim();
            if (!isAdmin(a, e0.getText().toString())) { e0.setText(""); e0.setError("现在的管理密码不对"); return; }
            if (p1.length() < 6) { e1.setError("至少 6 位"); return; }
            if (!p1.equals(p2)) { e2.setText(""); e2.setError("两次输入的不一样"); return; }
            setAdmin(a, p1);
            com.dm.core.DmLog.w("管理密码已修改");
            d.dismiss();
            Toast.makeText(a, "管理密码已修改，请记好新密码", Toast.LENGTH_LONG).show();
            if (done != null) done.run();
        }));
        showKeyboard(d);
        d.show();
    }

    static void set(Context c, String pw) {
        byte[] r = new byte[16];
        new SecureRandom().nextBytes(r);
        StringBuilder salt = new StringBuilder();
        for (byte x : r) salt.append(String.format("%02x", x));
        sp(c).edit().putString("salt", salt.toString()).putString("hash", sha(salt + ":" + pw)).apply();
    }

    static void clear(Context c) { sp(c).edit().clear().apply(); }

    private static EditText pwField(Activity a, String hint) {
        EditText e = new EditText(a);
        e.setHint(hint);
        e.setSingleLine(true);
        e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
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

    /** 要打开隐藏的视频：有密码就先输入密码，没有密码直接通过 */
    static void unlock(Activity a, Runnable ok) {
        if (!hasPassword(a)) { ok.run(); return; }
        LinearLayout b = box(a);
        EditText e = pwField(a, "隐藏密码");
        b.addView(e);
        AlertDialog d = new AlertDialog.Builder(a).setTitle("输入隐藏密码").setView(b)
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
        showKeyboard(d);
        d.show();
    }

    /** 忘记密码：输入管理密码后清除密码，接着可以设置新密码 */
    static void forgot(Activity a, Runnable afterReset) {
        LinearLayout b = box(a);
        TextView t = Ui.text(a, "输入管理密码后会清除隐藏密码，隐藏的视频不受影响。", 13, Ui.MUTED, false);
        b.addView(t);
        EditText e = pwField(a, "管理密码");
        b.addView(e);
        AlertDialog d = new AlertDialog.Builder(a).setTitle("忘记密码").setView(b)
                .setNegativeButton("取消", null)
                .setPositiveButton("确定", null).create();
        d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (!isAdmin(a, e.getText().toString())) { e.setText(""); e.setError("管理密码不对"); return; }
            d.dismiss();
            clear(a);
            Toast.makeText(a, "已清除隐藏密码，请设置新密码", Toast.LENGTH_LONG).show();
            setNew(a, afterReset);
        }));
        showKeyboard(d);
        d.show();
    }

    /** 设置新密码（输两遍）。done 在设置成功后执行，可以为 null */
    static void setNew(Activity a, Runnable done) {
        LinearLayout b = box(a);
        EditText e1 = pwField(a, "新密码（至少 4 位）");
        EditText e2 = pwField(a, "再输一次");
        b.addView(e1);
        b.addView(e2);
        b.addView(Ui.text(a, "忘记密码时可以用管理密码清除。", 12, Ui.MUTED, false));
        AlertDialog d = new AlertDialog.Builder(a).setTitle("设置隐藏密码").setView(b)
                .setNegativeButton("取消", null)
                .setPositiveButton("保存", null).create();
        d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String p1 = e1.getText().toString(), p2 = e2.getText().toString();
            if (p1.length() < 4) { e1.setError("至少 4 位"); return; }
            if (!p1.equals(p2)) { e2.setText(""); e2.setError("两次输入的不一样"); return; }
            set(a, p1);
            d.dismiss();
            Toast.makeText(a, "已设置隐藏密码", Toast.LENGTH_SHORT).show();
            if (done != null) done.run();
        }));
        showKeyboard(d);
        d.show();
    }

    /** 设置里点“隐藏视频密码”：没有就设置；有就修改或关闭（都要先输入旧密码） */
    static void manage(Activity a, Runnable changed) {
        if (!hasPassword(a)) { setNew(a, changed); return; }
        new AlertDialog.Builder(a).setTitle("隐藏视频密码")
                .setItems(new String[]{"修改密码", "关闭密码（打开“已隐藏”不再需要密码）"}, (x, w) -> unlock(a, () -> {
                    if (w == 0) setNew(a, changed);
                    else { clear(a); Toast.makeText(a, "已关闭隐藏密码", Toast.LENGTH_SHORT).show(); if (changed != null) changed.run(); }
                }))
                .setNegativeButton("取消", null).show();
    }
}
