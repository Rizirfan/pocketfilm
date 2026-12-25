// PocketFilm Default Web Player — pure browser <video controls>, freeze-resistant startup & fallback.
(() => {
  'use strict';

  const video = document.getElementById('video');
  const params = new URLSearchParams(location.search);
  const movieId = params.get('id');

  let movie = null;
  let plan = null;
  let prefs = null;
  let lastSavedPos = -1;
  let retryCount = 0;
  let stallTimer = null;
  let currentQuality = 'original';
  let currentAudioIndex = null;
  let currentSubtitleId = null;

  const QUALITY_HEIGHTS = [1080, 720, 480, 360];

  function detectCapabilities() {
    const test = document.createElement('video');
    // Require "probably" for containers/codecs that often return false-positive "maybe" (like MKV/AC3).
    const canStrict = (mime) => test.canPlayType(mime) === 'probably';
    const canLoose = (mime) => test.canPlayType(mime) !== '';

    const containers = [];
    if (canLoose('video/mp4')) containers.push('mp4', 'm4v');
    if (canStrict('video/webm; codecs="vp9,opus"')) containers.push('webm');

    const video_codecs = [];
    if (canStrict('video/mp4; codecs="avc1.42E01E"') || canStrict('video/mp4; codecs="avc1.640028"')) {
      video_codecs.push('h264');
    }
    if (canStrict('video/mp4; codecs="hvc1.1.6.L93.B0"') || canStrict('video/mp4; codecs="hev1.1.6.L93.B0"')) {
      video_codecs.push('hevc');
    }
    if (canStrict('video/mp4; codecs="av01.0.05M.08"')) video_codecs.push('av1');
    if (canStrict('video/webm; codecs="vp9"')) video_codecs.push('vp9');
    if (canStrict('video/webm; codecs="vp8"')) video_codecs.push('vp8');

    const audio_codecs = [];
    if (canStrict('audio/mp4; codecs="mp4a.40.2"') || canLoose('audio/mp4')) audio_codecs.push('aac');
    if (canStrict('audio/webm; codecs="opus"')) audio_codecs.push('opus');
    if (canLoose('audio/mpeg')) audio_codecs.push('mp3');
    if (canStrict('audio/ogg; codecs="vorbis"')) audio_codecs.push('vorbis');

    const supports_hls = canLoose('application/vnd.apple.mpegurl') || canLoose('application/x-mpegURL');
    const supports_hdr10 = window.matchMedia && window.matchMedia('(dynamic-range: high)').matches;

    return {
      containers,
      video_codecs,
      audio_codecs,
      max_width: 3840,
      max_height: 2160,
      supports_hdr10: Boolean(supports_hdr10),
      supports_hls,
    };
  }

  function langMatches(trackLang, preferred) {
    if (!trackLang || !preferred) return false;
    const a = String(trackLang).toLowerCase();
    const b = String(preferred).toLowerCase();
    return a === b || a.startsWith(b) || b.startsWith(a) || a.slice(0, 2) === b.slice(0, 2);
  }

  function normalizeQuality(q) {
    if (!q) return 'original';
    const v = String(q).toLowerCase().trim();
    if (v === 'auto' || v === 'original') return 'original';
    if (v === 'hls') return 'hls';
    const m = v.match(/^(\d{3,4})p?$/);
    return m ? m[1] : 'original';
  }

  function saveProgress(force = false) {
    if (!movie) return;
    const pos = video.currentTime || 0;
    const dur = video.duration || movie.duration_secs || 0;
    if (!force && Math.abs(pos - lastSavedPos) < 5) return;
    lastSavedPos = pos;

    fetch(`/api/movies/${encodeURIComponent(movie.id)}/progress`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        position_secs: pos,
        duration_secs: dur,
        selected_audio_track: currentAudioIndex,
        selected_subtitle_id: currentSubtitleId,
        selected_quality: currentQuality,
        playback_mode: plan ? plan.method : 'direct_play',
      }),
    }).catch(() => {});
  }

  function attachSubtitles() {
    Array.from(video.querySelectorAll('track')).forEach((t) => t.remove());
    const subs = movie.subtitles || [];
    subs.forEach((s) => {
      const tr = document.createElement('track');
      tr.kind = 'subtitles';
      tr.src = s.url;
      tr.srclang = s.language || 'und';
      tr.label = s.label;
      tr.default = s.id === currentSubtitleId;
      video.appendChild(tr);
    });
    Array.from(video.textTracks).forEach((tt, idx) => {
      const sub = subs[idx];
      tt.mode = sub && sub.id === currentSubtitleId ? 'showing' : 'disabled';
    });
  }

  function appendQuery(baseUrl, extraPairs) {
    const url = new URL(baseUrl, location.origin);
    extraPairs.forEach(([k, v]) => url.searchParams.set(k, String(v)));
    return url.pathname + url.search;
  }

  function buildSource(quality, pos = 0) {
    const extra = [];
    if (QUALITY_HEIGHTS.includes(parseInt(quality, 10))) extra.push(['max_height', quality]);
    if (pos > 0.5) extra.push(['start', pos.toFixed(1)]);
    if (currentAudioIndex != null) extra.push(['audio', currentAudioIndex]);

    if (/^\d+$/.test(String(quality))) {
      return {
        url: appendQuery(`/api/transcode/${encodeURIComponent(movie.id)}`, extra),
        seekViaParam: true,
      };
    }
    if (plan.method === 'direct_play') {
      return { url: plan.stream_url, seekViaParam: false };
    }
    return {
      url: appendQuery(plan.stream_url, extra),
      seekViaParam: true,
    };
  }

  function tryStartPlay() {
    const p = video.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  }

  function fallbackFromFreeze() {
    if (!movie || !plan) return;
    const pos = video.currentTime || 0;
    const src = video.currentSrc || '';
    const audioQS = currentAudioIndex != null ? `&audio=${currentAudioIndex}` : '';
    if (retryCount === 0 && src.includes('/api/stream/')) {
      retryCount = 1;
      loadSource(`/api/remux/${encodeURIComponent(movie.id)}?start=${pos.toFixed(1)}${audioQS}`, 0);
      return;
    }
    if (retryCount <= 1 && src.includes('/api/remux/')) {
      retryCount = 2;
      loadSource(`/api/transcode/${encodeURIComponent(movie.id)}?start=${pos.toFixed(1)}&max_height=720${audioQS}`, 0);
      return;
    }
    if (retryCount < 3) {
      retryCount += 1;
      setTimeout(() => loadSource(src || plan.stream_url, pos), 1200 * retryCount);
    }
  }

  function loadSource(src, seekTo = 0) {
    clearTimeout(stallTimer);
    let started = false;

    const cleanup = () => {
      video.removeEventListener('loadedmetadata', onMeta);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('canplay', onCanPlay);
    };

    const onCanPlay = () => {
      if (started) return;
      started = true;
      clearTimeout(stallTimer);
      cleanup();
      attachSubtitles();
      tryStartPlay();
    };

    const onSeeked = () => {
      video.removeEventListener('seeked', onSeeked);
      onCanPlay();
    };

    const onMeta = () => {
      video.removeEventListener('loadedmetadata', onMeta);
      const dur = video.duration || movie.duration_secs || 0;
      if (seekTo > 2 && !src.includes('start=') && (!dur || seekTo < dur - 5)) {
        video.addEventListener('seeked', onSeeked);
        try {
          video.currentTime = seekTo;
          return;
        } catch {}
      }
      if (video.readyState >= 3) {
        onCanPlay();
      } else {
        video.addEventListener('canplay', onCanPlay);
      }
    };

    video.addEventListener('loadedmetadata', onMeta);
    video.addEventListener('canplay', onCanPlay);

    // If a stream hangs before first frame for >8s, automatically step down to Remux / Transcode.
    stallTimer = setTimeout(() => {
      if (!started && video.readyState < 3 && retryCount < 2) {
        cleanup();
        fallbackFromFreeze();
      }
    }, 8000);

    video.src = src;
  }

  video.addEventListener('error', () => {
    clearTimeout(stallTimer);
    fallbackFromFreeze();
  });

  video.addEventListener('playing', () => {
    clearTimeout(stallTimer);
    retryCount = 0;
  });
  video.addEventListener('pause', () => saveProgress(true));
  video.addEventListener('timeupdate', () => saveProgress(false));
  video.addEventListener('ended', () => {
    saveProgress(true);
    if (prefs && prefs.autoplay_next && movie && movie.next_movie_id) {
      location.href = `/player.html?id=${encodeURIComponent(movie.next_movie_id)}`;
    }
  });

  window.addEventListener('beforeunload', () => saveProgress(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveProgress(true); });

  async function init() {
    if (!movieId) { location.href = '/'; return; }
    try {
      const [mRes, prefRes] = await Promise.all([
        fetch(`/api/movies/${encodeURIComponent(movieId)}`, { credentials: 'same-origin' }),
        fetch('/api/preferences', { credentials: 'same-origin' }).catch(() => null),
      ]);
      if (!mRes.ok) { location.href = '/'; return; }
      movie = await mRes.json();
      document.title = movie.title;
      if (prefRes && prefRes.ok) prefs = await prefRes.json();

      const pRes = await fetch(`/api/movies/${encodeURIComponent(movieId)}/plan`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(detectCapabilities()),
      });
      plan = await pRes.json();

      const audioTracks = (movie.tracks || []).filter((t) => t.track_type === 'audio');
      const defAudio = audioTracks.find((t) => langMatches(t.language, prefs?.preferred_audio_lang))
        || audioTracks.find((t) => t.is_default)
        || audioTracks[0];
      currentAudioIndex = defAudio ? defAudio.stream_index : null;

      const subs = movie.subtitles || [];
      if (prefs?.subtitles_enabled && subs.length) {
        const subMatch = subs.find((s) => langMatches(s.language, prefs.preferred_subtitle_lang))
          || subs.find((s) => s.is_default);
        currentSubtitleId = subMatch ? subMatch.id : null;
      }

      let q = normalizeQuality(prefs?.preferred_quality);
      if (/^\d+$/.test(q) && movie.height && parseInt(q, 10) >= movie.height) q = 'original';
      currentQuality = q;

      if (prefs?.default_playback_speed) {
        video.playbackRate = prefs.default_playback_speed;
      }

      const savedPos = movie.progress && !movie.progress.completed ? movie.progress.position_secs : 0;
      const built = buildSource(currentQuality, savedPos);
      loadSource(built.url, built.seekViaParam ? 0 : savedPos);
    } catch {
      location.href = '/';
    }
  }

  init();
})();
