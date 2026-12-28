import { REPEAT_MODES } from '../config.js';
import { escapeHtml, formatDuration } from '../utils/format-time.js';
import { icon, playGlyph } from '../utils/icons.js';
import { renderScrubber, setScrubber } from '../utils/scrubber.js';
import { renderArtwork } from './artwork.js';

export class PlayerBar {
  constructor({ player, library, state, bus, onOpenNowPlaying, onToggleQueue, onMinimizeToIsland, onFloatWindow }) {
    this.player = player;
    this.library = library;
    this.state = state;
    this.bus = bus;
    this.onOpenNowPlaying = onOpenNowPlaying;
    this.onToggleQueue = onToggleQueue;
    this.onMinimizeToIsland = onMinimizeToIsland;
    this.onFloatWindow = onFloatWindow;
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
      ['isPlaying', 'volume', 'muted', 'shuffle', 'repeat', 'favorites', 'isQueueOpen', 'isFloatingPipOpen'],
      () => this.syncControlsInPlace()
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
      } else if (action === 'minimize-island') {
        this.onMinimizeToIsland();
      } else if (action === 'float-window' && this.onFloatWindow) {
        this.onFloatWindow();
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

  syncControlsInPlace() {
    if (!this.el.firstElementChild) {
      this.render();
      return;
    }
    const track = this.player.getCurrentTrack();
    const isPlaying = Boolean(this.state.get('isPlaying'));
    const volume = this.state.get('volume');
    const muted = Boolean(this.state.get('muted'));
    const shuffle = Boolean(this.state.get('shuffle'));
    const repeat = this.state.get('repeat');
    const isFav = track ? this.library.isFavorite(track.id) : false;
    const displayVol = muted ? 0 : volume;

    this.el.querySelectorAll('[data-pb="play"]').forEach((btn) => {
      btn.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
      btn.title = `${isPlaying ? 'Pause' : 'Play'} (Space)`;
      btn.querySelector('.pp').classList.toggle('is-playing', isPlaying);
    });

    const shuffleBtn = this.el.querySelector('[data-pb="shuffle"]');
    if (shuffleBtn) {
      shuffleBtn.classList.toggle('is-active', shuffle);
      shuffleBtn.setAttribute('aria-pressed', String(shuffle));
    }

    const repeatBtn = this.el.querySelector('[data-pb="repeat"]');
    if (repeatBtn) {
      repeatBtn.classList.toggle('is-active', repeat !== REPEAT_MODES.OFF);
      repeatBtn.setAttribute('title', `Repeat: ${repeat}`);
      repeatBtn.innerHTML = repeat === REPEAT_MODES.ONE ? icon('repeatOne') : icon('repeat');
    }

    const favBtn = this.el.querySelector('[data-pb="favorite"]');
    if (favBtn) {
      favBtn.classList.toggle('is-active', isFav);
      favBtn.setAttribute('aria-label', isFav ? 'Remove from favorites' : 'Add to favorites');
      favBtn.innerHTML = isFav ? icon('heartFilled') : icon('heart');
    }

    const muteBtn = this.el.querySelector('[data-pb="mute"]');
    if (muteBtn) {
      muteBtn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
      muteBtn.innerHTML = muted || volume === 0 ? icon('volumeMute') : icon('volume');
    }

    const volInput = this.el.querySelector('[data-pb-volume]');
    setScrubber(volInput, displayVol, 1, { time: false });

    const queueBtn = this.el.querySelector('[data-pb="queue"]');
    if (queueBtn) queueBtn.classList.toggle('is-active', Boolean(this.state.get('isQueueOpen')));

    this.el.querySelectorAll('[data-pb="float-window"]').forEach((btn) => {
      btn.classList.toggle('is-active', Boolean(this.state.get('isFloatingPipOpen')));
    });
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
    const isPlaying = this.state.get('isPlaying');
    const volume = this.state.get('volume');
    const muted = this.state.get('muted');
    const shuffle = this.state.get('shuffle');
    const repeat = this.state.get('repeat');
    const isFav = track ? this.library.isFavorite(track.id) : false;
    const currentTime = this.state.get('currentTime') || 0;
    const duration = this.state.get('duration') || track?.duration || 0;

    const repeatIcon = repeat === REPEAT_MODES.ONE ? icon('repeatOne') : icon('repeat');
    const repeatActive = repeat !== REPEAT_MODES.OFF ? ' is-active' : '';
    const volIcon = muted || volume === 0 ? icon('volumeMute') : icon('volume');
    const displayVol = muted ? 0 : volume;

    this.el.innerHTML = `
      <div class="player-bar__track">
        <button type="button" class="player-bar__art-btn" data-pb="now-playing" aria-label="Open Now Playing">
          ${renderArtwork(track?.artworkUrl || '', track?.title)}
        </button>
        <div class="player-bar__meta">
          <button type="button" class="player-bar__title truncate" data-pb="now-playing">
            ${escapeHtml(track?.title || 'Nothing playing')}
          </button>
          <span class="player-bar__artist truncate">
            ${escapeHtml(track?.artist || 'Pick a song to start')}
          </span>
        </div>
        ${
          track
            ? `
          <button
            type="button"
            class="icon-btn${isFav ? ' is-active' : ''}"
            data-pb="favorite"
            aria-label="${isFav ? 'Remove from favorites' : 'Add to favorites'}"
            title="Favorite (F)"
          >
            ${isFav ? icon('heartFilled') : icon('heart')}
          </button>
        `
            : ''
        }
      </div>

      <div class="player-bar__center">
        <div class="player-controls">
          <button type="button" class="icon-btn icon-btn--toggle${shuffle ? ' is-active' : ''}" data-pb="shuffle" aria-pressed="${Boolean(shuffle)}" aria-label="Shuffle" title="Shuffle">
            ${icon('shuffle')}
          </button>
          <button type="button" class="icon-btn" data-pb="prev" aria-label="Previous track" title="Previous (Ctrl+Left)">
            ${icon('prev')}
          </button>
          <button type="button" class="icon-btn icon-btn--play" data-pb="play" aria-label="${isPlaying ? 'Pause' : 'Play'}" title="Play / Pause (Space)">
            ${playGlyph(isPlaying)}
          </button>
          <button type="button" class="icon-btn" data-pb="next" aria-label="Next track" title="Next (Ctrl+Right)">
            ${icon('next')}
          </button>
          <button type="button" class="icon-btn icon-btn--toggle${repeatActive}" data-pb="repeat" aria-label="Cycle repeat mode" title="Repeat: ${repeat}">
            ${repeatIcon}
          </button>
        </div>

        <div class="progress-row">
          <span class="progress-time" data-time-current>${formatDuration(currentTime)}</span>
          ${renderScrubber({ value: currentTime, max: duration, label: 'Seek' })}
          <span class="progress-time progress-time--right" data-time-total>${duration > 0 ? formatDuration(duration) : '—'}</span>
        </div>
      </div>

      <div class="player-bar__right">
        <button
          type="button"
          class="icon-btn${this.state.get('isFloatingPipOpen') ? ' is-active' : ''}"
          data-pb="float-window"
          aria-label="Pop out above other windows"
          title="Pop out above other windows"
        >
          ${icon('pip')}
        </button>
        <button
          type="button"
          class="icon-btn"
          data-pb="minimize-island"
          aria-label="Shrink to Dynamic Island"
          title="Shrink to Dynamic Island"
        >
          ${icon('island')}
        </button>
        <button
          type="button"
          class="icon-btn${this.state.get('isQueueOpen') ? ' is-active' : ''}"
          data-pb="queue"
          aria-label="Toggle queue"
          title="Queue"
        >
          ${icon('queue')}
        </button>
        <div class="volume-wrap">
          <button type="button" class="icon-btn" data-pb="mute" aria-label="${muted ? 'Unmute' : 'Mute'}" title="Mute (M)">
            ${volIcon}
          </button>
          ${renderScrubber({ value: displayVol, max: 1, step: 0.02, label: 'Volume', attrs: 'data-pb-volume' })}
        </div>
        <button
          type="button"
          class="icon-btn"
          data-pb="now-playing"
          aria-label="Open full-screen Now Playing"
          title="Now Playing"
        >
          ${icon('expand')}
        </button>
      </div>

      <div class="player-bar__mobile-actions">
        <button type="button" class="icon-btn${this.state.get('isFloatingPipOpen') ? ' is-active' : ''}" data-pb="float-window" aria-label="Float Dynamic Island">
          ${icon('pip')}
        </button>
        <button type="button" class="icon-btn" data-pb="minimize-island" aria-label="Dynamic Island mini-player">
          ${icon('island')}
        </button>
        <button type="button" class="icon-btn icon-btn--play" data-pb="play" aria-label="${isPlaying ? 'Pause' : 'Play'}">
          ${playGlyph(isPlaying)}
        </button>
        <button type="button" class="icon-btn" data-pb="next" aria-label="Next track">
          ${icon('next')}
        </button>
      </div>
    `;
  }
}
