'use strict';
/**
 * 上传日志：只在用户点“上传日志”时才传。
 * 没填自己的密钥时，用软件里带的“开发者日志仓库”（serven918/dm-logs，只放日志，没有代码）：
 *   它的密钥只能管这一个仓库，打包时从不上传 GitHub 的 secret/dm-logkey.txt 生成 logkey.dat（打乱过，界面上看不到）。
 * 填了自己的仓库和密钥，就传到自己的仓库（默认 serven918/download-manager 的 dm-logs 分支），密钥加密存在这台电脑上。
 * 电脑 DM（src/logupload.js）、DM-player（player/logupload.js）、安卓 DM（com.dm.core.LogUpload）规则一样。
 */
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

const DEFAULT_REPO = 'serven918/dm-logs';
// 以前的默认仓库（公开的代码仓库）：日志已经搬到私有的 dm-logs，以前填的这个不再用，改用软件里带的
const OLD_REPO = 'serven918/download-manager';
const BRANCH = 'dm-logs';
const MAX_BYTES = 3 * 1024 * 1024;
let API = 'https://api.github.com';

function pathFor(kind, device, when = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${when.getFullYear()}${p(when.getMonth() + 1)}${p(when.getDate())}-${p(when.getHours())}${p(when.getMinutes())}${p(when.getSeconds())}`;
  const d = String(device || '').replace(/[^\w.-]+/g, '_');
  return `logs/${kind}/${stamp}${d ? '-' + d : ''}.txt`;
}

function upload({ repo, token, filePath, data, branch = BRANCH }) {
  return new Promise((resolve, reject) => {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) return reject(new Error('仓库要写成“用户名/仓库名”'));
    if (!token || !String(token).trim()) return reject(new Error('还没有填 GitHub 密钥'));
    let buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    if (buf.length > MAX_BYTES) buf = buf.subarray(buf.length - MAX_BYTES);
    const body = JSON.stringify({ message: '上传日志 ' + filePath, branch, content: buf.toString('base64') });
    const u = new URL(API + '/repos/' + repo + '/contents/' + filePath.split('/').map(encodeURIComponent).join('/'));
    const req = (u.protocol === 'http:' ? http : https).request(u, {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + String(token).trim(), Accept: 'application/vnd.github+json', 'Content-Type': 'application/json; charset=utf-8', 'User-Agent': 'DM', 'Content-Length': Buffer.byteLength(body) },
      timeout: 60000,
    }, (res) => {
      let d = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { d += c; });
      res.on('end', () => {
        const c = res.statusCode;
        if (c === 401) return reject(new Error('GitHub 密钥不对或已经过期，请重新填'));
        if (c === 403) return reject(new Error('这个密钥没有往仓库里写文件的权限：到 GitHub 的密钥页面点“编辑”，在“存储库权限”里把“内容”改成“读取和写入”'));
        if (c === 404) return reject(new Error(`找不到仓库“${repo}”，或者密钥没有选这个仓库：到 GitHub 的密钥页面点“编辑”，在“存储库访问”里选上它`));
        if (c === 422) return reject(new Error(`仓库里没有 ${branch} 分支`));
        if (c !== 200 && c !== 201) return reject(new Error('GitHub 返回 HTTP ' + c));
        let j = {};
        try { j = JSON.parse(d); } catch (_) { /* */ }
        resolve((j.content && j.content.html_url) || filePath);
      });
    });
    req.on('timeout', () => req.destroy(new Error('连不上 GitHub')));
    req.on('error', (e) => reject(new Error('连不上 GitHub：' + e.message)));
    req.end(body);
  });
}

/** 设置（仓库、密钥）存在 userData/logup.json；密钥能加密就加密（electron safeStorage） */
/**
 * 仓库和密钥存在 dir/logup.json（密钥用系统的加密存）。
 * peers：同一台电脑上另一个软件（DM 和 DM-player）的数据文件夹，密钥两边共用：用最后保存的那个。
 */
function store(dir, safe, peers = [], builtinDir = __dirname) {
  const builtinOf = () => (process.env.DM_NO_BUILTIN_LOG ? null : builtin(process.env.DM_LOGUP_BUILTIN_DIR || builtinDir)); // 测试用的可以换成别的文件夹
  const file = path.join(dir, 'logup.json');
  const readF = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return {}; } };
  const read = () => readF(file);
  const write = (o) => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(o)); } catch (_) { /* */ } };
  const canEnc = () => { try { return !!(safe && safe.isEncryptionAvailable()); } catch (_) { return false; } };
  const dec = (o) => {
    if (o.tok && canEnc()) { try { return safe.decryptString(Buffer.from(o.tok, 'base64')); } catch (_) { return ''; } }
    return o.tokPlain || '';
  };
  /** 自己的和另一个软件的里面，有密钥并且最后保存的那份 */
  const best = () => {
    let b = null;
    for (const o of [read(), ...peers.map((d) => readF(path.join(d, 'logup.json')))]) {
      if (!(o.tok || o.tokPlain) || !dec(o)) continue;
      if (!b || (o.at || 0) > (b.at || 0)) b = o;
    }
    return b;
  };
  return {
    get() {
      const o = read(), b = best(), bi = builtinOf();
      return { repo: (o.repo && o.repo !== OLD_REPO ? o.repo : '') || (b && b.repo !== OLD_REPO && b.repo) || DEFAULT_REPO, hasToken: !!b || !!bi, own: !!b, builtin: !b && !!bi, from: (b && b.from) || '', agreed: !!o.agreed };
    },
    token() { const b = best(); if (b) return dec(b); const bi = builtinOf(); return bi ? bi.token : ''; },
    /** 这次传到哪里：自己填了密钥就传自己的仓库，没填就传开发者日志仓库 */
    target() {
      // 全部统一交给作者（用户要求：不要“上传日志的设置”）：只用软件里带的日志仓库
      const bi0 = builtinOf();
      if (bi0) return { repo: bi0.repo, token: bi0.token, branch: bi0.branch, builtin: true };
      const b = best();
      const repo = b ? read().repo || b.repo || DEFAULT_REPO : '';
      // 自己填了密钥：传到自己的仓库（dm-logs 这种只放日志的仓库用 main 分支）；以前默认的公开代码仓库不再用
      if (b && repo !== OLD_REPO) return { repo, token: dec(b), branch: repo === DEFAULT_REPO ? 'main' : BRANCH, builtin: false };
      const bi = builtinOf();
      return bi ? { repo: bi.repo, token: bi.token, branch: bi.branch, builtin: true } : null;
    },
    set({ repo, token, clear, from, agreed }) {
      const o = read();
      if (agreed) o.agreed = true;
      if (repo) o.repo = repo;
      if (clear) {
        delete o.tok; delete o.tokPlain; delete o.from;
        o.at = Date.now();
        // 清除时另一个软件里的也一起清掉，不然又会用回那一份
        for (const d of peers) {
          const f = path.join(d, 'logup.json'), p2 = readF(f);
          if (p2.tok || p2.tokPlain) { delete p2.tok; delete p2.tokPlain; delete p2.from; try { fs.writeFileSync(f, JSON.stringify(p2)); } catch (_) { /* */ } }
        }
      }
      if (token) {
        delete o.tok; delete o.tokPlain;
        if (canEnc()) o.tok = safe.encryptString(token).toString('base64'); else o.tokPlain = token;
        o.at = Date.now();
        if (from) o.from = String(from).slice(0, 60); else delete o.from;
      }
      write(o);
      return this.get();
    },
  };
}

const MASK = Buffer.from('DM-logs·v1', 'utf8');
const mix = (buf) => { const b = Buffer.from(buf); for (let i = 0; i < b.length; i++) b[i] ^= MASK[i % MASK.length] ^ ((i * 7) & 255); return b; };
/** 软件里带的开发者日志仓库：{repo, branch, token}，没有就是 null */
function builtin(dir = __dirname) {
  try {
    const o = JSON.parse(mix(Buffer.from(fs.readFileSync(path.join(dir, 'logkey.dat'), 'utf8').trim(), 'base64')).toString('utf8'));
    return o && /^[\w.-]+\/[\w.-]+$/.test(o.repo || '') && looksLikeToken(o.token) ? { repo: o.repo, branch: o.branch || 'main', token: o.token } : null;
  } catch (_) { return null; }
}
/** 打包前生成 logkey.dat 的内容 */
const pack = (o) => mix(Buffer.from(JSON.stringify(o), 'utf8')).toString('base64');

/** 像不像 GitHub 密钥 */
const looksLikeToken = (t) => /^(github_pat_|ghp_)[A-Za-z0-9_]{20,250}$/.test(String(t || ''));

module.exports = { upload, pathFor, store, looksLikeToken, builtin, pack, DEFAULT_REPO, BRANCH, setApi: (a) => { API = a; } };
