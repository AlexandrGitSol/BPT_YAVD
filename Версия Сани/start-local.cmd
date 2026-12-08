@echo off
cd /d "%~dp0"
set "BPT_STORAGE=sqlite"
set "BPT_DATA_DIR=./data/local-party/"
set "BPT_HOST=127.0.0.1"
set "PORT=31844"
node server.mjs
pause
