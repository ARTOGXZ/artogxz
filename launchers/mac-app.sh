#!/bin/bash
# The program inside "Aeva (Mac).app" (Contents/MacOS/Aeva). Finder runs it when
# the app is double-clicked; it hands over to the launcher in the Aeva System folder.
APP="$(cd "$(dirname "$0")/../.." && pwd)"
ROOT="$(dirname "$APP")"
SYS="$ROOT/Aeva System"
[ -f "$SYS/launchers/start-mac.sh" ] || SYS="$ROOT"
if [ ! -f "$SYS/launchers/start-mac.sh" ]; then
  osascript -e 'display alert "Aeva" message "The Aeva System folder is missing from this drive. Run SETUP-DRIVE-MAC.command from the Aeva download again to repair it." as warning' >/dev/null 2>&1
  exit 1
fi
exec /bin/bash "$SYS/launchers/start-mac.sh"
