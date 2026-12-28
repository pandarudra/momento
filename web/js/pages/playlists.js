import { renderPlaylistArtwork } from '../components/artwork.js';
import { renderMediaCard } from '../components/song-card.js';
import { renderSongList } from '../components/song-list.js';
import { escapeHtml, formatTotalDuration } from '../utils/format-time.js';
import { icon } from '../utils/icons.js';

export function renderPlaylistsPage({ state, library }) {
  const playlists = state.playlists || [];

  return `
    <div class="page-view animate-view">
      <div class="section-header">
        <div>
          <h1 class="display page-title">Playlists</h1>
          <p class="count">${playlists.length} playlist${playlists.length === 1 ? '' : 's'}</p>
        </div>
        <button type="button" class="btn btn--primary" data-action="create-playlist">
          ${icon('plus')} <span>Create playlist</span>
        </button>
      </div>

      ${
        playlists.length === 0
          ? `
        <div class="empty-state">
          <p class="secondary">Build custom mixes from your local music collection. Playlists save automatically in your browser.</p>
          <button type="button" class="btn btn--secondary" data-action="create-playlist">
            ${icon('plus')} <span>New playlist</span>
          </button>
        </div>
      `
          : `
        <div class="card-grid">
          ${playlists
            .map((pl) => {
              const tracks = library.getPlaylistTracks(pl);
              return renderMediaCard({
                kind: 'playlist',
                id: pl.id,
                title: pl.name,
                subtitle: `${tracks.length} song${tracks.length === 1 ? '' : 's'}`,
                playlistTracks: tracks,
              });
            })
            .join('')}
        </div>
      `
      }
    </div>
  `;
}

export function renderPlaylistDetailPage({ state, library, playlistId }) {
  const playlist = (state.playlists || []).find((p) => p.id === playlistId);
  if (!playlist) {
    return `
      <div class="page-view animate-view">
        <button type="button" class="btn btn--ghost btn--sm" data-route="playlists">${icon('chevronLeft')} Back to Playlists</button>
        <div class="empty-state"><p class="secondary">Playlist not found.</p></div>
      </div>
    `;
  }

  const tracks = library.getPlaylistTracks(playlist);
  const totalSec = tracks.reduce((s, t) => s + (t.duration || 0), 0);
  const trackIdsJson = escapeHtml(JSON.stringify(tracks.map((t) => t.id)));
  const existingSet = new Set(playlist.trackIds);
  const availableToAdd = (state.tracks || []).filter((t) => !existingSet.has(t.id));

  return `
    <div class="page-view animate-view">
      <div>
        <button type="button" class="btn btn--ghost btn--sm" data-route="playlists">
          ${icon('chevronLeft')} <span>Playlists</span>
        </button>
      </div>

      <header class="detail-header">
        ${renderPlaylistArtwork(tracks, playlist.name, 'detail-header__art')}
        <div class="detail-header__meta">
          <h1 class="display page-title">${escapeHtml(playlist.name)}</h1>
          <div class="detail-header__facts">
            <span>${tracks.length} song${tracks.length === 1 ? '' : 's'}</span>
            ${totalSec > 0 ? `<span>${formatTotalDuration(totalSec)}</span>` : ''}
          </div>
          <div class="detail-header__actions">
            ${
              tracks.length > 0
                ? `
              <button type="button" class="btn btn--primary" data-play-collection="${trackIdsJson}">
                ${icon('play')} <span>Play</span>
              </button>
              <button type="button" class="btn btn--secondary" data-shuffle-collection="${trackIdsJson}">
                ${icon('shuffle')} <span>Shuffle</span>
              </button>
            `
                : ''
            }
            <button type="button" class="btn btn--secondary" data-rename-playlist="${escapeHtml(playlist.id)}">
              ${icon('edit')} <span>Rename</span>
            </button>
            <button type="button" class="btn btn--ghost" data-delete-playlist="${escapeHtml(playlist.id)}">
              ${icon('trash')} <span>Delete</span>
            </button>
          </div>
        </div>
      </header>

      ${renderSongList(tracks, {
        currentTrackId: state.currentTrackId,
        isPlaying: state.isPlaying,
        favorites: state.favorites,
        playlistId: playlist.id,
        emptyMessage: 'This playlist is empty. Add songs below or from any track menu.',
      })}

      ${
        availableToAdd.length > 0
          ? `
        <section class="section-block">
          <h2 class="section-heading">Add songs to "${escapeHtml(playlist.name)}"</h2>
          <div class="song-list">
            ${availableToAdd
              .map(
                (t) => `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 16px;border-bottom:1px solid var(--border-subtle);">
                <div style="min-width:0;">
                  <div class="truncate" style="font-size:14px;font-weight:600;">${escapeHtml(t.title)}</div>
                  <div class="truncate muted" style="font-size:12px;">${escapeHtml(t.artist)}</div>
                </div>
                <button type="button" class="btn btn--secondary btn--sm" data-add-to-pl="${escapeHtml(playlist.id)}" data-track-id="${escapeHtml(t.id)}">
                  ${icon('plus')} <span>Add</span>
                </button>
              </div>
            `
              )
              .join('')}
          </div>
        </section>
      `
          : ''
      }
    </div>
  `;
}
