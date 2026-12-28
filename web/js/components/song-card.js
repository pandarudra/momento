import { escapeHtml } from '../utils/format-time.js';
import { playGlyph } from '../utils/icons.js';
import { renderArtwork, renderPlaylistArtwork } from './artwork.js';

export function renderMediaCard({
  kind,
  id,
  title,
  subtitle,
  artworkUrl = '',
  playlistTracks = null,
  round = false,
}) {
  const artHtml = playlistTracks
    ? renderPlaylistArtwork(playlistTracks, title)
    : renderArtwork(artworkUrl, title, { round });

  return `
    <article
      class="media-card"
      tabindex="0"
      role="button"
      data-card-kind="${escapeHtml(kind)}"
      data-card-id="${escapeHtml(id)}"
      aria-label="${escapeHtml(title)}, ${escapeHtml(subtitle)}"
    >
      <div class="media-card__art">
        ${artHtml}
        <button
          type="button"
          class="media-card__play"
          data-card-play="${escapeHtml(kind)}"
          data-card-id="${escapeHtml(id)}"
          aria-label="Play ${escapeHtml(title)}"
        >
          ${playGlyph(false)}
        </button>
      </div>
      <div class="media-card__meta">
        <div class="media-card__title truncate">${escapeHtml(title)}</div>
        <div class="media-card__sub truncate">${escapeHtml(subtitle)}</div>
      </div>
    </article>
  `;
}
