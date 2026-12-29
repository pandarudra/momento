import { STORAGE_KEYS } from '../config.js';
import { storageService } from '../services/storage-service.js';
import { isYouTubeSrc } from '../services/youtube.js';
import { debounce } from '../utils/debounce.js';
import { Equalizer, cleanSound } from './equalizer.js';
import { YouTubePlayer } from './youtube-player.js';

/** Plays one song at a time, from a file or from YouTube. `media` is whichever of the two is in use. */
export class AudioEngine {
  constructor() {
    this.audio = new Audio();
    this.audio.preload = 'metadata';
    this.audio.crossOrigin = 'anonymous'; // or the equalizer would get silence from the local server
    this.youtube = new YouTubePlayer();
    this.media = this.audio;
    this.src = '';
    this.volume = 1;
    this.muted = false;
    this.handlers = new Map();
    this.bindEvents(this.audio);
    this.bindEvents(this.youtube);

    this.equalizer = new Equalizer(this.audio);
    this.saveSound = debounce(() => storageService.set(STORAGE_KEYS.SOUND, this.sound));
    this.setSound(storageService.get(STORAGE_KEYS.SOUND));
  }

  bindEvents(media) {
    const forward = (eventName, getter) => {
      media.addEventListener(eventName, () => {
        if (media === this.media) this.emit(eventName, getter ? getter() : undefined);
      });
    };

    forward('play');
    forward('pause');
    forward('ended');
    forward('waiting');
    forward('playing');
    forward('timeupdate', () => ({
      currentTime: media.currentTime || 0,
      duration: this.getDuration(),
    }));
    forward('loadedmetadata', () => ({
      duration: this.getDuration(),
    }));
    forward('durationchange', () => ({
      duration: this.getDuration(),
    }));
    forward('error', () => {
      const code = media.error?.code || 0;
      const reason =
        media.error?.reason ||
        (code === 4
          ? 'The file could not be opened, or its format is not supported here.'
          : code === 2
            ? 'Reading the file was interrupted.'
            : code === 3
              ? 'The file looks damaged.'
              : 'Something went wrong with the file.');
      return { code, message: reason };
    });
  }

  on(event, fn) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event).add(fn);
    return () => this.handlers.get(event)?.delete(fn);
  }

  emit(event, payload) {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const fn of set) fn(payload);
  }

  load(src, startTime = 0) {
    if (!src) return;
    if (src !== this.src) {
      const media = isYouTubeSrc(src) ? this.youtube : this.audio;
      const last = this.media;
      this.media = media; // first, so nobody hears the old one being put away
      if (last !== media) this.clear(last);
      this.src = src;
      media.src = src;
      media.load();
    }
    if (startTime <= 0) return;
    if (this.media === this.youtube) {
      this.youtube.currentTime = startTime;
      return;
    }
    const applySeek = () => {
      if (this.src === src && startTime < this.audio.duration) this.audio.currentTime = startTime;
    };
    if (this.audio.readyState >= 1) applySeek();
    else this.audio.addEventListener('loadedmetadata', applySeek, { once: true });
  }

  unload() {
    this.src = '';
    this.clear(this.media);
  }

  clear(media) {
    media.pause();
    media.removeAttribute('src');
    media.load();
  }

  async play() {
    if (!this.src) return false;
    try {
      await this.media.play();
      return true;
    } catch (err) {
      this.emit('playBlocked', err);
      return false;
    }
  }

  pause() {
    this.media.pause();
  }

  seek(seconds) {
    if (!Number.isFinite(seconds)) return;
    const dur = this.getDuration();
    const clamped = dur > 0 ? Math.max(0, Math.min(seconds, dur)) : Math.max(0, seconds);
    this.media.currentTime = clamped;
  }

  setVolume(value) {
    const clamped = Math.max(0, Math.min(1, Number(value) || 0));
    this.volume = clamped;
    this.equalizer.setVolume(clamped, this.muted);
    this.youtube.setVolume(clamped);
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this.equalizer.setVolume(this.volume, this.muted);
    this.youtube.setMuted(this.muted);
  }

  /** Changes some of the equalizer's settings (see cleanSound) and remembers them. */
  setSound(patch) {
    this.sound = cleanSound({ ...this.sound, ...patch });
    this.saveSound();
    this.equalizer.apply(this.sound);
    // Loading a song puts playbackRate back to the default, so set both.
    this.audio.defaultPlaybackRate = this.audio.playbackRate = this.sound.speed;
    this.youtube.setSpeed(this.sound.speed);
  }

  getDuration() {
    return Number.isFinite(this.media.duration) && this.media.duration > 0
      ? this.media.duration
      : 0;
  }

  getCurrentTime() {
    return Number.isFinite(this.media.currentTime) ? this.media.currentTime : 0;
  }

  isPaused() {
    return this.media.paused;
  }
}
