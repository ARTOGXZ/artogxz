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

# 2. Node.js 20+ (downloaded into a cache folder if this Mac doesn't have it). The version
#    and its SHA-256 are fixed here (from nodejs.org's SHASUMS256.txt for that release), so a
#    changed or replaced download is refused.
NODE="$(command -v node || true)"
if [ -z "$NODE" ] || ! "$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)'; then
  NODE_VERSION="v24.23.0"
  if [ "$(uname -m)" = "x86_64" ]; then
    NARCH="x64"; NODE_SHA256="fea7684ed898b204119a840a8283e7062eb61c5a185c1965996d2ebfc36ef666"
  else
    NARCH="arm64"; NODE_SHA256="fceeebf57c1f4f18aa6aa92114e60e3a55fa8a31210fffac52a2886b24a957c6"
  fi
  CACHE="$HOME/Library/Caches/PortableAI-setup"
  mkdir -p "$CACHE"
  FILE="node-$NODE_VERSION-darwin-$NARCH.tar.gz"
  NODEDIR="$CACHE/${FILE%.tar.gz}"
  if [ ! -x "$NODEDIR/bin/node" ]; then
    echo "Downloading Node.js for the setup ($FILE)..."
    curl -fL --proto '=https' --tlsv1.2 --progress-bar "https://nodejs.org/dist/$NODE_VERSION/$FILE" -o "$CACHE/$FILE.part"
    if ! echo "$NODE_SHA256  $CACHE/$FILE.part" | shasum -a 256 -c - >/dev/null; then
      rm -f "$CACHE/$FILE.part"
      echo "The Node.js download doesn't match its checksum, so it was deleted. Run this again."
      exit 1
    fi
    mv "$CACHE/$FILE.part" "$CACHE/$FILE"
    # Only names inside the folder: nothing absolute and no "..".
    if tar -tzf "$CACHE/$FILE" | grep -qE '(^/|(^|/)\.\.(/|$))'; then
      rm -f "$CACHE/$FILE"
      echo "The Node.js download has unsafe file names, so it was not unpacked."
      exit 1
    fi
    tar -xzf "$CACHE/$FILE" -C "$CACHE" --no-same-owner
    rm -f "$CACHE/$FILE"
  fi
  export PATH="$NODEDIR/bin:$PATH"
  NODE="$NODEDIR/bin/node"
fi

# 3. The one library the setup needs (reading zip files), exactly as pinned in package-lock.json
#    (npm ci checks each package's integrity hash; install scripts are not run).
if [ ! -d "$HERE/node_modules/yauzl" ]; then
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund --no-update-notifier
fi

# 4. Build the drive
"$NODE" "$HERE/scripts/make-drive.js" "$DRIVE" --yes "$@"
