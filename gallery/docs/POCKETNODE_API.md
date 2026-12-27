# PocketNode Server Integration Guide

PocketGallery is built to work **100% offline** with no required server, while providing optional LAN HTTP and Tailscale HTTPS integration with servers in the **PocketNode (`pocketserver`)** ecosystem.

## 1. Supported PocketNode Server APIs

PocketGallery automatically detects and adapts across PocketNode server generations in priority order:

### A. PocketNode Embedded NAS / Agent & FastAPI (`v1/folders` & `v1/transfers`)
Primary API exposed by PocketNode Agent (`http://192.168.x.x:8443`) and PocketNode Python/FastAPI backend:

| Action | Method & Endpoint | Notes |
|---|---|---|
| Login | `POST /api/v1/auth/login` | Returns `{ access_token, refresh_token, user: { username, role, ... } }` |
| Refresh Token | `POST /api/v1/auth/refresh` | Rotates expired `access_token` cleanly using `refresh_token` in Android Keystore |
| Profile | `GET /api/v1/auth/me` | Synchronizes display name, `@username`, role (`User` / `Admin` / `Owner`), and storage quota |
| Storage | `GET /api/v1/admin/storage` | Admin server disk totals when authenticated with admin/owner role |
| Directory & Files | `GET /api/v1/folders?sort_by=updated_at&sort_order=desc` | Lists root folders and files, plus subfolder traversal (`&folder_id=...`) |
| Recent Files | `GET /api/v1/files/recent?mode=all` | Aggregates recent media items across the drive |
| Thumbnails / Stream | `GET /api/v1/files/{id}/download?inline=true` | Served with `Authorization: Bearer <token>` header |
| Original Download | `GET /api/v1/files/{id}/download?inline=false` | Streams to app Downloads with live SHA-256 verification |
| Chunked Upload | `POST /api/v1/transfers/upload/init` -> `PUT /api/v1/transfers/{id}/chunk?offset=...` -> `POST /api/v1/transfers/{id}/complete` | 1 MB chunk streaming from Android `ContentResolver` with zero large-file RAM spikes |

### B. PocketNode Rust Axum Drive (`/api/v1/drive/listing`, `/api/v1/files`, `/api/v1/uploads`)
Fallback routes supported automatically if `/api/v1/folders` returns `404`:
- `GET /api/v1/drive/listing`, `GET /api/v1/files`, `GET /api/v1/folders`
- `GET /api/v1/storage/usage`, `GET /api/v1/storage/status`
- `GET /api/v1/files/{id}/preview`, `GET /api/v1/files/{id}/download`
- `POST /api/v1/uploads` -> `PUT /api/v1/uploads/{id}/chunks/{idx}` -> `POST /api/v1/uploads/{id}/complete`

### C. PocketNode v1 Media & Classic LAN Server (`rust/src/server_client.rs` + `/api/photos/timeline`)
Fallback routes supported when Drive routes return `404`:
- `GET /api/v1/media`, `GET /api/v1/albums`, `GET /api/v1/storage`, `GET /api/v1/media/{id}/thumbnail`, `GET /api/v1/media/{id}/stream`, `GET /api/v1/media/{id}/download`
- `POST /api/auth/login` or `POST /api/login`, `GET /api/photos/timeline?kind=all`, `GET /api/photos/albums`, `GET /api/media`, `POST /api/media/upload?name=...` (with fixed-length `Content-Length`)

---

## 2. Pairing & Security Model

1. **Manual Login Modal**: Accepts **Server Name**, **Address** (automatically normalizes URLs such as `http://192.168.0.2:8443/login` -> `http://192.168.0.2:8443`), **Username**, and **Password** (with a Show/Hide eye toggle).
2. **QR Pairing**: Scans `pocketgallery://pair?endpoint=...&token=...&fp=...&name=...` or JSON pairing payloads via CameraX + ZXing.
3. **Hardware-Backed Storage**: Server endpoints, access tokens, and refresh tokens are encrypted at rest via `SecureVault.kt` (Android Keystore `AES-256-GCM`).
4. **No Background Uploads**: PocketGallery never uploads local photos or videos automatically; uploads happen strictly via explicit user selection in **Library**, **Viewer**, **Upload from PocketGallery**, or **Upload from Device Gallery**.
