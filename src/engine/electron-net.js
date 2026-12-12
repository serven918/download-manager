'use strict';

// 让下载引擎改用 Chromium 网络栈：自动使用 Windows 系统代理、系统证书、HTTP/2，
// 浏览器能打开的网站 DM 就能下载。需在 app ready 之后调用。
//
// Chromium 对同一网站最多同时 6 个连接（每个会话一个连接池）。
// 多线程下载按“通道”分到多个独立会话里，32 线程就能真的有 32 个连接。
const { session } = require('electron');
const { setFetch } = require('./net');

const PER_SESSION = 6;
const MAX_SESSIONS = 6; // 6 × 6 = 36 个连接，够 32 线程用

function installElectronNet() {
  const sessions = [];
  const getSession = (i) => {
    if (!sessions[i]) {
      const ses = session.fromPartition(`idw-download-${i}`); // 独立会话，不影响界面、不保存到磁盘
      // Chromium 不允许直接设置 Referer，这里在发出前换回来（防盗链网站需要它）
      ses.webRequest.onBeforeSendHeaders((details, callback) => {
        const headers = { ...details.requestHeaders };
        const key = Object.keys(headers).find((k) => k.toLowerCase() === 'x-idw-referer');
        if (key) {
          headers.Referer = headers[key];
          delete headers[key];
        }
        callback({ requestHeaders: headers });
      });
      sessions[i] = ses;
    }
    return sessions[i];
  };
  setFetch((url, opts = {}) => {
    const { lane = 0, ...rest } = opts;
    const headers = {};
    for (const [k, v] of Object.entries(rest.headers || {})) {
      if (k.toLowerCase() === 'referer') headers['X-IDW-Referer'] = v;
      else headers[k] = v;
    }
    const ses = getSession(Math.min(MAX_SESSIONS - 1, Math.floor(Math.max(0, lane) / PER_SESSION)));
    return ses.fetch(url, { ...rest, headers, credentials: 'omit' });
  });
}

module.exports = { installElectronNet };
