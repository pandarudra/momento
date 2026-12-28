import { renderSleeve } from '../components/artwork.js';
import { renderMediaCard } from '../components/song-card.js';
import { renderSongList } from '../components/song-list.js';
import { escapeHtml, getGreeting } from '../utils/format-time.js';
import { icon, playGlyph } from '../utils/icons.js';

export function renderHomePage({ state, library, player }) {
  const tracks = state.tracks || [];
  const albums = library.getAlbums();
  const playlists = state.playlists || [];
  const recent = library.getRecentlyPlayedTracks();
  const popular = library.getPopularTracks().slice(0, 6);
  const recentlyAdded = [...tracks].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)).slice(0, 6);

  if (state.isLoadingLibrary) {
    return `
      <div class="page-view animate-view">
        <div class="skeleton" style="height:300px;"></div>
        <div class="card-grid">
          ${Array.from({ length: 4 }, () => `<div class="skeleton" style="height:230px;border-radius:16px;"></div>`).join('')}
        </div>
      </div>
    `;
  }

  if (tracks.length === 0) {
    return `
      <div class="page-view animate-view">
        <div class="empty-state empty-state--first">
          ${renderSleeve(null)}
          <h1 class="display page-title">Bring your music</h1>
          <p class="secondary">Add songs from this computer. They stay on it: no account, no upload.</p>
          ${state.libraryError ? `<p class="muted">${escapeHtml(state.libraryError)}</p>` : ''}
          <button type="button" class="btn btn--primary btn--lg" data-action="add-music">${icon('plus')} <span>Add music</span></button>
        </div>
      </div>
    `;
  }

  const current = player.getCurrentTrack();
  const spotlightTrack = current || recent[0] || tracks[0];
  const isSpotlightPlaying = Boolean(current && spotlightTrack.id === current.id && state.isPlaying);

  return `
    <div class="page-view animate-view">
      <section class="stage" data-track-id="${escapeHtml(spotlightTrack.id)}" aria-label="${current ? 'Current song' : 'Start listening'}">
        ${renderSleeve(spotlightTrack, { isPlaying: isSpotlightPlaying })}
        <div class="stage__body">
          <p class="stage__hello">${getGreeting()}</p>
          <h1 class="display stage__title">${escapeHtml(spotlightTrack.title)}</h1>
          <p class="stage__by">${escapeHtml(spotlightTrack.artist)}</p>
          <div class="stage__actions">
            <button type="button" class="btn btn--primary btn--lg" data-play-track="${escapeHtml(spotlightTrack.id)}">
              ${playGlyph(isSpotlightPlaying)} <span data-stage-label>${isSpotlightPlaying ? 'Pause' : 'Play'}</span>
            </button>
            <button type="button" class="btn btn--secondary btn--lg" data-action="shuffle-all">
              ${icon('shuffle')} <span>Shuffle all</span>
            </button>
          </div>
        </div>
      </section>

      ${
        recent.length > 0
          ? `
        <section class="section-block">
          <div class="section-header">
            <h2 class="section-heading">Recently played</h2>
            <button type="button" class="btn btn--ghost btn--sm" data-route="recent">See all</button>
          </div>
          <div class="card-grid">
            ${recent
              .slice(0, 6)
              .map((track) =>
                renderMediaCard({
                  kind: 'track',
                  id: track.id,
                  title: track.title,
                  subtitle: track.artist,
                  artworkUrl: track.artworkUrl,
                })
              )
              .join('')}
          </div>
        </section>
      `
          : ''
      }

      <section class="section-block">
        <div class="section-header">
          <h2 class="section-heading">Albums</h2>
          <button type="button" class="btn btn--ghost btn--sm" data-route="albums">All albums</button>
        </div>
        <div class="card-grid">
          ${albums
            .slice(0, 6)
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
      </section>

      <section class="section-block">
        <div class="section-header">
          <h2 class="section-heading">Recently added</h2>
          <button type="button" class="btn btn--ghost btn--sm" data-route="library">Open library</button>
        </div>
        <div class="card-grid">
          ${recentlyAdded
            .map((track) =>
              renderMediaCard({
                kind: 'track',
                id: track.id,
                title: track.title,
                subtitle: `${track.artist}`,
                artworkUrl: track.artworkUrl,
              })
            )
            .join('')}
        </div>
      </section>

      <section class="section-block">
        <div class="section-header">
          <h2 class="section-heading">Playlists</h2>
          <button type="button" class="btn btn--ghost btn--sm" data-action="create-playlist">
            ${icon('plus')} <span>New playlist</span>
          </button>
        </div>
        ${
          playlists.length > 0
            ? `
          <div class="card-grid">
            ${playlists
              .slice(0, 4)
              .map((pl) => {
                const plTracks = library.getPlaylistTracks(pl);
                return renderMediaCard({
                  kind: 'playlist',
                  id: pl.id,
                  title: pl.name,
                  subtitle: `${plTracks.length} song${plTracks.length === 1 ? '' : 's'}`,
                  playlistTracks: plTracks,
                });
              })
              .join('')}
          </div>
        `
            : `
          <div class="empty-state">
            <p class="secondary">No playlists yet. Make one for the gym, the drive or the late nights.</p>
            <button type="button" class="btn btn--secondary btn--sm" data-action="create-playlist">
              ${icon('plus')} <span>Create playlist</span>
            </button>
          </div>
        `
        }
      </section>

      <section class="section-block">
        <div class="section-header">
          <h2 class="section-heading">Most played</h2>
        </div>
        ${renderSongList(popular, {
          currentTrackId: state.currentTrackId,
          isPlaying: state.isPlaying,
          favorites: state.favorites,
        })}
      </section>
    </div>
  `;
}
