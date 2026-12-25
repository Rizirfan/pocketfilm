use pocketfilm::auth::{password, rate_limit::AuthRateLimiter, session};
use pocketfilm::database::models::MovieFileRecord;
use pocketfilm::database::Database;
use pocketfilm::library;
use pocketfilm::media::compatibility::{decide_playback, ClientCapabilities, PlaybackMethod};
use pocketfilm::media::scanner::parse_title_and_year;
use pocketfilm::monitoring;
use pocketfilm::media::subtitles::srt_to_webvtt;
use pocketfilm::streaming::range::{parse_range_header, ByteRange};
use pocketfilm::users;

#[test]
fn range_header_parsing() {
    assert_eq!(parse_range_header(None, 1000).unwrap(), None);
    assert_eq!(
        parse_range_header(Some("bytes=0-99"), 1000).unwrap(),
        Some(ByteRange { start: 0, end: 99 })
    );
    assert_eq!(
        parse_range_header(Some("bytes=500-"), 1000).unwrap(),
        Some(ByteRange { start: 500, end: 999 })
    );
    assert_eq!(
        parse_range_header(Some("bytes=-200"), 1000).unwrap(),
        Some(ByteRange { start: 800, end: 999 })
    );
    assert_eq!(
        parse_range_header(Some("bytes=900-5000"), 1000).unwrap(),
        Some(ByteRange { start: 900, end: 999 })
    );
    assert!(parse_range_header(Some("bytes=1000-1005"), 1000).is_err());
    assert!(parse_range_header(Some("bytes=500-100"), 1000).is_err());
    assert!(parse_range_header(Some("items=0-10"), 1000).is_err());
}

#[test]
fn direct_play_remux_and_transcode_decisions() {
    let mp4_h264 = MovieFileRecord {
        id: "m1".into(),
        file_path: "/media/a.mp4".into(),
        mime_type: "video/mp4".into(),
        container: "mp4".into(),
        video_codec: "h264".into(),
        video_profile: "High".into(),
        primary_audio_codec: "aac".into(),
        primary_audio_channels: 2,
        width: 1920,
        height: 1080,
        fps: 24.0,
        duration_secs: 6000.0,
        file_size: 2_000_000_000,
        is_hdr10: false,
        hls_ready: false,
    };
    let caps = ClientCapabilities::default();

    let d1 = decide_playback(&mp4_h264, &caps, true, true);
    assert_eq!(d1.method, PlaybackMethod::DirectPlay);
    assert!(!d1.requires_ffmpeg);

    let mkv_h264 = MovieFileRecord {
        container: "mkv".into(),
        mime_type: "video/x-matroska".into(),
        ..mp4_h264.clone()
    };
    let d2 = decide_playback(&mkv_h264, &caps, true, true);
    assert_eq!(d2.method, PlaybackMethod::Remux);
    assert!(d2.video_copy);
    assert!(d2.audio_copy);

    let mkv_hevc_ac3 = MovieFileRecord {
        container: "mkv".into(),
        video_codec: "hevc".into(),
        primary_audio_codec: "ac3".into(),
        ..mp4_h264
    };
    let d3 = decide_playback(&mkv_hevc_ac3, &caps, true, true);
    assert_eq!(d3.method, PlaybackMethod::Transcode);
}

#[test]
fn title_and_year_parsing() {
    let (title, year) = parse_title_and_year("Interstellar.2014.2160p.HDR10.HEVC");
    assert_eq!(title, "Interstellar");
    assert_eq!(year, Some(2014));

    let (t2, y2) = parse_title_and_year("Big_Buck_Bunny_1080p");
    assert_eq!(t2, "Big Buck Bunny");
    assert_eq!(y2, None);
}

#[test]
fn srt_to_webvtt_conversion() {
    let srt = "1\r\n00:00:01,250 --> 00:00:04,500\r\nHello, world!\r\n";
    let vtt = srt_to_webvtt(srt);
    assert!(vtt.starts_with("WEBVTT"));
    assert!(vtt.contains("00:00:01.250 --> 00:00:04.500"));
    assert!(vtt.contains("Hello, world!"));
}

#[test]
fn password_hashing_and_rate_limiter() {
    let hash = password::hash_password("strongpass123").unwrap();
    assert!(password::verify_password("strongpass123", &hash));
    assert!(!password::verify_password("wrongpassword", &hash));

    let limiter = AuthRateLimiter::new(2, 60, 60);
    assert!(limiter.check("ip|user").is_ok());
    limiter.record_failure("ip|user");
    assert!(limiter.check("ip|user").is_ok());
    limiter.record_failure("ip|user");
    assert!(limiter.check("ip|user").is_err());
    limiter.record_success("ip|user");
    assert!(limiter.check("ip|user").is_ok());
}

#[test]
fn bind_address_resolution() {
    use std::net::SocketAddr;

    // IP literals (v4 and bare v6) resolve without any network access.
    assert_eq!(
        monitoring::resolve_socket_addr("127.0.0.1", 8080),
        Some(SocketAddr::from(([127, 0, 0, 1], 8080)))
    );
    assert_eq!(
        monitoring::resolve_socket_addr("0.0.0.0", 8080),
        Some(SocketAddr::from(([0, 0, 0, 0], 8080)))
    );
    assert_eq!(
        monitoring::resolve_socket_addr("::1", 8080),
        Some(SocketAddr::from(([0, 0, 0, 0, 0, 0, 0, 1], 8080)))
    );
    // Garbage hostnames must not silently become 0.0.0.0 at parse time.
    assert_eq!(monitoring::resolve_socket_addr("256.256.256.256", 8080), None);
    assert_eq!(monitoring::resolve_socket_addr("not a host!!", 8080), None);

    // LAN detection is best-effort: whatever the sandbox network looks like,
    // it must return a well-formed list of non-loopback addresses.
    for ip in monitoring::lan_ip_candidates() {
        let parsed: std::net::IpAddr = ip.parse().expect("candidate must parse as an IP");
        assert!(!parsed.is_loopback());
        assert!(!parsed.is_unspecified());
    }
    if let Some(primary) = monitoring::local_lan_ip() {
        assert!(primary.parse::<std::net::IpAddr>().is_ok());
    }
}

#[test]
fn database_user_session_and_progress_flow() {
    let db = Database::open_in_memory().unwrap();
    db.with_conn(|conn| {
        let user = users::create_user(conn, "alice", "Alice", "secret1234", "admin")?;
        let (tok, _) = session::create_session(conn, &user.id, 24, Some("test"), Some("127.0.0.1"))?;
        let loaded = session::get_user_by_token(conn, &tok)?.expect("session user");
        assert_eq!(loaded.username, "alice");

        conn.execute(
            "INSERT INTO movies (id, title, sort_title, file_path, added_at, updated_at)
             VALUES ('mov1', 'Demo Film', 'demo film', '/safe/demo.mp4', 1, 1)",
            [],
        )?;

        let p = library::save_progress(
            conn,
            &user.id,
            "mov1",
            120.5,
            3600.0,
            Some(1),
            Some("ext-0"),
            Some("original"),
            "direct_play",
        )?;
        assert_eq!(p.position_secs, 120.5);
        assert!(!p.completed);

        let cw = library::list_continue_watching(conn, &user.id, 10)?;
        assert_eq!(cw.len(), 1);
        assert_eq!(cw[0].id, "mov1");

        session::delete_session_by_token(conn, &tok)?;
        assert!(session::get_user_by_token(conn, &tok)?.is_none());
        Ok(())
    })
    .unwrap();
}
