use pocketfilm::auth::rate_limit::AuthRateLimiter;
use pocketfilm::config::Config;
use pocketfilm::database::Database;
use pocketfilm::performance::PerformanceMetrics;
use pocketfilm::server::{build_router, AppState};
use pocketfilm::{media, monitoring, users};
use std::net::SocketAddr;
use std::sync::Arc;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() {
    let config = Config::from_env();

    let filter = EnvFilter::try_new(&config.log_level).unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(false)
        .compact()
        .init();

    if let Err(e) = config.ensure_directories() {
        tracing::error!("Failed to initialize storage directories: {}", e);
        std::process::exit(1);
    }

    let db = match Database::open(&config.db_path) {
        Ok(db) => db,
        Err(e) => {
            tracing::error!("Failed to open SQLite database: {:?}", e);
            std::process::exit(1);
        }
    };

    if !config.auth_enabled {
        if let Err(e) = db.with_conn(|conn| pocketfilm::auth::ensure_default_viewer(conn)) {
            tracing::warn!("Could not initialize default viewer profile: {:?}", e);
        }
    }

    if let Some(ref admin_pw) = config.admin_password {
        let user_count = db.with_conn(|conn| users::count_users(conn)).unwrap_or(0);
        if user_count == 0 {
            if let Err(e) = db.with_conn(|conn| {
                users::create_user(conn, &config.admin_user, "Administrator", admin_pw, "admin")
            }) {
                tracing::warn!("Admin bootstrap skipped: {:?}", e);
            } else {
                tracing::info!("Bootstrapped initial admin account '{}'.", config.admin_user);
            }
        }
    }

    let ffmpeg_available = monitoring::check_binary_available(&config.ffmpeg_bin);
    let ffprobe_available = monitoring::check_binary_available(&config.ffprobe_bin);

    tracing::info!(
        "PocketFilm v{} starting (ffmpeg={}, ffprobe={}, transcode={})",
        env!("CARGO_PKG_VERSION"),
        ffmpeg_available,
        ffprobe_available,
        config.enable_transcode
    );

    if config.scan_on_startup {
        let cfg_scan = config.clone();
        let db_scan = db.clone();
        tokio::spawn(async move {
            match media::scanner::scan_libraries(&cfg_scan, &db_scan, ffprobe_available).await {
                Ok(report) => tracing::info!(
                    "Startup scan complete: {} files ({} added, {} updated, {} ms)",
                    report.scanned_files,
                    report.added,
                    report.updated,
                    report.duration_ms
                ),
                Err(e) => tracing::warn!("Startup scan failed: {:?}", e),
            }
        });
    }

    let state = AppState {
        config: Arc::new(config.clone()),
        db,
        metrics: PerformanceMetrics::new(),
        rate_limiter: AuthRateLimiter::new(8, 300, 300),
        ffmpeg_available,
        ffprobe_available,
        thumb_semaphore: Arc::new(tokio::sync::Semaphore::new(2)),
    };

    let app = build_router(state);
    let listener = bind_listener(&config.host, config.port).await;

    let bound = listener
        .local_addr()
        .unwrap_or_else(|_| SocketAddr::from(([0, 0, 0, 0], config.port)));
    tracing::info!("PocketFilm listening on http://{}", bound);
    let candidates = monitoring::lan_ip_candidates();
    if candidates.is_empty() {
        tracing::warn!(
            "No LAN address detected (Wi-Fi off or not connected yet?). \
             The server is running; its address will appear in /api/health once a network is up."
        );
    } else {
        for ip in &candidates {
            tracing::info!("  Reach it at http://{}:{}", ip, config.port);
        }
    }

    if let Err(e) = axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
    {
        tracing::error!("Server error: {}", e);
        std::process::exit(1);
    }

    tracing::info!("PocketFilm shut down gracefully.");
}

/// Binds the configured host:port. If the configured address cannot be
/// resolved or bound (e.g. POCKETFILM_HOST is a stale DHCP address from
/// before a Wi-Fi reconnect), fall back to 0.0.0.0 so the server still
/// starts on every interface instead of dying at startup.
async fn bind_listener(host: &str, port: u16) -> tokio::net::TcpListener {
    let fallback = SocketAddr::from(([0, 0, 0, 0], port));

    let configured = match monitoring::resolve_socket_addr(host, port) {
        Some(addr) => addr,
        None => {
            tracing::warn!(
                "POCKETFILM_HOST '{}' could not be resolved; binding {} instead.",
                host,
                fallback
            );
            return bind_or_exit(fallback, port).await;
        }
    };

    match tokio::net::TcpListener::bind(configured).await {
        Ok(listener) => listener,
        Err(e) if configured != fallback => {
            tracing::warn!(
                "Could not bind {} ({}); binding {} instead so LAN/Tailscale access keeps working.",
                configured,
                e,
                fallback
            );
            bind_or_exit(fallback, port).await
        }
        Err(e) => {
            tracing::error!(
                "Failed to bind {}: {}. Is PocketFilm already running on this port?",
                configured,
                e
            );
            std::process::exit(1);
        }
    }
}

async fn bind_or_exit(addr: SocketAddr, port: u16) -> tokio::net::TcpListener {
    match tokio::net::TcpListener::bind(addr).await {
        Ok(listener) => listener,
        Err(e) => {
            tracing::error!(
                "Failed to bind {}: {}. Is PocketFilm already running on port {}?",
                addr,
                e,
                port
            );
            std::process::exit(1);
        }
    }
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}
