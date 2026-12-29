#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Minimal localStorage polyfill for Node verification
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB_DIR = join(ROOT, 'web');

const { parseID3v2Buffer } = await import('../web/js/services/metadata-service.js');
const { StateManager } = await import('../web/js/core/state-manager.js');
const { EventBus } = await import('../web/js/core/event-bus.js');
const { PlayerController } = await import('../web/js/core/player-controller.js');
const { MusicLibrary } = await import('../web/js/services/music-library.js');
const { formatDuration, hashHue, highlightMatch } = await import('../web/js/utils/format-time.js');
const { icon } = await import('../web/js/utils/icons.js');
const { FloatingIslandPiP } = await import('../web/js/services/floating-island-pip.js');
const { sortTracks } = await import('../web/js/pages/library.js');
const { REPEAT_MODES } = await import('../web/js/config.js');

// 1. Verify manifest paths resolve on disk
const manifestPath = join(WEB_DIR, 'data', 'library-manifest.json');
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { tracks: [] };
for (const entry of manifest.tracks) {
  const abs = resolve(WEB_DIR, entry.path);
  assert.ok(existsSync(abs), `Missing manifest track on disk: ${entry.path}`);
}

// 2. Verify every relative ES module import in web/js/ resolves cleanly
function walkJs(dir, list = []) {
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, d.name);
    if (d.isDirectory()) walkJs(full, list);
    else if (d.name.endsWith('.js')) list.push(full);
  }
  return list;
}

const jsFiles = walkJs(join(WEB_DIR, 'js'));
for (const file of jsFiles) {
  const src = readFileSync(file, 'utf8');
  const importMatches = src.matchAll(/from\s+['"](\.[^'"]+)['"]/g);
  for (const m of importMatches) {
    const target = resolve(dirname(file), m[1]);
    assert.ok(existsSync(target), `Broken import ${m[1]} in ${file}`);
  }
}

// 3. Every MP3 on this machine with an ID3v2 tag parses to a title
for (const entry of manifest.tracks.filter((t) => t.filename.toLowerCase().endsWith('.mp3'))) {
  const bytes = new Uint8Array(readFileSync(resolve(WEB_DIR, entry.path)).subarray(0, 800_000));
  if (String.fromCharCode(...bytes.subarray(0, 3)) !== 'ID3') continue;
  assert.ok(parseID3v2Buffer(bytes), `ID3v2 header failed to parse for ${entry.filename}`);
}

// 4. Verify formatting, hue safety (no violet), and search highlighting
assert.equal(formatDuration(0), '0:00');
assert.equal(formatDuration(185), '3:05');
assert.equal(formatDuration(3661), '1:01:01');
const hue = hashHue('Aujla Szn 1');
assert.ok(hue < 260 || hue > 330, `Hue ${hue} should avoid violet range`);
assert.equal(highlightMatch('Real Bad Man', 'bad'), 'Real <mark class="search-hit">Bad</mark> Man');
assert.ok(icon('search').includes('width="18" height="18"'), 'SVG icons should carry default width/height attributes');
assert.equal(typeof FloatingIslandPiP, 'function', 'FloatingIslandPiP module should export cleanly');

// 5. Verify StateManager supports multiple '*' subscribers & MusicLibrary + PlayerController
const bus = new EventBus();
const state = new StateManager({
  tracks: [
    { id: 't1', title: 'Ashke', artist: 'Karan Aujla', album: 'Aujla Szn 1', duration: 180, addedAt: 100, src: 'a.mp3' },
    { id: 't2', title: 'Rap Killa', artist: 'Karan Aujla', album: 'Aujla Szn 1', duration: 200, addedAt: 200, src: 'b.mp3' },
    { id: 't3', title: 'Straight Up', artist: 'Karan Aujla', album: 'Aujla Szn 1', duration: 160, addedAt: 300, src: 'c.mp3' },
  ],
  favorites: [],
  playlists: [],
  recentlyPlayed: [],
  playCounts: {},
  queue: [],
  originalQueue: [],
  queueIndex: 0,
  currentTrackId: '',
  currentTime: 0,
  duration: 0,
  isPlaying: false,
  volume: 0.85,
  muted: false,
  shuffle: false,
  repeat: REPEAT_MODES.OFF,
});

let subHits = 0;
state.subscribe('*', () => { subHits += 1; });
state.subscribe('*', () => { subHits += 1; });
state.setState({ volume: 0.5 });
assert.equal(subHits, 2, 'Both wildcard subscribers should fire');

