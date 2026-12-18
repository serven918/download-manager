#!/usr/bin/env python3
"""
构建 DM 安卓版 APK（不用 Gradle，直接调用 Android SDK 工具）：
  python3 android/build.py [--sdk 目录]
版本号和电脑版一致（读取 package.json），输出 dist/DM-<版本>.apk
需要：JDK 17+、Android SDK 的 platforms/android-34/android.jar 和 build-tools 34（aapt2、d8、zipalign、apksigner）
"""
import html, json, os, re, shutil, subprocess, sys, glob, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SDK = os.environ.get('ANDROID_SDK', '/home/claude/android-sdk')
if '--sdk' in sys.argv:
    SDK = sys.argv[sys.argv.index('--sdk') + 1]
ANDROID_JAR = glob.glob(os.path.join(SDK, '**', 'android-34', 'android.jar'), recursive=True) + glob.glob(os.path.join(SDK, 'android-34', 'android.jar'))
ANDROID_JAR = ANDROID_JAR[0]
BT = os.path.dirname(glob.glob(os.path.join(SDK, '**', 'aapt2'), recursive=True)[0])
OUT = os.path.join(HERE, 'out')
KEYSTORE = os.path.join(HERE, 'dm-release.jks')
KS_PASS = 'dm-download-manager'

def run(cmd, **kw):
    r = subprocess.run(cmd, capture_output=True, text=True, errors='replace', **kw)  # 输出里有表情符号（例如 🔄）时不出错
    if r.returncode != 0:
        print(r.stdout[-3000:], r.stderr[-3000:])
        raise SystemExit(f'失败：{cmd[0]}')
    return r.stdout

