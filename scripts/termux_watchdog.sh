#!/data/data/com.termux/files/usr/bin/bash
# Lightweight health watchdog for Termux. Restarts PocketFilm if /api/health stops responding.
set -euo pipefail

PORT="${POCKETFILM_PORT:-8080}"
URL="http://127.0.0.1:${PORT}/api/health"
PROJECT_DIR="${POCKETFILM_DIR:-$HOME/pocketfilm}"

if curl -fsS --max-time 5 "$URL" >/dev/null 2>&1; then
  exit 0
fi

mkdir -p "$PROJECT_DIR/storage"
echo "[$(date -Iseconds)] Health check failed; restarting PocketFilm..." >> "$PROJECT_DIR/storage/watchdog.log"
pkill -f "target/release/pocketfilm" || true
# Wait for the old process to actually release the port before starting a
# new one, otherwise the new instance exits immediately with "address in use".
for _ in $(seq 1 10); do
  pgrep -f "target/release/pocketfilm" >/dev/null 2>&1 || break
  sleep 1
done
nohup "$PROJECT_DIR/scripts/termux_start.sh" >> "$PROJECT_DIR/storage/pocketfilm.log" 2>&1 &
