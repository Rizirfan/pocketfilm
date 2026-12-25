use crate::config::Config;
use crate::performance::{MetricsSnapshot, PerformanceMetrics};
use serde::Serialize;
use std::path::Path;
use std::process::Command;

#[derive(Debug, Clone, Serialize)]
pub struct HealthReport {
    pub status: String,
    pub version: String,
    pub uptime_secs: u64,
    pub database_ok: bool,
    pub media_dirs: Vec<DirStatus>,
    pub ffmpeg_available: bool,
    pub ffprobe_available: bool,
    pub memory_rss_mb: Option<f64>,
    pub thermal_celsius: Option<f64>,
    pub storage_free_mb: Option<u64>,
    pub metrics: MetricsSnapshot,
}

#[derive(Debug, Clone, Serialize)]
pub struct DirStatus {
    pub label: String,
    pub exists: bool,
    pub readable: bool,
}

pub fn check_binary_available(bin: &str) -> bool {
    Command::new(bin)
        .arg("-version")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// Reads process RSS from `/proc/self/status` on Linux/Android Termux.
pub fn read_process_rss_mb() -> Option<f64> {
    #[cfg(target_os = "linux")]
    {
        let content = std::fs::read_to_string("/proc/self/status").ok()?;
        for line in content.lines() {
            if let Some(rest) = line.strip_prefix("VmRSS:") {
                let kb: f64 = rest.split_whitespace().next()?.parse().ok()?;
                return Some((kb / 1024.0 * 10.0).round() / 10.0);
            }
        }
    }
    None
}

/// Best-effort thermal zone read on Linux/Android (returns Celsius if accessible).
pub fn read_thermal_celsius() -> Option<f64> {
    #[cfg(target_os = "linux")]
    {
        for idx in 0..8 {
            let path = format!("/sys/class/thermal/thermal_zone{}/temp", idx);
            if let Ok(raw) = std::fs::read_to_string(path) {
                if let Ok(val) = raw.trim().parse::<f64>() {
                    let c = if val > 1000.0 { val / 1000.0 } else { val };
                    if (0.0..=120.0).contains(&c) {
                        return Some((c * 10.0).round() / 10.0);
                    }
                }
            }
        }
    }
    None
}

/// Checks free disk space using `statvfs` on Unix via `df -Pk` fallback without extra crate deps.
pub fn read_free_disk_mb(path: &Path) -> Option<u64> {
    #[cfg(unix)]
    {
        let output = Command::new("df").arg("-Pk").arg(path).output().ok()?;
        if !output.status.success() {
            return None;
        }
        let text = String::from_utf8_lossy(&output.stdout);
        let line = text.lines().nth(1)?;
        let avail_kb: u64 = line.split_whitespace().nth(3)?.parse().ok()?;
        return Some(avail_kb / 1024);
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        None
    }
}

pub fn build_health_report(
    config: &Config,
    database_ok: bool,
    ffmpeg_available: bool,
    ffprobe_available: bool,
    metrics: &PerformanceMetrics,
) -> HealthReport {
    // Expose only opaque labels ("library-1", "library-2") — never raw server filesystem paths.
    let media_dirs = config
        .media_dirs
        .iter()
        .enumerate()
        .map(|(i, dir)| {
            let exists = dir.exists();
            let readable = exists && std::fs::read_dir(dir).is_ok();
            DirStatus {
                label: format!("library-{}", i + 1),
                exists,
                readable,
            }
        })
        .collect::<Vec<_>>();

    let storage_free_mb = read_free_disk_mb(&config.storage_dir);
    let low_disk = storage_free_mb
        .map(|mb| mb < config.min_free_disk_mb)
        .unwrap_or(false);

    let any_dir_readable = media_dirs.iter().any(|d| d.readable);
    let status = if !database_ok {
        "degraded"
    } else if low_disk || !any_dir_readable {
        "warning"
    } else {
        "healthy"
    };

    let snap = metrics.snapshot();
    HealthReport {
        status: status.to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        uptime_secs: snap.uptime_secs,
        database_ok,
        media_dirs,
        ffmpeg_available,
        ffprobe_available,
        memory_rss_mb: read_process_rss_mb(),
        thermal_celsius: read_thermal_celsius(),
        storage_free_mb,
        metrics: snap,
    }
}
