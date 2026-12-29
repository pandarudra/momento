import { STORAGE_KEYS } from '../config.js';
import { storageService } from '../services/storage-service.js';
import { searchVideos } from '../services/youtube.js';
import { debounce } from '../utils/debounce.js';
import { escapeHtml, highlightMatch } from '../utils/format-time.js';
import { icon } from '../utils/icons.js';
import { renderArtwork, renderPlaylistArtwork } from './artwork.js';

export class SearchOverlay {
  constructor({ library, player, state, onNavigate }) {
    this.library = library;
    this.player = player;
    this.state = state;
    this.onNavigate = onNavigate;

    this.query = '';
    this.selectedIndex = 0;
    this.flatResults = [];
    this.history = [];
    this.youtube = { query: '' }; // the last search there: { query, videos } or { query, note }

    this.el = document.createElement('dialog');
    this.el.className = 'search-overlay';
    this.el.setAttribute('aria-label', 'Search your music');
    document.body.appendChild(this.el);

    this.debouncedSearch = debounce(() => this.renderResults(), 120);

    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.close();
    });
  }

  open() {
    if (this.isOpen()) return;
    this.history = storageService.get(STORAGE_KEYS.SEARCH_HISTORY, []);
    this.selectedIndex = 0;
    this.renderShell();
    this.el.showModal();
    const input = this.el.querySelector('.search-modal__input');
    if (input) {
      input.value = this.query;
      input.focus();
      input.select();
    }
    this.renderResults();
  }

  close() {
    this.el.close();
  }

  isOpen() {
    return this.el.open;
  }

  saveHistoryTerm(term) {
    const clean = term.trim();
    if (!clean) return;
    this.history = [clean, ...this.history.filter((h) => h.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
    storageService.set(STORAGE_KEYS.SEARCH_HISTORY, this.history);
  }

  renderShell() {
    this.el.innerHTML = `
      <div class="search-modal animate-pop">
        <div class="search-modal__bar">
          ${icon('search')}
          <input
            type="search"
            class="search-modal__input"
            placeholder="Search songs, artists, albums, playlists…"
            aria-label="Search songs, artists, albums, playlists"
          />
          <button type="button" class="btn btn--ghost btn--sm" data-so="clear" hidden>Clear</button>
          <span class="kbd">ESC</span>
        </div>
        <div class="search-modal__results"></div>
      </div>
    `;

    const input = this.el.querySelector('.search-modal__input');
    const clearBtn = this.el.querySelector('[data-so="clear"]');
    clearBtn.hidden = !this.query;

    input.addEventListener('input', (e) => {
      this.query = e.target.value;
      clearBtn.hidden = !this.query;
      this.selectedIndex = 0;
      this.debouncedSearch();
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (this.flatResults.length > 0) {
          this.selectedIndex = (this.selectedIndex + 1) % this.flatResults.length;
          this.updateSelection();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.flatResults.length > 0) {
          this.selectedIndex = (this.selectedIndex - 1 + this.flatResults.length) % this.flatResults.length;
          this.updateSelection();
        }
      } else if (e.key === 'Enter' && this.flatResults[this.selectedIndex]) {
        e.preventDefault();
        this.activateResult(this.flatResults[this.selectedIndex]);
      }
    });

    clearBtn.addEventListener('click', () => {
      this.query = '';
      input.value = '';
      clearBtn.hidden = true;
      input.focus();
      this.renderResults();
    });
  }

  updateSelection() {
    const items = this.el.querySelectorAll('.search-result-item');
    items.forEach((node, idx) => {
      node.classList.toggle('is-selected', idx === this.selectedIndex);
    });
  }

  /** Asked for rather than run while typing, because Google allows few searches a day. */
  async searchYouTube() {
    const query = this.query.trim();
    this.youtube = { query, note: 'Searching YouTube…' };
    this.renderResults();
    let answer;
    try {
      const videos = await searchVideos(query, this.state.get('youtubeKey'));
      answer = videos.length > 0 ? { query, videos } : { query, note: 'YouTube found nothing' };
    } catch (err) {
      answer = { query, note: err.message };
    }
    if (this.youtube.query !== query) return; // another search has started since
    this.youtube = answer;
    this.renderResults();
    this.selectedIndex = Math.max(0, this.flatResults.findIndex((r) => r.kind === 'video'));
    this.updateSelection();
  }

  async playVideo(video) {
    const id = `youtube:${video.id}`;
    if (!this.library.getTrackById(id)) await this.library.addYouTube(`https://youtu.be/${video.id}`);
    this.player.playTrack(id);
  }

  activateResult(item) {
    if (item.kind === 'youtube') {
      this.searchYouTube();
      return;
    }
    if (this.query.trim()) this.saveHistoryTerm(this.query);
    if (item.kind === 'track') {
      this.player.playTrack(item.id);
    } else if (item.kind === 'album') {
      this.onNavigate('album', item.id);
    } else if (item.kind === 'artist') {
      this.onNavigate('artist', item.id);
    } else if (item.kind === 'playlist') {
      this.onNavigate('playlist', item.id);
    } else if (item.kind === 'video') {
      this.playVideo(item.data);
    }
    this.close();
  }

  renderResults() {
    const body = this.el.querySelector('.search-modal__results');
    if (!body) return;

    const q = this.query.trim().toLowerCase();
    this.flatResults = [];

    if (!q) {
      if (this.history.length === 0) {
        body.innerHTML = `
          <div class="empty-state" style="padding:36px;">
            <p class="secondary">Search songs, albums, artists and playlists.</p>
          </div>
        `;
        return;
      }

      body.innerHTML = `
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;padding:0 8px 8px;">
            <span class="search-group__title" style="padding:0;">Recent searches</span>
            <button type="button" class="btn btn--ghost btn--sm" data-so-clear-history>Clear history</button>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;padding:0 8px;">
            ${this.history
              .map(
                (term) => `
              <button type="button" class="btn btn--secondary btn--sm" data-so-history="${escapeHtml(term)}">
                ${escapeHtml(term)}
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      `;

      body.querySelector('[data-so-clear-history]')?.addEventListener('click', () => {
        this.history = [];
        storageService.set(STORAGE_KEYS.SEARCH_HISTORY, []);
        this.renderResults();
      });

      body.querySelectorAll('[data-so-history]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.query = btn.dataset.soHistory;
          const input = this.el.querySelector('.search-modal__input');
          if (input) input.value = this.query;
          this.el.querySelector('[data-so="clear"]').hidden = false;
          this.renderResults();
        });
      });
      return;
    }

    const tracks = (this.state.get('tracks') || []).filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q)
    );
    const albums = this.library
      .getAlbums()
      .filter((a) => a.title.toLowerCase().includes(q) || a.artist.toLowerCase().includes(q));
    const artists = this.library
      .getArtists()
      .filter((a) => a.name.toLowerCase().includes(q));
    const playlists = (this.state.get('playlists') || []).filter((p) =>
      p.name.toLowerCase().includes(q)
    );

    let html = '';
    if (tracks.length + albums.length + artists.length + playlists.length === 0) {
      html = `
        <div class="empty-state" style="padding:36px;">
          <p class="secondary">Nothing in your library matches "${escapeHtml(this.query)}".</p>
        </div>
      `;
    }

    const pushGroup = (title, items, renderItem) => {
      if (items.length === 0) return;
      html += `<div><div class="search-group__title">${title}</div>`;
      for (const item of items.slice(0, 8)) {
        const idx = this.flatResults.length;
        this.flatResults.push(item);
        html += renderItem(item, idx);
      }
      html += `</div>`;
    };

    pushGroup(
      'Songs',
      tracks.map((t) => ({ kind: 'track', id: t.id, data: t })),
      (item, idx) => `
        <button type="button" class="search-result-item${idx === this.selectedIndex ? ' is-selected' : ''}" data-so-idx="${idx}">
          ${renderArtwork(item.data.thumbUrl, item.data.title, { className: 'search-result-item__art' })}
          <div style="flex:1;min-width:0;">
            <div class="truncate" style="font-weight:600;font-size:14px;">${highlightMatch(item.data.title, this.query)}</div>
            <div class="truncate muted" style="font-size:12px;">${highlightMatch(item.data.artist, this.query)}, ${highlightMatch(item.data.album, this.query)}</div>
          </div>
          <span class="muted" style="font-size:12px;">Song</span>
        </button>
      `
    );

    pushGroup(
      'Albums',
      albums.map((a) => ({ kind: 'album', id: a.id, data: a })),
      (item, idx) => `
        <button type="button" class="search-result-item${idx === this.selectedIndex ? ' is-selected' : ''}" data-so-idx="${idx}">
          ${renderArtwork(item.data.artworkUrl, item.data.title, { className: 'search-result-item__art' })}
          <div style="flex:1;min-width:0;">
            <div class="truncate" style="font-weight:600;font-size:14px;">${highlightMatch(item.data.title, this.query)}</div>
            <div class="truncate muted" style="font-size:12px;">${highlightMatch(item.data.artist, this.query)}, ${item.data.tracks.length} song${item.data.tracks.length === 1 ? '' : 's'}</div>
          </div>
          <span class="muted" style="font-size:12px;">Album</span>
        </button>
      `
    );

    pushGroup(
      'Artists',
      artists.map((a) => ({ kind: 'artist', id: a.id, data: a })),
      (item, idx) => `
        <button type="button" class="search-result-item${idx === this.selectedIndex ? ' is-selected' : ''}" data-so-idx="${idx}">
          ${renderArtwork(item.data.artworkUrl, item.data.name, { className: 'search-result-item__art', round: true })}
          <div style="flex:1;min-width:0;">
            <div class="truncate" style="font-weight:600;font-size:14px;">${highlightMatch(item.data.name, this.query)}</div>
            <div class="truncate muted" style="font-size:12px;">${item.data.tracks.length} song${item.data.tracks.length === 1 ? '' : 's'}</div>
          </div>
          <span class="muted" style="font-size:12px;">Artist</span>
        </button>
      `
    );

    pushGroup(
      'Playlists',
      playlists.map((p) => ({ kind: 'playlist', id: p.id, data: p })),
      (item, idx) => {
        const plTracks = this.library.getPlaylistTracks(item.data);
        return `
          <button type="button" class="search-result-item${idx === this.selectedIndex ? ' is-selected' : ''}" data-so-idx="${idx}">
            ${renderPlaylistArtwork(plTracks, item.data.name, 'search-result-item__art')}
            <div style="flex:1;min-width:0;">
              <div class="truncate" style="font-weight:600;font-size:14px;">${highlightMatch(item.data.name, this.query)}</div>
              <div class="truncate muted" style="font-size:12px;">${plTracks.length} song${plTracks.length === 1 ? '' : 's'}</div>
            </div>
            <span class="muted" style="font-size:12px;">Playlist</span>
          </button>
        `;
      }
    );

    if (this.state.get('youtubeKey')) {
      const { query, videos, note } = this.youtube;
      const isAnswered = query === this.query.trim();
      if (isAnswered && note) html += `<div class="search-group__title">YouTube</div><p class="secondary search-note" role="status">${escapeHtml(note)}</p>`;
      pushGroup(
        'YouTube',
        isAnswered ? (videos || []).map((v) => ({ kind: 'video', id: v.id, data: v })) : [{ kind: 'youtube' }],
        (item, idx) => `
          <button type="button" class="search-result-item${idx === this.selectedIndex ? ' is-selected' : ''}" data-so-idx="${idx}">
            ${
              item.data
                ? `${renderArtwork(`https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`, item.data.title, { className: 'search-result-item__art' })}
            <div style="flex:1;min-width:0;">
              <div class="truncate" style="font-weight:600;font-size:14px;">${escapeHtml(item.data.title)}</div>
              <div class="truncate muted" style="font-size:12px;">${escapeHtml(item.data.artist)}</div>
            </div>
            <span class="muted" style="font-size:12px;">YouTube</span>`
                : `${icon('search')} <span class="truncate">Search YouTube for "${escapeHtml(this.query.trim())}"</span>`
            }
          </button>
        `
      );
    }

    body.innerHTML = html;
    body.querySelectorAll('[data-so-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = this.flatResults[Number(btn.dataset.soIdx)];
        if (item) this.activateResult(item);
      });
    });
  }
}
