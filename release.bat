@echo off
title ObsidianRBX 1-Click Release
cd /d "%~dp0"
node release.mjs %*
echo.
pause
