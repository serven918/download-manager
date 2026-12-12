'use strict';
// DM-player 界面可以调用的功能
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const call = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch) => (fn) => ipcRenderer.on(ch, (_e, ...a) => fn(...a));

contextBridge.exposeInMainWorld('dmp', {
  openDialog: call('open-dialog'),
  expandFiles: call('expand-files'),
  siblings: call('siblings'),
  readSubtitle: call('read-subtitle'),
  findSubtitle: call('find-subtitle'),
  saveScreenshot: call('save-screenshot'),
  showItem: call('show-item'),
  openExternal: call('open-external'),
  setSettings: call('settings'),
  blockedCount: call('blocked-count'),
  sendToDM: call('send-to-dm'),
  setPlayHeaders: call('set-play-headers'),
  headersFor: call('headers-for'),
  alwaysOnTop: call('always-on-top'),
  toggleFullscreen: call('toggle-fullscreen'),
  version: call('version'),
  clearBrowserData: call('clear-browser-data'),
  popupMenu: call('popup-menu'),
  // 拖进窗口的文件：取得它在电脑上的路径
  pathOf: (file) => { try { return webUtils.getPathForFile(file); } catch (_) { return ''; } },
  onOpenFiles: on('open-files'),
  onOpenTab: on('open-tab'),
  onPlayUrl: on('play-url'),
  onSniffed: on('sniffed'),
  onShortcut: on('shortcut'),
  onToast: on('toast'),
  onSearch: on('search'),
  onFullscreen: on('fullscreen'),
});
