// PocketFilm Default Web Player — feeds the browser's built-in <video controls>
// with zero custom player UI, applying saved quality/language preferences & progress.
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
  let currentQuality = 'original';
  let currentAudioIndex = null;
  let currentSubtitleId = null;

  const QUALITY_HEIGHTS = [1080, 720, 480, 360];

  function detectCapabilities() {
    const test = document.createElement('video');
    const can = (mime) => test.canPlayType(mime) !== '';
    const containers = [];
    if (can('video/mp4')) containers.push('mp4', 'm4v');
    if (can('video/webm')) containers.push('webm');
    if (can('video/x-matroska')) containers.push('mkv');
    if (can('video/quicktime')) containers.push('mov');

    const video_codecs = [];
    if (can('video/mp4; codecs="avc1.42E01E"')) video_codecs.push('h264');
    if (can('video/mp4; codecs="hvc1.1.6.L93.B0"') || can('video/mp4; codecs="hev1.1.6.L93.B0"')) video_codecs.push('hevc');
    if (can('video/mp4; codecs="av01.0.05M.08"')) video_codecs.push('av1');
    if (can('video/webm; codecs="vp9"')) video_codecs.push('vp9');
    if (can('video/webm; codecs="vp8"')) video_codecs.push('vp8');

    const audio_codecs = [];
    if (can('audio/mp4; codecs="mp4a.40.2"')) audio_codecs.push('aac');
    if (can('audio/webm; codecs="opus"')) audio_codecs.push('opus');
    if (can('audio/mpeg')) audio_codecs.push('mp3');
    if (can('audio/ogg; codecs="vorbis"')) audio_codecs.push('vorbis');
    if (can('audio/mp4; codecs="ac-3"')) audio_codecs.push('ac3');
    if (can('audio/mp4; codecs="ec-3"')) audio_codecs.push('eac3');

    const supports_hls = can('application/vnd.apple.mpegurl') || can('application/x-mpegURL');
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

  function buildSource(quality, pos = 0) {
    const qs = [];
    if (QUALITY_HEIGHTS.includes(parseInt(quality, 10))) qs.push(`max_height=${quality}`);
    if (pos > 0.5) qs.push(`start=${pos.toFixed(1)}`);
    if (currentAudioIndex != null) qs.push(`audio=${currentAudioIndex}`);
    const withQs = (base) => (qs.length ? `${base}?${qs.join('&')}` : base);

    if (/^\d+$/.test(String(quality))) {
      return { url: withQs(`/api/transcode/${encodeURIComponent(movie.id)}`), seekViaParam: true };
    }
    if (plan.method === 'direct_play') {
      return { url: plan.stream_url, seekViaParam: false };
    }
    return { url: withQs(plan.stream_url), seekViaParam: true };
  }

  function loadSource(src, seekTo = 0) {
    video.src = src;
    video.load();
    const onReady = () => {
      video.removeEventListener('loadedmetadata', onReady);
      attachSubtitles();
      if (seekTo > 1 && !src.includes('start=')) {
        try { video.currentTime = seekTo; } catch {}
      }
      const p = video.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    };
    video.addEventListener('loadedmetadata', onReady);
  }

  video.addEventListener('error', () => {
    if (!movie || !plan) return;
    const pos = video.currentTime || 0;
    const src = video.currentSrc || '';
    const audioQS = currentAudioIndex != null ? `&audio=${currentAudioIndex}` : '';
    if (retryCount === 0 && src.includes('/api/stream/')) {
      retryCount = 1;
      loadSource(`/api/remux/${encodeURIComponent(movie.id)}?start=${pos.toFixed(1)}${audioQS}`, 0);
      return;
    }
    if (retryCount === 1 && src.includes('/api/remux/')) {
      retryCount = 2;
      loadSource(`/api/transcode/${encodeURIComponent(movie.id)}?start=${pos.toFixed(1)}&max_height=720${audioQS}`, 0);
      return;
    }
    if (retryCount < 3) {
      retryCount += 1;
      setTimeout(() => loadSource(src || plan.stream_url, pos), 1500 * retryCount);
    }
  });

  video.addEventListener('playing', () => { retryCount = 0; });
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

      // Quality comes from Settings; ignore heights larger than source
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
