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

PORT="${POCKETFILM_PORT:-8080}"

detect_wifi_ip() {
  local ip=""

  # 1. Termux:API (most reliable on Android 10+ where netlink/ip may be restricted)
  if command -v termux-wifi-connectioninfo >/dev/null 2>&1; then
    ip="$(termux-wifi-connectioninfo 2>/dev/null | grep -oE '"ip"\s*:\s*"[0-9.]+"' | grep -oE '[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+' | head -n1 || true)"
    if [ "$ip" = "0.0.0.0" ] || [ "$ip" = "127.0.0.1" ]; then ip=""; fi
  fi

  # 2. ifconfig (check wlan0 first, then any private IPv4 interface)
  if [ -z "$ip" ] && command -v ifconfig >/dev/null 2>&1; then
    ip="$(ifconfig wlan0 2>/dev/null | grep -oE 'inet (addr:)?[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+' | grep -oE '[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+' | head -n1 || true)"
    if [ -z "$ip" ]; then
      ip="$(ifconfig 2>/dev/null | grep -oE 'inet (addr:)?[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+' | grep -oE '[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+' | grep -vE '^127\.|^0\.' | head -n1 || true)"
    fi
  fi

  # 3. iproute2 (when allowed)
  if [ -z "$ip" ] && command -v ip >/dev/null 2>&1; then
    ip="$(ip -4 addr show wlan0 2>/dev/null | awk '/inet / {print $2}' | cut -d/ -f1 | head -n1 || true)"
    if [ -z "$ip" ]; then
      ip="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -n1 || true)"
    fi
  fi

  # 4. Pure UDP socket fallback via python3 (works even when Android blocks netlink)
  if [ -z "$ip" ] && command -v python3 >/dev/null 2>&1; then
    ip="$(python3 -c "import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(('1.1.1.1', 80)); print(s.getsockname()[0]); s.close()" 2>/dev/null || true)"
    if [ "$ip" = "127.0.0.1" ]; then ip=""; fi
  fi

  echo "$ip"
}

detect_tailscale_ip() {
  local ts_ip=""
  if command -v tailscale >/dev/null 2>&1; then
    ts_ip="$(tailscale ip -4 2>/dev/null | head -n1 || true)"
  elif command -v ip >/dev/null 2>&1; then
    ts_ip="$(ip -4 addr show tailscale0 2>/dev/null | awk '/inet / {print $2}' | cut -d/ -f1 | head -n1 || true)"
  fi
  echo "$ts_ip"
}

WIFI_IP="$(detect_wifi_ip)"
TS_IP="$(detect_tailscale_ip)"

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi

if command -v termux-notification >/dev/null 2>&1; then
  NOTIF_CONTENT="Local: http://127.0.0.1:${PORT}"
  if [ -n "$WIFI_IP" ]; then
    NOTIF_CONTENT="Wi-Fi: http://${WIFI_IP}:${PORT}"
  fi
  termux-notification \
    --id pocketfilm-server \
    --title "PocketFilm Running" \
    --content "$NOTIF_CONTENT" \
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

echo ""
echo "========================================"
echo "  PocketFilm Server Ready"
echo "========================================"
echo "  This phone : http://127.0.0.1:${PORT}"
if [ -n "$WIFI_IP" ]; then
  WIFI_URL="http://${WIFI_IP}:${PORT}"
  echo "  Wi-Fi LAN  : ${WIFI_URL}"
fi
if [ -n "$TS_IP" ]; then
  echo "  Tailscale  : http://${TS_IP}:${PORT}"
fi
echo "  Media dir  : ${POCKETFILM_MEDIA_DIRS:-./storage/media}"
echo "========================================"

if [ -n "${WIFI_URL:-}" ]; then
  if command -v qrencode >/dev/null 2>&1; then
    echo ""
    echo "  Scan with another phone on the same Wi-Fi:"
    echo ""
    qrencode -t ANSIUTF8 -m 2 "$WIFI_URL" || qrencode -t UTF8 -m 2 "$WIFI_URL" || true
    echo ""
  else
    echo "  Tip: install libqrencode for a terminal QR code: pkg install -y libqrencode"
    echo ""
  fi
else
  echo "  Tip: connect to Wi-Fi, or install net-tools / python for LAN IP detection."
  echo ""
fi

echo "[PocketFilm] Starting server..."
exec "$BIN"
