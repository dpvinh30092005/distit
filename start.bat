@echo off
rem Double-click to run Distit locally. Keep this window open while drawing.
cd /d "%~dp0"
chcp 65001 >nul

if not exist node_modules (
  echo Installing packages...
  call npm install --no-fund --no-audit || goto :fail
)
if not exist dist (
  echo Building the app...
  call npm run build || goto :fail
)

set OPEN_BROWSER=1
node server.js
goto :eof

:fail
echo.
echo Setup failed. See the messages above.
pause
