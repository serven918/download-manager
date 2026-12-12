#!/bin/bash
# 把当前版本的代码和最新的 exe、apk 同步到 GitHub 仓库（serven918/download-manager）
# 用法：bash scripts/sync-github.sh [仓库本地目录，默认 ../download-manager]
set -e
SRC="$(cd "$(dirname "$0")/.." && pwd)"
REPO="${1:-$SRC/../download-manager}"
VER=$(node -p "require('$SRC/package.json').version")
cd "$REPO"
git pull -q --depth 1 origin main || true
(cd "$SRC" && tar cf - --exclude=./node_modules --exclude=./dist --exclude=./android/out --exclude='*.jks' --exclude=./android/assets/help.html --exclude=./android/assets/legal.html --exclude=./android/src/com/dm/app/BuildInfo.java .) | tar xf -
mkdir -p release
rm -f release/*.exe release/*.apk
cp "$SRC/dist/DM-Setup-$VER.exe" "$SRC/dist/DM-$VER.apk" release/
[ -f "$SRC/dist/DM-player-Setup-$VER.exe" ] && cp "$SRC/dist/DM-player-Setup-$VER.exe" release/
cat > release/说明.md <<EOT
# DM 安装包（$VER）

- \`DM-Setup-$VER.exe\`：Windows 电脑版安装程序（含 Chrome / Edge 扩展）
- \`DM-$VER.apk\`：安卓版（Android 7.0 及以上）
- \`DM-player-Setup-$VER.exe\`：DM-player（DM 播放器），全能视频播放器 + 仿 Chrome 浏览器，单独安装

点文件名进去，再点右上角的下载按钮（↓）即可下载。
EOT
NOTES=$(node -e "const t=require('fs').readFileSync('$SRC/CHANGELOG.md','utf8').split(/^## /m)[1]||'';console.log(t.split('\n').filter(l=>/^\s*-\s/.test(l)).map(l=>l.trim()).join('\n'))")
git add -A
git -c user.name="serven918" -c user.email="serven918@users.noreply.github.com" commit -q -m "DM $VER" -m "$NOTES"
git -c push.negotiate=true push origin main
echo "已同步 DM $VER 到 GitHub"
