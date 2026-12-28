Unicode true
!include MUI2.nsh
!include FileFunc.nsh
!include LogicLib.nsh
Name "工大盒子"
OutFile "${OUTPUT}"
!ifdef SMOKE
InstallDir "$EXEDIR\test-install"
!define AppMutex "Local\HFUTBox.Desktop.Smoke"
!else
InstallDir "$LOCALAPPDATA\Programs\HFUTBox"
!define AppMutex "Local\HFUTBox.Desktop"
!endif
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
Icon "cache\app.ico"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "HFUTBox"
VIAddVersionKey "FileDescription" "工大盒子安装程序"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "HFUTBox contributors"
!define MUI_ICON "cache\app.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\HFUTBox.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!define RegPath "Software\Microsoft\Windows\CurrentVersion\Uninstall\HFUTBox"
!macro WaitForExit
  StrCpy $2 0
  loop:
    System::Call 'kernel32::OpenMutexW(i 0x100000,i 0,w "${AppMutex}") p.r0'
    StrCmp $0 0 done
    System::Call 'kernel32::CloseHandle(p r0)'
    IntOp $2 $2 + 1
    Sleep 200
    IntCmp $2 25 prompt loop prompt
  prompt:
    MessageBox MB_RETRYCANCEL "请退出工大盒子后重试。" /SD IDCANCEL IDRETRY loop
    SetErrorLevel 1
    Abort
  done:
!macroend
Section
  !insertmacro WaitForExit
  SetOutPath "$INSTDIR"
  File /r "cache\publish\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  !ifndef SMOKE
    CreateShortcut "$SMPROGRAMS\工大盒子.lnk" "$INSTDIR\HFUTBox.exe"
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "/UPDATE" $1
    IfErrors 0 +2
    CreateShortcut "$DESKTOP\工大盒子.lnk" "$INSTDIR\HFUTBox.exe"
    WriteRegStr HKCU "${RegPath}" "DisplayName" "工大盒子"
    WriteRegStr HKCU "${RegPath}" "DisplayIcon" "$INSTDIR\HFUTBox.exe"
    WriteRegStr HKCU "${RegPath}" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "${RegPath}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegDWORD HKCU "${RegPath}" "NoModify" 1
    WriteRegDWORD HKCU "${RegPath}" "NoRepair" 1
    ClearErrors
    ${GetOptions} $0 "/REOPEN" $1
    IfErrors +2
    Exec '"$INSTDIR\HFUTBox.exe"'
  !endif
SectionEnd
Section "Uninstall"
  !insertmacro WaitForExit
  !ifndef SMOKE
    Delete "$DESKTOP\工大盒子.lnk"
    Delete "$SMPROGRAMS\工大盒子.lnk"
    DeleteRegKey HKCU "${RegPath}"
  !endif
  !include "cache\remove.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
