#!/bin/zsh
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node 2>/dev/null || true)"
if [[ -z "$NODE" ]]; then
  NODE="/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node"
fi

cd "$DIR"
exec caffeinate -dimsu -t 900 "$NODE" "$DIR/energy-bench.mjs" "$@"
