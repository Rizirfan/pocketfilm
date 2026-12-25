#!/data/data/com.termux/files/usr/bin/bash
# PocketFilm — Termux launcher with wake-lock & persistent status notification.
# Note: Android OEM battery managers may still pause background processes.
# Disable battery optimization for Termux in Android Settings for best reliability.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_DIR"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

# Auto-detect Android shared movie folder ("All files/pockednode/movies") if not set.
if [ -z "${POCKETFILM_MEDIA_DIRS:-}" ]; then
  if [ -d "$HOME/storage/shared/pockednode/movies" ]; then
    export POCKETFILM_MEDIA_DIRS="$HOME/storage/shared/pockednode/movies"
  elif [ -d "/storage/emulated/0/pockednode/movies" ]; then
    export POCKETFILM_MEDIA_DIRS="/storage/emulated/0/pockednode/movies"
  fi
fi

BIN="$PROJECT_DIR/target/release/pocketfilm"
if [ ! -x "$BIN" ]; then
  echo "[PocketFilm] Release binary not found. Building..."
  cargo build --release
fi

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi

if command -v termux-notification >/dev/null 2>&1; then
  termux-notification \
    --id pocketfilm-server \
    --title "PocketFilm Running" \
    --content "Listening on port ${POCKETFILM_PORT:-8080}" \
    --ongoing || true
fi

cleanup() {
  if command -v termux-notification-remove >/dev/null 2>&1; then
    termux-notification-remove pocketfilm-server || true
  fi
  if command -v termux-wake-unlock >/dev/null 2>&1; then
    termux-wake-unlock || true
  fi
}
trap cleanup EXIT INT TERM

echo "[PocketFilm] Starting server..."
exec "$BIN"
