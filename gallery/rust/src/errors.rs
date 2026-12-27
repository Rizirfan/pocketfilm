use std::fmt;

#[derive(Debug)]
pub enum CoreError {
    Database(rusqlite::Error),
    Serialization(serde_json::Error),
    Io(std::io::Error),
    Network(String),
    CertificateMismatch { expected: String, actual: String },
    Validation(String),
    NotFound(String),
}

impl fmt::Display for CoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CoreError::Database(e) => write!(f, "Database error: {e}"),
            CoreError::Serialization(e) => write!(f, "Serialization error: {e}"),
            CoreError::Io(e) => write!(f, "I/O error: {e}"),
            CoreError::Network(msg) => write!(f, "Network error: {msg}"),
            CoreError::CertificateMismatch { expected, actual } => write!(
                f,
                "Server certificate fingerprint mismatch (expected {expected}, got {actual})"
            ),
            CoreError::Validation(msg) => write!(f, "Validation error: {msg}"),
            CoreError::NotFound(msg) => write!(f, "Not found: {msg}"),
        }
    }
}

impl std::error::Error for CoreError {}

impl From<rusqlite::Error> for CoreError {
    fn from(value: rusqlite::Error) -> Self {
        CoreError::Database(value)
    }
}

impl From<serde_json::Error> for CoreError {
    fn from(value: serde_json::Error) -> Self {
        CoreError::Serialization(value)
    }
}

impl From<std::io::Error> for CoreError {
    fn from(value: std::io::Error) -> Self {
        CoreError::Io(value)
    }
}

impl From<reqwest::Error> for CoreError {
    fn from(value: reqwest::Error) -> Self {
        CoreError::Network(value.to_string())
    }
}

pub type CoreResult<T> = Result<T, CoreError>;
