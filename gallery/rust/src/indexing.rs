use crate::errors::CoreResult;
use crate::metadata::{AlbumRecord, IndexedStorageBreakdown, MediaRecord};
use rusqlite::{params, Connection};
use serde::Serialize;
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IncrementalUpsertStats {
    pub processed: usize,
    pub inserted_or_updated: usize,
}

/// Incrementally inserts new media records and updates only records whose metadata changed.
pub fn upsert_media_batch(
    conn: &mut Connection,
    records: &[MediaRecord],
) -> CoreResult<IncrementalUpsertStats> {
    let tx = conn.transaction()?;
    let mut changed = 0usize;
    {
        let mut stmt = tx.prepare(
            "INSERT INTO media (
                id, content_uri, filename, media_type, mime_type,
                size_bytes, width, height, duration,
                date_added, date_modified, album_id, album_name
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
            ON CONFLICT(id) DO UPDATE SET
                content_uri = excluded.content_uri,
                filename = excluded.filename,
                media_type = excluded.media_type,
                mime_type = excluded.mime_type,
                size_bytes = excluded.size_bytes,
                width = excluded.width,
                height = excluded.height,
                duration = excluded.duration,
                date_added = excluded.date_added,
                date_modified = excluded.date_modified,
                album_id = excluded.album_id,
                album_name = excluded.album_name
            WHERE
                media.date_modified != excluded.date_modified
                OR media.size_bytes != excluded.size_bytes
                OR media.filename != excluded.filename
                OR media.album_id != excluded.album_id
                OR media.content_uri != excluded.content_uri",
        )?;

        for raw in records {
            let item = raw.clone().normalized();
            let affected = stmt.execute(params![
                item.id,
                item.content_uri,
                item.filename,
                item.media_type,
                item.mime_type,
                item.size_bytes,
                item.width,
                item.height,
                item.duration,
                item.date_added,
                item.date_modified,
                item.album_id,
                item.album_name,
            ])?;
            changed += affected;
        }
    }
    tx.commit()?;

    Ok(IncrementalUpsertStats {
        processed: records.len(),
        inserted_or_updated: changed,
    })
}

/// Removes indexed records whose IDs no longer exist in MediaStore after a reconciliation scan.
pub fn reconcile_missing_media(
    conn: &mut Connection,
    active_ids: &[String],
) -> CoreResult<usize> {
    let active: HashSet<&str> = active_ids.iter().map(String::as_str).collect();
    let existing_ids: Vec<String> = {
        let mut stmt = conn.prepare("SELECT id FROM media")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        let mut list = Vec::new();
        for row in rows {
            list.push(row?);
        }
        list
    };

    let stale: Vec<String> = existing_ids
        .into_iter()
        .filter(|id| !active.contains(id.as_str()))
        .collect();

    if stale.is_empty() {
        return Ok(0);
    }

    let tx = conn.transaction()?;
    let mut removed = 0usize;
    {
        let mut del = tx.prepare("DELETE FROM media WHERE id = ?1")?;
        for id in &stale {
            removed += del.execute(params![id])?;
        }
    }
    tx.commit()?;
    Ok(removed)
}

pub fn delete_media_by_ids(conn: &mut Connection, ids: &[String]) -> CoreResult<usize> {
    if ids.is_empty() {
        return Ok(0);
    }
    let tx = conn.transaction()?;
    let mut removed = 0usize;
    {
        let mut del = tx.prepare("DELETE FROM media WHERE id = ?1")?;
        for id in ids {
            removed += del.execute(params![id])?;
        }
    }
    tx.commit()?;
    Ok(removed)
}

pub fn sync_device_albums(conn: &mut Connection, albums: &[AlbumRecord]) -> CoreResult<()> {
    let active: HashSet<&str> = albums.iter().map(|a| a.id.as_str()).collect();
    let tx = conn.transaction()?;

    {
        let mut existing_stmt = tx.prepare("SELECT id FROM albums WHERE is_custom = 0")?;
        let existing_ids: Vec<String> = existing_stmt
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        let mut del = tx.prepare("DELETE FROM albums WHERE id = ?1 AND is_custom = 0")?;
        for id in existing_ids {
            if !active.contains(id.as_str()) {
                del.execute(params![id])?;
            }
        }
    }

    {
        let mut upsert = tx.prepare(
            "INSERT INTO albums(id, name, folder_uri, media_count, kind, cover_uri, date_modified, is_custom)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               folder_uri = excluded.folder_uri,
               media_count = excluded.media_count,
               kind = excluded.kind,
               cover_uri = excluded.cover_uri,
               date_modified = excluded.date_modified",
        )?;
        for album in albums {
            upsert.execute(params![
                album.id,
                album.name,
                album.folder_uri,
                album.media_count,
                if album.kind.is_empty() { "folder" } else { &album.kind },
                album.cover_uri,
                album.date_modified
            ])?;
        }
    }

    tx.commit()?;
    Ok(())
}

pub fn compute_storage_breakdown(
    conn: &Connection,
    largest_limit: usize,
) -> CoreResult<IndexedStorageBreakdown> {
    let mut photo_count = 0i64;
    let mut photo_bytes = 0i64;
    let mut video_count = 0i64;
    let mut video_bytes = 0i64;
    let mut other_count = 0i64;
    let mut other_bytes = 0i64;

    {
        let mut stmt = conn.prepare(
            "SELECT media_type, COUNT(*), COALESCE(SUM(size_bytes), 0)
             FROM media
             GROUP BY media_type",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?;
        for row in rows {
            let (kind, count, bytes) = row?;
            match kind.as_str() {
                "photo" => {
                    photo_count = count;
                    photo_bytes = bytes;
                }
                "video" => {
                    video_count = count;
                    video_bytes = bytes;
                }
                _ => {
                    other_count += count;
                    other_bytes += bytes;
                }
            }
        }
    }

    let limit = (largest_limit as i64).clamp(1, 100);
    let mut stmt = conn.prepare(
        "SELECT m.id, m.content_uri, m.filename, m.media_type, m.mime_type,
                m.size_bytes, m.width, m.height, m.duration,
                m.date_added, m.date_modified, m.album_id, m.album_name,
                CASE WHEN f.media_id IS NOT NULL THEN 1 ELSE 0 END AS is_fav
         FROM media m
         LEFT JOIN favorites f ON f.media_id = m.id
         WHERE m.size_bytes > 0
         ORDER BY m.size_bytes DESC
         LIMIT ?1",
    )?;
    let rows = stmt.query_map(params![limit], |row| {
        Ok(MediaRecord {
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

    let mut largest_media = Vec::new();
    for r in rows {
        largest_media.push(r?);
    }

    Ok(IndexedStorageBreakdown {
        photo_count,
        photo_bytes,
        video_count,
        video_bytes,
        other_count,
        other_bytes,
        largest_media,
    })
}
