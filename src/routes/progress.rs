use crate::auth::require_user;
use crate::database::models::PlaybackProgress;
use crate::error::AppResult;
use crate::library;
use crate::server::AppState;
use axum::extract::{Path, State};
use axum::Json;
use http::HeaderMap;
use serde::Deserialize;

#[derive(Deserialize)]
pub struct SaveProgressRequest {
    pub position_secs: f64,
    #[serde(default)]
    pub duration_secs: f64,
    pub selected_audio_track: Option<i32>,
    pub selected_subtitle_id: Option<String>,
    pub selected_quality: Option<String>,
    pub playback_mode: Option<String>,
}

pub async fn get_progress(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(movie_id): Path<String>,
) -> AppResult<Json<Option<PlaybackProgress>>> {
    let user = require_user(&state, &headers).await?;
    let progress = state
        .db
        .call(move |conn| library::get_progress(conn, &user.id, &movie_id))
        .await?;
    Ok(Json(progress))
}

pub async fn save_progress(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(movie_id): Path<String>,
    Json(req): Json<SaveProgressRequest>,
) -> AppResult<Json<PlaybackProgress>> {
    let user = require_user(&state, &headers).await?;
    let mode = req.playback_mode.unwrap_or_else(|| "direct_play".to_string());
    let progress = state
        .db
        .call(move |conn| {
            library::save_progress(
                conn,
                &user.id,
                &movie_id,
                req.position_secs,
                req.duration_secs,
                req.selected_audio_track,
                req.selected_subtitle_id.as_deref(),
                req.selected_quality.as_deref(),
                &mode,
            )
        })
        .await?;
    Ok(Json(progress))
}
