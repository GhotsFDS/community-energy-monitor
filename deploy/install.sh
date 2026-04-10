#!/bin/bash
# ============================================================
#  社区用电可视化管理系统 — 香橙派部署脚本
#  适用于: Orange Pi / Debian / Ubuntu (ARM64)
# ============================================================
set -e

APP_DIR="/opt/community-energy-monitor"
LOG_DIR="/var/log/cem"

echo "============================================"
echo "  社区用电可视化管理系统 — 部署安装"
echo "============================================"

# 1. 系统依赖
echo "[1/6] 安装系统依赖..."
sudo apt-get update -qq
sudo apt-get install -y -qq curl git

# 2. Node.js (v20 LTS)
if ! command -v node &> /dev/null; then
  echo "[2/6] 安装 Node.js 20..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y -qq nodejs
else
  echo "[2/6] Node.js 已安装: $(node -v)"
fi

# 3. PM2
if ! command -v pm2 &> /dev/null; then
  echo "[3/6] 安装 PM2..."
  sudo npm install -g pm2
else
  echo "[3/6] PM2 已安装"
fi

# 4. 部署代码
echo "[4/6] 部署应用代码..."
sudo mkdir -p "$APP_DIR" "$LOG_DIR"
sudo chown "$USER:$USER" "$APP_DIR" "$LOG_DIR"

if [ -d "$APP_DIR/.git" ]; then
  cd "$APP_DIR" && git pull
else
  # 从当前目录复制（本地部署）
  SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
  rsync -av --exclude='node_modules' --exclude='.git' "$SCRIPT_DIR/" "$APP_DIR/"
fi

# 5. 安装依赖 & 构建
echo "[5/6] 安装依赖并构建前端..."
cd "$APP_DIR"
npm install --production=false
npx vite build packages/web

# 6. 启动服务
echo "[6/6] 启动 PM2 服务..."
pm2 stop cem-server 2>/dev/null || true
pm2 start deploy/ecosystem.config.cjs
pm2 save
pm2 startup 2>/dev/null || true

echo ""
echo "============================================"
echo "  部署完成！"
echo "  访问地址: http://$(hostname -I | awk '{print $1}'):3000"
echo "  管理命令:"
echo "    pm2 status        查看服务状态"
echo "    pm2 logs cem      查看日志"
echo "    pm2 restart cem   重启服务"
echo "============================================"
