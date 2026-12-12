#!/usr/bin/env bash

# Stop on unhandled command failures, unset variables, and failed pipelines.
set -euo pipefail

# Run the installer from its own directory even when the caller starts it elsewhere.
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"

# Report the problem to standard error and stop before the next installation step.
die() {
    echo "錯誤：$*" >&2
    exit 1
}

# Check whether the shell can find each required tool before asking for its version.
command_exists() {
    command -v "$1" >/dev/null 2>&1
}

cd "$SCRIPT_DIR" || die "無法切換到專案目錄：$SCRIPT_DIR"

if [ ! -f "package.json" ] || [ ! -d "frontend" ] || [ ! -d "backend" ]; then
    die "請從 JustCode 專案內的 install.sh 執行，或確認專案檔案完整。"
fi

echo "=== JustCode 安裝指令 ==="
echo ""

echo "檢查環境..."
# Install as the current user so later updates can write to node_modules without sudo.
if (( EUID == 0 )); then
    die "請不要以 root/sudo 執行；npm install 可能產生 root 擁有的 node_modules。請改用一般使用者執行。"
fi

if ! command_exists node; then
    die "未找到 Node.js。請先安裝 Node.js 22 以上版本。"
fi

if ! command_exists npm; then
    die "未找到 npm。請確認 Node.js 安裝包含 npm，或修正 PATH 後再執行。"
fi

# Extract the major version from the version string printed by Node.js.
NODE_VERSION="$(node -v)"
NPM_VERSION="$(npm -v)"
NODE_MAJOR="${NODE_VERSION#v}"
NODE_MAJOR="${NODE_MAJOR%%.*}"
if ! [[ "$NODE_MAJOR" =~ ^[0-9]+$ ]]; then
    die "無法解析 Node.js 版本：$NODE_VERSION"
fi

# JustCode requires Node.js 22 or later.
if (( NODE_MAJOR < 22 )); then
    die "JustCode 需要 Node.js 22 以上版本（當前：$NODE_VERSION）。"
fi

echo "專案目錄：$SCRIPT_DIR"
echo "Node.js 版本：$NODE_VERSION"
echo "npm 版本：$NPM_VERSION"
echo ""

echo "安裝依賴套件（這可能需要幾分鐘）..."
# Install both frontend and backend dependencies through the root npm workspace.
if npm install; then
    echo "所有依賴安裝成功"
else
    echo "依賴安裝失敗"
    echo ""
    echo "疑難排解："
    echo "  1. 檢查網路連線"
    echo "  2. 嘗試清除 npm cache: npm cache clean --force"
    echo "  3. 若有權限問題: sudo chown -R \$(whoami) \$HOME/.npm"
    exit 1
fi

echo ""
echo "安裝完成！"
echo ""
echo "現在可以執行："
echo "  npm run dev"
echo ""
echo "然後在瀏覽器中打開："
echo "  http://localhost:5173"
echo ""
echo "=== 跨平台提示 ==="
echo "此腳本適用於 macOS/Linux。"
echo "Windows 請在 PowerShell 執行以下安裝指令。"
echo "  npx --yes npm@11.20.0 ci"
echo ""
