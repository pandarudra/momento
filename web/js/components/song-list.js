import { escapeHtml, formatDuration, highlightMatch } from '../utils/format-time.js';
import { icon } from '../utils/icons.js';
import { renderArtwork } from './artwork.js';

export const PAGE_SIZE = 50;

/** The part of `tracks` on the open page, where it starts, and the buttons to go under it. */
export function pageOf(tracks, state) {
  const pages = Math.ceil(tracks.length / PAGE_SIZE);
  const page = Math.min(state.listPage || 1, pages); // the list may have become shorter
  const from = (page - 1) * PAGE_SIZE;
  return {
    from,
    items: tracks.slice(from, from + PAGE_SIZE),
    pager: pages > 1 ? renderPager(page, pages, tracks.length) : '',
  };
}

/** Buttons under songs that take more than one page: the first and last page, and those next to the open one. */
function renderPager(page, pages, count) {
  const numbers = [];
  for (let n = 1; n <= pages; n += 1) {
    if (n === 1 || n === pages || Math.abs(n - page) <= 1) numbers.push(n);
    else if (numbers.at(-1) !== 0) numbers.push(0); // a gap
  }
  const step = (id, to, label, disabled) => `
    <button type="button" class="icon-btn" id="pager-${id}" data-list-page="${to}" aria-label="${label}" title="${label}" ${disabled ? 'disabled' : ''}>
      ${icon('chevronLeft', id === 'next' ? 'pager__flip' : '')}
    </button>`;
  return `
    <nav class="pager" aria-label="Pages of songs">
      <span class="count">${(page - 1) * PAGE_SIZE + 1} to ${Math.min(page * PAGE_SIZE, count)} of ${count} songs</span>
      <div class="pager__pages">
        ${step('prev', page - 1, 'Previous page', page === 1)}
        ${numbers
          .map((n) =>
            n
              ? `<button type="button" class="pager__page" id="pager-${n}" data-list-page="${n}" aria-label="Page ${n}" ${n === page ? 'aria-current="page"' : ''}>${n}</button>`
              : '<span class="pager__gap" aria-hidden="true">…</span>'
          )
          .join('')}
        ${step('next', page + 1, 'Next page', page === pages)}
      </div>
    </nav>`;
}

export function renderSongList(tracks, { state, highlightQuery = '', showHeader = true, playlistId = '', emptyMessage = '' }) {
  if (!tracks || tracks.length === 0) {
    return `
      <div class="empty-state">
        <p class="secondary">${escapeHtml(emptyMessage)}</p>
      </div>
    `;
  }

  const { currentTrackId, isPlaying } = state;
  const favSet = new Set(state.favorites);
  const trackIdsJson = escapeHtml(JSON.stringify(tracks.map((t) => t.id)));

  const text = (value) => (highlightQuery ? highlightMatch(value, highlightQuery) : escapeHtml(value));

  const renderRow = (track, idx) => {
    const isCurrent = track.id === currentTrackId;
    const isFav = favSet.has(track.id);
    const titleHtml = text(track.title);
    const artistHtml = text(track.artist);
    const albumHtml = text(track.album);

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
          ${renderArtwork(track.thumbUrl, track.title, { className: 'song-row__art' })}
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
  };
  const { from, items, pager } = pageOf(tracks, state);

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
      ${items.map((track, i) => renderRow(track, from + i)).join('')}
    </div>
    ${pager}
  `;
}
