# PocketFilm

A lightweight, self-hosted, installable OTT-style media streaming web application built with **Rust** (`axum`, `tokio`, `rusqlite`, `tower`, `tracing`) and a pure **HTML5 / CSS3 / Vanilla JS** Progressive Web App frontend — engineered for **Android Termux**, LAN streaming, and optional **Tailscale** HTTPS remote access.

## Key Features

- **Direct Play-First Media Engine**
  1. **Direct Play** — streams the original file unchanged via HTTP Range (`206 Partial Content`) with bounded async chunk reads (never loads full movies into RAM).
  2. **Direct Stream / Remux** — container-only remuxing (e.g., MKV/MOV → fragmented MP4 with `-c copy`) when codecs are client-compatible.
  3. **Selective Transcoding** — only when client hardware/browser cannot decode the original stream, with immediate FFmpeg termination on disconnect.
- **Optional Adaptive HLS** — pre-generate multi-bitrate ladders (`360p`–`4K`) in `storage/hls/` without modifying or overwriting original files.
- **Subtitle & Track Management** — inspects embedded and sidecar `.srt`/`.vtt` subtitles, converts SRT to WebVTT in pure Rust on the fly, caches extracted embedded subtitles.
- **Minimal List PWA Interface** — a plain alphabetical list of movie titles (with year, duration, quality, and watch-progress where available) plus search and scan. Clicking a title opens the default browser player (`<video controls>` — native play/seek/volume/fullscreen), with plain audio-track, subtitle, quality, and speed selectors under the video defaulting to your last playback / Settings preferences (preferred audio & subtitle languages, subtitles on/off, preferred quality, speed). Playback is stream-only — no download button or link is offered.
- **Security by Design** — Argon2id password hashing, SHA-256 hashed session tokens in `HttpOnly; SameSite=Lax` cookies, admin/user RBAC, auth rate limiting, canonical path-traversal protection, no directory listing, and zero filesystem path exposure in API responses.
- **Android Termux Reliability** — wake-lock integration, persistent status notification, `Termux:Boot` auto-start template, health watchdog, `/api/health` endpoint with memory RSS, thermal, and storage checks, plus graceful shutdown.

## Project Layout

```
pocketfilm/
├── Cargo.toml
├── .env.example
├── migrations/001_init.sql
├── scripts/
│   ├── termux_setup.sh
│   ├── termux_start.sh
│   ├── termux_boot.sh
│   └── termux_watchdog.sh
├── src/
│   ├── main.rs / lib.rs / config.rs / error.rs / server.rs
│   ├── auth/        (Argon2id, sessions, rate limiter)
│   ├── users/       (RBAC, preferences)
│   ├── database/    (SQLite WAL wrapper & models)
│   ├── media/       (ffprobe, compatibility engine, scanner, subtitles)
│   ├── library/     (indexed queries, progress, history)
│   ├── streaming/   (RFC 9110 Range parser, chunked Direct Play)
│   ├── transcoding/ (fMP4 remux/transcode, optional HLS generator)
│   ├── performance/ (atomic metrics & stream guards)
│   ├── monitoring/  (health, RSS, thermal, disk checks)
│   └── routes/      (REST API & static PWA serving)
├── web/             (index.html, player.html, offline.html, style.css, app.js, player.js, manifest.webmanifest, sw.js, icons/)
└── tests/core_tests.rs
```

## Quick Start (Android Termux)

```bash
chmod +x scripts/*.sh
./scripts/termux_setup.sh
cp .env.example .env
# Edit .env to point POCKETFILM_MEDIA_DIRS at your movie folders
./scripts/termux_start.sh
```

Open `http://<phone-ip>:8080` on your LAN, or expose over HTTPS with **Tailscale Serve** for full remote PWA installation:

```bash
tailscale serve https / http://127.0.0.1:8080
```

Set `POCKETFILM_COOKIE_SECURE=true` in `.env` when running behind HTTPS.

## Local Development & Tests

```bash
cargo test
cargo build --release
```

## Environment Variables

See [`.env.example`](.env.example) for all configuration options including `POCKETFILM_HOST`, `POCKETFILM_PORT`, `POCKETFILM_MEDIA_DIRS`, `POCKETFILM_STREAM_CHUNK_KB`, `POCKETFILM_MAX_CONCURRENT_TRANSCODES`, and `POCKETFILM_COOKIE_SECURE`.

## Android Background Reliability Notes

Termux wake locks (`termux-wake-lock`) and persistent notifications help reduce process suspension, **but do not guarantee uninterrupted execution** on all Android devices. For best uptime:
1. Disable battery optimization for **Termux** and **Termux:API** in Android Settings.
2. Lock Termux in the recent-apps switcher on OEM skins (MIUI, One UI, ColorOS, etc.).
3. Optionally install **Termux:Boot** and copy `scripts/termux_boot.sh` to `~/.termux/boot/pocketfilm.sh`.
4. Periodically run `scripts/termux_watchdog.sh` via `cron` or Termux scheduler to auto-restart if `/api/health` fails.

## License

MIT
