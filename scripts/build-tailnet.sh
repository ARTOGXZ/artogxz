#!/usr/bin/env bash
# Builds app/bin/<platform>/aeva-tailnet (Tailscale from the drive, see tailnet/main.go)
# for each platform Aeva supports. Needs Go (the version in tailnet/go.mod is fetched
# automatically). The built files are committed, so setting up a drive does not need Go.
# Features Aeva doesn't use are left out (tailnet/build-tags.txt), including log uploading.
set -euo pipefail
cd "$(dirname "$0")/.."
TAGS="$(tr -d '\n' < tailnet/build-tags.txt)"
build() { # platform-key GOOS GOARCH file
  mkdir -p "app/bin/$1"
  (cd tailnet && GOOS=$2 GOARCH=$3 CGO_ENABLED=0 go build -tags "$TAGS" -trimpath -ldflags "-s -w" -o "../app/bin/$1/$4" .)
}
(cd tailnet && go test -tags "$TAGS" ./...)
build mac-arm64 darwin arm64 aeva-tailnet
build mac-x64 darwin amd64 aeva-tailnet
build win-x64 windows amd64 aeva-tailnet.exe
build linux-x64 linux amd64 aeva-tailnet
cp "$(go env GOMODCACHE)/tailscale.com@$(cd tailnet && go list -m -f '{{.Version}}' tailscale.com)/LICENSE" app/bin/LICENSE-tailscale.txt
chmod 644 app/bin/LICENSE-tailscale.txt
ls -l app/bin/*/
