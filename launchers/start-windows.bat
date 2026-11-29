@echo off
rem Aeva launcher for Windows (a spare: "Aeva (Windows).exe" at the top of the drive does the same).
setlocal
cd /d "%~dp0.."

set "KEY=win-x64"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" if exist "runtime\win-arm64\electron\electron.exe" set "KEY=win-arm64"

if not exist "runtime\%KEY%\electron\electron.exe" (
  echo Aeva for Windows is not on this drive.
  echo Rebuild the drive with make-drive and include the %KEY% platform.
  pause
  exit /b 1
)

start "" "runtime\%KEY%\electron\electron.exe" "%CD%\app"
