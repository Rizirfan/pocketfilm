use crate::errors::CoreResult;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

pub fn thumbnail_cache_key(content_uri: &str, size_px: u32) -> String {
    let mut hasher = Sha256::new();
    hasher.update(content_uri.as_bytes());
    hasher.update(b"|");
    hasher.update(size_px.to_string().as_bytes());
    hex::encode(hasher.finalize())
}

pub fn thumbnail_path(cache_dir: &Path, content_uri: &str, size_px: u32) -> PathBuf {
    cache_dir.join(format!("{}.jpg", thumbnail_cache_key(content_uri, size_px)))
}

/// Enforces a bounded disk cache by deleting oldest-modified thumbnails down to 75% of `max_bytes`.
pub fn trim_thumbnail_cache(cache_dir: &Path, max_bytes: u64) -> CoreResult<u64> {
    if !cache_dir.exists() {
        return Ok(0);
    }

    let mut entries: Vec<(PathBuf, u64, u128)> = Vec::new();
    let mut total_bytes: u64 = 0;

    for entry in fs::read_dir(cache_dir)? {
        let entry = entry?;
        let meta = entry.metadata()?;
        if !meta.is_file() {
            continue;
        }
        let len = meta.len();
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        total_bytes += len;
        entries.push((entry.path(), len, mtime));
    }

    if total_bytes <= max_bytes {
        return Ok(total_bytes);
    }

    entries.sort_by_key(|(_, _, mtime)| *mtime);
    let target = (max_bytes * 3) / 4;
    for (path, len, _) in entries {
        if total_bytes <= target {
            break;
        }
        if fs::remove_file(path).is_ok() {
            total_bytes = total_bytes.saturating_sub(len);
        }
    }

    Ok(total_bytes)
}
