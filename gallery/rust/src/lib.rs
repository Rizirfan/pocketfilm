pub mod cache;
pub mod database;
pub mod errors;
pub mod indexing;
pub mod metadata;
pub mod search;
pub mod server_client;
pub mod thumbnails;

use crate::database::Database;
use crate::errors::CoreResult;
use crate::indexing::{
    compute_storage_breakdown, delete_media_by_ids, reconcile_missing_media, sync_device_albums,
    upsert_media_batch, IncrementalUpsertStats,
};
use crate::metadata::{
    AlbumRecord, IndexedStorageBreakdown, MediaRecord, ServerConnectionRecord, TrashRecord,
};
use crate::search::{query_media, SearchPage, SearchQuery};
use crate::server_client::{
    DownloadResult, PocketNodeClient, RemoteAlbumItem, RemoteMediaListResponse,
    RemoteStorageSummary,
};
use jni::objects::{JClass, JString};
use jni::sys::jstring;
use jni::JNIEnv;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

static CORE_DB: OnceLock<Mutex<Option<Database>>> = OnceLock::new();
static TOKIO_RT: OnceLock<tokio::runtime::Runtime> = OnceLock::new();

fn db_slot() -> &'static Mutex<Option<Database>> {
    CORE_DB.get_or_init(|| Mutex::new(None))
}

fn runtime() -> &'static tokio::runtime::Runtime {
    TOKIO_RT.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .expect("create tokio runtime")
    })
}

pub fn init_database_at(path: &Path) -> CoreResult<()> {
    let db = Database::open(path)?;
    let mut guard = db_slot().lock().expect("db mutex poisoned");
    *guard = Some(db);
    Ok(())
}

pub fn with_db<F, T>(f: F) -> CoreResult<T>
where
    F: FnOnce(&mut Database) -> CoreResult<T>,
{
    let mut guard = db_slot().lock().expect("db mutex poisoned");
    let db = guard
        .as_mut()
        .ok_or_else(|| errors::CoreError::Validation("Core SQLite database is not initialized".to_string()))?;
    f(db)
}

