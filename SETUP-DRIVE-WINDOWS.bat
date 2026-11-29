@echo off
rem Builds an Aeva drive on this Windows PC. Double-click to run.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup-drive.ps1" %*
pause
