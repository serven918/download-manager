'use strict';

// 把“只有视频”和“只有音频”的两个分片 MP4（fMP4，B 站等 DASH 网站的 .m4s）合并成一个 MP4。
// 不重新编码，只重排封装：合并 moov 里的两条轨道，按时间交错写入两边的 moof+mdat 分片。
// 大文件按块拷贝，不会整个读进内存。
const fs = require('fs');
const fsp = fs.promises;

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'mvex', 'moof', 'traf', 'edts', 'dinf', 'udta']);

// ---------- 内存里的盒子 ----------
function boxes(buf, start = 0, end = buf.length) {
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    let hdr = 8;
    if (size === 1) { size = Number(buf.readBigUInt64BE(p + 8)); hdr = 16; }
    else if (size === 0) size = end - p;
    if (size < hdr || p + size > end) break;
    out.push({ type, start: p, size, hdr, end: p + size });
    p += size;
  }
  return out;
}
const children = (buf, box) => boxes(buf, box.start + box.hdr, box.end);
function find(buf, box, path) {
  let cur = box;
  for (const t of path) {
    cur = children(buf, cur).find((b) => b.type === t);
    if (!cur) return null;
  }
  return cur;
}
function findAll(buf, box, type) {
  const out = [];
  for (const b of children(buf, box)) {
    if (b.type === type) out.push(b);
    if (CONTAINERS.has(b.type)) out.push(...findAll(buf, b, type));
  }
  return out;
}
function makeBox(type, payload) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + payload.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, payload]);
}

// ---------- 读取轨道信息 ----------
function trackInfo(moovBuf) {
  const moov = { start: 0, size: moovBuf.length, hdr: 8, end: moovBuf.length, type: 'moov' };
  const mvhd = find(moovBuf, moov, ['mvhd']);
  const mvhdV = moovBuf[mvhd.start + mvhd.hdr];
  const movieScale = moovBuf.readUInt32BE(mvhd.start + mvhd.hdr + (mvhdV === 1 ? 20 : 12));
  const trak = children(moovBuf, moov).find((b) => b.type === 'trak');
  if (!trak) throw new Error('文件里没有音视频轨道');
  const hdlr = find(moovBuf, trak, ['mdia', 'hdlr']);
  const handler = moovBuf.toString('latin1', hdlr.start + hdlr.hdr + 8, hdlr.start + hdlr.hdr + 12);
  const mdhd = find(moovBuf, trak, ['mdia', 'mdhd']);
  const mdV = moovBuf[mdhd.start + mdhd.hdr];
  const timescale = moovBuf.readUInt32BE(mdhd.start + mdhd.hdr + (mdV === 1 ? 20 : 12));
  const tkhd = find(moovBuf, trak, ['tkhd']);
  const width = moovBuf.readUInt32BE(tkhd.end - 8) / 65536;
  const height = moovBuf.readUInt32BE(tkhd.end - 4) / 65536;
  const fragmented = !!find(moovBuf, moov, ['mvex']);
  return { handler, timescale, movieScale, width, height, fragmented };
}

// 从文件开头一段数据里读轨道信息（用于在下载前判断哪条是视频、哪条是音频、清晰度多少）
function probeHead(buf) {
  for (const b of boxes(buf)) {
    if (b.type === 'moov') return trackInfo(buf.subarray(b.start, b.end));
  }
  return null;
}

// ---------- 改写 ID、时间刻度 ----------
function setTrackId(buf, root, id) {
  for (const b of findAll(buf, root, 'tkhd')) {
    const v = buf[b.start + b.hdr];
    buf.writeUInt32BE(id, b.start + b.hdr + (v === 1 ? 20 : 12));
  }
  for (const b of findAll(buf, root, 'trex')) buf.writeUInt32BE(id, b.start + b.hdr + 4);
  for (const b of findAll(buf, root, 'tfhd')) buf.writeUInt32BE(id, b.start + b.hdr + 4);
}

