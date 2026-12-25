use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;

pub type AppResult<T> = Result<T, AppError>;

#[derive(Debug)]
pub enum AppError {
    BadRequest(String),
    Unauthorized(String),
    Forbidden(String),
    NotFound(String),
    Conflict(String),
    TooManyRequests(String),
    RangeNotSatisfiable(u64),
    ServiceUnavailable(String),
    Internal(String),
}

#[derive(Serialize)]
struct ErrorBody {
    error: String,
    code: u16,
}

impl AppError {
    pub fn internal<E: std::fmt::Display>(err: E) -> Self {
        tracing::error!("internal error: {}", err);
        Self::Internal("An internal server error occurred.".to_string())
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        match self {
            AppError::RangeNotSatisfiable(total_len) => {
                let body = Json(ErrorBody {
                    error: "Requested byte range is not satisfiable.".to_string(),
                    code: StatusCode::RANGE_NOT_SATISFIABLE.as_u16(),
                });
                (
                    StatusCode::RANGE_NOT_SATISFIABLE,
                    [(http::header::CONTENT_RANGE, format!("bytes */{}", total_len))],
                    body,
                )
                    .into_response()
            }
            other => {
                let (status, message) = match other {
                    AppError::BadRequest(m) => (StatusCode::BAD_REQUEST, m),
                    AppError::Unauthorized(m) => (StatusCode::UNAUTHORIZED, m),
                    AppError::Forbidden(m) => (StatusCode::FORBIDDEN, m),
                    AppError::NotFound(m) => (StatusCode::NOT_FOUND, m),
                    AppError::Conflict(m) => (StatusCode::CONFLICT, m),
                    AppError::TooManyRequests(m) => (StatusCode::TOO_MANY_REQUESTS, m),
                    AppError::ServiceUnavailable(m) => (StatusCode::SERVICE_UNAVAILABLE, m),
                    AppError::Internal(m) => (StatusCode::INTERNAL_SERVER_ERROR, m),
                    AppError::RangeNotSatisfiable(_) => unreachable!(),
                };
                let body = Json(ErrorBody {
                    error: message,
                    code: status.as_u16(),
                });
                (status, body).into_response()
            }
        }
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(err: rusqlite::Error) -> Self {
        match err {
            rusqlite::Error::QueryReturnedNoRows => Self::NotFound("Resource not found.".to_string()),
            other => Self::internal(format!("database error: {}", other)),
        }
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        match err.kind() {
            std::io::ErrorKind::NotFound => Self::NotFound("Requested resource not found.".to_string()),
            std::io::ErrorKind::PermissionDenied => Self::Forbidden("Access denied.".to_string()),
            other => Self::internal(format!("io error ({:?}): {}", other, err)),
        }
    }
}
