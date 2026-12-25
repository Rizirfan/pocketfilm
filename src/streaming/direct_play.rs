use crate::error::AppResult;
use crate::performance::{PerformanceMetrics, StreamGuard};
use crate::streaming::range::parse_range_header;
use axum::body::Body;
use axum::response::Response;
use futures_util::stream;
use http::header::{
    ACCEPT_RANGES, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE,
    CONTENT_TYPE, ETAG,
};
use http::{HeaderMap, HeaderValue, StatusCode};
use std::io::SeekFrom;
use std::path::Path;
use std::time::UNIX_EPOCH;
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

struct StreamState {
    file: File,
    remaining: u64,
    chunk_size: usize,
    metrics: PerformanceMetrics,
    _guard: StreamGuard,
}

/// Streams a local file with strict HTTP Range / 206 Partial Content support.
/// Uses bounded async chunk reads so full movies are NEVER loaded into RAM,
/// and dropping the response body immediately closes the file handle on disconnect.
pub async fn stream_file(
    path: &Path,
    mime_type: &str,
    request_headers: &HeaderMap,
    chunk_size: usize,
    metrics: PerformanceMetrics,
) -> AppResult<Response> {
    let mut file = File::open(path).await?;
    let metadata = file.metadata().await?;
    let total_len = metadata.len();

    let mtime_secs = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let etag = format!("\"{:x}-{:x}\"", total_len, mtime_secs);

    let range_header = request_headers
        .get(http::header::RANGE)
        .and_then(|v| v.to_str().ok());

    let range = parse_range_header(range_header, total_len)?;
    let (status, start, content_len) = match range {
        Some(r) => (StatusCode::PARTIAL_CONTENT, r.start, r.len()),
        None => (StatusCode::OK, 0, total_len),
    };

    if start > 0 {
        file.seek(SeekFrom::Start(start)).await?;
    }

    let guard = metrics.enter_stream();
    let state = StreamState {
        file,
        remaining: content_len,
        chunk_size: chunk_size.clamp(32 * 1024, 1024 * 1024),
        metrics,
        _guard: guard,
    };

    let body_stream = stream::unfold(state, |mut st| async move {
        if st.remaining == 0 {
            return None;
        }
        let to_read = st.remaining.min(st.chunk_size as u64) as usize;
        let mut buf = vec![0u8; to_read];
        match st.file.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => {
                buf.truncate(n);
                st.remaining -= n as u64;
                st.metrics.add_stream_bytes(n as u64);
                Some((Ok::<_, std::io::Error>(buf), st))
            }
            Err(e) => Some((Err(e), st)),
        }
    });

    let mut resp = Response::builder()
        .status(status)
        .header(CONTENT_TYPE, mime_type)
        // Streamed playback only — never offered as a file download.
        .header(CONTENT_DISPOSITION, "inline")
        .header(ACCEPT_RANGES, "bytes")
        .header(CONTENT_LENGTH, content_len.to_string())
        .header(CACHE_CONTROL, "private, no-transform, max-age=3600")
        .header(ETAG, HeaderValue::from_str(&etag).unwrap_or_else(|_| HeaderValue::from_static("")));

    if let Some(r) = range {
        resp = resp.header(
            CONTENT_RANGE,
            format!("bytes {}-{}/{}", r.start, r.end, total_len),
        );
    }

    Ok(resp
        .body(Body::from_stream(body_stream))
        .expect("valid streaming response"))
}
