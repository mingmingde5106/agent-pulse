#!/usr/bin/env bash
# 在这台 Mac 上编译 AgentPulse，装进 Cursor 或 VS Code，并打开一个普通编辑器窗口。
# 只安装带桌面机器人的编辑器扩展。Codex、WorkBuddy、DeepSeek Harness 不走这条。
# 再跑一次会覆盖安装。加上 --no-launch 时不打开窗口。

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

launch=1
if [[ "${1:-}" == "--no-launch" ]]; then
  launch=0
elif [[ -n "${1:-}" ]]; then
  echo "用法：./scripts/install-macos.sh [--no-launch]"
  exit 2
fi

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "桌面机器人只在 macOS 上安装。其它系统可以编译采集后看文本：npm install && npm run compile && npm run snapshot"
  exit 1
fi

export PATH="${HOME}/.local/node/bin:/usr/local/bin:/opt/homebrew/bin:${PATH}"

need() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "缺少 $1。$2"
    exit 1
  fi
}

need node "请安装 Node.js 20 或更新版本：https://nodejs.org"
need npm "Node.js 的安装里应该带有 npm。"
need clang "请先安装 Xcode 命令行工具：xcode-select --install"
need codesign "codesign 随 macOS 提供。"

node_major="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [[ "$node_major" -lt 20 ]]; then
  echo "需要 Node.js 20 及以上，当前是 $(node -v)。"
  exit 1
fi

echo "安装依赖并编译…"
npm install
npm run compile

echo "编译透明窗口…"
mkdir -p bin
clang -fobjc-arc -framework Cocoa -framework WebKit -o bin/pet-overlay native/macos/PetOverlay.m
codesign -s - --force bin/pet-overlay
xattr -dr com.apple.quarantine bin/pet-overlay 2>/dev/null || true

echo "打包扩展…"
rm -f agent-pulse-*.vsix
npx --yes @vscode/vsce package
vsix="$(echo agent-pulse-*.vsix)"
if [[ ! -f "$vsix" ]]; then
  echo "没有打出 VSIX。"
  exit 1
fi

cli=""
consider() {
  local candidate="$1"
  if [[ -z "$cli" && -n "$candidate" && -x "$candidate" ]]; then
    cli="$candidate"
  fi
}
if command -v cursor >/dev/null 2>&1; then
  consider "$(command -v cursor)"
fi
consider "/Applications/Cursor.app/Contents/Resources/app/bin/cursor"
consider "${HOME}/Applications/Cursor.app/Contents/Resources/app/bin/cursor"
consider "/Applications/Grok Build.app/Contents/Resources/app/bin/cursor"
consider "${HOME}/Applications/Grok Build.app/Contents/Resources/app/bin/cursor"
if command -v code >/dev/null 2>&1; then
  consider "$(command -v code)"
fi
consider "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"
consider "${HOME}/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"

if [[ -z "$cli" ]]; then
  echo "已打好 ${vsix}，但这台 Mac 上没有找到 Cursor 或 VS Code。"
  echo "装好编辑器后，在命令面板执行 Extensions: Install from VSIX...，选这个文件。"
  exit 0
fi

echo "安装到 ${cli}"
"$cli" --install-extension "${ROOT}/${vsix}" --force

if [[ "$launch" -eq 0 ]]; then
  echo "已安装。打开一个普通编辑器窗口后，机器人会出现在桌面右下角。窗口已经开着时，执行「开发人员: 重新加载窗口」。"
  exit 0
fi

echo "打开普通编辑器窗口…"
base="$(basename "$cli")"
if [[ "$base" == "cursor" || "$cli" == *"Cursor.app"* || "$cli" == *"Grok Build.app"* ]]; then
  if ! "$cli" --classic -n "$ROOT"; then
    "$cli" -n "$ROOT"
  fi
else
  "$cli" -n "$ROOT"
fi

echo "已安装。请让这个普通窗口留着，机器人会出现在桌面右下角。"
echo "如果窗口刚才就已经开着，在里面执行「开发人员: 重新加载窗口」。Agents 对话窗口里不会出现机器人。"
