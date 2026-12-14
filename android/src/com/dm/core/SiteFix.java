package com.dm.core;

import java.util.Locale;

/** 个别网站的小修整（在 DM 浏览器里打开时用），以及网页里正在播放的视频的地址检测 */
public final class SiteFix {
    private SiteFix() { }

    /**
     * 网页里正在播放的视频：直接读它的播放地址告诉 DM（有些网站的视频地址没有 .mp4 这样的后缀，按地址认不出来）。
     * blob: 开头的是网页自己拼出来的，读不到真实地址，这种靠网络请求里的 m3u8 检测。
     */
    public static final String MEDIA_JS = "(function(){if(window.__dms)return;window.__dms=1;var seen={};"
            + "function scan(){try{document.querySelectorAll('video,audio,video source,audio source').forEach(function(v){var s=v.currentSrc||v.src;"
            + "if(s&&/^https?:/i.test(s)&&!seen[s]){seen[s]=1;DM.media(s);}});}catch(e){}}"
            + "scan();setInterval(scan,1500);document.addEventListener('play',scan,true);})();";

    /** 这个网站要不要做修整；返回要放进网页的脚本，没有就返回 null */
    public static String jsFor(String host) {
        if (host == null) return null;
        host = host.toLowerCase(Locale.ROOT);
        if (host.equals("hongguoduanju.com") || host.endsWith(".hongguoduanju.com")) return HONGGUO;
        return null;
    }

    /** 红果短剧网页：去掉“前往「红果短剧」免费看全集”和顶部“打开App”那一条 */
    static final String HONGGUO = "(function(){if(window.__dmhg)return;window.__dmhg=1;"
            + "var st=document.createElement('style');"
            + "st.textContent='[class*=\"mobile-guide\"],[class*=\"m-guide-\"],[class*=\"open-app\"],[class*=\"openApp\"],[class*=\"download-bar\"]{display:none!important}';"
            + "(document.head||document.documentElement).appendChild(st);"
            + "var W=/前往.{0,6}红果短剧.{0,8}(免费看全集|App)|打开\\s*App/i;"
            + "function hide(){try{var all=document.querySelectorAll('a,button,div,span,p');for(var i=0;i<all.length;i++){var e=all[i];"
            + "if(e.__dmh||e.children.length>4)continue;var t=(e.textContent||'').replace(/\\s+/g,'');if(t.length>40||!W.test(t))continue;"
            // 往上找到整条横幅（不超过屏幕高度的四分之一），整条藏起来
            + "var b=e,p=e.parentElement;while(p&&p!==document.body&&p.getBoundingClientRect().height<innerHeight/4&&(p.textContent||'').replace(/\\s+/g,'').length<60){b=p;p=p.parentElement;}"
            + "b.style.setProperty('display','none','important');b.__dmh=1;}}catch(x){}}"
            + "hide();new MutationObserver(function(){clearTimeout(window.__dmht);window.__dmht=setTimeout(hide,200);}).observe(document.documentElement,{childList:true,subtree:true});})();";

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
