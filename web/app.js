// PocketFilm Frontend — Minimal title list. Click a title to play it in the default player.
(() => {
  'use strict';

  const PAGE_SIZE = 100;
  const state = {
    view: 'list',
    searchQuery: '',
    offset: 0,
    total: 0,
    loading: false,
  };

  const $ = (sel, root = document) => root.querySelector(sel);

  function formatDuration(secs) {
    if (!secs || secs <= 0) return '';
    const total = Math.floor(secs);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  }

  function resLabel(m) {
    if (m.height >= 2160) return m.is_hdr10 ? '4K HDR' : '4K';
    if (m.height >= 1080) return '1080p';
    if (m.height >= 720) return '720p';
    if (m.height >= 480) return '480p';
    return '';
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
    if (!res.ok) {
      let msg = `Request failed (${res.status})`;
      try { const j = await res.json(); if (j.error) msg = j.error; } catch {}
      throw new Error(msg);
    }
    return res.json();
  }

  function movieRow(m) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.className = 'movie-link';
    a.href = `/player.html?id=${encodeURIComponent(m.id)}`;

    const title = document.createElement('span');
    title.className = 'movie-title';
    title.textContent = m.title;
    a.appendChild(title);

    const metaParts = [];
    if (m.release_year) metaParts.push(String(m.release_year));
    const dur = formatDuration(m.duration_secs);
    if (dur) metaParts.push(dur);
    const res = resLabel(m);
    if (res) metaParts.push(res);
    if (m.duration_secs > 0 && m.progress_secs > 5 && !m.completed) {
      metaParts.push(`${Math.min(100, Math.round((m.progress_secs / m.duration_secs) * 100))}% watched`);
    }
    if (metaParts.length) {
      const meta = document.createElement('span');
      meta.className = 'movie-meta';
      meta.textContent = metaParts.join(' • ');
      a.appendChild(meta);
    }

    li.appendChild(a);
    return li;
  }

  async function renderList(main, { append = false } = {}) {
    if (state.loading) return;
    state.loading = true;
    try {
      const params = new URLSearchParams({
        sort: 'title',
        limit: String(PAGE_SIZE),
        offset: String(state.offset),
      });
      if (state.searchQuery) params.set('search', state.searchQuery);

      const res = await api(`/api/movies?${params.toString()}`);
      state.total = res.total;

      const listEl = $('#movie-list', main);
      const countEl = $('#movie-count', main);
      const loadMoreBtn = $('#load-more-btn', main);

      if (!append) {
        main.innerHTML = '';
        const section = document.createElement('section');
        section.className = 'container';
        countElSection(section);
        main.appendChild(section);

        if (!res.items.length) {
          const empty = document.createElement('div');
          empty.className = 'empty-state';
          empty.textContent = state.searchQuery
            ? `No matches for "${state.searchQuery}".`
            : 'No movies yet. Tap “Scan Library” above to index your movies folder.';
          section.appendChild(empty);
          return;
        }

        const ul = document.createElement('ul');
        ul.id = 'movie-list';
        ul.className = 'title-list';
        section.appendChild(ul);

        const more = document.createElement('button');
        more.id = 'load-more-btn';
        more.className = 'btn btn-secondary btn-sm load-more-btn';
        more.type = 'button';
        more.textContent = 'Load more';
        more.hidden = true;
        more.addEventListener('click', async () => {
          state.offset += PAGE_SIZE;
          await renderList(main, { append: true });
        });
        section.appendChild(more);
      }

      const ul = $('#movie-list', main);
      res.items.forEach((m) => ul.appendChild(movieRow(m)));
      const totalEl = $('#movie-count', main);
      if (totalEl) {
        totalEl.textContent = `${state.total} movie${state.total === 1 ? '' : 's'}`;
      }
      const moreBtn = $('#load-more-btn', main);
      if (moreBtn) moreBtn.hidden = ul.children.length >= state.total;
    } catch (err) {
      if (!append) {
        main.innerHTML = '';
        const div = document.createElement('div');
        div.className = 'container';
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.textContent = err.message;
        div.appendChild(empty);
        main.appendChild(div);
      } else {
        toast(err.message);
      }
    } finally {
      state.loading = false;
    }

    function countElSection(section) {
      const p = document.createElement('p');
      p.id = 'movie-count';
      p.className = 'movie-count';
      section.appendChild(p);
    }
  }

  async function renderSettings(main) {
    const prefs = await api('/api/preferences');

    main.innerHTML = `
      <section class="container settings-wrap">
        <div class="panel">
          <h1>Settings</h1>
          <p class="panel-sub">Defaults used by the player for audio, subtitles and quality when a movie starts. You can still change them anytime while watching.</p>
          <form id="prefs-form">
            <div class="form-grid">
              <div class="field">
                <label for="pref-audio">Preferred audio language</label>
                <input id="pref-audio" type="text" value="">
              </div>
              <div class="field">
                <label for="pref-sub">Preferred subtitle language</label>
                <input id="pref-sub" type="text" value="">
              </div>
              <div class="field">
                <label for="pref-speed">Default speed</label>
                <select id="pref-speed">
                  ${[0.75, 1, 1.25, 1.5, 2].map((s) => `<option value="${s}">${s}x</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label for="pref-quality">Preferred quality</label>
                <select id="pref-quality">
                  ${['auto', 'original', '1080p', '720p', '480p', '360p'].map((q) => `<option value="${q}">${q}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="toggle-row">
              <span>Subtitles on by default</span>
              <input id="pref-subs-on" type="checkbox">
            </div>
            <div style="margin-top:16px;">
              <button class="btn btn-primary btn-sm" type="submit">Save</button>
              <a class="btn btn-ghost btn-sm" href="#home">Back to list</a>
            </div>
          </form>
        </div>
      </section>`;

    // Set values via DOM so preference strings can never break the markup.
    $('#pref-audio', main).value = prefs.preferred_audio_lang || 'en';
    $('#pref-sub', main).value = prefs.preferred_subtitle_lang || 'en';
    $('#pref-speed', main).value = String(prefs.default_playback_speed ?? 1);
    $('#pref-quality', main).value = prefs.preferred_quality || 'auto';
    $('#pref-subs-on', main).checked = Boolean(prefs.subtitles_enabled);

    $('#prefs-form', main).addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/preferences', {
          method: 'PUT',
          body: JSON.stringify({
            user_id: prefs.user_id || 'default-viewer',
            preferred_audio_lang: $('#pref-audio', main).value.trim() || 'en',
            preferred_subtitle_lang: $('#pref-sub', main).value.trim() || 'en',
            subtitles_enabled: $('#pref-subs-on', main).checked,
            default_playback_speed: parseFloat($('#pref-speed', main).value),
            preferred_quality: $('#pref-quality', main).value,
            // Not edited here; preserved as-is.
            autoplay_next: prefs.autoplay_next,
            reduced_motion: prefs.reduced_motion,
          }),
        });
        toast('Preferences saved.');
      } catch (err) {
        toast(err.message);
      }
    });
  }

  async function navigate(view) {
    state.view = view === 'settings' ? 'settings' : 'list';
    const targetHash = state.view === 'settings' ? '#settings' : '#home';
    if (location.hash !== targetHash) location.hash = targetHash;

    const settingsLink = $('#settings-link');
    if (settingsLink) settingsLink.classList.toggle('active', state.view === 'settings');

    const main = $('#app-main');
    main.innerHTML = `<div class="container"><p class="movie-count">Loading…</p></div>`;
    try {
      if (state.view === 'settings') await renderSettings(main);
      else await renderList(main);
    } catch (err) {
      main.innerHTML = '';
      const div = document.createElement('div');
      div.className = 'container';
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = err.message;
      div.appendChild(empty);
      main.appendChild(div);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  async function triggerScan(btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'Scanning…'; }
    try {
      const r = await api('/api/admin/scan', { method: 'POST' });
      toast(`Found ${r.scanned_files} file${r.scanned_files === 1 ? '' : 's'} (+${r.added} added, ${r.updated} updated).`);
      state.offset = 0;
      if (state.view === 'list') await renderList($('#app-main'));
    } catch (err) {
      toast(err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Scan Library'; }
    }
  }

  $('#scan-btn').addEventListener('click', (e) => triggerScan(e.currentTarget));

  let searchTimer;
  $('#search-input').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.searchQuery = e.target.value.trim();
      state.offset = 0;
      if (state.view !== 'list') navigate('list');
      else renderList($('#app-main'));
    }, 180);
  });

  window.addEventListener('hashchange', () => {
    const view = (location.hash || '#home').slice(1);
    const next = view === 'settings' ? 'settings' : 'list';
    if (next !== state.view) navigate(next);
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Old hash links (#movies, #recent, #continue, #library, #search) all open the same list.
  navigate((location.hash || '#home').slice(1) === 'settings' ? 'settings' : 'list');
})();
