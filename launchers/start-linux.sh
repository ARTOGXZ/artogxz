#!/usr/bin/env bash
# Aeva launcher for Linux. Run:  bash "Aeva System/launchers/start-linux.sh"
# The app and engine are copied once into ~/.cache/portable-ai (exFAT cannot hold
# their symlinks or permissions). Models and chats stay on the drive.
set -e
ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"   # the "Aeva System" folder

case "$(uname -m)" in aarch64|arm64) KEY="linux-arm64" ;; *) KEY="linux-x64" ;; esac
if [ ! -d "$ROOT/runtime/$KEY/electron" ]; then
  echo "Aeva for $KEY is not on this drive. Rebuild the drive with make-drive and include $KEY."
  exit 1
fi

VERSION="$(cat "$ROOT/runtime/VERSION")"
CACHES="${XDG_CACHE_HOME:-$HOME/.cache}/portable-ai"
CACHE="$CACHES/$KEY-$VERSION"

if [ ! -f "$CACHE/.ready" ]; then
  echo "First run on this computer: preparing Aeva..."
  rm -rf "$CACHES"
  mkdir -p "$CACHE"
  cp -R "$ROOT/runtime/$KEY/electron" "$CACHE/electron"
  chmod +x "$CACHE/electron/electron" "$CACHE/electron/chrome_crashpad_handler" 2>/dev/null || true
  for flavor in vulkan cpu; do
    if [ -f "$ROOT/runtime/$KEY/engine-$flavor.tar.gz" ]; then
      mkdir -p "$CACHE/engine-$flavor"
      tar -xzf "$ROOT/runtime/$KEY/engine-$flavor.tar.gz" -C "$CACHE/engine-$flavor" --strip-components 1
    fi
  done
  touch "$CACHE/.ready"
fi

ARGS=()
for flavor in vulkan cpu; do
  if [ -d "$CACHE/engine-$flavor" ]; then ARGS+=("--engine-dir=$CACHE/engine-$flavor"); fi
done

nohup "$CACHE/electron/electron" --no-sandbox "$ROOT/app" "${ARGS[@]}" >/dev/null 2>&1 &
echo "Aeva is starting."
