// PocketFilm Frontend — Vanilla JS, zero frameworks, lazy loading, fast navigation.
(() => {
  'use strict';

  const state = {
    user: null,
    setupRequired: false,
    view: 'home',
    genres: [],
    activeGenre: '',
    searchQuery: '',
    deferredInstallPrompt: null,
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDuration(secs) {
    if (!secs || secs <= 0) return '';
    const total = Math.floor(secs);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  }

  function formatBytes(bytes) {
    if (!bytes) return '—';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let idx = 0;
    let val = bytes;
    while (val >= 1024 && idx < units.length - 1) { val /= 1024; idx++; }
    return `${val.toFixed(idx >= 2 ? 1 : 0)} ${units[idx]}`;
  }

  function resBadge(m) {
    if (m.height >= 2160) return m.is_hdr10 ? '4K HDR' : '4K';
    if (m.height >= 1080) return '1080p';
    if (m.height >= 720) return '720p';
    if (m.height >= 480) return '480p';
    return '';
  }

  function hueFromId(id) {
    let h = 0;
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
    return h;
  }

  function toast(msg, ms = 2800) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.hidden = true; }, ms);
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    if (res.status === 401 && !path.startsWith('/api/auth/')) {
      state.user = null;
      showAuth(false);
      throw new Error('Authentication required');
    }
    if (!res.ok) {
      let msg = `Request failed (${res.status})`;
      try { const j = await res.json(); if (j.error) msg = j.error; } catch {}
      throw new Error(msg);
    }
    return res.json();
  }

  function renderPosterCard(m) {
    const badge = resBadge(m);
    const pct = m.duration_secs > 0 && m.progress_secs > 5
      ? Math.min(100, Math.round((m.progress_secs / m.duration_secs) * 100))
      : 0;
    const hue = hueFromId(m.id);
    const art = m.has_poster
      ? `<img src="/api/movies/${encodeURIComponent(m.id)}/artwork/poster" alt="${esc(m.title)}" loading="lazy" decoding="async">`
      : `<div class="poster-fallback" style="--hue:${hue}">
           <div class="poster-fallback-title">${esc(m.title)}</div>
           ${m.release_year ? `<div class="poster-fallback-year">${m.release_year}</div>` : ''}
         </div>`;

    return `
      <article class="poster-card" tabindex="0" role="button" data-movie-id="${esc(m.id)}" aria-label="${esc(m.title)}">
        <div class="poster-frame">
          ${art}
          ${badge ? `<span class="poster-badge">${badge}</span>` : ''}
          ${pct > 0 && !m.completed ? `<div class="poster-progress"><span style="width:${pct}%"></span></div>` : ''}
        </div>
        <div class="poster-info">
          <div class="poster-title">${esc(m.title)}</div>
          <div class="poster-sub">${[m.release_year, formatDuration(m.duration_secs)].filter(Boolean).join(' • ') || esc(m.container.toUpperCase())}</div>
        </div>
      </article>`;
  }

  function renderRow(title, items, viewLink) {
    if (!items || !items.length) return '';
    return `
      <section class="row-section">
        <div class="row-header">
          <h2 class="row-title">${esc(title)}</h2>
          ${viewLink ? `<button class="row-link" data-view="${esc(viewLink)}">See all</button>` : ''}
        </div>
        <div class="row-track">
          ${items.map(renderPosterCard).join('')}
        </div>
      </section>`;
  }

  function bindMovieClicks(root = document) {
    $$('[data-movie-id]', root).forEach((el) => {
      const open = () => openMovieDetail(el.dataset.movieId);
      el.addEventListener('click', open);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      });
    });
    $$('[data-view]', root).forEach((el) => {
      if (el.dataset.boundView) return;
      el.dataset.boundView = '1';
      el.addEventListener('click', (e) => {
        e.preventDefault();
        navigate(el.dataset.view);
      });
    });
  }

  function updateActiveNav() {
    $$('.nav-link, .bottom-nav button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === state.view);
    });
  }

  async function navigate(view) {
    state.view = view;
    location.hash = view;
    updateActiveNav();
    const main = $('#app-main');
    main.innerHTML = `<div class="section-pad page-header"><p>Loading…</p></div>`;
    try {
      if (view === 'home') await renderHome(main);
      else if (view === 'movies') await renderCatalog(main, 'Movies', 'title');
      else if (view === 'recent') await renderCatalog(main, 'Recently Added', 'recent');
      else if (view === 'continue') await renderContinue(main);
      else if (view === 'library') await renderLibrary(main);
      else if (view === 'search') await renderSearch(main);
      else if (view === 'settings') await renderSettings(main);
      else await renderHome(main);
    } catch (err) {
      if (state.user) {
        main.innerHTML = `<div class="section-pad page-header"><div class="empty-state">${esc(err.message)}</div></div>`;
      }
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  async function renderHome(main) {
    const data = await api('/api/home');
    state.genres = data.genres || [];

    const f = data.featured;
    let heroHtml = '';
    if (f) {
      const bgStyle = f.has_backdrop
        ? `background-image:url('/api/movies/${encodeURIComponent(f.id)}/artwork/backdrop')`
        : '';
      const hasResume = f.progress && f.progress.position_secs > 10 && !f.progress.completed;
      const playLabel = hasResume ? `Resume • ${formatDuration(f.progress.position_secs)}` : 'Play';
      heroHtml = `
        <section class="hero">
          <div class="hero-backdrop" style="${bgStyle}"></div>
          <div class="hero-content">
            <span class="hero-eyebrow">${hasResume ? 'Continue Watching' : 'Featured in Your Library'}</span>
            <h1 class="hero-title">${esc(f.title)}</h1>
            <div class="hero-meta">
              ${f.release_year ? `<span>${f.release_year}</span>` : ''}
              ${f.duration_secs ? `<span>${formatDuration(f.duration_secs)}</span>` : ''}
              ${resBadge(f) ? `<span class="badge badge-accent">${resBadge(f)}</span>` : ''}
              ${f.primary_audio_codec ? `<span class="badge">${esc(f.primary_audio_codec.toUpperCase())}</span>` : ''}
              ${f.genres.slice(0, 2).map((g) => `<span>${esc(g)}</span>`).join('')}
            </div>
            <p class="hero-overview">${esc(f.overview || 'Stream directly from your personal PocketFilm server with original quality playback.')}</p>
            <div class="hero-actions">
              <a class="btn btn-primary" href="/player.html?id=${encodeURIComponent(f.id)}">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4l15 8-15 8z"/></svg>
                ${esc(playLabel)}
              </a>
              <button class="btn btn-secondary" data-movie-id="${esc(f.id)}">Details</button>
            </div>
          </div>
        </section>`;
    } else {
      heroHtml = `
        <section class="section-pad page-header">
          <div class="empty-state">
            <h1>Your PocketFilm Library is Ready</h1>
            <p>Add movies to your configured media folder, then open Settings → Scan Library.</p>
            <button class="btn btn-primary" data-view="settings" style="margin-top:16px;">Open Settings</button>
          </div>
        </section>`;
    }

    main.innerHTML = heroHtml
      + renderRow('Continue Watching', data.continue_watching, 'continue')
      + renderRow('Recently Added', data.recently_added, 'recent')
      + renderRow('Popular in Library', data.popular, 'movies')
      + renderRow('Recently Watched', data.recently_watched, 'library');

    bindMovieClicks(main);
  }

  async function renderCatalog(main, heading, sort) {
    const res = await api(`/api/movies?sort=${encodeURIComponent(sort)}&limit=60&genre=${encodeURIComponent(state.activeGenre)}`);
    const genres = state.genres.length ? state.genres : await api('/api/genres');
    state.genres = genres;

    main.innerHTML = `
      <section class="section-pad page-header">
        <h1>${esc(heading)}</h1>
        <p>${res.total} title${res.total === 1 ? '' : 's'} available</p>
      </section>
      <section class="section-pad">
        ${genres.length ? `
          <div class="chip-row">
            <button class="chip ${!state.activeGenre ? 'active' : ''}" data-genre="">All</button>
            ${genres.map((g) => `<button class="chip ${state.activeGenre === g.slug ? 'active' : ''}" data-genre="${esc(g.slug)}">${esc(g.name)} (${g.movie_count})</button>`).join('')}
          </div>` : ''}
        ${res.items.length
          ? `<div class="media-grid">${res.items.map(renderPosterCard).join('')}</div>`
          : `<div class="empty-state">No movies found in this view yet.</div>`}
      </section>`;

    $$('[data-genre]', main).forEach((chip) => {
      chip.addEventListener('click', () => {
        state.activeGenre = chip.dataset.genre;
        renderCatalog(main, heading, sort);
      });
    });
    bindMovieClicks(main);
  }

  async function renderContinue(main) {
    const home = await api('/api/home');
    main.innerHTML = `
      <section class="section-pad page-header">
        <h1>Continue Watching</h1>
        <p>Pick up right where you left off across devices.</p>
      </section>
      <section class="section-pad">
        ${home.continue_watching.length
          ? `<div class="media-grid">${home.continue_watching.map(renderPosterCard).join('')}</div>`
          : `<div class="empty-state">Nothing in progress yet. Start watching a movie to track it here.</div>`}
      </section>`;
    bindMovieClicks(main);
  }

  async function renderLibrary(main) {
    const home = await api('/api/home');
    const genres = home.genres || [];
    main.innerHTML = `
      <section class="section-pad page-header">
        <h1>My Library</h1>
        <p>Collections and watch history.</p>
      </section>
      <section class="section-pad">
        ${genres.length ? `
          <div class="chip-row">
            ${genres.map((g) => `<button class="chip" data-jump-genre="${esc(g.slug)}">${esc(g.name)} (${g.movie_count})</button>`).join('')}
          </div>` : ''}
      </section>
      ${renderRow('Recently Watched', home.recently_watched)}
      ${renderRow('Recently Added', home.recently_added, 'recent')}`;

    $$('[data-jump-genre]', main).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeGenre = btn.dataset.jumpGenre;
        navigate('movies');
      });
    });
    bindMovieClicks(main);
  }

  async function renderSearch(main) {
    main.innerHTML = `
      <section class="section-pad page-header">
        <h1>Search</h1>
        <div class="search-bar">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input id="search-input" type="search" placeholder="Search titles, descriptions…" value="${esc(state.searchQuery)}" autocomplete="off">
        </div>
      </section>
      <section id="search-results" class="section-pad"></section>`;

    const input = $('#search-input', main);
    const results = $('#search-results', main);
    let timer;

    async function runSearch(q) {
      state.searchQuery = q;
      const res = await api(`/api/movies?search=${encodeURIComponent(q)}&limit=40`);
      results.innerHTML = res.items.length
        ? `<div class="media-grid">${res.items.map(renderPosterCard).join('')}</div>`
        : `<div class="empty-state">No matches for "${esc(q)}".</div>`;
      bindMovieClicks(results);
    }

    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => runSearch(input.value.trim()), 200);
    });
    input.focus();
    await runSearch(state.searchQuery);
  }

  async function renderSettings(main) {
    const [prefs, health] = await Promise.all([
      api('/api/preferences'),
      api('/api/health').catch(() => null),
    ]);
    const isAdmin = state.user?.role === 'admin';

    main.innerHTML = `
      <section class="section-pad page-header">
        <h1>Settings</h1>
        <p>Signed in as <strong>${esc(state.user.display_name)}</strong> (${esc(state.user.role)})</p>
      </section>
      <section class="section-pad" style="max-width:900px;">
        <div class="panel">
          <h2>Playback Preferences</h2>
          <form id="prefs-form">
            <div class="form-grid">
              <div class="field">
                <label for="pref-audio">Preferred audio language</label>
                <input id="pref-audio" type="text" value="${esc(prefs.preferred_audio_lang)}">
              </div>
              <div class="field">
                <label for="pref-sub">Preferred subtitle language</label>
                <input id="pref-sub" type="text" value="${esc(prefs.preferred_subtitle_lang)}">
              </div>
              <div class="field">
                <label for="pref-speed">Default speed</label>
                <select id="pref-speed">
                  ${[0.75, 1, 1.25, 1.5, 2].map((s) => `<option value="${s}" ${Number(prefs.default_playback_speed) === s ? 'selected' : ''}>${s}x</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label for="pref-quality">Preferred quality</label>
                <select id="pref-quality">
                  ${['auto', 'original', '1080p', '720p', '480p', '360p'].map((q) => `<option value="${q}" ${prefs.preferred_quality === q ? 'selected' : ''}>${q}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="toggle-row" style="margin-top:10px;">
              <span>Enable subtitles by default</span>
              <input id="pref-subs-on" type="checkbox" ${prefs.subtitles_enabled ? 'checked' : ''}>
            </div>
            <div class="toggle-row">
              <span>Autoplay next movie</span>
              <input id="pref-autoplay" type="checkbox" ${prefs.autoplay_next ? 'checked' : ''}>
            </div>
            <div class="toggle-row">
              <span>Reduced motion</span>
              <input id="pref-motion" type="checkbox" ${prefs.reduced_motion ? 'checked' : ''}>
            </div>
            <div style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap;">
              <button class="btn btn-primary btn-sm" type="submit">Save Preferences</button>
              ${state.deferredInstallPrompt ? `<button id="install-pwa-btn" class="btn btn-secondary btn-sm" type="button">Install App</button>` : ''}
              <button id="logout-btn" class="btn btn-danger btn-sm" type="button">Sign Out</button>
            </div>
          </form>
        </div>

        ${health ? `
        <div class="panel">
          <h2>Server Health</h2>
          <div class="stat-grid">
            <div class="stat-tile"><span>Status</span><strong style="color:${health.status === 'healthy' ? 'var(--ok)' : 'var(--accent)'}">${esc(health.status)}</strong></div>
            <div class="stat-tile"><span>Active Streams</span><strong>${health.metrics.active_streams}</strong></div>
            <div class="stat-tile"><span>Direct Plays</span><strong>${health.metrics.total_direct_play}</strong></div>
            <div class="stat-tile"><span>Memory RSS</span><strong>${health.memory_rss_mb != null ? `${health.memory_rss_mb} MB` : 'N/A'}</strong></div>
            <div class="stat-tile"><span>Free Storage</span><strong>${health.storage_free_mb != null ? `${health.storage_free_mb} MB` : 'N/A'}</strong></div>
            <div class="stat-tile"><span>FFmpeg / Probe</span><strong>${health.ffmpeg_available ? 'Yes' : 'No'} / ${health.ffprobe_available ? 'Yes' : 'No'}</strong></div>
          </div>
          ${isAdmin ? `
            <div style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap;">
              <button id="scan-btn" class="btn btn-primary btn-sm" type="button">Scan Media Library</button>
            </div>` : ''}
        </div>` : ''}
      </section>`;

    $('#prefs-form', main).addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const updated = await api('/api/preferences', {
          method: 'PUT',
          body: JSON.stringify({
            user_id: state.user.id,
            preferred_audio_lang: $('#pref-audio').value.trim() || 'en',
            preferred_subtitle_lang: $('#pref-sub').value.trim() || 'en',
            subtitles_enabled: $('#pref-subs-on').checked,
            default_playback_speed: parseFloat($('#pref-speed').value),
            preferred_quality: $('#pref-quality').value,
            autoplay_next: $('#pref-autoplay').checked,
            reduced_motion: $('#pref-motion').checked,
          }),
        });
        document.body.classList.toggle('reduced-motion', updated.reduced_motion);
        toast('Preferences saved.');
      } catch (err) {
        toast(err.message);
      }
    });

    const installBtn = $('#install-pwa-btn', main);
    if (installBtn && state.deferredInstallPrompt) {
      installBtn.addEventListener('click', async () => {
        state.deferredInstallPrompt.prompt();
        await state.deferredInstallPrompt.userChoice;
        state.deferredInstallPrompt = null;
        installBtn.remove();
      });
    }

    $('#logout-btn', main).addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' });
      state.user = null;
      showAuth(false);
    });

    const scanBtn = $('#scan-btn', main);
    if (scanBtn) {
      scanBtn.addEventListener('click', async () => {
        scanBtn.disabled = true;
        scanBtn.textContent = 'Scanning…';
        try {
          const r = await api('/api/admin/scan', { method: 'POST' });
          toast(`Scanned ${r.scanned_files} files (+${r.added} added, ${r.updated} updated).`);
        } catch (err) {
          toast(err.message);
        } finally {
          scanBtn.disabled = false;
          scanBtn.textContent = 'Scan Media Library';
        }
      });
    }
  }

  async function openMovieDetail(movieId) {
    const modal = $('#detail-modal');
    const content = $('#detail-content');
    modal.hidden = false;
    content.innerHTML = `<div class="modal-body" style="padding:40px 28px;"><p>Loading details…</p></div>`;
    try {
      const m = await api(`/api/movies/${encodeURIComponent(movieId)}`);
      const bgStyle = m.has_backdrop
        ? `background-image:url('/api/movies/${encodeURIComponent(m.id)}/artwork/backdrop')`
        : '';
      const hasResume = m.progress && m.progress.position_secs > 10 && !m.progress.completed;
      const playUrl = `/player.html?id=${encodeURIComponent(m.id)}`;

      content.innerHTML = `
        <div class="modal-hero" style="${bgStyle}">
          <div class="modal-hero-inner">
            <h2 id="detail-title" style="font-size:clamp(1.5rem,3vw,2.2rem);margin:0 0 8px;">${esc(m.title)}</h2>
            <div class="hero-meta" style="margin-bottom:0;">
              ${m.release_year ? `<span>${m.release_year}</span>` : ''}
              ${m.duration_secs ? `<span>${formatDuration(m.duration_secs)}</span>` : ''}
              ${resBadge(m) ? `<span class="badge badge-accent">${resBadge(m)}</span>` : ''}
              ${m.genres.map((g) => `<span class="badge">${esc(g)}</span>`).join('')}
            </div>
          </div>
        </div>
        <div class="modal-body">
          <div class="hero-actions" style="margin:12px 0 18px;">
            <a class="btn btn-primary" href="${playUrl}">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4l15 8-15 8z"/></svg>
              ${hasResume ? `Resume (${formatDuration(m.progress.position_secs)})` : 'Play'}
            </a>
            ${hasResume ? `<a class="btn btn-secondary" href="${playUrl}&start=0">Play from Start</a>` : ''}
            ${state.user?.role === 'admin' && !m.hls_ready
              ? `<button id="gen-hls-btn" class="btn btn-ghost btn-sm" type="button">Generate Adaptive HLS</button>`
              : m.hls_ready ? `<span class="badge badge-accent" style="align-self:center;">HLS Ready</span>` : ''}
          </div>
          <p style="color:var(--text-muted);margin:0;">${esc(m.overview || 'Direct Play-first streaming with original quality preserved.')}</p>
          <div class="detail-grid">
            <div class="detail-kv"><span>Container</span><strong>${esc((m.container || '—').toUpperCase())}</strong></div>
            <div class="detail-kv"><span>Video</span><strong>${esc((m.video_codec || '—').toUpperCase())} ${m.height ? `${m.height}p` : ''}</strong></div>
            <div class="detail-kv"><span>Audio</span><strong>${esc((m.primary_audio_codec || '—').toUpperCase())} ${m.primary_audio_channels ? `${m.primary_audio_channels}ch` : ''}</strong></div>
            <div class="detail-kv"><span>Subtitles</span><strong>${m.subtitles.length ? `${m.subtitles.length} track${m.subtitles.length === 1 ? '' : 's'}` : 'None'}</strong></div>
            <div class="detail-kv"><span>Frame Rate</span><strong>${m.fps ? `${m.fps} fps` : '—'}</strong></div>
            <div class="detail-kv"><span>File Size</span><strong>${formatBytes(m.file_size)}</strong></div>
          </div>
        </div>`;

      const hlsBtn = $('#gen-hls-btn', content);
      if (hlsBtn) {
        hlsBtn.addEventListener('click', async () => {
          try {
            await api(`/api/admin/hls/${encodeURIComponent(m.id)}`, { method: 'POST', body: '{}' });
            hlsBtn.textContent = 'HLS Queued';
            hlsBtn.disabled = true;
            toast('Adaptive HLS generation queued in background.');
          } catch (err) {
            toast(err.message);
          }
        });
      }
    } catch (err) {
      content.innerHTML = `<div class="modal-body" style="padding:36px 28px;"><p class="error-text">${esc(err.message)}</p></div>`;
    }
  }

  function showAuth(isSetup) {
    state.setupRequired = isSetup;
    $('#app-shell').hidden = true;
    $('#auth-screen').hidden = false;
    $('#auth-display-wrap').hidden = !isSetup;
    $('#auth-title').textContent = isSetup ? 'Create Admin Account' : 'Sign in to PocketFilm';
    $('#auth-subtitle').textContent = isSetup
      ? 'Set up the first administrator account for your PocketFilm server.'
      : 'Enter your account credentials to access your library.';
    $('#auth-submit').textContent = isSetup ? 'Create Account & Start' : 'Sign In';
    $('#auth-error').textContent = '';
  }

  async function initApp() {
    $('#app-shell').hidden = false;
    $('#auth-screen').hidden = true;
    const initial = (location.hash || '#home').slice(1);
    const valid = ['home', 'movies', 'recent', 'continue', 'library', 'search', 'settings'];
    await navigate(valid.includes(initial) ? initial : 'home');
  }

  $('#auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#auth-error');
    errEl.textContent = '';
    const username = $('#auth-username').value.trim();
    const password = $('#auth-password').value;
    const display_name = $('#auth-display').value.trim();
    try {
      const endpoint = state.setupRequired ? '/api/auth/setup' : '/api/auth/login';
      const user = await api(endpoint, {
        method: 'POST',
        body: JSON.stringify(state.setupRequired ? { username, password, display_name } : { username, password }),
      });
      state.user = user;
      await initApp();
    } catch (err) {
      errEl.textContent = err.message;
    }
  });

  $('#detail-close').addEventListener('click', () => { $('#detail-modal').hidden = true; });
  $('#detail-modal').addEventListener('click', (e) => {
    if (e.target.id === 'detail-modal') e.target.hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#detail-modal').hidden) $('#detail-modal').hidden = true;
  });

  window.addEventListener('scroll', () => {
    $('#topbar').classList.toggle('scrolled', window.scrollY > 24);
  }, { passive: true });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Bind static nav buttons
  bindMovieClicks(document);

  (async () => {
    try {
      const status = await api('/api/auth/status');
      if (status.authenticated && status.user) {
        state.user = status.user;
        await initApp();
      } else {
        showAuth(status.setup_required);
      }
    } catch {
      showAuth(false);
    }
  })();
})();
