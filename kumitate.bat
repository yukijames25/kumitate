@echo off
rem kumitate: drop your app folder onto this file (or run it inside the folder).
set "TARGET=%~1"
if "%TARGET%"=="" set "TARGET=%CD%"
node "%~dp0src\server.mjs" "%TARGET%"
pause
