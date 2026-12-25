pub mod compatibility;
pub mod probe;
pub mod scanner;
pub mod subtitles;

use crate::error::{AppError, AppResult};
use std::path::{Component, Path, PathBuf};

/// Resolves `candidate` and verifies that it resides strictly inside one of `allowed_roots`.
/// Protects against path traversal (`..`), symlink escapes, and arbitrary file disclosure.
pub fn ensure_path_within_roots(candidate: &Path, allowed_roots: &[PathBuf]) -> AppResult<PathBuf> {
    if candidate
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(AppError::Forbidden("Invalid path traversal attempt.".to_string()));
    }

    let canon = candidate
        .canonicalize()
        .map_err(|_| AppError::NotFound("Media file not found.".to_string()))?;

    for root in allowed_roots {
        if let Ok(canon_root) = root.canonicalize() {
            if canon.starts_with(&canon_root) {
                return Ok(canon);
            }
        }
    }

    Err(AppError::Forbidden("Access to requested path is forbidden.".to_string()))
}

pub fn mime_type_for_extension(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        "avi" => "video/x-msvideo",
        "ts" | "m2ts" => "video/mp2t",
        "ogv" => "video/ogg",
        "m3u8" => "application/vnd.apple.mpegurl",
        "vtt" => "text/vtt; charset=utf-8",
        "srt" => "application/x-subrip; charset=utf-8",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        _ => "application/octet-stream",
    }
}

pub fn is_supported_video_extension(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "mp4" | "m4v" | "mkv" | "mov" | "webm" | "avi" | "ts" | "m2ts" | "ogv"
    )
}
