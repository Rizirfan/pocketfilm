pub mod password;
pub mod rate_limit;
pub mod session;

use crate::database::models::User;
use crate::error::{AppError, AppResult};
use crate::server::AppState;
use http::HeaderMap;

pub async fn current_user_optional(state: &AppState, headers: &HeaderMap) -> AppResult<Option<User>> {
    let Some(token) = session::extract_session_token(headers) else {
        return Ok(None);
    };
    state
        .db
        .call(move |conn| session::get_user_by_token(conn, &token))
        .await
}

pub async fn require_user(state: &AppState, headers: &HeaderMap) -> AppResult<User> {
    current_user_optional(state, headers)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Authentication required.".to_string()))
}

pub async fn require_admin(state: &AppState, headers: &HeaderMap) -> AppResult<User> {
    let user = require_user(state, headers).await?;
    if user.role != "admin" {
        return Err(AppError::Forbidden("Administrator access required.".to_string()));
    }
    Ok(user)
}
