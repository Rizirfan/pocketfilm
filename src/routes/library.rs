use crate::auth::require_user;
use crate::database::models::{GenreInfo, MovieDetail, MovieSummary};
use crate::error::{AppError, AppResult};
use crate::library::{self, MovieQuery};
use crate::media::{compatibility, ensure_path_within_roots, mime_type_for_extension};
use crate::server::AppState;
use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Response};
use axum::Json;
use http::header::{CACHE_CONTROL, CONTENT_TYPE};
use http::{HeaderMap, StatusCode};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct MoviesListParams {
    pub search: Option<String>,
    pub genre: Option<String>,
    pub sort: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Serialize)]
pub struct MoviesListResponse {
    pub items: Vec<MovieSummary>,
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
}

#[derive(Serialize)]
pub struct HomeResponse {
    pub featured: Option<MovieDetail>,
    pub continue_watching: Vec<MovieSummary>,
    pub recently_added: Vec<MovieSummary>,
    pub popular: Vec<MovieSummary>,
    pub recently_watched: Vec<MovieSummary>,
    pub genres: Vec<GenreInfo>,
}

pub async fn home(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<HomeResponse>> {
    let user = require_user(&state, &headers).await?;
    let uid = user.id.clone();

    let data = state
        .db
        .call(move |conn| {
            let continue_watching = library::list_continue_watching(conn, &uid, 12)?;
            let (recently_added, _) = library::list_movies(
                conn,
                &uid,
                &MovieQuery {
                    sort: Some("recent".to_string()),
                    limit: 16,
                    offset: 0,
                    ..Default::default()
                },
            )?;
            let (popular, _) = library::list_movies(
                conn,
                &uid,
                &MovieQuery {
                    sort: Some("popular".to_string()),
                    limit: 16,
                    offset: 0,
                    ..Default::default()
                },
            )?;
            let recently_watched = library::list_recently_watched(conn, &uid, 12)?;
            let genres = library::list_genres(conn)?;

            let featured_id = continue_watching
                .first()
                .or_else(|| popular.first())
                .or_else(|| recently_added.first())
                .map(|m| m.id.clone());

            let featured = if let Some(fid) = featured_id {
                library::get_movie_detail(conn, &uid, &fid).ok()
            } else {
                None
            };

            Ok(HomeResponse {
                featured,
                continue_watching,
                recently_added,
                popular,
                recently_watched,
                genres,
            })
        })
        .await?;

    Ok(Json(data))
}

pub async fn list_movies(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<MoviesListParams>,
) -> AppResult<Json<MoviesListResponse>> {
    let user = require_user(&state, &headers).await?;
    let limit = params.limit.unwrap_or(24).clamp(1, 100);
    let offset = params.offset.unwrap_or(0).max(0);
    let query = MovieQuery {
        search: params.search,
        genre: params.genre,
        sort: params.sort,
        limit,
        offset,
    };

    let (items, total) = state
        .db
        .call(move |conn| library::list_movies(conn, &user.id, &query))
        .await?;

    Ok(Json(MoviesListResponse {
        items,
        total,
        limit,
        offset,
    }))
}

pub async fn list_genres(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<Vec<GenreInfo>>> {
    let _user = require_user(&state, &headers).await?;
    let genres = state.db.call(|conn| library::list_genres(conn)).await?;
    Ok(Json(genres))
}

pub async fn movie_detail(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(movie_id): Path<String>,
) -> AppResult<Json<MovieDetail>> {
    let user = require_user(&state, &headers).await?;
    let detail = state
        .db
        .call(move |conn| library::get_movie_detail(conn, &user.id, &movie_id))
        .await?;
    Ok(Json(detail))
}

pub async fn playback_plan(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(movie_id): Path<String>,
    Json(caps): Json<compatibility::ClientCapabilities>,
) -> AppResult<Json<compatibility::PlaybackDecision>> {
    let _user = require_user(&state, &headers).await?;
    let file_record = state
        .db
        .call(move |conn| library::get_movie_file_record(conn, &movie_id))
        .await?;

    let decision = compatibility::decide_playback(
        &file_record,
        &caps,
        state.config.enable_transcode,
        state.ffmpeg_available,
    );
    Ok(Json(decision))
}

pub async fn artwork(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((movie_id, kind)): Path<(String, String)>,
) -> AppResult<Response> {
    let _user = require_user(&state, &headers).await?;
    if kind != "poster" && kind != "backdrop" {
        return Err(AppError::BadRequest("Invalid artwork kind.".to_string()));
    }

    let mid = movie_id.clone();
    let k = kind.clone();
    let art_path = state
        .db
        .call(move |conn| library::get_movie_artwork_path(conn, &mid, &k))
        .await?;

    if let Some(p) = art_path {
        let safe_path = ensure_path_within_roots(std::path::Path::new(&p), &state.config.media_dirs)?;
        let ext = safe_path.extension().and_then(|e| e.to_str()).unwrap_or("jpg");
        let mime = mime_type_for_extension(ext);
        let bytes = tokio::fs::read(&safe_path).await?;
        return Ok((
            StatusCode::OK,
            [
                (CONTENT_TYPE, mime.to_string()),
                (CACHE_CONTROL, "private, max-age=86400".to_string()),
            ],
            bytes,
        )
            .into_response());
    }

    if !state.ffmpeg_available {
        return Err(AppError::NotFound("Artwork not available.".to_string()));
    }

    let safe_id: String = movie_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if safe_id.is_empty() {
        return Err(AppError::BadRequest("Invalid movie id.".to_string()));
    }

    let cache_dir = state.config.poster_cache_dir();
    let cache_path = cache_dir.join(format!("{}_{}.jpg", safe_id, kind));

    if !cache_path.is_file() {
        let mid_rec = movie_id.clone();
        let record = state
            .db
            .call(move |conn| library::get_movie_file_record(conn, &mid_rec))
            .await?;
        let safe_media =
            ensure_path_within_roots(std::path::Path::new(&record.file_path), &state.config.media_dirs)?;

        // Extract a crisp frame at 12% (poster) or 25% (backdrop) without decoding the whole file.
        let seek_secs = if record.duration_secs > 40.0 {
            let pct = if kind == "backdrop" { 0.25 } else { 0.12 };
            (record.duration_secs * pct).clamp(8.0, 600.0)
        } else {
            (record.duration_secs * 0.25).max(0.5)
        };
        let scale_w = if kind == "backdrop" { 1280 } else { 720 };
        let ffmpeg_bin = state.config.ffmpeg_bin.clone();
        let out_path = cache_path.clone();

        let _permit = state
            .thumb_semaphore
            .acquire()
            .await
            .map_err(|e| AppError::internal(format!("semaphore: {}", e)))?;

        // Re-check cache after acquiring semaphore in case another request just generated it.
        if !out_path.is_file() {
            let _ = tokio::fs::create_dir_all(&cache_dir).await;
            let status = tokio::process::Command::new(&ffmpeg_bin)
                .args(["-v", "error", "-y", "-ss", &format!("{:.1}", seek_secs), "-i"])
                .arg(&safe_media)
                .args([
                    "-frames:v",
                    "1",
                    "-vf",
                    &format!("scale={}:-2", scale_w),
                    "-q:v",
                    "4",
                ])
                .arg(&out_path)
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .await;

            if !matches!(status, Ok(s) if s.success()) || !out_path.is_file() {
                let _ = tokio::fs::remove_file(&out_path).await;
                return Err(AppError::NotFound("Thumbnail unavailable.".to_string()));
            }
        }
    }

    let bytes = tokio::fs::read(&cache_path).await?;
    Ok((
        StatusCode::OK,
        [
            (CONTENT_TYPE, "image/jpeg".to_string()),
            (CACHE_CONTROL, "private, max-age=604800".to_string()),
        ],
        bytes,
    )
        .into_response())
}
