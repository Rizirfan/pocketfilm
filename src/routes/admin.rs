use crate::auth::require_admin;
use crate::database::models::HlsJob;
use crate::error::{AppError, AppResult};
use crate::library;
use crate::media::{ensure_path_within_roots, scanner};
use crate::server::AppState;
use crate::transcoding::hls;
use axum::extract::{Path, State};
use axum::Json;
use http::HeaderMap;
use serde::Deserialize;

#[derive(Deserialize, Default)]
pub struct HlsGenerateRequest {
    #[serde(default)]
    pub profiles: Vec<String>,
}

pub async fn trigger_scan(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<scanner::ScanReport>> {
    let _admin = require_admin(&state, &headers).await?;
    let report = scanner::scan_libraries(&state.config, &state.db, state.ffprobe_available).await?;
    state.metrics.set_last_scan_duration_ms(report.duration_ms);
    Ok(Json(report))
}

pub async fn start_hls(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(movie_id): Path<String>,
    body: Option<Json<HlsGenerateRequest>>,
) -> AppResult<Json<serde_json::Value>> {
    let _admin = require_admin(&state, &headers).await?;
    if !state.ffmpeg_available {
        return Err(AppError::ServiceUnavailable(
            "FFmpeg is required for HLS generation.".to_string(),
        ));
    }

    let mid = movie_id.clone();
    let record = state
        .db
        .call(move |conn| library::get_movie_file_record(conn, &mid))
        .await?;
    let safe_path =
        ensure_path_within_roots(std::path::Path::new(&record.file_path), &state.config.media_dirs)?;
    let requested = body.map(|b| b.0.profiles).unwrap_or_default();
    let profiles = hls::select_profiles(record.height, &requested);

    let db = state.db.clone();
    let ffmpeg = state.config.ffmpeg_bin.clone();
    let hls_root = state.config.hls_dir();
    let mid_spawn = movie_id.clone();

    tokio::spawn(async move {
        hls::generate_hls_package(db, ffmpeg, hls_root, mid_spawn, safe_path, profiles).await;
    });

    Ok(Json(serde_json::json!({
        "movie_id": movie_id,
        "status": "queued"
    })))
}

pub async fn hls_status(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(movie_id): Path<String>,
) -> AppResult<Json<Option<HlsJob>>> {
    let _admin = require_admin(&state, &headers).await?;
    let job = state
        .db
        .call(move |conn| hls::get_hls_job(conn, &movie_id))
        .await?;
    Ok(Json(job))
}
