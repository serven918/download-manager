'use strict';

// 网络请求入口。默认用 Node 自带的 fetch（命令行测试用）；
// 在 DM 里会换成 Chromium 的网络栈（和浏览器一样走系统代理、系统证书）。
let impl = (url, opts) => fetch(url, opts);

function setFetch(fn) {
  impl = fn;
}

function netFetch(url, opts = {}) {
  return impl(url, opts);
}

// 把底层网络错误翻译成看得懂的话
const NET_ERRORS = {
  ERR_NAME_NOT_RESOLVED: '找不到服务器（域名解析失败），请检查网址或网络',
  ENOTFOUND: '找不到服务器（域名解析失败），请检查网址或网络',
  ERR_INTERNET_DISCONNECTED: '没有网络连接',
  ERR_CONNECTION_REFUSED: '服务器拒绝连接',
  ECONNREFUSED: '服务器拒绝连接',
  ERR_CONNECTION_RESET: '连接被重置',
  ECONNRESET: '连接被重置',
  ERR_CONNECTION_TIMED_OUT: '连接超时',
  ERR_TIMED_OUT: '连接超时',
  UND_ERR_CONNECT_TIMEOUT: '连接超时',
  ETIMEDOUT: '连接超时',
  ERR_PROXY_CONNECTION_FAILED: '无法连接到代理服务器，请检查系统代理设置',
  ERR_TUNNEL_CONNECTION_FAILED: '代理服务器无法建立连接',
  ERR_CERT_AUTHORITY_INVALID: '网站证书不受信任',
  ERR_CERT_COMMON_NAME_INVALID: '网站证书与域名不符',
  ERR_CERT_DATE_INVALID: '网站证书已过期',
  ERR_SSL_PROTOCOL_ERROR: 'SSL 连接失败',
  ERR_BLOCKED_BY_CLIENT: '请求被拦截',
  ERR_ADDRESS_UNREACHABLE: '无法访问该地址',
  ERR_NETWORK_CHANGED: '网络发生变化，请重试',
};

function friendlyError(e) {
  if (!e) return '未知错误';
  if (e.name === 'AbortError') return '连接超时';
  const text = [e.message, e.cause && (e.cause.code || e.cause.message), e.code].filter(Boolean).join(' ');
  for (const [k, v] of Object.entries(NET_ERRORS)) if (text.includes(k)) return v;
  if (e.message === 'fetch failed' && e.cause) return `网络错误：${e.cause.code || e.cause.message}`;
  return e.message || String(e);
}

module.exports = { netFetch, setFetch, friendlyError };
