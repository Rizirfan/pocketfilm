use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MediaRecord {
    pub id: String,
    pub content_uri: String,
    pub filename: String,
    pub media_type: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub width: i64,
    pub height: i64,
    pub duration: i64,
    pub date_added: i64,
    pub date_modified: i64,
    pub album_id: String,
    #[serde(default)]
    pub album_name: String,
    #[serde(default)]
    pub is_favorite: bool,
}

impl MediaRecord {
    pub fn normalized(mut self) -> Self {
        self.filename = self.filename.trim().to_string();
        if self.filename.is_empty() {
            self.filename = format!("media_{}", self.id);
        }
        let lower_type = self.media_type.trim().to_ascii_lowercase();
        self.media_type = if lower_type == "video" {
            "video".to_string()
        } else {
            "photo".to_string()
        };
        if self.mime_type.trim().is_empty() {
            self.mime_type = if self.media_type == "video" {
                "video/mp4".to_string()
            } else {
                "image/jpeg".to_string()
            };
        }
        if self.album_id.trim().is_empty() {
            self.album_id = "device".to_string();
        }
        if self.album_name.trim().is_empty() {
            self.album_name = "Other".to_string();
        }
        self.size_bytes = self.size_bytes.max(0);
        self.width = self.width.max(0);
        self.height = self.height.max(0);
        self.duration = self.duration.max(0);
        self.date_added = self.date_added.max(0);
        self.date_modified = self.date_modified.max(0);
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AlbumRecord {
    pub id: String,
    pub name: String,
    pub folder_uri: String,
    pub media_count: i64,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub cover_uri: Option<String>,
    #[serde(default)]
    pub date_modified: i64,
    #[serde(default)]
    pub is_custom: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServerConnectionRecord {
    pub id: String,
    pub server_name: String,
    pub endpoint: String,
    pub certificate_fingerprint: String,
    pub connection_metadata: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IndexedStorageBreakdown {
    pub photo_count: i64,
    pub photo_bytes: i64,
    pub video_count: i64,
    pub video_bytes: i64,
    pub other_count: i64,
    pub other_bytes: i64,
    pub largest_media: Vec<MediaRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrashRecord {
    pub id: String,
    pub content_uri: String,
    pub filename: String,
    pub media_type: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub duration: i64,
    pub trashed_at: i64,
    pub expires_at: i64,
}
