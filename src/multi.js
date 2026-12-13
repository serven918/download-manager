'use strict';
// 电脑版多平台下载：粘贴抖音、TikTok、小红书、B站、Instagram、YouTube 的分享链接，
// 在一个单独的内置浏览器窗口（默认隐藏）里打开作品并播放，记下网页自己加载的视频、声音地址，
// 选好后交给 DM 下载引擎（画面 + 声音分开的用 dash 任务，下完自动合成 MP4）。
// 不额外向平台发请求，也不绕过任何限制：网页能播放的，才能下载。
const { BrowserWindow, session, ipcMain, clipboard, app, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const S = require('./engine/mpsniff');

const PART = 'persist:multi'; // 多平台下载自己的浏览器数据（登录状态也存在这里）
const UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const MODES = [['merged', '合成 MP4（默认）'], ['separate', '视频轨 + 音频轨，不合成'], ['video', '仅视频轨（没有声音）'], ['audio', '仅音频轨']];
const LOGIN = {
  douyin: { site: 'https://www.douyin.com/', names: ['sessionid', 'sessionid_ss'], url: 'https://www.douyin.com/' },
  tiktok: { site: 'https://www.tiktok.com/', names: ['sessionid', 'sessionid_ss'], url: 'https://www.tiktok.com/login' },
  xiaohongshu: { site: 'https://www.xiaohongshu.com/', names: ['customer-sso-sid', 'web_session'], url: 'https://www.xiaohongshu.com/explore', also: 'https://www.rednote.com/' },
  bilibili: { site: 'https://www.bilibili.com/', names: ['SESSDATA'], url: 'https://passport.bilibili.com/login' },
  youtube: { site: 'https://www.youtube.com/', names: ['LOGIN_INFO', 'SAPISID'], url: 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F' },
  instagram: { site: 'https://www.instagram.com/', names: ['sessionid'], url: 'https://www.instagram.com/accounts/login/' },
};
const DEFAULT_COOL = { youtube: 10, instagram: 10, xiaohongshu: 8 };

function setupMulti({ getManager, icon, preload, bringToFront, rendererDir }) {
  let ses = null;
  let multiWin = null;
  let cur = null; // 正在解析的：{ id, win, url, platform, items, raw, title, startedAt, lastNewAt }
  let jobs = [];
  const jobsFile = () => path.join(app.getPath('userData'), 'multi-jobs.json');
  try { jobs = JSON.parse(fs.readFileSync(jobsFile(), 'utf8')); } catch (_) { jobs = []; }
  const saveJobs = () => { try { fs.writeFileSync(jobsFile(), JSON.stringify(jobs.slice(0, 100))); } catch (_) { /* ignore */ } };
  const send = (ch, data) => { if (multiWin && !multiWin.isDestroyed()) multiWin.webContents.send(ch, data); };
  const settings = () => {
    const s = getManager().settings;
    return { mode: s.multiMode || 'merged', byPlatform: s.multiByPlatform !== false, autoPaste: s.multiAutoPaste !== false, preferAvc: s.multiPreferAvc !== false, cool: s.multiCool || {} };
  };

  function getSession() {
    if (ses) return ses;
    ses = session.fromPartition(PART);
    ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false)); // 不给网页摄像头、定位等权限
    // 只看网页自己加载的地址（不改、不拦）
    ses.webRequest.onResponseStarted({ urls: ['http://*/*', 'https://*/*'] }, (d) => {
      if (!cur || !cur.win || cur.win.isDestroyed() || d.webContentsId !== cur.win.webContents.id) return;
      const h = d.responseHeaders || {};
      const get = (k) => { const key = Object.keys(h).find((x) => x.toLowerCase() === k); return key ? [].concat(h[key])[0] : ''; };
      const it = S.classify(d.url, get('content-type'));
      if (!it) return;
      const range = get('content-range');
      const total = /\/(\d+)\s*$/.exec(range || '');
      it.size = total ? Number(total[1]) : (d.statusCode === 200 ? Number(get('content-length')) || -1 : -1);
      addFound(it);
    });
    return ses;
  }

  function addFound(it) {
    if (!cur || cur.done) return;
    if (cur.raw.some((x) => x.key === it.key)) return;
    cur.raw.push(it);
    cur.lastNewAt = Date.now();
    send('multi:progress', { id: cur.id, found: cur.raw.length });
  }

  // ---------- 解析 ----------
  async function parse(text) {
    const url = S.findLink(text);
    if (!url) return { ok: false, error: '没有找到链接，请粘贴分享链接或包含链接的分享文字' };
    stopParse();
    const platform = S.platform(url);
    const id = Date.now();
    getSession();
    const w = new BrowserWindow({
      width: 420, height: 820, show: false, title: '多平台下载 · 打开作品', icon, autoHideMenuBar: true,
      webPreferences: { partition: PART, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
    });
    w.webContents.setAudioMuted(true);
    // 抖音、小红书、TikTok 用手机网页（分享页直接播放）；B站、YouTube、Instagram 用电脑网页
    if (['douyin', 'xiaohongshu', 'tiktok'].includes(platform)) w.webContents.setUserAgent(UA_MOBILE);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (e, u) => { if (!/^https?:/i.test(u)) e.preventDefault(); }); // 不跳去 App
    w.on('closed', () => { if (cur && cur.win === w) cur.win = null; });
    cur = { id, win: w, url, platform, raw: [], title: '', startedAt: Date.now(), lastNewAt: 0, done: false, shareTitle: S.titleFromShare(text, url) };
    w.loadURL(url).catch(() => {});
    return new Promise((resolve) => {
      const c = cur;
      const tick = async () => {
        if (cur !== c) return resolve({ ok: false, error: '已取消' });
        try {
          if (c.win && !c.win.isDestroyed()) {
            const r = await c.win.webContents.executeJavaScript(`(function(){var r={t:(document.querySelector('meta[property="og:title"]')||{}).content||document.title||'',v:[]};
              document.querySelectorAll('video,audio').forEach(function(x){x.muted=true;if(x.paused){var p=x.play();if(p&&p.catch)p.catch(function(){});}
              var s=x.currentSrc||x.src;if(s&&s.indexOf('http')==0)r.v.push(s);x.querySelectorAll('source').forEach(function(y){if(y.src)r.v.push(y.src);});});return r;})()`, true);
            const t = S.cleanTitle(r.t);
            if (t && !/^(抖音|douyin|tiktok|小红书|bilibili|哔哩哔哩|instagram|youtube).{0,10}$/i.test(t)) c.title = t;
            for (const v of r.v) addFound(S.classify(v, 'video/mp4'));
          }
        } catch (_) { /* 页面还在加载 */ }
        const now = Date.now();
        if ((c.raw.length && c.lastNewAt && now - c.lastNewAt > 3000) || now - c.startedAt > 25000) {
          c.done = true;
          if (c.win && !c.win.isDestroyed()) c.win.webContents.executeJavaScript("document.querySelectorAll('video,audio').forEach(function(x){x.pause();})", true).catch(() => {});
          const items = S.organize(c.raw);
          const pick = S.pickDefault(items, settings().preferAvc);
          c.items = items;
          c.pageUrl = c.win && !c.win.isDestroyed() ? c.win.webContents.getURL() : c.url;
          c.ua = c.win && !c.win.isDestroyed() ? c.win.webContents.getUserAgent() : '';
          return resolve({
            ok: true, platform, platformName: S.platformName(platform), url, pageUrl: c.pageUrl,
            title: c.title || c.shareTitle, name: c.shareTitle || c.title || `${S.platformName(platform)}_${Math.floor(now / 1000)}`,
            items: items.map((x, i) => ({ i, kind: x.kind, ext: x.ext, quality: x.quality, codec: x.codec, size: x.size, picked: pick.includes(x) })),
          });
        }
        setTimeout(tick, 1500);
      };
      setTimeout(tick, 1500);
    });
  }

  function stopParse() {
    if (cur && cur.win && !cur.win.isDestroyed()) cur.win.destroy();
    cur = null;
  }

  // ---------- 下载 ----------
  async function cookieFor(u) {
    try { return (await getSession().cookies.get({ url: u })).map((c) => `${c.name}=${c.value}`).join('; '); } catch (_) { return ''; }
  }

  async function download({ picks, name }) {
    if (!cur || !cur.items) return { ok: false, error: '请先解析' };
    const sel = picks.map((i) => cur.items[i]).filter(Boolean);
    if (!sel.length) return { ok: false, error: '请至少勾选一个' };
    const m = getManager();
    const st = settings();
    const base = String(name || '').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 120) || `视频_${Math.floor(Date.now() / 1000)}`;
    let dir = path.join(m.settings.downloadDir, '多平台');
    if (st.byPlatform && cur.platform) dir = path.join(dir, S.platformName(cur.platform));
    fs.mkdirSync(dir, { recursive: true });
    const headersFor = async (u) => ({ Cookie: await cookieFor(u), Referer: cur.pageUrl, 'User-Agent': cur.ua });
    const v = sel.find((x) => x.kind === 'v'), a = sel.find((x) => x.kind === 'a');
    const rest = sel.filter((x) => x !== v && x !== a);
    const made = [];
    const job = (n, ids) => {
      const j = { id: String(Date.now()) + Math.random().toString(36).slice(2, 6), name: n, platform: cur.platform || '', page: cur.pageUrl, tasks: ids, createdAt: Date.now(), tries: 0 };
      jobs.unshift(j);
      made.push(j);
    };
    if (v && a) {
      if (st.mode === 'separate') {
        job(base, [m.add({ url: v.url, filename: base + '_视频轨.mp4', dir, headers: await headersFor(v.url) }).id,
          m.add({ url: a.url, filename: base + '_音频轨.m4a', dir, headers: await headersFor(a.url) }).id]);
      } else if (st.mode === 'video') job(base, [m.add({ url: v.url, filename: base + '.mp4', dir, headers: await headersFor(v.url) }).id]);
      else if (st.mode === 'audio') job(base, [m.add({ url: a.url, filename: base + '.m4a', dir, headers: await headersFor(a.url) }).id]);
      else job(base, [m.add({ url: v.url, dashUrls: [a.url], kind: 'dash', filename: base + '.mp4', dir, headers: await headersFor(v.url) }).id]); // 下完自动合成
    } else {
      if (v) rest.unshift(v);
      if (a) rest.push(a);
    }
    for (let k = 0; k < rest.length; k++) {
      const x = rest[k];
      const n = base + (rest.length > 1 ? '_' + (k + 1) : '');
      job(n, [m.add({ url: x.url, filename: n + '.' + x.ext, dir, headers: await headersFor(x.url), kind: x.kind === 'hls' ? 'hls' : undefined }).id]);
    }
    saveJobs();
    stopParse();
    send('multi:jobs', jobInfo());
    return { ok: true, count: made.length };
  }

  // ---------- 最近的下载、风控冷却 ----------
  function jobInfo() {
    const snap = getManager().snapshot();
    return jobs.map((j) => {
      const ts = j.tasks.map((id) => snap.find((t) => t.id === id)).filter(Boolean);
      let state = 'down', text = '';
      const done = ts.reduce((s, t) => s + (t.downloaded || 0), 0), total = ts.reduce((s, t) => s + (t.size > 0 ? t.size : 0), 0);
      if (j.coolUntil && j.coolUntil > Date.now()) { state = 'cool'; text = `平台限制了下载，风控冷却中，约 ${Math.ceil((j.coolUntil - Date.now()) / 60000)} 分钟后自动继续`; }
      else if (!ts.length) { state = 'gone'; text = '下载任务已删除'; }
      else if (ts.every((t) => t.state === 'done')) { state = 'done'; text = '已完成'; }
      else if (ts.some((t) => t.state === 'error')) { state = 'error'; text = '失败：' + (ts.find((t) => t.state === 'error').error || ''); }
      else if (ts.some((t) => t.dash && t.dash.merging)) { state = 'merge'; text = '正在合成…'; }
      else if (ts.every((t) => t.state === 'paused')) { state = 'paused'; text = '已暂停'; }
      else text = total ? `下载中 ${Math.floor(done * 100 / total)}%` : '下载中';
      const file = ts[0] ? path.join(ts[0].dir, ts[0].filename) : '';
      return { id: j.id, name: j.name, platform: j.platform, platformName: S.platformName(j.platform), state, text, file, page: j.page };
    });
  }

  function watchCool() {
    const m = getManager();
    m.on('update', (snap) => {
      for (const j of jobs) {
        if (j.coolUntil && j.coolUntil > Date.now()) continue;
        const bad = j.tasks.map((id) => snap.find((t) => t.id === id)).filter((t) => t && t.state === 'error' && /\b(403|412|429)\b/.test(t.error || ''));
        if (!bad.length) continue;
        if ((j.tries || 0) >= 3) continue;
        const min = Number(settings().cool[j.platform]) || DEFAULT_COOL[j.platform] || 5;
        j.tries = (j.tries || 0) + 1;
        j.coolUntil = Date.now() + min * 60000;
        saveJobs();
        setTimeout(() => { j.coolUntil = 0; saveJobs(); m.start(bad.map((t) => t.id)); send('multi:jobs', jobInfo()); }, min * 60000);
      }
      if (multiWin && !multiWin.isDestroyed()) send('multi:jobs', jobInfo());
    });
  }

  // ---------- 平台登录状态 ----------
  async function loginState() {
    const s = getSession();
    const out = [];
    for (const [p, L] of Object.entries(LOGIN)) {
      let on = false;
      for (const site of [L.site, L.also].filter(Boolean)) {
        try { on = on || (await s.cookies.get({ url: site })).some((c) => L.names.includes(c.name) && String(c.value).length > 8); } catch (_) { /* ignore */ }
      }
      out.push({ platform: p, name: S.platformName(p), on });
    }
    return out;
  }

  function openLogin(p) {
    const L = LOGIN[p];
    if (!L) return;
    getSession();
    const w = new BrowserWindow({ width: 1100, height: 800, title: `登录 ${S.platformName(p)}（登录后关掉这个窗口即可）`, icon, autoHideMenuBar: true,
      webPreferences: { partition: PART, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    w.webContents.setWindowOpenHandler(({ url }) => { w.loadURL(url); return { action: 'deny' }; });
    w.loadURL(L.url);
    w.on('closed', () => send('multi:login', null));
  }

  async function logout(p) {
    const L = LOGIN[p];
    const s = getSession();
    for (const site of [L.site, L.also].filter(Boolean)) {
      for (const c of await s.cookies.get({ url: site })) {
        try { await s.cookies.remove(site, c.name); } catch (_) { /* ignore */ }
      }
    }
  }

  // ---------- 窗口 ----------
  function open(text) {
    if (multiWin && !multiWin.isDestroyed()) {
      bringToFront(multiWin);
      if (text) multiWin.webContents.send('multi:paste', text);
      return;
    }
    multiWin = new BrowserWindow({
      width: 760, height: 780, minWidth: 600, minHeight: 560, title: '多平台下载', icon, autoHideMenuBar: true, show: false,
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    multiWin.loadFile(path.join(rendererDir, 'multi.html'));
    multiWin.once('ready-to-show', () => { bringToFront(multiWin); if (text) multiWin.webContents.send('multi:paste', text); });
    multiWin.on('closed', () => { multiWin = null; stopParse(); });
  }

  ipcMain.handle('multi:parse', (_e, text) => parse(text));
  ipcMain.handle('multi:cancel', () => { stopParse(); return true; });
  ipcMain.handle('multi:showPage', () => { if (cur && cur.win && !cur.win.isDestroyed()) { cur.win.webContents.setAudioMuted(false); cur.win.show(); return true; } return false; });
  ipcMain.handle('multi:download', (_e, o) => download(o));
  ipcMain.handle('multi:jobs', () => jobInfo());
  ipcMain.handle('multi:removeJob', (_e, id) => { jobs = jobs.filter((j) => j.id !== id); saveJobs(); return jobInfo(); });
  ipcMain.handle('multi:login', () => loginState());
  ipcMain.handle('multi:openLogin', (_e, p) => openLogin(p));
  ipcMain.handle('multi:logout', async (_e, p) => { await logout(p); return loginState(); });
  ipcMain.handle('multi:settings', () => ({ ...settings(), modes: MODES, platforms: S.PLATFORMS, defaultCool: DEFAULT_COOL }));
  ipcMain.handle('multi:setSettings', (_e, patch) => { getManager().updateSettings(patch); return settings(); });
  ipcMain.handle('multi:clipboard', () => { const t = clipboard.readText(); return S.findLink(t) && S.platform(S.findLink(t)) ? t : ''; });
  ipcMain.handle('multi:readClipboard', () => clipboard.readText()); // 只在点“粘贴”时读
  // 打开文件 / 所在文件夹：只按下载记录来，不接受任意路径
  const jobFile = (id) => { const j = jobInfo().find((x) => x.id === id); return j && j.state === 'done' ? j.file : null; };
  ipcMain.handle('multi:openFile', (_e, id) => { const f = jobFile(id); if (f) shell.openPath(f); });
  ipcMain.handle('multi:showFile', (_e, id) => { const f = jobFile(id); if (f) shell.showItemInFolder(f); });
  ipcMain.handle('multi:open', () => open());
  watchCool();
  return { open };
}

module.exports = { setupMulti };
