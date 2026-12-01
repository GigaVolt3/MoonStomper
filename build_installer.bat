@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"






echo ========================================================
echo   MoonStomper Client - Build and Package
echo ========================================================

if "%~1"=="" (
  call node scripts\build-pc.mjs
) else (
  call node scripts\build-pc.mjs "%~1"
)
if errorlevel 1 (
  echo.
  echo [ERROR] Build failed - see the output above.
  endlocal
  exit /b 1
)


set "INSTALLER=beta\pc\MoonStomper-Setup.exe"
if not exist "%INSTALLER%" goto :badbuild

set "INSTALLER_SIZE="
for %%F in ("%INSTALLER%") do set "INSTALLER_SIZE=%%~zF"
if "%INSTALLER_SIZE%"=="" goto :badbuild
if %INSTALLER_SIZE% LEQ 0 goto :badbuild

if not exist "beta\pc\build-manifest.json" (
  echo [ERROR] beta\pc\build-manifest.json was not written - publish will refuse this build.
  endlocal
  exit /b 1
)

echo.
echo ========================================================
echo   BUILD SUCCESSFUL!
echo   Installer: %INSTALLER% (%INSTALLER_SIZE% bytes)
echo   Manifest:  beta\pc\build-manifest.json
echo ========================================================
endlocal
exit /b 0

:badbuild
echo.
echo [ERROR] %INSTALLER% is missing or empty - nothing was published.
endlocal
exit /b 1