// 音频文件的 moov 时间刻度可能和视频不同：把 tkhd 时长和 elst 段时长换算到视频的刻度
function rescaleMovieTimes(buf, trak, from, to) {
  if (from === to) return;
  const scale = (x) => Math.round((x * to) / from);
  const tkhd = find(buf, trak, ['tkhd']);
  if (tkhd) {
    const v = buf[tkhd.start + tkhd.hdr];
    if (v === 1) {
      const at = tkhd.start + tkhd.hdr + 28;
      buf.writeBigUInt64BE(BigInt(scale(Number(buf.readBigUInt64BE(at)))), at);
    } else {
      const at = tkhd.start + tkhd.hdr + 20;
      const d = buf.readUInt32BE(at);
      if (d !== 0xffffffff) buf.writeUInt32BE(Math.min(0xfffffffe, scale(d)), at);
    }
  }
  const elst = find(buf, trak, ['edts', 'elst']);
  if (elst) {
    const p = elst.start + elst.hdr;
    const v = buf[p];
    const n = buf.readUInt32BE(p + 4);
    let q = p + 8;
    for (let i = 0; i < n; i++) {
      if (v === 1) { buf.writeBigUInt64BE(BigInt(scale(Number(buf.readBigUInt64BE(q)))), q); q += 20; }
      else { buf.writeUInt32BE(scale(buf.readUInt32BE(q)), q); q += 12; }
    }
  }
}

// ---------- 文件里的顶层盒子 ----------
async function readAt(fh, pos, len) {
  const b = Buffer.alloc(len);
  const { bytesRead } = await fh.read(b, 0, len, pos);
  return b.subarray(0, bytesRead);
}

async function topLevel(fh, fileSize) {
  const out = [];
  let p = 0;
  while (p + 8 <= fileSize) {
    const h = await readAt(fh, p, 16);
    let size = h.readUInt32BE(0);
    const type = h.toString('latin1', 4, 8);
    let hdr = 8;
    if (size === 1) { size = Number(h.readBigUInt64BE(8)); hdr = 16; }
    else if (size === 0) size = fileSize - p;
    if (size < hdr) throw new Error('文件格式错误');
    out.push({ type, start: p, size, hdr });
    p += size;
  }
  return out;
}

async function loadSource(file) {
  const fh = await fsp.open(file, 'r');
  const size = (await fh.stat()).size;
  const top = await topLevel(fh, size);
  const ftypBox = top.find((b) => b.type === 'ftyp');
  const moovBox = top.find((b) => b.type === 'moov');
  if (!moovBox) throw new Error('文件里没有 moov');
  const ftyp = ftypBox ? await readAt(fh, ftypBox.start, ftypBox.size) : null;
  const moov = await readAt(fh, moovBox.start, moovBox.size);
  const info = trackInfo(moov);
  if (!info.fragmented) throw new Error('不是分片格式的 MP4，暂不支持合并');
  // 每个分片：moof + 它后面的盒子（通常是 mdat），保持原来的相对位置，trun 里的偏移就仍然有效
  const frags = [];
  let cur = null;
  for (const b of top) {
    if (b.type === 'moof') {
      cur = { moof: b, tail: [] };
      frags.push(cur);
    } else if (cur && b.type !== 'sidx' && b.type !== 'mfra' && b.type !== 'styp') {
      cur.tail.push(b);
    } else if (cur) {
      cur = null; // sidx 等索引盒子：引用原文件偏移，丢弃
    }
  }
  for (const f of frags) {
    f.buf = await readAt(fh, f.moof.start, f.moof.size);
    const root = { start: 0, size: f.buf.length, hdr: f.moof.hdr, end: f.buf.length };
    const tfdt = findAll(f.buf, root, 'tfdt')[0];
    if (tfdt) {
      const v = f.buf[tfdt.start + tfdt.hdr];
      f.decode = v === 1 ? Number(f.buf.readBigUInt64BE(tfdt.start + tfdt.hdr + 4)) : f.buf.readUInt32BE(tfdt.start + tfdt.hdr + 4);
    }
  }
  return { fh, ftyp, moov, info, frags };
}

/**
 * 合并视频和音频分片 MP4
 * @param {string} videoFile 只有视频的 fMP4
 * @param {string} audioFile 只有音频的 fMP4
 * @param {string} outFile 输出
 */