fn json_ok<T: serde::Serialize>(val: &T) -> String {
    serde_json::to_string(&serde_json::json!({ "ok": true, "data": val }))
        .unwrap_or_else(|e| format!(r#"{{"ok":false,"error":"{e}"}}"#))
}

fn json_err(err: &dyn std::fmt::Display) -> String {
    serde_json::to_string(&serde_json::json!({ "ok": false, "error": err.to_string() }))
        .unwrap_or_else(|_| r#"{"ok":false,"error":"serialization error"}"#.to_string())
}

fn to_jstring(env: &mut JNIEnv, s: String) -> jstring {
    env.new_string(s)
        .map(|js| js.into_raw())
        .unwrap_or(std::ptr::null_mut())
}

fn read_jstring(env: &mut JNIEnv, s: JString) -> Result<String, String> {
    env.get_string(&s)
        .map(|j| j.into())
        .map_err(|e| e.to_string())
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_initDatabase(
    mut env: JNIEnv,
    _class: JClass,
    db_path: JString,
) -> jstring {
    let res = read_jstring(&mut env, db_path).and_then(|p| {
        init_database_at(Path::new(&p)).map_err(|e| e.to_string())
    });
    match res {
        Ok(()) => to_jstring(&mut env, json_ok(&true)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_upsertMediaBatch(
    mut env: JNIEnv,
    _class: JClass,
    records_json: JString,
) -> jstring {
    let out = (|| -> CoreResult<IncrementalUpsertStats> {
        let raw = read_jstring(&mut env, records_json).map_err(errors::CoreError::Validation)?;
        let records: Vec<MediaRecord> = serde_json::from_str(&raw)?;
        with_db(|db| upsert_media_batch(db.conn_mut(), &records))
    })();
    match out {
        Ok(stats) => to_jstring(&mut env, json_ok(&stats)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_reconcileMissingMedia(
    mut env: JNIEnv,
    _class: JClass,
    active_ids_json: JString,
) -> jstring {
    let out = (|| -> CoreResult<usize> {
        let raw = read_jstring(&mut env, active_ids_json).map_err(errors::CoreError::Validation)?;
        let ids: Vec<String> = serde_json::from_str(&raw)?;
        with_db(|db| reconcile_missing_media(db.conn_mut(), &ids))
    })();
    match out {
        Ok(removed) => to_jstring(&mut env, json_ok(&removed)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_deleteMediaByIds(
    mut env: JNIEnv,
    _class: JClass,
    ids_json: JString,
) -> jstring {
    let out = (|| -> CoreResult<usize> {
        let raw = read_jstring(&mut env, ids_json).map_err(errors::CoreError::Validation)?;
        let ids: Vec<String> = serde_json::from_str(&raw)?;
        with_db(|db| delete_media_by_ids(db.conn_mut(), &ids))
    })();
    match out {
        Ok(removed) => to_jstring(&mut env, json_ok(&removed)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_syncAlbums(
    mut env: JNIEnv,
    _class: JClass,
    albums_json: JString,
) -> jstring {
    let out = (|| -> CoreResult<Vec<AlbumRecord>> {
        let raw = read_jstring(&mut env, albums_json).map_err(errors::CoreError::Validation)?;
        let albums: Vec<AlbumRecord> = serde_json::from_str(&raw)?;
        with_db(|db| {
            sync_device_albums(db.conn_mut(), &albums)?;
            db.list_albums()
        })
    })();
    match out {
        Ok(albums) => to_jstring(&mut env, json_ok(&albums)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_queryMedia(
    mut env: JNIEnv,
    _class: JClass,
    query_json: JString,
) -> jstring {
    let out = (|| -> CoreResult<SearchPage> {
        let raw = read_jstring(&mut env, query_json).map_err(errors::CoreError::Validation)?;
        let q: SearchQuery = serde_json::from_str(&raw)?;
        with_db(|db| query_media(db.conn(), &q))
    })();
    match out {
        Ok(page) => to_jstring(&mut env, json_ok(&page)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_toggleFavorite(
    mut env: JNIEnv,
    _class: JClass,
    media_id: JString,
) -> jstring {
    let out = (|| -> CoreResult<bool> {
        let id = read_jstring(&mut env, media_id).map_err(errors::CoreError::Validation)?;
        with_db(|db| db.toggle_favorite(&id))
    })();
    match out {
        Ok(is_fav) => to_jstring(&mut env, json_ok(&is_fav)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_getStorageBreakdown(
    mut env: JNIEnv,
    _class: JClass,
    largest_limit: jni::sys::jint,
) -> jstring {
    let out = with_db(|db| compute_storage_breakdown(db.conn(), largest_limit.max(1) as usize));
    match out {
        Ok(summary) => to_jstring(&mut env, json_ok::<IndexedStorageBreakdown>(&summary)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_saveServerConnection(
    mut env: JNIEnv,
    _class: JClass,
    record_json: JString,
) -> jstring {
    let out = (|| -> CoreResult<Vec<ServerConnectionRecord>> {
        let raw = read_jstring(&mut env, record_json).map_err(errors::CoreError::Validation)?;
        let record: ServerConnectionRecord = serde_json::from_str(&raw)?;
        with_db(|db| {
            db.upsert_server_connection(&record)?;
            db.list_server_connections()
        })
    })();
    match out {
        Ok(list) => to_jstring(&mut env, json_ok(&list)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_createCustomAlbum(
    mut env: JNIEnv,
    _class: JClass,
    album_id: JString,
    name: JString,
) -> jstring {
    let out = (|| -> CoreResult<AlbumRecord> {
        let aid = read_jstring(&mut env, album_id).map_err(errors::CoreError::Validation)?;
        let title = read_jstring(&mut env, name).map_err(errors::CoreError::Validation)?;
        with_db(|db| db.create_custom_album(&aid, &title))
    })();
    match out {
        Ok(album) => to_jstring(&mut env, json_ok(&album)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_addMediaToCustomAlbum(
    mut env: JNIEnv,
    _class: JClass,
    album_id: JString,
    media_ids_json: JString,
) -> jstring {
    let out = (|| -> CoreResult<i64> {
        let aid = read_jstring(&mut env, album_id).map_err(errors::CoreError::Validation)?;
        let raw = read_jstring(&mut env, media_ids_json).map_err(errors::CoreError::Validation)?;
        let ids: Vec<String> = serde_json::from_str(&raw)?;
        with_db(|db| db.add_media_to_custom_album(&aid, &ids))
    })();
    match out {
        Ok(count) => to_jstring(&mut env, json_ok(&count)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_queryCustomAlbumMedia(
    mut env: JNIEnv,
    _class: JClass,
    album_id: JString,
) -> jstring {
    let out = (|| -> CoreResult<Vec<MediaRecord>> {
        let aid = read_jstring(&mut env, album_id).map_err(errors::CoreError::Validation)?;
        with_db(|db| db.query_custom_album_media(&aid))
    })();
    match out {
        Ok(list) => to_jstring(&mut env, json_ok(&list)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_remoteFetchMediaPage(
    mut env: JNIEnv,
    _class: JClass,
    endpoint: JString,
    token: JString,
    fingerprint: JString,
    limit: jni::sys::jint,
    offset: jni::sys::jint,
) -> jstring {
    let out = (|| -> CoreResult<RemoteMediaListResponse> {
        let ep = read_jstring(&mut env, endpoint).map_err(errors::CoreError::Validation)?;
        let tok = read_jstring(&mut env, token).ok().filter(|s| !s.is_empty());
        let fp = read_jstring(&mut env, fingerprint).ok();
        let client = PocketNodeClient::new(&ep, tok, fp.as_deref())?;
        runtime().block_on(client.fetch_media_page(limit as i64, offset as i64))
    })();
    match out {
        Ok(page) => to_jstring(&mut env, json_ok(&page)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_remoteFetchAlbums(
    mut env: JNIEnv,
    _class: JClass,
    endpoint: JString,
    token: JString,
    fingerprint: JString,
) -> jstring {
    let out = (|| -> CoreResult<Vec<RemoteAlbumItem>> {
        let ep = read_jstring(&mut env, endpoint).map_err(errors::CoreError::Validation)?;
        let tok = read_jstring(&mut env, token).ok().filter(|s| !s.is_empty());
        let fp = read_jstring(&mut env, fingerprint).ok();
        let client = PocketNodeClient::new(&ep, tok, fp.as_deref())?;
        runtime().block_on(client.fetch_albums())
    })();
    match out {
        Ok(albums) => to_jstring(&mut env, json_ok(&albums)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_remoteFetchStorage(
    mut env: JNIEnv,
    _class: JClass,
    endpoint: JString,
    token: JString,
    fingerprint: JString,
) -> jstring {
    let out = (|| -> CoreResult<RemoteStorageSummary> {
        let ep = read_jstring(&mut env, endpoint).map_err(errors::CoreError::Validation)?;
        let tok = read_jstring(&mut env, token).ok().filter(|s| !s.is_empty());
        let fp = read_jstring(&mut env, fingerprint).ok();
        let client = PocketNodeClient::new(&ep, tok, fp.as_deref())?;
        runtime().block_on(client.fetch_storage())
    })();
    match out {
        Ok(summary) => to_jstring(&mut env, json_ok(&summary)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_remoteDownloadMedia(
    mut env: JNIEnv,
    _class: JClass,
    endpoint: JString,
    token: JString,
    fingerprint: JString,
    media_id: JString,
    dest_path: JString,
    expected_sha256: JString,
) -> jstring {
    let out = (|| -> CoreResult<DownloadResult> {
        let ep = read_jstring(&mut env, endpoint).map_err(errors::CoreError::Validation)?;
        let tok = read_jstring(&mut env, token).ok().filter(|s| !s.is_empty());
        let fp = read_jstring(&mut env, fingerprint).ok();
        let mid = read_jstring(&mut env, media_id).map_err(errors::CoreError::Validation)?;
        let dest = read_jstring(&mut env, dest_path).map_err(errors::CoreError::Validation)?;
        let sha = read_jstring(&mut env, expected_sha256).ok().filter(|s| !s.is_empty());
        let client = PocketNodeClient::new(&ep, tok, fp.as_deref())?;
        runtime().block_on(client.download_media_resumable(
            &mid,
            Path::new(&dest),
            sha.as_deref(),
        ))
    })();
    match out {
        Ok(res) => to_jstring(&mut env, json_ok(&res)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_moveToTrash(
    mut env: JNIEnv,
    _class: JClass,
    items_json: JString,
) -> jstring {
    let out = (|| -> CoreResult<usize> {
        let raw = read_jstring(&mut env, items_json).map_err(errors::CoreError::Validation)?;
        let items: Vec<TrashRecord> = serde_json::from_str(&raw)?;
        with_db(|db| db.move_to_trash(&items))
    })();
    match out {
        Ok(count) => to_jstring(&mut env, json_ok(&count)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_listTrash(
    mut env: JNIEnv,
    _class: JClass,
    now_sec: jni::sys::jlong,
) -> jstring {
    let out = with_db(|db| db.list_trash(now_sec));
    match out {
        Ok(list) => to_jstring(&mut env, json_ok(&list)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_removeFromTrash(
    mut env: JNIEnv,
    _class: JClass,
    ids_json: JString,
) -> jstring {
    let out = (|| -> CoreResult<usize> {
        let raw = read_jstring(&mut env, ids_json).map_err(errors::CoreError::Validation)?;
        let ids: Vec<String> = serde_json::from_str(&raw)?;
        with_db(|db| db.remove_from_trash(&ids))
    })();
    match out {
        Ok(removed) => to_jstring(&mut env, json_ok(&removed)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_pocketgallery_nativebridge_RustBridge_purgeExpiredTrash(
    mut env: JNIEnv,
    _class: JClass,
    now_sec: jni::sys::jlong,
) -> jstring {
    let out = with_db(|db| db.purge_expired_trash(now_sec));
    match out {
        Ok(expired) => to_jstring(&mut env, json_ok(&expired)),
        Err(e) => to_jstring(&mut env, json_err(&e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cache::BoundedLruCache;
    use crate::thumbnails::{thumbnail_path, trim_thumbnail_cache};

    fn sample_record(id: &str, name: &str, media_type: &str, size: i64, mod_ts: i64) -> MediaRecord {
        MediaRecord {
            id: id.to_string(),
            content_uri: format!("content://media/external/file/{id}"),
            filename: name.to_string(),
            media_type: media_type.to_string(),
            mime_type: String::new(),
            size_bytes: size,
            width: 1920,
            height: 1080,
            duration: if media_type == "video" { 15000 } else { 0 },
            date_added: mod_ts,
            date_modified: mod_ts,
            album_id: "cam".to_string(),
            album_name: "Camera".to_string(),
            is_favorite: false,
        }
    }

    #[test]
    fn incremental_indexing_reconciliation_and_search_work() {
        let mut db = Database::open_in_memory().expect("open in-memory db");
        let batch = vec![
            sample_record("1", "IMG_001.jpg", "photo", 1_500_000, 100),
            sample_record("2", "VID_002.mp4", "video", 25_000_000, 200),
            sample_record("3", "Screenshot.png", "photo", 500_000, 150),
        ];

        let first = upsert_media_batch(db.conn_mut(), &batch).expect("first upsert");
        assert_eq!(first.inserted_or_updated, 3);

        // Re-upserting unchanged records touches zero rows.
        let second = upsert_media_batch(db.conn_mut(), &batch).expect("noop upsert");
        assert_eq!(second.inserted_or_updated, 0);

        // Favorite item 2 and verify search filter + sort.
        assert!(db.toggle_favorite("2").expect("fav"));
        let fav_page = query_media(
            db.conn(),
            &SearchQuery {
                favorites_only: true,
                ..Default::default()
            },
        )
        .expect("query fav");
        assert_eq!(fav_page.items.len(), 1);
        assert_eq!(fav_page.items[0].id, "2");
        assert!(fav_page.items[0].is_favorite);

        let text_page = query_media(
            db.conn(),
            &SearchQuery {
                text: Some("screen".to_string()),
                ..Default::default()
            },
        )
        .expect("search");
        assert_eq!(text_page.items.len(), 1);
        assert_eq!(text_page.items[0].filename, "Screenshot.png");

        // Storage breakdown separates photo/video counts & largest media.
        let breakdown = compute_storage_breakdown(db.conn(), 2).expect("breakdown");
        assert_eq!(breakdown.photo_count, 2);
        assert_eq!(breakdown.photo_bytes, 2_000_000);
        assert_eq!(breakdown.video_count, 1);
        assert_eq!(breakdown.video_bytes, 25_000_000);
        assert_eq!(breakdown.largest_media[0].id, "2");

        // Reconciliation deletes item 3 when missing from active scan.
        let removed = reconcile_missing_media(
            db.conn_mut(),
            &["1".to_string(), "2".to_string()],
        )
        .expect("reconcile");
        assert_eq!(removed, 1);

        let all_page = query_media(db.conn(), &SearchQuery::default()).expect("all");
        assert_eq!(all_page.items.len(), 2);
    }

    #[test]
    fn bounded_lru_and_thumbnail_trim_enforce_limits() {
        let mut cache = BoundedLruCache::new(2, 2048);
        cache.insert("a".into(), vec![1u8; 600], 600);
        cache.insert("b".into(), vec![2u8; 600], 600);
        assert_eq!(cache.len(), 2);
        let _ = cache.get("a");
        cache.insert("c".into(), vec![3u8; 600], 600);
        assert!(cache.get("b").is_none());
        assert!(cache.get("a").is_some());
        assert!(cache.current_bytes() <= 2048);

        let dir = tempfile::tempdir().expect("tempdir");
        for idx in 0..5 {
            let p = thumbnail_path(dir.path(), &format!("content://media/{idx}"), 360);
            std::fs::write(p, vec![0u8; 1024]).expect("write thumb");
        }
        let remaining = trim_thumbnail_cache(dir.path(), 3000).expect("trim");
        assert!(remaining <= 3000);
    }

    #[test]
    fn server_endpoint_and_fingerprint_normalization() {
        assert_eq!(
            server_client::normalize_endpoint("https://192.168.1.50:8443/").unwrap(),
            "https://192.168.1.50:8443"
        );
        assert!(server_client::normalize_endpoint("ftp://bad").is_err());
        assert_eq!(
            server_client::normalize_fingerprint("SHA256:AA:BB:CC"),
            "aabbcc"
        );
    }

    #[test]
    fn custom_albums_persist_and_resolve_media() {
        let mut db = Database::open_in_memory().expect("open db");
        let batch = vec![
            sample_record("10", "Vacation_1.jpg", "photo", 1_000_000, 300),
            sample_record("11", "Vacation_2.mp4", "video", 4_000_000, 400),
        ];
        upsert_media_batch(db.conn_mut(), &batch).expect("upsert");
        let album = db.create_custom_album("custom_vac", "Vacation").expect("create album");
        assert_eq!(album.name, "Vacation");
        assert!(album.is_custom);

        let count = db
            .add_media_to_custom_album("custom_vac", &["10".into(), "11".into()])
            .expect("add to album");
        assert_eq!(count, 2);

        let items = db.query_custom_album_media("custom_vac").expect("query album");
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].id, "11");
    }

    #[test]
    fn trash_expires_automatically_after_thirty_days() {
        let mut db = Database::open_in_memory().expect("open db");
        let rec = sample_record("77", "OLD.jpg", "photo", 123_456, 1000);
        upsert_media_batch(db.conn_mut(), &[rec]).expect("upsert");

        let trashed_at = 1_700_000_000i64;
        let thirty_days = 30 * 86_400i64;
        let moved = db
            .move_to_trash(&[TrashRecord {
                id: "77".into(),
                content_uri: "content://media/external/file/77".into(),
                filename: "OLD.jpg".into(),
                media_type: "photo".into(),
                mime_type: "image/jpeg".into(),
                size_bytes: 123_456,
                duration: 0,
                trashed_at,
                expires_at: trashed_at + thirty_days,
            }])
            .expect("move to trash");
        assert_eq!(moved, 1);

        // Before 30 days: still visible in trash, removed from media.
        let active = db.list_trash(trashed_at + 10 * 86_400).expect("list active trash");
        assert_eq!(active.len(), 1);
        let media = query_media(db.conn(), &SearchQuery::default()).expect("query");
        assert_eq!(media.items.len(), 0);

        // At 30 days: purge_expired_trash returns and deletes it.
        let purged = db
            .purge_expired_trash(trashed_at + thirty_days)
            .expect("purge expired");
        assert_eq!(purged.len(), 1);
        assert_eq!(purged[0].id, "77");
        assert_eq!(db.list_trash(trashed_at + thirty_days).unwrap().len(), 0);
    }
}
