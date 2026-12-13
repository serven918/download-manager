'use strict';
// DM-player 公共小工具：保存数据、提示、输入框、时间格式、设置
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const store = {
  get(k, def) { try { const v = localStorage.getItem('dmp.' + k); return v == null ? def : JSON.parse(v); } catch (_) { return def; } },
  set(k, v) { try { localStorage.setItem('dmp.' + k, JSON.stringify(v)); } catch (_) { /* 存储满了 */ } },
  del(k) { try { localStorage.removeItem('dmp.' + k); } catch (_) { /* ignore */ } },
};

const DEFAULTS = {
  // 播放器
  volume: 0.8, muted: false, speed: 1, resume: true, autoNext: true, loopMode: 'list', seekStep: 5,
  holdSpeed: 2, subSize: 100, subColor: '#ffffff', autoSub: true, autoFolder: true, showThumb: true, viz: true,
  // 浏览器
  search: 'baidu', home: 'ntp', homeUrl: '', adblock: true, sendToDM: true, showBookmarksBar: true, adAllow: [], downloadDir: '',
  // 外观
  theme: 'classic',
  fitWidth: true,
};
const SEARCH = {
  baidu: ['百度', 'https://www.baidu.com/s?wd='],
  bing: ['必应', 'https://cn.bing.com/search?q='],
  sogou: ['搜狗', 'https://www.sogou.com/web?query='],
  so360: ['360 搜索', 'https://www.so.com/s?q='],
  google: ['Google', 'https://www.google.com/search?q='],
};
const settings = { ...DEFAULTS, ...store.get('settings', {}) };
function saveSettings(patch) {
  Object.assign(settings, patch || {});
  store.set('settings', settings);
  window.dmp.setSettings({ adblock: settings.adblock, sendToDM: settings.sendToDM, adAllow: settings.adAllow, downloadDir: settings.downloadDir });
}
window.dmp.setSettings({ adblock: settings.adblock, sendToDM: settings.sendToDM, adAllow: settings.adAllow, downloadDir: settings.downloadDir });

/** 界面风格：classic 经典（仿 Chrome 灰白）、soft 清新（灰绿底色、大圆角、半透明卡片） */
function applyTheme() {
  const soft = settings.theme === 'soft';
  document.body.classList.toggle('theme-soft', soft);
  window.dmp.setOverlay(soft ? { color: '#d5e0dd', symbolColor: '#2f3a3d' } : { color: '#dee1e6', symbolColor: '#3c4043' }); // 右上角最小化、关闭按钮的底色
}
applyTheme();

function fmtTime(s) {
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(x).padStart(2, '0');
}
function fmtSize(n) {
  if (!n) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(1) : n) + ' ' + u[i];
}
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

let toastTimer;
function toast(text, ms = 2600) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

/** 输入框对话框：fields = [{ key, label, value, placeholder }]，返回 { key: value } 或 null */
function ask(title, fields, okText = '确定') {
  return new Promise((resolve) => {
    $('#mTitle').textContent = title;
    const body = $('#mBody');
    body.innerHTML = '';
    for (const f of fields) {
      const l = document.createElement('label');
      l.textContent = f.label || '';
      const i = document.createElement('input');
      i.value = f.value || '';
      i.placeholder = f.placeholder || '';
      i.dataset.key = f.key;
      l.appendChild(i);
      body.appendChild(l);
    }
    $('#mOk').textContent = okText;
    $('#modal').hidden = false;
    const first = body.querySelector('input');
    if (first) { first.focus(); first.select(); }
    const done = (ok) => {
      $('#modal').hidden = true;
      $('#mOk').onclick = $('#mCancel').onclick = null;
      body.onkeydown = null;
      if (!ok) return resolve(null);
      const r = {};
      for (const i of body.querySelectorAll('input')) r[i.dataset.key] = i.value.trim();
      resolve(r);
    };
    $('#mOk').onclick = () => done(true);
    $('#mCancel').onclick = () => done(false);
    body.onkeydown = (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
  });
}
function confirmBox(text, okText = '确定') {
  return new Promise((resolve) => {
    $('#mTitle').textContent = text;
    $('#mBody').innerHTML = '';
    $('#mOk').textContent = okText;
    $('#modal').hidden = false;
    $('#mOk').onclick = () => { $('#modal').hidden = true; resolve(true); };
    $('#mCancel').onclick = () => { $('#modal').hidden = true; resolve(false); };
  });
}

/** 文件名自然排序：第2集 在 第10集 前面 */
const natural = (a, b) => String(a).localeCompare(String(b), 'zh-CN', { numeric: true, sensitivity: 'base' });
