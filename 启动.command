#!/bin/bash
cd "$(dirname "$0")"
echo "正在启动年会互动工具箱..."
if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 未检测到 Node.js。请先安装：https://nodejs.org（LTS 版）"
  read -p "按回车退出..."
  exit 1
fi
# 延迟打开浏览器，等服务起来
( sleep 1; open "http://127.0.0.1:8080/" ) &
node server.js
