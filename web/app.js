// PocketFilm Frontend — Apple & Google dual-theme UI, auto video-frame thumbnails, Mobile + PC fit.
(() => {
  'use strict';

  const state = {
    view: 'home',
    theme: localStorage.getItem('pf-theme') === 'google' ? 'google' : 'apple',
    genres: [],
    activeGenre: '',
    searchQuery: '',
    deferredInstallPrompt: null,
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function applyTheme(theme) {
    state.theme = theme === 'google' ? 'google' : 'apple';
    document.documentElement.dataset.theme = state.theme;
    localStorage.setItem('pf-theme', state.theme);
    const metaTheme = $('meta[name="theme-color"]');
    if (metaTheme) metaTheme.content = state.theme === 'google' ? '#0f1116' : '#000000';
    $$('[data-set-theme]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.setTheme === state.theme);
    });
  }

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

  function toast(msg, ms = 2600) {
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
    if (!res.ok) {
      let msg = `Request failed (${res.status})`;
      try { const j = await res.json(); if (j.error) msg = j.error; } catch {}
      throw new Error(msg);
    }
    return res.json();
  }

  function attachFallbackHandlers(root) {
    $$('img[data-fallback-title]', root).forEach((img) => {
      if (img.dataset.boundFallback) return;
      img.dataset.boundFallback = '1';
      img.addEventListener('error', () => {
        const frame = img.closest('.poster-frame');
        if (!frame) return;
        const slate = document.createElement('div');
        slate.className = 'poster-slate';
        slate.innerHTML = `
          <div class="poster-slate-top">${esc(img.dataset.fallbackMeta || 'VIDEO')}</div>
          <div class="poster-slate-title">${esc(img.dataset.fallbackTitle || '')}</div>`;
        img.replaceWith(slate);
      });
    });
  }

  function renderPosterCard(m) {
    const badge = resBadge(m);
    const pct = m.duration_secs > 0 && m.progress_secs > 5
      ? Math.min(100, Math.round((m.progress_secs / m.duration_secs) * 100))
      : 0;
    const formatTag = [badge, (m.container || '').toUpperCase()].filter(Boolean).join(' · ');
    const sub = [m.release_year, formatDuration(m.duration_secs)].filter(Boolean).join(' · ')
      || esc((m.container || 'video').toUpperCase());

    return `
      <article class="poster-card" tabindex="0" role="button" data-movie-id="${esc(m.id)}" aria-label="${esc(m.title)}">
        <div class="poster-frame">
          <img
            src="/api/movies/${encodeURIComponent(m.id)}/artwork/poster"
            alt="${esc(m.title)}"
            loading="lazy"
            decoding="async"
            data-fallback-title="${esc(m.title)}"
            data-fallback-meta="${esc(formatTag || 'VIDEO')}">
          ${badge ? `<span class="poster-badge">${badge}</span>` : ''}
          ${pct > 0 && !m.completed ? `<div class="poster-progress"><span style="width:${pct}%"></span></div>` : ''}
        </div>
        <div class="poster-info">
          <div class="poster-title">${esc(m.title)}</div>
          <div class="poster-sub">${sub}</div>
        </div>
      </article>`;
  }

  function renderRow(title, items, viewLink, rowId) {
    if (!items || !items.length) return '';
    return `
      <section class="row-section">
        <div class="row-header">
          <h2 class="row-title">${esc(title)}</h2>
          <div class="row-controls">
            <button class="row-arrow" type="button" data-scroll-row="${rowId}" data-dir="-1" aria-label="Scroll left">&#8249;</button>
            <button class="row-arrow" type="button" data-scroll-row="${rowId}" data-dir="1" aria-label="Scroll right">&#8250;</button>
            ${viewLink ? `<button class="row-link" type="button" data-view="${esc(viewLink)}">See all</button>` : ''}
          </div>
        </div>
        <div class="row-track-wrap">
          <div class="row-track" id="row-${rowId}">
            ${items.map(renderPosterCard).join('')}
          </div>
        </div>
      </section>`;
  }

  function bindInteractive(root = document) {
    attachFallbackHandlers(root);

    $$('[data-movie-id]', root).forEach((el) => {
      if (el.dataset.boundMovie) return;
      el.dataset.boundMovie = '1';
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

    $$('[data-set-theme]', root).forEach((btn) => {
      if (btn.dataset.boundTheme) return;
      btn.dataset.boundTheme = '1';
      btn.addEventListener('click', () => applyTheme(btn.dataset.setTheme));
    });

    $$('[data-scroll-row]', root).forEach((btn) => {
      if (btn.dataset.boundScroll) return;
      btn.dataset.boundScroll = '1';
      btn.addEventListener('click', () => {
        const track = $(`#row-${btn.dataset.scrollRow}`);
        if (!track) return;
        const dir = parseInt(btn.dataset.dir, 10) || 1;
        track.scrollBy({ left: dir * Math.round(track.clientWidth * 0.78), behavior: 'smooth' });
      });
    });
  }

  function updateActiveNav() {
    $$('.nav-link, .bottom-nav button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === state.view);
    });
  }

  async function triggerScan(btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'Scanning…'; }
    try {
      const r = await api('/api/admin/scan', { method: 'POST' });
      toast(`Indexed ${r.scanned_files} file${r.scanned_files === 1 ? '' : 's'} (+${r.added} new, ${r.updated} updated).`);
      if (['home', 'movies', 'recent'].includes(state.view)) {
        await navigate(state.view);
      }
    } catch (err) {
      toast(err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Scan Library'; }
    }
  }

  async function navigate(view) {
    state.view = view;
    if (location.hash !== `#${view}`) location.hash = view;
    updateActiveNav();
    const main = $('#app-main');
    main.innerHTML = `<div class="container page-header"><p>Loading…</p></div>`;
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
      main.innerHTML = `<div class="container page-header"><div class="empty-state">${esc(err.message)}</div></div>`;
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  async function renderHome(main) {
    const data = await api('/api/home');
    state.genres = data.genres || [];

    const f = data.featured;
    let heroHtml = '';
    if (f) {
      const bgStyle = `background-image:url('/api/movies/${encodeURIComponent(f.id)}/artwork/backdrop')`;
      const hasResume = f.progress && f.progress.position_secs > 10 && !f.progress.completed;
      const playLabel = hasResume ? `Resume · ${formatDuration(f.progress.position_secs)}` : 'Play';
      const metaParts = [
        f.release_year,
        formatDuration(f.duration_secs),
        f.genres?.slice(0, 2).join(', '),
      ].filter(Boolean);

      heroHtml = `
        <div class="hero-wrap">
          <section class="hero">
            <div class="hero-backdrop" style="${bgStyle}"></div>
            <div class="hero-inner">
              <div class="hero-content">
                <h1 class="hero-title">${esc(f.title)}</h1>
                <div class="hero-meta">
                  ${metaParts.map((p) => `<span>${esc(p)}</span>`).join('<span>·</span>')}
                  ${resBadge(f) ? `<span class="badge">${resBadge(f)}</span>` : ''}
                  ${f.primary_audio_codec ? `<span class="badge">${esc(f.primary_audio_codec.toUpperCase())}</span>` : ''}
                </div>
                ${f.overview ? `<p class="hero-overview">${esc(f.overview)}</p>` : ''}
                <div class="hero-actions">
                  <a class="btn btn-primary" href="/player.html?id=${encodeURIComponent(f.id)}">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4l15 8-15 8z"/></svg>
                    ${esc(playLabel)}
                  </a>
                  <button class="btn btn-secondary" type="button" data-movie-id="${esc(f.id)}">Details</button>
                </div>
              </div>
            </div>
          </section>
        </div>`;
    } else {
      heroHtml = `
        <section class="container page-header">
          <div class="empty-state">
            <h1>No Movies Indexed</h1>
            <p>Scan your configured movies folder to populate the library.</p>
            <div style="margin-top:18px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
              <button id="empty-scan-btn" class="btn btn-primary" type="button">Scan Library</button>
              <button class="btn btn-secondary" type="button" data-view="settings">Settings</button>
            </div>
          </div>
        </section>`;
    }

    main.innerHTML = heroHtml
      + renderRow('Continue Watching', data.continue_watching, 'continue', 'cw')
      + renderRow('Recently Added', data.recently_added, 'recent', 'recent')
      + renderRow('Popular', data.popular, 'movies', 'pop')
      + renderRow('Recently Watched', data.recently_watched, 'library', 'rw');

    const emptyScan = $('#empty-scan-btn', main);
    if (emptyScan) emptyScan.addEventListener('click', () => triggerScan(emptyScan));
    bindInteractive(main);
  }

  async function renderCatalog(main, heading, sort) {
    const res = await api(`/api/movies?sort=${encodeURIComponent(sort)}&limit=100&genre=${encodeURIComponent(state.activeGenre)}`);
    const genres = state.genres.length ? state.genres : await api('/api/genres');
    state.genres = genres;

    main.innerHTML = `
      <section class="container page-header" style="display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div>
          <h1>${esc(heading)}</h1>
          <p>${res.total} title${res.total === 1 ? '' : 's'}</p>
        </div>
        <button id="cat-scan-btn" class="btn btn-secondary btn-sm" type="button">Scan Library</button>
      </section>
      <section class="container">
        ${genres.length ? `
          <div class="chip-row">
            <button class="chip ${!state.activeGenre ? 'active' : ''}" data-genre="">All</button>
            ${genres.map((g) => `<button class="chip ${state.activeGenre === g.slug ? 'active' : ''}" data-genre="${esc(g.slug)}">${esc(g.name)} (${g.movie_count})</button>`).join('')}
          </div>` : ''}
        ${res.items.length
          ? `<div class="media-grid">${res.items.map(renderPosterCard).join('')}</div>`
          : `<div class="empty-state">No movies found.</div>`}
      </section>`;

    $('#cat-scan-btn', main).addEventListener('click', (e) => triggerScan(e.currentTarget));
    $$('[data-genre]', main).forEach((chip) => {
      chip.addEventListener('click', () => {
        state.activeGenre = chip.dataset.genre;
        renderCatalog(main, heading, sort);
      });
    });
    bindInteractive(main);
  }

  async function renderContinue(main) {
    const home = await api('/api/home');
    main.innerHTML = `
      <section class="container page-header">
        <h1>Continue Watching</h1>
      </section>
      <section class="container">
        ${home.continue_watching.length
          ? `<div class="media-grid">${home.continue_watching.map(renderPosterCard).join('')}</div>`
          : `<div class="empty-state">No movies in progress.</div>`}
      </section>`;
    bindInteractive(main);
  }

  async function renderLibrary(main) {
    const home = await api('/api/home');
    const genres = home.genres || [];
    main.innerHTML = `
      <section class="container page-header">
        <h1>Library</h1>
      </section>
      <section class="container">
        ${genres.length ? `
          <div class="chip-row">
            ${genres.map((g) => `<button class="chip" data-jump-genre="${esc(g.slug)}">${esc(g.name)} (${g.movie_count})</button>`).join('')}
          </div>` : ''}
      </section>
      ${renderRow('Recently Watched', home.recently_watched, null, 'lib-rw')}
      ${renderRow('Recently Added', home.recently_added, 'recent', 'lib-ra')}`;

    $$('[data-jump-genre]', main).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeGenre = btn.dataset.jumpGenre;
        navigate('movies');
      });
    });
    bindInteractive(main);
  }

  async function renderSearch(main) {
    main.innerHTML = `
      <section class="container page-header">
        <h1>Search</h1>
        <div class="search-bar">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input id="search-input" type="search" placeholder="Search titles…" value="${esc(state.searchQuery)}" autocomplete="off">
        </div>
      </section>
      <section id="search-results" class="container"></section>`;

    const input = $('#search-input', main);
    const results = $('#search-results', main);
    let timer;

    async function runSearch(q) {
      state.searchQuery = q;
      const res = await api(`/api/movies?search=${encodeURIComponent(q)}&limit=48`);
      results.innerHTML = res.items.length
        ? `<div class="media-grid">${res.items.map(renderPosterCard).join('')}</div>`
        : `<div class="empty-state">No matches for "${esc(q)}".</div>`;
      bindInteractive(results);
    }

    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => runSearch(input.value.trim()), 180);
    });
    await runSearch(state.searchQuery);
  }

  async function renderSettings(main) {
    const [prefs, health] = await Promise.all([
      api('/api/preferences'),
      api('/api/health').catch(() => null),
    ]);

    main.innerHTML = `
      <section class="container page-header">
        <h1>Settings</h1>
      </section>
      <section class="container" style="max-width:820px;">
        <div class="panel">
          <h2>Appearance</h2>
          <div class="toggle-row" style="border-bottom:none;padding:4px 0;">
            <span>Interface Theme</span>
            <div class="theme-switch" role="group" aria-label="Interface theme">
              <button type="button" data-set-theme="apple" class="${state.theme === 'apple' ? 'active' : ''}">Apple</button>
              <button type="button" data-set-theme="google" class="${state.theme === 'google' ? 'active' : ''}">Google</button>
            </div>
          </div>
        </div>

        ${health ? `
        <div class="panel">
          <h2>Server</h2>
          <div class="stat-grid">
            <div class="stat-tile"><span>Status</span><strong style="color:${health.status === 'healthy' ? 'var(--ok)' : 'var(--warn)'}">${esc(health.status)}</strong></div>
            <div class="stat-tile"><span>Active Streams</span><strong>${health.metrics.active_streams}</strong></div>
            <div class="stat-tile"><span>Direct Plays</span><strong>${health.metrics.total_direct_play}</strong></div>
            <div class="stat-tile"><span>Memory</span><strong>${health.memory_rss_mb != null ? `${health.memory_rss_mb} MB` : 'N/A'}</strong></div>
            <div class="stat-tile"><span>Free Storage</span><strong>${health.storage_free_mb != null ? `${health.storage_free_mb} MB` : 'N/A'}</strong></div>
            <div class="stat-tile"><span>FFmpeg / Probe</span><strong>${health.ffmpeg_available ? 'Yes' : 'No'} / ${health.ffprobe_available ? 'Yes' : 'No'}</strong></div>
          </div>
          <div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap;">
            <button id="scan-btn" class="btn btn-primary btn-sm" type="button">Scan Library</button>
            ${state.deferredInstallPrompt ? `<button id="install-pwa-btn" class="btn btn-secondary btn-sm" type="button">Install App</button>` : ''}
          </div>
        </div>` : ''}

        <div class="panel">
          <h2>Playback</h2>
          <form id="prefs-form">
            <div class="form-grid">
              <div class="field">
                <label for="pref-audio">Audio language</label>
                <input id="pref-audio" type="text" value="${esc(prefs.preferred_audio_lang)}">
              </div>
              <div class="field">
                <label for="pref-sub">Subtitle language</label>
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
            <div class="toggle-row" style="margin-top:8px;">
              <span>Enable subtitles by default</span>
              <input id="pref-subs-on" type="checkbox" ${prefs.subtitles_enabled ? 'checked' : ''}>
            </div>
            <div class="toggle-row">
              <span>Autoplay next movie</span>
              <input id="pref-autoplay" type="checkbox" ${prefs.autoplay_next ? 'checked' : ''}>
            </div>
            <div class="toggle-row">
              <span>Reduce motion</span>
              <input id="pref-motion" type="checkbox" ${prefs.reduced_motion ? 'checked' : ''}>
            </div>
            <div style="margin-top:14px;">
              <button class="btn btn-primary btn-sm" type="submit">Save Preferences</button>
            </div>
          </form>
        </div>
      </section>`;

    bindInteractive(main);
    const scanBtn = $('#scan-btn', main);
    if (scanBtn) scanBtn.addEventListener('click', () => triggerScan(scanBtn));

    const installBtn = $('#install-pwa-btn', main);
    if (installBtn && state.deferredInstallPrompt) {
      installBtn.addEventListener('click', async () => {
        state.deferredInstallPrompt.prompt();
        await state.deferredInstallPrompt.userChoice;
        state.deferredInstallPrompt = null;
        installBtn.remove();
      });
    }

    $('#prefs-form', main).addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const updated = await api('/api/preferences', {
          method: 'PUT',
          body: JSON.stringify({
            user_id: prefs.user_id || 'default-viewer',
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
  }

  async function openMovieDetail(movieId) {
    const modal = $('#detail-modal');
    const content = $('#detail-content');
    modal.hidden = false;
    content.innerHTML = `<div class="modal-body" style="padding:36px 24px;"><p>Loading…</p></div>`;
    try {
      const m = await api(`/api/movies/${encodeURIComponent(movieId)}`);
      const bgStyle = `background-image:url('/api/movies/${encodeURIComponent(m.id)}/artwork/backdrop')`;
      const hasResume = m.progress && m.progress.position_secs > 10 && !m.progress.completed;
      const playUrl = `/player.html?id=${encodeURIComponent(m.id)}`;

      content.innerHTML = `
        <div class="modal-hero" style="${bgStyle}">
          <div class="modal-hero-inner">
            <h2 id="detail-title" style="font-size:clamp(1.35rem,3vw,2rem);margin:0 0 8px;">${esc(m.title)}</h2>
            <div class="hero-meta" style="margin-bottom:0;">
              ${m.release_year ? `<span>${m.release_year}</span>` : ''}
              ${m.duration_secs ? `<span>${formatDuration(m.duration_secs)}</span>` : ''}
              ${resBadge(m) ? `<span class="badge">${resBadge(m)}</span>` : ''}
              ${m.genres.map((g) => `<span class="badge">${esc(g)}</span>`).join('')}
            </div>
          </div>
        </div>
        <div class="modal-body">
          <div class="hero-actions" style="margin:14px 0;">
            <a class="btn btn-primary" href="${playUrl}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4l15 8-15 8z"/></svg>
              ${hasResume ? `Resume (${formatDuration(m.progress.position_secs)})` : 'Play'}
            </a>
            ${hasResume ? `<a class="btn btn-secondary" href="${playUrl}&start=0">Start Over</a>` : ''}
            ${!m.hls_ready
              ? `<button id="gen-hls-btn" class="btn btn-ghost btn-sm" type="button">Prepare HLS</button>`
              : `<span class="badge" style="align-self:center;">HLS Ready</span>`}
          </div>
          ${m.overview ? `<p style="color:var(--text-muted);margin:0;font-size:0.92rem;">${esc(m.overview)}</p>` : ''}
          <div class="detail-grid">
            <div class="detail-kv"><span>Container</span><strong>${esc((m.container || '—').toUpperCase())}</strong></div>
            <div class="detail-kv"><span>Video</span><strong>${esc((m.video_codec || '—').toUpperCase())} ${m.height ? `${m.height}p` : ''}</strong></div>
            <div class="detail-kv"><span>Audio</span><strong>${esc((m.primary_audio_codec || '—').toUpperCase())} ${m.primary_audio_channels ? `${m.primary_audio_channels}ch` : ''}</strong></div>
            <div class="detail-kv"><span>Subtitles</span><strong>${m.subtitles.length ? `${m.subtitles.length} track${m.subtitles.length === 1 ? '' : 's'}` : 'None'}</strong></div>
            <div class="detail-kv"><span>Frame Rate</span><strong>${m.fps ? `${m.fps} fps` : '—'}</strong></div>
            <div class="detail-kv"><span>Size</span><strong>${formatBytes(m.file_size)}</strong></div>
          </div>
        </div>`;

      const hlsBtn = $('#gen-hls-btn', content);
      if (hlsBtn) {
        hlsBtn.addEventListener('click', async () => {
          try {
            await api(`/api/admin/hls/${encodeURIComponent(m.id)}`, { method: 'POST', body: '{}' });
            hlsBtn.textContent = 'HLS Queued';
            hlsBtn.disabled = true;
            toast('HLS generation queued.');
          } catch (err) {
            toast(err.message);
          }
        });
      }
    } catch (err) {
      content.innerHTML = `<div class="modal-body" style="padding:32px 24px;"><p>${esc(err.message)}</p></div>`;
    }
  }

  $('#detail-close').addEventListener('click', () => { $('#detail-modal').hidden = true; });
  $('#detail-modal').addEventListener('click', (e) => {
    if (e.target.id === 'detail-modal') e.target.hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#detail-modal').hidden) $('#detail-modal').hidden = true;
  });

  window.addEventListener('scroll', () => {
    $('#topbar').classList.toggle('scrolled', window.scrollY > 18);
  }, { passive: true });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  applyTheme(state.theme);
  bindInteractive(document);

  const initial = (location.hash || '#home').slice(1);
  const valid = ['home', 'movies', 'recent', 'continue', 'library', 'search', 'settings'];
  navigate(valid.includes(initial) ? initial : 'home');
})();
