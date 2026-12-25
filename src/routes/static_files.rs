use crate::error::{AppError, AppResult};
use crate::server::AppState;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::header::{CACHE_CONTROL, CONTENT_TYPE};
use http::StatusCode;
use std::path::{Component, PathBuf};

fn resolve_web_file(web_dir: &std::path::Path, rel: &str) -> AppResult<PathBuf> {
    let cleaned = if rel.is_empty() || rel == "/" {
        "index.html"
    } else {
        rel.trim_start_matches('/')
    };

    let candidate = std::path::Path::new(cleaned);
    if candidate
        .components()
        .any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)))
    {
        return Err(AppError::Forbidden("Invalid path.".to_string()));
    }

    let joined = web_dir.join(candidate);
    let canon_root = web_dir
        .canonicalize()
        .map_err(|_| AppError::Internal("Web directory unavailable.".to_string()))?;
    let canon = joined
        .canonicalize()
        .map_err(|_| AppError::NotFound("Asset not found.".to_string()))?;

    if !canon.starts_with(&canon_root) || !canon.is_file() {
        return Err(AppError::NotFound("Asset not found.".to_string()));
    }
    Ok(canon)
}

async fn serve_rel(state: &AppState, rel: &str) -> AppResult<Response> {
    let path = resolve_web_file(&state.config.web_dir, rel)?;
    let bytes = tokio::fs::read(&path).await?;
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    let mime = match ext.to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" => "application/javascript; charset=utf-8",
        "json" | "webmanifest" => "application/manifest+json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        _ => mime_guess::from_path(&path).first_raw().unwrap_or("application/octet-stream"),
    };

    let cache = if rel == "sw.js" || matches!(ext, "html" | "js" | "css" | "webmanifest") {
        "no-cache"
    } else if matches!(ext, "svg" | "png" | "webp" | "jpg" | "jpeg") {
        "public, max-age=604800"
    } else {
        "public, max-age=3600"
    };

    Ok((
        StatusCode::OK,
        [
            (CONTENT_TYPE, mime.to_string()),
            (CACHE_CONTROL, cache.to_string()),
        ],
        bytes,
    )
        .into_response())
}

pub async fn index(State(state): State<AppState>) -> AppResult<Response> {
    serve_rel(&state, "index.html").await
}

pub async fn player(State(state): State<AppState>) -> AppResult<Response> {
    serve_rel(&state, "player.html").await
}

pub async fn asset(State(state): State<AppState>, Path(path): Path<String>) -> AppResult<Response> {
    serve_rel(&state, &path).await
}
