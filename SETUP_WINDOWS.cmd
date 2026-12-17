@echo off
setlocal
title IFC Lite - Setup
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-setup.ps1" %*
set "IFCLITE_EXIT=%ERRORLEVEL%"
echo.
if not "%IFCLITE_EXIT%"=="0" echo Setup failed. Read the message above before trying again.
pause
exit /b %IFCLITE_EXIT%
