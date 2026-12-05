#!/bin/zsh
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
SECONDS_PER_MODE="${1:-40}"
PORT="${CODEX_STARRY_PORT:-9341}"
LOG="$DIR/logs/bench.log"

NODE="$(command -v node 2>/dev/null || true)"
if [[ -z "$NODE" ]]; then
  NODE="/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node"
fi

"$DIR/stop.command" >/dev/null 2>&1 || true

mkdir -p "$DIR/logs"
echo "=== bench $(date '+%Y-%m-%d %H:%M:%S') ${SECONDS_PER_MODE}s/mode ===" | tee -a "$LOG"

for mode in none off drift video; do
  "$NODE" "$DIR/injector.mjs" --bench --motion "$mode" --seconds "$SECONDS_PER_MODE" --port "$PORT" | tee -a "$LOG"
  sleep 2
done

"$DIR/launch.command"
