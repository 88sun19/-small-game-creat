@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 无限跑酷 - 手机端服务
echo ============================================
echo.
echo   服务已启动！这个黑色窗口请保持开着，
echo   关掉它手机就打不开了。
echo.
echo   手机需与电脑连接同一个 WiFi
echo.
echo ============================================
echo   把下面的 IPv4 地址加上 :8000 就是网址
echo   例如   http://192.168.1.100:8000
echo ============================================
echo.
ipconfig | findstr IPv4
echo.
echo ============================================
echo.
python -m http.server 8000 --bind 0.0.0.0
pause
