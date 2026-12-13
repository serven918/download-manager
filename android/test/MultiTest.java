import com.dm.core.*;
import java.util.*;
public class MultiTest {
  static void ok(boolean c, String m){ if(!c) throw new AssertionError(m); System.out.println("✓ "+m); }
  public static void main(String[] a) {
    String s1 = "7.66 :9pm b@a.nq fOx:/ 11/24 太刺激了！KM硬壳坦克300第一人称攀岩 差点翻了@CADDXFPV # caddx # caddxfpv # 带着caddx玩RC # KM坦克300 # RC攀爬车  https://v.douyin.com/5R6YahBKgqs/ 复制此链接，打开Dou音搜索，直接观看视频！";
    String s2 = "花一份钱就能体验3副耳机的快乐!简直发现了新大陆!#一仓六耳机 #蓝牙耳机推荐 #蓝牙耳机 #好耳机的重要性 https://v.douyin.com/4vOK-QP6DSY/ 复制此链接，打开【抖音】，直接观看视频！";
    ok("https://v.douyin.com/5R6YahBKgqs/".equals(Links.find(s1)) && "douyin".equals(Links.platform(Links.find(s1))), "抖音分享文字（夹着 @ 和话题）里找到链接：" + Links.find(s1));
    ok("https://v.douyin.com/4vOK-QP6DSY/".equals(Links.find(s2)), "抖音分享文字（链接带 -）里找到链接：" + Links.find(s2));
    ok("https://b23.tv/BV1GJ411x7h7".equals(Links.find("【千万别看-哔哩哔哩】 https://b23.tv/BV1GJ411x7h7")) && "bilibili".equals(Links.platform("https://b23.tv/x")), "B站分享文字");
    ok("https://xhslink.com/a/AbCd12".equals(Links.find("快来看看 http://xhslink.com/a/AbCd12，复制本条信息")) || "http://xhslink.com/a/AbCd12".equals(Links.find("快来看看 http://xhslink.com/a/AbCd12，复制本条信息")), "小红书短链接后面紧跟中文逗号：" + Links.find("快来看看 http://xhslink.com/a/AbCd12，复制本条信息"));
    ok("https://vm.tiktok.com/ZMabc123/".equals(Links.find("Check this out vm.tiktok.com/ZMabc123/ wow")), "不带 http 的 TikTok 短链接：" + Links.find("Check this out vm.tiktok.com/ZMabc123/ wow"));
    ok("youtube".equals(Links.platform("https://youtu.be/jNQXAC9IVRw")) && "instagram".equals(Links.platform("https://www.instagram.com/reel/Cabc/")), "识别 YouTube、Instagram");
    ok(Links.find("没有链接的文字") == null, "没有链接时返回空");

    MediaSniff.Item d = MediaSniff.classify("https://v26-web.douyinvod.com/abc123/6789/video/tos/cn/tos-cn-ve-15/oA1B2C/?a=6383&ch=26&mime_type=video_mp4&qs=0&br=1145&bt=1145&ft=abc&l=2026121322", null);
    ok(d != null && "av".equals(d.kind), "抖音视频服务器的地址（看不出扩展名）认作完整视频");
    MediaSniff.Item bv = MediaSniff.classify("https://upos-sz-mirror08c.bilivideo.com/upgcxcode/63/36/1176536363/1176536363-1-100050.m4s?e=ig8euxZM&deadline=1", null);
    MediaSniff.Item bv2 = MediaSniff.classify("https://upos-sz-mirror08c.bilivideo.com/upgcxcode/63/36/1176536363/1176536363-1-30080.m4s?e=ig8&deadline=1", null);
    MediaSniff.Item ba = MediaSniff.classify("https://upos-sz-mirror08c.bilivideo.com/upgcxcode/63/36/1176536363/1176536363-1-30280.m4s?e=ig8&deadline=1", null);
    ok(bv2 != null && "v".equals(bv2.kind) && bv2.quality == 1080 && ba != null && "a".equals(ba.kind), "B站 m4s：30080 是 1080P 画面，30280 是声音");
    ok(MediaSniff.classify("https://rr3---sn-a5mekn6r.googlevideo.com/videoplayback?expire=1&itag=137&mime=video%2Fmp4&range=0-12345", null) == null, "YouTube 分段加载的地址不收（整段下载不了）");
    ok(MediaSniff.classify("https://sns-webpic-qc.xhscdn.com/202612/abc!nd_dft_wlteh_webp_3", "image/webp") == null, "小红书图片不收");
    MediaSniff.Item x = MediaSniff.classify("https://sns-video-bd.xhscdn.com/stream/110/258/01e5f2c1d0a1b2c3_258.mp4", null);
    ok(x != null && "av".equals(x.kind), "小红书视频");
    ok(MediaSniff.classify("https://scontent-icn2-1.cdninstagram.com/v/t51.2885-15/123_n.jpg?stp=dst", null) == null
        && MediaSniff.classify("https://scontent.cdninstagram.com/o1/v/t16/f2/m86/AQM.mp4?efg=x&bytestart=0&byteend=999", null) == null
        && MediaSniff.classify("https://scontent.cdninstagram.com/o1/v/t16/f2/m86/AQM.mp4?efg=x", null) != null, "Instagram：图片和分段片段不收，完整 mp4 收");
    MediaSniff.Item t = MediaSniff.classify("https://v16-webapp-prime.tiktok.com/video/tos/useast2a/tos-useast2a-pve-0068/abc/?a=1988&mime_type=video_mp4&br=2000", null);
    ok(t != null && "av".equals(t.kind), "TikTok 视频");
    MediaSniff.Item hls = MediaSniff.classify("https://cdn.x.com/live/index.m3u8?t=1", null);
    ok(hls != null && "hls".equals(hls.kind), "m3u8 视频流");
    ok(MediaSniff.classify("https://www.douyin.com/aweme/v1/web/emoji/list/", "application/json") == null, "接口、网页不收");
    // 同一个视频签名不同（每次请求都变）算一个
    MediaSniff.Item d2 = MediaSniff.classify("https://v26-web.douyinvod.com/xyz999/6789/video/tos/cn/tos-cn-ve-15/oA1B2C/?a=6383&ch=26&mime_type=video_mp4&qs=0&br=1145&bt=1145&ft=zzz&l=2026", null);
    List<MediaSniff.Item> org = MediaSniff.organize(Arrays.asList(bv, ba, bv2, d, d2));
    ok(org.size() == 4 && "av".equals(org.get(0).kind) && "v".equals(org.get(1).kind) && org.get(1).quality >= org.get(2).quality && "a".equals(org.get(3).kind), "整理：完整视频在前，画面按清晰度排，声音在后，同一个视频不重复");
    List<MediaSniff.Item> pick = MediaSniff.pickDefault(MediaSniff.organize(Arrays.asList(bv, ba, bv2)));
    ok(pick.size() == 2 && "v".equals(pick.get(0).kind) && "a".equals(pick.get(1).kind), "B站默认下载：最清楚的画面 + 声音（下载后合成）");
    ok(MediaSniff.pickDefault(MediaSniff.organize(Arrays.asList(d))).size() == 1, "抖音默认下载：一个完整视频");
    ok("太刺激了！KM硬壳坦克300第一人称攀岩 差点翻了".equals(MediaSniff.cleanTitle("太刺激了！KM硬壳坦克300第一人称攀岩 差点翻了@CADDXFPV # caddx # caddxfpv - 抖音")), "文件名去掉话题、@、“- 抖音”：" + MediaSniff.cleanTitle("太刺激了！KM硬壳坦克300第一人称攀岩 差点翻了@CADDXFPV # caddx # caddxfpv - 抖音"));
    String s3 = "花一份钱就能体验3副耳机的快乐!简直发现了新大陆!#一仓六耳机 #蓝牙耳机推荐 #蓝牙耳机 #好耳机的重要性 https://v.douyin.com/4vOK-QP6DSY/ 复制此链接，打开【抖音】，直接观看视频！";
    String b1 = "【菲利大叔高密度56LED灯环v15遥控器适配完成，炫酷灯效覆盖主流穿越机开源控】https://www.bilibili.com/video/BV1shyJzfEZ7?vd_source=1c86fc7b16c268827b0563527cb92cc1";
    String b2 = "【255人混战！玩家做的战地1离线人机补丁太牛了！】https://www.bilibili.com/video/BV1oikhzTEA8?vd_source=1c86fc7b16c268827b0563527cb92cc1";
    ok(Links.find(b1).startsWith("https://www.bilibili.com/video/BV1shyJzfEZ7") && "bilibili".equals(Links.platform(Links.find(b1))), "B站分享文字（链接紧跟在】后面）：" + Links.find(b1));
    ok(Links.find(b2).contains("BV1oikhzTEA8"), "第二个 B站链接：" + Links.find(b2));
    String[][] titles = {
      {s1, "太刺激了！KM硬壳坦克300第一人称攀岩 差点翻了"},
      {s3, "花一份钱就能体验3副耳机的快乐!简直发现了新大陆!"},
      {b1, "菲利大叔高密度56LED灯环v15遥控器适配完成，炫酷灯效覆盖主流穿越机开源控"},
      {b2, "255人混战！玩家做的战地1离线人机补丁太牛了！"},
    };
    for (String[] tt : titles) { String got = MediaSniff.titleFromShare(tt[0], Links.find(tt[0])); ok(got.equals(tt[1]), "分享文字取文件名：" + got + (got.equals(tt[1]) ? "" : "（应为 " + tt[1] + "）")); }
    String tk = "https://vt.tiktok.com/ZSGkG6umr/\n\n\nhttps://vt.tiktok.com/ZSGkGB8we/";
    ok("https://vt.tiktok.com/ZSGkG6umr/".equals(Links.find(tk)) && "tiktok".equals(Links.platform(Links.find(tk))), "TikTok 短链接（两个链接一起粘贴时取第一个）：" + Links.find(tk));
    ok("tiktok".equals(Links.platform("https://vt.tiktok.com/ZSGkGB8we/")), "第二个 TikTok 链接也识别");
    String ig = "https://www.instagram.com/p/Dgr-a1CBa9d/?utm_source=ig_web_copy_link&jplx=NTc4MTIwNjQ2YQ==";
    ok(ig.equals(Links.find(ig)) && "instagram".equals(Links.platform(Links.find(ig))), "Instagram 链接（结尾的 == 也保留）：" + Links.find(ig));
    String x1 = "70 【Lulu好物分享|治愈身心的神仙洁面😶‍🌫️ - 白鹿 | 小红书 - 你的生活兴趣社区】 😆 gnLUlBcmu45qW2Y 😆 https://www.rednote.com/discovery/item/61681f6a000000000102e2ca?source=webshare&xhsshare=pc_web&xsec_source=pc_share";
    String x2 = "2 【 鼻涕虫 | 小红书 - 你的生活兴趣社区】 😆 6lCYV8P3oVahpfo 😆 https://www.rednote.com/discovery/item/6afe52800000000026026e6d?source=webshare&xhsshare=pc_web&xsec_source=pc_share";
    ok("https://www.rednote.com/discovery/item/61681f6a000000000102e2ca?source=webshare&xhsshare=pc_web&xsec_source=pc_share".equals(Links.find(x1)) && "xiaohongshu".equals(Links.platform(Links.find(x1))), "小红书国际版 rednote.com 链接识别成小红书");
    ok("xiaohongshu".equals(Links.platform(Links.find(x2))), "第二个 rednote.com 链接");
    String t1 = MediaSniff.titleFromShare(x1, Links.find(x1)), t2 = MediaSniff.titleFromShare(x2, Links.find(x2));
    ok(t1.startsWith("Lulu好物分享|治愈身心的神仙洁面") && !t1.contains("小红书") && !t1.contains("gnLU"), "小红书分享取文件名（去掉“| 小红书 - 你的生活兴趣社区”和口令码）：" + t1);
    ok("鼻涕虫".equals(t2), "小红书分享取文件名：" + t2);
    System.out.println("全部通过");
  }
}
