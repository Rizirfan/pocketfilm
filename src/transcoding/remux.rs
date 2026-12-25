use crate::error::{AppError, AppResult};
use crate::performance::PerformanceMetrics;
use axum::body::Body;
use axum::response::Response;
use futures_util::stream;
use http::header::{CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_TYPE};
use http::StatusCode;
use std::path::Path;
use std::process::Stdio;
use tokio::io::AsyncReadExt;
use tokio::process::Command;

pub struct RemuxOptions {
    pub ffmpeg_bin: String,
    pub start_secs: Option<f64>,
    pub video_copy: bool,
    pub audio_copy: bool,
    pub audio_stream_index: Option<i32>,
    pub chunk_size: usize,
    pub max_height: Option<i32>,
}

/// Spawns FFmpeg to remux (stream copy) or selectively transcode to fragmented MP4.
/// `kill_on_drop(true)` ensures the FFmpeg process terminates immediately if the client disconnects.
pub fn spawn_fmp4_stream(
    input_path: &Path,
    opts: &RemuxOptions,
    metrics: PerformanceMetrics,
) -> AppResult<Response> {
    let mut cmd = Command::new(&opts.ffmpeg_bin);
    cmd.args(["-v", "error", "-nostdin", "-fflags", "+genpts"]);

    if let Some(start) = opts.start_secs {
        if start > 0.5 && start.is_finite() {
            cmd.args(["-ss", &format!("{:.3}", start)]);
        }
    }

    cmd.arg("-i").arg(input_path);
    cmd.args(["-map", "0:v:0"]);

    if let Some(audio_idx) = opts.audio_stream_index {
        cmd.args(["-map", &format!("0:{}", audio_idx)]);
    } else {
        cmd.args(["-map", "0:a:0?"]);
    }

    if opts.video_copy && opts.max_height.is_none() {
        cmd.args(["-c:v", "copy"]);
    } else {
        cmd.args([
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-tune",
            "zerolatency",
            "-crf",
            "24",
            "-pix_fmt",
            "yuv420p",
        ]);
        if let Some(h) = opts.max_height {
            let clamped = h.clamp(240, 2160);
            cmd.args(["-vf", &format!("scale=-2:'min({},ih)'", clamped)]);
        }
    }

    if opts.audio_copy {
        cmd.args(["-c:a", "copy"]);
    } else {
        cmd.args(["-c:a", "aac", "-b:a", "160k", "-ac", "2"]);
    }

    cmd.args([
        "-sn",
        "-max_muxing_queue_size",
        "1024",
        "-movflags",
        "frag_keyframe+empty_moov+default_base_moof",
        "-f",
        "mp4",
        "pipe:1",
    ]);

    cmd.stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);

    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::ServiceUnavailable(format!("FFmpeg unavailable: {}", e)))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AppError::Internal("Failed to capture FFmpeg output.".to_string()))?;

    let guard = metrics.enter_transcode();
    let chunk_size = opts.chunk_size.clamp(32 * 1024, 512 * 1024);

    let body_stream = stream::unfold(
        (child, stdout, chunk_size, metrics, guard),
        |(child, mut out, csize, metrics, guard)| async move {
            let mut buf = vec![0u8; csize];
            match out.read(&mut buf).await {
                Ok(0) => None,
                Ok(n) => {
                    buf.truncate(n);
                    metrics.add_stream_bytes(n as u64);
                    Some((Ok::<_, std::io::Error>(buf), (child, out, csize, metrics, guard)))
                }
                Err(e) => Some((Err(e), (child, out, csize, metrics, guard))),
            }
        },
    );

    Ok(Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, "video/mp4")
        // Streamed playback only — never offered as a file download.
        .header(CONTENT_DISPOSITION, "inline")
        .header(CACHE_CONTROL, "no-store")
        .body(Body::from_stream(body_stream))
        .expect("valid remux response"))
}
