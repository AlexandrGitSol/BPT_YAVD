@echo off
chcp 65001 >nul
setlocal

cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [ERROR] Node.js not found in PATH.
  echo Install Node.js and try again.
  echo.
  pause
  exit /b 1
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-platform.ps1"
if errorlevel 1 (
  echo.
  echo [ERROR] Stop failed. Try running this file as Administrator.
  echo.
)

pause
endlocal
