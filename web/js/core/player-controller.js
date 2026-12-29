import { REPEAT_MODES, STORAGE_KEYS } from '../config.js';
import { storageService } from '../services/storage-service.js';

function shuffleIds(ids, keepFirstId = null) {
  const pool = keepFirstId ? ids.filter((id) => id !== keepFirstId) : [...ids];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return keepFirstId ? [keepFirstId, ...pool] : pool;
}

export class PlayerController {
  constructor(audioEngine, stateManager, library, eventBus) {
    this.engine = audioEngine;
    this.state = stateManager;
    this.library = library;
    this.bus = eventBus;
    this.lastSavedPos = 0;
    this.loadedSrc = '';

    this.restorePreferences();
    this.bindEngine();
  }

  restorePreferences() {
    const volume = storageService.get(STORAGE_KEYS.VOLUME, 0.85);
    const muted = storageService.get(STORAGE_KEYS.MUTED, false);
    const shuffle = storageService.get(STORAGE_KEYS.SHUFFLE, false);
    const repeat = storageService.getString(STORAGE_KEYS.REPEAT, REPEAT_MODES.OFF);

    const safeVolume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 0.85;
    const validRepeat = Object.values(REPEAT_MODES).includes(repeat) ? repeat : REPEAT_MODES.OFF;

    this.engine.setVolume(safeVolume);
    this.engine.setMuted(Boolean(muted));

    this.state.setState({
      volume: safeVolume,
      muted: Boolean(muted),
      shuffle: Boolean(shuffle),
      repeat: validRepeat,
    });
  }

  restoreSessionTrack() {
    const tracks = this.library.state.get('tracks');
    if (!tracks || tracks.length === 0) return;

    const savedQueue = storageService.get(STORAGE_KEYS.QUEUE, []);
    const savedIndex = storageService.get(STORAGE_KEYS.QUEUE_INDEX, 0);
    const lastTrackId = storageService.getString(STORAGE_KEYS.LAST_TRACK, '');
    const lastPosition = storageService.get(STORAGE_KEYS.LAST_POSITION, 0);

    const trackIds = new Set(tracks.map((t) => t.id));
    let queue = Array.isArray(savedQueue) ? savedQueue.filter((id) => trackIds.has(id)) : [];
    if (queue.length === 0) {
      queue = tracks.map((t) => t.id);
    }

    let idx = Number.isInteger(savedIndex) && savedIndex >= 0 && savedIndex < queue.length ? savedIndex : 0;
    if (lastTrackId && trackIds.has(lastTrackId)) {
      const found = queue.indexOf(lastTrackId);
      if (found !== -1) idx = found;
    }

    const currentTrackId = queue[idx] || tracks[0].id;
    const track = this.library.getTrackById(currentTrackId);
    if (!track) return;

    this.state.setState({
      queue,
      originalQueue: [...queue],
      queueIndex: idx,
      currentTrackId,
      currentTime: Number.isFinite(lastPosition) ? lastPosition : 0,
      duration: track.duration || 0,
      isPlaying: false,
    });

    if (!track.missing) this.load(track, this.state.get('currentTime'));
    this.bus.emit('player:trackChanged', track);
  }

  load(track, at = 0) {
    this.loadedSrc = track.src;
    this.engine.load(track.src, at);
  }

  sayMissing(track) {
    this.bus.emit('toast', {
      message: `Can't find the file for "${track.title}". Open its menu to find or remove it`,
      duration: 4200,
    });
  }

  /** After songs leave the library: drop them from the queue and move on if one was playing. */
  syncWithLibrary() {
    const here = new Set(this.state.get('tracks').map((t) => t.id));
    const { queue, originalQueue, queueIndex, currentTrackId, isPlaying } = this.state.getState();
    if (queue.every((id) => here.has(id))) return;
    const kept = queue.filter((id) => here.has(id));
    const index = Math.min(queue.slice(0, queueIndex).filter((id) => here.has(id)).length, Math.max(0, kept.length - 1));
    this.state.setState({ queue: kept, originalQueue: originalQueue.filter((id) => here.has(id)), queueIndex: index });
    this.persistQueue(kept, index, currentTrackId);
    if (here.has(currentTrackId)) return;
    if (kept.length > 0) {
      this.loadQueueIndex(index, isPlaying);
      return;
    }
    this.engine.unload();
    this.loadedSrc = '';
    this.state.setState({ currentTrackId: '', currentTime: 0, duration: 0, isPlaying: false });
  }

