use crate::database::models::User;
use crate::error::{AppError, AppResult};
use http::header::{COOKIE, SET_COOKIE};
use http::HeaderMap;
use rand::RngCore;
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};

pub const SESSION_COOKIE_NAME: &str = "pf_session";

pub fn generate_token() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub fn hash_token(raw_token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(raw_token.as_bytes());
    hex::encode(hasher.finalize())
}

pub fn extract_session_token(headers: &HeaderMap) -> Option<String> {
    for val in headers.get_all(COOKIE) {
        let Ok(cookie_str) = val.to_str() else {
            continue;
        };
        for part in cookie_str.split(';') {
            let trimmed = part.trim();
            if let Some(rest) = trimmed.strip_prefix(&format!("{}=", SESSION_COOKIE_NAME)) {
                let token = rest.trim();
                if token.len() == 64 && token.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return Some(token.to_string());
                }
            }
        }
    }
    None
}

pub fn build_session_cookie(token: &str, max_age_secs: i64, secure: bool) -> String {
    let mut cookie = format!(
        "{}={}; HttpOnly; SameSite=Lax; Path=/; Max-Age={}",
        SESSION_COOKIE_NAME, token, max_age_secs
    );
    if secure {
        cookie.push_str("; Secure");
    }
    cookie
}

pub fn build_clear_cookie(secure: bool) -> String {
    let mut cookie = format!(
        "{}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
        SESSION_COOKIE_NAME
    );
    if secure {
        cookie.push_str("; Secure");
    }
    cookie
}

pub fn append_set_cookie(headers: &mut HeaderMap, cookie: String) -> AppResult<()> {
    let value = cookie
        .parse()
        .map_err(|e| AppError::internal(format!("invalid cookie header: {}", e)))?;
    headers.append(SET_COOKIE, value);
    Ok(())
}

pub fn create_session(
    conn: &Connection,
    user_id: &str,
    ttl_hours: i64,
    user_agent: Option<&str>,
    ip_address: Option<&str>,
) -> AppResult<(String, i64)> {
    let token = generate_token();
    let token_hash = hash_token(&token);
    let session_id = uuid::Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp();
    let expires_at = now + ttl_hours * 3600;

    let ua = user_agent.map(|s| s.chars().take(256).collect::<String>());
    let ip = ip_address.map(|s| s.chars().take(64).collect::<String>());

    conn.execute(
        "INSERT INTO sessions (id, user_id, token_hash, user_agent, ip_address, created_at, expires_at, last_seen_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?6)",
        params![session_id, user_id, token_hash, ua, ip, now, expires_at],
    )?;

    // Opportunistic cleanup of expired sessions.
    let _ = conn.execute("DELETE FROM sessions WHERE expires_at < ?1", params![now]);

    Ok((token, expires_at))
}

pub fn get_user_by_token(conn: &Connection, raw_token: &str) -> AppResult<Option<User>> {
    let token_hash = hash_token(raw_token);
    let now = chrono::Utc::now().timestamp();

    let result = conn.query_row(
        "SELECT u.id, u.username, u.display_name, u.role, u.is_active, u.created_at, u.updated_at, u.last_login_at, s.id, s.last_seen_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?1 AND s.expires_at > ?2 AND u.is_active = 1",
        params![token_hash, now],
        |row| {
            let user = User {
                id: row.get(0)?,
                username: row.get(1)?,
                display_name: row.get(2)?,
                role: row.get(3)?,
                is_active: row.get::<_, i32>(4)? != 0,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
                last_login_at: row.get(7)?,
            };
            let session_id: String = row.get(8)?;
            let last_seen: i64 = row.get(9)?;
            Ok((user, session_id, last_seen))
        },
    );

    match result {
        Ok((user, session_id, last_seen)) => {
            // Avoid writing on every media Range request; refresh at most once per 5 minutes.
            if now - last_seen > 300 {
                let _ = conn.execute(
                    "UPDATE sessions SET last_seen_at = ?1 WHERE id = ?2",
                    params![now, session_id],
                );
            }
            Ok(Some(user))
        }
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(AppError::from(e)),
    }
}

pub fn delete_session_by_token(conn: &Connection, raw_token: &str) -> AppResult<()> {
    let token_hash = hash_token(raw_token);
    conn.execute("DELETE FROM sessions WHERE token_hash = ?1", params![token_hash])?;
    Ok(())
}

pub fn delete_all_user_sessions(conn: &Connection, user_id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM sessions WHERE user_id = ?1", params![user_id])?;
    Ok(())
}
