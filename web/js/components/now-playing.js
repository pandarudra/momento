import { REPEAT_MODES } from '../config.js';
import { escapeHtml, formatDuration } from '../utils/format-time.js';
import { icon, playGlyph } from '../utils/icons.js';
import { renderScrubber, setScrubber } from '../utils/scrubber.js';
import { renderArtwork, renderSleeve } from './artwork.js';

export class NowPlayingView {
  constructor({ player, library, state, bus, onToggleQueue, onToggleVideo }) {
    this.player = player;
    this.library = library;
    this.state = state;
    this.isScrubbing = false;

    this.el = document.createElement('section');
    this.el.className = 'now-playing';
    this.el.setAttribute('aria-label', 'Now Playing');
    this.el.inert = true;
    document.body.appendChild(this.el);

    // Track or queue changes rebuild the page; everything else is patched so sliders and motion survive.
    state.subscribe(['currentTrackId', 'tracks', 'queue', 'queueIndex'], () => {
      if (state.get('isNowPlayingOpen')) this.render();
    });
    state.subscribe(['isPlaying', 'volume', 'muted', 'shuffle', 'repeat', 'favorites', 'showVideo'], () => {
      if (state.get('isNowPlayingOpen')) this.sync();
    });
    state.subscribe('isNowPlayingOpen', () => {
      const open = Boolean(state.get('isNowPlayingOpen'));
      if (open) {
        this.returnFocus = document.activeElement;
        this.render();
      }
      this.el.classList.toggle('is-open', open);
      this.el.inert = !open;
      if (open) this.el.querySelector('[data-np="play"]').focus({ preventScroll: true });
      else this.returnFocus?.focus?.({ preventScroll: true });
    });

    bus.on('player:time', ({ currentTime, duration }) => {
      if (state.get('isNowPlayingOpen') && !this.isScrubbing) this.setTime(currentTime, duration);
    });

    const actions = {
      close: () => this.close(),
      queue: onToggleQueue,
      video: onToggleVideo,
      play: () => player.togglePlay(),
      next: () => player.next(false),
      prev: () => player.previous(),
      shuffle: () => player.toggleShuffle(),
      repeat: () => player.cycleRepeat(),
      mute: () => player.toggleMute(),
      favorite: () => library.toggleFavorite(player.getCurrentTrack()?.id),
    };
    this.el.addEventListener('click', (e) => {
      const jump = e.target.closest('[data-np-jump]');
      if (jump) player.loadQueueIndex(Number(jump.dataset.npJump), true);
      else actions[e.target.closest('[data-np]')?.dataset.np]?.();
    });
    this.el.addEventListener('input', (e) => {
      if (e.target.matches('[data-np-seek]')) {
        this.isScrubbing = true;
        this.setTime(Number(e.target.value), Number(e.target.max));
      } else if (e.target.matches('[data-np-vol]')) {
        player.setVolume(Number(e.target.value));
      }
    });
    this.el.addEventListener('change', (e) => {
      if (!e.target.matches('[data-np-seek]')) return;
      this.isScrubbing = false;
      player.seek(Number(e.target.value));
    });
  }

  open() {
    this.state.setState({ isNowPlayingOpen: true });
  }

  close() {
    this.state.setState({ isNowPlayingOpen: false });
  }

  setTime(currentTime, duration) {
    setScrubber(this.el.querySelector('[data-np-seek]'), currentTime, duration);
    this.el.querySelector('[data-np-cur]').textContent = formatDuration(currentTime);
    this.el.querySelector('[data-np-dur]').textContent = formatDuration(duration);
  }

  sync() {
    const get = (k) => this.state.get(k);
    const $ = (s) => this.el.querySelector(s);
    const isPlaying = Boolean(get('isPlaying'));
    const muted = get('muted') || get('volume') === 0;
    const repeat = get('repeat');
    const track = this.player.getCurrentTrack();
    const isFav = Boolean(track && this.library.isFavorite(track.id));

    $('.sleeve').classList.toggle('is-playing', isPlaying);
    $('.pp').classList.toggle('is-playing', isPlaying);
    $('[data-np="play"]').setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
    const toggle = (name, on) => {
      const b = $(`[data-np="${name}"]`);
      if (!b) return null;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
      return b;
    };
    toggle('shuffle', Boolean(get('shuffle')));
    toggle('repeat', repeat !== REPEAT_MODES.OFF).innerHTML = icon(repeat === REPEAT_MODES.ONE ? 'repeatOne' : 'repeat');
    const fav = toggle('favorite', isFav);
    if (fav) fav.innerHTML = icon(isFav ? 'heartFilled' : 'heart');
    const video = $('[data-np="video"] span');
    if (video) video.textContent = get('showVideo') ? 'Hide video' : 'Show video';
    $('[data-np="mute"]').innerHTML = icon(muted ? 'volumeMute' : 'volume');
    setScrubber($('[data-np-vol]'), get('muted') ? 0 : get('volume'), 1, { time: false });
  }