  bindEngine() {
    this.engine.on('play', () => {
      this.state.setState({ isPlaying: true });
      this.bus.emit('player:playState', true);
    });

    this.engine.on('pause', () => {
      this.state.setState({ isPlaying: false });
      this.persistPosition(this.engine.getCurrentTime());
      this.bus.emit('player:playState', false);
    });

    this.engine.on('timeupdate', ({ currentTime, duration }) => {
      const patch = { currentTime };
      if (duration > 0) patch.duration = duration;
      this.state.setState(patch);
      if (Math.abs(currentTime - this.lastSavedPos) >= 3) {
        this.persistPosition(currentTime);
      }
      this.bus.emit('player:time', { currentTime, duration: duration || this.state.get('duration') });
    });

    this.engine.on('loadedmetadata', ({ duration }) => {
      if (duration > 0) {
        this.state.setState({ duration });
        this.syncTrackDuration(this.state.get('currentTrackId'), duration);
      }
    });

    this.engine.on('ended', () => {
      this.handleTrackEnded();
    });

    this.engine.on('error', ({ message }) => {
      this.state.setState({ isPlaying: false });
      if (!this.loadedSrc) return; // unloading reports an error too
      const track = this.getCurrentTrack();
      this.bus.emit('toast', { message: track ? `Can't play "${track.title}". ${message}` : message, duration: 4200 });
    });
  }

  syncTrackDuration(trackId, duration) {
    if (!trackId || !duration) return;
    const tracks = this.state.get('tracks');
    const idx = tracks.findIndex((t) => t.id === trackId);
    if (idx !== -1 && !tracks[idx].duration) {
      const next = [...tracks];
      next[idx] = { ...next[idx], duration };
      this.state.setState({ tracks: next });
    }
  }

  persistQueue(queue, queueIndex, currentTrackId) {
    storageService.set(STORAGE_KEYS.QUEUE, queue);
    storageService.set(STORAGE_KEYS.QUEUE_INDEX, queueIndex);
    if (currentTrackId) storageService.setString(STORAGE_KEYS.LAST_TRACK, currentTrackId);
  }

  persistPosition(seconds) {
    this.lastSavedPos = seconds;
    storageService.set(STORAGE_KEYS.LAST_POSITION, Math.floor(seconds));
  }

  getCurrentTrack() {
    return this.library.getTrackById(this.state.get('currentTrackId'));
  }

  async playTrack(trackId, contextTrackIds = null) {
    const track = this.library.getTrackById(trackId);
    if (!track) return;
    if (track.missing) {
      this.sayMissing(track);
      return;
    }

    let queue = this.state.get('queue');
    let originalQueue = this.state.get('originalQueue');

    if (Array.isArray(contextTrackIds) && contextTrackIds.length > 0) {
      originalQueue = [...contextTrackIds];
      queue = this.state.get('shuffle') ? shuffleIds(originalQueue, trackId) : [...originalQueue];
    } else if (!queue.includes(trackId)) {
      const allIds = this.state.get('tracks').map((t) => t.id);
      originalQueue = allIds.length > 0 ? allIds : [trackId];
      queue = this.state.get('shuffle') ? shuffleIds(originalQueue, trackId) : [...originalQueue];
    }

    const queueIndex = Math.max(0, queue.indexOf(trackId));
    this.state.setState({
      queue,
      originalQueue,
      queueIndex,
      currentTrackId: trackId,
      currentTime: 0,
      duration: track.duration || 0,
    });

    this.persistQueue(queue, queueIndex, trackId);
    this.persistPosition(0);
    this.library.recordPlay(trackId);

    this.load(track);
    this.bus.emit('player:trackChanged', track);
    await this.engine.play();
  }

  async playCollection(trackIds, startShuffled = false) {
    if (!Array.isArray(trackIds) || trackIds.length === 0) return;
    if (startShuffled && !this.state.get('shuffle')) {
      this.state.setState({ shuffle: true });
      storageService.set(STORAGE_KEYS.SHUFFLE, true);
    }
    const ordered = startShuffled ? shuffleIds(trackIds) : [...trackIds];
    await this.playTrack(ordered[0], trackIds);
  }

