use crate::auth::password;
use crate::database::models::{User, UserPreferences, UserWithHash};
use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection};

pub fn count_users(conn: &Connection) -> AppResult<i64> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM users", [], |row| row.get(0))?;
    Ok(count)
}

pub fn validate_username(username: &str) -> AppResult<String> {
    let trimmed = username.trim();
    if trimmed.len() < 3 || trimmed.len() > 32 {
        return Err(AppError::BadRequest(
            "Username must be between 3 and 32 characters.".to_string(),
        ));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
    {
        return Err(AppError::BadRequest(
            "Username may only contain letters, numbers, '.', '-', and '_'.".to_string(),
        ));
    }
    Ok(trimmed.to_string())
}

pub fn create_user(
    conn: &Connection,
    username: &str,
    display_name: &str,
    plain_password: &str,
    role: &str,
) -> AppResult<User> {
    let username = validate_username(username)?;
    let display_name = {
        let trimmed = display_name.trim();
        if trimmed.is_empty() {
            username.clone()
        } else {
            trimmed.chars().take(64).collect()
        }
    };
    let role = match role {
        "admin" => "admin",
        "user" => "user",
        _ => return Err(AppError::BadRequest("Invalid role. Must be 'admin' or 'user'.".to_string())),
    };

    let password_hash = password::hash_password(plain_password)?;
    let id = uuid::Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp();

    let result = conn.execute(
        "INSERT INTO users (id, username, display_name, password_hash, role, is_active, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?6)",
        params![id, username, display_name, password_hash, role, now],
    );

    match result {
        Ok(_) => {
            let _ = conn.execute(
                "INSERT OR IGNORE INTO user_preferences (user_id, updated_at) VALUES (?1, ?2)",
                params![id, now],
            );
            Ok(User {
                id,
                username,
                display_name,
                role: role.to_string(),
                is_active: true,
                created_at: now,
                updated_at: now,
                last_login_at: None,
            })
        }
        Err(rusqlite::Error::SqliteFailure(err, _))
            if err.code == rusqlite::ErrorCode::ConstraintViolation =>
        {
            Err(AppError::Conflict("Username is already taken.".to_string()))
        }
        Err(e) => Err(AppError::from(e)),
    }
}

pub fn find_by_username(conn: &Connection, username: &str) -> AppResult<Option<UserWithHash>> {
    let res = conn.query_row(
        "SELECT id, username, display_name, role, is_active, created_at, updated_at, last_login_at, password_hash
         FROM users WHERE username = ?1",
        params![username.trim()],
        |row| {
            Ok(UserWithHash {
                user: User {
                    id: row.get(0)?,
                    username: row.get(1)?,
                    display_name: row.get(2)?,
                    role: row.get(3)?,
                    is_active: row.get::<_, i32>(4)? != 0,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                    last_login_at: row.get(7)?,
                },
                password_hash: row.get(8)?,
            })
        },
    );

    match res {
        Ok(u) => Ok(Some(u)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(AppError::from(e)),
    }
}

pub fn record_login(conn: &Connection, user_id: &str) -> AppResult<()> {
    let now = chrono::Utc::now().timestamp();
    conn.execute(
        "UPDATE users SET last_login_at = ?1, updated_at = ?1 WHERE id = ?2",
        params![now, user_id],
    )?;
    Ok(())
}

pub fn list_users(conn: &Connection) -> AppResult<Vec<User>> {
    let mut stmt = conn.prepare(
        "SELECT id, username, display_name, role, is_active, created_at, updated_at, last_login_at
         FROM users ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(User {
            id: row.get(0)?,
            username: row.get(1)?,
            display_name: row.get(2)?,
            role: row.get(3)?,
            is_active: row.get::<_, i32>(4)? != 0,
            created_at: row.get(5)?,
            updated_at: row.get(6)?,
            last_login_at: row.get(7)?,
        })
    })?;

    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn update_user_role_or_status(
    conn: &Connection,
    user_id: &str,
    role: Option<&str>,
    is_active: Option<bool>,
) -> AppResult<()> {
    let now = chrono::Utc::now().timestamp();
    if let Some(r) = role {
        if r != "admin" && r != "user" {
            return Err(AppError::BadRequest("Invalid role.".to_string()));
        }
        conn.execute(
            "UPDATE users SET role = ?1, updated_at = ?2 WHERE id = ?3",
            params![r, now, user_id],
        )?;
    }
    if let Some(active) = is_active {
        conn.execute(
            "UPDATE users SET is_active = ?1, updated_at = ?2 WHERE id = ?3",
            params![if active { 1 } else { 0 }, now, user_id],
        )?;
        if !active {
            conn.execute("DELETE FROM sessions WHERE user_id = ?1", params![user_id])?;
        }
    }
    Ok(())
}

pub fn get_preferences(conn: &Connection, user_id: &str) -> AppResult<UserPreferences> {
    let res = conn.query_row(
        "SELECT user_id, preferred_audio_lang, preferred_subtitle_lang, subtitles_enabled,
                default_playback_speed, preferred_quality, autoplay_next, reduced_motion
         FROM user_preferences WHERE user_id = ?1",
        params![user_id],
        |row| {
            Ok(UserPreferences {
                user_id: row.get(0)?,
                preferred_audio_lang: row.get(1)?,
                preferred_subtitle_lang: row.get(2)?,
                subtitles_enabled: row.get::<_, i32>(3)? != 0,
                default_playback_speed: row.get(4)?,
                preferred_quality: row.get(5)?,
                autoplay_next: row.get::<_, i32>(6)? != 0,
                reduced_motion: row.get::<_, i32>(7)? != 0,
            })
        },
    );

    match res {
        Ok(p) => Ok(p),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(UserPreferences {
            user_id: user_id.to_string(),
            ..Default::default()
        }),
        Err(e) => Err(AppError::from(e)),
    }
}

pub fn save_preferences(conn: &Connection, prefs: &UserPreferences) -> AppResult<()> {
    let now = chrono::Utc::now().timestamp();
    let speed = prefs.default_playback_speed.clamp(0.5, 2.5);
    conn.execute(
        "INSERT INTO user_preferences (
            user_id, preferred_audio_lang, preferred_subtitle_lang, subtitles_enabled,
            default_playback_speed, preferred_quality, autoplay_next, reduced_motion, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(user_id) DO UPDATE SET
            preferred_audio_lang = excluded.preferred_audio_lang,
            preferred_subtitle_lang = excluded.preferred_subtitle_lang,
            subtitles_enabled = excluded.subtitles_enabled,
            default_playback_speed = excluded.default_playback_speed,
            preferred_quality = excluded.preferred_quality,
            autoplay_next = excluded.autoplay_next,
            reduced_motion = excluded.reduced_motion,
            updated_at = excluded.updated_at",
        params![
            prefs.user_id,
            prefs.preferred_audio_lang.chars().take(16).collect::<String>(),
            prefs.preferred_subtitle_lang.chars().take(16).collect::<String>(),
            if prefs.subtitles_enabled { 1 } else { 0 },
            speed,
            prefs.preferred_quality.chars().take(16).collect::<String>(),
            if prefs.autoplay_next { 1 } else { 0 },
            if prefs.reduced_motion { 1 } else { 0 },
            now
        ],
    )?;
    Ok(())
}
