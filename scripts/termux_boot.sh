#!/data/data/com.termux/files/usr/bin/bash
# Place a copy or symlink in ~/.termux/boot/pocketfilm.sh (requires Termux:Boot app).
set -euo pipefail

PROJECT_DIR="${POCKETFILM_DIR:-$HOME/pocketfilm}"
mkdir -p "$PROJECT_DIR/storage"
if [ -x "$PROJECT_DIR/scripts/termux_start.sh" ]; then
  nohup "$PROJECT_DIR/scripts/termux_start.sh" >> "$PROJECT_DIR/storage/pocketfilm.log" 2>&1 &
fi
