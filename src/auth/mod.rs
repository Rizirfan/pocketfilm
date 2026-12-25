pub mod password;
pub mod rate_limit;
pub mod session;

use crate::database::models::User;
use crate::error::{AppError, AppResult};
use crate::server::AppState;
use http::HeaderMap;

pub const DEFAULT_VIEWER_ID: &str = "default-viewer";

pub fn default_viewer_user() -> User {
    let now = chrono::Utc::now().timestamp();
    User {
        id: DEFAULT_VIEWER_ID.to_string(),
        username: "viewer".to_string(),
        display_name: "PocketFilm Viewer".to_string(),
        role: "admin".to_string(),
        is_active: true,
        created_at: now,
        updated_at: now,
        last_login_at: Some(now),
    }
}

/// Ensures the default no-auth viewer profile exists so watch progress, history,
/// and preferences work seamlessly when `POCKETFILM_AUTH_ENABLED=false`.
pub fn ensure_default_viewer(conn: &rusqlite::Connection) -> AppResult<()> {
    let now = chrono::Utc::now().timestamp();
    conn.execute(
        "INSERT OR IGNORE INTO users (id, username, display_name, password_hash, role, is_active, created_at, updated_at)
         VALUES (?1, 'viewer', 'PocketFilm Viewer', '!disabled!', 'admin', 1, ?2, ?2)",
        rusqlite::params![DEFAULT_VIEWER_ID, now],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO user_preferences (user_id, updated_at) VALUES (?1, ?2)",
        rusqlite::params![DEFAULT_VIEWER_ID, now],
    )?;
    Ok(())
}

pub async fn current_user_optional(state: &AppState, headers: &HeaderMap) -> AppResult<Option<User>> {
    if !state.config.auth_enabled {
        return Ok(Some(default_viewer_user()));
    }
    let Some(token) = session::extract_session_token(headers) else {
        return Ok(None);
    };
    state
        .db
        .call(move |conn| session::get_user_by_token(conn, &token))
        .await
}

pub async fn require_user(state: &AppState, headers: &HeaderMap) -> AppResult<User> {
    if !state.config.auth_enabled {
        return Ok(default_viewer_user());
    }
    current_user_optional(state, headers)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Authentication required.".to_string()))
}

pub async fn require_admin(state: &AppState, headers: &HeaderMap) -> AppResult<User> {
    let user = require_user(state, headers).await?;
    if state.config.auth_enabled && user.role != "admin" {
        return Err(AppError::Forbidden("Administrator access required.".to_string()));
    }
    Ok(user)
}