  render() {
    const get = (k) => this.state.get(k);
    const track = this.player.getCurrentTrack();
    const currentTime = get('currentTime') || 0;
    const duration = get('duration') || track?.duration || 0;
    const queueIndex = get('queueIndex') || 0;
    const upNext = (get('queue') || [])
      .map((id, pos) => ({ track: this.library.getTrackById(id), pos }))
      .slice(queueIndex + 1)
      .filter((x) => x.track)
      .slice(0, 4);
    const focused = this.el.contains(document.activeElement) ? document.activeElement.dataset.np : null;

    this.el.innerHTML = `
      <div class="now-playing__backdrop" ${track?.thumbUrl ? `style="background-image:url('${track.thumbUrl}')"` : ''}></div>

      <header class="now-playing__header" data-tauri-drag-region="deep">
        <button type="button" class="icon-btn icon-btn--lg" data-np="close" aria-label="Close Now Playing" title="Close (Esc)">${icon('chevronDown')}</button>
        <div class="now-playing__tools">
          ${track?.youtubeId ? `<button type="button" class="btn btn--ghost" data-np="video">${icon('video')} <span></span></button>` : ''}
          <button type="button" class="btn btn--ghost" data-np="queue">${icon('queue')} <span>Queue</span></button>
        </div>
      </header>

      <div class="now-playing__content">
        ${renderSleeve(track, { isPlaying: get('isPlaying') })}

        <div class="now-playing__panel">
          <div class="now-playing__titles">
            <div style="min-width:0;">
              <h2 class="display now-playing__song">${escapeHtml(track?.title || 'Nothing playing')}</h2>
              <p class="now-playing__by">${track ? `${escapeHtml(track.artist)}<br /><span class="muted">${escapeHtml(track.album)}</span>` : 'Pick a song to start'}</p>
            </div>
            ${track ? `<button type="button" class="icon-btn icon-btn--lg" data-np="favorite" aria-label="Favorite" title="Favorite (F)"></button>` : ''}
          </div>

          <div>
            ${renderScrubber({ value: currentTime, max: duration, label: 'Seek', attrs: 'data-np-seek' })}
            <div class="now-playing__times"><span data-np-cur>${formatDuration(currentTime)}</span><span data-np-dur>${formatDuration(duration)}</span></div>
          </div>

          <div class="now-playing__controls">
            <button type="button" class="icon-btn icon-btn--lg icon-btn--toggle" data-np="shuffle" aria-label="Shuffle" title="Shuffle">${icon('shuffle')}</button>
            <button type="button" class="icon-btn icon-btn--lg" data-np="prev" aria-label="Previous track" title="Previous">${icon('prev')}</button>
            <button type="button" class="icon-btn icon-btn--play icon-btn--xl" data-np="play">${playGlyph(get('isPlaying'))}</button>
            <button type="button" class="icon-btn icon-btn--lg" data-np="next" aria-label="Next track" title="Next">${icon('next')}</button>
            <button type="button" class="icon-btn icon-btn--lg icon-btn--toggle" data-np="repeat" aria-label="Repeat" title="Repeat"></button>
          </div>

          <div class="now-playing__volume">
            <button type="button" class="icon-btn" data-np="mute" aria-label="Mute" title="Mute (M)"></button>
            ${renderScrubber({ value: get('volume'), max: 1, step: 0.02, label: 'Volume', attrs: 'data-np-vol' })}
          </div>

          ${
            upNext.length
              ? `<div class="now-playing__next">
                  <h3>Up next</h3>
                  ${upNext
                    .map(
                      ({ track: t, pos }) => `
                    <button type="button" class="queue-item" data-np-jump="${pos}">
                      ${renderArtwork(t.thumbUrl, t.title, { className: 'queue-item__art' })}
                      <span class="truncate">${escapeHtml(t.title)}</span>
                      <span class="tnum muted">${formatDuration(t.duration)}</span>
                    </button>`
                    )
                    .join('')}
                </div>`
              : ''
          }
        </div>
      </div>
    `;
    this.sync();
    if (focused) this.el.querySelector(`[data-np="${focused}"]`)?.focus({ preventScroll: true });
  }
}
