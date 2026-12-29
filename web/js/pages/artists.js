import { renderArtwork } from '../components/artwork.js';
import { renderMediaCard } from '../components/song-card.js';
import { renderSongList } from '../components/song-list.js';
import { escapeHtml } from '../utils/format-time.js';
import { icon } from '../utils/icons.js';

export function renderArtistsPage({ library }) {
  const artists = library.getArtists();

  return `
    <div class="page-view animate-view">
      <div>
        <h1 class="display page-title">Artists</h1>
        <p class="count">${artists.length} artist${artists.length === 1 ? '' : 's'}</p>
      </div>
      ${
        artists.length === 0
          ? `<div class="empty-state"><p class="secondary">No artists yet. They appear once you add music.</p></div>`
          : `
        <div class="card-grid">
          ${artists
            .map((artist) =>
              renderMediaCard({
                kind: 'artist',
                id: artist.id,
                title: artist.name,
                subtitle: `${artist.albumCount} album${artist.albumCount === 1 ? '' : 's'}, ${artist.tracks.length} song${artist.tracks.length === 1 ? '' : 's'}`,
                artworkUrl: artist.artworkUrl,
                round: true,
              })
            )
            .join('')}
        </div>
      `
      }
    </div>
  `;
}

export function renderArtistDetailPage({ state, library, artistId }) {
  const artist = library.getArtists().find((a) => a.id === artistId);
  if (!artist) {
    return `
      <div class="page-view animate-view">
        <button type="button" class="btn btn--ghost btn--sm" data-route="artists">${icon('chevronLeft')} Back to Artists</button>
        <div class="empty-state"><p class="secondary">Artist not found.</p></div>
      </div>
    `;
  }

  const recentByArtist = library
    .getRecentlyPlayedTracks()
    .filter((t) => t.artist === artist.name)
    .slice(0, 5);
  const trackIdsJson = escapeHtml(JSON.stringify(artist.tracks.map((t) => t.id)));

  return `
    <div class="page-view animate-view">
      <div>
        <button type="button" class="btn btn--ghost btn--sm" data-route="artists">
          ${icon('chevronLeft')} <span>Artists</span>
        </button>
      </div>

      <header class="detail-header">
        ${renderArtwork(artist.artworkUrl, artist.name, {
          className: 'detail-header__art',
          round: true,
          loading: 'eager',
        })}
        <div class="detail-header__meta">
          <h1 class="display page-title">${escapeHtml(artist.name)}</h1>
          <div class="detail-header__facts">
            <span>${artist.albumCount} album${artist.albumCount === 1 ? '' : 's'}</span>
            <span>${artist.tracks.length} song${artist.tracks.length === 1 ? '' : 's'}</span>
          </div>
          <div class="detail-header__actions">
            <button type="button" class="btn btn--primary" data-play-collection="${trackIdsJson}">
              ${icon('play')} <span>Play artist</span>
            </button>
            <button type="button" class="btn btn--secondary" data-shuffle-collection="${trackIdsJson}">
              ${icon('shuffle')} <span>Shuffle</span>
            </button>
          </div>
        </div>
      </header>

      <section class="section-block">
        <h2 class="section-heading">Albums</h2>
        <div class="card-grid">
          ${artist.albumsList
            .map((album) =>
              renderMediaCard({
                kind: 'album',
                id: album.id,
                title: album.title,
                subtitle: `${album.tracks.length} song${album.tracks.length === 1 ? '' : 's'}`,
                artworkUrl: album.artworkUrl,
              })
            )
            .join('')}
        </div>
      </section>

      ${
        recentByArtist.length > 0
          ? `
        <section class="section-block">
          <h2 class="section-heading">Recently played</h2>
          ${renderSongList(recentByArtist, {
            currentTrackId: state.currentTrackId,
            isPlaying: state.isPlaying,
            favorites: state.favorites,
            showHeader: false,
          })}
        </section>
      `
          : ''
      }

      <section class="section-block">
        <h2 class="section-heading">All songs</h2>
        ${renderSongList(artist.tracks, {
          currentTrackId: state.currentTrackId,
          isPlaying: state.isPlaying,
          favorites: state.favorites,
        })}
      </section>
    </div>
  `;
}
