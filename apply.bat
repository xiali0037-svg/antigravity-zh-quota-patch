@echo off
chcp 65001 >nul
set AG_DIR=D:\软件\Antigravity
echo Closing Antigravity...
taskkill /F /IM Antigravity.exe >nul 2>&1
timeout /t 2 /nobreak >nul
if not exist "%AG_DIR%\resources\app.asar.patched" (
    echo [Error] app.asar.patched not found! Run "node patch.js" first.
    pause
    exit /b 1
)
copy /Y "%AG_DIR%\resources\app.asar.patched" "%AG_DIR%\resources\app.asar"
if errorlevel 1 (
    echo [Error] Failed to replace app.asar.
    pause
    exit /b 1
)
echo Done! Starting Antigravity...
start "" "%AG_DIR%\Antigravity.exe"
