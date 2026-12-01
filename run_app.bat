@echo off
title MoonStomper Client
cd /d "%~dp0moonstomper_app\build\windows\x64\runner\Release"
start "" "moonstomper_app.exe"
