@echo off
chcp 65001 >nul
set AG_DIR=D:\软件\Antigravity
echo Closing Antigravity...
taskkill /F /IM Antigravity.exe >nul 2>&1
timeout /t 2 /nobreak >nul
if not exist "%AG_DIR%\resources\app.asar.bak" (
    echo [Error] app.asar.bak not found!
    pause
    exit /b 1
)
copy /Y "%AG_DIR%\resources\app.asar.bak" "%AG_DIR%\resources\app.asar"
echo Restored! Starting Antigravity...
start "" "%AG_DIR%\Antigravity.exe"