const fakeEngine = {
  src: '',
  currentTime: 0,
  duration: 180,
  volume: 1,
  muted: false,
  paused: true,
  handlers: new Map(),
  on(ev, fn) {
    if (!this.handlers.has(ev)) this.handlers.set(ev, new Set());
    this.handlers.get(ev).add(fn);
  },
  load(src, start = 0) { this.src = src; this.currentTime = start; },
  async play() { this.paused = false; this.handlers.get('play')?.forEach((f) => f()); return true; },
  pause() { this.paused = true; this.handlers.get('pause')?.forEach((f) => f()); },
  seek(s) { this.currentTime = s; },
  setVolume(v) { this.volume = v; },
  setMuted(m) { this.muted = m; },
  getDuration() { return this.duration; },
  getCurrentTime() { return this.currentTime; },
  isPaused() { return this.paused; },
  unload() { this.src = ''; this.paused = true; },
};

const library = new MusicLibrary(state, bus);
const player = new PlayerController(fakeEngine, state, library, bus);

await player.playTrack('t1', ['t1', 't2', 't3']);
assert.equal(state.get('currentTrackId'), 't1');
assert.equal(state.get('isPlaying'), true);
assert.deepEqual(state.get('recentlyPlayed'), ['t1']);

await player.next(false);
assert.equal(state.get('currentTrackId'), 't2');

player.playNext('t3');
assert.deepEqual(state.get('queue'), ['t1', 't2', 't3']);
player.removeFromQueue(2);
assert.deepEqual(state.get('queue'), ['t1', 't2']);

player.cycleRepeat();
assert.equal(state.get('repeat'), REPEAT_MODES.ALL);
player.cycleRepeat();
assert.equal(state.get('repeat'), REPEAT_MODES.ONE);

library.toggleFavorite('t1');
assert.equal(library.isFavorite('t1'), true);

const pl = library.createPlaylist('Gym', ['t1', 't2']);
assert.equal(pl.name, 'Gym');
library.moveTrackInPlaylist(pl.id, 't2', -1);
assert.deepEqual(state.get('playlists')[0].trackIds, ['t2', 't1']);
library.renamePlaylist(pl.id, 'Late Night');
assert.equal(state.get('playlists')[0].name, 'Late Night');
assert.equal(sortTracks(state.get('tracks'), 'duration', 'asc')[0].id, 't3');

// 5b. Regressions: each of these was once wrong
const song = (id, more = {}) => ({ id, title: id, artist: 'A', album: 'B', duration: 1, src: `${id}.mp3`, ...more });
state.setState({
  tracks: [
    song('t1', { artist: 'J. Cole', album: 'Vol. 1' }),
    song('t2', { artist: 'J. Balvin', album: 'Vol. 2' }),
    song('t3', { artist: 'लता', album: 'गीत' }),
    song('t4', { artist: 'किशोर', album: 'सफ़र' }),
  ],
});
assert.equal(library.getArtists().length, 4, 'Artists with similar or non-Latin names must stay apart');
assert.equal(library.getAlbums().length, 4, 'So must albums');
assert.deepEqual(library.getArtists().map((a) => a.albumsList.length), [1, 1, 1, 1]);
assert.equal(highlightMatch('R&B', 'amp'), 'R&amp;B', 'Searching must not match inside escaped characters');
const { cleanTitleFromFilename } = await import('../web/js/utils/format-time.js');
assert.deepEqual(
  ['01 Intro.mp3', '12 - Song.mp3', '7 rings.mp3', '99 Problems.mp3', '1999.mp3'].map(cleanTitleFromFilename),
  ['Intro', 'Song', '7 rings', '99 Problems', '1999']
);

// A playlist that still holds a song no longer in the library moves the songs people can see
const mixed = library.createPlaylist('Mixed', ['t1', 'gone', 't2']);
const mixedIds = () => state.get('playlists').find((p) => p.id === mixed.id).trackIds;
library.moveTrackInPlaylist(mixed.id, 't2', -1);
assert.deepEqual(library.getPlaylistTracks({ trackIds: mixedIds() }).map((t) => t.id), ['t2', 't1']);
library.removeTrackFromPlaylist(mixed.id, 't1');
assert.deepEqual(mixedIds(), ['t2', 'gone']);

// Queue: nothing plays twice, lost files are skipped, and removed songs do not stall playback
state.setState({ shuffle: false, repeat: REPEAT_MODES.OFF });
await player.playTrack('t1', ['t1', 't2', 't3', 't4']);
player.addToQueue('t2');
assert.deepEqual(state.get('queue'), ['t1', 't3', 't4', 't2']);
player.playNext('t1');
assert.deepEqual(state.get('queue'), ['t1', 't3', 't4', 't2'], 'The current song cannot also be next');
state.setState({ tracks: state.get('tracks').map((t) => (t.id === 't3' ? { ...t, missing: true } : t)) });
await player.next(false);
assert.equal(state.get('currentTrackId'), 't4', 'A song whose file is gone is skipped');
state.setState({ tracks: state.get('tracks').filter((t) => t.id !== 't4') });
player.syncWithLibrary();
assert.equal(state.get('currentTrackId'), 't2', 'Removing the current song moves on to the next');
state.setState({ tracks: [] });
player.syncWithLibrary();
assert.equal(state.get('currentTrackId'), '');
assert.equal(fakeEngine.src, '');