def main():
    pkg = json.load(open(os.path.join(HERE, 'version.json'), encoding='utf-8'))  # 安卓版自己的版本号
    version = pkg['version']
    ma, mi, pa = map(int, version.split('.'))
    code = ma * 10000 + mi * 100 + pa

    # 更新日志 → 版本信息 + 使用说明
    cl = open(os.path.join(HERE, 'CHANGELOG.md'), encoding='utf-8').read()  # 安卓版自己的更新日志
    entries = []
    for block in re.split(r'^## ', cl, flags=re.M)[1:]:
        head, *lines = block.split('\n')
        m = re.match(r'(\d+\.\d+\.\d+)\s*[（(]([^）)]*)[）)]', head.strip())
        if m:
            entries.append((m.group(1), m.group(2), [l[2:].strip() for l in lines if l.startswith('- ')]))
    news = next((e for e in entries if e[0] == version), None)
    news_text = '\\n'.join('• ' + i.replace('"', '\\"') for i in (news[2] if news else ['问题修复与改进']))
    with open(os.path.join(HERE, 'src', 'com', 'dm', 'app', 'BuildInfo.java'), 'w', encoding='utf-8') as f:
        f.write('package com.dm.app;\n\n/** 构建时自动生成 */\npublic final class BuildInfo {\n'
                f'    public static final String VERSION = "{version}";\n'
                f'    public static final String NEWS = "{news_text}";\n'
                '    private BuildInfo() {}\n}\n')
    cl_html = ''.join(
        f'<div class="ver">v{v}<small>{html.escape(d)}</small></div><ul>' + ''.join(f'<li>{html.escape(i)}</li>' for i in items) + '</ul>'
        for v, d, items in entries)
    os.makedirs(os.path.join(HERE, 'assets'), exist_ok=True)
    tpl = open(os.path.join(HERE, 'help_template.html'), encoding='utf-8').read()
    open(os.path.join(HERE, 'assets', 'help.html'), 'w', encoding='utf-8').write(tpl.replace('{{CHANGELOG}}', cl_html))
    # 关于 DM：用户协议、隐私政策、侵权投诉指引、客服中心（和电脑版共用一份）
    legal = open(os.path.join(ROOT, 'src', 'renderer', 'legal.html'), encoding='utf-8').read()
    open(os.path.join(HERE, 'assets', 'legal.html'), 'w', encoding='utf-8').write(legal.replace('{{VERSION}}', version))

    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(OUT)
    # 1. 资源
    run([os.path.join(BT, 'aapt2'), 'compile', '--dir', os.path.join(HERE, 'res'), '-o', os.path.join(OUT, 'res.zip')])
    gen = os.path.join(OUT, 'gen')
    os.makedirs(gen)
    run([os.path.join(BT, 'aapt2'), 'link', '-o', os.path.join(OUT, 'base.apk'), '-I', ANDROID_JAR,
         '--manifest', os.path.join(HERE, 'AndroidManifest.xml'), '-A', os.path.join(HERE, 'assets'),
         '--java', gen, '--min-sdk-version', '24', '--target-sdk-version', '34',
         '--version-code', str(code), '--version-name', version, '--auto-add-overlay',
         os.path.join(OUT, 'res.zip')])
    # 2. Java
    classes = os.path.join(OUT, 'classes')
    os.makedirs(classes)
    srcs = glob.glob(os.path.join(HERE, 'src', '**', '*.java'), recursive=True) + glob.glob(os.path.join(gen, '**', '*.java'), recursive=True)
    run(['javac', '-encoding', 'UTF-8', '-source', '8', '-target', '8', '-Xlint:-options', '-nowarn',
         '-bootclasspath', ANDROID_JAR + os.pathsep + os.path.join(BT, 'core-lambda-stubs.jar'), '-d', classes] + srcs)
    # 3. dex
    cls = glob.glob(os.path.join(classes, '**', '*.class'), recursive=True)
    run([os.path.join(BT, 'd8'), '--release', '--min-api', '24', '--lib', ANDROID_JAR, '--output', OUT] + cls)
    # 4. 打包、对齐、签名
    unsigned = os.path.join(OUT, 'unsigned.apk')
    shutil.copy(os.path.join(OUT, 'base.apk'), unsigned)
    with zipfile.ZipFile(unsigned, 'a', zipfile.ZIP_DEFLATED) as z:
        z.write(os.path.join(OUT, 'classes.dex'), 'classes.dex')
    aligned = os.path.join(OUT, 'aligned.apk')
    run([os.path.join(BT, 'zipalign'), '-p', '-f', '4', unsigned, aligned])
    if not os.path.exists(KEYSTORE):
        # 固定的签名证书：以后的新版本用同一个证书签名，才能覆盖安装
        run(['keytool', '-genkeypair', '-keystore', KEYSTORE, '-storepass', KS_PASS, '-keypass', KS_PASS, '-alias', 'dm',
             '-keyalg', 'RSA', '-keysize', '2048', '-validity', '36500', '-dname', 'CN=DM Download Manager, O=DM, C=CN'])
    # 5. 自检：清单里声明的每个组件都必须在代码里存在（否则一打开就闪退）
    tree = run([os.path.join(BT, 'aapt2'), 'dump', 'xmltree', '--file', 'AndroidManifest.xml', aligned])
    comps = set(re.findall(r'A: http://schemas.android.com/apk/res/android:name\(0x01010003\)="(com\.dm\.[A-Za-z0-9_.$]+)"', tree))
    # 别名入口（activity-alias，例如“DM浏览器”“DM播放器”）不是代码里的类：检查它指向的那个界面（targetActivity）
    aliases = set(re.findall(r'E: activity-alias[\s\S]*?android:name\(0x01010003\)="(com\.dm\.[A-Za-z0-9_.$]+)"', tree))
    comps -= aliases
    comps |= set(re.findall(r'android:targetActivity\(0x[0-9a-f]+\)="(com\.dm\.[A-Za-z0-9_.$]+)"', tree))
    dex = run([os.path.join(BT, 'dexdump'), os.path.join(OUT, 'classes.dex')])
    have = set(m.replace('/', '.') for m in re.findall(r"Class descriptor\s*:\s*'L([^;]+);'", dex))
    missing = [c for c in comps if c not in have and not c.startswith('com.dm.downloader.files')]
    if missing:
        raise SystemExit('清单里的组件在代码里找不到：' + ', '.join(missing))
    print(f'自检通过：清单里的 {len(comps)} 个组件都能在代码里找到')
    dist = os.path.join(ROOT, 'dist')
    os.makedirs(dist, exist_ok=True)
    apk = os.path.join(dist, f'DM-{version}.apk')
    run([os.path.join(BT, 'apksigner'), 'sign', '--ks', KEYSTORE, '--ks-pass', 'pass:' + KS_PASS, '--ks-key-alias', 'dm',
         '--min-sdk-version', '24', '--out', apk, aligned])
    print(run([os.path.join(BT, 'apksigner'), 'verify', '--min-sdk-version', '24', '-v', apk]).splitlines()[0])
    print(f'完成：{apk}（{os.path.getsize(apk) // 1024} KB，versionCode {code}）')

if __name__ == '__main__':
    main()
