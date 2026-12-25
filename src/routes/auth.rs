use crate::auth::{password, require_user, session};
use crate::error::{AppError, AppResult};
use crate::server::AppState;
use crate::users;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::Json;
use http::header::USER_AGENT;
use http::{HeaderMap, StatusCode};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Deserialize)]
pub struct SetupRequest {
    pub username: String,
    pub display_name: Option<String>,
    pub password: String,
}

#[derive(Serialize)]
pub struct AuthStatusResponse {
    pub setup_required: bool,
    pub authenticated: bool,
    pub user: Option<crate::database::models::User>,
}

fn client_key(headers: &HeaderMap, username: &str) -> String {
    let ip = headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next())
        .map(str::trim)
        .unwrap_or("direct");
    format!("{}|{}", ip, username.trim().to_ascii_lowercase())
}

pub async fn status(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<AuthStatusResponse>> {
    if !state.config.auth_enabled {
        return Ok(Json(AuthStatusResponse {
            setup_required: false,
            authenticated: true,
            user: Some(crate::auth::default_viewer_user()),
        }));
    }
    let count = state.db.call(|conn| users::count_users(conn)).await?;
    let user = crate::auth::current_user_optional(&state, &headers).await?;
    Ok(Json(AuthStatusResponse {
        setup_required: count == 0,
        authenticated: user.is_some(),
        user,
    }))
}

pub async fn setup(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<SetupRequest>,
) -> AppResult<Response> {
    let existing_count = state.db.call(|conn| users::count_users(conn)).await?;
    if existing_count > 0 {
        return Err(AppError::Conflict(
            "Initial setup has already been completed.".to_string(),
        ));
    }

    let ua = headers
        .get(USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let ip = headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let ttl = state.config.session_ttl_hours;
    let display = req.display_name.unwrap_or_else(|| req.username.clone());

    let (user, token) = state
        .db
        .call(move |conn| {
            let user = users::create_user(conn, &req.username, &display, &req.password, "admin")?;
            let (token, _) = session::create_session(conn, &user.id, ttl, ua.as_deref(), ip.as_deref())?;
            Ok((user, token))
        })
        .await?;

    let mut resp_headers = HeaderMap::new();
    session::append_set_cookie(
        &mut resp_headers,
        session::build_session_cookie(&token, ttl * 3600, state.config.cookie_secure),
    )?;

    Ok((StatusCode::CREATED, resp_headers, Json(user)).into_response())
}

pub async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<LoginRequest>,
) -> AppResult<Response> {
    let key = client_key(&headers, &req.username);
    if let Err(retry_after) = state.rate_limiter.check(&key) {
        return Err(AppError::TooManyRequests(format!(
            "Too many login attempts. Please wait {} seconds.",
            retry_after
        )));
    }

    let uname = req.username.clone();
    let found = state.db.call(move |conn| users::find_by_username(conn, &uname)).await?;

    let valid = match &found {
        Some(record) if record.user.is_active => {
            password::verify_password(&req.password, &record.password_hash)
        }
        _ => false,
    };

    if !valid {
        state.rate_limiter.record_failure(&key);
        state.metrics.inc_auth_failure();
        return Err(AppError::Unauthorized("Invalid username or password.".to_string()));
    }

    state.rate_limiter.record_success(&key);
    let user = found.unwrap().user;
    let uid = user.id.clone();
    let ttl = state.config.session_ttl_hours;
    let ua = headers
        .get(USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let ip = headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);

    let token = state
        .db
        .call(move |conn| {
            users::record_login(conn, &uid)?;
            let (tok, _) = session::create_session(conn, &uid, ttl, ua.as_deref(), ip.as_deref())?;
            Ok(tok)
        })
        .await?;

    let mut resp_headers = HeaderMap::new();
    session::append_set_cookie(
        &mut resp_headers,
        session::build_session_cookie(&token, ttl * 3600, state.config.cookie_secure),
    )?;

    Ok((StatusCode::OK, resp_headers, Json(user)).into_response())
}

pub async fn logout(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Response> {
    if let Some(token) = session::extract_session_token(&headers) {
        let _ = state
            .db
            .call(move |conn| session::delete_session_by_token(conn, &token))
            .await;
    }
    let mut resp_headers = HeaderMap::new();
    session::append_set_cookie(
        &mut resp_headers,
        session::build_clear_cookie(state.config.cookie_secure),
    )?;
    Ok((StatusCode::OK, resp_headers, Json(serde_json::json!({ "ok": true }))).into_response())
}

pub async fn me(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<crate::database::models::User>> {
    let user = require_user(&state, &headers).await?;
    Ok(Json(user))
}
