use crate::database::models::{
    GenreInfo, MediaTrack, MovieDetail, MovieFileRecord, MovieSummary, PlaybackProgress,
    SubtitleTrack,
};
use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection};

#[derive(Debug, Default)]
pub struct MovieQuery {
    pub search: Option<String>,
    pub genre: Option<String>,
    pub sort: Option<String>,
    pub limit: i64,
    pub offset: i64,
}

fn load_genres_for_movie(conn: &Connection, movie_id: &str) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT g.name FROM genres g
         JOIN movie_genres mg ON mg.genre_id = g.id
         WHERE mg.movie_id = ?1
         ORDER BY g.name ASC",
    )?;
    let rows = stmt.query_map(params![movie_id], |row| row.get::<_, String>(0))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

fn map_summary_row(conn: &Connection, row: &rusqlite::Row<'_>) -> rusqlite::Result<MovieSummary> {
    let id: String = row.get(0)?;
    let poster_path: Option<String> = row.get(11)?;
    let backdrop_path: Option<String> = row.get(12)?;
    let genres = load_genres_for_movie(conn, &id).unwrap_or_default();
    Ok(MovieSummary {
        id,
        title: row.get(1)?,
        release_year: row.get(2)?,
        duration_secs: row.get(3)?,
        container: row.get(4)?,
        video_codec: row.get(5)?,
        width: row.get(6)?,
        height: row.get(7)?,
        fps: row.get(8)?,
        is_hdr10: row.get::<_, i32>(9)? != 0,
        primary_audio_codec: row.get(10)?,
        primary_audio_channels: row.get(13)?,
        has_poster: poster_path.as_deref().map(|s| !s.is_empty()).unwrap_or(false),
        has_backdrop: backdrop_path.as_deref().map(|s| !s.is_empty()).unwrap_or(false),
        hls_ready: row.get::<_, i32>(14)? != 0,
        rating: row.get(15)?,
        genres,
        progress_secs: row.get(16)?,
        completed: row.get::<_, Option<i32>>(17)?.unwrap_or(0) != 0,
        added_at: row.get(18)?,
    })
}

pub fn list_movies(
    conn: &Connection,
    user_id: &str,
    query: &MovieQuery,
) -> AppResult<(Vec<MovieSummary>, i64)> {
    let limit = query.limit.clamp(1, 100);
    let offset = query.offset.max(0);

    let search_pattern = query
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let genre_slug = query
        .genre
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_lowercase());

    let order_by = match query.sort.as_deref() {
        Some("added") | Some("recent") => "m.added_at DESC",
        Some("year") => "COALESCE(m.release_year, 0) DESC, m.sort_title ASC",
        Some("popular") => "m.popularity_score DESC, m.play_count DESC, m.sort_title ASC",
        Some("duration") => "m.duration_secs DESC",
        _ => "m.sort_title ASC",
    };

    let sql = format!(
        "SELECT m.id, m.title, m.release_year, m.duration_secs, m.container,
                m.video_codec, m.width, m.height, m.fps, m.is_hdr10,
                m.primary_audio_codec, m.poster_path, m.backdrop_path,
                m.primary_audio_channels, m.hls_ready, m.rating,
                p.position_secs, p.completed, m.added_at
         FROM movies m
         LEFT JOIN playback_progress p ON p.movie_id = m.id AND p.user_id = ?1
         WHERE m.is_available = 1
           AND (?2 IS NULL OR LOWER(m.title) LIKE ?2 OR LOWER(m.overview) LIKE ?2)
           AND (?3 IS NULL OR EXISTS (
                SELECT 1 FROM movie_genres mg
                JOIN genres g ON g.id = mg.genre_id
                WHERE mg.movie_id = m.id AND LOWER(g.slug) = ?3
           ))
         ORDER BY {}
         LIMIT ?4 OFFSET ?5",
        order_by
    );

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(
        params![user_id, search_pattern, genre_slug, limit, offset],
        |row| map_summary_row(conn, row),
    )?;

    let mut items = Vec::new();
    for r in rows {
        items.push(r?);
    }

    let total: i64 = conn.query_row(
        "SELECT COUNT(*) FROM movies m
         WHERE m.is_available = 1
           AND (?1 IS NULL OR LOWER(m.title) LIKE ?1 OR LOWER(m.overview) LIKE ?1)
           AND (?2 IS NULL OR EXISTS (
                SELECT 1 FROM movie_genres mg
                JOIN genres g ON g.id = mg.genre_id
                WHERE mg.movie_id = m.id AND LOWER(g.slug) = ?2
           ))",
        params![search_pattern, genre_slug],
        |row| row.get(0),
    )?;

    Ok((items, total))
}

