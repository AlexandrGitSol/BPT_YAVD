@echo off
chcp 65001 >nul
setlocal

cd /d "%~dp0"

title Ya V Dele - start

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [ERROR] Node.js not found in PATH.
  echo Install Node.js 22+ and try again.
  echo.
  pause
  exit /b 1
)

if not exist ".env" (
  echo.
  echo [ERROR] .env not found in:
  echo %CD%
  echo.
  echo Copy .env.example to .env and set SESSION_SECRET.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\@prisma\client" (
  echo.
  echo [ERROR] Dependencies are not installed.
  echo Run: npm install ^&^& npm run prisma:generate
  echo.
  pause
  exit /b 1
)

node scripts/start-game.mjs
if errorlevel 1 (
  echo.
  echo [ERROR] Startup failed. See messages above and .skyline-public.log
  echo.
)

pause
endlocal
