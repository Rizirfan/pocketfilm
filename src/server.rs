use crate::auth::rate_limit::AuthRateLimiter;
use crate::config::Config;
use crate::database::Database;
use crate::performance::PerformanceMetrics;
use crate::routes;
use axum::extract::Request;
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::routing::{get, patch, post, put};
use axum::Router;
use http::header::{
    HeaderValue, REFERRER_POLICY, X_CONTENT_TYPE_OPTIONS, X_FRAME_OPTIONS,
};
use http::HeaderName;
use std::sync::Arc;
use tower_http::compression::predicate::{NotForContentType, Predicate, SizeAbove};
use tower_http::compression::CompressionLayer;
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::trace::TraceLayer;

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<Config>,
    pub db: Database,
    pub metrics: PerformanceMetrics,
    pub rate_limiter: AuthRateLimiter,
    pub ffmpeg_available: bool,
    pub ffprobe_available: bool,
    pub thumb_semaphore: Arc<tokio::sync::Semaphore>,
}

async fn request_metrics_and_security_headers(
    axum::extract::State(state): axum::extract::State<AppState>,
    req: Request,
    next: Next,
) -> Response {
    state.metrics.inc_requests();
    let mut resp = next.run(req).await;
    let headers = resp.headers_mut();
    headers.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    headers.insert(X_FRAME_OPTIONS, HeaderValue::from_static("SAMEORIGIN"));
    headers.insert(
        REFERRER_POLICY,
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    headers.insert(
        HeaderName::from_static("permissions-policy"),
        HeaderValue::from_static("camera=(), microphone=(), geolocation=()"),
    );
    resp
}

pub fn build_router(state: AppState) -> Router {
    let api = Router::new()
        // Health & monitoring
        .route("/health", get(routes::health::health))
        // Authentication
        .route("/auth/status", get(routes::auth::status))
        .route("/auth/setup", post(routes::auth::setup))
        .route("/auth/login", post(routes::auth::login))
        .route("/auth/logout", post(routes::auth::logout))
        .route("/auth/me", get(routes::auth::me))
        // Library & metadata
        .route("/home", get(routes::library::home))
        .route("/movies", get(routes::library::list_movies))
        .route("/movies/:id", get(routes::library::movie_detail))
        .route("/movies/:id/plan", post(routes::library::playback_plan))
        .route("/movies/:id/artwork/:kind", get(routes::library::artwork))
        .route("/movies/:id/subtitles/:sub_id", get(routes::streaming::subtitle))
        .route("/genres", get(routes::library::list_genres))
        // Playback progress
        .route(
            "/movies/:id/progress",
            get(routes::progress::get_progress).put(routes::progress::save_progress),
        )
        // Streaming, remux, transcode, and adaptive HLS
        .route("/stream/:id", get(routes::streaming::direct_stream))
        .route("/remux/:id", get(routes::streaming::remux_stream))
        .route("/transcode/:id", get(routes::streaming::transcode_stream))
        .route("/hls/:id/*path", get(routes::streaming::hls_asset))
        // User preferences
        .route(
            "/preferences",
            get(routes::users::get_preferences).put(routes::users::update_preferences),
        )
        // Admin endpoints
        .route("/admin/scan", post(routes::admin::trigger_scan))
        .route("/admin/users", get(routes::users::list_users).post(routes::users::create_user))
        .route("/admin/users/:id", patch(routes::users::update_user))
        .route("/admin/hls/:id", post(routes::admin::start_hls).get(routes::admin::hls_status))
        .route("/admin/preferences", put(routes::users::update_preferences));

    let compress_predicate = SizeAbove::new(1024)
        .and(NotForContentType::IMAGES)
        .and(NotForContentType::const_new("video/"))
        .and(NotForContentType::const_new("audio/"))
        .and(NotForContentType::const_new("application/octet-stream"));

    Router::new()
        .nest("/api", api)
        .route("/", get(routes::static_files::index))
        .route("/index.html", get(routes::static_files::index))
        .route("/player.html", get(routes::static_files::player))
        .route("/*path", get(routes::static_files::asset))
        .layer(RequestBodyLimitLayer::new(1024 * 1024)) // 1 MiB JSON request limit
        .layer(CompressionLayer::new().gzip(true).compress_when(compress_predicate))
        .layer(TraceLayer::new_for_http())
        .layer(middleware::from_fn_with_state(
            state.clone(),
            request_metrics_and_security_headers,
        ))
        .with_state(state)
}
