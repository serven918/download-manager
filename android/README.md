# DM 安卓版

不依赖 Gradle，直接用 Android SDK 命令行工具构建：

```bash
python3 android/build.py --sdk <Android SDK 目录>
```

需要：
- JDK 17 或更新
- Android SDK：`platforms/android-34/android.jar`、`build-tools` 35 或更新（aapt2、d8、zipalign、apksigner）

版本号自动读取根目录的 `package.json`，和电脑版保持一致；“更新内容”从 `CHANGELOG.md` 生成。
输出 `dist/DM-<版本>.apk`。

签名证书：`android/dm-release.jks`（密码见 build.py）。**以后的版本必须用同一个证书签名**，手机上才能覆盖安装，请妥善保存这个文件。

目录：
- `src/com/dm/core/`：下载引擎（纯 Java，不依赖安卓，可在电脑上测试）
- `src/com/dm/app/`：安卓界面、前台服务、文件共享
- `test/EngineTest.java`：引擎真实下载测试
  ```bash
  javac -encoding UTF-8 -d /tmp/t android/src/com/dm/core/*.java android/test/EngineTest.java
  LC_ALL=C.UTF-8 java -cp /tmp/t EngineTest
  ```
