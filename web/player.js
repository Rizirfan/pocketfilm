// PocketFilm Player — Direct Play-first, capability detection, buffer health & recovery.
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const video = $('#video');
  const shell = $('#player-shell');
  const spinner = $('#spinner');
  const seekInput = $('#seek-input');
  const seekFill = $('#seek-fill');
  const seekBuffer = $('#seek-buffer');
  const timeReadout = $('#time-readout');
  const titleEl = $('#player-title');
  const modeEl = $('#player-mode');

  const params = new URLSearchParams(location.search);
  const movieId = params.get('id');
  const forceStartParam = params.get('start');

  let movie = null;
  let plan = null;
  let idleTimer = null;
  let lastSavedPos = -1;
  let retryCount = 0;
  let currentQuality = 'original';
  let currentAudioIndex = null;
  let currentSubtitleId = null;

  function formatTime(secs) {
    if (!Number.isFinite(secs) || secs < 0) return '0:00';
    const t = Math.floor(secs);
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = t % 60;
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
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

  function wakeControls() {
    shell.classList.remove('idle');
    clearTimeout(idleTimer);
    if (!video.paused) {
      idleTimer = setTimeout(() => shell.classList.add('idle'), 3000);
    }
  }

  function updatePlayIcon() {
    $('#icon-play').innerHTML = video.paused
      ? '<path d="M6 4l15 8-15 8z"/>'
      : '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>';
    const cp = $('#center-play');
    if (cp) cp.hidden = !video.paused || !video.src;
  }

  function safePlay() {
    const p = video.play();
    if (p && typeof p.catch === 'function') p.catch(() => { updatePlayIcon(); });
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
    const sel = $('#sel-sub');
    if (!movie.subtitles || !movie.subtitles.length) {
      sel.hidden = true;
      return;
    }
    sel.hidden = false;
    sel.innerHTML = `<option value="">Subtitles: Off</option>` +
      movie.subtitles.map((s) => `<option value="${s.id}">${s.label}</option>`).join('');

    movie.subtitles.forEach((s) => {
      const tr = document.createElement('track');
      tr.kind = 'subtitles';
      tr.src = s.url;
      tr.srclang = s.language || 'und';
      tr.label = s.label;
      tr.dataset.subId = s.id;
      video.appendChild(tr);
    });

    sel.onchange = () => {
      currentSubtitleId = sel.value || null;
      Array.from(video.textTracks).forEach((tt, idx) => {
        const sub = movie.subtitles[idx];
        tt.mode = sub && sub.id === sel.value ? 'showing' : 'disabled';
      });
    };
  }

  function populateAudioTracks() {
    const audioTracks = (movie.tracks || []).filter((t) => t.track_type === 'audio');
    const sel = $('#sel-audio');
    if (audioTracks.length <= 1) {
      sel.hidden = true;
      return;
    }
    sel.hidden = false;
    sel.innerHTML = audioTracks.map((t, i) =>
      `<option value="${t.stream_index}">${t.title || `${(t.language || 'UND').toUpperCase()} (${t.codec.toUpperCase()} ${t.channels}ch)`}${i === 0 ? '' : ''}</option>`
    ).join('');
    sel.onchange = () => {
      currentAudioIndex = parseInt(sel.value, 10);
      const t = video.currentTime || 0;
      const url = `/api/remux/${encodeURIComponent(movie.id)}?start=${t.toFixed(1)}&audio=${currentAudioIndex}`;
      loadSource(url, t, 'Remux (Audio Switch)');
    };
  }

  function populateQualityMenu() {
    const sel = $('#sel-quality');
    const options = [`<option value="original">Original (${plan?.method === 'direct_play' ? 'Direct Play' : 'Auto'})</option>`];
    if (plan?.hls_available && detectCapabilities().supports_hls) {
      options.push(`<option value="hls">Adaptive HLS</option>`);
    }
    if (plan?.requires_ffmpeg || movie.height >= 720) {
      options.push(`<option value="1080">1080p</option>`);
      options.push(`<option value="720">720p</option>`);
      options.push(`<option value="480">480p</option>`);
      options.push(`<option value="360">360p</option>`);
    }
    sel.innerHTML = options.join('');
    sel.onchange = () => {
      const val = sel.value;
      const pos = video.currentTime || 0;
      currentQuality = val;
      if (val === 'original') {
        loadSource(plan.stream_url, pos, plan.method === 'direct_play' ? 'Direct Play' : plan.method.toUpperCase());
      } else if (val === 'hls' && plan.hls_url) {
        loadSource(plan.hls_url, pos, 'Adaptive HLS');
      } else {
        const url = `/api/transcode/${encodeURIComponent(movie.id)}?start=${pos.toFixed(1)}&max_height=${val}`;
        loadSource(url, 0, `Transcode ${val}p`);
      }
    };
  }

  function loadSource(src, seekTo = 0, label = '') {
    modeEl.textContent = label;
    spinner.hidden = false;
    video.src = src;
    video.load();
    const onReady = () => {
      video.removeEventListener('loadedmetadata', onReady);
      if (seekTo > 1 && !src.includes('start=')) {
        try { video.currentTime = seekTo; } catch {}
      }
      video.play().catch(() => {});
    };
    video.addEventListener('loadedmetadata', onReady);
  }

  // Automatic recovery & smart fallback (Direct Play -> Remux -> Transcode) on decode/network errors.
  video.addEventListener('error', () => {
    if (!movie || !plan) {
      spinner.hidden = true;
      modeEl.textContent = 'Unable to load movie.';
      return;
    }
    const pos = video.currentTime || 0;
    const src = video.currentSrc || '';
    if (retryCount === 0 && src.includes('/api/stream/')) {
      retryCount = 1;
      modeEl.textContent = 'Direct Play unsupported — trying Remux…';
      loadSource(`/api/remux/${encodeURIComponent(movie.id)}?start=${pos.toFixed(1)}`, 0, modeEl.textContent);
      return;
    }
    if (retryCount === 1 && src.includes('/api/remux/')) {
      retryCount = 2;
      modeEl.textContent = 'Remux unsupported — switching to compatible stream…';
      loadSource(`/api/transcode/${encodeURIComponent(movie.id)}?start=${pos.toFixed(1)}&max_height=720`, 0, modeEl.textContent);
      return;
    }
    if (retryCount >= 3) {
      spinner.hidden = true;
      modeEl.textContent = 'Playback failed. Check connection or try another format.';
      return;
    }
    retryCount += 1;
    modeEl.textContent = `Reconnecting (${retryCount}/3)…`;
    setTimeout(() => loadSource(src || plan.stream_url, pos, modeEl.textContent), 1500 * retryCount);
  });

  video.addEventListener('waiting', () => { spinner.hidden = false; });
  video.addEventListener('playing', () => { spinner.hidden = true; retryCount = 0; updatePlayIcon(); wakeControls(); });
  video.addEventListener('pause', () => { updatePlayIcon(); wakeControls(); saveProgress(true); });

  video.addEventListener('timeupdate', () => {
    const dur = video.duration || movie?.duration_secs || 0;
    const cur = video.currentTime || 0;
    if (dur > 0) {
      seekFill.style.width = `${Math.min(100, (cur / dur) * 100)}%`;
      seekInput.value = String(Math.round((cur / dur) * 1000));
    }
    timeReadout.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
    saveProgress(false);

    if (movie?.next_movie_id && dur > 60 && dur - cur <= 20) {
      $('#next-banner').hidden = false;
    }
  });

  video.addEventListener('progress', () => {
    const dur = video.duration || 0;
    if (dur > 0 && video.buffered.length > 0) {
      const end = video.buffered.end(video.buffered.length - 1);
      seekBuffer.style.width = `${Math.min(100, (end / dur) * 100)}%`;
    }
  });

  video.addEventListener('ended', () => {
    saveProgress(true);
    if (movie?.next_movie_id) {
      location.href = `/player.html?id=${encodeURIComponent(movie.next_movie_id)}`;
    }
  });

  // Controls
  $('#btn-play').addEventListener('click', () => (video.paused ? safePlay() : video.pause()));
  const centerPlay = $('#center-play');
  if (centerPlay) centerPlay.addEventListener('click', () => { safePlay(); wakeControls(); });
  video.addEventListener('click', () => {
    if (shell.classList.contains('idle')) {
      wakeControls();
    } else {
      video.paused ? safePlay() : video.pause();
    }
  });
  $('#btn-back').addEventListener('click', () => { video.currentTime = Math.max(0, video.currentTime - 10); wakeControls(); });
  $('#btn-fwd').addEventListener('click', () => { video.currentTime = Math.min(video.duration || 1e9, video.currentTime + 10); wakeControls(); });
  $('#btn-mute').addEventListener('click', () => { video.muted = !video.muted; });
  $('#vol-input').addEventListener('input', (e) => { video.volume = parseFloat(e.target.value); video.muted = video.volume === 0; });
  $('#sel-speed').addEventListener('change', (e) => { video.playbackRate = parseFloat(e.target.value); });
  seekInput.addEventListener('input', (e) => {
    const dur = video.duration || movie?.duration_secs || 0;
    if (dur > 0) video.currentTime = (parseFloat(e.target.value) / 1000) * dur;
  });

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else shell.requestFullscreen?.().catch(() => {});
  }
  $('#btn-fullscreen-top').addEventListener('click', toggleFullscreen);

  $('#next-play').addEventListener('click', () => {
    if (movie?.next_movie_id) location.href = `/player.html?id=${encodeURIComponent(movie.next_movie_id)}`;
  });
  $('#next-cancel').addEventListener('click', () => { $('#next-banner').hidden = true; });

  document.addEventListener('keydown', (e) => {
    if (['INPUT', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); video.paused ? video.play() : video.pause(); }
    else if (e.key === 'ArrowLeft' || e.key === 'j') video.currentTime = Math.max(0, video.currentTime - 10);
    else if (e.key === 'ArrowRight' || e.key === 'l') video.currentTime = Math.min(video.duration || 1e9, video.currentTime + 10);
    else if (e.key === 'f') toggleFullscreen();
    else if (e.key === 'm') video.muted = !video.muted;
    wakeControls();
  });

  shell.addEventListener('mousemove', wakeControls, { passive: true });
  shell.addEventListener('touchstart', wakeControls, { passive: true });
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

      attachSubtitles();
      populateAudioTracks();
      populateQualityMenu();

      const modeLabel = plan.method === 'direct_play'
        ? 'Direct Play'
        : plan.method === 'remux' ? 'Direct Stream (Remux)' : 'Transcode';

      const savedPos = movie.progress && !movie.progress.completed ? movie.progress.position_secs : 0;
      if (forceStartParam === '0' || savedPos < 10) {
        loadSource(plan.stream_url, 0, modeLabel);
      } else {
        $('#resume-text').textContent = `Resume from ${formatTime(savedPos)}?`;
        $('#resume-banner').hidden = false;
        $('#resume-yes').onclick = () => {
          $('#resume-banner').hidden = true;
          loadSource(plan.stream_url, savedPos, modeLabel);
        };
        $('#resume-no').onclick = () => {
          $('#resume-banner').hidden = true;
          loadSource(plan.stream_url, 0, modeLabel);
        };
        modeEl.textContent = modeLabel;
        spinner.hidden = true;
      }
    } catch (err) {
      titleEl.textContent = 'Playback Error';
      modeEl.textContent = err.message;
    }
  }

  init();
})();
