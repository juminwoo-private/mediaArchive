@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1
where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo Node.js and npm are required. Install Node.js LTS and try again.
    pause
    exit /b 1
)
call npm.cmd start
set "result=%errorlevel%"
if not "%result%"=="0" pause
exit /b %result%
