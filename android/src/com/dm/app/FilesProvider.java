package com.dm.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import com.dm.core.Util;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/** 把下载好的文件安全地交给其他 App 打开 / 分享（只允许 Download/DM 里的文件，只读）。 */
public final class FilesProvider extends ContentProvider {
    public static final String AUTHORITY = "com.dm.downloader.files";

    public static Uri uriFor(File f) {
        return new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(f.getAbsolutePath().substring(1)).build();
    }

    private static File fileOf(Uri uri) throws FileNotFoundException {
        String p = uri.getPath();
        if (p == null) throw new FileNotFoundException();
        File f = new File(p);
        try {
            String canon = f.getCanonicalPath();
            String allowed = DmApp.downloadDir().getCanonicalPath();
            File custom = new File(DmApp.get().manager().str("downloadDir"));
            String share = new File(DmApp.get().getCacheDir(), "share").getCanonicalPath(); // 导出的日志（下载文件夹写不进去时）
            if (!canon.startsWith(allowed + "/") && !canon.startsWith(custom.getCanonicalPath() + "/") && !canon.startsWith(share + "/")) throw new FileNotFoundException("不允许访问");
        } catch (IOException e) {
            throw new FileNotFoundException(e.getMessage());
        }
        return f;
    }

    /** 分享用的类型：按大类（video/* image/* audio/*），别的文件用 *\/*。写得太细（例如 .ts 的 video/mp2t）的话，
     *  微信、KakaoTalk 这些聊天软件对不上，分享列表里就没有它们 */
    public static String shareMimeOf(String name) {
        String m = mimeOf(name);
        if (m.startsWith("video/")) return "video/*";
        if (m.startsWith("image/")) return "image/*";
        if (m.startsWith("audio/")) return "audio/*";
        if (m.startsWith("text/")) return "text/plain";
        return "*/*";
    }

    /** 分享一个文件（下载列表、播放器里的“分享”都用它） */
    public static android.content.Intent shareIntent(java.io.File f) {
        android.net.Uri u = uriFor(f);
        android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_SEND);
        i.setType(shareMimeOf(f.getName()));
        i.putExtra(android.content.Intent.EXTRA_STREAM, u);
        // 安卓 10 以后要把地址放进 ClipData，读取权限才会交给选中的 App（不然有的聊天软件选了也发不出去）
        i.setClipData(android.content.ClipData.newRawUri(f.getName(), u));
        i.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return i;
    }

    public static String mimeOf(String name) {
        String ext = Util.extOf(name);
        String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        if (m == null && ext.equals("ts")) m = "video/mp2t";
        if (m == null && ext.equals("apk")) m = "application/vnd.android.package-archive";
        return m == null ? "application/octet-stream" : m;
    }

    @Override public boolean onCreate() { return true; }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) {
        try {
            File f = fileOf(uri);
            MatrixCursor c = new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
            c.addRow(new Object[]{f.getName(), f.length()});
            return c;
        } catch (FileNotFoundException e) {
            return null;
        }
    }

    @Override
    public String getType(Uri uri) { return mimeOf(uri.getLastPathSegment()); }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(fileOf(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Uri insert(Uri uri, ContentValues v) { return null; }
    @Override public int delete(Uri uri, String s, String[] a) { return 0; }
    @Override public int update(Uri uri, ContentValues v, String s, String[] a) { return 0; }
}
