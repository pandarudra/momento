import { isYouTubeSrc } from '../services/youtube.js';

const REASONS = {
  2: 'YouTube does not recognise this video.',
  100: 'It was removed from YouTube or made private.',
  101: 'Its owner only lets it play on YouTube itself.',
  150: 'Its owner only lets it play on YouTube itself.',
  blocked: 'YouTube did not start it. Press play to try again, or show the video to see why.',
  offline: 'YouTube could not be reached. Check your internet connection.',
};
const [ENDED, PLAYING, PAUSED, BUFFERING] = [0, 1, 2, 3];

/**
 * YouTube's player behind the parts of the <audio> interface that AudioEngine uses. `src` is the
 * address of web/youtube.html with the video in its hash. The picture is hidden by player.css unless
 * the person asks for it (`data-video` on <html>); the sound plays either way.
 */
export class YouTubePlayer extends EventTarget {
  constructor() {
    super();
    this.src = '';
    this.volume = 1;
    this.muted = false;
    this.playbackRate = 1;
    this.load();
    addEventListener('message', ({ source, data }) => {
      if (this.frame && source === this.frame.contentWindow) this.receive(data);
    });
  }

  removeAttribute() {
    this.src = '';
  }

  /** Forgets the previous video but keeps YouTube's player for the next, which is fetched when played. */
  load() {
    this.isStale = Boolean(this.src && this.isReady && !this.error);
    if (this.isStale) {
      this.send('pause');
    } else {
      this.frame?.remove();
      this.frame = null;
      this.isReady = false;
    }
    this.seekOnPlay = false;
    this.paused = true;
    this.duration = NaN;
    this.time = 0;
    this.error = null;
  }

  async play() {
    if (!isYouTubeSrc(this.src)) return;
    if (this.error) {
      const { time } = this;
      this.load();
      this.time = time;
    }
    if (!this.frame) this.mount();
    else if (this.isStale) this.send('load', { id: new URL(this.src, location).hash.slice(3), start: this.time, turn: ++this.turn });
    else if (this.seekOnPlay) this.send('seek', this.time);
    this.isStale = false;
    this.seekOnPlay = false;
    this.send('play');
    this.setPaused(false);
  }

  pause() {
    this.send('pause');
    this.setPaused(true);
  }

  get currentTime() {
    return this.time;
  }

  set currentTime(seconds) {
    this.time = seconds;
    // Seeking a finished video would start it again, so a stopped one moves when it is next played.
    if (this.paused) this.seekOnPlay = true;
    else this.send('seek', seconds);
    this.emit('timeupdate');
  }

  setVolume(volume) {
    this.volume = volume;
    this.send('volume', volume);
  }

  setMuted(muted) {
    this.muted = muted;
    this.send('muted', muted);
  }

  setSpeed(speed) {
    this.playbackRate = speed;
    this.send('speed', speed);
  }

  mount() {
    this.turn = 0;
    this.frame = document.createElement('iframe');
    this.frame.className = 'youtube-frame';
    this.frame.title = 'YouTube video';
    this.frame.allow = 'autoplay; encrypted-media; fullscreen';
    this.frame.src = `${this.src}&t=${Math.floor(this.time)}`;
    document.body.append(this.frame);
  }

  send(type, value) {
    if (this.isReady) this.frame.contentWindow.postMessage({ type, value }, '*');
  }

  receive({ type, turn, state, code, currentTime, duration }) {
    if (turn !== this.turn || this.isStale) return;
    if (type === 'ready') {
      this.isReady = true;
      this.send('volume', this.volume);
      this.send('muted', this.muted);
      this.send('speed', this.playbackRate);
      if (!this.paused) this.send('play');
    } else if (type === 'time') {
      if (duration > 0 && duration !== this.duration) {
        this.duration = duration;
        this.emit('loadedmetadata');
      }
      if (this.paused) return;
      this.time = currentTime;
      this.emit('timeupdate');
    } else if (type === 'state') {
      // These also arrive when someone uses the buttons in the video itself.
      if (state === PLAYING) {
        this.error = null;
        this.setPaused(false);
        this.emit('playing');
      } else if (state === PAUSED) {
        this.setPaused(true);
      } else if (state === BUFFERING) {
        this.emit('waiting');
      } else if (state === ENDED) {
        this.setPaused(true);
        this.emit('ended');
      }
    } else if (type === 'error') {
      this.setPaused(true);
      this.error = { reason: REASONS[code] || 'YouTube could not play it.' };
      this.emit('error');
    }
  }

  setPaused(paused) {
    if (this.paused === paused) return;
    this.paused = paused;
    this.emit(paused ? 'pause' : 'play');
  }

  emit(name) {
    this.dispatchEvent(new Event(name));
  }
}
