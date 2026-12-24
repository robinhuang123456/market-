#!/usr/bin/env bash
# ══════ 小市 standalone 启动脚本 ══════
# 用法（沙箱/云电脑）：bash scripts/start-standalone.sh
# 自动完成：装依赖（缺才装）→ 构建（缺才建）→ 组装静态资源 → 以固化参数启动
#
# 固化参数：
#   MARKET_DATA_DIR=/home/trae/market-data   数据目录（SQLite/密钥/上传件都在这），
#                                            放 /home/trae 是为了躲开工作区重置清空
#   NODE_USE_ENV_PROXY=1                     让 Node 内置 fetch 走 http_proxy 环境代理
#                                            ⚠️ 这是【沙箱专用】：沙箱出口强制走代理；
#                                            主人 Windows 本地网络直连，删掉这一行即可
#   HOSTNAME=0.0.0.0 / PORT=3200             监听地址与端口
#
# 主人 Windows 本地用法（PowerShell）：
#   $env:MARKET_DATA_DIR="D:\market-data"   # 换成自己的固定路径，重装/重建 .next 不丢数据
#   npm run build
#   Copy-Item -Recurse -Force .next\static .next\standalone\.next\static
#   Copy-Item -Recurse -Force public .next\standalone\public
#   node .next\standalone\server.js          # 不需要 NODE_USE_ENV_PROXY（本地直连畅通）
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

export MARKET_DATA_DIR="${MARKET_DATA_DIR:-/home/trae/market-data}"
# 沙箱出口策略强制代理，Node 需显式开关才让 fetch 读 http_proxy（Windows 本地务必去掉）
export NODE_USE_ENV_PROXY=1
# 强制 0.0.0.0：容器会预置 HOSTNAME=<主机名>，用 :- 默认会被它顶住导致绑到容器 IP
export HOSTNAME=0.0.0.0
export PORT="${PORT:-3200}"

mkdir -p "$MARKET_DATA_DIR"
cd "$REPO"

[ -d node_modules ] || npm install --no-audit --no-fund
[ -d .next/standalone ] || npm run build

# 静态资源组装（standalone 不自带 .next/static 与 public）
mkdir -p .next/standalone/.next
cp -r .next/static .next/standalone/.next/static
cp -r public .next/standalone/public

echo "[start-standalone] 数据目录: $MARKET_DATA_DIR"
echo "[start-standalone] 监听: http://$HOSTNAME:$PORT"
exec node .next/standalone/server.js
