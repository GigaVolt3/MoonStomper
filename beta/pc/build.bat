@echo off



setlocal EnableDelayedExpansion
cd /d "%~dp0"

set CSC=C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe
if not exist "%CSC%" (
  echo [build] csc not found - .NET Framework 4.8 required.
  exit /b 1
)

set PKG=Microsoft.Web.WebView2
set LIB=lib\wv2
if not exist "%LIB%\Microsoft.Web.WebView2.WinForms.dll" (
  echo [build] Resolving latest %PKG% stable...
  for /f "usebackq delims=" %%v in (`powershell -NoProfile -Command "(Invoke-RestMethod 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/index.json').versions | Where-Object { $_ -notmatch '-' } | Select-Object -Last 1"`) do set VER=%%v
  if "!VER!"=="" (
    echo [build] Version resolve failed - check network.
    exit /b 1
  )
  echo [build] Downloading %PKG% !VER!...
  powershell -NoProfile -Command "Invoke-WebRequest 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/!VER!/microsoft.web.webview2.!VER!.nupkg' -OutFile $env:TEMP\wv2.zip"
  if errorlevel 1 (
    echo [build] Download failed.
    exit /b 1
  )
  rmdir /s /q "%LIB%" 2>nul
  mkdir "%LIB%"
  powershell -NoProfile -Command "Expand-Archive $env:TEMP\wv2.zip $env:TEMP\wv2pkg -Force; $p=$env:TEMP+'\wv2pkg'; $lib='net472'; if (-not (Test-Path $p\lib\net472)) { $lib='net462' }; Copy-Item $p\lib\$lib\*.dll '%CD%\%LIB%\'; Copy-Item $p\runtimes\win-x64\native\WebView2Loader*.dll '%CD%\%LIB%\'; Remove-Item $p -Recurse -Force; Remove-Item $env:TEMP\wv2.zip -Force"
)

for /f "usebackq delims=" %%v in (`powershell -NoProfile -Command "(Get-Content '..\version.json' -Raw | ConvertFrom-Json).pc"`) do set PCVER=%%v
echo !PCVER!>"%CD%\version.txt"
echo [build] Version !PCVER!
echo [build] Compiling MoonStomperChat.exe...

set VS4=!PCVER!.0
for /f "tokens=1-4 delims=." %%a in ("!VS4!.0.0.0") do set VS4=%%a.%%b.%%c.%%d
> "%TEMP%\msc-asm.cs" echo using System.Reflection;
>> "%TEMP%\msc-asm.cs" echo [assembly: AssemblyTitle("MoonStomper Chat Beta")]
>> "%TEMP%\msc-asm.cs" echo [assembly: AssemblyProduct("MoonStomper Chat")]
>> "%TEMP%\msc-asm.cs" echo [assembly: AssemblyVersion("!VS4!")]
>> "%TEMP%\msc-asm.cs" echo [assembly: AssemblyFileVersion("!VS4!")]
"%CSC%" /nologo /target:winexe /platform:x64 /optimize ^
  /win32manifest:"%CD%\app.manifest" ^
  /reference:"%CD%\%LIB%\Microsoft.Web.WebView2.Core.dll" ^
  /reference:"%CD%\%LIB%\Microsoft.Web.WebView2.WinForms.dll" ^
  /out:"%CD%\MoonStomperChat.exe" "%CD%\wrapper.cs" "%TEMP%\msc-asm.cs"
if errorlevel 1 (
  echo [build] Compile failed.
  exit /b 1
)

copy /y "%LIB%\Microsoft.Web.WebView2.Core.dll" . >nul
copy /y "%LIB%\Microsoft.Web.WebView2.WinForms.dll" . >nul
copy /y "%LIB%\WebView2Loader.dll" . >nul
copy /y "%CD%\version.txt" . >nul

echo [build] OK: MoonStomperChat.exe
dir MoonStomperChat.exe
endlocal
