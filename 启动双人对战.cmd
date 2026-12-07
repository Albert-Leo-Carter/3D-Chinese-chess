@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Node.js is required to start the Xiangqi room server.
  pause
  exit /b 1
)
node.exe server.js --open
if errorlevel 1 pause
