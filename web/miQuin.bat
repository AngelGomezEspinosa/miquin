@echo off
title miQuin
rem Dependencies (node_modules) live in the project root, one level up.
cd /d "%~dp0.."
if not exist node_modules (
  echo Instalando dependencias...
  call npm install
)
node --no-warnings web\server.js
pause
