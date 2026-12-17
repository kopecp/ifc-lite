@echo off
setlocal
title IFC Lite - Local Viewer
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-start.ps1" %*
set "IFCLITE_EXIT=%ERRORLEVEL%"
if not "%IFCLITE_EXIT%"=="0" (
  echo.
  echo Startup failed. Read the message above. Run SETUP_WINDOWS.cmd first if needed.
  pause
)
exit /b %IFCLITE_EXIT%
