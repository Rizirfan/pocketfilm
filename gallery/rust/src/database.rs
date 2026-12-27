use crate::errors::CoreResult;
use crate::metadata::{AlbumRecord, ServerConnectionRecord, TrashRecord};
use rusqlite::{params, Connection};
use std::path::Path;

pub struct Database {
    conn: Connection,
}

impl Database {
    pub fn open(path: &Path) -> CoreResult<Self> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        let conn = Connection::open(path)?;
        let db = Self { conn };
        db.configure_and_migrate()?;
        Ok(db)
    }

    pub fn open_in_memory() -> CoreResult<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self { conn };
        db.configure_and_migrate()?;
        Ok(db)
    }

    pub fn conn(&self) -> &Connection {
        &self.conn
    }

    pub fn conn_mut(&mut self) -> &mut Connection {
        &mut self.conn
    }

    fn configure_and_migrate(&self) -> CoreResult<()> {
        self.conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA foreign_keys = ON;
            PRAGMA temp_store = MEMORY;
            PRAGMA cache_size = -8000;

            CREATE TABLE IF NOT EXISTS albums (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                folder_uri TEXT NOT NULL DEFAULT '',
                media_count INTEGER NOT NULL DEFAULT 0,
                kind TEXT NOT NULL DEFAULT 'folder',
                cover_uri TEXT,
                date_modified INTEGER NOT NULL DEFAULT 0,
                is_custom INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS media (
                id TEXT PRIMARY KEY,
                content_uri TEXT NOT NULL UNIQUE,
                filename TEXT NOT NULL,
                media_type TEXT NOT NULL CHECK (media_type IN ('photo', 'video')),
                mime_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL DEFAULT 0,
                width INTEGER NOT NULL DEFAULT 0,
                height INTEGER NOT NULL DEFAULT 0,
                duration INTEGER NOT NULL DEFAULT 0,
                date_added INTEGER NOT NULL DEFAULT 0,
                date_modified INTEGER NOT NULL DEFAULT 0,
                album_id TEXT NOT NULL,
                album_name TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS favorites (
                media_id TEXT PRIMARY KEY,
                created_at INTEGER NOT NULL DEFAULT (unixepoch()),
                FOREIGN KEY (media_id) REFERENCES media(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS album_media (
                album_id TEXT NOT NULL,
                media_id TEXT NOT NULL,
                added_at INTEGER NOT NULL DEFAULT (unixepoch()),
                PRIMARY KEY (album_id, media_id),
                FOREIGN KEY (album_id) REFERENCES albums(id) ON DELETE CASCADE,
                FOREIGN KEY (media_id) REFERENCES media(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS server_connections (
                id TEXT PRIMARY KEY,
                server_name TEXT NOT NULL,
                endpoint TEXT NOT NULL,
                certificate_fingerprint TEXT NOT NULL DEFAULT '',
                connection_metadata TEXT NOT NULL DEFAULT '{}'
            );

            CREATE TABLE IF NOT EXISTS trash (
                id TEXT PRIMARY KEY,
                content_uri TEXT NOT NULL,
                filename TEXT NOT NULL,
                media_type TEXT NOT NULL CHECK (media_type IN ('photo', 'video')),
                mime_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL DEFAULT 0,
                duration INTEGER NOT NULL DEFAULT 0,
                trashed_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_trash_expires_at ON trash(expires_at ASC);

            CREATE INDEX IF NOT EXISTS idx_media_date_modified ON media(date_modified DESC, id DESC);
            CREATE INDEX IF NOT EXISTS idx_media_date_added ON media(date_added DESC, id DESC);
            CREATE INDEX IF NOT EXISTS idx_media_album_id ON media(album_id, date_modified DESC);
            CREATE INDEX IF NOT EXISTS idx_media_type ON media(media_type);
            CREATE INDEX IF NOT EXISTS idx_media_size_bytes ON media(size_bytes DESC);
            CREATE INDEX IF NOT EXISTS idx_media_filename ON media(filename COLLATE NOCASE);
            ",
        )?;
        Ok(())
    }

    pub fn set_setting(&self, key: &str, value: &str) -> CoreResult<()> {
        self.conn.execute(
            "INSERT INTO settings(key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn get_setting(&self, key: &str) -> CoreResult<Option<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT value FROM settings WHERE key = ?1")?;
        let mut rows = stmt.query(params![key])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row.get(0)?))
        } else {
            Ok(None)
        }
    }

    pub fn toggle_favorite(&self, media_id: &str) -> CoreResult<bool> {
        let exists: i64 = self.conn.query_row(
            "SELECT COUNT(1) FROM favorites WHERE media_id = ?1",
            params![media_id],
            |r| r.get(0),
        )?;
        if exists > 0 {
            self.conn.execute(
                "DELETE FROM favorites WHERE media_id = ?1",
                params![media_id],
            )?;
            Ok(false)
        } else {
            self.conn.execute(
                "INSERT OR IGNORE INTO favorites(media_id) VALUES (?1)",
                params![media_id],
            )?;
            Ok(true)
        }
    }

    pub fn list_albums(&self) -> CoreResult<Vec<AlbumRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, folder_uri, media_count, kind, cover_uri, date_modified, is_custom
             FROM albums
             ORDER BY is_custom DESC, media_count DESC, name COLLATE NOCASE ASC",
        )?;
        let iter = stmt.query_map([], |row| {
            Ok(AlbumRecord {
                id: row.get(0)?,
                name: row.get(1)?,
                folder_uri: row.get(2)?,
                media_count: row.get(3)?,
                kind: row.get(4)?,
                cover_uri: row.get(5)?,
                date_modified: row.get(6)?,
                is_custom: row.get::<_, i64>(7)? != 0,
            })
        })?;
        let mut out = Vec::new();
        for item in iter {
            out.push(item?);
        }
        Ok(out)
    }

    pub fn upsert_server_connection(&self, record: &ServerConnectionRecord) -> CoreResult<()> {
        self.conn.execute(
            "INSERT INTO server_connections(id, server_name, endpoint, certificate_fingerprint, connection_metadata)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET
               server_name = excluded.server_name,
               endpoint = excluded.endpoint,
               certificate_fingerprint = excluded.certificate_fingerprint,
               connection_metadata = excluded.connection_metadata",
            params![
                record.id,
                record.server_name,
                record.endpoint,
                record.certificate_fingerprint,
                record.connection_metadata
            ],
        )?;
        Ok(())
    }

    pub fn list_server_connections(&self) -> CoreResult<Vec<ServerConnectionRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, server_name, endpoint, certificate_fingerprint, connection_metadata
             FROM server_connections ORDER BY id ASC",
        )?;
        let iter = stmt.query_map([], |row| {
            Ok(ServerConnectionRecord {
                id: row.get(0)?,
                server_name: row.get(1)?,
                endpoint: row.get(2)?,
                certificate_fingerprint: row.get(3)?,
                connection_metadata: row.get(4)?,
            })
        })?;
        let mut out = Vec::new();
        for row in iter {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn create_custom_album(&mut self, id: &str, name: &str) -> CoreResult<AlbumRecord> {
        let clean = name.trim();
        let final_name = if clean.is_empty() { "Untitled Album" } else { clean };
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        self.conn.execute(
            "INSERT OR IGNORE INTO albums(id, name, folder_uri, media_count, kind, cover_uri, date_modified, is_custom)
             VALUES (?1, ?2, '', 0, 'custom', NULL, ?3, 1)",
            params![id, final_name, now],
        )?;
        Ok(AlbumRecord {
            id: id.to_string(),
            name: final_name.to_string(),
            folder_uri: String::new(),
            media_count: 0,
            kind: "custom".to_string(),
            cover_uri: None,
            date_modified: now,
            is_custom: true,
        })
    }

    pub fn add_media_to_custom_album(
        &mut self,
        album_id: &str,
        media_ids: &[String],
    ) -> CoreResult<i64> {
        let tx = self.conn.transaction()?;
        {
            let mut stmt = tx.prepare(
                "INSERT OR IGNORE INTO album_media(album_id, media_id) VALUES (?1, ?2)",
            )?;
            for mid in media_ids {
                stmt.execute(params![album_id, mid])?;
            }
        }
        let count: i64 = tx.query_row(
            "SELECT COUNT(*) FROM album_media WHERE album_id = ?1",
            params![album_id],
            |r| r.get(0),
        )?;
        let cover: Option<String> = tx
            .query_row(
                "SELECT m.content_uri FROM album_media am
                 JOIN media m ON m.id = am.media_id
                 WHERE am.album_id = ?1
                 ORDER BY am.added_at DESC LIMIT 1",
                params![album_id],
                |r| r.get(0),
            )
            .ok();
        tx.execute(
            "UPDATE albums SET media_count = ?2, cover_uri = ?3 WHERE id = ?1",
            params![album_id, count, cover],
        )?;
        tx.commit()?;
        Ok(count)
    }

    pub fn query_custom_album_media(
        &self,
        album_id: &str,
    ) -> CoreResult<Vec<crate::metadata::MediaRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT m.id, m.content_uri, m.filename, m.media_type, m.mime_type,
                    m.size_bytes, m.width, m.height, m.duration,
                    m.date_added, m.date_modified, m.album_id, m.album_name,
                    CASE WHEN f.media_id IS NOT NULL THEN 1 ELSE 0 END AS is_fav
             FROM album_media am
             JOIN media m ON m.id = am.media_id
             LEFT JOIN favorites f ON f.media_id = m.id
             WHERE am.album_id = ?1
             ORDER BY m.date_modified DESC",
        )?;
        let rows = stmt.query_map(params![album_id], |row| {
            Ok(crate::metadata::MediaRecord {
                id: row.get(0)?,
                content_uri: row.get(1)?,
                filename: row.get(2)?,
                media_type: row.get(3)?,
                mime_type: row.get(4)?,
                size_bytes: row.get(5)?,
                width: row.get(6)?,
                height: row.get(7)?,
                duration: row.get(8)?,
                date_added: row.get(9)?,
                date_modified: row.get(10)?,
                album_id: row.get(11)?,
                album_name: row.get(12)?,
                is_favorite: row.get::<_, i64>(13)? != 0,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn move_to_trash(&mut self, items: &[TrashRecord]) -> CoreResult<usize> {
        if items.is_empty() {
            return Ok(0);
        }
        let tx = self.conn.transaction()?;
        let mut count = 0usize;
        {
            let mut ins = tx.prepare(
                "INSERT INTO trash(id, content_uri, filename, media_type, mime_type, size_bytes, duration, trashed_at, expires_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT(id) DO UPDATE SET
                   content_uri = excluded.content_uri,
                   trashed_at = excluded.trashed_at,
                   expires_at = excluded.expires_at",
            )?;
            let mut del_media = tx.prepare("DELETE FROM media WHERE id = ?1")?;
            for item in items {
                ins.execute(params![
                    item.id,
                    item.content_uri,
                    item.filename,
                    item.media_type,
                    item.mime_type,
                    item.size_bytes,
                    item.duration,
                    item.trashed_at,
                    item.expires_at
                ])?;
                del_media.execute(params![item.id])?;
                count += 1;
            }
        }
        tx.commit()?;
        Ok(count)
    }

    pub fn list_trash(&self, now_sec: i64) -> CoreResult<Vec<TrashRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, content_uri, filename, media_type, mime_type, size_bytes, duration, trashed_at, expires_at
             FROM trash
             WHERE expires_at > ?1
             ORDER BY trashed_at DESC",
        )?;
        let rows = stmt.query_map(params![now_sec], |row| {
            Ok(TrashRecord {
                id: row.get(0)?,
                content_uri: row.get(1)?,
                filename: row.get(2)?,
                media_type: row.get(3)?,
                mime_type: row.get(4)?,
                size_bytes: row.get(5)?,
                duration: row.get(6)?,
                trashed_at: row.get(7)?,
                expires_at: row.get(8)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn remove_from_trash(&mut self, ids: &[String]) -> CoreResult<usize> {
        if ids.is_empty() {
            return Ok(0);
        }
        let tx = self.conn.transaction()?;
        let mut removed = 0usize;
        {
            let mut del = tx.prepare("DELETE FROM trash WHERE id = ?1")?;
            for id in ids {
                removed += del.execute(params![id])?;
            }
        }
        tx.commit()?;
        Ok(removed)
    }

    pub fn purge_expired_trash(&mut self, now_sec: i64) -> CoreResult<Vec<TrashRecord>> {
        let expired: Vec<TrashRecord> = {
            let mut stmt = self.conn.prepare(
                "SELECT id, content_uri, filename, media_type, mime_type, size_bytes, duration, trashed_at, expires_at
                 FROM trash
                 WHERE expires_at <= ?1",
            )?;
            let rows = stmt.query_map(params![now_sec], |row| {
                Ok(TrashRecord {
                    id: row.get(0)?,
                    content_uri: row.get(1)?,
                    filename: row.get(2)?,
                    media_type: row.get(3)?,
                    mime_type: row.get(4)?,
                    size_bytes: row.get(5)?,
                    duration: row.get(6)?,
                    trashed_at: row.get(7)?,
                    expires_at: row.get(8)?,
                })
            })?;
            rows.collect::<Result<Vec<_>, _>>()?
        };

        if !expired.is_empty() {
            self.conn.execute("DELETE FROM trash WHERE expires_at <= ?1", params![now_sec])?;
        }
        Ok(expired)
    }
}
