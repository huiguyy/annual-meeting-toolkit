@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 年会互动工具箱
echo 正在启动年会互动工具箱...
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js。
  echo 请先安装 Node.js（https://nodejs.org 下载 LTS 版，一路下一步即可），然后重新双击本文件。
  pause
  exit /b 1
)
start "" http://127.0.0.1:8080/
node server.js
pause
