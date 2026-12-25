use crate::monitoring;
use crate::server::AppState;
use axum::extract::State;
use axum::Json;

pub async fn health(State(state): State<AppState>) -> Json<monitoring::HealthReport> {
    let db_ok = state
        .db
        .call(|conn| {
            let _: i32 = conn.query_row("SELECT 1", [], |r| r.get(0))?;
            Ok(())
        })
        .await
        .is_ok();

    let report = monitoring::build_health_report(
        &state.config,
        db_ok,
        state.ffmpeg_available,
        state.ffprobe_available,
        &state.metrics,
    );
    Json(report)
}
