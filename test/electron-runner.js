'use strict';
// 在 Electron 里用 Chromium 网络栈跑引擎测试：electron test/electron-runner <测试文件>
const { app } = require('electron');
const path = require('path');
app.whenReady().then(() => {
  require('../src/engine/electron-net').installElectronNet();
  require(path.resolve(process.env.IDW_TEST_FILE));
});
