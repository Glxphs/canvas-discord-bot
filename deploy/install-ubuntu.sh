#!/usr/bin/env bash
set -euo pipefail

# ============================================================================
# One-Command Ubuntu Installer (systemd 24/7 Service)
# ============================================================================
APP_DIR="/opt/canvas-discord-bot"
SERVICE_USER="${SUDO_USER:-$(whoami)}"

echo "==> [1/5] Installing Node.js 20 LTS and build dependencies..."
sudo apt-get update
sudo apt-get install -y curl ca-certificates gnupg build-essential python3

if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d 'v')" -lt 20 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

echo "==> [2/5] Preparing application directory at ${APP_DIR}..."
sudo mkdir -p "${APP_DIR}/data"
sudo rsync -a --exclude 'node_modules' --exclude 'dist' --exclude '.git' ./ "${APP_DIR}/"
sudo chown -R "${SERVICE_USER}:${SERVICE_USER}" "${APP_DIR}"

echo "==> [3/5] Installing npm packages and building TypeScript..."
cd "${APP_DIR}"
npm install
npm run build

if [[ ! -f "${APP_DIR}/.env" ]]; then
  cp "${APP_DIR}/.env.example" "${APP_DIR}/.env"
  echo "⚠️ Created ${APP_DIR}/.env from template. Please edit it with your tokens!"
fi

echo "==> [4/5] Installing systemd service..."
sudo sed "s/User=ubuntu/User=${SERVICE_USER}/g" "${APP_DIR}/deploy/canvas-bot.service" \
  | sudo tee /etc/systemd/system/canvas-bot.service >/dev/null

sudo systemctl daemon-reload
sudo systemctl enable canvas-bot.service

echo "==> [5/5] Done!"
echo "Edit your credentials:  nano ${APP_DIR}/.env"
echo "Start the 24/7 bot:     sudo systemctl restart canvas-bot"
echo "Follow live logs:       sudo journalctl -u canvas-bot -f"
