import { escapeHtml } from '../utils/format-time.js';
import { icon } from '../utils/icons.js';

const item = (action, glyph, label, extra = '') => `
  <button type="button" role="menuitem" class="context-menu__item" data-cm="${action}" ${extra}>
    ${icon(glyph)} <span class="truncate">${label}</span>
  </button>`;
const divider = '<div class="context-menu__divider"></div>';

/** The menu behind right-click and the three dots on a song. */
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

    document.addEventListener('click', (e) => {
      if (!this.el.contains(e.target)) this.close();
    });
    document.addEventListener('keydown', (e) => {
      if (this.el.hidden) return;
      if (e.key === 'Escape' || e.key === 'Tab') this.close();
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const items = [...this.el.querySelectorAll('button')];
      items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
    });
  }

  open({ x, y, trackId, playlistId = '' }) {
    const track = this.library.getTrackById(trackId);
    if (!track) return;
    const isFav = this.library.isFavorite(trackId);
    const onDisk = Boolean(track.path);

    this.el.innerHTML = `
      ${
        track.missing
          ? item('locate', 'search', 'Find this file…')
          : item('play-now', 'play', 'Play now') + item('play-next', 'queue', 'Play next') + item('play-last', 'plus', 'Play last')
      }
      ${divider}
      ${item('favorite', isFav ? 'heartFilled' : 'heart', isFav ? 'Remove from favorites' : 'Add to favorites')}
      ${item('go-album', 'disc', 'Go to album')}
      ${item('go-artist', 'mic', 'Go to artist')}
      ${divider}
      <div class="context-menu__subhead">Add to playlist</div>
      ${this.state
        .get('playlists')
        .map((pl) => item('add-pl', 'listMusic', escapeHtml(pl.name), `data-pl-id="${escapeHtml(pl.id)}"`))
        .join('')}
      ${item('new-pl', 'plus', 'New playlist…')}
      ${divider}
      ${playlistId ? item('remove-pl', 'close', 'Remove from this playlist') : ''}
      ${onDisk && !track.missing ? item('show', 'folder', 'Show in folder') : ''}
      ${item('remove', 'trash', 'Remove from library')}
      ${onDisk ? `<div class="context-menu__path" title="${escapeHtml(track.path)}">${escapeHtml(track.path)}</div>` : ''}
    `;

    const actions = {
      locate: () => this.library.locateTrack(trackId),
      'play-now': () => this.player.playTrack(trackId),
      'play-next': () => this.player.playNext(trackId),
      'play-last': () => this.player.addToQueue(trackId),
      favorite: () => this.library.toggleFavorite(trackId),
      'go-album': () => {
        const album = this.library.getAlbums().find((a) => a.tracks.some((t) => t.id === trackId));
        if (album) this.onNavigate('album', album.id);
      },
      'go-artist': () => {
        const artist = this.library.getArtists().find((a) => a.tracks.some((t) => t.id === trackId));
        if (artist) this.onNavigate('artist', artist.id);
      },
      'add-pl': (btn) => this.library.addTrackToPlaylist(btn.dataset.plId, trackId),
      'new-pl': () => this.onNewPlaylistWithTrack(trackId),
      'remove-pl': () => this.library.removeTrackFromPlaylist(playlistId, trackId),
      show: () => this.library.showInFolder({ id: trackId }),
      remove: () => this.library.removeTrack(trackId),
    };
    this.el.onclick = (e) => {
      const btn = e.target.closest('[data-cm]');
      if (!btn) return;
      e.stopPropagation();
      this.close();
      actions[btn.dataset.cm](btn);
    };

    if (this.el.hidden) this.returnFocus = document.activeElement;
    this.el.hidden = false;
    const rect = this.el.getBoundingClientRect();
    this.el.style.left = `${Math.max(12, Math.min(x, window.innerWidth - rect.width - 12))}px`;
    this.el.style.top = `${Math.max(12, Math.min(y, window.innerHeight - rect.height - 12))}px`;
    this.el.querySelector('button').focus({ preventScroll: true });
  }

  close() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.returnFocus?.focus?.({ preventScroll: true });
  }
}