// 5c. Every desktop command the interface calls exists, and none is left over
const rust = readFileSync(join(ROOT, 'src-tauri', 'src', 'lib.rs'), 'utf8');
const offered = new Set(rust.match(/generate_handler!\[([^\]]+)\]/)[1].split(',').map((c) => c.trim()).filter(Boolean));
const called = new Set(
  jsFiles.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/(?:invoke|ask)\('(\w+)'/g)].map((m) => m[1]))
);
assert.deepEqual([...called].sort(), [...offered].sort(), 'Interface and desktop commands differ');

// 6. Themes: saved names resolve, and text is readable (WCAG AA, 4.5:1) in every one of them
const { THEMES, resolveTheme, resolveFinish } = await import('../web/js/themes.js');
assert.deepEqual(['light', 'dark', 'nope', 'calm'].map(resolveTheme), ['minimal', 'midnight', 'midnight', 'calm']);
assert.deepEqual(['liquid', 'dark', 'light', ''].map(resolveFinish), ['glass', 'black', 'light', 'theme']);

const css = readFileSync(join(WEB_DIR, 'css', 'themes.css'), 'utf8');
const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
function luminance(value, hue, chroma) {
  let rgb;
  const ok = value.match(/oklch\(([\d.]+) calc\(([\d.]+)/);
  if (ok) {
    const [L, C, h] = [Number(ok[1]), Number(ok[2]) * chroma, (hue * Math.PI) / 180];
    const [a, b] = [C * Math.cos(h), C * Math.sin(h)];
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const n = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    rgb = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * n,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * n,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * n,
    ].map((v) => Math.max(0, Math.min(1, v)));
  } else {
    rgb = [1, 3, 5].map((i) => linear(parseInt(value.slice(i, i + 2), 16) / 255));
  }
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
const PAIRS = [
  ...['primary', 'secondary', 'muted'].flatMap((t) => ['primary', 'secondary', 'elevated', 'surface'].map((b) => [`--text-${t}`, `--bg-${b}`])),
  ['--text-on-accent', '--accent'],
  ['--text-on-accent', '--accent-hover'],
  ['--accent', '--bg-primary'],
  ['--accent', '--bg-surface'],
  ['--island-ink', '--island-bg'],
  ['--island-accent', '--island-bg'],
];
for (const { id } of THEMES) {
  const block = css.match(new RegExp(`\\[data-theme='${id}'\\] \\{([^}]*--bg-primary[^}]*)\\}`))?.[1];
  assert.ok(block, `themes.css has no colours for "${id}"`);
  const token = (name) => block.match(new RegExp(`${name}: ([^;]+);`))[1];
  const covers = id === 'cover' ? [[0, 0], ...Array.from({ length: 36 }, (_, i) => [i * 10, 1])] : [[0, 1]];
  for (const [hue, chroma] of covers) {
    for (const [fg, bg] of PAIRS) {
      const [hi, lo] = [luminance(token(fg), hue, chroma), luminance(token(bg), hue, chroma)].sort((a, b) => b - a);
      const ratio = (hi + 0.05) / (lo + 0.05);
      assert.ok(ratio >= 4.5, `${id}${id === 'cover' ? ` at hue ${hue}` : ''}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
    }
  }
}

// 7. The Cover theme picks the colour that stands out, and gives up on grey art
const { dominantHue } = await import('../web/js/services/cover-color.js');
const pixels = (...groups) => new Uint8ClampedArray(groups.flatMap(([n, ...rgb]) => Array(n).fill([...rgb, 255]).flat()));
const redOnGrey = dominantHue(pixels([80, 90, 90, 90], [20, 200, 30, 30]));
assert.ok(redOnGrey.chroma === 1 && redOnGrey.hue > 15 && redOnGrey.hue < 40, `Red cover gave hue ${redOnGrey.hue}`);
assert.equal(dominantHue(pixels([100, 128, 128, 128])).chroma, 0);

// 8. YouTube links: what people paste is understood, and look-alikes are refused
const { parseYouTubeLink, isYouTubeSrc } = await import('../web/js/services/youtube.js');
const id = 'dQw4w9WgXcQ';
for (const link of [
  `https://www.youtube.com/watch?v=${id}&list=RD${id}&t=42s`,
  `https://music.youtube.com/watch?v=${id}&si=abc`,
  ` https://youtu.be/${id}?si=abc `,
  `youtube.com/shorts/${id}`,
  `https://m.youtube.com/live/${id}`,
]) {
  assert.deepEqual(parseYouTubeLink(link), { video: id }, link);
}
assert.deepEqual(parseYouTubeLink('https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5V'), { list: 'PLFgquLnL59alCl_2TQvOiD5V' });
for (const link of ['', 'hello', `https://youtube.com.evil.example/watch?v=${id}`, 'https://youtu.be/<script>', 'https://www.youtube.com/@someone', `javascript:alert(1)//youtube.com/watch?v=${id}`]) {
  assert.equal(parseYouTubeLink(link), null, link);
}
assert.ok(isYouTubeSrc(`./youtube.html#v=${id}`) && isYouTubeSrc(`http://localhost:4000/youtube#v=${id}`));
assert.ok(!isYouTubeSrc('../storage/youtube.mp3'));

// Videos are kept between launches, and removing one forgets it
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ title: 'Song', author_name: 'Band - Topic' }) });
await library.addYouTube(`https://youtu.be/${id}`);
await library.addYouTube(`https://youtu.be/${id}`);
const videos = () => JSON.parse(localStorage.getItem('momento.youtube')).map((v) => [v.id, v.artist]);
assert.deepEqual(videos(), [[id, 'Band']]);
assert.ok(isYouTubeSrc(library.getTrackById(`youtube:${id}`).src));
await library.removeTrack(`youtube:${id}`);
assert.deepEqual(videos(), []);

