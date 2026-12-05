#!/bin/bash
# Builds an Aeva drive on this Mac. In Terminal, run:
#   bash SETUP-DRIVE-MAC.command
# Extra options are passed on, e.g.:  bash SETUP-DRIVE-MAC.command --models all
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE"
echo "Aeva drive setup"
echo

# 1. Pick the USB drive (every mounted volume except the Mac's own disk)
DRIVES=()
for v in /Volumes/*; do
  [ -L "$v" ] && continue
  [ -d "$v" ] && [ -w "$v" ] && DRIVES+=("$v")
done
if [ ${#DRIVES[@]} -eq 0 ]; then
  echo "No USB drive found. Plug it in, wait for it to appear in Finder, and run this again."
  exit 1
fi
if [ ${#DRIVES[@]} -eq 1 ]; then
  DRIVE="${DRIVES[0]}"
  read -r -p "Build Aeva on \"$DRIVE\"? Existing files there are kept. [y/N] " answer
  [[ "$answer" =~ ^[Yy] ]] || exit 1
else
  echo "Which drive should Aeva go on?"
  select DRIVE in "${DRIVES[@]}"; do [ -n "$DRIVE" ] && break; done
fi

# 2. Node.js 20+ (downloaded into a cache folder if this Mac doesn't have it)
NODE="$(command -v node || true)"
if [ -z "$NODE" ] || ! "$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)'; then
  if [ "$(uname -m)" = "x86_64" ]; then NARCH="x64"; else NARCH="arm64"; fi
  CACHE="$HOME/Library/Caches/PortableAI-setup"
  BASE="https://nodejs.org/dist/latest-v24.x"
  mkdir -p "$CACHE"
  SUMS="$(curl -fsSL "$BASE/SHASUMS256.txt")"
  FILE="$(echo "$SUMS" | awk '{print $2}' | grep "darwin-$NARCH.tar.gz$")"
  NODEDIR="$CACHE/${FILE%.tar.gz}"
  if [ ! -x "$NODEDIR/bin/node" ]; then
    echo "Downloading Node.js for the setup ($FILE)..."
    curl -fL --progress-bar "$BASE/$FILE" -o "$CACHE/$FILE"
    (cd "$CACHE" && echo "$SUMS" | grep " $FILE\$" | shasum -a 256 -c -)
    tar -xzf "$CACHE/$FILE" -C "$CACHE"
    rm -f "$CACHE/$FILE"
  fi
  export PATH="$NODEDIR/bin:$PATH"
  NODE="$NODEDIR/bin/node"
fi

# 3. The one library the setup needs (unpacking zip files)
if [ ! -d "$HERE/node_modules/extract-zip" ]; then
  npm install --omit=dev --no-audit --no-fund --no-update-notifier
fi

# 4. Build the drive
"$NODE" "$HERE/scripts/make-drive.js" "$DRIVE" --yes "$@"
