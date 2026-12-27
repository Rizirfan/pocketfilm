use crate::errors::CoreResult;
use crate::metadata::MediaRecord;
use rusqlite::{params_from_iter, types::Value, Connection};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    pub text: Option<String>,
    pub media_type: Option<String>,
    pub album_id: Option<String>,
    #[serde(default)]
    pub favorites_only: bool,
    pub sort: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPage {
    pub items: Vec<MediaRecord>,
    pub offset: i64,
    pub limit: i64,
    pub has_more: bool,
}

pub fn query_media(conn: &Connection, query: &SearchQuery) -> CoreResult<SearchPage> {
    let limit = query.limit.unwrap_or(120).clamp(1, 500);
    let offset = query.offset.unwrap_or(0).max(0);

    let mut where_clauses: Vec<String> = Vec::new();
    let mut sql_params: Vec<Value> = Vec::new();

    if let Some(text) = &query.text {
        let trimmed = text.trim();
        if !trimmed.is_empty() {
            let pattern = format!("%{}%", trimmed);
            where_clauses.push("(m.filename LIKE ? OR m.album_name LIKE ?)".to_string());
            sql_params.push(Value::Text(pattern.clone()));
            sql_params.push(Value::Text(pattern));
        }
    }

    if let Some(media_type) = &query.media_type {
        if media_type == "photo" || media_type == "video" {
            where_clauses.push("m.media_type = ?".to_string());
            sql_params.push(Value::Text(media_type.clone()));
        }
    }

    if let Some(album_id) = &query.album_id {
        if !album_id.trim().is_empty() {
            where_clauses.push("m.album_id = ?".to_string());
            sql_params.push(Value::Text(album_id.clone()));
        }
    }

    if query.favorites_only {
        where_clauses.push("f.media_id IS NOT NULL".to_string());
    }

    let where_sql = if where_clauses.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", where_clauses.join(" AND "))
    };

    let order_sql = match query.sort.as_deref() {
        Some("date_asc") => "ORDER BY m.date_modified ASC, m.id ASC",
        Some("size_desc") => "ORDER BY m.size_bytes DESC, m.id DESC",
        Some("name_asc") => "ORDER BY m.filename COLLATE NOCASE ASC, m.id ASC",
        _ => "ORDER BY m.date_modified DESC, m.id DESC",
    };

    let sql = format!(
        "SELECT m.id, m.content_uri, m.filename, m.media_type, m.mime_type,
                m.size_bytes, m.width, m.height, m.duration,
                m.date_added, m.date_modified, m.album_id, m.album_name,
                CASE WHEN f.media_id IS NOT NULL THEN 1 ELSE 0 END AS is_fav
         FROM media m
         LEFT JOIN favorites f ON f.media_id = m.id
         {where_sql}
         {order_sql}
         LIMIT ? OFFSET ?"
    );

    sql_params.push(Value::Integer(limit + 1));
    sql_params.push(Value::Integer(offset));

    let mut stmt = conn.prepare(&sql)?;
    let iter = stmt.query_map(params_from_iter(sql_params), |row| {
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

    let mut items = Vec::new();
    for item in iter {
        items.push(item?);
    }

    let has_more = items.len() > limit as usize;
    if has_more {
        items.truncate(limit as usize);
    }

    Ok(SearchPage {
        items,
        offset,
        limit,
        has_more,
    })
}
