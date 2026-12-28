import { escapeHtml, hashHue } from '../utils/format-time.js';
import { icon } from '../utils/icons.js';

export function renderArtwork(artworkUrl, label, { className = '', round = false, loading = 'lazy' } = {}) {
  const safeLabel = escapeHtml(label || 'Momento');
  const monogram = escapeHtml((label || 'M').trim().slice(0, 2).toUpperCase());
  const hue = hashHue(label);
  const roundClass = round ? ' art-frame--round' : '';

  if (artworkUrl) {
    return `
      <div class="art-frame${roundClass} ${className}">
        <img src="${escapeHtml(artworkUrl)}" alt="${safeLabel}" loading="${loading}" decoding="async" />
      </div>
    `;
  }

  // No song at all, as opposed to a song without a cover
  if (!label) {
    return `<div class="art-frame art-frame--blank${roundClass} ${className}">${icon('brand')}</div>`;
  }

  return `
    <div class="art-frame${roundClass} ${className}" style="--art-hue: ${hue}">
      <div class="art-fallback">
        <span class="art-fallback__mono">${monogram}</span>
        <span class="art-fallback__label">Momento</span>
      </div>
    </div>
  `;
}

export function renderPlaylistArtwork(tracks, title, className = '') {
  const withArt = (tracks || []).filter((t) => t.artworkUrl).slice(0, 4);
  if (withArt.length === 0) {
    return renderArtwork('', title, { className });
  }
  if (withArt.length < 4) {
    return renderArtwork(withArt[0].artworkUrl, title, { className });
  }
  return `
    <div class="art-frame ${className}">
      <div class="art-mosaic">
        ${withArt
          .map(
            (t) =>
              `<div class="art-mosaic__cell"><img src="${escapeHtml(t.artworkUrl)}" alt="${escapeHtml(t.title)}" loading="lazy" decoding="async" /></div>`
          )
          .join('')}
      </div>
    </div>
  `;
}

/** Album cover with the record behind it. The record slides out and spins while `is-playing` is set. */
export function renderSleeve(track, { isPlaying = false } = {}) {
  return `
    <div class="sleeve${isPlaying ? ' is-playing' : ''}">
      <div class="sleeve__record" aria-hidden="true">
        <div class="sleeve__disc">
          <div class="sleeve__label" ${track?.artworkUrl ? `style="background-image:url('${escapeHtml(track.artworkUrl)}')"` : ''}></div>
        </div>
      </div>
      ${renderArtwork(track?.artworkUrl || '', track?.title, { className: 'sleeve__cover', loading: 'eager' })}
    </div>
  `;
}
