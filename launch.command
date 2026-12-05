#!/bin/zsh
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
APP="/Applications/ChatGPT.app"
PORT="${CODEX_STARRY_PORT:-9341}"
PID_FILE="$DIR/.injector.pid"
LOG_FILE="$DIR/logs/injector.log"

mkdir -p "$DIR/logs"

find_node() {
  local candidate
  for candidate in "$(command -v node 2>/dev/null || true)" "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node"; do
    if [[ -n "$candidate" && -x "$candidate" ]]; then
      local major
      major="$("$candidate" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
      if [[ "$major" -ge 22 ]]; then
        echo "$candidate"
        return 0
      fi
    fi
  done
  return 1
}

NODE="$(find_node || true)"
if [[ -z "$NODE" ]]; then
  echo "需要 Node.js 22 或更高版本；系统 node 和 Codex 内置 node 都不可用。" >&2
  exit 1
fi

CONFIG="$DIR/config.json"
CFG_THEME=""
CFG_MOTION=""
CFG_ALPHA=""
if [[ -f "$CONFIG" ]]; then
  eval "$("$NODE" -e '
const fs = require("node:fs");
try {
  const c = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const q = (v) => JSON.stringify(String(v ?? ""));
  console.log(`CFG_THEME=${q(c.theme)}`);
  console.log(`CFG_MOTION=${q(c.motion)}`);
  console.log(`CFG_ALPHA=${q(c.panelAlpha)}`);
} catch {}
' "$CONFIG")"
fi

resolve_theme() {
  local value="$1"
  if [[ -d "$value" ]]; then
    echo "$value"
  elif [[ -d "$DIR/themes/$value" ]]; then
    echo "$DIR/themes/$value"
  else
    echo "$DIR/themes/minecraft"
  fi
}

THEME="$(resolve_theme "${CODEX_STARRY_THEME:-${CFG_THEME:-minecraft}}")"
MOTION="${CODEX_STARRY_MOTION:-${CFG_MOTION:-auto}}"
ALPHA="${CODEX_STARRY_PANEL_ALPHA:-${CFG_ALPHA:-0.3}}"

port_ready() {
  curl -fsS --max-time 1 "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1
}

app_running() {
  [[ "$(osascript -e 'application "ChatGPT" is running' 2>/dev/null)" == "true" ]]
}

codex_page_ready() {
  curl -fsS --max-time 1 "http://127.0.0.1:$PORT/json/list" 2>/dev/null | grep -q '"url": *"app://'
}

wait_for_codex_page() {
  local tries="${1:-120}"
  local i
  for ((i = 1; i <= tries; i++)); do
    if codex_page_ready; then return 0; fi
    sleep 0.25
  done
  return 1
}

start_injector() {
  if [[ -f "$PID_FILE" ]]; then
    local old_pid
    old_pid="$(cat "$PID_FILE" 2>/dev/null || true)"
    if [[ -n "$old_pid" ]] && kill -0 "$old_pid" 2>/dev/null; then
      echo "注入器已在运行 (PID $old_pid)。"
      return 0
    fi
    rm -f "$PID_FILE"
  fi
  local new_pid
  new_pid="$("$NODE" -e '
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const [node, script, log, ...args] = process.argv.slice(1);
const fd = fs.openSync(log, "a");
const child = spawn(node, [script, ...args], {
  detached: true,
  stdio: ["ignore", fd, fd],
});
child.unref();
process.stdout.write(String(child.pid));
' "$NODE" "$DIR/injector.mjs" "$LOG_FILE" --watch --port "$PORT" --theme "$THEME" --motion "$MOTION" --panel-alpha "$ALPHA")"
  if [[ -z "$new_pid" ]]; then
    echo "注入器启动失败，查看 $LOG_FILE" >&2
    exit 1
  fi
  echo "$new_pid" >"$PID_FILE"
  sleep 0.8
  if ! kill -0 "$new_pid" 2>/dev/null; then
    echo "注入器启动失败，查看 $LOG_FILE" >&2
    exit 1
  fi
  echo "注入器已启动 (PID $(cat "$PID_FILE"))。"
}

if [[ "${CODEX_SKIN_INJECT_ONLY:-0}" == "1" ]]; then
  start_injector
  exit 0
fi

if codex_page_ready; then
  echo "Codex 已带调试端口运行，直接注入。"
  open -a "$APP" >/dev/null 2>&1 || true
  start_injector
  exit 0
fi

if port_ready; then
  echo "端口 $PORT 已开放，等待 Codex 窗口就绪..."
  if ! wait_for_codex_page 80; then
    echo "端口 $PORT 被占用，但没有可用的 Codex app:// 页面。" >&2
    exit 1
  fi
  open -a "$APP" >/dev/null 2>&1 || true
  start_injector
  exit 0
fi

if app_running; then
  echo "正在退出现有 ChatGPT..."
  osascript -e 'tell application "ChatGPT" to quit' >/dev/null 2>&1 || true
  for ((i = 0; i < 60; i++)); do
    app_running || break
    sleep 0.25
  done
  if app_running; then
    echo "ChatGPT 未能在 15 秒内退出，请手动 Cmd+Q 后重试。" >&2
    exit 1
  fi
fi

echo "正在带调试端口启动 ChatGPT..."
open -a "$APP" --args \
  --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port="$PORT"

if ! wait_for_codex_page 120; then
  echo "等待 Codex 页面超时（端口 $PORT）。" >&2
  exit 1
fi

echo "Codex 已就绪。"
start_injector
echo "日志：$LOG_FILE"

