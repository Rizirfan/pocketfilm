use std::env;
use std::path::PathBuf;

/// Runtime configuration loaded from environment variables with Termux-friendly defaults.
#[derive(Debug, Clone)]
pub struct Config {
    pub host: String,
    pub port: u16,
    pub media_dirs: Vec<PathBuf>,
    pub db_path: PathBuf,
    pub storage_dir: PathBuf,
    pub web_dir: PathBuf,
    pub auth_enabled: bool,
    pub cookie_secure: bool,
    pub session_ttl_hours: i64,
    pub admin_user: String,
    pub admin_password: Option<String>,
    pub stream_chunk_bytes: usize,
    pub max_concurrent_transcodes: usize,
    pub enable_transcode: bool,
    pub ffmpeg_bin: String,
    pub ffprobe_bin: String,
    pub scan_on_startup: bool,
    pub min_free_disk_mb: u64,
    pub log_level: String,
}

impl Config {
    pub fn from_env() -> Self {
        let host = env::var("POCKETFILM_HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
        let port = env::var("POCKETFILM_PORT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(8080);

        let storage_dir = PathBuf::from(
            env::var("POCKETFILM_STORAGE_DIR").unwrap_or_else(|_| "./storage".to_string()),
        );

        let media_dirs = env::var("POCKETFILM_MEDIA_DIRS")
            .map(|raw| {
                raw.split(',')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(PathBuf::from)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_else(|_| vec![storage_dir.join("media")]);

        let db_path = PathBuf::from(
            env::var("POCKETFILM_DB_PATH")
                .unwrap_or_else(|_| storage_dir.join("pocketfilm.db").to_string_lossy().to_string()),
        );

        let web_dir =
            PathBuf::from(env::var("POCKETFILM_WEB_DIR").unwrap_or_else(|_| "./web".to_string()));

        let auth_enabled = parse_bool_env("POCKETFILM_AUTH_ENABLED", false);
        let cookie_secure = parse_bool_env("POCKETFILM_COOKIE_SECURE", false);

        let session_ttl_hours = env::var("POCKETFILM_SESSION_TTL_HOURS")
            .ok()
            .and_then(|v| v.parse::<i64>().ok())
            .filter(|&v| v > 0 && v <= 8760)
            .unwrap_or(720);

        let admin_user = env::var("POCKETFILM_ADMIN_USER")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "admin".to_string());

        let admin_password = env::var("POCKETFILM_ADMIN_PASSWORD")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        // Clamp chunk size between 32 KiB and 1 MiB to keep RAM predictable on Android phones.
        let stream_chunk_kb = env::var("POCKETFILM_STREAM_CHUNK_KB")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .unwrap_or(128)
            .clamp(32, 1024);

        let max_concurrent_transcodes = env::var("POCKETFILM_MAX_CONCURRENT_TRANSCODES")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .unwrap_or(1)
            .clamp(1, 4);

        let enable_transcode = parse_bool_env("POCKETFILM_ENABLE_TRANSCODE", true);
        let ffmpeg_bin = env::var("POCKETFILM_FFMPEG_BIN").unwrap_or_else(|_| "ffmpeg".to_string());
        let ffprobe_bin =
            env::var("POCKETFILM_FFPROBE_BIN").unwrap_or_else(|_| "ffprobe".to_string());
        let scan_on_startup = parse_bool_env("POCKETFILM_SCAN_ON_STARTUP", false);
        let min_free_disk_mb = env::var("POCKETFILM_MIN_FREE_DISK_MB")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(256);
        let log_level = env::var("POCKETFILM_LOG_LEVEL").unwrap_or_else(|_| "info".to_string());

        Self {
            host,
            port,
            media_dirs,
            db_path,
            storage_dir,
            web_dir,
            auth_enabled,
            cookie_secure,
            session_ttl_hours,
            admin_user,
            admin_password,
            stream_chunk_bytes: stream_chunk_kb * 1024,
            max_concurrent_transcodes,
            enable_transcode,
            ffmpeg_bin,
            ffprobe_bin,
            scan_on_startup,
            min_free_disk_mb,
            log_level,
        }
    }

    pub fn hls_dir(&self) -> PathBuf {
        self.storage_dir.join("hls")
    }

    pub fn subtitle_cache_dir(&self) -> PathBuf {
        self.storage_dir.join("cache").join("subtitles")
    }

    pub fn poster_cache_dir(&self) -> PathBuf {
        self.storage_dir.join("cache").join("posters")
    }

    pub fn ensure_directories(&self) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.storage_dir)?;
        for dir in &self.media_dirs {
            std::fs::create_dir_all(dir)?;
        }
        if let Some(parent) = self.db_path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        std::fs::create_dir_all(self.hls_dir())?;
        std::fs::create_dir_all(self.subtitle_cache_dir())?;
        std::fs::create_dir_all(self.poster_cache_dir())?;
        Ok(())
    }
}

fn parse_bool_env(key: &str, default: bool) -> bool {
    match env::var(key) {
        Ok(v) => matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes" | "on"),
        Err(_) => default,
    }
}
