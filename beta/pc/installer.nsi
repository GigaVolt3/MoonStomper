!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!insertmacro GetParameters
!insertmacro GetOptions
!insertmacro un.GetParameters
!insertmacro un.GetOptions

!ifndef APPVER
  !define APPVER "0.1.12"
!endif

Name "MoonStomper Chat (Beta)"
OutFile "MoonStomperChat-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\MoonStomper Chat"


InstallDirRegKey HKCU "Software\MoonStomperChat" "InstallDir"
RequestExecutionLevel user
Unicode True


!macro KillAppInstancesMacro UN
Function ${UN}CloseRunningApp
  ; Use system taskkill to force-kill process tree so no locked DLLs or WebView2 processes remain
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM MoonStomperChat.exe /T'
  Pop $0
  Sleep 500
FunctionEnd
!macroend

!insertmacro KillAppInstancesMacro ""
!insertmacro KillAppInstancesMacro "un."


!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES


!define MUI_FINISHPAGE_RUN "$INSTDIR\MoonStomperChat.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Launch MoonStomper Chat"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"


Function .onInit
  ; Detect existing installation and default to its directory for seamless updates
  ReadRegStr $0 HKCU "Software\MoonStomperChat" "InstallDir"
  ${If} $0 != ""
    ${If} ${FileExists} "$0"
      StrCpy $INSTDIR $0
    ${EndIf}
  ${EndIf}

  ; Check command line flags
  ${GetParameters} $R0
  ${GetOptions} $R0 "/CLEAN" $R1
  ${IfNot} ${Errors}
    ; Wipe WebView2 corrupt cache if /CLEAN flag was given
    RMDir /r "$LOCALAPPDATA\MoonStomperChat\WebView2"
  ${EndIf}

  ; If running silent update (/S), terminate running app automatically
  ${If} ${Silent}
    Call CloseRunningApp
  ${EndIf}
FunctionEnd


Section "Application" SecApp
  SectionIn RO
  SetOverwrite on

  ; Force close any running instance so file writing never fails with locked file error
  DetailPrint "Ensuring MoonStomper Chat is closed before updating..."
  Call CloseRunningApp

  SetOutPath "$INSTDIR"
  File "MoonStomperChat.exe"
  File "version.txt"
  File "Microsoft.Web.WebView2.Core.dll"
  File "Microsoft.Web.WebView2.WinForms.dll"
  File "WebView2Loader.dll"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\MoonStomperChat" "InstallDir" "$INSTDIR"

  ; Start Menu shortcuts
  CreateDirectory "$SMPROGRAMS\MoonStomper Chat"
  CreateShortcut "$SMPROGRAMS\MoonStomper Chat\MoonStomper Chat.lnk" "$INSTDIR\MoonStomperChat.exe"
  CreateShortcut "$SMPROGRAMS\MoonStomper Chat\Repair or Reset Cache.lnk" "$INSTDIR\Uninstall.exe" "/REPAIR" "$INSTDIR\MoonStomperChat.exe" 0
  CreateShortcut "$SMPROGRAMS\MoonStomper Chat\Uninstall MoonStomper Chat.lnk" "$INSTDIR\Uninstall.exe"

  ; Add/Remove Programs entry (per-user hive, no admin)
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomperChat" "DisplayName" "MoonStomper Chat (Beta)"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomperChat" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomperChat" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomperChat" "DisplayIcon" "$INSTDIR\MoonStomperChat.exe,0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomperChat" "Publisher" "MoonStomper"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomperChat" "DisplayVersion" "${APPVER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomperChat" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomperChat" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomperChat" "NoRepair" 0
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomperChat" "RepairPath" '"$INSTDIR\Uninstall.exe" /REPAIR'
SectionEnd

Section "Desktop shortcut" SecDesktop
  CreateShortcut "$DESKTOP\MoonStomper Chat.lnk" "$INSTDIR\MoonStomperChat.exe"
SectionEnd


Function un.onInit
  Call un.CloseRunningApp

  ; Check if uninstaller was launched in /REPAIR mode
  ${un.GetParameters} $R0
  ${un.GetOptions} $R0 "/REPAIR" $R1
  ${IfNot} ${Errors}
    MessageBox MB_YESNO|MB_ICONQUESTION "MoonStomper Chat Repair$\n$\nWould you like to reset the local WebView2 cache and profile data to repair startup, connection, or audio issues?$\n$\n(Your login session will remain active; click Yes to reset cache)" IDYES resetCache IDNO justExit
    resetCache:
      RMDir /r "$LOCALAPPDATA\MoonStomperChat\WebView2\EBWebView\Default\Cache"
      RMDir /r "$LOCALAPPDATA\MoonStomperChat\WebView2\EBWebView\Default\Code Cache"
      Delete "$LOCALAPPDATA\MoonStomperChat\WebView2\EBWebView\Default\Preferences"
      MessageBox MB_OK|MB_ICONINFORMATION "Repair complete! Cache has been cleared.$\n$\nRelaunching MoonStomper Chat..."
      Exec '"$INSTDIR\MoonStomperChat.exe"'
      Abort
    justExit:
      Abort
  ${EndIf}
FunctionEnd


Section "Uninstall"
  Call un.CloseRunningApp

  Delete "$INSTDIR\MoonStomperChat.exe"
  Delete "$INSTDIR\version.txt"
  Delete "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
  Delete "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir /r "$INSTDIR"

  Delete "$SMPROGRAMS\MoonStomper Chat\MoonStomper Chat.lnk"
  Delete "$SMPROGRAMS\MoonStomper Chat\Repair or Reset Cache.lnk"
  Delete "$SMPROGRAMS\MoonStomper Chat\Uninstall MoonStomper Chat.lnk"
  RMDir "$SMPROGRAMS\MoonStomper Chat"

  Delete "$DESKTOP\MoonStomper Chat.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MoonStomperChat"
  DeleteRegKey HKCU "Software\MoonStomperChat"

  ; Optionally remove user profile data if not silent
  ${IfNot} ${Silent}
    MessageBox MB_YESNO|MB_ICONQUESTION "Do you also want to remove all local cache and saved settings?" IDNO keepData
      RMDir /r "$LOCALAPPDATA\MoonStomperChat"
    keepData:
  ${EndIf}
SectionEnd
