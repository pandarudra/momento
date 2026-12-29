import { REPEAT_MODES } from '../config.js';
import { escapeHtml, formatDuration } from '../utils/format-time.js';
import { icon, playGlyph } from '../utils/icons.js';
import { renderScrubber, setScrubber } from '../utils/scrubber.js';
import { renderArtwork } from './artwork.js';

export class PlayerBar {
  constructor({ player, library, state, bus, onOpenNowPlaying, onToggleQueue, onOpenEqualizer, onToggleVideo, onMinimizeToIsland }) {
    this.player = player;
    this.library = library;
    this.state = state;
    this.bus = bus;
    this.onOpenNowPlaying = onOpenNowPlaying;
    this.onToggleQueue = onToggleQueue;
    this.onOpenEqualizer = onOpenEqualizer;
    this.onToggleVideo = onToggleVideo;
    this.onMinimizeToIsland = onMinimizeToIsland;
    this.el = document.createElement('footer');
    this.el.className = 'player-bar';
    this.el.setAttribute('aria-label', 'Playback controls');
    this.isScrubbing = false;

    this.bindEvents();
  }

  mount(parent) {
    parent.appendChild(this.el);
    this.render();
  }

  bindEvents() {
    this.state.subscribe(
      ['currentTrackId', 'tracks'],
      () => this.render()
    );

    this.state.subscribe(
      ['isPlaying', 'volume', 'muted', 'shuffle', 'repeat', 'favorites', 'isQueueOpen', 'showVideo'],
      () => this.sync()
    );

    this.bus.on('player:time', ({ currentTime, duration }) => {
      if (!this.isScrubbing) {
        this.updateProgressDom(currentTime, duration);
      }
    });

    // Attach persistent delegated handlers once instead of re-binding on every render
    this.el.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pb]');
      if (!btn) return;
      const action = btn.dataset.pb;
      if (action === 'play') this.player.togglePlay();
      else if (action === 'next') this.player.next(false);
      else if (action === 'prev') this.player.previous();
      else if (action === 'shuffle') this.player.toggleShuffle();
      else if (action === 'repeat') this.player.cycleRepeat();
      else if (action === 'mute') this.player.toggleMute();
      else if (action === 'favorite') {
        const current = this.player.getCurrentTrack();
        if (current) this.library.toggleFavorite(current.id);
      } else if (action === 'now-playing') {
        this.onOpenNowPlaying();
      } else if (action === 'queue') {
        this.onToggleQueue();
      } else if (action === 'equalizer') {
        this.onOpenEqualizer();
      } else if (action === 'video') {
        this.onToggleVideo();
      } else if (action === 'minimize-island') {
        this.onMinimizeToIsland();
      }
    });

    this.el.addEventListener('pointerdown', (e) => {
      if (e.target.matches('.progress-row .scrubber__input')) {
        this.isScrubbing = true;
      }
    });

    this.el.addEventListener('input', (e) => {
      if (e.target.matches('.progress-row .scrubber__input')) {
        this.updateProgressDom(Number(e.target.value), Number(e.target.max));
      } else if (e.target.matches('[data-pb-volume]')) {
        this.player.setVolume(Number(e.target.value));
      }
    });

    this.el.addEventListener('change', (e) => {
      if (e.target.matches('.progress-row .scrubber__input')) {
        this.isScrubbing = false;
        this.player.seek(Number(e.target.value));
      }
    });
  }

  /** Brings every control in line with the state, without rebuilding any that may be in use. */
  sync() {
    const get = (k) => this.state.get(k);
    const track = this.player.getCurrentTrack();
    const muted = get('muted') || get('volume') === 0;
    const repeat = get('repeat');
    const isFav = Boolean(track && this.library.isFavorite(track.id));
    const set = (name, { on, label, glyph }) =>
      this.el.querySelectorAll(`[data-pb="${name}"]`).forEach((btn) => {
        if (on !== undefined) btn.classList.toggle('is-active', on);
        if (label) btn.title = label;
        if (label) btn.setAttribute('aria-label', label);
        if (glyph) btn.innerHTML = icon(glyph);
      });

    set('play', { label: get('isPlaying') ? 'Pause' : 'Play' });
    this.el.querySelectorAll('.pp').forEach((pp) => pp.classList.toggle('is-playing', Boolean(get('isPlaying'))));
    set('shuffle', { on: Boolean(get('shuffle')) });
    this.el.querySelector('[data-pb="shuffle"]').setAttribute('aria-pressed', String(Boolean(get('shuffle'))));
    set('repeat', {
      on: repeat !== REPEAT_MODES.OFF,
      label: `Repeat: ${repeat}`,
      glyph: repeat === REPEAT_MODES.ONE ? 'repeatOne' : 'repeat',
    });
    set('favorite', {
      on: isFav,
      label: isFav ? 'Remove from favorites' : 'Add to favorites',
      glyph: isFav ? 'heartFilled' : 'heart',
    });
    set('mute', { label: get('muted') ? 'Unmute' : 'Mute', glyph: muted ? 'volumeMute' : 'volume' });
    set('queue', { on: Boolean(get('isQueueOpen')) });
    set('video', { on: get('showVideo'), label: get('showVideo') ? 'Hide video' : 'Show video' });
    setScrubber(this.el.querySelector('[data-pb-volume]'), get('muted') ? 0 : get('volume'), 1, { time: false });
  }

  updateProgressDom(currentTime, duration) {
    const curLabel = this.el.querySelector('[data-time-current]');
    const durLabel = this.el.querySelector('[data-time-total]');
    const safeDur = duration > 0 ? duration : 0;
    setScrubber(this.el.querySelector('.progress-row .scrubber__input'), currentTime, safeDur);
    if (curLabel) curLabel.textContent = formatDuration(currentTime);
    if (durLabel) durLabel.textContent = safeDur > 0 ? formatDuration(safeDur) : '—';
  }

  render() {
    const track = this.player.getCurrentTrack();
    const button = (name, glyph, label, extra = '') =>
      `<button type="button" class="icon-btn ${extra}" data-pb="${name}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
    const play = `<button type="button" class="icon-btn icon-btn--play" data-pb="play">${playGlyph(this.state.get('isPlaying'))}</button>`;

    this.el.innerHTML = `
      <div class="player-bar__track">
        <button type="button" class="player-bar__art-btn" data-pb="now-playing" aria-label="Open Now Playing" title="Open Now Playing">
          ${renderArtwork(track?.thumbUrl || '', track?.title)}
          <span class="player-bar__art-hint" aria-hidden="true">${icon('arrowUp')}</span>
        </button>
        <div class="player-bar__meta">
          <button type="button" class="player-bar__title truncate" data-pb="now-playing">
            ${escapeHtml(track?.title || 'Nothing playing')}
          </button>
          <span class="player-bar__artist truncate">
            ${escapeHtml(track?.artist || 'Pick a song to start')}
          </span>
        </div>
        ${track ? button('favorite', 'heart', 'Add to favorites') : ''}
      </div>

      <div class="player-bar__center">
        <div class="player-controls">
          ${button('shuffle', 'shuffle', 'Shuffle', 'icon-btn--toggle')}
          ${button('prev', 'prev', 'Previous track')}
          ${play}
          ${button('next', 'next', 'Next track')}
          ${button('repeat', 'repeat', 'Repeat', 'icon-btn--toggle')}
        </div>

        <div class="progress-row">
          <span class="progress-time" data-time-current></span>
          ${renderScrubber({ label: 'Seek' })}
          <span class="progress-time progress-time--right" data-time-total></span>
        </div>
      </div>

      <div class="player-bar__right">
        ${track?.youtubeId ? button('video', 'video', 'Show video') : ''}
        ${button('minimize-island', 'island', 'Shrink to Dynamic Island')}
        ${button('queue', 'queue', 'Queue')}
        ${button('equalizer', 'equalizer', 'Equalizer')}
        <div class="volume-wrap">
          ${button('mute', 'volume', 'Mute')}
          ${renderScrubber({ max: 1, step: 0.02, label: 'Volume', attrs: 'data-pb-volume' })}
        </div>
      </div>

      <div class="player-bar__mobile-actions">
        ${button('minimize-island', 'island', 'Shrink to Dynamic Island')}
        ${play}
        ${button('next', 'next', 'Next track')}
      </div>
    `;
    this.sync();
    this.updateProgressDom(this.state.get('currentTime') || 0, this.state.get('duration') || track?.duration || 0);
  }
}