  async togglePlay() {
    const current = this.getCurrentTrack();
    if (!current) {
      const tracks = this.state.get('tracks');
      if (tracks.length > 0) {
        await this.playTrack(tracks[0].id, tracks.map((t) => t.id));
      }
      return;
    }

    if (this.engine.isPaused()) {
      if (current.missing) {
        this.sayMissing(current);
        return;
      }
      if (this.loadedSrc !== current.src) this.load(current, this.state.get('currentTime'));
      await this.engine.play();
    } else {
      this.engine.pause();
    }
  }

  async next(fromAutoEnd = false) {
    const queue = this.state.get('queue');
    if (!queue || queue.length === 0) return;

    const repeat = this.state.get('repeat');
    const currentIdx = this.state.get('queueIndex');

    if (fromAutoEnd && repeat === REPEAT_MODES.ONE) {
      this.engine.seek(0);
      await this.engine.play();
      return;
    }

    let nextIdx = currentIdx + 1;
    if (nextIdx >= queue.length) {
      if (repeat === REPEAT_MODES.ALL || !fromAutoEnd) {
        nextIdx = 0;
      } else {
        this.engine.pause();
        this.engine.seek(0);
        this.state.setState({ currentTime: 0, isPlaying: false });
        return;
      }
    }

    await this.loadQueueIndex(this.playableFrom(nextIdx, 1), true);
  }

  async previous() {
    const queue = this.state.get('queue');
    if (!queue || queue.length === 0) return;

    if (this.engine.getCurrentTime() > 3) {
      this.engine.seek(0);
      this.state.setState({ currentTime: 0 });
      return;
    }

    const currentIdx = this.state.get('queueIndex');
    const prevIdx = currentIdx > 0 ? currentIdx - 1 : queue.length - 1;
    await this.loadQueueIndex(this.playableFrom(prevIdx, -1), true);
  }

  /** The first queue position at or past `start` whose file is there. -1 when none is. */
  playableFrom(start, step) {
    const queue = this.state.get('queue');
    for (let n = 0; n < queue.length; n += 1) {
      const i = (start + n * step + queue.length * queue.length) % queue.length;
      const track = this.library.getTrackById(queue[i]);
      if (track && !track.missing) return i;
    }
    return -1;
  }

  async loadQueueIndex(index, autoPlay = true) {
    const queue = this.state.get('queue');
    if (index < 0 || index >= queue.length) return;
    const trackId = queue[index];
    const track = this.library.getTrackById(trackId);
    if (!track) return;
    if (track.missing && autoPlay) {
      this.sayMissing(track);
      return;
    }

    this.state.setState({
      queueIndex: index,
      currentTrackId: trackId,
      currentTime: 0,
      duration: track.duration || 0,
    });
    this.persistQueue(queue, index, trackId);
    this.persistPosition(0);
    if (autoPlay) this.library.recordPlay(trackId);

    this.load(track);
    this.bus.emit('player:trackChanged', track);
    if (autoPlay) await this.engine.play();
  }

  handleTrackEnded() {
    this.next(true);
  }

  seek(seconds) {
    this.engine.seek(seconds);
    this.state.setState({ currentTime: this.engine.getCurrentTime() });
    this.persistPosition(this.engine.getCurrentTime());
  }

  seekBy(deltaSeconds) {
    this.seek(this.engine.getCurrentTime() + deltaSeconds);
  }

  setVolume(value) {
    const clamped = Math.max(0, Math.min(1, Number(value) || 0));
    this.engine.setVolume(clamped);
    const muted = clamped === 0 ? true : false;
    this.engine.setMuted(muted);
    this.state.setState({ volume: clamped, muted });
    storageService.set(STORAGE_KEYS.VOLUME, clamped);
    storageService.set(STORAGE_KEYS.MUTED, muted);
  }

  toggleMute() {
    const nextMuted = !this.state.get('muted');
    if (!nextMuted && this.state.get('volume') === 0) {
      this.setVolume(0.5); // unmuting to silence would look broken
      return;
    }
    this.engine.setMuted(nextMuted);
    this.state.setState({ muted: nextMuted });
    storageService.set(STORAGE_KEYS.MUTED, nextMuted);
  }

