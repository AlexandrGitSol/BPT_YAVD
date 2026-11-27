@echo off
chcp 65001 >nul
setlocal

cd /d "%~dp0"

echo ==========================================
echo   ADMIN CODE / KOD ADMINA
echo ==========================================

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [ERROR] Node.js not found in PATH.
  echo Install Node.js and try again.
  echo.
  pause
  exit /b 1
)

if not exist ".env" (
  echo.
  echo [ERROR] .env not found in:
  echo %CD%
  echo.
  echo Create it from .env.example and set SESSION_SECRET.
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

node --env-file=.env scripts/show-codes.mjs admin
if errorlevel 1 (
  echo.
  echo [ERROR] Failed to read the admin code.
  echo Check that PostgreSQL is running and reachable via DATABASE_URL.
  echo.
)

echo ==========================================
pause
endlocal
