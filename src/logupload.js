'use strict';
/**
 * 上传日志：只在用户点“上传日志”时，把日志传到用户自己设置的 GitHub 仓库（默认 serven918/download-manager 的 dm-logs 分支，
 * 和代码分开）。密钥是用户自己在 GitHub 上建的，加密存在这台电脑上，软件里不带任何密钥。
 * 电脑 DM（src/logupload.js）、DM-player（player/logupload.js）、安卓 DM（com.dm.core.LogUpload）规则一样。
 */
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

const DEFAULT_REPO = 'serven918/download-manager';
const BRANCH = 'dm-logs';
const MAX_BYTES = 3 * 1024 * 1024;
let API = 'https://api.github.com';

function pathFor(kind, device, when = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${when.getFullYear()}${p(when.getMonth() + 1)}${p(when.getDate())}-${p(when.getHours())}${p(when.getMinutes())}${p(when.getSeconds())}`;
  const d = String(device || '').replace(/[^\w.-]+/g, '_');
  return `logs/${kind}/${stamp}${d ? '-' + d : ''}.txt`;
}

function upload({ repo, token, filePath, data }) {
  return new Promise((resolve, reject) => {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) return reject(new Error('仓库要写成“用户名/仓库名”'));
    if (!token || !String(token).trim()) return reject(new Error('还没有填 GitHub 密钥'));
    let buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    if (buf.length > MAX_BYTES) buf = buf.subarray(buf.length - MAX_BYTES);
    const body = JSON.stringify({ message: '上传日志 ' + filePath, branch: BRANCH, content: buf.toString('base64') });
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
        if (c === 422) return reject(new Error(`仓库里没有 ${BRANCH} 分支`));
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
function store(dir, safe, peers = []) {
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
    get() { const o = read(), b = best(); return { repo: o.repo || (b && b.repo) || DEFAULT_REPO, hasToken: !!b, from: (b && b.from) || '' }; },
    token() { const b = best(); return b ? dec(b) : ''; },
    set({ repo, token, clear, from }) {
      const o = read();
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

/** 像不像 GitHub 密钥 */
const looksLikeToken = (t) => /^(github_pat_|ghp_)[A-Za-z0-9_]{20,250}$/.test(String(t || ''));

module.exports = { upload, pathFor, store, looksLikeToken, DEFAULT_REPO, BRANCH, setApi: (a) => { API = a; } };
