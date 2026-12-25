use crate::auth::require_user;
use crate::error::{AppError, AppResult};
use crate::library;
use crate::media::subtitles::{extract_embedded_subtitle_vtt, srt_to_webvtt};
use crate::media::{ensure_path_within_roots, mime_type_for_extension};
use crate::server::AppState;
use crate::streaming::direct_play::stream_file;
use crate::transcoding::hls::resolve_hls_asset;
use crate::transcoding::remux::{spawn_fmp4_stream, RemuxOptions};
use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Response};
use http::header::{CACHE_CONTROL, CONTENT_TYPE};
use http::{HeaderMap, StatusCode};
use rusqlite::params;
use serde::Deserialize;

#[derive(Deserialize)]
pub struct TranscodeParams {
    pub start: Option<f64>,
    pub audio: Option<i32>,
    pub max_height: Option<i32>,
    pub video_copy: Option<u8>,
}

/// Direct Play endpoint with HTTP Range / 206 Partial Content support.
pub async fn direct_stream(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(movie_id): Path<String>,
) -> AppResult<Response> {
    let _user = require_user(&state, &headers).await?;
    let record = state
        .db
        .call(move |conn| library::get_movie_file_record(conn, &movie_id))
        .await?;

    let safe_path =
        ensure_path_within_roots(std::path::Path::new(&record.file_path), &state.config.media_dirs)?;
    state.metrics.record_playback_mode("direct_play");

    stream_file(
        &safe_path,
        &record.mime_type,
        &headers,
        state.config.stream_chunk_bytes,
        state.metrics.clone(),
    )
    .await
}

/// Zero-re-encode container remuxing (e.g. MKV/MOV -> fragmented MP4).
pub async fn remux_stream(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(movie_id): Path<String>,
    Query(params): Query<TranscodeParams>,
) -> AppResult<Response> {
    let _user = require_user(&state, &headers).await?;
    if !state.ffmpeg_available {
        return Err(AppError::ServiceUnavailable(
            "FFmpeg is not available for remuxing.".to_string(),
        ));
    }
    let record = state
        .db
        .call(move |conn| library::get_movie_file_record(conn, &movie_id))
        .await?;
    let safe_path =
        ensure_path_within_roots(std::path::Path::new(&record.file_path), &state.config.media_dirs)?;

    state.metrics.record_playback_mode("remux");
    spawn_fmp4_stream(
        &safe_path,
        &RemuxOptions {
            ffmpeg_bin: state.config.ffmpeg_bin.clone(),
            start_secs: params.start,
            video_copy: true,
            audio_copy: true,
            audio_stream_index: params.audio,
            chunk_size: state.config.stream_chunk_bytes,
            max_height: None,
        },
        state.metrics.clone(),
    )
}

/// Selective transcode fallback (only used when client cannot decode original streams).
pub async fn transcode_stream(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(movie_id): Path<String>,
    Query(params): Query<TranscodeParams>,
) -> AppResult<Response> {
    let _user = require_user(&state, &headers).await?;
    if !state.config.enable_transcode || !state.ffmpeg_available {
        return Err(AppError::ServiceUnavailable(
            "Transcoding is disabled or FFmpeg is unavailable.".to_string(),
        ));
    }

    let snap = state.metrics.snapshot();
    if snap.active_transcodes >= state.config.max_concurrent_transcodes {
        return Err(AppError::ServiceUnavailable(
            "Server transcode capacity reached. Try again shortly or use Direct Play.".to_string(),
        ));
    }

    let record = state
        .db
        .call(move |conn| library::get_movie_file_record(conn, &movie_id))
        .await?;
    let safe_path =
        ensure_path_within_roots(std::path::Path::new(&record.file_path), &state.config.media_dirs)?;

    let copy_video = params.video_copy == Some(1) && params.max_height.is_none();
    state.metrics.record_playback_mode(if copy_video { "remux" } else { "transcode" });
    spawn_fmp4_stream(
        &safe_path,
        &RemuxOptions {
            ffmpeg_bin: state.config.ffmpeg_bin.clone(),
            start_secs: params.start,
            video_copy: copy_video,
            audio_copy: false,
            audio_stream_index: params.audio,
            chunk_size: state.config.stream_chunk_bytes,
            max_height: if copy_video { None } else { params.max_height.or(Some(720)) },
        },
        state.metrics.clone(),
    )
}

