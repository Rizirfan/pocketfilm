// PocketFilm Player — Default browser UI (native <video controls>).
// This script only feeds the native player: playback plan, audio/subtitle/
// quality/speed selectors with defaults from saved playback > preferences >
// the file's default tracks, progress saving, and error fallback.
// Playback is streamed only — there is intentionally no download control.
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const video = $('#video');
  const titleEl = $('#player-title');
  const modeEl = $('#player-mode');
  const statusEl = $('#player-status');
  const audioSel = $('#sel-audio');
  const subSel = $('#sel-sub');
  const qualitySel = $('#sel-quality');
  const speedSel = $('#sel-speed');

  const params = new URLSearchParams(location.search);
  const movieId = params.get('id');
  const forceStartParam = params.get('start');

  let movie = null;
  let plan = null;
  let prefs = null;
  let lastSavedPos = -1;
  let retryCount = 0;
  let currentQuality = 'original';
  let currentAudioIndex = null;
  let currentSubtitleId = null;

  const QUALITY_HEIGHTS = [1080, 720, 480, 360];

  function setStatus(msg) {
    statusEl.textContent = msg || '';
  }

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

  // ---- Default selection: saved progress > preferences > default-flagged/first track ----

  function langMatches(trackLang, preferred) {
    if (!trackLang || !preferred) return false;
    const a = String(trackLang).toLowerCase();
    const b = String(preferred).toLowerCase();
    // Handles ffprobe-style 3-letter codes ("eng") vs 2-letter preferences ("en").
    return a === b || a.startsWith(b) || b.startsWith(a) || a.slice(0, 2) === b.slice(0, 2);
  }

  function audioTracks() {
    return (movie.tracks || []).filter((t) => t.track_type === 'audio');
  }

  function defaultAudioTrack() {
    const list = audioTracks();
    if (!list.length) return null;
    const saved = movie.progress && movie.progress.selected_audio_track;
    if (saved != null && list.some((t) => t.stream_index === saved)) {
      return list.find((t) => t.stream_index === saved);
    }
    return (
      list.find((t) => langMatches(t.language, prefs && prefs.preferred_audio_lang)) ||
      list.find((t) => t.is_default) ||
      list[0]
    );
  }

  function defaultSubtitleId() {
    const subs = movie.subtitles || [];
    if (!subs.length) return null;
    const saved = movie.progress && movie.progress.selected_subtitle_id;
    if (saved && subs.some((s) => s.id === saved)) return saved;
    // Subtitles stay off by default unless the viewer turned them on in Settings.
    if (!prefs || !prefs.subtitles_enabled) return null;
    const match =
      subs.find((s) => langMatches(s.language, prefs.preferred_subtitle_lang)) ||
      subs.find((s) => s.is_default);
    return match ? match.id : null;
  }

  function normalizeQuality(q) {
    if (!q) return 'original';
    const v = String(q).toLowerCase().trim();
    if (v === 'auto' || v === 'original') return 'original';
    if (v === 'hls') return 'hls';
    const m = v.match(/^(\d{3,4})p?$/);
    return m ? m[1] : 'original';
  }

  function numericQualityOptions() {
    // Lower renditions only make sense below the source height (unknown height → offer all).
    return QUALITY_HEIGHTS.filter((h) => !movie.height || h < movie.height);
  }

  function resolveDefaultQuality() {
    let q = normalizeQuality(movie.progress && movie.progress.selected_quality);
    if (q === 'original') q = normalizeQuality(prefs && prefs.preferred_quality);
    if (q === 'hls' && !(plan && plan.hls_available && detectCapabilities().supports_hls)) return 'original';
    if (/^\d+$/.test(q) && !numericQualityOptions().includes(parseInt(q, 10))) return 'original';
    return q;
  }

  // Builds the stream URL for a quality + the currently selected audio track.
  // Direct Play can only play the file's own default audio, so a non-default
  // audio track goes through remux; HLS ladders carry a fixed audio track.
  function buildSource(quality, pos = 0) {
    if (quality === 'hls' && plan && plan.hls_url) {
      return { url: plan.hls_url, seekViaParam: false, label: 'Adaptive HLS' };
    }
    const qs = [];
    if (QUALITY_HEIGHTS.includes(parseInt(quality, 10))) qs.push(`max_height=${quality}`);
    if (pos > 0.5) qs.push(`start=${pos.toFixed(1)}`);
    if (currentAudioIndex != null) qs.push(`audio=${currentAudioIndex}`);
    const withQs = (base) => (qs.length ? `${base}?${qs.join('&')}` : base);

    if (/^\d+$/.test(String(quality))) {
      return {
        url: withQs(`/api/transcode/${encodeURIComponent(movie.id)}`),
        seekViaParam: true,
        label: `Transcode ${quality}p`,
      };
    }
    if (plan.method === 'direct_play') {
      const def = defaultAudioTrack();
      const audioIsDefault = !def || currentAudioIndex == null || currentAudioIndex === def.stream_index;
      if (audioIsDefault) {
        return { url: plan.stream_url, seekViaParam: false, label: 'Direct Play' };
      }
      return { url: withQs(`/api/remux/${encodeURIComponent(movie.id)}`), seekViaParam: true, label: 'Remux (Audio)' };
    }
    return {
      url: withQs(plan.stream_url),
      seekViaParam: true,
      label: plan.method === 'remux' ? 'Direct Stream (Remux)' : 'Transcode',
    };
  }

  function loadPlanned(pos, quality = currentQuality) {
    const built = buildSource(quality, pos);
    loadSource(built.url, built.seekViaParam ? 0 : pos, built.label);
  }

  function loadSource(src, seekTo = 0, label = '') {
    modeEl.textContent = label;
    setStatus('');
    video.src = src;
    video.load();
    const onReady = () => {
      video.removeEventListener('loadedmetadata', onReady);
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        video.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
      }
      attachSubtitles();
      if (seekTo > 1 && !src.includes('start=')) {
        try { video.currentTime = seekTo; } catch {}
      }
      // Best effort: browsers may block unmuted autoplay; the native
      // controls stay visible so playback can be started with one tap.
      const p = video.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    };
    video.addEventListener('loadedmetadata', onReady);
  }

  // ---- Audio / Subtitles / Quality / Speed selectors (below the native player) ----

  function makeOption(value, label) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    return opt;
  }

  function audioLabel(t) {
    const lang = (t.language || 'UND').toUpperCase();
    const name = t.title ? `${lang} ${t.title}` : lang;
    return `${name} (${(t.codec || '').toUpperCase()}${t.channels ? ` ${t.channels}ch` : ''})`;
  }

  function populateAudioTracks() {
    const list = audioTracks();
    audioSel.innerHTML = '';
    if (!list.length) {
      audioSel.appendChild(makeOption('', 'Audio —'));
      audioSel.disabled = true;
      return;
    }
    list.forEach((t) => {
      const opt = makeOption(String(t.stream_index), audioLabel(t));
      opt.title = `Audio: ${audioLabel(t)}`;
      audioSel.appendChild(opt);
    });
    audioSel.value = currentAudioIndex != null ? String(currentAudioIndex) : '';
    audioSel.disabled = list.length <= 1;
  }

  function applySubtitleMode() {
    Array.from(video.textTracks).forEach((tt, idx) => {
      const sub = (movie.subtitles || [])[idx];
      tt.mode = sub && sub.id === currentSubtitleId ? 'showing' : 'disabled';
    });
  }

  function attachSubtitles() {
    Array.from(video.querySelectorAll('track')).forEach((t) => t.remove());
    subSel.innerHTML = '';
    const subs = movie.subtitles || [];
    if (!subs.length) {
      subSel.appendChild(makeOption('', 'No subs'));
      subSel.disabled = true;
      return;
    }
    subSel.appendChild(makeOption('', 'Subs: Off'));
    subs.forEach((s) => {
      const opt = makeOption(s.id, s.label);
      opt.title = `Subtitles: ${s.label}`;
      subSel.appendChild(opt);
      const tr = document.createElement('track');
      tr.kind = 'subtitles';
      tr.src = s.url;
      tr.srclang = s.language || 'und';
      tr.label = s.label;
      tr.dataset.subId = s.id;
      tr.default = s.id === currentSubtitleId;
      video.appendChild(tr);
    });
    subSel.value = currentSubtitleId || '';
    subSel.disabled = false;
    applySubtitleMode();
  }

  function populateQualityMenu() {
    qualitySel.innerHTML = '';
    qualitySel.appendChild(makeOption('original', plan && plan.method === 'direct_play' ? 'Original' : 'Auto'));
    if (plan && plan.hls_available && detectCapabilities().supports_hls) {
      qualitySel.appendChild(makeOption('hls', 'Adaptive'));
    }
    numericQualityOptions().forEach((h) => {
      qualitySel.appendChild(makeOption(String(h), `${h}p`));
    });
    qualitySel.value = currentQuality;
  }

  audioSel.addEventListener('change', () => {
    if (audioSel.value === '') return;
    currentAudioIndex = parseInt(audioSel.value, 10);
    const pos = video.currentTime || 0;
    // An HLS ladder carries a fixed audio track: keep the chosen height, reload with audio.
    const q = currentQuality === 'hls' ? 'original' : currentQuality;
    if (q !== currentQuality) { currentQuality = q; qualitySel.value = q; }
    loadPlanned(pos, q);
  });

  subSel.addEventListener('change', () => {
    currentSubtitleId = subSel.value || null;
    applySubtitleMode();
    saveProgress(true);
  });

  qualitySel.addEventListener('change', () => {
    currentQuality = qualitySel.value || 'original';
    loadPlanned(video.currentTime || 0, currentQuality);
  });

  speedSel.addEventListener('change', () => {
    video.playbackRate = parseFloat(speedSel.value);
  });

  // Automatic recovery & smart fallback (Direct Play -> Remux -> Transcode) on decode/network errors.
  video.addEventListener('error', () => {
    if (!movie || !plan) {
      setStatus('Unable to load movie.');
      return;
    }
    const pos = video.currentTime || 0;
    const src = video.currentSrc || '';
    // Preserve the selected audio track across fallbacks.
    const audioQS = currentAudioIndex != null ? `&audio=${currentAudioIndex}` : '';
    if (retryCount === 0 && src.includes('/api/stream/')) {
      retryCount = 1;
      modeEl.textContent = 'Direct Play unsupported — trying Remux…';
      loadSource(`/api/remux/${encodeURIComponent(movie.id)}?start=${pos.toFixed(1)}${audioQS}`, 0, modeEl.textContent);
      return;
    }
    if (retryCount === 1 && src.includes('/api/remux/')) {
      retryCount = 2;
      modeEl.textContent = 'Remux unsupported — switching to compatible stream…';
      loadSource(`/api/transcode/${encodeURIComponent(movie.id)}?start=${pos.toFixed(1)}&max_height=720${audioQS}`, 0, modeEl.textContent);
      return;
    }
    if (retryCount >= 3) {
      setStatus('Playback failed. Check connection or try another format.');
      return;
    }
    retryCount += 1;
    modeEl.textContent = `Reconnecting (${retryCount}/3)…`;
    setTimeout(() => loadSource(src || plan.stream_url, pos, modeEl.textContent), 1500 * retryCount);
  });

  video.addEventListener('playing', () => { retryCount = 0; setStatus(''); });
  video.addEventListener('pause', () => saveProgress(true));
  video.addEventListener('timeupdate', () => saveProgress(false));

  video.addEventListener('ended', () => {
    saveProgress(true);
    if (movie && movie.next_movie_id) {
      location.href = `/player.html?id=${encodeURIComponent(movie.next_movie_id)}`;
    }
  });

  window.addEventListener('beforeunload', () => saveProgress(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveProgress(true); });

  async function init() {
    if (!movieId) { location.href = '/'; return; }
    try {
      const mRes = await fetch(`/api/movies/${encodeURIComponent(movieId)}`, { credentials: 'same-origin' });
      if (mRes.status === 401) { location.href = '/'; return; }
      if (!mRes.ok) throw new Error('Movie not found.');
      movie = await mRes.json();
      titleEl.textContent = movie.title;
      document.title = `${movie.title} — PocketFilm`;

      const caps = detectCapabilities();
      const pRes = await fetch(`/api/movies/${encodeURIComponent(movieId)}/plan`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(caps),
      });
      plan = await pRes.json();

      // Preferences drive the defaults (audio/subtitle language, subtitles on/off, quality/speed).
      try {
        const prefRes = await fetch('/api/preferences', { credentials: 'same-origin' });
        if (prefRes.ok) prefs = await prefRes.json();
      } catch { prefs = null; }

      const defAudio = defaultAudioTrack();
      currentAudioIndex = defAudio ? defAudio.stream_index : null;
      currentSubtitleId = defaultSubtitleId();
      currentQuality = resolveDefaultQuality();

      if (prefs && prefs.default_playback_speed) {
        video.playbackRate = prefs.default_playback_speed;
        if (Array.from(speedSel.options).some((o) => o.value === String(prefs.default_playback_speed))) {
          speedSel.value = String(prefs.default_playback_speed);
        }
      }

      populateAudioTracks();
      attachSubtitles();
      populateQualityMenu();

      // Resume where playback left off (no prompt in the default UI;
      // append &start=0 to the player URL to start from the beginning).
      const savedPos = movie.progress && !movie.progress.completed ? movie.progress.position_secs : 0;
      loadPlanned(forceStartParam === '0' ? 0 : savedPos);
    } catch (err) {
      titleEl.textContent = 'Playback Error';
      setStatus(err.message);
    }
  }

  init();
})();
