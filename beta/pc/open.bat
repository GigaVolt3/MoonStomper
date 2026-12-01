@echo off



setlocal
cd /d "%~dp0"

if not exist "MoonStomperChat.exe" (
  echo [PC] Exe missing - building...
  call build.bat
  if errorlevel 1 (
    echo [PC] Build failed.
    pause
    exit /b 1
  )
)

echo [PC] Opening MoonStomper Chat...
start "" "MoonStomperChat.exe" %*
endlocal
