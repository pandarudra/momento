import { ISLAND_FINISHES, THEMES } from '../themes.js';
import { escapeHtml } from '../utils/format-time.js';
import { icon } from '../utils/icons.js';

const SHORTCUTS = [
  ['Space', 'Play or pause'],
  ['← / →', 'Skip 5 seconds back or forward'],
  ['Ctrl ← / →', 'Previous or next song'],
  ['Ctrl K', 'Search'],
  ['M', 'Mute or unmute'],
  ['F', 'Favorite the current song'],
  ['Esc', 'Close whatever is open'],
];

const songs = (n) => `${n} song${n === 1 ? '' : 's'}`;

const group = (title, body) => `
  <section class="settings__group">
    <h2 class="section-heading">${title}</h2>
    <div class="settings__body">${body}</div>
  </section>`;

const row = (label, note, control) => `
  <div class="settings__row">
    <div class="settings__label"><span>${label}</span>${note ? `<span class="muted">${note}</span>` : ''}</div>
    ${control}
  </div>`;

const toggle = (id, label, on) =>
  `<input type="checkbox" role="switch" class="switch" id="${id}" aria-label="${label}" ${on ? 'checked' : ''} />`;

function renderYouTube(state) {
  return (
    row('Show the video', 'Off plays only the sound. There is also a button for it while a YouTube song plays', toggle('show-video', 'Show the video', state.showVideo)) +
    row(
      'Search YouTube from Momento',
      state.youtubeKey
        ? 'On. Google allows about 100 searches a day with a free key'
        : 'Needs a free key of your own. At console.cloud.google.com, make a project, turn on “YouTube Data API v3”, then create an API key under Credentials',
      state.youtubeKey
        ? '<button type="button" class="btn btn--secondary btn--sm" data-action="remove-youtube-key">Remove key</button>'
        : '<button type="button" class="btn btn--secondary btn--sm" data-action="add-youtube-key">Add key…</button>'
    )
  );
}

function renderThemes(current) {
  return `
    <fieldset class="theme-grid">
      <legend class="sr-only">Theme</legend>
      ${THEMES.map(
        (t) => `
        <label class="theme-card">
          <input type="radio" name="theme" id="theme-${t.id}" value="${t.id}" ${t.id === current ? 'checked' : ''} />
          <span class="theme-card__preview" data-theme="${t.id}" aria-hidden="true">
            <span class="theme-card__island"></span>
            <span class="theme-card__word">Aa</span>
            <span class="theme-card__dot"></span>
            <span class="theme-card__bar"></span>
          </span>
          <span class="theme-card__name">${t.name}</span>
          <span class="theme-card__note">${t.note}</span>
        </label>`
      ).join('')}
    </fieldset>`;
}

function renderIsland(state, isDesktop) {
  const finishes = `
    <div class="segmented" role="radiogroup" aria-label="Dynamic Island finish">
      ${ISLAND_FINISHES.map(
        (f) => `
        <label class="segmented__btn">
          <input type="radio" name="finish" id="finish-${f.id}" value="${f.id}" ${f.id === state.islandStyle ? 'checked' : ''} />${f.name}
        </label>`
      ).join('')}
    </div>`;
  return (
    row('Finish', '', finishes) +
    (isDesktop
      ? row(
          'Show over other apps',
          'Appears when you switch away while a song is playing',
          toggle('auto-island', 'Show over other apps', state.autoIsland)
        ) +
        row(
          'Stay when Momento is closed',
          'Your music plays on. To quit, open the island to its full size and choose Quit Momento',
          toggle('island-stays', 'Stay when Momento is closed', state.islandStays)
        )
      : '')
  );
}

