/**
 * “清除重新检测”（和安卓版 com.dm.core.Redetect 同样的规则）：不用重新播放，从这个网页加载过的视频地址里只挑出现在正在播放的那一个。
 * 怎么认：网页正在（或暂停前最后）下载哪个视频流的分片，就是在播哪个。
 * - 每个视频流（m3u8）第一次出现时读出里面的分片地址，网页下载分片时就知道是哪个视频流的（segAt）；
 * - 认不出分片的（分片伪装成图片、列表还没读完），退一步看同文件夹的 .ts / .m4s（dirAt）；直接的 mp4 这类边播边下，看它自己最后一次请求的时间；
 * - 都没有，就取最后加载的那一个。总列表（几种画质）跟着它的画质一起带上。
 */
(function (root) {
'use strict';
const WINDOW_MS = 3000; // 视频和音频分开两个流时，两个都在下载，差几秒以内都算

const key = (u) => String(u).split(/[?#]/)[0];
const dir = (u) => { const k = key(u); return k.slice(0, k.lastIndexOf('/') + 1); };
const isPlaylist = (u) => /\.(m3u8?|mpd)$/i.test(key(u));
const isSegment = (u) => /\.(ts|m4s)$/i.test(key(u));

/** 解析 m3u8：分片地址、各个画质的地址（最清晰的在前）、时长、最清晰的分辨率 */
function parsePlaylist(text, base) {
  const segments = [], vars = [];
  let stream = null, duration = 0;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      const bw = /BANDWIDTH=(\d+)/.exec(line), res = /RESOLUTION=(\d+)x(\d+)/.exec(line);
      stream = { bw: bw ? +bw[1] : 0, res: res ? `${res[1]}x${res[2]}` : '' };
      continue;
    }
    if (line.startsWith('#EXTINF:')) { duration += parseFloat(line.slice(8)) || 0; continue; }
    if (line.startsWith('#')) continue;
    let u = line;
    try { u = new URL(line, base).href; } catch (_) { /* 原样 */ }
    if (stream) { vars.push({ ...stream, url: u }); stream = null; } else segments.push(u);
  }
  vars.sort((x, y) => y.bw - x.bw);
  return { segments, variants: vars.map((v) => v.url), resolution: vars.length ? vars[0].res : '', duration, master: vars.length > 0 };
}

/** 1920x1080 → 1080p */
function quality(res) { const m = /^(\d+)x(\d+)$/.exec(res || ''); return m ? Math.min(+m[1], +m[2]) + 'p' : ''; }
function fmtDur(sec) {
  const t = Math.round(sec), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * 排好列表（和安卓版 MediaProbe.arrange 一样）：按检测到的先后，不挪位置；
 * 同一个视频的“某个画质”如果总列表也在，只留总列表；时长和网页上正在播放的视频最接近（差 3 秒以内）的那一个标“正在播放”。
 * list: [{ url, ... }]，infos: { url: { master, variants, resolution, duration } }
 */
function arrange(list, infos, playingSeconds) {
  const inMaster = new Set();
  for (const s of list) { const i = infos[s.url]; if (i && i.master) for (const v of i.variants) inMaster.add(key(v)); }
  const out = list.filter((s) => !inMaster.has(key(s.url))).map((s) => ({ s, info: infos[s.url] || null, playing: false }));
  let best = null, bestD = 4;
  if (playingSeconds > 0) for (const it of out) {
    if (!it.info || !(it.info.duration > 0)) continue;
    const d = Math.abs(it.info.duration - playingSeconds);
    if (d > 3) continue;
    // 一样接近时：有画面的优先（Instagram 的声音是单独一个文件，时长一样）
    if (d < bestD - 0.05 || (Math.abs(d - bestD) <= 0.05 && (!best || !(best.info.mp4 && best.info.hasVideo) || it.info.hasVideo))) { bestD = Math.min(bestD, d); best = it; }
  }
  if (best) best.playing = true;
  return out;
}

/** 说明文字：▶ 正在播放 · 1080p · 2 种画质，自动选最清晰 · 时长 45:00 · 可能是广告 */
function label(it) {
  const p = [];
  if (it.playing) p.push('▶ 正在播放');
  const i = it.info;
  if (i) {
    if (quality(i.resolution)) p.push(quality(i.resolution));
    if (i.master && i.variants.length > 1) p.push(`${i.variants.length} 种画质，自动选最清晰`);
    if (i.duration > 0) p.push('时长 ' + fmtDur(i.duration));
    if (i.mp4 && i.hasAudio && !i.hasVideo) p.push('只有声音');
    if (!it.playing && !i.mp4 && i.duration > 0 && i.duration < 60) p.push('可能是广告'); // 视频流里很短的多半是广告
  }
  return p;
}

/** 从一组时间里挑最新的（window 内的都算；window 为 0 时只要最新的一个，一样新取最后检测到的） */
function best(urls, act, window) {
  const max = Math.max(0, ...act);
  if (!max) return new Set();
  if (window === 0) {
    let last = null;
    urls.forEach((u, i) => { if (act[i] === max) last = u; });
    return new Set([last]);
  }
  return new Set(urls.filter((u, i) => act[i] > 0 && act[i] >= max - window));
}

/** 每个标签页（webContents）一份记录 */
class Tracker {
  constructor() { this.tabs = new Map(); }
  tab(id) {
    let t = this.tabs.get(id);
    if (!t) { t = { lastSeen: new Map(), segOwner: new Map(), segAt: new Map(), dirAt: new Map(), masterOf: new Map(), read: new Set(), info: new Map() }; this.tabs.set(id, t); }
    return t;
  }
  /** 打开了新网页：以前的记录不要了 */
  reset(id) { this.tabs.delete(id); }
  /** 检测到一个音视频地址；返回 true 表示是第一次见到的视频流，需要读一下里面的分片 */
  media(id, url, now = Date.now()) {
    const t = this.tab(id);
    t.lastSeen.set(url, now);
    if (!isPlaylist(url) || t.read.has(url)) return false;
    t.read.add(url);
    return true;
  }
  /** 读到了视频流的内容 */
  playlist(id, url, text) {
    const t = this.tabs.get(id);
    if (!t) return null;
    const p = parsePlaylist(text, url);
    for (const s of p.segments) t.segOwner.set(key(s), url);
    for (const v of p.variants) t.masterOf.set(key(v), url);
    const info = { master: p.master, variants: p.variants, resolution: p.resolution, duration: p.duration };
    t.info.set(url, info);
    return info;
  }
  /** 总列表的时长：用它最清晰那个画质的时长 */
  variantRead(id, masterUrl, variantUrl, text) {
    const t = this.tabs.get(id);
    if (!t) return;
    t.read.add(variantUrl); // 网页之后再加载它就不用重读
    const v = this.playlist(id, variantUrl, text);
    const m = t.info.get(masterUrl);
    if (m && v) m.duration = v.duration;
  }
  /** 读到了 mp4 文件开头 */
  mp4(id, url, info) { this.tab(id).info.set(url, info); }
  /** 各个地址读到的信息（时长、画质） */
  infos(id, urls) {
    const t = this.tabs.get(id), o = {};
    if (t) for (const u of urls) if (t.info.has(u)) o[u] = t.info.get(u);
    return o;
  }
  /** 网页的每个请求：是不是某个视频流的分片 */
  request(id, url, now = Date.now()) {
    const t = this.tabs.get(id);
    if (!t) return;
    const owner = t.segOwner.get(key(url));
    if (owner) t.segAt.set(owner, now);
    else if (isSegment(url)) t.dirAt.set(dir(url), now);
    else if (t.lastSeen.has(url)) t.lastSeen.set(url, now); // mp4 这类边播边下
  }
  /** 从 urls（按检测到的先后）里挑出正在播放的 */
  pick(id, urls) {
    const t = this.tabs.get(id);
    if (!t || !urls.length) return [];
    let chosen = best(urls, urls.map((u) => t.segAt.get(u) || 0), WINDOW_MS);
    if (!chosen.size) chosen = best(urls, urls.map((u) => (isPlaylist(u) ? t.dirAt.get(dir(u)) : t.lastSeen.get(u)) || 0), WINDOW_MS);
    if (!chosen.size) chosen = best(urls, urls.map((u) => t.lastSeen.get(u) || 0), 0);
    for (const c of [...chosen]) { const m = t.masterOf.get(key(c)); if (m) chosen.add(m); }
    return urls.filter((u) => chosen.has(u));
  }
}

/**
 * 读 mp4 文件开头（Instagram 的视频是一段一段读的，开头就有这些）：时长、有没有画面 / 声音。和安卓 DM 的 MediaProbe.probeMp4 一样。
 * buf：文件开头的字节（Buffer / Uint8Array）
 */
function parseMp4Head(buf) {
  const b = buf;
  const u32 = (o) => { if (o + 3 >= b.length) throw new Error('short'); return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]; };
  const u64 = (o) => u32(o) * 4294967296 + u32(o + 4);
  const r = { mvhdScale: 0, mvhdDur: 0, mehdDur: 0, sidxScale: 0, sidxSum: 0, trakMax: 0, video: false, audio: false };
  const walk = (from, to, depth) => {
    let o = from;
    while (o + 8 <= to && depth < 8) {
      let size = u32(o), hdr = 8;
      const type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
      if (size === 1 && o + 16 <= to) { size = u64(o + 8); hdr = 16; } else if (size === 0) size = to - o;
      if (size < hdr) return;
      const end = Math.min(to, o + size), p = o + hdr;
      try {
        if (['moov', 'trak', 'mdia', 'mvex', 'minf'].includes(type)) walk(p, end, depth + 1);
        else if (type === 'mvhd') { if (b[p] === 1) { r.mvhdScale = u32(p + 20); r.mvhdDur = u64(p + 24); } else { r.mvhdScale = u32(p + 12); r.mvhdDur = u32(p + 16); } }
        else if (type === 'mehd') r.mehdDur = b[p] === 1 ? u64(p + 4) : u32(p + 4);
        else if (type === 'mdhd') { const sc = b[p] === 1 ? u32(p + 20) : u32(p + 12), du = b[p] === 1 ? u64(p + 24) : u32(p + 16); if (sc > 0 && du > 0 && du !== 0xFFFFFFFF) r.trakMax = Math.max(r.trakMax, du / sc); }
        else if (type === 'hdlr') { const h = String.fromCharCode(b[p + 8], b[p + 9], b[p + 10], b[p + 11]); if (h === 'vide') r.video = true; else if (h === 'soun') r.audio = true; }
        else if (type === 'sidx' && !r.sidxScale) {
          r.sidxScale = u32(p + 8);
          let q = p + 12 + (b[p] === 1 ? 16 : 8) + 2;
          const cnt = (b[q] << 8) | b[q + 1];
          q += 2;
          for (let i = 0; i < cnt && q + 12 <= end; i++, q += 12) r.sidxSum += u32(q + 4);
        }
      } catch (_) { return; } // 只读了开头，后面的不完整
      o = Math.min(to, o + size);
      if (o >= to || type === 'mdat') return;
    }
  };
  try { walk(0, b.length, 0); } catch (_) { /* 不完整 */ }
  let d = 0;
  if (r.mvhdScale > 0 && r.mvhdDur > 0 && r.mvhdDur !== 0xFFFFFFFF) d = r.mvhdDur / r.mvhdScale;
  if (r.mvhdScale > 0 && r.mehdDur > 0) d = Math.max(d, r.mehdDur / r.mvhdScale);
  if (r.sidxScale > 0 && r.sidxSum > 0) d = Math.max(d, r.sidxSum / r.sidxScale);
  if (!d) d = r.trakMax;
  return { mp4: true, duration: d, hasVideo: r.video, hasAudio: r.audio };
}

const api = { Tracker, parsePlaylist, arrange, label, quality, fmtDur, parseMp4Head, WINDOW_MS };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.DMRedetect = api; // 页面里（本页的视频和音频）也用这几条规则
})(typeof window !== 'undefined' ? window : globalThis);
