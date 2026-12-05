#!/bin/zsh
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
CODEX_SKIN_INJECT_ONLY=1 exec "$DIR/launch.command"
