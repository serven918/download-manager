'use strict';
// 多平台下载：从分享文字里找链接、判断平台；网页播放时加载的地址里，哪些是视频、音频，怎么分类、去重、挑最好的。
// 和安卓版 MediaSniff.java / Links.java 规则一致。只看网页自己请求的地址，不额外向平台发请求。

const PLATFORMS = [
  ['douyin', '抖音'], ['tiktok', 'TikTok'], ['xiaohongshu', '小红书'], ['bilibili', 'B站'], ['youtube', 'YouTube'], ['instagram', 'Instagram'],
];
const platformName = (p) => (PLATFORMS.find((x) => x[0] === p) || [p, p || '网页'])[1];

const URL_RE = /https?:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+/gi;
const BARE_RE = /(?<![\w.])((?:v\.douyin\.com|b23\.tv|xhslink\.com|vm\.tiktok\.com|vt\.tiktok\.com|youtu\.be|(?:www\.|m\.)?(?:youtube|bilibili|douyin|tiktok|instagram|xiaohongshu|rednote)\.com)\/[\w\-.~/?#@!$&'()*+,;=%]+)/gi;
const trimUrl = (u) => u.replace(/[)\]，。！？、；：”’》】,.;:!?'"]+$/, '');

function platform(url) {
  let h;
  try { h = new URL(url).hostname.toLowerCase(); } catch (_) { return null; }
  if (/(^|\.)(i?esdouyin|douyin)\.com$/.test(h)) return 'douyin';
  if (/(^|\.)tiktok\.com$/.test(h)) return 'tiktok';
  if (/(^|\.)(xiaohongshu|xhslink|rednote)\.com$/.test(h)) return 'xiaohongshu'; // rednote.com 是小红书国际版
  if (/(^|\.)bilibili\.com$/.test(h) || /(^|\.)b23\.tv$/.test(h)) return 'bilibili';
  if (/(^|\.)(youtube|youtube-nocookie)\.com$/.test(h) || h === 'youtu.be') return 'youtube';
  if (/(^|\.)instagram\.com$/.test(h) || h === 'instagr.am') return 'instagram';
  return null;
}

/** 文字里第一个支持的平台链接；没有支持的平台时返回第一个链接；没有链接返回 null */
function findLink(text) {
  if (!text) return null;
  let first = null;
  for (const m of String(text).matchAll(URL_RE)) {
    const u = trimUrl(m[0]);
    if (!first) first = u;
    if (platform(u)) return u;
  }
  for (const m of String(text).matchAll(BARE_RE)) {
    const u = 'https://' + trimUrl(m[1]);
    if (platform(u)) return u;
  }
  return first;
}

function biliQuality(id) {
  switch (id % 1000) {
    case 127: return 4320;
    case 126: case 125: case 120: return 2160;
    case 116: case 112: case 80: return 1080;
    case 74: case 64: return 720;
    case 32: return 480;
    case 16: return 360;
    default: return 0;
  }
}

/** 去掉签名、过期时间这些每次都变的参数，同一个文件得到同一个 key */
function stripSign(url) {
  const vi = url.indexOf('/video/tos/');
  if (vi > 0) url = url.slice(0, url.indexOf('/', 8)) + url.slice(vi);
  const [base, q] = url.split('?');
  if (!q) return base;
  return base + '?' + q.split('&').filter((kv) => /^(video_id|item_id|vid|id|file_id|mime_type|br|ratio|line|source)=/i.test(kv)).join('&');
}

/** 这个地址是不是视频 / 音频；不是返回 null。mime 可以为空 */
function classify(url, mime) {
  if (!url || !/^https?:/i.test(url)) return null;
  const u = url.toLowerCase();
  const p = u.split(/[?#]/)[0];
  const m = (mime || '').toLowerCase();
  if (u.includes('googlevideo.com/videoplayback')) return null; // YouTube 边播边分段加载，整段下载不了
  if (p.endsWith('.m3u8') || m.includes('mpegurl')) return { url, kind: 'hls', ext: 'ts', quality: 0, key: p, codec: '' };
  if (p.endsWith('.m4s')) { // B站：画面、声音分开；编号 302xx 是声音
    const id = (/-(\d{5})\.m4s$/.exec(p) || [])[1];
    const audio = !!id && id.startsWith('302');
    return { url, kind: audio ? 'a' : 'v', ext: audio ? 'm4a' : 'mp4', quality: !audio && id ? biliQuality(Number(id)) : 0, key: p, codec: !audio && id ? (id.startsWith('30') ? 'avc' : 'hevc') : '' };
  }
  const videoExt = /\.(mp4|m4v|mov|webm|flv)$/.test(p);
  const audioExt = /\.(mp3|m4a|aac|flac|ogg|opus)$/.test(p);
  const videoMime = m.startsWith('video/') || u.includes('mime_type=video') || u.includes('mime=video');
  const audioMime = m.startsWith('audio/') || u.includes('mime_type=audio') || u.includes('mime=audio');
  const cdnVideo = /^https?:\/\/[^/]*(douyinvod\.com|douyincdn\.com|zjcdn\.com|amemv\.com|tiktokcdn[^/]*\.com|tiktokv\.com|xhscdn\.com|bilivideo\.(com|cn)|akamaized\.net)\//.test(u)
    && (/\/(video|stream|tos|obj|aweme)\//.test(u) || videoExt);
  if (u.includes('cdninstagram.com') || u.includes('fbcdn.net')) {
    if (!videoExt && !videoMime) return null; // Instagram 的图片也在这些服务器上
    if (u.includes('bytestart=') || u.includes('byteend=')) return null; // 分段片段
  }
  let kind, ext;
  if (audioExt || (audioMime && !videoMime)) { kind = 'a'; ext = audioExt ? p.replace(/.*\./, '') : 'm4a'; }
  else if (videoExt || videoMime || cdnVideo) { kind = 'av'; ext = videoExt ? p.replace(/.*\./, '') : 'mp4'; }
  else return null;
  if (/(\/ad\/|\/ads\/|adsystem|doubleclick|preview|\/emoji|\/sticker|\.gif)/.test(u)) return null;
  const h = (/(?:height|h)=(\d{3,4})/.exec(u) || /(\d{3,4})p/.exec(p) || [])[1];
  return { url, kind, ext, quality: h ? Number(h) : 0, key: stripSign(url), codec: '' };
}

const rank = (k) => ({ av: 0, v: 1, hls: 2 }[k] ?? 3);

/** 去重，按“画面+声音 → 画面 → 视频流 → 声音”排，同类里清晰度高的在前 */
function organize(raw) {
  const m = new Map();
  for (const it of raw) {
    if (!it) continue;
    const old = m.get(it.key);
    if (!old || (it.size || 0) > (old.size || 0)) m.set(it.key, it);
  }
  return [...m.values()].sort((x, y) => rank(x.kind) - rank(y.kind) || y.quality - x.quality || (y.size || 0) - (x.size || 0));
}

/** 默认下载哪几个：有完整视频就下第一个；B站那种分开的，下最清楚的画面 + 声音 */
function pickDefault(list, preferAvc = true) {
  const whole = list.find((x) => x.kind === 'av' || x.kind === 'hls');
  if (whole) return [whole];
  let v = null;
  for (const it of list) {
    if (it.kind !== 'v') continue;
    if (!v) v = it;
    else if (preferAvc && it.quality === v.quality && it.codec === 'avc' && v.codec !== 'avc') v = it;
  }
  const a = list.find((x) => x.kind === 'a');
  return [v, a].filter(Boolean);
}

/** 作品标题做文件名：去掉话题标签、@、平台后缀，太长截断 */
function cleanTitle(t) {
  if (!t) return '';
  t = String(t).replace(/\s*#\s*\S+/g, ' ').replace(/@\S+/g, ' ')
    .replace(/\s*[|｜]\s*(小红书|rednote|RedNote).*$/, '')
    .replace(/\s*[-_|–—]\s*(抖音|TikTok|小红书|哔哩哔哩|bilibili|YouTube|Instagram)[^-_|–—]*$/, '')
    .replace(/\s*-\s*(抖音|douyin)\s*$/i, '')
    .replace(/\s+/g, ' ').trim();
  return t.length > 60 ? t.slice(0, 60).trim() : t;
}

/** 分享文字里的标题：去掉链接、“复制此链接…”、开头的口令码、【】、小红书口令码 */
function titleFromShare(text, url) {
  if (!text) return '';
  let t = url ? String(text).split(url).join(' ') : String(text);
  t = t.replace(/https?:\/\/\S+/g, ' ')
    .replace(/复制此链接.*|复制本条信息.*|打开.{0,8}(搜索|观看|App|APP|app).*/g, '')
    .replace(/^[\s\d.:/@a-zA-Z]{0,30}(?=[一-龥【])/, '')
    .replace(/[【】]/g, ' ')
    .replace(/😆\s*\w{8,}\s*😆/g, ' ');
  return cleanTitle(t);
}

module.exports = { PLATFORMS, platformName, platform, findLink, classify, organize, pickDefault, cleanTitle, titleFromShare };
