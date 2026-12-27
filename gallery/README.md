<p align="center">
  <img src="./assets/icon.png" width="96" height="96" alt="PocketGallery Logo" />
</p>

<h1 align="center">PocketGallery</h1>

<p align="center">
  <strong>Lightweight, local-first Android photo & video gallery inspired by Apple Photos, with native PocketNode server sync.</strong>
</p>

<p align="center">
  <a href="https://github.com/Rizirfan/pocketserver/releases/tag/pocketgallery-v1.0.0"><img src="https://img.shields.io/badge/Release-pocketgallery--v1.0.0-007AFF?style=for-the-badge&logo=android&logoColor=white" alt="Release v1.0.0" /></a>
  <a href="https://github.com/Rizirfan/pocketserver/releases/download/pocketgallery-v1.0.0/pocketgallery-v1.0.0-arm64.apk"><img src="https://img.shields.io/badge/Download%20APK-16.51%20MB%20(ARM64)-1E8E3E?style=for-the-badge&logo=android&logoColor=white" alt="Download APK" /></a>
  <a href="https://github.com/Rizirfan/pocketserver/tree/pocketgallery"><img src="https://img.shields.io/badge/Branch-pocketgallery-171719?style=for-the-badge&logo=github&logoColor=white" alt="Branch pocketgallery" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Expo-SDK%2058-000020?style=flat-square&logo=expo&logoColor=white" alt="Expo SDK 58" />
  <img src="https://img.shields.io/badge/React%20Native-0.88.2-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React Native 0.88.2" />
  <img src="https://img.shields.io/badge/Kotlin-Expo%20Module-7F52FF?style=flat-square&logo=kotlin&logoColor=white" alt="Kotlin" />
  <img src="https://img.shields.io/badge/Rust-SQLite%20Core-DEA584?style=flat-square&logo=rust&logoColor=black" alt="Rust Core" />
  <img src="https://img.shields.io/badge/Media3-ExoPlayer-111111?style=flat-square" alt="Media3 ExoPlayer" />
</p>

---

## Overview

