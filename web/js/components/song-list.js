import { escapeHtml, formatDuration, highlightMatch } from '../utils/format-time.js';
import { icon } from '../utils/icons.js';
import { renderArtwork } from './artwork.js';

export function renderSongList(
  tracks,
  {
    currentTrackId = '',
    isPlaying = false,
    favorites = [],
    highlightQuery = '',
    showHeader = true,
    playlistId = '',
    emptyMessage = 'No songs in this view.',
  } = {}
) {
  if (!tracks || tracks.length === 0) {
    return `
      <div class="empty-state">
        <p class="secondary">${escapeHtml(emptyMessage)}</p>
      </div>
    `;
  }

  const favSet = new Set(favorites);
  const trackIdsJson = escapeHtml(JSON.stringify(tracks.map((t) => t.id)));

  const rowsHtml = tracks
    .map((track, idx) => {
      const isCurrent = track.id === currentTrackId;
      const isFav = favSet.has(track.id);
      const titleHtml = highlightQuery
        ? highlightMatch(track.title, highlightQuery)
        : escapeHtml(track.title);
      const artistHtml = highlightQuery
        ? highlightMatch(track.artist, highlightQuery)
        : escapeHtml(track.artist);
      const albumHtml = highlightQuery
        ? highlightMatch(track.album, highlightQuery)
        : escapeHtml(track.album);

      const reorderHtml = playlistId
        ? `
          <button type="button" class="icon-btn" data-action="pl-move" data-step="-1" data-playlist-id="${escapeHtml(playlistId)}" data-track-id="${escapeHtml(track.id)}" title="Move up" aria-label="Move ${escapeHtml(track.title)} up" ${idx === 0 ? 'disabled' : ''}>
            ${icon('arrowUp')}
          </button>
          <button type="button" class="icon-btn" data-action="pl-move" data-step="1" data-playlist-id="${escapeHtml(playlistId)}" data-track-id="${escapeHtml(track.id)}" title="Move down" aria-label="Move ${escapeHtml(track.title)} down" ${idx === tracks.length - 1 ? 'disabled' : ''}>
            ${icon('arrowDown')}
          </button>
        `
        : '';

      return `
        <div
          class="song-row${isCurrent ? ' is-playing' : ''}${track.missing ? ' is-missing' : ''}"
          role="row"
          tabindex="0"
          data-track-id="${escapeHtml(track.id)}"
          data-playlist-id="${escapeHtml(playlistId)}"
        >
          <div class="song-row__index">
            <span class="song-row__num">${idx + 1}</span>
            <span class="song-row__play-icon">${isCurrent && isPlaying ? icon('pause') : icon('play')}</span>
            <span class="song-row__eq eq-bars${isCurrent && isPlaying ? ' is-playing' : ''}" aria-hidden="true">
              <span></span><span></span><span></span><span></span>
            </span>
          </div>

          <div class="song-row__main">
            ${renderArtwork(track.artworkUrl, track.title, { className: 'song-row__art' })}
            <div class="song-row__info">
              <span class="song-row__title truncate">${titleHtml}</span>
              ${track.missing ? '<span class="song-row__lost">File not found</span>' : ''}
              <span class="song-row__sub-mobile truncate">${artistHtml}</span>
            </div>
          </div>

          <div class="song-row__artist truncate">${artistHtml}</div>
          <div class="song-row__album truncate">${albumHtml}</div>
          <div class="song-row__duration">${track.duration ? formatDuration(track.duration) : '—'}</div>

          <div class="song-row__actions">
            ${reorderHtml}
            <button
              type="button"
              class="icon-btn${isFav ? ' is-active' : ''}"
              data-action="toggle-favorite"
              data-track-id="${escapeHtml(track.id)}"
              aria-label="${isFav ? 'Remove from favorites' : 'Add to favorites'}"
              title="${isFav ? 'Remove from favorites' : 'Add to favorites'}"
            >
              ${isFav ? icon('heartFilled') : icon('heart')}
            </button>
            <button
              type="button"
              class="icon-btn"
              data-action="open-context"
              data-track-id="${escapeHtml(track.id)}"
              data-playlist-id="${escapeHtml(playlistId)}"
              aria-label="More options for ${escapeHtml(track.title)}"
              title="More options"
            >
              ${icon('more')}
            </button>
          </div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="song-list" role="table" aria-label="Songs" data-context-tracks="${trackIdsJson}">
      ${
        showHeader
          ? `
        <div class="song-list__head" role="row">
          <div style="text-align:center">#</div>
          <div>Title</div>
          <div>Artist</div>
          <div class="song-list__col-album">Album</div>
          <div style="text-align:right">Time</div>
          <div></div>
        </div>
      `
          : ''
      }
      ${rowsHtml}
    </div>
  `;
}
