pub mod models;

use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection};
use std::path::Path;
use std::sync::{Arc, Mutex};

const INIT_SQL: &str = include_str!("../../migrations/001_init.sql");

/// Lightweight SQLite wrapper tuned for low RAM and fast indexed queries on Android Termux.
#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
}

impl Database {
    pub fn open(path: &Path) -> AppResult<Self> {
        let conn = Connection::open(path).map_err(AppError::from)?;
        Self::configure_and_migrate(&conn)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory().map_err(AppError::from)?;
        Self::configure_and_migrate(&conn)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    fn configure_and_migrate(conn: &Connection) -> AppResult<()> {
        // Tune SQLite for small memory footprint and concurrent read/write responsiveness.
        conn.execute_batch(
            "
            PRAGMA foreign_keys = ON;
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;
            PRAGMA temp_store = MEMORY;
            PRAGMA cache_size = -8000;
            PRAGMA mmap_size = 0;
            ",
        )?;

        conn.execute_batch(INIT_SQL)?;
        Ok(())
    }

    /// Execute a blocking database closure off the async executor thread pool.
    pub async fn call<F, T>(&self, f: F) -> AppResult<T>
    where
        F: FnOnce(&mut Connection) -> AppResult<T> + Send + 'static,
        T: Send + 'static,
    {
        let conn = Arc::clone(&self.conn);
        tokio::task::spawn_blocking(move || {
            let mut guard = conn
                .lock()
                .map_err(|_| AppError::Internal("Database lock poisoned.".to_string()))?;
            f(&mut guard)
        })
        .await
        .map_err(AppError::internal)?
    }

    /// Synchronous helper primarily for startup and unit tests.
    pub fn with_conn<F, T>(&self, f: F) -> AppResult<T>
    where
        F: FnOnce(&mut Connection) -> AppResult<T>,
    {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| AppError::Internal("Database lock poisoned.".to_string()))?;
        f(&mut guard)
    }

    pub fn get_config_value(conn: &Connection, key: &str) -> Option<String> {
        conn.query_row(
            "SELECT value FROM server_config WHERE key = ?1",
            params![key],
            |row| row.get(0),
        )
        .ok()
    }

    pub fn set_config_value(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
        let now = chrono::Utc::now().timestamp();
        conn.execute(
            "INSERT INTO server_config (key, value, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![key, value, now],
        )?;
        Ok(())
    }
}
