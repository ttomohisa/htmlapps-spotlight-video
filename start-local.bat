@echo off
setlocal
set "app=%~dp0spotlight-video.html"
if not exist "%app%" set "app=%~dp0dist\index.html"
if not exist "%app%" (
  echo Build the standalone HTML first with build-standalone.bat.
  pause
  exit /b 1
)
start "" "%app%"
exit /b %errorlevel%
