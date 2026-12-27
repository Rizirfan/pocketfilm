use crate::errors::{CoreError, CoreResult};
use futures_util::StreamExt;
use reqwest::header::{AUTHORIZATION, RANGE};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, Error as TlsError, RootCertStore, SignatureScheme};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;
use std::sync::Arc;
use tokio::io::AsyncWriteExt;
use url::Url;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteMediaItem {
    pub id: String,
    pub filename: String,
    pub media_type: String,
    pub mime_type: String,
    pub size_bytes: i64,
    #[serde(default)]
    pub width: i64,
    #[serde(default)]
    pub height: i64,
    #[serde(default)]
    pub duration_ms: i64,
    #[serde(default)]
    pub date_modified: i64,
    #[serde(default)]
    pub album_id: Option<String>,
    #[serde(default)]
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteMediaListResponse {
    pub items: Vec<RemoteMediaItem>,
    #[serde(default)]
    pub total: i64,
    #[serde(default)]
    pub has_more: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteAlbumItem {
    pub id: String,
    pub name: String,
    pub media_count: i64,
    #[serde(default)]
    pub cover_media_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStorageSummary {
    pub total_bytes: i64,
    pub used_bytes: i64,
    pub available_bytes: i64,
    #[serde(default)]
    pub photo_bytes: i64,
    #[serde(default)]
    pub video_bytes: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadResult {
    pub output_path: String,
    pub bytes_written: u64,
    pub sha256_hex: String,
    pub resumed: bool,
}

/// Custom TLS verifier that checks an explicit SHA-256 leaf certificate fingerprint
/// (for self-signed LAN / Tailscale PocketNode HTTPS servers), or falls back to WebPKI roots.
#[derive(Debug)]
struct PinnedFingerprintVerifier {
    expected_sha256_hex: Option<String>,
    webpki: Arc<rustls::client::WebPkiServerVerifier>,
}

impl PinnedFingerprintVerifier {
    fn new(expected_fingerprint: Option<&str>) -> CoreResult<Self> {
        let mut root_store = RootCertStore::empty();
        root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let webpki = rustls::client::WebPkiServerVerifier::builder_with_provider(
            Arc::new(root_store),
            provider,
        )
        .build()
        .map_err(|e| CoreError::Network(e.to_string()))?;

        let normalized = expected_fingerprint
            .map(normalize_fingerprint)
            .filter(|s| !s.is_empty());

        Ok(Self {
            expected_sha256_hex: normalized,
            webpki,
        })
    }
}

impl ServerCertVerifier for PinnedFingerprintVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp_response: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, TlsError> {
        if let Some(expected) = &self.expected_sha256_hex {
            let actual = hex::encode(Sha256::digest(end_entity.as_ref()));
            if &actual == expected {
                return Ok(ServerCertVerified::assertion());
            }
            return Err(TlsError::General(format!(
                "Pinned certificate fingerprint mismatch: expected {expected}, got {actual}"
            )));
        }

        self.webpki
            .verify_server_cert(end_entity, intermediates, server_name, ocsp_response, now)
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        self.webpki.verify_tls12_signature(message, cert, dss)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        self.webpki.verify_tls13_signature(message, cert, dss)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.webpki.supported_verify_schemes()
    }
}

pub fn normalize_fingerprint(raw: &str) -> String {
    raw.trim()
        .trim_start_matches("sha256:")
        .trim_start_matches("SHA256:")
        .replace(':', "")
        .to_ascii_lowercase()
}

pub fn normalize_endpoint(raw: &str) -> CoreResult<String> {
    let parsed = Url::parse(raw.trim()).map_err(|e| CoreError::Validation(e.to_string()))?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err(CoreError::Validation(
            "Server endpoint must use https:// or http://".to_string(),
        ));
    }
    Ok(parsed.as_str().trim_end_matches('/').to_string())
}

pub struct PocketNodeClient {
    base_url: String,
    token: Option<String>,
    http: reqwest::Client,
}

impl PocketNodeClient {
    pub fn new(
        endpoint: &str,
        token: Option<String>,
        pinned_fingerprint: Option<&str>,
    ) -> CoreResult<Self> {
        let base_url = normalize_endpoint(endpoint)?;
        let verifier = Arc::new(PinnedFingerprintVerifier::new(pinned_fingerprint)?);
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let tls_config = ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|e| CoreError::Network(e.to_string()))?
            .dangerous()
            .with_custom_certificate_verifier(verifier)
            .with_no_client_auth();

        let http = reqwest::Client::builder()
            .use_preconfigured_tls(tls_config)
            .timeout(std::time::Duration::from_secs(30))
            .build()?;

        Ok(Self {
            base_url,
            token,
            http,
        })
    }

    fn auth_header(&self) -> Option<String> {
        self.token
            .as_ref()
            .filter(|t| !t.trim().is_empty())
            .map(|t| format!("Bearer {}", t.trim()))
    }

    pub async fn fetch_media_page(
        &self,
        limit: i64,
        offset: i64,
    ) -> CoreResult<RemoteMediaListResponse> {
        let url = format!("{}/api/v1/media?limit={}&offset={}", self.base_url, limit, offset);
        let mut req = self.http.get(url);
        if let Some(auth) = self.auth_header() {
            req = req.header(AUTHORIZATION, auth);
        }
        let resp = req.send().await?.error_for_status()?;
        Ok(resp.json::<RemoteMediaListResponse>().await?)
    }

    pub async fn fetch_media_detail(&self, id: &str) -> CoreResult<RemoteMediaItem> {
        let url = format!("{}/api/v1/media/{}", self.base_url, id);
        let mut req = self.http.get(url);
        if let Some(auth) = self.auth_header() {
            req = req.header(AUTHORIZATION, auth);
        }
        let resp = req.send().await?.error_for_status()?;
        Ok(resp.json::<RemoteMediaItem>().await?)
    }

    pub async fn fetch_albums(&self) -> CoreResult<Vec<RemoteAlbumItem>> {
        let url = format!("{}/api/v1/albums", self.base_url);
        let mut req = self.http.get(url);
        if let Some(auth) = self.auth_header() {
            req = req.header(AUTHORIZATION, auth);
        }
        let resp = req.send().await?.error_for_status()?;
        Ok(resp.json::<Vec<RemoteAlbumItem>>().await?)
    }

    pub async fn fetch_storage(&self) -> CoreResult<RemoteStorageSummary> {
        let url = format!("{}/api/v1/storage", self.base_url);
        let mut req = self.http.get(url);
        if let Some(auth) = self.auth_header() {
            req = req.header(AUTHORIZATION, auth);
        }
        let resp = req.send().await?.error_for_status()?;
        Ok(resp.json::<RemoteStorageSummary>().await?)
    }

    /// Downloads original media with `.part` HTTP Range resume support and SHA-256 verification.
    pub async fn download_media_resumable(
        &self,
        id: &str,
        dest_path: &Path,
        expected_sha256: Option<&str>,
    ) -> CoreResult<DownloadResult> {
        if let Some(parent) = dest_path.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        let part_path = dest_path.with_extension("part");
        let existing_len = match tokio::fs::metadata(&part_path).await {
            Ok(meta) => meta.len(),
            Err(_) => 0,
        };

        let url = format!("{}/api/v1/media/{}/download", self.base_url, id);
        let mut req = self.http.get(url);
        if let Some(auth) = self.auth_header() {
            req = req.header(AUTHORIZATION, auth);
        }
        if existing_len > 0 {
            req = req.header(RANGE, format!("bytes={existing_len}-"));
        }

        let resp = req.send().await?;
        let status = resp.status();
        if !status.is_success() {
            return Err(CoreError::Network(format!("Download HTTP {status}")));
        }

        let resumed = status == reqwest::StatusCode::PARTIAL_CONTENT && existing_len > 0;
        let mut file = if resumed {
            tokio::fs::OpenOptions::new()
                .append(true)
                .open(&part_path)
                .await?
        } else {
            tokio::fs::File::create(&part_path).await?
        };

        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let bytes = chunk?;
            file.write_all(&bytes).await?;
        }
        file.flush().await?;
        drop(file);

        // Hash the complete file for integrity verification.
        let data = tokio::fs::read(&part_path).await?;
        let actual_sha256 = hex::encode(Sha256::digest(&data));
        let total_bytes = data.len() as u64;

        if let Some(expected) = expected_sha256 {
            let norm_expected = expected.trim().to_ascii_lowercase();
            if !norm_expected.is_empty() && actual_sha256 != norm_expected {
                let _ = tokio::fs::remove_file(&part_path).await;
                return Err(CoreError::Validation(format!(
                    "Download integrity check failed: expected {norm_expected}, got {actual_sha256}"
                )));
            }
        }

        tokio::fs::rename(&part_path, dest_path).await?;
        Ok(DownloadResult {
            output_path: dest_path.to_string_lossy().to_string(),
            bytes_written: total_bytes,
            sha256_hex: actual_sha256,
            resumed,
        })
    }
}
