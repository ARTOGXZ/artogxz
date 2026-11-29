#!/usr/bin/env bash
# Builds launchers/Aeva.exe (the Windows launcher, with the Aeva icon) from
# launchers/windows/main.go. Needs Go 1.21+. The built file is committed, so
# setting up a drive does not need Go.
set -euo pipefail
cd "$(dirname "$0")/.."
SRC=launchers/windows
# The icon goes into a Windows resource file Go links in.
node scripts/windows-icon-syso.js app/assets/icon.ico "$SRC/rsrc_windows_amd64.syso"
(cd "$SRC" && GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -H windowsgui" -o ../Aeva.exe .)
rm -f "$SRC/rsrc_windows_amd64.syso"
ls -l launchers/Aeva.exe
