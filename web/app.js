// PocketFilm — Clean Movie Name List, Default Browser Player, Apple & Google Settings
(() => {
  'use strict';

  const state = {
    view: 'movies',
    theme: localStorage.getItem('pf-theme') === 'google' ? 'google' : 'apple',
    movies: [],
    search: '',
    prefs: null,
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function applyTheme(theme) {
    state.theme = theme === 'google' ? 'google' : 'apple';
    document.documentElement.dataset.theme = state.theme;
    localStorage.setItem('pf-theme', state.theme);
    const metaTheme = $('meta[name="theme-color"]');
    if (metaTheme) metaTheme.content = state.theme === 'google' ? '#111318' : '#000000';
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

  function resTag(m) {
    if (m.height >= 2160) return m.is_hdr10 ? '4K HDR' : '4K';
    if (m.height >= 1080) return '1080p';
    if (m.height >= 720) return '720p';
    if (m.height >= 480) return '480p';
    return '';
  }

  function toast(msg, ms = 2500) {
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

  function updateActiveNav() {
    $$('.nav-link, .bottom-nav button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === state.view);
    });
  }

  function bindNav(root = document) {
    $$('[data-view]', root).forEach((el) => {
      if (el.dataset.boundView) return;
      el.dataset.boundView = '1';
      el.addEventListener('click', (e) => {
        e.preventDefault();
        navigate(el.dataset.view);
      });
    });
  }

  async function navigate(view) {
    state.view = view === 'settings' ? 'settings' : 'movies';
    if (location.hash !== `#${state.view}`) location.hash = state.view;
    updateActiveNav();
    const main = $('#app-main');
    try {
      if (state.view === 'settings') await renderSettings(main);
      else await renderMovies(main);
    } catch (err) {
      main.innerHTML = `<div class="empty-box"><p>${esc(err.message)}</p></div>`;
    }
  }

  function renderMovieRows(items) {
    if (!items.length) {
      return `
        <div class="empty-box">
          <p>${state.search ? `No movies matching "${esc(state.search)}"` : 'No movies indexed yet.'}</p>
          ${!state.search ? `<button id="scan-empty" class="btn-action" type="button">Scan Library</button>` : ''}
        </div>`;
    }

    return `
      <div class="list-group">
        ${items.map((m) => {
          const meta = [m.release_year, formatDuration(m.duration_secs), resTag(m)]
            .filter(Boolean)
            .join(' · ');
          const hasResume = m.progress_secs > 10 && !m.completed;
          return `
            <a class="movie-row" href="/player.html?id=${encodeURIComponent(m.id)}">
              <div class="movie-row-main">
                <div class="movie-name">${esc(m.title)}</div>
                ${meta ? `<div class="movie-meta">${esc(meta)}</div>` : ''}
              </div>
              <div class="movie-row-right">
                ${hasResume ? `<span class="resume-pill">${formatDuration(m.progress_secs)}</span>` : ''}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 18 6-6-6-6"/></svg>
              </div>
            </a>`;
        }).join('')}
      </div>`;
  }

  async function renderMovies(main) {
    const res = await api(`/api/movies?limit=100&sort=title&search=${encodeURIComponent(state.search)}`);
    state.movies = res.items || [];

    main.innerHTML = `
      <div class="page-title-row">
        <h1>Movies</h1>
        <span class="page-count">${res.total}</span>
      </div>
      <div class="search-box">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input id="movie-search" type="search" placeholder="Search movies" value="${esc(state.search)}" autocomplete="off">
      </div>
      <div id="movie-list-wrap">${renderMovieRows(state.movies)}</div>`;

    const input = $('#movie-search', main);
    const listWrap = $('#movie-list-wrap', main);
    let timer;

    const bindScan = () => {
      const btn = $('#scan-empty', listWrap);
      if (btn) btn.addEventListener('click', () => runScan(btn));
    };
    bindScan();

    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        state.search = input.value.trim();
        const r = await api(`/api/movies?limit=100&sort=title&search=${encodeURIComponent(state.search)}`);
        state.movies = r.items || [];
        $('.page-count', main).textContent = String(r.total);
        listWrap.innerHTML = renderMovieRows(state.movies);
        bindScan();
      }, 150);
    });
  }

  async function runScan(btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'Scanning…'; }
    try {
      const r = await api('/api/admin/scan', { method: 'POST' });
      toast(`Found ${r.scanned_files} file${r.scanned_files === 1 ? '' : 's'} (+${r.added} new).`);
      if (state.view === 'movies') await renderMovies($('#app-main'));
    } catch (err) {
      toast(err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Scan Library'; }
    }
  }

  async function savePrefs(prefs) {
    state.prefs = await api('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    });
    toast('Saved');
  }

  async function renderSettings(main) {
    const prefs = await api('/api/preferences');
    state.prefs = prefs;

    main.innerHTML = `
      <div class="page-title-row">
        <h1>Settings</h1>
      </div>

      <div class="section-label">Appearance</div>
      <div class="list-group">
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-title">Theme</div>
            <div class="setting-desc">Switch between Apple and Google style</div>
          </div>
          <div class="segmented" role="group" aria-label="Theme">
            <button type="button" data-set-theme="apple" class="${state.theme === 'apple' ? 'active' : ''}">Apple</button>
            <button type="button" data-set-theme="google" class="${state.theme === 'google' ? 'active' : ''}">Google</button>
          </div>
        </div>
      </div>

      <div class="section-label">Playback</div>
      <div class="list-group">
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-title">Video Quality</div>
            <div class="setting-desc">Original uses Direct Play with zero re-encoding</div>
          </div>
          <select id="set-quality" class="setting-select" aria-label="Video Quality">
            ${[
              ['original', 'Original'],
              ['1080p', '1080p'],
              ['720p', '720p'],
              ['480p', '480p'],
              ['360p', '360p'],
            ].map(([val, label]) => `<option value="${val}" ${(prefs.preferred_quality === val || (prefs.preferred_quality === 'auto' && val === 'original')) ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>

        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-title">Default Speed</div>
          </div>
          <select id="set-speed" class="setting-select" aria-label="Default Speed">
            ${[0.75, 1, 1.25, 1.5, 2].map((s) => `<option value="${s}" ${Number(prefs.default_playback_speed) === s ? 'selected' : ''}>${s}x</option>`).join('')}
          </select>
        </div>

        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-title">Audio Language</div>
          </div>
          <input id="set-audio" class="setting-input" type="text" maxlength="10" value="${esc(prefs.preferred_audio_lang)}" aria-label="Audio Language">
        </div>

        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-title">Subtitles</div>
          </div>
          <input id="set-subs" class="switch" type="checkbox" ${prefs.subtitles_enabled ? 'checked' : ''} aria-label="Enable Subtitles">
        </div>

        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-title">Subtitle Language</div>
          </div>
          <input id="set-sub-lang" class="setting-input" type="text" maxlength="10" value="${esc(prefs.preferred_subtitle_lang)}" aria-label="Subtitle Language">
        </div>

        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-title">Autoplay Next</div>
          </div>
          <input id="set-autoplay" class="switch" type="checkbox" ${prefs.autoplay_next ? 'checked' : ''} aria-label="Autoplay Next">
        </div>
      </div>

      <div class="section-label">Library</div>
      <div class="list-group">
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-title">Media Folder</div>
            <div class="setting-desc">Refresh movie list from storage</div>
          </div>
          <button id="set-scan" class="btn-action" type="button">Scan Now</button>
        </div>
      </div>`;

    $$('[data-set-theme]', main).forEach((btn) => {
      btn.addEventListener('click', () => applyTheme(btn.dataset.setTheme));
    });

    const collectAndSave = () => {
      savePrefs({
        user_id: prefs.user_id || 'default-viewer',
        preferred_audio_lang: $('#set-audio', main).value.trim() || 'en',
        preferred_subtitle_lang: $('#set-sub-lang', main).value.trim() || 'en',
        subtitles_enabled: $('#set-subs', main).checked,
        default_playback_speed: parseFloat($('#set-speed', main).value),
        preferred_quality: $('#set-quality', main).value,
        autoplay_next: $('#set-autoplay', main).checked,
        reduced_motion: Boolean(prefs.reduced_motion),
      }).catch((err) => toast(err.message));
    };

    $('#set-quality', main).addEventListener('change', collectAndSave);
    $('#set-speed', main).addEventListener('change', collectAndSave);
    $('#set-subs', main).addEventListener('change', collectAndSave);
    $('#set-autoplay', main).addEventListener('change', collectAndSave);
    $('#set-audio', main).addEventListener('change', collectAndSave);
    $('#set-sub-lang', main).addEventListener('change', collectAndSave);
    $('#set-scan', main).addEventListener('click', (e) => runScan(e.currentTarget));
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  applyTheme(state.theme);
  bindNav(document);

  const hash = (location.hash || '').slice(1);
  navigate(hash === 'settings' ? 'settings' : 'movies');
})();
