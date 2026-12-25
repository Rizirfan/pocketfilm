use crate::config::Config;
use crate::performance::{MetricsSnapshot, PerformanceMetrics};
use serde::Serialize;
use std::net::{SocketAddr, ToSocketAddrs, UdpSocket};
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
    pub host: String,
    pub port: u16,
    /// Primary detected LAN address (route-based), if any.
    pub lan_ip: Option<String>,
    /// All detected non-loopback local addresses (LAN first, then others such as Tailscale).
    pub lan_ips: Vec<String>,
    pub metrics: MetricsSnapshot,
}

#[derive(Debug, Clone, Serialize)]
pub struct DirStatus {
    pub label: String,
    pub exists: bool,
    pub readable: bool,
}

/// Resolves a configured bind host (IP literal or hostname, IPv4 or IPv6)
/// to a socket address. Returns None if the host cannot be resolved.
pub fn resolve_socket_addr(host: &str, port: u16) -> Option<SocketAddr> {
    (host, port).to_socket_addrs().ok()?.next()
}

fn is_cgnat_or_tailscale(ip: &std::net::IpAddr) -> bool {
    // 100.64.0.0/10 — Tailscale and carrier-grade NAT addresses.
    matches!(ip, std::net::IpAddr::V4(v4) if v4.octets()[0] == 100 && (64..=127).contains(&v4.octets()[1]))
}

/// Best-effort primary LAN IPv4 via the UDP route lookup trick: connecting
/// a UDP socket sends no traffic, it only asks the kernel which local
/// address it would use for the default route (usually wlan0 on a phone).
pub fn local_lan_ip() -> Option<String> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("1.1.1.1:80").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    if ip.is_loopback() || ip.is_unspecified() {
        None
    } else {
        Some(ip.to_string())
    }
}

/// All plausible local addresses to reach this server, LAN addresses first.
/// Combines the route-based primary address with any non-loopback addresses
/// the device hostname resolves to (Linux/Android: /proc/sys/kernel/hostname).
pub fn lan_ip_candidates() -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let push = |ip: std::net::IpAddr, out: &mut Vec<String>| {
        if ip.is_loopback() || ip.is_unspecified() {
            return;
        }
        let s = ip.to_string();
        if !out.contains(&s) {
            out.push(s);
        }
    };

    if let Some(ip) = local_lan_ip() {
        if let Ok(parsed) = ip.parse() {
            push(parsed, &mut out);
        }
    }
    if let Ok(name) = std::fs::read_to_string("/proc/sys/kernel/hostname") {
        let name = name.trim();
        if !name.is_empty() {
            if let Ok(addrs) = format!("{}:80", name).to_socket_addrs() {
                for addr in addrs {
                    push(addr.ip(), &mut out);
                }
            }
        }
    }

    // Ordinary LAN addresses (e.g. 192.168.x.x) before CGNAT/Tailscale ones.
    out.sort_by_key(|s| s.parse().map(|ip| is_cgnat_or_tailscale(&ip)).unwrap_or(false));
    out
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

    let lan_ips = lan_ip_candidates();
    let lan_ip = lan_ips.first().cloned();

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
        host: config.host.clone(),
        port: config.port,
        lan_ip,
        lan_ips,
        metrics: snap,
    }
}
