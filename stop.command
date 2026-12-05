#!/bin/zsh
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${CODEX_STARRY_PORT:-9341}"
PID_FILE="$DIR/.injector.pid"

NODE="$(command -v node 2>/dev/null || true)"
if [[ -z "$NODE" ]]; then
  NODE="/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node"
fi

if [[ -f "$PID_FILE" ]]; then
  PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ -n "$PID" ]] && kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null || true
    stopped=false
    for ((i = 0; i < 30; i++)); do
      if ! kill -0 "$PID" 2>/dev/null; then
        stopped=true
        break
      fi
      sleep 0.1
    done
    if [[ "$stopped" != true ]]; then
      kill -9 "$PID" 2>/dev/null || true
      sleep 0.2
      if ! kill -0 "$PID" 2>/dev/null; then
        stopped=true
      fi
    fi
    if [[ "$stopped" != true ]]; then
      echo "注入器未能停止 (PID $PID)，请手动结束该进程。" >&2
      exit 1
    fi
    rm -f "$PID_FILE"
    echo "注入器已停止。"
  fi
  rm -f "$PID_FILE"
else
  echo "没有找到注入器 PID 文件。"
fi

if curl -fsS --max-time 1 "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; then
  "$NODE" "$DIR/injector.mjs" --restore --port "$PORT" || true
fi

echo "皮肤已移除（Codex 本身仍在运行）。"

