# Download Manager（DM）项目规则

- **每次更新都必须递增版本号**，并且只能通过发布脚本来改：
  `npm run release -- patch|minor|major "更新说明"`
  - patch：修 bug、小改动；minor：新功能；major：大改版
  - 脚本会同步 package.json、package-lock.json、extension/manifest.json、CHANGELOG.md，并打包 dist/DM-Setup-<版本号>.exe
  - 不要手动改版本号，也不要在没改版本号的情况下重新发安装包
- 改完代码先跑 `npm test`
- 软件名：Download Manager，缩写 DM（原名 IDW）。界面上醒目处用全名，空间小的地方用 DM。
- 电脑版 DM-player（DM 播放器）在 `player/`：独立的 exe 和安装程序（`dist/DM-player-Setup-<版本号>.exe`），和 DM 共用版本号，发布脚本一起打包。测试 `test/player-test.js`。
- 安卓版在 `android/`，和电脑版共用版本号与 CHANGELOG；发布脚本会一起打包 APK。安卓签名证书 `android/dm-release.jks` 不能更换。
- 测试：`npm test`（引擎、HLS、地址识别）；`node test/dash.test.js`（需要 ffmpeg）；浏览器扩展 `test/extension.test.js`；真实联调 `test/real-e2e.test.js`；界面 `test/ui-features.js`；安卓引擎 `android/test/EngineTest.java`
- **每次发布后都要把全部更新上传到 GitHub**（仓库 `serven918/download-manager`，私有）：代码同步到仓库，`release/` 文件夹换成最新的 exe 和 apk（只保留最新版），提交说明写版本号和更新内容。签名证书 `*.jks` 不上传。

