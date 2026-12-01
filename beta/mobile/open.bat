@echo off




setlocal
cd /d "%~dp0"

set ADB=adb
if exist "%ANDROID_HOME%\platform-tools\adb.exe" set ADB=%ANDROID_HOME%\platform-tools\adb.exe

for /f "tokens=*" %%f in ('dir /b MoonStomperChat-*.apk 2^>nul') do set APK_FILE=%%f
if not defined APK_FILE (
  echo [Mobile] APK missing - building...
  call build-apk.bat
  for /f "tokens=*" %%f in ('dir /b MoonStomperChat-*.apk 2^>nul') do set APK_FILE=%%f
  if not defined APK_FILE (
    echo [Mobile] Build failed.
    pause
    exit /b 1
  )
)

"%ADB%" get-state 1>nul 2>nul
if not errorlevel 1 (
  echo [Mobile] Device found - installing + launching...
  "%ADB%" install -r "%APK_FILE%"
  "%ADB%" shell monkey -p com.moonstomper.chat -c android.intent.category.LAUNCHER 1
  goto :eof
)

echo [Mobile] No device - browser preview instead. Plug in USB debugging to deploy.
where node >nul 2>nul
if errorlevel 1 (
  echo [Mobile] Node required for preview.
  pause
  exit /b 1
)
if not exist "www\index.html" call npm run sync-shared
start "" "http://127.0.0.1:8082/shell.html"
node "..\shared\serve.cjs" "www" 8082
:eof
endlocal
