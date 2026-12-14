package com.dm.core;

import java.util.Locale;

/** 网页里正在播放的视频的地址检测 */
public final class SiteFix {
    private SiteFix() { }

    /**
     * 网页里正在播放的视频：直接读它的播放地址告诉 DM（有些网站的视频地址没有 .mp4 这样的后缀，按地址认不出来）。
     * blob: 开头的是网页自己拼出来的，读不到真实地址，这种靠网络请求里的 m3u8 检测。
     */
    public static final String MEDIA_JS = "(function(){if(window.__dms)return;window.__dms=1;var seen={};"
            + "function scan(){try{document.querySelectorAll('video,audio').forEach(function(v){"
            // 只报真正在播放或播放过的（预览用的、没点过的不算）
            + "if(v.paused&&!(v.played&&v.played.length))return;"
            + "var l=[v.currentSrc||v.src];v.querySelectorAll('source').forEach(function(x){l.push(x.src);});"
            + "l.forEach(function(s){if(s&&/^https?:/i.test(s)&&!seen[s]){seen[s]=1;DM.media(s);}});});}catch(e){}}"
            + "scan();if(window.__dmsI)clearInterval(window.__dmsI);window.__dmsI=setInterval(scan,1500);"
            + "if(window.__dmsP)document.removeEventListener('play',window.__dmsP,true);window.__dmsP=scan;document.addEventListener('play',scan,true);})();";

    /** 下载时用的后缀：地址里有常见的音视频后缀就用它（m3u8 存成 ts），没有就当 mp4 */
    public static String mediaExt(String url) {
        String path = url.replaceAll("[?#].*$", "");
        String seg = path.substring(path.lastIndexOf('/') + 1).toLowerCase(Locale.ROOT);
        int dot = seg.lastIndexOf('.');
        String ext = dot >= 0 ? seg.substring(dot + 1) : "";
        if (ext.matches("m3u8?")) return "ts";
        if (ext.matches("mp4|m4v|webm|flv|mov|mkv|ts|avi|wmv|3gp|mp3|m4a|aac|flac|wav|ogg|opus")) return ext;
        return "mp4";
    }
}
