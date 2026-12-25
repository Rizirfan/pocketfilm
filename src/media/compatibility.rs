use crate::database::models::MovieFileRecord;
use serde::{Deserialize, Serialize};

/// Client-reported codec and container capabilities derived from browser MediaSource/canPlayType.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ClientCapabilities {
    #[serde(default)]
    pub containers: Vec<String>,
    #[serde(default)]
    pub video_codecs: Vec<String>,
    #[serde(default)]
    pub audio_codecs: Vec<String>,
    #[serde(default)]
    pub max_width: i32,
    #[serde(default)]
    pub max_height: i32,
    #[serde(default)]
    pub supports_hdr10: bool,
    #[serde(default)]
    pub supports_hls: bool,
}

impl Default for ClientCapabilities {
    fn default() -> Self {
        // Conservative baseline for modern mobile/desktop browsers.
        Self {
            containers: vec!["mp4".into(), "m4v".into(), "webm".into()],
            video_codecs: vec!["h264".into(), "vp8".into(), "vp9".into()],
            audio_codecs: vec!["aac".into(), "opus".into(), "mp3".into(), "vorbis".into()],
            max_width: 3840,
            max_height: 2160,
            supports_hdr10: false,
            supports_hls: false,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PlaybackMethod {
    DirectPlay,
    Remux,
    Transcode,
}

#[derive(Debug, Clone, Serialize)]
pub struct PlaybackDecision {
    pub method: PlaybackMethod,
    pub reason: String,
    pub stream_url: String,
    pub mime_type: String,
    pub video_copy: bool,
    pub audio_copy: bool,
    pub hls_available: bool,
    pub hls_url: Option<String>,
    pub requires_ffmpeg: bool,
}

fn contains_ci(list: &[String], needle: &str) -> bool {
    let n = normalize_codec(needle);
    list.iter().any(|item| normalize_codec(item) == n)
}

pub fn normalize_codec(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "avc" | "avc1" | "h264" | "x264" => "h264".to_string(),
        "hevc" | "h265" | "hev1" | "hvc1" | "x265" => "hevc".to_string(),
        "av01" | "av1" => "av1".to_string(),
        "mp4a" | "aac" | "aac_latm" => "aac".to_string(),
        "ac-3" | "ac3" => "ac3".to_string(),
        "ec-3" | "eac3" => "eac3".to_string(),
        "m4v" | "mp4" => "mp4".to_string(),
        "matroska" | "mkv" => "mkv".to_string(),
        "quicktime" | "mov" => "mov".to_string(),
        other => other.to_string(),
    }
}

/// Direct Play-first decision engine.
/// Never assumes that a container guarantees codec compatibility.
pub fn decide_playback(
    movie: &MovieFileRecord,
    caps: &ClientCapabilities,
    enable_transcode: bool,
    ffmpeg_available: bool,
) -> PlaybackDecision {
    let container_ok = !movie.container.is_empty() && contains_ci(&caps.containers, &movie.container);
    let video_ok = movie.video_codec.is_empty() || contains_ci(&caps.video_codecs, &movie.video_codec);
    let audio_ok = movie.primary_audio_codec.is_empty()
        || contains_ci(&caps.audio_codecs, &movie.primary_audio_codec);
    let res_ok = (caps.max_width <= 0 || movie.width <= caps.max_width)
        && (caps.max_height <= 0 || movie.height <= caps.max_height);

    let hls_url = if movie.hls_ready {
        Some(format!("/api/hls/{}/master.m3u8", movie.id))
    } else {
        None
    };

    // 1. Direct Play — original file unchanged.
    if container_ok && video_ok && audio_ok && res_ok {
        return PlaybackDecision {
            method: PlaybackMethod::DirectPlay,
            reason: "Client natively supports container, video, and audio codecs.".to_string(),
            stream_url: format!("/api/stream/{}", movie.id),
            mime_type: movie.mime_type.clone(),
            video_copy: true,
            audio_copy: true,
            hls_available: movie.hls_ready,
            hls_url,
            requires_ffmpeg: false,
        };
    }

    // 2. Direct Stream / Remux — compatible streams inside an unsupported container (e.g. MKV/MOV -> fMP4).
    let can_remux_container = matches!(
        normalize_codec(&movie.video_codec).as_str(),
        "h264" | "hevc" | "av1"
    );
    if !container_ok && video_ok && audio_ok && res_ok && can_remux_container && ffmpeg_available {
        return PlaybackDecision {
            method: PlaybackMethod::Remux,
            reason: format!(
                "Container '{}' unsupported by client; remuxing compatible streams to fragmented MP4 without re-encoding.",
                movie.container
            ),
            stream_url: format!("/api/remux/{}", movie.id),
            mime_type: "video/mp4".to_string(),
            video_copy: true,
            audio_copy: true,
            hls_available: movie.hls_ready,
            hls_url,
            requires_ffmpeg: true,
        };
    }

    // 3. Audio-only or full transcode fallback (only when allowed and ffmpeg is present).
    if enable_transcode && ffmpeg_available {
        let video_copy = video_ok && res_ok && can_remux_container;
        let reason = if video_copy && !audio_ok {
            format!(
                "Audio codec '{}' unsupported by client; copying video stream and transcoding audio to AAC.",
                movie.primary_audio_codec
            )
        } else if !video_ok {
            format!(
                "Video codec '{}' unsupported by client; transcoding to H.264/AAC.",
                movie.video_codec
            )
        } else {
            "Client capability limits exceeded; transcoding to compatible H.264/AAC stream.".to_string()
        };

        let stream_url = if video_copy {
            format!("/api/transcode/{}?video_copy=1", movie.id)
        } else {
            format!("/api/transcode/{}", movie.id)
        };

        return PlaybackDecision {
            method: PlaybackMethod::Transcode,
            reason,
            stream_url,
            mime_type: "video/mp4".to_string(),
            video_copy,
            audio_copy: false,
            hls_available: movie.hls_ready,
            hls_url,
            requires_ffmpeg: true,
        };
    }

    // Last resort: offer Direct Play (client may still attempt native decode).
    PlaybackDecision {
        method: PlaybackMethod::DirectPlay,
        reason: "Transcoding unavailable; falling back to original file delivery.".to_string(),
        stream_url: format!("/api/stream/{}", movie.id),
        mime_type: movie.mime_type.clone(),
        video_copy: true,
        audio_copy: true,
        hls_available: movie.hls_ready,
        hls_url,
        requires_ffmpeg: false,
    }
}
