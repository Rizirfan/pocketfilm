use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub role: String,
    pub is_active: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_login_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct UserWithHash {
    pub user: User,
    pub password_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserPreferences {
    pub user_id: String,
    pub preferred_audio_lang: String,
    pub preferred_subtitle_lang: String,
    pub subtitles_enabled: bool,
    pub default_playback_speed: f64,
    pub preferred_quality: String,
    pub autoplay_next: bool,
    pub reduced_motion: bool,
}

impl Default for UserPreferences {
    fn default() -> Self {
        Self {
            user_id: String::new(),
            preferred_audio_lang: "en".to_string(),
            preferred_subtitle_lang: "en".to_string(),
            subtitles_enabled: false,
            default_playback_speed: 1.0,
            preferred_quality: "auto".to_string(),
            autoplay_next: true,
            reduced_motion: false,
        }
    }
}

/// Public movie summary used in carousels, grids, and search results.
/// Never exposes server filesystem paths.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MovieSummary {
    pub id: String,
    pub title: String,
    pub release_year: Option<i32>,
    pub duration_secs: f64,
    pub container: String,
    pub video_codec: String,
    pub width: i32,
    pub height: i32,
    pub fps: f64,
    pub is_hdr10: bool,
    pub primary_audio_codec: String,
    pub primary_audio_channels: i32,
    pub has_poster: bool,
    pub has_backdrop: bool,
    pub hls_ready: bool,
    pub rating: Option<f64>,
    pub genres: Vec<String>,
    pub progress_secs: Option<f64>,
    pub completed: bool,
    pub added_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaTrack {
    pub id: i64,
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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubtitleTrack {
    pub id: String,
    pub source: String,
    pub stream_index: Option<i32>,
    pub format: String,
    pub language: String,
    pub label: String,
    pub is_default: bool,
    pub is_forced: bool,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MovieDetail {
    pub id: String,
    pub title: String,
    pub overview: String,
    pub release_year: Option<i32>,
    pub duration_secs: f64,
    pub container: String,
    pub mime_type: String,
    pub file_size: u64,
    pub video_codec: String,
    pub video_profile: String,
    pub width: i32,
    pub height: i32,
    pub fps: f64,
    pub bitrate_bps: i64,
    pub is_hdr10: bool,
    pub color_transfer: String,
    pub primary_audio_codec: String,
    pub primary_audio_channels: i32,
    pub has_poster: bool,
    pub has_backdrop: bool,
    pub hls_ready: bool,
    pub rating: Option<f64>,
    pub play_count: i64,
    pub genres: Vec<String>,
    pub tracks: Vec<MediaTrack>,
    pub subtitles: Vec<SubtitleTrack>,
    pub progress: Option<PlaybackProgress>,
    pub next_movie_id: Option<String>,
    pub added_at: i64,
}

/// Internal record containing the validated filesystem path (never serialized to clients).
#[derive(Debug, Clone)]
pub struct MovieFileRecord {
    pub id: String,
    pub file_path: String,
    pub mime_type: String,
    pub container: String,
    pub video_codec: String,
    pub video_profile: String,
    pub primary_audio_codec: String,
    pub primary_audio_channels: i32,
    pub width: i32,
    pub height: i32,
    pub fps: f64,
    pub duration_secs: f64,
    pub file_size: u64,
    pub is_hdr10: bool,
    pub hls_ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybackProgress {
    pub movie_id: String,
    pub position_secs: f64,
    pub duration_secs: f64,
    pub completed: bool,
    pub selected_audio_track: Option<i32>,
    pub selected_subtitle_id: Option<String>,
    pub selected_quality: Option<String>,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenreInfo {
    pub name: String,
    pub slug: String,
    pub movie_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HlsJob {
    pub movie_id: String,
    pub status: String,
    pub progress: f64,
    pub profiles: Vec<String>,
    pub error_message: Option<String>,
    pub started_at: Option<i64>,
    pub finished_at: Option<i64>,
    pub updated_at: i64,
}
