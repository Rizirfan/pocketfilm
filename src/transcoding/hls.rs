use crate::database::models::HlsJob;
use crate::database::Database;
use crate::error::{AppError, AppResult};
use rusqlite::params;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::process::Command;

#[derive(Debug, Clone)]
pub struct HlsProfile {
    pub name: &'static str,
    pub height: i32,
    pub video_bitrate: &'static str,
    pub audio_bitrate: &'static str,
    pub bandwidth: u32,
}

pub const ALL_PROFILES: &[HlsProfile] = &[
    HlsProfile { name: "360p", height: 360, video_bitrate: "800k", audio_bitrate: "96k", bandwidth: 950_000 },
    HlsProfile { name: "480p", height: 480, video_bitrate: "1400k", audio_bitrate: "128k", bandwidth: 1_600_000 },
    HlsProfile { name: "720p", height: 720, video_bitrate: "2800k", audio_bitrate: "128k", bandwidth: 3_000_000 },
    HlsProfile { name: "1080p", height: 1080, video_bitrate: "5200k", audio_bitrate: "192k", bandwidth: 5_500_000 },
    HlsProfile { name: "2160p", height: 2160, video_bitrate: "14000k", audio_bitrate: "192k", bandwidth: 14_500_000 },
];

pub fn select_profiles(source_height: i32, requested: &[String]) -> Vec<HlsProfile> {
    let max_h = if source_height > 0 { source_height } else { 1080 };
    ALL_PROFILES
        .iter()
        .filter(|p| p.height <= max_h || p.height == 360)
        .filter(|p| requested.is_empty() || requested.iter().any(|r| r.eq_ignore_ascii_case(p.name)))
        .cloned()
        .collect()
}

