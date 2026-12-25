use crate::error::{AppError, AppResult};
use std::path::{Path, PathBuf};
use std::process::Command;

/// Converts SRT subtitle content to WebVTT in pure Rust (zero external process needed).
pub fn srt_to_webvtt(srt: &str) -> String {
    let normalized = srt.trim_start_matches('\u{feff}').replace("\r\n", "\n").replace('\r', "\n");
    let mut out = String::with_capacity(normalized.len() + 16);
    out.push_str("WEBVTT\n\n");

    for line in normalized.lines() {
        // SRT timestamp lines use comma milliseconds: 00:01:02,345 --> 00:01:05,678
        if line.contains("-->") {
            let mut replaced = String::with_capacity(line.len());
            for part in line.split("-->") {
                if !replaced.is_empty() {
                    replaced.push_str("-->");
                }
                replaced.push_str(&part.replace(',', "."));
            }
            out.push_str(&replaced);
        } else {
            out.push_str(line);
        }
        out.push('\n');
    }

    out
}

/// Extracts an embedded text subtitle stream into a cached `.vtt` file using FFmpeg.
pub fn extract_embedded_subtitle_vtt(
    ffmpeg_bin: &str,
    media_path: &Path,
    stream_index: i32,
    cache_dir: &Path,
    movie_id: &str,
    sub_id: &str,
) -> AppResult<PathBuf> {
    std::fs::create_dir_all(cache_dir)?;
    let safe_id: String = sub_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let safe_movie: String = movie_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();

    let out_path = cache_dir.join(format!("{}_{}.vtt", safe_movie, safe_id));
    if out_path.exists() {
        return Ok(out_path);
    }

    let status = Command::new(ffmpeg_bin)
        .args(["-v", "error", "-y", "-i"])
        .arg(media_path)
        .args(["-map", &format!("0:{}", stream_index), "-c:s", "webvtt"])
        .arg(&out_path)
        .status()
        .map_err(|e| AppError::internal(format!("ffmpeg subtitle extract failed: {}", e)))?;

    if !status.success() {
        let _ = std::fs::remove_file(&out_path);
        return Err(AppError::ServiceUnavailable(
            "Unable to extract embedded subtitle track (it may be image-based).".to_string(),
        ));
    }

    Ok(out_path)
}
