@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1

if exist "%NVM_HOME%\.nodejs\node.exe" (
    set "NODE_EXE=%NVM_HOME%\.nodejs\node.exe"
    goto :start
)
if exist "%LOCALAPPDATA%\Author Software\nvm\.nodejs\node.exe" (
    set "NODE_EXE=%LOCALAPPDATA%\Author Software\nvm\.nodejs\node.exe"
    goto :start
)
for /f "delims=" %%I in ('where node.exe 2^>nul') do (
    set "NODE_EXE=%%I"
    goto :start
)
if exist "%ProgramFiles%\nodejs\node.exe" (
    set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
    goto :start
)

echo Node.js was not found. Install Node.js LTS and try again.
pause
exit /b 1

:start
"%NODE_EXE%" scripts\run-next.js start
set "result=%errorlevel%"
if not "%result%"=="0" pause
exit /b %result%
