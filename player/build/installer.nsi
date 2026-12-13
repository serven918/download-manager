; DM-player 安装程序（makensis 构建，由 scripts/release.js 调用）
Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!define APPNAME "DM-player"
!define APPDESC "DM-player（DM 播放器）"
!ifndef VERSION
  !error "请通过 npm run release 构建（需要 -DVERSION=x.y.z）"
!endif
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\DM-player"
!define PROGID "DMplayer.media"
!ifndef SRCDIR
  !define SRCDIR "..\..\dist\player\win-unpacked"
!endif
!ifndef OUTFILE
  !define OUTFILE "..\..\dist\DM-player-Setup-${VERSION}.exe"
!endif

Name "DM-player"
Caption "${APPDESC} ${VERSION} 安装"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\DM-player"
InstallDirRegKey HKCU "${UNINSTKEY}" "InstallLocation"
RequestExecutionLevel user
BrandingText "DM-player ${VERSION}"
ManifestDPIAware true

VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "DM-player"
VIAddVersionKey /LANG=2052 "FileDescription" "DM-player 安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "MIT License"

!include "MUI2.nsh"
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "欢迎安装 DM-player（DM 播放器）"
!define MUI_WELCOMEPAGE_TEXT "DM-player 是一款全能视频播放器，自带仿 Chrome 的浏览器：$\r$\n$\r$\n  · 播放 mp4、mkv、webm、ts、flv、m3u8、mp3、flac 等格式$\r$\n  · 播放列表、倍速、字幕、截图、画面调节、画中画$\r$\n  · 浏览器多标签页、书签、广告拦截$\r$\n  · 网页视频一键播放，或交给 DM 下载$\r$\n$\r$\n点击“下一步”继续。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\DM-player.exe"
!define MUI_FINISHPAGE_RUN_TEXT "立即运行 DM-player"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  nsExec::Exec 'taskkill /IM DM-player.exe /F'
  Sleep 400
FunctionEnd

; 在“打开方式”里加上 DM-player
!macro OpenWith EXT
  WriteRegStr HKCU "Software\Classes\.${EXT}\OpenWithProgids" "${PROGID}" ""
  WriteRegStr HKCU "Software\Classes\Applications\DM-player.exe\SupportedTypes" ".${EXT}" ""
!macroend
!macro UnOpenWith EXT
  DeleteRegValue HKCU "Software\Classes\.${EXT}\OpenWithProgids" "${PROGID}"
!macroend

Section "DM-player 主程序（必需）" SecMain
  SectionIn RO
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\resources"
  File /r "${SRCDIR}\*.*"
  CreateDirectory "$SMPROGRAMS\DM-player"
  CreateShortcut "$SMPROGRAMS\DM-player\DM-player.lnk" "$INSTDIR\DM-player.exe"
  CreateShortcut "$SMPROGRAMS\DM-player\卸载 DM-player.lnk" "$INSTDIR\Uninstall DM-player.exe"
  WriteUninstaller "$INSTDIR\Uninstall DM-player.exe"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${APPDESC}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "serven918"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\DM-player.exe"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall DM-player.exe"'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
SectionEnd

Section "桌面快捷方式" SecDesktop
  CreateShortcut "$DESKTOP\DM-player.lnk" "$INSTDIR\DM-player.exe"
SectionEnd

Section "在“打开方式”里加入 DM-player（视频、音频文件）" SecAssoc
  WriteRegStr HKCU "Software\Classes\${PROGID}" "" "DM-player 媒体文件"
  WriteRegStr HKCU "Software\Classes\${PROGID}\DefaultIcon" "" "$INSTDIR\DM-player.exe,0"
  WriteRegStr HKCU "Software\Classes\${PROGID}\shell\open" "FriendlyAppName" "DM-player"
  WriteRegStr HKCU "Software\Classes\${PROGID}\shell\open\command" "" '"$INSTDIR\DM-player.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Applications\DM-player.exe\shell\open\command" "" '"$INSTDIR\DM-player.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Applications\DM-player.exe" "FriendlyAppName" "DM-player"
  !insertmacro OpenWith "mp4"
  !insertmacro OpenWith "m4v"
  !insertmacro OpenWith "mkv"
  !insertmacro OpenWith "webm"
  !insertmacro OpenWith "mov"
  !insertmacro OpenWith "ts"
  !insertmacro OpenWith "m2ts"
  !insertmacro OpenWith "flv"
  !insertmacro OpenWith "m3u8"
  !insertmacro OpenWith "3gp"
  !insertmacro OpenWith "mpg"
  !insertmacro OpenWith "mpeg"
  !insertmacro OpenWith "ogv"
  !insertmacro OpenWith "mp3"
  !insertmacro OpenWith "m4a"
  !insertmacro OpenWith "aac"
  !insertmacro OpenWith "flac"
  !insertmacro OpenWith "wav"
  !insertmacro OpenWith "ogg"
  !insertmacro OpenWith "opus"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMain} "DM-player 程序文件。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "在桌面创建 DM-player 图标。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecAssoc} "右键视频文件 → 打开方式 里出现 DM-player，也可以设成默认播放器。"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  nsExec::Exec 'taskkill /IM DM-player.exe /F'
  Sleep 400
  ; 先把隐藏的视频全部放回原来的位置、取消隐藏，再卸载（最多等 2 分钟）
  DetailPrint "正在把隐藏的视频放回原来的位置…"
  ExecWait '"$INSTDIR\DM-player.exe" --restore-hidden'
  Delete "$DESKTOP\DM-player.lnk"
  RMDir /r "$SMPROGRAMS\DM-player"
  DeleteRegKey HKCU "Software\Classes\${PROGID}"
  DeleteRegKey HKCU "Software\Classes\Applications\DM-player.exe"
  !insertmacro UnOpenWith "mp4"
  !insertmacro UnOpenWith "m4v"
  !insertmacro UnOpenWith "mkv"
  !insertmacro UnOpenWith "webm"
  !insertmacro UnOpenWith "mov"
  !insertmacro UnOpenWith "ts"
  !insertmacro UnOpenWith "m2ts"
  !insertmacro UnOpenWith "flv"
  !insertmacro UnOpenWith "m3u8"
  !insertmacro UnOpenWith "3gp"
  !insertmacro UnOpenWith "mpg"
  !insertmacro UnOpenWith "mpeg"
  !insertmacro UnOpenWith "ogv"
  !insertmacro UnOpenWith "mp3"
  !insertmacro UnOpenWith "m4a"
  !insertmacro UnOpenWith "aac"
  !insertmacro UnOpenWith "flac"
  !insertmacro UnOpenWith "wav"
  !insertmacro UnOpenWith "ogg"
  !insertmacro UnOpenWith "opus"
  DeleteRegKey HKCU "${UNINSTKEY}"
  RMDir /r "$INSTDIR"
  ; 播放记录、书签等（%APPDATA%\DM-player）保留，重装后可以接着用
SectionEnd