  toggleShuffle() {
    const nextShuffle = !this.state.get('shuffle');
    const currentId = this.state.get('currentTrackId');
    const original = this.state.get('originalQueue');
    const currentQueue = this.state.get('queue');
    // The unshuffled order, plus whatever was added to the queue since, minus what was taken out.
    const base = [...original, ...currentQueue.filter((id) => !original.includes(id))].filter((id) =>
      currentQueue.includes(id)
    );

    const newQueue = nextShuffle ? shuffleIds(base, currentId) : [...base];
    const newIndex = currentId ? Math.max(0, newQueue.indexOf(currentId)) : 0;

    this.state.setState({
      shuffle: nextShuffle,
      queue: newQueue,
      queueIndex: newIndex,
    });
    storageService.set(STORAGE_KEYS.SHUFFLE, nextShuffle);
    this.persistQueue(newQueue, newIndex, currentId);
    this.bus.emit('toast', { message: nextShuffle ? 'Shuffle on' : 'Shuffle off' });
  }

  cycleRepeat() {
    const order = [REPEAT_MODES.OFF, REPEAT_MODES.ALL, REPEAT_MODES.ONE];
    const current = this.state.get('repeat');
    const next = order[(order.indexOf(current) + 1) % order.length];
    this.state.setState({ repeat: next });
    storageService.setString(STORAGE_KEYS.REPEAT, next);
    const label =
      next === REPEAT_MODES.ONE
        ? 'Repeat one'
        : next === REPEAT_MODES.ALL
          ? 'Repeat all'
          : 'Repeat off';
    this.bus.emit('toast', { message: label });
  }

  playNext(trackId) {
    const track = this.library.getTrackById(trackId);
    if (!track) return;
    const queue = [...this.state.get('queue')];
    const idx = this.state.get('queueIndex');
    if (queue.length === 0) {
      this.playTrack(trackId, [trackId]);
      return;
    }
    if (trackId === queue[idx]) return;
    const existingIdx = queue.indexOf(trackId);
    let insertAt = idx + 1;
    if (existingIdx !== -1) {
      queue.splice(existingIdx, 1);
      if (existingIdx < idx) insertAt -= 1;
    }
    queue.splice(insertAt, 0, trackId);
    const nextIdx = queue.indexOf(this.state.get('currentTrackId'));
    this.state.setState({ queue, queueIndex: Math.max(0, nextIdx) });
    this.persistQueue(queue, Math.max(0, nextIdx), this.state.get('currentTrackId'));
    this.bus.emit('toast', { message: `Playing "${track.title}" next` });
  }

  /** Puts a song last. If it was already waiting it moves there, so it never plays twice. */
  addToQueue(trackId) {
    const track = this.library.getTrackById(trackId);
    const currentId = this.state.get('currentTrackId');
    if (!track || trackId === currentId) return;
    const queue = [...this.state.get('queue').filter((id) => id !== trackId), trackId];
    const queueIndex = Math.max(0, queue.indexOf(currentId));
    this.state.setState({ queue, queueIndex });
    this.persistQueue(queue, queueIndex, currentId);
    this.bus.emit('toast', { message: `"${track.title}" will play last` });
  }

  removeFromQueue(queuePos) {
    const queue = [...this.state.get('queue')];
    if (queuePos < 0 || queuePos >= queue.length) return;
    const currentIdx = this.state.get('queueIndex');
    if (queuePos === currentIdx) return; // Keep active track intact
    queue.splice(queuePos, 1);
    const nextIdx = queuePos < currentIdx ? currentIdx - 1 : currentIdx;
    this.state.setState({ queue, queueIndex: nextIdx });
    this.persistQueue(queue, nextIdx, this.state.get('currentTrackId'));
  }

  clearQueue() {
    const currentId = this.state.get('currentTrackId');
    const queue = currentId ? [currentId] : [];
    this.state.setState({ queue, originalQueue: [...queue], queueIndex: 0 });
    this.persistQueue(queue, 0, currentId);
    this.bus.emit('toast', { message: 'Cleared upcoming queue' });
  }
}
