use crate::auth::{require_admin, require_user};
use crate::database::models::{User, UserPreferences};
use crate::error::AppResult;
use crate::server::AppState;
use crate::users;
use axum::extract::{Path, State};
use axum::Json;
use http::{HeaderMap, StatusCode};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct CreateUserRequest {
    pub username: String,
    pub display_name: Option<String>,
    pub password: String,
    #[serde(default = "default_role")]
    pub role: String,
}

fn default_role() -> String {
    "user".to_string()
}

#[derive(Deserialize)]
pub struct UpdateUserRequest {
    pub role: Option<String>,
    pub is_active: Option<bool>,
}

pub async fn get_preferences(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<UserPreferences>> {
    let user = require_user(&state, &headers).await?;
    let prefs = state
        .db
        .call(move |conn| users::get_preferences(conn, &user.id))
        .await?;
    Ok(Json(prefs))
}

pub async fn update_preferences(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(mut prefs): Json<UserPreferences>,
) -> AppResult<Json<UserPreferences>> {
    let user = require_user(&state, &headers).await?;
    prefs.user_id = user.id;
    let saved = prefs.clone();
    state
        .db
        .call(move |conn| users::save_preferences(conn, &prefs))
        .await?;
    Ok(Json(saved))
}

pub async fn list_users(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<Vec<User>>> {
    let _admin = require_admin(&state, &headers).await?;
    let list = state.db.call(|conn| users::list_users(conn)).await?;
    Ok(Json(list))
}

pub async fn create_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreateUserRequest>,
) -> AppResult<(StatusCode, Json<User>)> {
    let _admin = require_admin(&state, &headers).await?;
    let display = req.display_name.unwrap_or_else(|| req.username.clone());
    let user = state
        .db
        .call(move |conn| users::create_user(conn, &req.username, &display, &req.password, &req.role))
        .await?;
    Ok((StatusCode::CREATED, Json(user)))
}

pub async fn update_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(user_id): Path<String>,
    Json(req): Json<UpdateUserRequest>,
) -> AppResult<Json<serde_json::Value>> {
    let _admin = require_admin(&state, &headers).await?;
    state
        .db
        .call(move |conn| users::update_user_role_or_status(conn, &user_id, req.role.as_deref(), req.is_active))
        .await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}
