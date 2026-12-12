; DM 安装程序（makensis 构建，Linux / Windows 均可）
Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!define APPNAME "DM"
!define APPDESC "Download Manager（DM）"
!define OLDKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\IDW"
!ifndef VERSION
  !error "请通过 npm run release 构建（需要 -DVERSION=x.y.z）"
!endif
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\DM"
!ifndef SRCDIR
  !define SRCDIR "..\dist\win-unpacked"
!endif
!ifndef OUTFILE
  !define OUTFILE "..\dist\DM-Setup-${VERSION}.exe"
!endif

Name "Download Manager"
Caption "${APPDESC} ${VERSION} 安装"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\DM"
InstallDirRegKey HKCU "${UNINSTKEY}" "InstallLocation"
RequestExecutionLevel user
BrandingText "Download Manager ${VERSION}"
ManifestDPIAware true

VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "DM"
VIAddVersionKey /LANG=2052 "FileDescription" "DM 安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "MIT License"

!include "MUI2.nsh"
!include "FileFunc.nsh"
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING

!define MUI_WELCOMEPAGE_TITLE "欢迎安装 Download Manager（DM）"
!define MUI_WELCOMEPAGE_TEXT "Download Manager（简称 DM，原名 IDW）是一款多线程下载工具：$\r$\n$\r$\n  · 多线程分段加速、断点续传$\r$\n  · 下载队列、全局限速、定时下载$\r$\n  · 剪贴板监听、浏览器扩展接管下载$\r$\n$\r$\n点击“下一步”继续。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\DM.exe"
!define MUI_FINISHPAGE_RUN_TEXT "立即运行 DM"
!define MUI_FINISHPAGE_SHOWREADME ""
!define MUI_FINISHPAGE_SHOWREADME_TEXT "在 Chrome / Edge 中安装 DM 扩展（推荐）"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION InstallBrowserExtension
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"

Function InstallBrowserExtension
  ; 打开 DM 的扩展安装向导：自动打开浏览器扩展页面和扩展文件夹
  Exec '"$INSTDIR\DM.exe" --install-extension'
FunctionEnd

Function .onInit
  ; 关闭正在运行的 DM（以及改名前的 IDW），避免文件被占用
  nsExec::Exec 'taskkill /IM DM.exe /F'
  nsExec::Exec 'taskkill /IM IDW.exe /F'
  Sleep 500
  ; 从 IDW 升级：装到原来的文件夹，浏览器扩展的路径不变，不用重新安装扩展
  ReadRegStr $0 HKCU "${UNINSTKEY}" "InstallLocation"
  StrCmp $0 "" 0 done
  ReadRegStr $0 HKCU "${OLDKEY}" "InstallLocation"
  StrCmp $0 "" done
  StrCpy $INSTDIR $0
  done:
FunctionEnd

Section "DM 主程序（必需）" SecMain
  SectionIn RO
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\resources"
  File /r "${SRCDIR}\*.*"

  ; 清理改名前（IDW）的程序文件、快捷方式和卸载信息
  Delete "$INSTDIR\IDW.exe"
  Delete "$INSTDIR\Uninstall IDW.exe"
  Delete "$DESKTOP\IDW.lnk"
  RMDir /r "$SMPROGRAMS\IDW"
  DeleteRegKey HKCU "${OLDKEY}"
  ReadRegStr $1 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "IDW"
  StrCmp $1 "" +3
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "IDW"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "DM" '"$INSTDIR\DM.exe" --hidden'

  ; 浏览器扩展放在固定目录，升级时原地覆盖，浏览器重启后自动用新版
  CreateDirectory "$INSTDIR\chrome-extension"
  CopyFiles /SILENT "$INSTDIR\resources\extension\*.*" "$INSTDIR\chrome-extension"

  ; 快捷方式统一用缩写名 DM（清理旧版的“Download Manager”快捷方式）
  Delete "$DESKTOP\Download Manager.lnk"
  RMDir /r "$SMPROGRAMS\Download Manager"
  CreateDirectory "$SMPROGRAMS\DM"
  CreateShortcut "$SMPROGRAMS\DM\DM.lnk" "$INSTDIR\DM.exe"
  CreateShortcut "$SMPROGRAMS\DM\卸载 DM.lnk" "$INSTDIR\Uninstall DM.exe"

  ; 浏览器扩展唤起 DM 用的 dmdl:// 链接
  WriteRegStr HKCU "Software\Classes\dmdl" "" "URL:Download Manager"
  WriteRegStr HKCU "Software\Classes\dmdl" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\dmdl\DefaultIcon" "" "$INSTDIR\DM.exe,0"
  WriteRegStr HKCU "Software\Classes\dmdl\shell\open\command" "" '"$INSTDIR\DM.exe" --hidden "%1"'

  WriteUninstaller "$INSTDIR\Uninstall DM.exe"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${APPDESC}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "DM"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\DM.exe"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall DM.exe"'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
SectionEnd

Section "桌面快捷方式" SecDesktop
  CreateShortcut "$DESKTOP\DM.lnk" "$INSTDIR\DM.exe"
SectionEnd

Section /o "开机自动启动（后台托盘运行）" SecAutostart
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "DM" '"$INSTDIR\DM.exe" --hidden'
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMain} "DM 程序文件和浏览器扩展（Chrome / Edge）。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "在桌面创建 DM 图标。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecAutostart} "开机后在托盘静默运行，随时接管浏览器下载。"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Var PurgeData
Var FromApp

Function un.onInit
  ; 从 DM 里点“卸载”时会带参数：/PURGE = 同时删除任务记录和设置，/KEEP = 保留，/APP = 已在 DM 里处理过浏览器扩展
  StrCpy $PurgeData ""
  StrCpy $FromApp ""
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/PURGE" $1
  IfErrors +2
  StrCpy $PurgeData "1"
  ClearErrors
  ${GetOptions} $0 "/KEEP" $1
  IfErrors +2
  StrCpy $PurgeData "0"
  ClearErrors
  ${GetOptions} $0 "/APP" $1
  IfErrors +2
  StrCpy $FromApp "1"
FunctionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM DM.exe /F'
  Sleep 500
  Delete "$DESKTOP\DM.lnk"
  RMDir /r "$SMPROGRAMS\DM"
  Delete "$DESKTOP\Download Manager.lnk"
  RMDir /r "$SMPROGRAMS\Download Manager"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "DM"
  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegKey HKCU "Software\Classes\dmdl"
  RMDir /r "$INSTDIR"

  ; 任务记录和设置（%APPDATA%\DM）：从控制面板卸载时询问；下载好的文件永远不在这里删
  StrCmp $PurgeData "" 0 +3
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "是否同时删除 DM 的任务记录和设置？$\r$\n$\r$\n选“否”则保留，以后重新安装可以接着用。$\r$\n（已下载的文件不会被删除）" /SD IDNO IDNO +2
  StrCpy $PurgeData "1"
  StrCmp $PurgeData "1" 0 +3
  RMDir /r "$APPDATA\DM"
  RMDir /r "$APPDATA\IDW"

  StrCmp $FromApp "1" +2
  MessageBox MB_OK|MB_ICONINFORMATION "DM 已卸载。$\r$\n$\r$\n如果在 Chrome / Edge 里装过“DM 下载助手”扩展，请到浏览器的扩展管理页面把它移除。" /SD IDOK
SectionEnd
