#!/data/data/com.termux/files/usr/bin/bash
# Lightweight health watchdog for Termux. Restarts PocketFilm if /api/health stops responding.
set -euo pipefail

PORT="${POCKETFILM_PORT:-8080}"
URL="http://127.0.0.1:${PORT}/api/health"
PROJECT_DIR="${POCKETFILM_DIR:-$HOME/pocketfilm}"

if curl -fsS --max-time 5 "$URL" >/dev/null 2>&1; then
  exit 0
fi

echo "[$(date -Iseconds)] Health check failed; restarting PocketFilm..." >> "$PROJECT_DIR/storage/watchdog.log"
pkill -f "target/release/pocketfilm" || true
sleep 2
nohup "$PROJECT_DIR/scripts/termux_start.sh" >> "$PROJECT_DIR/storage/pocketfilm.log" 2>&1 &