pub fn get_hls_job(conn: &rusqlite::Connection, movie_id: &str) -> AppResult<Option<HlsJob>> {
    let res = conn.query_row(
        "SELECT movie_id, status, progress, profiles_json, error_message, started_at, finished_at, updated_at
         FROM hls_jobs WHERE movie_id = ?1",
        params![movie_id],
        |r| {
            let profiles_json: String = r.get(3)?;
            let profiles: Vec<String> = serde_json::from_str(&profiles_json).unwrap_or_default();
            Ok(HlsJob {
                movie_id: r.get(0)?,
                status: r.get(1)?,
                progress: r.get(2)?,
                profiles,
                error_message: r.get(4)?,
                started_at: r.get(5)?,
                finished_at: r.get(6)?,
                updated_at: r.get(7)?,
            })
        },
    );
    match res {
        Ok(j) => Ok(Some(j)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(AppError::from(e)),
    }
}

/// Validates and resolves an HLS asset path strictly inside `hls_root/<movie_id>/`.
pub fn resolve_hls_asset(hls_root: &Path, movie_id: &str, rel_path: &str) -> AppResult<PathBuf> {
    if movie_id.contains('/') || movie_id.contains('\\') || movie_id.contains("..") {
        return Err(AppError::Forbidden("Invalid movie identifier.".to_string()));
    }
    if rel_path.contains("..") || rel_path.starts_with('/') || rel_path.starts_with('\\') {
        return Err(AppError::Forbidden("Invalid HLS asset path.".to_string()));
    }
    let candidate = hls_root.join(movie_id).join(rel_path);
    let canon = candidate
        .canonicalize()
        .map_err(|_| AppError::NotFound("HLS asset not found.".to_string()))?;
    let canon_root = hls_root
        .join(movie_id)
        .canonicalize()
        .map_err(|_| AppError::NotFound("HLS package not found.".to_string()))?;

    if !canon.starts_with(&canon_root) {
        return Err(AppError::Forbidden("Access denied.".to_string()));
    }
    Ok(canon)
}

/// Generates an adaptive HLS ladder without modifying the original media file.
pub async fn generate_hls_package(
    db: Database,
    ffmpeg_bin: String,
    hls_root: PathBuf,
    movie_id: String,
    source_path: PathBuf,
    profiles: Vec<HlsProfile>,
) {
    let now = chrono::Utc::now().timestamp();
    let profile_names: Vec<String> = profiles.iter().map(|p| p.name.to_string()).collect();
    let profiles_json = serde_json::to_string(&profile_names).unwrap_or_else(|_| "[]".to_string());
    let mid = movie_id.clone();

    let _ = db
        .call(move |conn| {
            conn.execute(
                "INSERT INTO hls_jobs (movie_id, status, progress, profiles_json, error_message, started_at, finished_at, updated_at)
                 VALUES (?1, 'running', 0, ?2, NULL, ?3, NULL, ?3)
                 ON CONFLICT(movie_id) DO UPDATE SET
                    status = 'running', progress = 0, profiles_json = excluded.profiles_json,
                    error_message = NULL, started_at = excluded.started_at, finished_at = NULL, updated_at = excluded.updated_at",
                params![mid, profiles_json, now],
            )?;
            Ok(())
        })
        .await;

    let out_dir = hls_root.join(&movie_id);
    if let Err(e) = tokio::fs::create_dir_all(&out_dir).await {
        mark_failed(&db, &movie_id, &format!("Failed to create HLS dir: {}", e)).await;
        return;
    }

    let mut master = String::from("#EXTM3U\n#EXT-X-VERSION:3\n");
    let total = profiles.len().max(1) as f64;

    for (idx, p) in profiles.iter().enumerate() {
        let p_dir = out_dir.join(p.name);
        if let Err(e) = tokio::fs::create_dir_all(&p_dir).await {
            mark_failed(&db, &movie_id, &format!("Failed to create profile dir: {}", e)).await;
            return;
        }

        let playlist = p_dir.join("index.m3u8");
        let seg_pattern = p_dir.join("seg_%05d.ts");

        let status = Command::new(&ffmpeg_bin)
            .args(["-v", "error", "-y", "-nostdin", "-i"])
            .arg(&source_path)
            .args([
                "-vf",
                &format!("scale=-2:{}", p.height),
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-b:v",
                p.video_bitrate,
                "-c:a",
                "aac",
                "-b:a",
                p.audio_bitrate,
                "-ac",
                "2",
                "-hls_time",
                "6",
                "-hls_list_size",
                "0",
                "-hls_segment_filename",
            ])
            .arg(&seg_pattern)
            .arg(&playlist)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .status()
            .await;

        match status {
            Ok(s) if s.success() => {
                let width = ((p.height as f64 * 16.0 / 9.0).round() as i32) & !1;
                master.push_str(&format!(
                    "#EXT-X-STREAM-INF:BANDWIDTH={},RESOLUTION={}x{}\n{}/index.m3u8\n",
                    p.bandwidth, width, p.height, p.name
                ));
                let progress = ((idx + 1) as f64 / total) * 100.0;
                let mid_p = movie_id.clone();
                let ts = chrono::Utc::now().timestamp();
                let _ = db
                    .call(move |conn| {
                        conn.execute(
                            "UPDATE hls_jobs SET progress = ?2, updated_at = ?3 WHERE movie_id = ?1",
                            params![mid_p, progress, ts],
                        )?;
                        Ok(())
                    })
                    .await;
            }
            Ok(s) => {
                mark_failed(&db, &movie_id, &format!("FFmpeg failed for {} ({})", p.name, s)).await;
                return;
            }
            Err(e) => {
                mark_failed(&db, &movie_id, &format!("FFmpeg spawn failed: {}", e)).await;
                return;
            }
        }
    }

    if let Err(e) = tokio::fs::write(out_dir.join("master.m3u8"), master).await {
        mark_failed(&db, &movie_id, &format!("Failed to write master.m3u8: {}", e)).await;
        return;
    }

    let mid_done = movie_id;
    let ts = chrono::Utc::now().timestamp();
    let _ = db
        .call(move |conn| {
            conn.execute(
                "UPDATE hls_jobs SET status = 'ready', progress = 100, finished_at = ?2, updated_at = ?2 WHERE movie_id = ?1",
                params![mid_done, ts],
            )?;
            conn.execute("UPDATE movies SET hls_ready = 1 WHERE id = ?1", params![mid_done])?;
            Ok(())
        })
        .await;
}

async fn mark_failed(db: &Database, movie_id: &str, msg: &str) {
    let mid = movie_id.to_string();
    let err = msg.to_string();
    let ts = chrono::Utc::now().timestamp();
    let _ = db
        .call(move |conn| {
            conn.execute(
                "UPDATE hls_jobs SET status = 'failed', error_message = ?2, finished_at = ?3, updated_at = ?3 WHERE movie_id = ?1",
                params![mid, err, ts],
            )?;
            Ok(())
        })
        .await;
}
