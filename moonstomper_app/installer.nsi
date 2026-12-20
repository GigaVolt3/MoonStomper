!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!insertmacro GetParameters
!insertmacro GetOptions
!insertmacro un.GetParameters
!insertmacro un.GetOptions

!ifndef APPVER
  !define APPVER "1.0.73"
!endif

Name "MoonStomper"
OutFile "..\moonstomper_app\dist\MoonStomper-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\MoonStomper"
InstallDirRegKey HKCU "Software\MoonStomper" "InstallDir"
RequestExecutionLevel user
Unicode True
; zlib: fastest decompression at install time (lzma would trade installer
; size for noticeably slower extraction on user machines).
SetCompressor zlib
SetDatablockOptimize on


!define MUI_ICON "windows\runner\resources\app_icon.ico"
!define MUI_UNICON "windows\runner\resources\app_icon.ico"


!macro KillAppInstancesMacro UN
Function ${UN}CloseRunningApp
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM moonstomper_app.exe /T'
  Pop $0
  Sleep 500
FunctionEnd
!macroend

!insertmacro KillAppInstancesMacro ""
!insertmacro KillAppInstancesMacro "un."


; One-click install: no Welcome/Directory wizard pages. $INSTDIR defaults to
; $LOCALAPPDATA\Programs\MoonStomper (registry override handled in .onInit).
!insertmacro MUI_PAGE_INSTFILES


!define MUI_FINISHPAGE_RUN "$INSTDIR\moonstomper_app.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Launch MoonStomper"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"


Function .onInit
  ReadRegStr $0 HKCU "Software\MoonStomper" "InstallDir"
  ${If} $0 != ""
    ${If} ${FileExists} "$0"
      StrCpy $INSTDIR $0
    ${EndIf}
  ${EndIf}

  ${If} ${Silent}
    Call CloseRunningApp
  ${EndIf}
FunctionEnd


Section "Application" SecApp
  SectionIn RO
  SetOverwrite on

  DetailPrint "Closing running instances of MoonStomper..."
  Call CloseRunningApp

  SetOutPath "$INSTDIR"
  ; Exclude PDB debug symbols: several MB of files users never need at
  ; runtime, and every extracted file costs a Defender scan.
  File /r /x "*.pdb" "build\windows\x64\runner\Release\*.*"

  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\MoonStomper" "InstallDir" "$INSTDIR"

  CreateDirectory "$SMPROGRAMS\MoonStomper"
  CreateShortcut "$SMPROGRAMS\MoonStomper\MoonStomper.lnk" "$INSTDIR\moonstomper_app.exe"
  CreateShortcut "$SMPROGRAMS\MoonStomper\Uninstall MoonStomper.lnk" "$INSTDIR\Uninstall.exe"

  CreateShortcut "$DESKTOP\MoonStomper.lnk" "$INSTDIR\moonstomper_app.exe"

  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomper" "DisplayName" "MoonStomper"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomper" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomper" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomper" "DisplayIcon" "$INSTDIR\moonstomper_app.exe,0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomper" "Publisher" "MoonStomper"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomper" "DisplayVersion" "${APPVER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomper" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomper" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomper" "NoRepair" 1
SectionEnd


Function un.onInit
  Call un.CloseRunningApp
FunctionEnd

Section "Uninstall"
  Call un.CloseRunningApp

  Delete "$DESKTOP\MoonStomper.lnk"
  Delete "$SMPROGRAMS\MoonStomper\MoonStomper.lnk"
  Delete "$SMPROGRAMS\MoonStomper\Uninstall MoonStomper.lnk"
  RMDir "$SMPROGRAMS\MoonStomper"

  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomper"
  DeleteRegKey HKCU "Software\MoonStomper"

  RMDir /r "$INSTDIR"
SectionEnd
