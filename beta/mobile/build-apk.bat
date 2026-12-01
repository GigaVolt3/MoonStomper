@echo off



setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [apk] Node required.
  exit /b 1
)

if not defined ANDROID_HOME (
  echo [apk] ANDROID_HOME not set.
  exit /b 1
)


if exist "C:\Program Files\Android\Android Studio\jbr" (
  set JAVA_HOME=C:\Program Files\Android\Android Studio\jbr
)

if not exist "node_modules" (
  echo [apk] Installing shell deps...
  call npm install
  if errorlevel 1 exit /b 1
)

echo [apk] Syncing shared shell into www...
call npm run sync-shared
if errorlevel 1 exit /b 1

if not exist "android" (
  echo [apk] Adding Android platform...
  call npx cap add android
  if errorlevel 1 exit /b 1
)


node patch-manifest.cjs
if errorlevel 1 exit /b 1

echo [apk] Syncing Capacitor...
call npx cap sync android
if errorlevel 1 exit /b 1

echo [apk] Building debug APK (first run downloads Gradle deps)...
cd android
call gradlew.bat assembleDebug --offline 2>nul
if errorlevel 1 (
  echo [apk] Offline build failed - retrying online...
  call gradlew.bat assembleDebug
)
if errorlevel 1 (
  echo [apk] Build failed.
  exit /b 1
)
cd ..

for /f "tokens=*" %%v in ('node -e "try { console.log(JSON.parse(require('fs').readFileSync('../version.json')).mobile || ''); } catch {}"') do set MOB_VER=%%v
if not defined MOB_VER set MOB_VER=0.1.9


del /q "MoonStomperChat-*.apk" 2>nul

copy /y "android\app\build\outputs\apk\debug\app-debug.apk" "MoonStomperChat-v%MOB_VER%.apk" >nul
echo [apk] OK: MoonStomperChat-v%MOB_VER%.apk
dir MoonStomperChat-v%MOB_VER%.apk

echo [apk] Auto-publishing Mobile APK to GitHub Release...
call node "%~dp0..\..\scripts\publish-release.mjs" mobile
endlocal