// Searching: Google's escaped titles are readable, and its refusals become plain words
const { searchVideos } = await import('../web/js/services/youtube.js');
const reply = (status, body) => (globalThis.fetch = async (url, { headers }) => {
  assert.ok(!url.includes('KEY') && headers['X-Goog-Api-Key'] === 'KEY', 'The key belongs in the header, not the address');
  return { ok: status === 200, status, json: async () => body };
});
reply(200, { items: [{ id: { videoId: id }, snippet: { title: 'Rock &amp; Roll &#39;72', channelTitle: 'Band - Topic' } }, { id: {} }] });
assert.deepEqual(await searchVideos('rock', 'KEY'), [{ id, title: "Rock & Roll '72", artist: 'Band' }]);
reply(400, { error: { message: 'x', details: [{ reason: 'API_KEY_INVALID' }] } });
await assert.rejects(searchVideos('rock', 'KEY'), /doesn't recognise/);
reply(403, { error: { errors: [{ reason: 'quotaExceeded' }] } });
await assert.rejects(searchVideos('rock', 'KEY'), /for today/);

// 9. Equalizer: settings are safe whatever was stored, and presets are recognised
const { BANDS, PRESETS, cleanSound, presetOf } = await import('../web/js/core/equalizer.js');
for (const junk of [null, 'x', { gains: 'loud', speed: null }]) {
  assert.deepEqual(cleanSound(junk), { on: false, gains: BANDS.map(() => 0), preamp: 0, balance: 0, speed: 1 });
}
assert.deepEqual([cleanSound({ gains: [99] }).gains[0], cleanSound({ speed: 0 }).speed, cleanSound({ balance: -5 }).balance], [12, 0.5, -1]);
for (const [name, gains] of Object.entries(PRESETS)) {
  assert.equal(gains.length, BANDS.length, name);
  assert.equal(presetOf(cleanSound({ gains }).gains), name);
}
assert.equal(presetOf([1, 0, 0, 0, 0, 0, 0, 0, 0, 0]), '');

// 10. Long lists come in pages, and a page past the end shows the last one
const { PAGE_SIZE, renderSongList } = await import('../web/js/components/song-list.js');
const many = Array.from({ length: PAGE_SIZE * 10 + 1 }, (_, i) => ({ id: `s${i}`, title: `Song ${i}`, artist: 'A', album: 'B' }));
const listed = (count, listPage) => {
  const html = renderSongList(many.slice(0, count), { state: { favorites: [], listPage } });
  return {
    rows: [...html.matchAll(/class="song-row__num">(\d+)/g)].map((m) => Number(m[1])),
    pager: [...html.matchAll(/pager__page"[^>]*>(\d+)|pager__gap"[^>]*>(…)/g)].map((m) => m[1] || m[2]).join(' '),
  };
};
assert.deepEqual([listed(PAGE_SIZE, 1).rows.length, listed(PAGE_SIZE, 1).pager], [PAGE_SIZE, '']);
assert.deepEqual([listed(many.length, 5).rows[0], listed(many.length, 5).pager], [PAGE_SIZE * 4 + 1, '1 … 4 5 6 … 11']);
assert.deepEqual([listed(many.length, 99).rows, listed(many.length, 1).pager], [[many.length], '1 2 … 11']);

console.log(`ALL CHECKS PASSED (${manifest.tracks.length} songs, ${jsFiles.length} modules, ${THEMES.length} themes).`);
