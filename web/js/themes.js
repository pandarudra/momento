/** Theme list. Colours live in css/themes.css; `bar` is only for the browser's address-bar tint. */
export const THEMES = [
  { id: 'midnight', name: 'Midnight', note: 'Navy and moonlight', bar: '#0b1430' },
  { id: 'minimal', name: 'Minimal', note: 'Paper and ink', bar: '#ffffff' },
  { id: 'calm', name: 'Calm', note: 'Soft, slow, misty', bar: '#e2ebe7' },
  { id: 'cover', name: 'Cover', note: 'Follows the album art', bar: '#101820' },
  { id: 'vinyl', name: 'Vinyl', note: 'Oxblood and amber', bar: '#2b0f13' },
  { id: 'cassette', name: 'Cassette', note: 'Loud 80s yellow', bar: '#ffce1f' },
  { id: 'black', name: 'Black', note: 'True black for OLED', bar: '#000000' },
];

export const DEFAULT_THEME = 'midnight';

export const ISLAND_FINISHES = [
  { id: 'theme', name: 'Match theme' },
  { id: 'black', name: 'Black' },
  { id: 'light', name: 'Light' },
  { id: 'glass', name: 'Glass' },
];

/** Accepts anything found in storage, including the names used before themes existed. */
export function resolveTheme(saved) {
  if (saved === 'light') return 'minimal';
  return THEMES.some((t) => t.id === saved) ? saved : DEFAULT_THEME;
}

export function resolveFinish(saved) {
  if (saved === 'liquid') return 'glass';
  if (saved === 'dark') return 'black';
  return ISLAND_FINISHES.some((f) => f.id === saved) ? saved : 'theme';
}