function renderMusic(state) {
  const { tracks, folders } = state;
  const lost = tracks.filter((t) => t.missing);
  const inFolders = folders.reduce((n, f) => n + f.songs, 0);
  const alone = tracks.filter((t) => !t.youtubeId).length - inFolders;

  return `
    <p class="secondary settings__intro">Momento links to your songs and leaves the files where they are. Move or rename one and its link follows.</p>

    ${
      lost.length > 0
        ? `
      <h3 class="settings__subhead">Can't be found (${lost.length})</h3>
      <ul class="settings__list">
        ${lost
          .map(
            (t) => `
          <li class="place">
            <div class="place__text">
              <span class="truncate">${escapeHtml(t.title)}</span>
              <span class="place__path muted" title="${escapeHtml(t.path)}">Was at ${escapeHtml(t.path)}</span>
            </div>
            <button type="button" class="btn btn--secondary btn--sm" data-action="locate-track" data-track-id="${escapeHtml(t.id)}">Find it…</button>
            <button type="button" class="btn btn--ghost btn--sm" data-action="remove-track" data-track-id="${escapeHtml(t.id)}">Remove</button>
          </li>`
          )
          .join('')}
      </ul>`
        : ''
    }

    <h3 class="settings__subhead">Linked folders</h3>
    ${
      folders.length > 0
        ? `
      <ul class="settings__list">
        ${folders
          .map(
            (f) => `
          <li class="place">
            ${icon('folder')}
            <div class="place__text">
              <span class="place__path" title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</span>
              <span class="muted">${f.missing ? 'Not connected right now' : songs(f.songs)}</span>
            </div>
            ${f.missing ? '' : `<button type="button" class="btn btn--secondary btn--sm" data-action="show-folder" data-path="${escapeHtml(f.path)}">Open</button>`}
            <button type="button" class="btn btn--ghost btn--sm" data-action="remove-folder" data-path="${escapeHtml(f.path)}">Unlink</button>
          </li>`
          )
          .join('')}
      </ul>`
        : `<p class="muted">None yet. Link one with Add music and new songs in it show up by themselves.</p>`
    }
    ${alone > 0 ? `<p class="muted">${songs(alone)} linked from other places.</p>` : ''}

    ${row(
      'Check for changes',
      'Happens by itself. Use this to search again for a song that went missing',
      `<button type="button" class="btn btn--secondary btn--sm" data-action="check-library" ${state.isCheckingLibrary ? 'disabled' : ''}>${state.isCheckingLibrary ? 'Checking…' : 'Check now'}</button>`
    )}
    ${row('Library file', `<span class="place__path">${escapeHtml(state.databasePath)}</span>`, '')}`;
}

export function renderSettingsPage({ state, isDesktop }) {
  const hasHistory = state.recentlyPlayed.length > 0 || Object.keys(state.playCounts).length > 0;
  return `
    <div class="page-view settings animate-view">
      <h1 class="display page-title">Settings</h1>
      ${group('Theme', renderThemes(state.theme))}
      ${group('Dynamic Island', renderIsland(state, isDesktop))}
      ${group(
        'Sound',
        row(
          'Equalizer',
          'Ten bands, presets, balance and speed',
          `<button type="button" class="btn btn--secondary btn--sm" data-action="open-equalizer">Open</button>`
        )
      )}
      ${group('YouTube', renderYouTube(state))}
      ${isDesktop ? group('Music', renderMusic(state)) : ''}
      ${group(
        'Keyboard',
        `<dl class="shortcuts">${SHORTCUTS.map(([key, what]) => `<div><dt>${what}</dt><dd class="kbd">${key}</dd></div>`).join('')}</dl>`
      )}
      ${group(
        'Privacy',
        row(
          'Listening history',
          'Recently played, play counts and recent searches',
          `<button type="button" class="btn btn--secondary btn--sm" data-action="clear-history" ${hasHistory ? '' : 'disabled'}>Clear</button>`
        ) + `<p class="muted">Everything stays on this computer. No account, no tracking. If you add songs from YouTube, YouTube sees when you load their covers and play them, and what you search for there.</p>`
      )}
      ${state.version ? `<p class="muted settings__about">Momento ${escapeHtml(state.version)}</p>` : ''}
    </div>`;
}