async function muxAV(videoFile, audioFile, outFile) {
  const V = await loadSource(videoFile);
  const A = await loadSource(audioFile);
  const out = await fsp.open(outFile, 'w');
  try {
    // ---- 新 moov：视频的 mvhd + 视频轨道(1) + 音频轨道(2) + mvex(两个 trex) ----
    const vm = V.moov;
    const am = A.moov;
    const vroot = { start: 0, size: vm.length, hdr: 8, end: vm.length };
    const aroot = { start: 0, size: am.length, hdr: 8, end: am.length };
    const vKids = children(vm, vroot);
    const aKids = children(am, aroot);
    const vTrak = Buffer.from(vm.subarray(...(({ start, end }) => [start, end])(vKids.find((b) => b.type === 'trak'))));
    const aTrakBox = aKids.find((b) => b.type === 'trak');
    const aTrak = Buffer.from(am.subarray(aTrakBox.start, aTrakBox.end));
    const vTrakRoot = { start: 0, size: vTrak.length, hdr: 8, end: vTrak.length };
    const aTrakRoot = { start: 0, size: aTrak.length, hdr: 8, end: aTrak.length };
    setTrackId(vTrak, vTrakRoot, 1);
    setTrackId(aTrak, aTrakRoot, 2);
    rescaleMovieTimes(aTrak, aTrakRoot, A.info.movieScale, V.info.movieScale);

    const mvhdBox = vKids.find((b) => b.type === 'mvhd');
    const mvhd = Buffer.from(vm.subarray(mvhdBox.start, mvhdBox.end));
    mvhd.writeUInt32BE(3, mvhd.length - 4); // next_track_ID

    const vMvex = vKids.find((b) => b.type === 'mvex');
    const aMvex = aKids.find((b) => b.type === 'mvex');
    const vMvexKids = children(vm, vMvex);
    const aTrex = Buffer.from(am.subarray(...(({ start, end }) => [start, end])(children(am, aMvex).find((b) => b.type === 'trex'))));
    aTrex.writeUInt32BE(2, 8 + 4);
    const mvexParts = vMvexKids.map((b) => {
      const part = Buffer.from(vm.subarray(b.start, b.end));
      if (b.type === 'trex') part.writeUInt32BE(1, b.hdr + 4);
      return part;
    });
    mvexParts.push(aTrex);
    const mvex = makeBox('mvex', Buffer.concat(mvexParts));

    const others = vKids
      .filter((b) => !['mvhd', 'trak', 'mvex'].includes(b.type))
      .map((b) => vm.subarray(b.start, b.end));
    const moov = makeBox('moov', Buffer.concat([mvhd, ...others, vTrak, aTrak, mvex]));

    let pos = 0;
    const write = async (buf) => { await out.write(buf, 0, buf.length, pos); pos += buf.length; };
    if (V.ftyp) await write(V.ftyp);
    await write(moov);

    // ---- 按时间交错写入分片 ----
    const list = [];
    V.frags.forEach((f, i) => list.push({ src: V, f, track: 1, t: f.decode != null ? f.decode / V.info.timescale : i }));
    A.frags.forEach((f, i) => list.push({ src: A, f, track: 2, t: f.decode != null ? f.decode / A.info.timescale : i }));
    list.sort((x, y) => x.t - y.t || x.track - y.track);

    const copyBuf = Buffer.alloc(4 * 1024 * 1024);
    let seq = 0;
    for (const item of list) {
      const moof = Buffer.from(item.f.buf);
      const root = { start: 0, size: moof.length, hdr: item.f.moof.hdr, end: moof.length };
      const mfhd = findAll(moof, root, 'mfhd')[0];
      if (mfhd) moof.writeUInt32BE(++seq, mfhd.start + mfhd.hdr + 4);
      const newMoofPos = pos;
      for (const tfhd of findAll(moof, root, 'tfhd')) {
        moof.writeUInt32BE(item.track, tfhd.start + tfhd.hdr + 4);
        const flags = moof.readUIntBE(tfhd.start + tfhd.hdr + 1, 3);
        if (flags & 0x000001) {
          // 绝对偏移：随分片新位置平移
          const at = tfhd.start + tfhd.hdr + 8;
          const old = Number(moof.readBigUInt64BE(at));
          moof.writeBigUInt64BE(BigInt(old - item.f.moof.start + newMoofPos), at);
        }
      }
      await write(moof);
      for (const b of item.f.tail) {
        let left = b.size;
        let from = b.start;
        while (left > 0) {
          const n = Math.min(left, copyBuf.length);
          const { bytesRead } = await item.src.fh.read(copyBuf, 0, n, from);
          if (!bytesRead) throw new Error('读取分片失败');
          await out.write(copyBuf, 0, bytesRead, pos);
          pos += bytesRead;
          from += bytesRead;
          left -= bytesRead;
        }
      }
    }
    return { size: pos, video: V.info, audio: A.info, fragments: list.length };
  } finally {
    await out.close().catch(() => {});
    await V.fh.close().catch(() => {});
    await A.fh.close().catch(() => {});
  }
}

module.exports = { muxAV, probeHead, boxes };
