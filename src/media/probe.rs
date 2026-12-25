use serde::Deserialize;
use std::path::Path;
use std::process::Command;

#[derive(Debug, Clone, Default)]
pub struct ProbeResult {
    pub container: String,
    pub duration_secs: f64,
    pub bitrate_bps: i64,
    pub video_codec: String,
    pub video_profile: String,
    pub width: i32,
    pub height: i32,
    pub fps: f64,
    pub is_hdr10: bool,
    pub color_transfer: String,
    pub primary_audio_codec: String,
    pub primary_audio_channels: i32,
    pub title_tag: Option<String>,
    pub year_tag: Option<i32>,
    pub tracks: Vec<ProbedTrack>,
}

#[derive(Debug, Clone)]
pub struct ProbedTrack {
    pub stream_index: i32,
    pub track_type: String,
    pub codec: String,
    pub profile: String,
    pub language: String,
    pub title: String,
    pub channels: i32,
    pub channel_layout: String,
    pub sample_rate: i32,
    pub width: i32,
    pub height: i32,
    pub fps: f64,
    pub bitrate_bps: i64,
    pub is_default: bool,
    pub is_forced: bool,
    pub is_hdr10: bool,
}

#[derive(Deserialize)]
struct FfprobeOutput {
    #[serde(default)]
    format: Option<FfprobeFormat>,
    #[serde(default)]
    streams: Vec<FfprobeStream>,
}

#[derive(Deserialize)]
struct FfprobeFormat {
    format_name: Option<String>,
    duration: Option<String>,
    bit_rate: Option<String>,
    #[serde(default)]
    tags: std::collections::HashMap<String, String>,
}

#[derive(Deserialize)]
struct FfprobeStream {
    index: Option<i32>,
    codec_type: Option<String>,
    codec_name: Option<String>,
    profile: Option<String>,
    width: Option<i32>,
    height: Option<i32>,
    channels: Option<i32>,
    channel_layout: Option<String>,
    sample_rate: Option<String>,
    bit_rate: Option<String>,
    r_frame_rate: Option<String>,
    avg_frame_rate: Option<String>,
    color_transfer: Option<String>,
    pix_fmt: Option<String>,
    #[serde(default)]
    disposition: Option<FfprobeDisposition>,
    #[serde(default)]
    tags: std::collections::HashMap<String, String>,
}

#[derive(Deserialize)]
struct FfprobeDisposition {
    #[serde(default)]
    default: i32,
    #[serde(default)]
    forced: i32,
}

fn parse_fps(raw: Option<&str>) -> f64 {
    let Some(s) = raw else {
        return 0.0;
    };
    if let Some((num, den)) = s.split_once('/') {
        let n: f64 = num.parse().unwrap_or(0.0);
        let d: f64 = den.parse().unwrap_or(1.0);
        if d > 0.0 {
            return ((n / d) * 100.0).round() / 100.0;
        }
    }
    s.parse::<f64>().unwrap_or(0.0)
}

fn get_tag_ci(tags: &std::collections::HashMap<String, String>, key: &str) -> Option<String> {
    tags.iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(key))
        .map(|(_, v)| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// Inspects a media file via `ffprobe` without shell interpolation.
pub fn probe_file(ffprobe_bin: &str, path: &Path) -> Result<ProbeResult, String> {
    let output = Command::new(ffprobe_bin)
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(path)
        .output()
        .map_err(|e| format!("failed to execute ffprobe: {}", e))?;

    if !output.status.success() {
        return Err(format!("ffprobe exited with status {}", output.status));
    }

    let parsed: FfprobeOutput = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("failed to parse ffprobe json: {}", e))?;

    let mut result = ProbeResult::default();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        result.container = ext.to_ascii_lowercase();
    }

    if let Some(fmt) = parsed.format {
        if let Some(name) = fmt.format_name {
            if result.container.is_empty() {
                result.container = name.split(',').next().unwrap_or("").to_string();
            }
        }
        result.duration_secs = fmt
            .duration
            .as_deref()
            .and_then(|d| d.parse::<f64>().ok())
            .unwrap_or(0.0);
        result.bitrate_bps = fmt
            .bit_rate
            .as_deref()
            .and_then(|b| b.parse::<i64>().ok())
            .unwrap_or(0);
        result.title_tag = get_tag_ci(&fmt.tags, "title");
        result.year_tag = get_tag_ci(&fmt.tags, "date")
            .or_else(|| get_tag_ci(&fmt.tags, "year"))
            .and_then(|s| s.get(0..4).and_then(|y| y.parse::<i32>().ok()));
    }

    let mut primary_video_set = false;
    let mut primary_audio_set = false;

    for s in parsed.streams {
        let track_type = match s.codec_type.as_deref() {
            Some("video") => "video",
            Some("audio") => "audio",
            Some("subtitle") => "subtitle",
            _ => continue,
        };

        let codec = s.codec_name.unwrap_or_default().to_ascii_lowercase();
        let profile = s.profile.unwrap_or_default();
        let language = get_tag_ci(&s.tags, "language").unwrap_or_else(|| "und".to_string());
        let title = get_tag_ci(&s.tags, "title").unwrap_or_default();
        let width = s.width.unwrap_or(0);
        let height = s.height.unwrap_or(0);
        let channels = s.channels.unwrap_or(0);
        let channel_layout = s.channel_layout.unwrap_or_default();
        let sample_rate = s
            .sample_rate
            .as_deref()
            .and_then(|v| v.parse::<i32>().ok())
            .unwrap_or(0);
        let bitrate_bps = s
            .bit_rate
            .as_deref()
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(0);
        let fps = {
            let avg = parse_fps(s.avg_frame_rate.as_deref());
            if avg > 0.0 {
                avg
            } else {
                parse_fps(s.r_frame_rate.as_deref())
            }
        };
        let color_transfer = s.color_transfer.unwrap_or_default();
        let pix_fmt = s.pix_fmt.unwrap_or_default();
        let is_hdr10 = color_transfer.eq_ignore_ascii_case("smpte2084")
            || (pix_fmt.contains("10") && color_transfer.eq_ignore_ascii_case("arib-std-b67"));
        let is_default = s.disposition.as_ref().map(|d| d.default != 0).unwrap_or(false);
        let is_forced = s.disposition.as_ref().map(|d| d.forced != 0).unwrap_or(false);

        if track_type == "video" && !primary_video_set {
            // Skip embedded cover art streams (mjpeg/png).
            if matches!(codec.as_str(), "mjpeg" | "png" | "bmp" | "webp") {
                continue;
            }
            primary_video_set = true;
            result.video_codec = codec.clone();
            result.video_profile = profile.clone();
            result.width = width;
            result.height = height;
            result.fps = fps;
            result.is_hdr10 = is_hdr10;
            result.color_transfer = color_transfer.clone();
        } else if track_type == "audio" && (!primary_audio_set || is_default) {
            primary_audio_set = true;
            result.primary_audio_codec = codec.clone();
            result.primary_audio_channels = channels;
        }

        result.tracks.push(ProbedTrack {
            stream_index: s.index.unwrap_or(0),
            track_type: track_type.to_string(),
            codec,
            profile,
            language,
            title,
            channels,
            channel_layout,
            sample_rate,
            width,
            height,
            fps,
            bitrate_bps,
            is_default,
            is_forced,
            is_hdr10,
        });
    }

    Ok(result)
}
