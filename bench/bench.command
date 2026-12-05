#!/bin/zsh
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/.." && pwd)"
SECONDS_PER_MODE="${1:-40}"
PORT="${CODEX_STARRY_PORT:-9341}"
LOG="$ROOT/logs/bench.log"

NODE="$(command -v node 2>/dev/null || true)"
if [[ -z "$NODE" ]]; then
  NODE="/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node"
fi

"$ROOT/stop.command" >/dev/null 2>&1 || true

mkdir -p "$ROOT/logs"
echo "=== bench $(date '+%Y-%m-%d %H:%M:%S') ${SECONDS_PER_MODE}s/mode ===" | tee -a "$LOG"

for mode in none off video; do
  "$NODE" "$ROOT/injector.mjs" --bench --motion "$mode" --seconds "$SECONDS_PER_MODE" --port "$PORT" | tee -a "$LOG"
  sleep 2
done

"$ROOT/launch.command"
