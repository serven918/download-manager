// “清除重新检测”：只挑出正在播放的那一个（DM-player，规则和安卓版一样）
const { Tracker, parsePlaylist } = require('../player/redetect.js');
let fail = 0;
const check = (ok, msg) => { console.log((ok ? '✓ ' : '✗ ') + msg); if (!ok) fail++; };

// 截图里的情况：三个视频流几乎同时加载
const A = 'https://yd.test/v/5407ef-h.m3u8?t=1', B = 'https://yd.test/x/22b67bbb50a5.m3u8', C = 'https://yd.test/v/5407ef-h.m3u8?t=2';
const tr = new Tracker();
let now = 1000000;
for (const u of [A, B, C]) tr.media(7, u, now++);
check(JSON.stringify(tr.pick(7, [A, B, C])) === JSON.stringify([C]), '认不出分片：只取最后加载的那一个');

// 读出了分片：网页在下载 B 的分片 → 只剩 B（哪怕 C 是后加载的）
tr.playlist(7, B, '#EXTM3U\n#EXTINF:5,\nseg-1.jpg?k=1\n#EXTINF:5,\nhttps://img.test/a/seg-2.png\n#EXT-X-ENDLIST\n');
tr.request(7, 'https://yd.test/x/seg-1.jpg?k=9', now + 5000);
check(JSON.stringify(tr.pick(7, [A, B, C])) === JSON.stringify([B]), '认得出分片（伪装成图片的也行）：只检测出正在下载分片的那一个');

// 暂停很久：还是它
tr.request(7, 'https://img.test/a/seg-2.png', now + 9000);
check(JSON.stringify(tr.pick(7, [A, B, C])) === JSON.stringify([B]), '暂停很久后：还是最后下载分片的那个');

// 总列表跟着画质一起
const t2 = new Tracker();
const M = 'https://v.test/vod/master.m3u8', V = 'https://v.test/vod/hd/index.m3u8', AD = 'https://ad.test/ad.m3u8';
[AD, M, V].forEach((u, i) => t2.media(1, u, 100 + i));
t2.playlist(1, M, '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\nhd/index.m3u8\n');
t2.playlist(1, V, '#EXTM3U\n#EXTINF:5,\na.ts\n');
t2.request(1, 'https://v.test/vod/hd/a.ts', 9999);
check(JSON.stringify(t2.pick(1, [AD, M, V])) === JSON.stringify([M, V]), '总列表跟着它的画质一起，广告不出来');

// 同文件夹的 .ts（列表还没读完）
const t3 = new Tracker();
const E3 = 'https://cdn.test/ep3/index.m3u8', E4 = 'https://cdn.test/ep4/index.m3u8';
t3.media(2, E3, 10); t3.media(2, E4, 11);
t3.request(2, 'https://cdn.test/ep3/007.ts', 500);
check(JSON.stringify(t3.pick(2, [E3, E4])) === JSON.stringify([E3]), '按同文件夹的分片认：在播第3集就只检测出第3集');

// 直接的 mp4：边播边下，最近请求的那个
const t4 = new Tracker();
const P1 = 'https://m.test/a.mp4', P2 = 'https://m.test/b.mp4';
t4.media(3, P1, 1000); t4.media(3, P2, 1001); t4.request(3, P1, 60000); // 播了一分钟，一直在下载 a.mp4
check(JSON.stringify(t4.pick(3, [P1, P2])) === JSON.stringify([P1]), 'mp4：最近还在下载的那个');

// 换了网页：记录清空；第一次见到的视频流才去读
const t5 = new Tracker();
check(t5.media(4, A) === true && t5.media(4, A) === false, '同一个视频流只读一次');
t5.reset(4);
check(t5.pick(4, [A]).length === 0, '打开新网页后：以前的记录不要了');
check(parsePlaylist('#EXTM3U\n#EXTINF:5,\n/s/1.ts\n', 'https://h.test/p/i.m3u8').segments[0] === 'https://h.test/s/1.ts', '分片地址按视频流地址补全');

console.log(fail ? '有失败' : '全部通过');
process.exit(fail ? 1 : 0);
