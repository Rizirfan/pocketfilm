# PocketFilm — Termux Build & Run Guide

Complete step-by-step guide to build, configure, run, and maintain **PocketFilm** on an Android phone using **Termux**.

> **Important:** Install Termux and Termux:API from **F-Droid** or GitHub Releases (do **not** use the outdated Google Play Store version).

---

## 1. Prerequisites

On your Android phone, install:
1. **Termux** (F-Droid)
2. **Termux:API** (F-Droid) — optional, enables wake-lock and persistent server notification
3. **Termux:Boot** (F-Droid) — optional, auto-starts PocketFilm after device reboot
4. **Tailscale** (optional) — recommended for secure remote HTTPS access and full PWA installation

---

## 2. Prepare Termux & Install Dependencies

Open Termux and run:

```bash
pkg update -y && pkg upgrade -y
pkg install -y git rust clang pkg-config openssl ffmpeg curl termux-api
```

Grant Termux access to Android shared storage (tap **Allow** on the permission popup):

```bash
termux-setup-storage
```

Verify your movie folder (`All files/pockednode/movies`) is visible:

```bash
ls -la ~/storage/shared/pockednode/movies
```

---

## 3. Clone PocketFilm

```bash
cd ~
git clone https://github.com/Rizirfan/pocketfilm.git
cd ~/pocketfilm
chmod +x scripts/*.sh
```

---

## 4. Configure Environment (`.env`)

Copy the pre-configured Android template:

```bash
cp .env.termux .env
```

Open `.env` if you want to customize anything:

```bash
nano .env
```

Key settings in `.env.termux`:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `POCKETFILM_HOST` | `0.0.0.0` | Listen on all interfaces (LAN & Tailscale) |
| `POCKETFILM_PORT` | `8080` | HTTP server port |
| `POCKETFILM_MEDIA_DIRS` | `/storage/emulated/0/pockednode/movies` | Maps to **All files/pockednode/movies** |
| `POCKETFILM_SCAN_ON_STARTUP` | `true` | Automatically indexes movies on boot |
| `POCKETFILM_COOKIE_SECURE` | `false` | Set to `true` when serving over HTTPS (Tailscale Serve) |
| `POCKETFILM_STREAM_CHUNK_KB` | `128` | Bounded read chunk size to keep RAM low |
| `POCKETFILM_MAX_CONCURRENT_TRANSCODES` | `1` | Protects phone CPU/thermals |
| `POCKETFILM_ENABLE_TRANSCODE` | `true` | Fallback transcoding only when Direct Play/Remux cannot decode |

Save and exit `nano`: `Ctrl + O`, `Enter`, `Ctrl + X`.

---

## 5. Build the Release Binary

Compile PocketFilm with release optimizations (first build on a phone can take **5–15 minutes** depending on CPU/RAM):

```bash
cd ~/pocketfilm
cargo build --release
```

> **Tip (Low-RAM phones):** If the build is killed due to low memory, limit parallel compiler jobs:
> ```bash
> CARGO_BUILD_JOBS=2 cargo build --release
> ```

Or run the automated setup script (does steps 2, 4, and 5 together):

```bash
./scripts/termux_setup.sh
```

---

## 6. Start PocketFilm

```bash
cd ~/pocketfilm
./scripts/termux_start.sh
```

What this script does:
- Loads `.env` and auto-detects `~/storage/shared/pockednode/movies` or `/storage/emulated/0/pockednode/movies`.
- Acquires `termux-wake-lock` (if Termux:API is installed).
- Shows an ongoing status notification ("PocketFilm Running").
- Starts `./target/release/pocketfilm` with graceful cleanup on exit (`Ctrl + C`).

### Verify it is healthy

Open another Termux session and run:

```bash
curl http://127.0.0.1:8080/api/health
```

Expected response includes `"status": "healthy"`, `"database_ok": true`, `"ffmpeg_available": true`, and `"ffprobe_available": true`.

---

## 7. Open the App & Complete First-Time Setup

### Same Phone
Open Chrome / Edge and visit:
```
http://127.0.0.1:8080
```

### Other Devices on the Same Wi-Fi (LAN)
Find your phone's local IP address in Termux:
```bash
ip addr show wlan0 | grep "inet "
```
Then open `http://<phone-ip>:8080` from your laptop, TV browser, or tablet.

