use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Instant;

/// Tracks active streams, bytes served, request counts, and API latency.
#[derive(Clone)]
pub struct PerformanceMetrics {
    inner: Arc<Inner>,
}

struct Inner {
    started_at: Instant,
    active_streams: AtomicUsize,
    active_transcodes: AtomicUsize,
    total_requests: AtomicU64,
    total_stream_bytes: AtomicU64,
    total_stream_starts: AtomicU64,
    total_direct_play: AtomicU64,
    total_remux: AtomicU64,
    total_transcode: AtomicU64,
    auth_failures: AtomicU64,
    last_scan_duration_ms: AtomicU64,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct MetricsSnapshot {
    pub uptime_secs: u64,
    pub active_streams: usize,
    pub active_transcodes: usize,
    pub total_requests: u64,
    pub total_stream_bytes: u64,
    pub total_stream_starts: u64,
    pub total_direct_play: u64,
    pub total_remux: u64,
    pub total_transcode: u64,
    pub auth_failures: u64,
    pub last_scan_duration_ms: u64,
}

impl Default for PerformanceMetrics {
    fn default() -> Self {
        Self::new()
    }
}

impl PerformanceMetrics {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Inner {
                started_at: Instant::now(),
                active_streams: AtomicUsize::new(0),
                active_transcodes: AtomicUsize::new(0),
                total_requests: AtomicU64::new(0),
                total_stream_bytes: AtomicU64::new(0),
                total_stream_starts: AtomicU64::new(0),
                total_direct_play: AtomicU64::new(0),
                total_remux: AtomicU64::new(0),
                total_transcode: AtomicU64::new(0),
                auth_failures: AtomicU64::new(0),
                last_scan_duration_ms: AtomicU64::new(0),
            }),
        }
    }

    pub fn inc_requests(&self) {
        self.inner.total_requests.fetch_add(1, Ordering::Relaxed);
    }

    pub fn add_stream_bytes(&self, bytes: u64) {
        self.inner.total_stream_bytes.fetch_add(bytes, Ordering::Relaxed);
    }

    pub fn record_playback_mode(&self, mode: &str) {
        self.inner.total_stream_starts.fetch_add(1, Ordering::Relaxed);
        match mode {
            "direct_play" => self.inner.total_direct_play.fetch_add(1, Ordering::Relaxed),
            "remux" => self.inner.total_remux.fetch_add(1, Ordering::Relaxed),
            "transcode" => self.inner.total_transcode.fetch_add(1, Ordering::Relaxed),
            _ => 0,
        };
    }

    pub fn inc_auth_failure(&self) {
        self.inner.auth_failures.fetch_add(1, Ordering::Relaxed);
    }

    pub fn set_last_scan_duration_ms(&self, ms: u64) {
        self.inner.last_scan_duration_ms.store(ms, Ordering::Relaxed);
    }

    pub fn enter_stream(&self) -> StreamGuard {
        self.inner.active_streams.fetch_add(1, Ordering::Relaxed);
        StreamGuard {
            inner: Arc::clone(&self.inner),
            is_transcode: false,
        }
    }

    pub fn enter_transcode(&self) -> StreamGuard {
        self.inner.active_transcodes.fetch_add(1, Ordering::Relaxed);
        StreamGuard {
            inner: Arc::clone(&self.inner),
            is_transcode: true,
        }
    }

    pub fn snapshot(&self) -> MetricsSnapshot {
        MetricsSnapshot {
            uptime_secs: self.inner.started_at.elapsed().as_secs(),
            active_streams: self.inner.active_streams.load(Ordering::Relaxed),
            active_transcodes: self.inner.active_transcodes.load(Ordering::Relaxed),
            total_requests: self.inner.total_requests.load(Ordering::Relaxed),
            total_stream_bytes: self.inner.total_stream_bytes.load(Ordering::Relaxed),
            total_stream_starts: self.inner.total_stream_starts.load(Ordering::Relaxed),
            total_direct_play: self.inner.total_direct_play.load(Ordering::Relaxed),
            total_remux: self.inner.total_remux.load(Ordering::Relaxed),
            total_transcode: self.inner.total_transcode.load(Ordering::Relaxed),
            auth_failures: self.inner.auth_failures.load(Ordering::Relaxed),
            last_scan_duration_ms: self.inner.last_scan_duration_ms.load(Ordering::Relaxed),
        }
    }
}

/// RAII guard that automatically decrements active stream/transcode counts on drop/disconnect.
pub struct StreamGuard {
    inner: Arc<Inner>,
    is_transcode: bool,
}

impl Drop for StreamGuard {
    fn drop(&mut self) {
        if self.is_transcode {
            self.inner.active_transcodes.fetch_sub(1, Ordering::Relaxed);
        } else {
            self.inner.active_streams.fetch_sub(1, Ordering::Relaxed);
        }
    }
}
