#!/data/data/com.termux/files/usr/bin/bash
# PocketFilm — Termux dependency setup script.
set -euo pipefail

echo "[PocketFilm] Updating Termux packages..."
pkg update -y && pkg upgrade -y

echo "[PocketFilm] Installing Rust, FFmpeg, and utilities..."
pkg install -y rust clang pkg-config openssl ffmpeg curl termux-api libqrencode

echo "[PocketFilm] Requesting shared storage access..."
termux-setup-storage || true

echo "[PocketFilm] Creating default directories..."
mkdir -p ./storage/media ./storage/hls ./storage/cache/subtitles ./storage/cache/posters

if [ ! -f .env ] && [ -f .env.termux ]; then
  cp .env.termux .env
  echo "[PocketFilm] Created .env from .env.termux (media dir: /storage/emulated/0/pockednode/movies)"
fi

echo "[PocketFilm] Building release binary (optimized for low RAM)..."
cargo build --release

echo "[PocketFilm] Setup complete!"
echo "Copy .env.example to .env, adjust POCKETFILM_MEDIA_DIRS, then run ./scripts/termux_start.sh"
