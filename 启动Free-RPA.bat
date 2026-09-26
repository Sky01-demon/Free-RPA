@echo off
title Free-RPA - 启动中...
cd /d "%~dp0"

echo ============================================
echo     Free-RPA - 可视化流程自动化平台
echo ============================================
echo.
echo 正在启动开发服务器...
echo 启动后浏览器会自动打开，如未打开请手动访问:
echo   http://localhost:5173
echo.
echo 按 Ctrl+C 可停止服务器
echo ============================================
echo.

"C:\Program Files\nodejs\node.exe" node_modules\vite\bin\vite.js --open

pause