/// Serves external SRT/VTT subtitles (converting SRT -> WebVTT on the fly) or cached embedded VTT.
pub async fn subtitle(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((movie_id, sub_id)): Path<(String, String)>,
) -> AppResult<Response> {
    let _user = require_user(&state, &headers).await?;
    let mid = movie_id.clone();
    let sid = sub_id.clone();

    let (source, stream_index, format, file_path, movie_file_path) = state
        .db
        .call(move |conn| {
            let row = conn.query_row(
                "SELECT s.source, s.stream_index, s.format, s.file_path, m.file_path
                 FROM subtitles s
                 JOIN movies m ON m.id = s.movie_id
                 WHERE s.movie_id = ?1 AND s.id = ?2 AND m.is_available = 1",
                params![mid, sid],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, Option<i32>>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, Option<String>>(3)?,
                        r.get::<_, String>(4)?,
                    ))
                },
            )?;
            Ok(row)
        })
        .await?;

    let vtt_text = if source == "external" {
        let sub_path = file_path.ok_or_else(|| AppError::NotFound("Subtitle file missing.".to_string()))?;
        let safe_sub = ensure_path_within_roots(std::path::Path::new(&sub_path), &state.config.media_dirs)?;
        let raw = tokio::fs::read_to_string(&safe_sub).await?;
        if format.eq_ignore_ascii_case("srt") {
            srt_to_webvtt(&raw)
        } else {
            raw
        }
    } else {
        let idx = stream_index.ok_or_else(|| AppError::NotFound("Embedded track missing.".to_string()))?;
        let safe_media =
            ensure_path_within_roots(std::path::Path::new(&movie_file_path), &state.config.media_dirs)?;
        let cache_dir = state.config.subtitle_cache_dir();
        let ffmpeg = state.config.ffmpeg_bin.clone();
        let extracted = tokio::task::spawn_blocking(move || {
            extract_embedded_subtitle_vtt(&ffmpeg, &safe_media, idx, &cache_dir, &movie_id, &sub_id)
        })
        .await
        .map_err(AppError::internal)??;
        tokio::fs::read_to_string(&extracted).await?
    };

    Ok((
        StatusCode::OK,
        [
            (CONTENT_TYPE, "text/vtt; charset=utf-8".to_string()),
            (CACHE_CONTROL, "private, max-age=3600".to_string()),
        ],
        vtt_text,
    )
        .into_response())
}

/// Serves pre-generated HLS playlists and segments safely with Range support.
pub async fn hls_asset(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((movie_id, rest)): Path<(String, String)>,
) -> AppResult<Response> {
    let _user = require_user(&state, &headers).await?;
    let safe_path = resolve_hls_asset(&state.config.hls_dir(), &movie_id, &rest)?;
    let ext = safe_path.extension().and_then(|e| e.to_str()).unwrap_or("ts");
    let mime = mime_type_for_extension(ext);

    if ext.eq_ignore_ascii_case("m3u8") {
        let text = tokio::fs::read_to_string(&safe_path).await?;
        return Ok((
            StatusCode::OK,
            [
                (CONTENT_TYPE, mime.to_string()),
                (CACHE_CONTROL, "private, max-age=60".to_string()),
            ],
            text,
        )
            .into_response());
    }

    stream_file(
        &safe_path,
        mime,
        &headers,
        state.config.stream_chunk_bytes,
        state.metrics.clone(),
    )
    .await
}
