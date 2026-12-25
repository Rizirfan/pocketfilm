use crate::config::Config;
use crate::database::Database;
use crate::error::AppResult;
use crate::media::probe::probe_file;
use crate::media::{is_supported_video_extension, mime_type_for_extension};
use rusqlite::{params, Connection};
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::{Instant, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize)]
pub struct ScanReport {
    pub scanned_files: usize,
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
    pub removed: usize,
    pub errors: usize,
    pub duration_ms: u64,
}

fn walk_dir_recursive(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            // Skip hidden folders and HLS cache folders.
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if name.starts_with('.') || name.eq_ignore_ascii_case("hls") {
                    continue;
                }
            }
            walk_dir_recursive(&path, out);
        } else if path.is_file() {
            if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                if is_supported_video_extension(ext) {
                    out.push(path);
                }
            }
        }
    }
}

/// Parses clean title and release year from filenames like `Inception.2010.1080p.BluRay.mp4`.
pub fn parse_title_and_year(filename_stem: &str) -> (String, Option<i32>) {
    let cleaned = filename_stem
        .replace(['.', '_'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");

    let mut year: Option<i32> = None;
    let mut title_parts = Vec::new();
    let tokens: Vec<&str> = cleaned.split_whitespace().collect();

    for (i, token) in tokens.iter().enumerate() {
        let stripped = token.trim_matches(|c: char| !c.is_ascii_alphanumeric());
        if i > 0 && stripped.len() == 4 {
            if let Ok(y) = stripped.parse::<i32>() {
                if (1900..=2100).contains(&y) {
                    year = Some(y);
                    break;
                }
            }
        }
        let upper = stripped.to_ascii_uppercase();
        if i > 0
            && matches!(
                upper.as_str(),
                "2160P" | "1080P" | "720P" | "480P" | "4K" | "UHD" | "HDR" | "HDR10" | "BLURAY"
                    | "WEBRIP" | "WEB" | "X264" | "X265" | "HEVC" | "H264" | "H265" | "AV1"
            )
        {
            break;
        }
        title_parts.push(*token);
    }

    let title = if title_parts.is_empty() {
        cleaned
    } else {
        title_parts.join(" ")
    };

    (title, year)
}

fn find_sidecar_image(video_path: &Path, suffixes: &[&str]) -> Option<String> {
    let parent = video_path.parent()?;
    let stem = video_path.file_stem()?.to_str()?;
    for suffix in suffixes {
        for ext in ["jpg", "jpeg", "png", "webp"] {
            let exact = parent.join(format!("{}-{}.{}", stem, suffix, ext));
            if exact.is_file() {
                return Some(exact.to_string_lossy().to_string());
            }
            let generic = parent.join(format!("{}.{}", suffix, ext));
            if generic.is_file() {
                return Some(generic.to_string_lossy().to_string());
            }
        }
    }
    // Check `<stem>.jpg` etc. as poster fallback.
    if suffixes.contains(&"poster") {
        for ext in ["jpg", "jpeg", "png", "webp"] {
            let exact = parent.join(format!("{}.{}", stem, ext));
            if exact.is_file() {
                return Some(exact.to_string_lossy().to_string());
            }
        }
    }
    None
}

fn find_external_subtitles(video_path: &Path) -> Vec<(String, String, String, String)> {
    let mut found = Vec::new();
    let (Some(parent), Some(stem)) = (video_path.parent(), video_path.file_stem().and_then(|s| s.to_str())) else {
        return found;
    };
    let Ok(entries) = std::fs::read_dir(parent) else {
        return found;
    };
    let prefix = format!("{}.", stem.to_ascii_lowercase());
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let Some(ext) = p.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        let ext_lc = ext.to_ascii_lowercase();
        if ext_lc != "srt" && ext_lc != "vtt" {
            continue;
        }
        let Some(file_stem) = p.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let f_lc = file_stem.to_ascii_lowercase();
        let lang = if f_lc == stem.to_ascii_lowercase() {
            "und".to_string()
        } else if f_lc.starts_with(&prefix) {
            let rest = &file_stem[stem.len() + 1..];
            rest.split('.')
                .next()
                .unwrap_or("und")
                .chars()
                .take(12)
                .collect()
        } else {
            continue;
        };
        let label = if lang == "und" {
            format!("External ({})", ext_lc.to_ascii_uppercase())
        } else {
            format!("{} ({})", lang.to_ascii_uppercase(), ext_lc.to_ascii_uppercase())
        };
        found.push((p.to_string_lossy().to_string(), ext_lc, lang, label));
    }
    found
}

fn upsert_default_genre(conn: &Connection, movie_id: &str, name: &str) {
    let slug = name.to_ascii_lowercase().replace(' ', "-");
    let _ = conn.execute(
        "INSERT OR IGNORE INTO genres (name, slug) VALUES (?1, ?2)",
        params![name, slug],
    );
    if let Ok(genre_id) = conn.query_row(
        "SELECT id FROM genres WHERE slug = ?1",
        params![slug],
        |r| r.get::<_, i64>(0),
    ) {
        let _ = conn.execute(
            "INSERT OR IGNORE INTO movie_genres (movie_id, genre_id) VALUES (?1, ?2)",
            params![movie_id, genre_id],
        );
    }
}

pub async fn scan_libraries(
    config: &Config,
    db: &Database,
    ffprobe_available: bool,
) -> AppResult<ScanReport> {
    let started = Instant::now();
    let media_dirs = config.media_dirs.clone();
    let ffprobe_bin = config.ffprobe_bin.clone();
    let hls_dir = config.hls_dir();

    // Collect candidate video files off the async runtime.
    let files = tokio::task::spawn_blocking(move || {
        let mut all = Vec::new();
        for dir in &media_dirs {
            walk_dir_recursive(dir, &mut all);
        }
        all.sort();
        all
    })
    .await
    .map_err(crate::error::AppError::internal)?;

    let mut seen_paths = HashSet::new();
    let mut added = 0usize;
    let mut updated = 0usize;
    let mut unchanged = 0usize;
    let mut errors = 0usize;

    for path in &files {
        let canonical = match path.canonicalize() {
            Ok(c) => c,
            Err(_) => {
                errors += 1;
                continue;
            }
        };
        let path_str = canonical.to_string_lossy().to_string();
        seen_paths.insert(path_str.clone());

        let meta = match std::fs::metadata(&canonical) {
            Ok(m) => m,
            Err(_) => {
                errors += 1;
                continue;
            }
        };
        let file_size = meta.len() as i64;
        let file_mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);

        let path_lookup = path_str.clone();
        let existing: Option<(String, i64, i64)> = db
            .call(move |conn| {
                let res = conn.query_row(
                    "SELECT id, file_size, file_mtime FROM movies WHERE file_path = ?1",
                    params![path_lookup],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                );
                match res {
                    Ok(v) => Ok(Some(v)),
                    Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
                    Err(e) => Err(e.into()),
                }
            })
            .await?;

        if let Some((ref movie_id, old_size, old_mtime)) = existing {
            if old_size == file_size && old_mtime == file_mtime {
                // Ensure availability flag is restored if a file reappeared.
                let mid = movie_id.clone();
                let hls_exists = hls_dir.join(movie_id).join("master.m3u8").is_file();
                let _ = db
                    .call(move |conn| {
                        conn.execute(
                            "UPDATE movies SET is_available = 1, hls_ready = ?2 WHERE id = ?1",
                            params![mid, if hls_exists { 1 } else { 0 }],
                        )?;
                        Ok(())
                    })
                    .await;
                unchanged += 1;
                continue;
            }
        }

        let probe_path = canonical.clone();
        let bin = ffprobe_bin.clone();
        let probe_res = if ffprobe_available {
            tokio::task::spawn_blocking(move || probe_file(&bin, &probe_path))
                .await
                .unwrap_or_else(|e| Err(e.to_string()))
        } else {
            Err("ffprobe not available".to_string())
        };

        let stem = canonical
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled");
        let ext = canonical
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("mp4")
            .to_ascii_lowercase();
        let (parsed_title, parsed_year) = parse_title_and_year(stem);
        let mime_type = mime_type_for_extension(&ext).to_string();
        let poster_path = find_sidecar_image(&canonical, &["poster", "cover"]);
        let backdrop_path = find_sidecar_image(&canonical, &["backdrop", "fanart", "banner"]);
        let ext_subs = find_external_subtitles(&canonical);
        let now = chrono::Utc::now().timestamp();
        let is_new = existing.is_none();
        let movie_id = existing
            .map(|(id, _, _)| id)
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let hls_exists = hls_dir.join(&movie_id).join("master.m3u8").is_file();

        let (probe, probe_err) = match probe_res {
            Ok(p) => (Some(p), None),
            Err(err) => {
                if ffprobe_available {
                    errors += 1;
                    tracing::warn!("ffprobe failed for {}: {}", path_str, err);
                }
                (None, Some(err))
            }
        };

        let title = probe
            .as_ref()
            .and_then(|p| p.title_tag.clone())
            .unwrap_or(parsed_title);
        let sort_title = title.to_ascii_lowercase();
        let release_year = probe.as_ref().and_then(|p| p.year_tag).or(parsed_year);
        let container = probe
            .as_ref()
            .map(|p| p.container.clone())
            .filter(|c| !c.is_empty())
            .unwrap_or(ext);
        let duration_secs = probe.as_ref().map(|p| p.duration_secs).unwrap_or(0.0);
        let bitrate_bps = probe.as_ref().map(|p| p.bitrate_bps).unwrap_or(0);
        let video_codec = probe.as_ref().map(|p| p.video_codec.clone()).unwrap_or_default();
        let video_profile = probe.as_ref().map(|p| p.video_profile.clone()).unwrap_or_default();
        let width = probe.as_ref().map(|p| p.width).unwrap_or(0);
        let height = probe.as_ref().map(|p| p.height).unwrap_or(0);
        let fps = probe.as_ref().map(|p| p.fps).unwrap_or(0.0);
        let is_hdr10 = probe.as_ref().map(|p| p.is_hdr10).unwrap_or(false);
        let color_transfer = probe.as_ref().map(|p| p.color_transfer.clone()).unwrap_or_default();
        let primary_audio_codec = probe
            .as_ref()
            .map(|p| p.primary_audio_codec.clone())
            .unwrap_or_default();
        let primary_audio_channels = probe.as_ref().map(|p| p.primary_audio_channels).unwrap_or(0);

        let mid_db = movie_id.clone();
        db.call(move |conn| {
            let tx = conn.transaction()?;
            tx.execute(
                "INSERT INTO movies (
                    id, title, sort_title, release_year, duration_secs, container, mime_type,
                    file_path, file_size, file_mtime, video_codec, video_profile, width, height,
                    fps, bitrate_bps, is_hdr10, color_transfer, primary_audio_codec,
                    primary_audio_channels, poster_path, backdrop_path, is_available, hls_ready,
                    probe_error, added_at, updated_at
                ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                    ?8, ?9, ?10, ?11, ?12, ?13, ?14,
                    ?15, ?16, ?17, ?18, ?19,
                    ?20, ?21, ?22, 1, ?23,
                    ?24, ?25, ?25
                )
                ON CONFLICT(file_path) DO UPDATE SET
                    title = excluded.title,
                    sort_title = excluded.sort_title,
                    release_year = excluded.release_year,
                    duration_secs = excluded.duration_secs,
                    container = excluded.container,
                    mime_type = excluded.mime_type,
                    file_size = excluded.file_size,
                    file_mtime = excluded.file_mtime,
                    video_codec = excluded.video_codec,
                    video_profile = excluded.video_profile,
                    width = excluded.width,
                    height = excluded.height,
                    fps = excluded.fps,
                    bitrate_bps = excluded.bitrate_bps,
                    is_hdr10 = excluded.is_hdr10,
                    color_transfer = excluded.color_transfer,
                    primary_audio_codec = excluded.primary_audio_codec,
                    primary_audio_channels = excluded.primary_audio_channels,
                    poster_path = COALESCE(excluded.poster_path, movies.poster_path),
                    backdrop_path = COALESCE(excluded.backdrop_path, movies.backdrop_path),
                    is_available = 1,
                    hls_ready = excluded.hls_ready,
                    probe_error = excluded.probe_error,
                    updated_at = excluded.updated_at",
                params![
                    mid_db,
                    title,
                    sort_title,
                    release_year,
                    duration_secs,
                    container,
                    mime_type,
                    path_str,
                    file_size,
                    file_mtime,
                    video_codec,
                    video_profile,
                    width,
                    height,
                    fps,
                    bitrate_bps,
                    if is_hdr10 { 1 } else { 0 },
                    color_transfer,
                    primary_audio_codec,
                    primary_audio_channels,
                    poster_path,
                    backdrop_path,
                    if hls_exists { 1 } else { 0 },
                    probe_err,
                    now
                ],
            )?;

            tx.execute("DELETE FROM media_tracks WHERE movie_id = ?1", params![mid_db])?;
            tx.execute("DELETE FROM subtitles WHERE movie_id = ?1", params![mid_db])?;

            if let Some(p) = probe {
                for tr in p.tracks {
                    tx.execute(
                        "INSERT INTO media_tracks (
                            movie_id, stream_index, track_type, codec, profile, language, title,
                            channels, channel_layout, sample_rate, width, height, fps, bitrate_bps,
                            is_default, is_forced, is_hdr10
                        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
                        params![
                            mid_db,
                            tr.stream_index,
                            tr.track_type,
                            tr.codec,
                            tr.profile,
                            tr.language,
                            tr.title,
                            tr.channels,
                            tr.channel_layout,
                            tr.sample_rate,
                            tr.width,
                            tr.height,
                            tr.fps,
                            tr.bitrate_bps,
                            if tr.is_default { 1 } else { 0 },
                            if tr.is_forced { 1 } else { 0 },
                            if tr.is_hdr10 { 1 } else { 0 }
                        ],
                    )?;

                    if tr.track_type == "subtitle" {
                        let sub_id = format!("emb-{}", tr.stream_index);
                        let label = if !tr.title.is_empty() {
                            tr.title.clone()
                        } else {
                            format!("{} ({})", tr.language.to_ascii_uppercase(), tr.codec.to_ascii_uppercase())
                        };
                        tx.execute(
                            "INSERT OR REPLACE INTO subtitles (id, movie_id, source, stream_index, format, language, label, file_path, is_default, is_forced)
                             VALUES (?1, ?2, 'embedded', ?3, ?4, ?5, ?6, NULL, ?7, ?8)",
                            params![
                                sub_id,
                                mid_db,
                                tr.stream_index,
                                tr.codec,
                                tr.language,
                                label,
                                if tr.is_default { 1 } else { 0 },
                                if tr.is_forced { 1 } else { 0 }
                            ],
                        )?;
                    }
                }
            }

            for (idx, (sub_path, fmt, lang, label)) in ext_subs.into_iter().enumerate() {
                let sub_id = format!("ext-{}", idx);
                tx.execute(
                    "INSERT OR REPLACE INTO subtitles (id, movie_id, source, stream_index, format, language, label, file_path, is_default, is_forced)
                     VALUES (?1, ?2, 'external', NULL, ?3, ?4, ?5, ?6, 0, 0)",
                    params![sub_id, mid_db, fmt, lang, label, sub_path],
                )?;
            }

            // Assign a clean default collection tag if none exists yet.
            let genre_count: i64 = tx.query_row(
                "SELECT COUNT(*) FROM movie_genres WHERE movie_id = ?1",
                params![mid_db],
                |r| r.get(0),
            )?;
            if genre_count == 0 {
                if height >= 2160 {
                    upsert_default_genre(&tx, &mid_db, "4K UHD");
                }
                upsert_default_genre(&tx, &mid_db, "Feature Films");
            }

            tx.commit()?;
            Ok(())
        })
        .await?;

        if is_new {
            added += 1;
        } else {
            updated += 1;
        }
    }

    // Mark removed files as unavailable (never delete user watch history or original records blindly).
    let seen_clone = seen_paths;
    let removed = db
        .call(move |conn| {
            let mut stmt = conn.prepare("SELECT id, file_path FROM movies WHERE is_available = 1")?;
            let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
            let mut missing = Vec::new();
            for row in rows {
                let (id, path) = row?;
                if !seen_clone.contains(&path) {
                    missing.push(id);
                }
            }
            let count = missing.len();
            for id in missing {
                conn.execute("UPDATE movies SET is_available = 0 WHERE id = ?1", params![id])?;
            }
            Ok(count)
        })
        .await?;

    Ok(ScanReport {
        scanned_files: files.len(),
        added,
        updated,
        unchanged,
        removed,
        errors,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}
