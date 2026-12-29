export class AudioEngine {
  constructor() {
    this.audio = new Audio();
    this.audio.preload = 'metadata';
    this.handlers = new Map();
    this.bindAudioEvents();
  }

  bindAudioEvents() {
    const forward = (eventName, getter) => {
      this.audio.addEventListener(eventName, () => {
        this.emit(eventName, getter ? getter() : undefined);
      });
    };

    forward('play');
    forward('pause');
    forward('ended');
    forward('waiting');
    forward('playing');
    forward('timeupdate', () => ({
      currentTime: this.audio.currentTime || 0,
      duration: this.getDuration(),
    }));
    forward('loadedmetadata', () => ({
      duration: this.getDuration(),
    }));
    forward('durationchange', () => ({
      duration: this.getDuration(),
    }));
    this.audio.addEventListener('error', () => {
      const code = this.audio.error?.code || 0;
      const reason =
        code === 4
          ? 'The file could not be opened, or its format is not supported here.'
          : code === 2
            ? 'Reading the file was interrupted.'
            : code === 3
              ? 'The file looks damaged.'
              : 'Something went wrong with the file.';
      this.emit('error', { code, message: reason });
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
    const isSameSrc = this.audio.getAttribute('src') === src;
    if (!isSameSrc) {
      this.audio.src = src;
      this.audio.load();
    }
    if (startTime > 0) {
      const applySeek = () => {
        if (Number.isFinite(this.audio.duration) && startTime < this.audio.duration) {
          this.audio.currentTime = startTime;
        }
      };
      if (this.audio.readyState >= 1) {
        applySeek();
      } else {
        this.audio.addEventListener('loadedmetadata', applySeek, { once: true });
      }
    }
  }

  unload() {
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
  }

  async play() {
    if (!this.audio.src) return false;
    try {
      await this.audio.play();
      return true;
    } catch (err) {
      this.emit('playBlocked', err);
      return false;
    }
  }

  pause() {
    this.audio.pause();
  }

  seek(seconds) {
    if (!Number.isFinite(seconds)) return;
    const dur = this.getDuration();
    const clamped = dur > 0 ? Math.max(0, Math.min(seconds, dur)) : Math.max(0, seconds);
    this.audio.currentTime = clamped;
  }

  setVolume(value) {
    const clamped = Math.max(0, Math.min(1, Number(value) || 0));
    this.audio.volume = clamped;
  }

  setMuted(muted) {
    this.audio.muted = Boolean(muted);
  }

  getDuration() {
    return Number.isFinite(this.audio.duration) && this.audio.duration > 0
      ? this.audio.duration
      : 0;
  }

  getCurrentTime() {
    return Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
  }

  isPaused() {
    return this.audio.paused;
  }
}
