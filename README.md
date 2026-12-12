# Download Manager（DM）

多线程下载管理器（原名 IDW）：Windows 版基于 Electron，另有安卓版（见 `android/`）。

## 功能

- **多线程分段下载**：每个任务最多 32 个连接；某段下完后，空闲连接会自动把剩余最多的分段一分为二继续下（动态分段）
- **断点续传**：进度每 2 秒存盘，暂停、断网、关机、程序崩溃后都能接着下
- **自动重连**：连接断开或 30 秒无数据会自动重试
- **下载队列**：可设置同时下载的任务数，其余排队
- **全局限速**：设置里填 KB/s，0 为不限速
- **定时下载**：每天到点自动开始，到点自动暂停
- **剪贴板监听**：复制 zip / exe / mp4 等下载链接时自动弹出新建窗口
- **浏览器接管**：Chrome / Edge 扩展会拦截浏览器下载并交给 DM（带 Cookie 和来源页，需要登录的下载也能下）；按住 Alt 点击可跳过；Alt+Shift+D 开关
- **网页视频下载**：扩展自动嗅探网页里的视频 / 音频，视频上方浮出“下载此视频”按钮，可选画质
- **B 站等音视频分离（DASH）视频**：自动挑最清晰的画质和音频，分别多线程下载，合并成 MP4（纯 JS 封装合并，不重新编码）
- **HLS（m3u8）视频流**：多线程下载分片、AES-128 自动解密、按分片断点续传，合并为 .ts / .mp4
- **右键菜单**：下载链接、视频、图片，下载选中区域 / 本页的所有文件链接
- 分类筛选、搜索、批量添加、右键菜单、托盘常驻、完成通知、深色模式

## DM-player（DM 播放器）

全能视频播放器 + 仿 Chrome 浏览器，和 DM 是两个独立的软件，代码在 `player/`，说明见 [player/README.md](player/README.md)。

## 下载安装

- 最新安装包在仓库的 `release/` 文件夹：`DM-Setup-版本号.exe`（电脑版）、`DM-版本号.apk`（安卓版）、`DM-player-Setup-版本号.exe`（DM 播放器）。
- 自己构建：`npm run release` 后在 `dist/` 里。
- 安卓签名证书 `android/dm-release.jks` **没有上传到仓库**（防止被冒用签名）。构建安卓版前，请把自己保存的这个文件放回 `android/` 文件夹。

## 运行（开发模式）

需要先安装 [Node.js](https://nodejs.org) 20 或更新版本。

```bat
cd download-manager
npm install
npm start
```

## 打包成安装程序

```bat
npm run dist
```

生成的 `dist\DM-Setup-1.0.0.exe` 就是安装包。想要免安装版，运行 `npm run dist:portable`。

## 安装浏览器扩展

1. Chrome 打开 `chrome://extensions`，Edge 打开 `edge://extensions`
2. 打开右上角（Edge 在左侧）的“开发者模式”
3. 点“加载已解压的扩展程序”，选择项目里的 `extension` 文件夹
   （安装版在 DM 安装目录的 `resources\extension`，也可以在 DM 的“设置 → 浏览器”里点“打开扩展文件夹”）

DM 没开时，扩展不会拦截，浏览器照常下载。点扩展图标可以关闭接管，或设置小于多少 KB 的文件不接管。

> 如果浏览器开启了“下载前询问每个文件的保存位置”，会先弹出浏览器的保存窗口，建议关掉这个选项。

## 快捷操作

| 操作 | 方式 |
|---|---|
| 新建任务 | Ctrl+N |
| 全选 | Ctrl+A |
| 删除 | Delete |
| 多选 | Ctrl / Shift + 单击 |
| 打开已完成文件 / 暂停或继续 | 双击 |

## 目录结构

```
src/main.js              主进程：窗口、托盘、剪贴板监听、扩展通信（127.0.0.1:6801）
src/preload.js           渲染进程可用的接口
src/engine/downloader.js 下载引擎：探测、分段、动态拆分、重试、续传
src/engine/manager.js    任务队列、限速、定时、持久化
src/engine/throttle.js   令牌桶限速
src/renderer/            界面
extension/               Chrome / Edge 扩展（Manifest V3）
src/engine/hls.js        HLS 视频流下载
src/engine/dash.js       DASH（音视频分离）下载
src/engine/mp4mux.js     分片 MP4 音视频合并
android/                 安卓版（纯 Java 引擎 + 原生界面），见 android/README.md
test/                    测试：npm test（引擎、HLS）；extension.test.js（浏览器扩展端到端）
```

## 说明

- 下载中的临时文件以 `.dm` 结尾，下完后自动改回原名
- 任务和设置保存在 `%APPDATA%\DM\data`
- 服务器不支持分段时，会自动改用单线程下载（这种情况暂停后只能从头下）
- 扩展通信端口只监听本机，并且只接受浏览器扩展发来的请求，网页无法借它往你电脑里塞下载任务
- 暂不支持：直播流、DRM 保护的视频、YouTube、FTP、BT 下载
