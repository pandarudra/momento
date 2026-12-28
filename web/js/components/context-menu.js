import { escapeHtml } from '../utils/format-time.js';
import { icon } from '../utils/icons.js';

export class ContextMenu {
  constructor({ library, player, state, onNavigate, onNewPlaylistWithTrack }) {
    this.library = library;
    this.player = player;
    this.state = state;
    this.onNavigate = onNavigate;
    this.onNewPlaylistWithTrack = onNewPlaylistWithTrack;

    this.el = document.createElement('div');
    this.el.className = 'context-menu animate-pop';
    this.el.hidden = true;
    this.el.setAttribute('role', 'menu');
    document.body.appendChild(this.el);

    this.handleOutsideClick = (e) => {
      if (!this.el.hidden && !this.el.contains(e.target)) {
        this.close();
      }
    };
    this.handleKeyDown = (e) => {
      if (e.key === 'Escape' && !this.el.hidden) {
        this.close();
      }
    };

    document.addEventListener('click', this.handleOutsideClick);
    document.addEventListener('keydown', this.handleKeyDown);
  }

  open({ x, y, trackId, playlistId = '', trackIndex = -1 }) {
    const track = this.library.getTrackById(trackId);
    if (!track) return;

    const isFav = this.library.isFavorite(trackId);
    const playlists = this.state.get('playlists') || [];

    const playlistItems = playlists
      .map(
        (pl) => `
        <button type="button" class="context-menu__item" data-cm="add-pl" data-pl-id="${escapeHtml(pl.id)}">
          ${icon('listMusic')}
          <span class="truncate">${escapeHtml(pl.name)}</span>
        </button>
      `
      )
      .join('');

    const removeFromPlHtml =
      playlistId && trackIndex >= 0
        ? `
        <div class="context-menu__divider"></div>
        <button type="button" class="context-menu__item is-danger" data-cm="remove-pl">
          ${icon('trash')}
          <span>Remove from playlist</span>
        </button>
      `
        : '';

    this.el.innerHTML = `
      <button type="button" class="context-menu__item" data-cm="play-now">
        ${icon('play')} <span>Play now</span>
      </button>
      <button type="button" class="context-menu__item" data-cm="play-next">
        ${icon('queue')} <span>Play next</span>
      </button>
      <button type="button" class="context-menu__item" data-cm="add-queue">
        ${icon('plus')} <span>Add to queue</span>
      </button>
      <div class="context-menu__divider"></div>
      <button type="button" class="context-menu__item" data-cm="toggle-fav">
        ${isFav ? icon('heartFilled') : icon('heart')}
        <span>${isFav ? 'Remove from favorites' : 'Add to favorites'}</span>
      </button>
      <button type="button" class="context-menu__item" data-cm="go-album">
        ${icon('disc')} <span>Go to album</span>
      </button>
      <button type="button" class="context-menu__item" data-cm="go-artist">
        ${icon('mic')} <span>Go to artist</span>
      </button>
      <div class="context-menu__divider"></div>
      <div class="context-menu__subhead">Add to playlist</div>
      ${playlistItems}
      <button type="button" class="context-menu__item" data-cm="new-pl">
        ${icon('plus')} <span>New playlist…</span>
      </button>
      ${removeFromPlHtml}
    `;

    this.el.hidden = false;
    const rect = this.el.getBoundingClientRect();
    const posX = Math.min(x, window.innerWidth - rect.width - 12);
    const posY = Math.min(y, window.innerHeight - rect.height - 12);
    this.el.style.left = `${Math.max(12, posX)}px`;
    this.el.style.top = `${Math.max(12, posY)}px`;

    this.el.onclick = (e) => {
      const btn = e.target.closest('[data-cm]');
      if (!btn) return;
      e.stopPropagation();
      const action = btn.dataset.cm;

      if (action === 'play-now') this.player.playTrack(trackId);
      else if (action === 'play-next') this.player.playNext(trackId);
      else if (action === 'add-queue') this.player.addToQueue(trackId);
      else if (action === 'toggle-fav') this.library.toggleFavorite(trackId);
      else if (action === 'go-album') {
        const album = this.library.getAlbums().find((a) => a.title === track.album && a.artist === track.artist);
        if (album) this.onNavigate('album', album.id);
      } else if (action === 'go-artist') {
        const artist = this.library.getArtists().find((a) => a.name === track.artist);
        if (artist) this.onNavigate('artist', artist.id);
      } else if (action === 'add-pl') {
        this.library.addTrackToPlaylist(btn.dataset.plId, trackId);
      } else if (action === 'new-pl') {
        this.onNewPlaylistWithTrack(trackId);
      } else if (action === 'remove-pl') {
        this.library.removeTrackFromPlaylist(playlistId, trackIndex);
      }

      this.close();
    };
  }

  close() {
    this.el.hidden = true;
  }
}
