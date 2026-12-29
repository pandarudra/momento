import { renderMediaCard } from '../components/song-card.js';
import { renderSongList } from '../components/song-list.js';
import { escapeHtml } from '../utils/format-time.js';
import { icon } from '../utils/icons.js';

export function sortTracks(tracks, sortBy, sortDir) {
  const dir = sortDir === 'desc' ? -1 : 1;
  return [...tracks].sort((a, b) => {
    if (sortBy === 'duration') return ((a.duration || 0) - (b.duration || 0)) * dir;
    if (sortBy === 'addedAt') return ((a.addedAt || 0) - (b.addedAt || 0)) * dir;
    const valA = String(a[sortBy] || '').toLowerCase();
    const valB = String(b[sortBy] || '').toLowerCase();
    return valA.localeCompare(valB) * dir;
  });
}

/** `ordered` keeps the tracks in the order given and hides sorting, for lists where order is the point. */
export function renderLibraryPage({ state, tracks, title, emptyHtml, ordered = false }) {
  if (tracks.length === 0) {
    return `
      <div class="page-view animate-view">
        <h1 class="display page-title">${escapeHtml(title)}</h1>
        <div class="empty-state">${emptyHtml}</div>
      </div>`;
  }

  const filter = (state.libraryFilter || '').trim().toLowerCase();
  const sortBy = state.sortBy || 'title';
  const sortDir = state.sortDir || 'asc';
  const viewMode = state.viewMode || 'list';

  const filtered = filter
    ? tracks.filter(
        (t) =>
          t.title.toLowerCase().includes(filter) ||
          t.artist.toLowerCase().includes(filter) ||
          t.album.toLowerCase().includes(filter)
      )
    : tracks;

  const sorted = ordered ? filtered : sortTracks(filtered, sortBy, sortDir);

  return `
    <div class="page-view animate-view">
      <div class="section-header" style="align-items:flex-end;flex-wrap:wrap;">
        <div>
          <h1 class="display page-title">${escapeHtml(title)}</h1>
          <p class="count">${tracks.length} song${tracks.length === 1 ? '' : 's'}</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${
            sorted.length > 0
              ? `
            <button type="button" class="btn btn--primary btn--sm" data-play-collection="${escapeHtml(JSON.stringify(sorted.map((t) => t.id)))}">
              ${icon('play')} <span>Play all</span>
            </button>
            <button type="button" class="btn btn--secondary btn--sm" data-shuffle-collection="${escapeHtml(JSON.stringify(sorted.map((t) => t.id)))}">
              ${icon('shuffle')} <span>Shuffle</span>
            </button>
          `
              : ''
          }
        </div>
      </div>

      <div class="toolbar">
        <div class="toolbar__group" style="flex:1;min-width:220px;">
          <input
            type="search"
            class="input-field"
            id="library-filter"
            data-library-filter
            value="${escapeHtml(state.libraryFilter || '')}"
            placeholder="Filter songs, artists, albums…"
            aria-label="Filter songs"
            style="width:100%;max-width:320px;"
          />
        </div>

        <div class="toolbar__group">
          ${
            ordered
              ? ''
              : `
          <select class="select-field" id="library-sort" data-library-sort aria-label="Sort songs by">
            <option value="title" ${sortBy === 'title' ? 'selected' : ''}>Sort by title</option>
            <option value="artist" ${sortBy === 'artist' ? 'selected' : ''}>Sort by artist</option>
            <option value="album" ${sortBy === 'album' ? 'selected' : ''}>Sort by album</option>
            <option value="duration" ${sortBy === 'duration' ? 'selected' : ''}>Sort by duration</option>
            <option value="addedAt" ${sortBy === 'addedAt' ? 'selected' : ''}>Sort by date added</option>
          </select>

          <button type="button" class="btn btn--secondary btn--sm" id="library-dir" data-action="toggle-sort-dir" title="Toggle sort direction">
            ${sortDir === 'asc' ? 'Ascending' : 'Descending'}
          </button>`
          }

          <div class="segmented" role="group" aria-label="View presentation">
            <button type="button" class="segmented__btn${viewMode === 'list' ? ' is-active' : ''}" data-view-mode="list" aria-label="List view">
              ${icon('list')}
            </button>
            <button type="button" class="segmented__btn${viewMode === 'grid' ? ' is-active' : ''}" data-view-mode="grid" aria-label="Grid view">
              ${icon('grid')}
            </button>
          </div>
        </div>
      </div>

      ${
        viewMode === 'grid' && sorted.length > 0
          ? `
        <div class="card-grid">
          ${sorted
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
      `
          : renderSongList(sorted, {
              currentTrackId: state.currentTrackId,
              isPlaying: state.isPlaying,
              favorites: state.favorites,
              highlightQuery: state.libraryFilter || '',
              emptyMessage: `No songs match "${state.libraryFilter}".`,
            })
      }
    </div>
  `;
}
