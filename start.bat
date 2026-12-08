@echo off
title PDF2MD - PDF to AI-Ready Markdown
cd /d "%~dp0"

if not exist "node_modules" (
  echo Installing dependencies...
  call npm.cmd install
)

if not exist "dist\index.html" (
  echo Building frontend...
  call npm.cmd run build
)

echo Starting PDF2MD server at http://localhost:3000 ...
start "" "http://localhost:3000"
node server/index.js
pause

