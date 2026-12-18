#!/bin/bash
# 把代码和最新的安装包同步到 GitHub 仓库（serven918/download-manager）
# DM 电脑版、DM-player、安卓版各有各的版本号；release/ 里每个软件只保留最新的一个安装包
# 用法：bash scripts/sync-github.sh [仓库本地目录，默认 ../download-manager]
set -e
SRC="$(cd "$(dirname "$0")/.." && pwd)"
REPO="${1:-$SRC/../download-manager}"
ver() { node -p "require('$1').version" 2>/dev/null || echo ""; }
DM=$(ver "$SRC/package.json"); PL=$(ver "$SRC/player/package.json"); AN=$(ver "$SRC/android/version.json")
cd "$REPO"
git pull -q --depth 1 origin main || true
# 仓库里原来的版本：用来判断这次更新了哪几个
OLD_DM=$(ver "$REPO/package.json"); OLD_PL=$(ver "$REPO/player/package.json"); OLD_AN=$(ver "$REPO/android/version.json")
[ -z "$OLD_AN" ] && OLD_AN="$OLD_DM"
(cd "$SRC" && tar cf - --exclude=./node_modules --exclude=./dist --exclude=./android/out --exclude='*.jks' --exclude=./secret --exclude=logkey.dat --exclude=./android/assets/help.html --exclude=./android/assets/legal.html --exclude=./android/src/com/dm/app/BuildInfo.java .) | tar xf -
mkdir -p release
rm -f release/*.exe release/*.apk
for f in "DM-Setup-$DM.exe" "DM-player-Setup-$PL.exe" "DM-$AN.apk"; do
  [ -f "$SRC/dist/$f" ] || { echo "找不到 dist/$f，请先运行发布脚本打包"; exit 1; }
  cp "$SRC/dist/$f" release/
done
# 兼容 1.17.0 及以前的安卓版：它们按电脑版的版本号找 DM-<版本>.apk，放一份同样的安装包，旧版也能更新上来
[ "$DM" != "$AN" ] && cp "$SRC/dist/DM-$AN.apk" "release/DM-$DM.apk"
cat > release/说明.md <<EOT
# DM 安装包

| 软件 | 版本 | 文件 |
| --- | --- | --- |
| DM 电脑版（Windows，含 Chrome / Edge 扩展） | $DM | \`DM-Setup-$DM.exe\` |
| DM-player（DM 播放器）：全能视频播放器 + 仿 Chrome 浏览器 | $PL | \`DM-player-Setup-$PL.exe\` |
| 安卓版 DM（Android 7.0 及以上） | $AN | \`DM-$AN.apk\` |

三个软件各自单独更新，版本号互不相关。点文件名进去，再点右上角的下载按钮（↓）即可下载。
EOT
[ "$DM" != "$AN" ] && echo "
（\`DM-$DM.apk\` 和 \`DM-$AN.apk\` 是同一个安卓安装包，留给旧版安卓 DM 自动更新用。）" >> release/说明.md
# 提交说明：这次更新了哪几个、版本号和更新内容
top() { node -e "const t=(require('fs').readFileSync('$1','utf8').split(/^## /m)[1]||'');console.log(t.split('\n').filter(l=>/^\s*-\s/.test(l)).map(l=>l.trim()).join('\n'))"; }
TITLE=""; BODY=""
if [ "$DM" != "$OLD_DM" ]; then TITLE="$TITLE DM 电脑版 $DM"; BODY="$BODY【DM 电脑版 $DM】
$(top "$SRC/CHANGELOG.md")
"; fi
if [ "$PL" != "$OLD_PL" ]; then TITLE="$TITLE DM-player $PL"; BODY="$BODY【DM-player $PL】
$(top "$SRC/player/CHANGELOG.md")
"; fi
if [ "$AN" != "$OLD_AN" ]; then TITLE="$TITLE 安卓版 $AN"; BODY="$BODY【安卓版 $AN】
$(top "$SRC/android/CHANGELOG.md")
"; fi
[ -z "$TITLE" ] && TITLE=" 同步代码"
rm -rf secret; find . -name logkey.dat -not -path './.git/*' -delete
git add -A
git -c user.name="serven918" -c user.email="serven918@users.noreply.github.com" commit -q -m "${TITLE# }" -m "$BODY"
git -c push.negotiate=true push origin main
echo "已同步到 GitHub：${TITLE# }"
