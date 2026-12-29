import { renderArtwork } from '../components/artwork.js';
import { renderMediaCard } from '../components/song-card.js';
import { renderSongList } from '../components/song-list.js';
import { escapeHtml, formatTotalDuration } from '../utils/format-time.js';
import { icon } from '../utils/icons.js';

export function renderAlbumsPage({ state, library }) {
  const albums = library.getAlbums();

  return `
    <div class="page-view animate-view">
      <div>
        <h1 class="display page-title">Albums</h1>
        <p class="count">${albums.length} album${albums.length === 1 ? '' : 's'}</p>
      </div>
      ${
        albums.length === 0
          ? `<div class="empty-state"><p class="secondary">No albums yet. They appear once you add music.</p></div>`
          : `
        <div class="card-grid">
          ${albums
            .map((album) =>
              renderMediaCard({
                kind: 'album',
                id: album.id,
                title: album.title,
                subtitle: `${album.artist}`,
                artworkUrl: album.artworkUrl,
              })
            )
            .join('')}
        </div>
      `
      }
    </div>
  `;
}

export function renderAlbumDetailPage({ state, library, albumId }) {
  const album = library.getAlbums().find((a) => a.id === albumId);
  if (!album) {
    return `
      <div class="page-view animate-view">
        <button type="button" class="btn btn--ghost btn--sm" data-route="albums">${icon('chevronLeft')} Back to Albums</button>
        <div class="empty-state"><p class="secondary">Album not found.</p></div>
      </div>
    `;
  }

  const artist = library.getArtists().find((a) => a.name === album.artist);
  const trackIdsJson = escapeHtml(JSON.stringify(album.tracks.map((t) => t.id)));

  return `
    <div class="page-view animate-view">
      <div>
        <button type="button" class="btn btn--ghost btn--sm" data-route="albums">
          ${icon('chevronLeft')} <span>Albums</span>
        </button>
      </div>

      <header class="detail-header">
        ${renderArtwork(album.artworkUrl, album.title, { className: 'detail-header__art', loading: 'eager' })}
        <div class="detail-header__meta">
          <h1 class="display page-title">${escapeHtml(album.title)}</h1>
          <div class="detail-header__facts">
            <button type="button" class="btn btn--ghost btn--sm" style="padding:0;height:auto;font-weight:600;color:var(--text-primary);" ${
              artist ? `data-open-artist="${escapeHtml(artist.id)}"` : ''
            }>
              ${escapeHtml(album.artist)}
            </button>
            ${album.year ? `<span>${escapeHtml(album.year)}</span>` : ''}
            <span>${album.tracks.length} track${album.tracks.length === 1 ? '' : 's'}</span>
            ${album.totalDuration > 0 ? `<span>${formatTotalDuration(album.totalDuration)}</span>` : ''}
          </div>
          <div class="detail-header__actions">
            <button type="button" class="btn btn--primary" data-play-collection="${trackIdsJson}">
              ${icon('play')} <span>Play album</span>
            </button>
            <button type="button" class="btn btn--secondary" data-shuffle-collection="${trackIdsJson}">
              ${icon('shuffle')} <span>Shuffle</span>
            </button>
          </div>
        </div>
      </header>

      ${renderSongList(album.tracks, {
        currentTrackId: state.currentTrackId,
        isPlaying: state.isPlaying,
        favorites: state.favorites,
      })}
    </div>
  `;
}