pub fn list_continue_watching(
    conn: &Connection,
    user_id: &str,
    limit: i64,
) -> AppResult<Vec<MovieSummary>> {
    let limit = limit.clamp(1, 50);
    let mut stmt = conn.prepare(
        "SELECT m.id, m.title, m.release_year, m.duration_secs, m.container,
                m.video_codec, m.width, m.height, m.fps, m.is_hdr10,
                m.primary_audio_codec, m.poster_path, m.backdrop_path,
                m.primary_audio_channels, m.hls_ready, m.rating,
                p.position_secs, p.completed, m.added_at
         FROM playback_progress p
         JOIN movies m ON m.id = p.movie_id
         WHERE p.user_id = ?1 AND m.is_available = 1 AND p.completed = 0 AND p.position_secs > 5
         ORDER BY p.updated_at DESC
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![user_id, limit], |row| map_summary_row(conn, row))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub fn list_recently_watched(
    conn: &Connection,
    user_id: &str,
    limit: i64,
) -> AppResult<Vec<MovieSummary>> {
    let limit = limit.clamp(1, 50);
    let mut stmt = conn.prepare(
        "SELECT m.id, m.title, m.release_year, m.duration_secs, m.container,
                m.video_codec, m.width, m.height, m.fps, m.is_hdr10,
                m.primary_audio_codec, m.poster_path, m.backdrop_path,
                m.primary_audio_channels, m.hls_ready, m.rating,
                p.position_secs, p.completed, m.added_at
         FROM (
            SELECT movie_id, MAX(watched_at) AS last_watched
            FROM watch_history
            WHERE user_id = ?1
            GROUP BY movie_id
         ) h
         JOIN movies m ON m.id = h.movie_id
         LEFT JOIN playback_progress p ON p.movie_id = m.id AND p.user_id = ?1
         WHERE m.is_available = 1
         ORDER BY h.last_watched DESC
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![user_id, limit], |row| map_summary_row(conn, row))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub fn list_genres(conn: &Connection) -> AppResult<Vec<GenreInfo>> {
    let mut stmt = conn.prepare(
        "SELECT g.name, g.slug, COUNT(mg.movie_id) AS cnt
         FROM genres g
         JOIN movie_genres mg ON mg.genre_id = g.id
         JOIN movies m ON m.id = mg.movie_id AND m.is_available = 1
         GROUP BY g.id
         ORDER BY cnt DESC, g.name ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(GenreInfo {
            name: row.get(0)?,
            slug: row.get(1)?,
            movie_count: row.get(2)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub fn get_movie_detail(
    conn: &Connection,
    user_id: &str,
    movie_id: &str,
) -> AppResult<MovieDetail> {
    let row = conn.query_row(
        "SELECT id, title, overview, release_year, duration_secs, container, mime_type,
                file_size, video_codec, video_profile, width, height, fps, bitrate_bps,
                is_hdr10, color_transfer, primary_audio_codec, primary_audio_channels,
                poster_path, backdrop_path, hls_ready, rating, play_count, added_at, sort_title
         FROM movies WHERE id = ?1 AND is_available = 1",
        params![movie_id],
        |r| {
            let poster: Option<String> = r.get(18)?;
            let backdrop: Option<String> = r.get(19)?;
            let sort_title: String = r.get(24)?;
            Ok((
                MovieDetail {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    overview: r.get(2)?,
                    release_year: r.get(3)?,
                    duration_secs: r.get(4)?,
                    container: r.get(5)?,
                    mime_type: r.get(6)?,
                    file_size: r.get::<_, i64>(7)?.max(0) as u64,
                    video_codec: r.get(8)?,
                    video_profile: r.get(9)?,
                    width: r.get(10)?,
                    height: r.get(11)?,
                    fps: r.get(12)?,
                    bitrate_bps: r.get(13)?,
                    is_hdr10: r.get::<_, i32>(14)? != 0,
                    color_transfer: r.get(15)?,
                    primary_audio_codec: r.get(16)?,
                    primary_audio_channels: r.get(17)?,
                    has_poster: poster.as_deref().map(|s| !s.is_empty()).unwrap_or(false),
                    has_backdrop: backdrop.as_deref().map(|s| !s.is_empty()).unwrap_or(false),
                    hls_ready: r.get::<_, i32>(20)? != 0,
                    rating: r.get(21)?,
                    play_count: r.get(22)?,
                    genres: Vec::new(),
                    tracks: Vec::new(),
                    subtitles: Vec::new(),
                    progress: None,
                    next_movie_id: None,
                    added_at: r.get(23)?,
                },
                sort_title,
            ))
        },
    )?;

    let (mut detail, sort_title) = row;
    detail.genres = load_genres_for_movie(conn, movie_id)?;

    let mut t_stmt = conn.prepare(
        "SELECT id, stream_index, track_type, codec, profile, language, title,
                channels, channel_layout, sample_rate, width, height, fps, bitrate_bps,
                is_default, is_forced, is_hdr10
         FROM media_tracks WHERE movie_id = ?1 ORDER BY track_type, stream_index ASC",
    )?;
    let t_rows = t_stmt.query_map(params![movie_id], |r| {
        Ok(MediaTrack {
            id: r.get(0)?,
            stream_index: r.get(1)?,
            track_type: r.get(2)?,
            codec: r.get(3)?,
            profile: r.get(4)?,
            language: r.get(5)?,
            title: r.get(6)?,
            channels: r.get(7)?,
            channel_layout: r.get(8)?,
            sample_rate: r.get(9)?,
            width: r.get(10)?,
            height: r.get(11)?,
            fps: r.get(12)?,
            bitrate_bps: r.get(13)?,
            is_default: r.get::<_, i32>(14)? != 0,
            is_forced: r.get::<_, i32>(15)? != 0,
            is_hdr10: r.get::<_, i32>(16)? != 0,
        })
    })?;
    for r in t_rows {
        detail.tracks.push(r?);
    }

    let mut s_stmt = conn.prepare(
        "SELECT id, source, stream_index, format, language, label, is_default, is_forced
         FROM subtitles WHERE movie_id = ?1 ORDER BY is_default DESC, language ASC, label ASC",
    )?;
    let s_rows = s_stmt.query_map(params![movie_id], |r| {
        let sub_id: String = r.get(0)?;
        Ok(SubtitleTrack {
            url: format!("/api/movies/{}/subtitles/{}", movie_id, sub_id),
            id: sub_id,
            source: r.get(1)?,
            stream_index: r.get(2)?,
            format: r.get(3)?,
            language: r.get(4)?,
            label: r.get(5)?,
            is_default: r.get::<_, i32>(6)? != 0,
            is_forced: r.get::<_, i32>(7)? != 0,
        })
    })?;
    for r in s_rows {
        detail.subtitles.push(r?);
    }

    detail.progress = get_progress(conn, user_id, movie_id)?;

    // Determine a logical "next movie" in alphabetical library order.
    detail.next_movie_id = conn
        .query_row(
            "SELECT id FROM movies WHERE is_available = 1 AND sort_title > ?1 ORDER BY sort_title ASC LIMIT 1",
            params![sort_title],
            |r| r.get::<_, String>(0),
        )
        .ok();

    Ok(detail)
}

pub fn get_movie_file_record(conn: &Connection, movie_id: &str) -> AppResult<MovieFileRecord> {
    let record = conn.query_row(
        "SELECT id, file_path, mime_type, container, video_codec, video_profile,
                primary_audio_codec, primary_audio_channels, width, height, fps,
                duration_secs, file_size, is_hdr10, hls_ready
         FROM movies WHERE id = ?1 AND is_available = 1",
        params![movie_id],
        |r| {
            Ok(MovieFileRecord {
                id: r.get(0)?,
                file_path: r.get(1)?,
                mime_type: r.get(2)?,
                container: r.get(3)?,
                video_codec: r.get(4)?,
                video_profile: r.get(5)?,
                primary_audio_codec: r.get(6)?,
                primary_audio_channels: r.get(7)?,
                width: r.get(8)?,
                height: r.get(9)?,
                fps: r.get(10)?,
                duration_secs: r.get(11)?,
                file_size: r.get::<_, i64>(12)?.max(0) as u64,
                is_hdr10: r.get::<_, i32>(13)? != 0,
                hls_ready: r.get::<_, i32>(14)? != 0,
            })
        },
    )?;
    Ok(record)
}

pub fn get_movie_artwork_path(
    conn: &Connection,
    movie_id: &str,
    kind: &str,
) -> AppResult<Option<String>> {
    let col = match kind {
        "poster" => "poster_path",
        "backdrop" => "backdrop_path",
        _ => return Err(AppError::BadRequest("Invalid artwork kind.".to_string())),
    };
    let sql = format!(
        "SELECT {} FROM movies WHERE id = ?1 AND is_available = 1",
        col
    );
    let path: Option<String> = conn.query_row(&sql, params![movie_id], |r| r.get(0))?;
    Ok(path)
}

pub fn get_progress(
    conn: &Connection,
    user_id: &str,
    movie_id: &str,
) -> AppResult<Option<PlaybackProgress>> {
    let res = conn.query_row(
        "SELECT movie_id, position_secs, duration_secs, completed,
                selected_audio_track, selected_subtitle_id, selected_quality, updated_at
         FROM playback_progress WHERE user_id = ?1 AND movie_id = ?2",
        params![user_id, movie_id],
        |r| {
            Ok(PlaybackProgress {
                movie_id: r.get(0)?,
                position_secs: r.get(1)?,
                duration_secs: r.get(2)?,
                completed: r.get::<_, i32>(3)? != 0,
                selected_audio_track: r.get(4)?,
                selected_subtitle_id: r.get(5)?,
                selected_quality: r.get(6)?,
                updated_at: r.get(7)?,
            })
        },
    );
    match res {
        Ok(p) => Ok(Some(p)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(AppError::from(e)),
    }
}

pub fn save_progress(
    conn: &Connection,
    user_id: &str,
    movie_id: &str,
    position_secs: f64,
    duration_secs: f64,
    selected_audio_track: Option<i32>,
    selected_subtitle_id: Option<&str>,
    selected_quality: Option<&str>,
    playback_mode: &str,
) -> AppResult<PlaybackProgress> {
    let now = chrono::Utc::now().timestamp();
    let pos = position_secs.max(0.0);
    let dur = duration_secs.max(0.0);
    let completed = dur > 30.0 && (pos / dur) >= 0.92;

    conn.execute(
        "INSERT INTO playback_progress (
            user_id, movie_id, position_secs, duration_secs, completed,
            selected_audio_track, selected_subtitle_id, selected_quality, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(user_id, movie_id) DO UPDATE SET
            position_secs = excluded.position_secs,
            duration_secs = CASE WHEN excluded.duration_secs > 0 THEN excluded.duration_secs ELSE playback_progress.duration_secs END,
            completed = excluded.completed,
            selected_audio_track = COALESCE(excluded.selected_audio_track, playback_progress.selected_audio_track),
            selected_subtitle_id = COALESCE(excluded.selected_subtitle_id, playback_progress.selected_subtitle_id),
            selected_quality = COALESCE(excluded.selected_quality, playback_progress.selected_quality),
            updated_at = excluded.updated_at",
        params![
            user_id,
            movie_id,
            pos,
            dur,
            if completed { 1 } else { 0 },
            selected_audio_track,
            selected_subtitle_id,
            selected_quality,
            now
        ],
    )?;

    // Record watch history at most once every 10 minutes per user/movie to avoid table churn.
    let recent_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM watch_history WHERE user_id = ?1 AND movie_id = ?2 AND watched_at > ?3",
        params![user_id, movie_id, now - 600],
        |r| r.get(0),
    )?;
    if recent_count == 0 {
        conn.execute(
            "INSERT INTO watch_history (user_id, movie_id, watched_at, position_secs, completed, playback_mode)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![user_id, movie_id, now, pos, if completed { 1 } else { 0 }, playback_mode],
        )?;
        conn.execute(
            "UPDATE movies SET play_count = play_count + 1, popularity_score = popularity_score + 1.0 WHERE id = ?1",
            params![movie_id],
        )?;
    }

    Ok(PlaybackProgress {
        movie_id: movie_id.to_string(),
        position_secs: pos,
        duration_secs: dur,
        completed,
        selected_audio_track,
        selected_subtitle_id: selected_subtitle_id.map(str::to_string),
        selected_quality: selected_quality.map(str::to_string),
        updated_at: now,
    })
}
