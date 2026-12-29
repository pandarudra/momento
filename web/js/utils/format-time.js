export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatTotalDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 min';
  const totalMins = Math.round(seconds / 60);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs > 0) {
    return `${hrs} hr ${mins} min`;
  }
  return `${Math.max(1, totalMins)} min`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function highlightMatch(text, query) {
  const raw = String(text ?? '');
  const trimmed = (query || '').trim();
  if (!trimmed) return escapeHtml(raw);
  const escapedQuery = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escapedQuery})`, 'gi');
  // Split first, escape after, so searching "amp" does not light up the inside of "&amp;".
  return raw
    .split(regex)
    .map((part, i) => (i % 2 ? `<mark class="search-hit">${escapeHtml(part)}</mark>` : escapeHtml(part)))
    .join('');
}

/**
 * Maps any string to a curated warm/industrial hue (strictly avoiding violet 260-325 deg).
 */
export function hashHue(input) {
  const str = String(input || 'momento');
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  const paletteHues = [12, 24, 36, 152, 198, 215, 345];
  return paletteHues[hash % paletteHues.length];
}

export function getGreeting(date = new Date()) {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function cleanTitleFromFilename(filename) {
  return String(filename || 'Untitled Track')
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/^(0\d|\d{1,3}(?=\s*[.-]\s))[\s.-]+/, '') // "01 Song" and "12 - Song", but not "7 rings"
    .trim();
}
