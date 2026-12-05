#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/Codex Skin.app"
ICON="$ROOT/panel/native/AppIcon.icns"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

swiftc -O -swift-version 5 \
  -framework Cocoa -framework WebKit \
  "$ROOT/panel/native/main.swift" \
  -o "$APP/Contents/MacOS/CodexSkinPanel"

cp "$ROOT/panel/native/Info.plist" "$APP/Contents/Info.plist"
printf '%s\n' "$ROOT" >"$APP/Contents/Resources/project-path.txt"
if [[ -f "$ICON" ]]; then
  cp "$ICON" "$APP/Contents/Resources/AppIcon.icns"
fi
chmod +x "$APP/Contents/MacOS/CodexSkinPanel"

codesign --force --deep --sign - "$APP" >/dev/null 2>&1 || true
echo "已生成：$APP"