**PocketGallery** is the gallery companion application in the [PocketNode (`pocketserver`)](https://github.com/Rizirfan/pocketserver) ecosystem. It works **100% offline** as a fast, privacy-focused Android photo and video gallery backed by `MediaStore`, `StatFs`, Kotlin native views, and an embedded Rust + WAL SQLite indexing core — while seamlessly connecting over HTTP LAN or HTTPS / Tailscale to your personal **PocketNode** home server when you want remote browsing, streaming, downloads, or manual uploads.

---

## Key Features

### 1. Library
- **Chronological Grid**: Grouping by **Years**, **Months**, or **All Photos** in a responsive 3-column (4-column on tablets) layout.
- **Category Filters & Sorting**: Filter by **All**, **Photos**, **Videos**, and **Favorites**; sort by Newest, Oldest, Largest, or Name; instant filename/album search.
- **Interactions**: Long-press multi-selection, native Android share sheet, favorite toggling, 30-day Trash (`MediaStore.createTrashRequest`), and explicit upload to PocketNode.

### 2. Albums & 30-Day Trash
- **Real Device Folders**: Reads actual Android MediaStore buckets (Camera, Screenshots, Downloads, WhatsApp Media, and custom device folders) without fabricating albums.
- **Collections & Media Types**: Smart **Favorites**, **Recently Added**, **Photos**, **Videos**, plus user-created **My Albums**.
- **30-Day Auto-Expiring Trash**: Soft-deletes items to Trash (`trash` SQLite table + Android MediaStore trash API on Android 11+), restores on demand, and purges expired entries automatically after 30 days.

### 3. Storage Dashboard
- **Real Hardware Measurements vs Media Estimates**: Uses Android `StatFs` for total, used, and free internal / external SD card capacities alongside `MediaStore`-derived Photo and Video storage estimates.
- **Largest Media Browser**: Compact navigation row opening a dedicated [Largest Media](src/app/largest-media.tsx) page.

### 4. PocketNode Home Server Integration
- **Offline-First & Optional**: Works completely offline with zero mandatory accounts or background polling.
- **Simple Pairing**: Connect via **HTTP LAN / HTTPS / Tailscale** (`Server Name`, `Address`, `Username`, `Password` with show/hide toggle) or **QR Code Pairing**.
- **Minimal Dropdown Header**: Keeps remote **Photos** and **Videos** front-and-center in a ~`56dp` server bar with live **`● Connected` / `Syncing` / `Offline` / `Error`** status pill; tap to expand user profile (`@username` + role badge), storage usage bar, `Sync Now`, uploads, and `Disconnect`.
- **Category Browsing & Native Media3 Streaming**: Filter remote media by **All**, **Photos**, and **Videos**, stream remote videos via native Android Media3 `ExoPlayer` with Bearer auth headers, and download originals with SHA-256 verification.
- **Dual Upload Workflows**: Upload directly **From PocketGallery** (in-app multi-select modal with All / Photos / Videos tabs) or **From Device Gallery** (Android system `ACTION_OPEN_DOCUMENT` multi-picker for photos and videos) with chunked transfers and SHA-256 verification.

### 5. Apple Photos–Inspired Android UI
- **Branded Opening & Loading Experience**: Animated launch screen (`LaunchSplashOverlay`) featuring the PocketGallery prism/aperture logo badge, wordmark, smooth progress indicator, and branded Library loading state that fades seamlessly into your photos.
- **Floating Icon-Only Pill Navigation**: Animated spring pill tab bar (`Library`, `Albums`, `Storage`, `Server`) with crisp active highlights and Android predictive back navigation.
- **Themes**: Light (`#F5F5F7`), Dark (`#171719`), and System Default themes with accessible >=48dp touch targets.
- **Full-Screen Viewers**: Native hardware pinch-to-zoom (`PocketGalleryZoomImageView`), double-tap zoom, swipe navigation, EXIF metadata inspector, and native Android Media3 playback (`PocketGalleryVideoView`).

---

## Architecture

```mermaid
flowchart LR
  UI["React Native + Expo Router<br/>(src/app, src/components, src/store)"] --> Bridge["Kotlin Expo Native Module<br/>(modules/pocketgallery-native)"]
  Bridge --> Android["Android APIs<br/>MediaStore · StatFs · Keystore · Media3 · Picker"]
  Bridge --> Rust["Rust Core (libpocketgallery_core.so)<br/>SQLite WAL · Indexing · Search · LRU Cache · HTTP/HTTPS"]
  UI --> PocketNode["Optional PocketNode Server<br/>HTTP LAN / HTTPS / Tailscale"]
  Bridge -.-> PocketNode
```

- Detailed layer breakdown: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- PocketNode protocol & endpoint mapping: [`docs/POCKETNODE_API.md`](docs/POCKETNODE_API.md)
- Setup & release build guide: [`docs/SETUP.md`](docs/SETUP.md)
- Verification & test results: [`docs/TESTING.md`](docs/TESTING.md)

---

## Repository Structure

```text
pocketgallery/
├── assets/                          # Adaptive icons & splash generated from brand logo
├── docs/                            # Architecture, Setup, Testing, and PocketNode API docs
├── logo/                            # Brand mark source & logo guidelines
├── modules/pocketgallery-native/    # Kotlin Expo module + prebuilt ARM64 libpocketgallery_core.so
├── plugins/                         # Expo config plugin (ARM64, R8, shrinking, HTTP LAN toggle)
├── rust/src/                        # Modular Rust core (SQLite, indexing, cache, server_client)
├── src/
│   ├── app/                         # Expo Router screens ((tabs), viewer, remote-viewer, settings, trash)
│   ├── components/                  # Reusable UI components & SVG icons
│   ├── native/                      # Typed TypeScript wrapper over PocketGalleryNative
│   ├── services/                    # PocketNode client, auth profile, & URL/media mappers
│   ├── store/                       # GalleryProvider state & thumbnail queue
│   ├── theme/                       # Light/Dark tokens & ThemeProvider
│   └── utils/                       # Date, byte, and duration formatters
├── tests/                           # Node unit tests (tests/pocketgallery.test.mjs)
├── app.json                         # Expo manifest (com.pocketgallery.app)
└── package.json                     # App dependencies & scripts
```

---

## Quick Start

```bash
# 1. Install JavaScript dependencies
npm install

# 2. Verify TypeScript & JS unit tests
npm run typecheck
npm test

# 3. Verify Rust core unit tests
cd rust && cargo test && cd ..

# 4. Prebuild native Android project & build ARM64 release APK
npx expo prebuild --platform android --no-install
cd android
./gradlew assembleRelease --no-daemon
```

Release APK output: `android/app/build/outputs/apk/release/app-release.apk` (**16.51 MB**, `arm64-v8a`).

Install onto a USB-connected Android phone:

```bash
adb install -r android/app/build/outputs/apk/release/app-release.apk
```
