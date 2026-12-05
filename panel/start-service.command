#!/bin/zsh
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${CODEX_STARRY_PORT:-9341}"

if ! curl -fsS --max-time 1 "http://127.0.0.1:$PORT/json/list" 2>/dev/null | grep -q '"url": *"app://'; then
  if [[ "$(osascript -e 'application "ChatGPT" is running' 2>/dev/null)" == "true" ]]; then
    choice="$(/usr/bin/osascript -e 'display dialog "Codex 当前不是带调试端口运行。需要重启一次 Codex 才能注入皮肤，继续吗？" buttons {"取消", "重启并注入"} default button "重启并注入" with title "Codex Skin"' 2>/dev/null || true)"
    if [[ "$choice" != *"重启并注入"* ]]; then
      exit 0
    fi
  fi
fi

exec "$DIR/launch.command"
