# Download Manager（DM）项目规则

- **三个软件各有各的版本号，改了哪个就只发布哪个**（用户要求：DM-player 更新了只更新 DM-player，电脑 DM 更新了只更新电脑 DM，安卓 DM 更新了只更新安卓 DM）
- **每次更新都必须递增版本号**，并且只能通过发布脚本来改：
  `npm run release -- dm|player|android patch|minor|major "更新说明"`（同时改了几个可写 `dm,player` 或 `all`）
  - patch：修 bug、小改动；minor：新功能；major：大改版
  - dm：package.json、package-lock.json、extension/manifest.json、CHANGELOG.md → dist/DM-Setup-<版本号>.exe
  - player：player/package.json、player/CHANGELOG.md → dist/DM-player-Setup-<版本号>.exe
  - android：android/version.json、android/CHANGELOG.md → dist/DM-<版本号>.apk
  - 不要手动改版本号，也不要在没改版本号的情况下重新发安装包
  - 各自检查更新：电脑 DM 读仓库根目录 package.json，DM-player 读 player/package.json，安卓读 android/version.json
- 改完代码先跑 `npm test`
- **播放器和浏览器都要电脑、安卓一起改**（用户要求）：改了安卓 DM 的播放器或浏览器，电脑 DM-player 的播放器或浏览器也要做成一样的；反过来也一样（例如列表归组、密码、书签、视频检测、“清除重新检测”、文件名规则、设置项）。两边各自发版本。例外：安卓播放器竖屏时单击按上、中、下分，电脑 DM-player 不用跟着改（用户说的）。
- **电脑 DM 和安卓 DM 也要一起改**（用户要求）：下载器的功能（新建下载、静默下载、删除、文件名规则等）改了安卓 DM，电脑 DM 也跟着改；反过来也一样。两边各自发版本。
- **上传前先看用户后面有没有新的指示**（用户要求）：有新指示就先做完再一起上传，没有了再上传 GitHub。
- 软件名：Download Manager，缩写 DM（原名 IDW）。界面上醒目处用全名，空间小的地方用 DM。
- 电脑版 DM-player（DM 播放器）在 `player/`：独立的 exe 和安装程序（`dist/DM-player-Setup-<版本号>.exe`），单独的版本号。测试 `test/player-test.js`。
- 安卓版在 `android/`，单独的版本号（android/version.json）和更新日志（android/CHANGELOG.md）。安卓签名证书 `android/dm-release.jks` 不能更换。
- 测试：`npm test`（引擎、HLS、地址识别）；`node test/dash.test.js`（需要 ffmpeg）；浏览器扩展 `test/extension.test.js`；真实联调 `test/real-e2e.test.js`；界面 `test/ui-features.js`；安卓引擎 `android/test/EngineTest.java`
- **每次发布后都要把全部更新上传到 GitHub**（仓库 `serven918/download-manager`，私有）：代码同步到仓库，`release/` 文件夹里每个软件只保留最新的安装包（`bash scripts/sync-github.sh` 会自动处理），提交说明写版本号和更新内容。签名证书 `*.jks` 不上传。
- **发布后只上传 GitHub，不用把安装包发到对话里让用户下载**（用户要求：都上传，不用本地下载）
- **`dist/` 里每个软件只留最新 2 个安装包**（用户要求）：每次发布后删掉更旧的（安卓连同 `.apk.idsig` 一起删）。
- **加图标之前先让用户选**（用户要求）：要新加图标时，先做出几种图标的样子给用户看（选择题带预览图），用户选好一个再继续做。
