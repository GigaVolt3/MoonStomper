@echo off


setlocal
cd /d "%~dp0"

if not exist "MoonStomperChat.exe" (
  echo [setup] Exe missing - building app first...
  call build.bat
  if errorlevel 1 exit /b 1
)

set MAKENSIS=makensis
where makensis >nul 2>nul
if errorlevel 1 (
  if exist "C:\Program Files (x86)\NSIS\makensis.exe" (
    set MAKENSIS="C:\Program Files (x86)\NSIS\makensis.exe"
  ) else (
    echo [setup] NSIS not found. Run: winget install -e --id NSIS.NSIS
    exit /b 1
  )
)

echo [setup] Building installer...
for /f "usebackq delims=" %%v in (`powershell -NoProfile -Command "(Get-Content '..\version.json' -Raw | ConvertFrom-Json).pc"`) do set APPVER=%%v
%MAKENSIS% /DAPPVER=%APPVER% installer.nsi
if errorlevel 1 (
  echo [setup] makensis failed.
  exit /b 1
)

echo [setup] OK: MoonStomperChat-Setup.exe
dir MoonStomperChat-Setup.exe

echo [setup] Auto-publishing PC installer to GitHub Release...
call node "%~dp0..\..\scripts\publish-release.mjs" pc
endlocal
