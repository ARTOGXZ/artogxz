#!/bin/bash
# Starts Aeva on a Mac. Run by "Aeva (Mac).app" at the top of the drive; it can
# also be run by hand:  bash "Aeva System/launchers/start-mac.sh"
# macOS cannot run apps directly from an exFAT drive reliably, so the app runtime and
# engine are unpacked once into ~/Library/Caches/PortableAI. Models and chats stay on the drive.
set -e
SYS="$(cd "$(dirname "$0")/.." && pwd)"   # the "Aeva System" folder
LOG="$SYS/data/logs/launcher.log"
mkdir -p "$SYS/data/logs" 2>/dev/null || true
exec 2>>"$LOG"

alert() {
  # A normal Mac alert when started from Finder; plain text in Terminal.
  if [ -t 1 ]; then echo "$1"; else
    osascript -e "display alert \"Aeva\" message \"$1\" as warning" >/dev/null 2>&1 || true
  fi
}
notify() {
  if [ -t 1 ]; then echo "$1"; else
    osascript -e "display notification \"$1\" with title \"Aeva\"" >/dev/null 2>&1 || true
  fi
}

if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = "1" ]; then KEY="mac-arm64"; else KEY="mac-x64"; fi
if [ ! -f "$SYS/runtime/$KEY/electron.zip" ] || [ ! -d "$SYS/app" ]; then
  alert "Aeva for this Mac ($KEY) is not on this drive, or the drive is incomplete. Run SETUP-DRIVE-MAC.command from the Aeva download again to repair it."
  exit 1
fi

VERSION="$(cat "$SYS/runtime/VERSION")"
CACHES="$HOME/Library/Caches/PortableAI"
# The suffix changes when the way the cache is prepared changes, so it is prepared again.
CACHE="$CACHES/$KEY-$VERSION-p2"

if [ ! -f "$CACHE/.ready" ]; then
  notify "First start on this Mac: preparing Aeva (under a minute)…"
  rm -rf "$CACHES"
  mkdir -p "$CACHE/engine"
  ditto -x -k "$SYS/runtime/$KEY/electron.zip" "$CACHE"
  tar -xzf "$SYS/runtime/$KEY/engine.tar.gz" -C "$CACHE/engine" --strip-components 1
  xattr -cr "$CACHE" 2>/dev/null || true
  # Let Aeva ask to control the music app (the play/pause/next action). macOS only asks
  # apps that say why in their Info.plist, and Electron's doesn't. Changing it means
  # signing the app again here; if that fails, the original is put back.
  PLIST="$CACHE/Electron.app/Contents/Info.plist"
  cp "$PLIST" "$PLIST.orig"
  plutil -insert NSAppleEventsUsageDescription -string "Aeva controls your music app (play, pause, next track) when you ask it to." "$PLIST" 2>/dev/null || true
  if codesign --force --deep --sign - "$CACHE/Electron.app" 2>/dev/null; then
    rm -f "$PLIST.orig"
  else
    mv -f "$PLIST.orig" "$PLIST"
  fi
  # Apple Silicon only runs signed code; re-sign locally if the engine is unsigned.
  if ! codesign -v "$CACHE/engine/llama-server" 2>/dev/null; then
    codesign --force --sign - "$CACHE/engine/llama-server" "$CACHE/engine/"*.dylib 2>/dev/null || true
  fi
  touch "$CACHE/.ready"
fi

open -n -a "$CACHE/Electron.app" --args "$SYS/app" "--engine-dir=$CACHE/engine"