### First-Run Admin Setup
1. Create your admin username, display name, and password (minimum 8 characters).
2. Because `POCKETFILM_SCAN_ON_STARTUP=true`, your movies in `pockednode/movies` will already be indexing.
3. To re-scan manually anytime: **Settings → Scan Media Library**.

---

## 8. HTTPS & Remote Access with Tailscale (Recommended for PWA Install)

Browsers require **HTTPS** (or `localhost`) to install a Progressive Web App on remote devices.

1. Install **Tailscale** on your server phone and your viewing devices, and sign in to the same account.
2. Expose PocketFilm over HTTPS with Tailscale Serve:
   ```bash
   tailscale serve https / http://127.0.0.1:8080
   ```
3. In `.env`, enable secure cookies:
   ```env
   POCKETFILM_COOKIE_SECURE=true
   ```
4. Restart PocketFilm (`Ctrl + C`, then `./scripts/termux_start.sh`).
5. Open your Tailscale HTTPS URL (e.g., `https://<device-name>.<tailnet>.ts.net`) and tap **Install App** / **Add to Home Screen**.

---

## 9. Background Reliability & Auto-Start

Android battery managers can pause or kill background apps. Wake locks help **but do not guarantee uninterrupted uptime**.

### Disable Battery Optimization
1. **Android Settings → Apps → Termux → Battery → Unrestricted**
2. Repeat for **Termux:API** and **Tailscale** (if used).
3. Lock Termux in the Recent Apps switcher on OEM skins (MIUI/HyperOS, One UI, ColorOS, etc.).

### Auto-Start on Reboot (`Termux:Boot`)
```bash
mkdir -p ~/.termux/boot
cp ~/pocketfilm/scripts/termux_boot.sh ~/.termux/boot/pocketfilm.sh
chmod +x ~/.termux/boot/pocketfilm.sh
```
Open the **Termux:Boot** app once so Android registers the boot receiver.

### Auto-Restart Watchdog
Test manually:
```bash
~/pocketfilm/scripts/termux_watchdog.sh
```
To run every 5 minutes using `crond` (optional):
```bash
pkg install -y cronie
crontab -e
# Add:
*/5 * * * * $HOME/pocketfilm/scripts/termux_watchdog.sh
```

---

## 10. Updating PocketFilm Later

```bash
cd ~/pocketfilm
git pull origin main
cargo build --release
# Restart ./scripts/termux_start.sh
```

Your database (`./storage/pocketfilm.db`), watch history, users, and `.env` are ignored by Git and stay untouched.

---

## 11. Troubleshooting

| Issue | Fix |
| :--- | :--- |
| **`ls ~/storage/shared/pockednode/movies` fails** | Run `termux-setup-storage` and grant **All Files Access** to Termux in Android Settings → Apps → Termux → Permissions. |
| **Library shows 0 movies** | Check `POCKETFILM_MEDIA_DIRS` in `.env`, confirm files have supported extensions (`.mp4`, `.mkv`, `.mov`, `.webm`, `.m4v`, `.avi`, `.ts`, `.m2ts`), and click **Settings → Scan Media Library**. |
| **Port 8080 already in use** | Change `POCKETFILM_PORT=8081` in `.env` or stop the old process with `pkill -f target/release/pocketfilm`. |
| **Build killed (`Killed` / OOM)** | Run `CARGO_BUILD_JOBS=1 cargo build --release` and close heavy background apps. |
| **MKV/HEVC playback stutters** | Prefer H.264/AAC MP4 for zero-CPU Direct Play. If needed, open the movie details as admin and click **Generate Adaptive HLS** to pre-encode lightweight streams. |
| **Can't access from another device on Wi-Fi** | Ensure `POCKETFILM_HOST=0.0.0.0`, both devices are on the same network (no AP/guest isolation), or use Tailscale. |
| **PWA "Install" button missing** | Use `http://127.0.0.1:8080` on the same device or HTTPS (via Tailscale Serve) on remote devices. |
| **View live logs** | Check terminal output, or `tail -f ~/pocketfilm/storage/pocketfilm.log` when running via `termux_boot.sh`. |
