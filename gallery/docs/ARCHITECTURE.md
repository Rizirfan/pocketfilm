# PocketGallery Architecture

PocketGallery is a local-first, privacy-focused Android photo and video gallery designed with an Apple Photos–inspired visual language and adapted cleanly to native Android conventions.

## 1. Strict Layer Separation

| Layer | Location | Responsibilities |
|---|---|---|
| **React Native UI & Navigation** | `src/app/`, `src/components/`, `src/store/`, `src/theme/` | Branded animated launch screen (`LaunchSplashOverlay.tsx`), 4-tab floating navigation (`Library`, `Albums`, `Storage`, `Server`), top-level `Settings`, responsive grids, selection bar, full-screen local & remote viewers, 30-day `Trash`, `Largest Media`, Light/Dark/System themes |
| **Kotlin Expo Module** | `modules/pocketgallery-native/android/` | Android 13/14+ granular permission handling (`granted` / `limited` / `denied`), `MediaStore` scanner & `ContentObserver`, `StatFs` storage inspector, `ContentResolver` thumbnail generator, `ACTION_OPEN_DOCUMENT` photo/video picker, native share sheet, `MediaStore.createTrashRequest` / `createDeleteRequest`, Android Keystore vault, chunked transfers + SHA-256 verification, native image zoom & Media3 ExoPlayer video views, ZXing QR scanner, `ConnectivityManager` observer |
| **Rust Core (`cdylib` + `rlib`)** | `rust/src/` | WAL-mode SQLite index, incremental upserts & reconciliation, indexed search/sort/favorites/custom albums/trash expiration, storage breakdown queries, bounded LRU & thumbnail disk eviction, `tokio` + `reqwest` + `rustls` HTTPS client |
| **Optional PocketNode Sync** | `src/services/pocketnode.ts`, `src/services/pocketnodeHelpers.ts` | Password login + JWT `refresh_token` rotation, multi-API remote sync, remote Photos/Videos filtering, auth profile synchronization, Media3 streaming headers, explicit downloads & uploads |

---

## 2. Kotlin Native Module (`modules/pocketgallery-native/android/`)

| File | Purpose |
|---|---|
| `PocketGalleryModule.kt` | Main Expo module definition exposing async functions, activity result handlers (`DELETE_REQUEST_CODE`, `TRASH_REQUEST_CODE`, `PICK_MEDIA_REQUEST_CODE`), chunked HTTP uploaders, direct downloader, and native views |
| `MediaStoreScanner.kt` | Paginated `MediaStore.Images` & `MediaStore.Video` querying, album bucket aggregation, EXIF extraction, storage summary query, and `ContentObserver` notifications |
| `StorageInspector.kt` | `StatFs` volume inspection for internal storage and removable SD cards |
| `ThumbnailProvider.kt` | Native Android thumbnail decoding & bounded disk cache management |
| `SecureVault.kt` | Android Keystore (`AES-256-GCM`) encrypted storage for server configuration, access tokens, and refresh tokens |
| `RustBridge.kt` | JNI bindings loading `libpocketgallery_core.so` cleanly with safe fallback behavior |
| `PocketGalleryZoomImageView.kt` | Hardware-accelerated pinch-to-zoom and double-tap zoom image viewer |
| `PocketGalleryVideoView.kt` | Native Android Media3 (`ExoPlayer`) video playback supporting pause, seek, timeline status callbacks, and HTTP header injection |
| `PocketGalleryQrScannerView.kt` | CameraX + ZXing QR code scanner for pairing payloads |

---

## 3. Rust Core (`rust/src/`) & SQLite Schema

| Module | Purpose |
|---|---|
| `lib.rs` | JNI entry points (`ensureInitialized`, media upserts, reconciliation, search, favorites, custom albums, trash purge, storage stats, remote APIs) & Rust unit test suite |
| `database.rs` | SQLite WAL initialization, schema migrations, prepared-statement queries for media, albums, favorites, settings, server connections, and 30-day trash tracking |
| `indexing.rs` | Batch upserts and missing-record reconciliation without redundant full filesystem scans |
| `metadata.rs` | Media item and MIME/timestamp normalization |
| `search.rs` | Indexed search, filter, and sort builders |
| `cache.rs` | Bounded in-memory LRU cache (`Cache`) |
| `thumbnails.rs` | Bounded thumbnail disk trimming |
| `server_client.rs` | `reqwest` + `rustls` PocketNode HTTP/HTTPS client with certificate fingerprint pinning and resumable `.part` downloads |
| `errors.rs` | Typed `GalleryError` envelope serialization |

### SQLite Tables
- `media`: `id`, `content_uri`, `filename`, `media_type`, `mime_type`, `size_bytes`, `width`, `height`, `duration`, `date_added`, `date_modified`, `album_id`, `album_name`
- `albums`: `id`, `name`, `folder_uri`, `media_count`
- `album_media`: `album_id`, `media_id`
- `favorites`: `media_id`
- `trash`: `id`, `content_uri`, `filename`, `media_type`, `mime_type`, `size_bytes`, `duration`, `trashed_at`, `expires_at` (30-day TTL)
- `settings`: `key`, `value`
- `server_connections`: `id`, `server_name`, `endpoint`, `certificate_fingerprint`, `connection_metadata`

---

## 4. Build & APK Size Optimization (`plugins/withPocketGalleryBuildOptimizations.js`)

The Expo config plugin automatically configures reproducible release optimizations during `npx expo prebuild`:
- `reactNativeArchitectures=arm64-v8a` (ARM64-only native ABI)
- `android.enableMinifyInReleaseBuilds=true` (R8 code shrinking & obfuscation)
- `android.enableShrinkResourcesInReleaseBuilds=true` (unused resource removal)
- `android.enablePngCrunchInReleaseBuilds=true`
- `expo.useLegacyPackaging=true` (compressed `.so` libraries inside the APK)
- `android:usesCleartextTraffic="true"` (supports local HTTP LAN PocketNode servers alongside Tailscale/HTTPS)
- Rust `[profile.release]`: `opt-level = "z"`, `lto = "thin"`, `codegen-units = 1`, `panic = "abort"`, `strip = true`
- Custom ProGuard keep rules preserving `com.pocketgallery.nativebridge.**` JNI symbols
