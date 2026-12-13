'use strict';
// 多平台下载：链接识别、视频地址分类（和安卓版用同样的例子，包括用户发来的分享文字）
const S = require('../src/engine/mpsniff');
let n = 0;
const ok = (c, m) => { if (!c) { console.log('✗ ' + m); process.exit(1); } n++; console.log('✓ ' + m); };

const s1 = '7.66 :9pm b@a.nq fOx:/ 11/24 太刺激了！KM硬壳坦克300第一人称攀岩 差点翻了@CADDXFPV # caddx # caddxfpv # 带着caddx玩RC # KM坦克300 # RC攀爬车  https://v.douyin.com/5R6YahBKgqs/ 复制此链接，打开Dou音搜索，直接观看视频！';
const s3 = '花一份钱就能体验3副耳机的快乐!简直发现了新大陆!#一仓六耳机 #蓝牙耳机推荐 #蓝牙耳机 #好耳机的重要性 https://v.douyin.com/4vOK-QP6DSY/ 复制此链接，打开【抖音】，直接观看视频！';
const b1 = '【菲利大叔高密度56LED灯环v15遥控器适配完成，炫酷灯效覆盖主流穿越机开源控】https://www.bilibili.com/video/BV1shyJzfEZ7?vd_source=1c86fc7b16c268827b0563527cb92cc1';
const b2 = '【255人混战！玩家做的战地1离线人机补丁太牛了！】https://www.bilibili.com/video/BV1oikhzTEA8?vd_source=1c86fc7b16c268827b0563527cb92cc1';
const x1 = '70 【Lulu好物分享|治愈身心的神仙洁面😶‍🌫️ - 白鹿 | 小红书 - 你的生活兴趣社区】 😆 gnLUlBcmu45qW2Y 😆 https://www.rednote.com/discovery/item/61681f6a000000000102e2ca?source=webshare&xhsshare=pc_web&xsec_source=pc_share';
const x2 = '2 【 鼻涕虫 | 小红书 - 你的生活兴趣社区】 😆 6lCYV8P3oVahpfo 😆 https://www.rednote.com/discovery/item/6afe52800000000026026e6d?source=webshare&xhsshare=pc_web&xsec_source=pc_share';
const ig = 'https://www.instagram.com/p/Dgr-a1CBa9d/?utm_source=ig_web_copy_link&jplx=NTc4MTIwNjQ2YQ==';
const tk = 'https://vt.tiktok.com/ZSGkG6umr/\n\n\nhttps://vt.tiktok.com/ZSGkGB8we/';

ok(S.findLink(s1) === 'https://v.douyin.com/5R6YahBKgqs/' && S.platform(S.findLink(s1)) === 'douyin', '抖音分享文字里找到链接');
ok(S.findLink(s3) === 'https://v.douyin.com/4vOK-QP6DSY/', '抖音链接带 -');
ok(S.findLink(b1).startsWith('https://www.bilibili.com/video/BV1shyJzfEZ7') && S.platform(S.findLink(b2)) === 'bilibili', 'B站分享文字（链接紧跟在】后面）');
ok(S.platform(S.findLink(x1)) === 'xiaohongshu' && S.platform(S.findLink(x2)) === 'xiaohongshu', '小红书国际版 rednote.com');
ok(S.findLink(ig) === ig && S.platform(ig) === 'instagram', 'Instagram 链接（结尾 == 保留）');
ok(S.findLink(tk) === 'https://vt.tiktok.com/ZSGkG6umr/' && S.platform(S.findLink(tk)) === 'tiktok', 'TikTok 短链接（两个一起粘贴取第一个）');
ok(S.findLink('Check this out vm.tiktok.com/ZMabc123/ wow') === 'https://vm.tiktok.com/ZMabc123/', '不带 http 的短链接');
ok(S.findLink('没有链接') === null, '没有链接');
const titles = [[s1, '太刺激了！KM硬壳坦克300第一人称攀岩 差点翻了'], [s3, '花一份钱就能体验3副耳机的快乐!简直发现了新大陆!'],
  [b1, '菲利大叔高密度56LED灯环v15遥控器适配完成，炫酷灯效覆盖主流穿越机开源控'], [b2, '255人混战！玩家做的战地1离线人机补丁太牛了！'], [x2, '鼻涕虫']];
for (const [t, want] of titles) { const got = S.titleFromShare(t, S.findLink(t)); ok(got === want, '分享文字取文件名：' + got); }
ok(/^Lulu好物分享\|治愈身心的神仙洁面/.test(S.titleFromShare(x1, S.findLink(x1))) && !/小红书|gnLU/.test(S.titleFromShare(x1, S.findLink(x1))), '小红书去掉“| 小红书 - …”和口令码');

const d = S.classify('https://v26-web.douyinvod.com/abc123/6789/video/tos/cn/tos-cn-ve-15/oA1B2C/?a=6383&mime_type=video_mp4&br=1145&ft=abc', null);
const d2 = S.classify('https://v26-web.douyinvod.com/xyz999/6789/video/tos/cn/tos-cn-ve-15/oA1B2C/?a=6383&mime_type=video_mp4&br=1145&ft=zzz', null);
ok(d && d.kind === 'av' && d.key === d2.key, '抖音视频（签名不同算同一个）');
const bv = S.classify('https://upos-sz-mirror08c.bilivideo.com/upgcxcode/63/36/1176536363/1176536363-1-30080.m4s?e=1', null);
const bh = S.classify('https://upos-sz-mirror08c.bilivideo.com/upgcxcode/63/36/1176536363/1176536363-1-100050.m4s?e=1', null);
const ba = S.classify('https://upos-sz-mirror08c.bilivideo.com/upgcxcode/63/36/1176536363/1176536363-1-30280.m4s?e=1', null);
ok(bv.kind === 'v' && bv.quality === 1080 && bv.codec === 'avc' && ba.kind === 'a', 'B站 m4s：画面 1080P H.264、声音');
ok(S.classify('https://rr3---sn.googlevideo.com/videoplayback?itag=137&range=0-1', null) === null, 'YouTube 分段不收');
ok(S.classify('https://scontent.cdninstagram.com/v/t51/123_n.jpg', null) === null && S.classify('https://scontent.cdninstagram.com/o1/v/t16/AQM.mp4?efg=x', null).kind === 'av', 'Instagram：图片不收、mp4 收');
ok(S.classify('https://sns-video-bd.xhscdn.com/stream/110/258/01e5f2c1_258.mp4', null).kind === 'av', '小红书视频');
ok(S.classify('https://v16-webapp-prime.tiktok.com/video/tos/useast2a/x/abc/?mime_type=video_mp4', null).kind === 'av', 'TikTok 视频');
ok(S.classify('https://www.douyin.com/aweme/v1/web/emoji/list/', 'application/json') === null, '接口不收');
ok(S.classify('https://cdn.x.com/a/b.mp4', 'video/mp4').kind === 'av' && S.classify('https://cdn.x.com/a/song', 'audio/mpeg').kind === 'a', '按服务器返回的类型识别');
const org = S.organize([bv, ba, d, d2, bh]);
ok(org.length === 4 && org[0].kind === 'av' && org[org.length - 1].kind === 'a', '整理：完整视频在前、声音在后、不重复');
const pick = S.pickDefault(S.organize([bh, bv, ba]), true);
ok(pick.length === 2 && pick[0] === bv && pick[1] === ba, 'B站默认：同清晰度优先 H.264 画面 + 声音');
ok(S.pickDefault(S.organize([d])).length === 1, '抖音默认：一个完整视频');
console.log(`全部通过（${n} 项）`);
