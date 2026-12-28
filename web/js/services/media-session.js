export class MediaSessionService {
  constructor(playerController, stateManager, eventBus, onEnterPiP = null) {
    this.player = playerController;
    this.state = stateManager;
    this.bus = eventBus;
    this.onEnterPiP = onEnterPiP;
    this.supported = typeof navigator !== 'undefined' && 'mediaSession' in navigator;
    this.lastPosSync = 0;

    if (this.supported) {
      this.registerActionHandlers();
    }

    this.bus.on('player:trackChanged', (track) => this.updateMetadata(track));
    this.bus.on('player:playState', (isPlaying) => this.updatePlaybackState(isPlaying));
    this.bus.on('player:time', ({ currentTime, duration }) => {
      if (Date.now() - this.lastPosSync >= 1000) {
        this.updatePositionState(currentTime, duration);
        this.lastPosSync = Date.now();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        const track = this.player.getCurrentTrack();
        if (track) this.updateMetadata(track);
        this.updatePlaybackState(this.state.get('isPlaying'));
      }
    });
  }

  registerActionHandlers() {
    const ms = navigator.mediaSession;
    const safeHandle = (action, handler) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        /* action unsupported in this browser */
      }
    };

    safeHandle('play', () => this.player.togglePlay());
    safeHandle('pause', () => this.player.togglePlay());
    safeHandle('previoustrack', () => this.player.previous());
    safeHandle('nexttrack', () => this.player.next(false));
    safeHandle('seekbackward', (details) => {
      this.player.seekBy(-(details?.seekOffset || 10));
    });
    safeHandle('seekforward', (details) => {
      this.player.seekBy(details?.seekOffset || 10);
    });
    safeHandle('seekto', (details) => {
      if (typeof details?.seekTime === 'number') {
        this.player.seek(details.seekTime);
      }
    });
    if (this.onEnterPiP) {
      safeHandle('enterpictureinpicture', () => this.onEnterPiP());
    }
  }

  updateMetadata(track) {
    if (!this.supported || !track || typeof MediaMetadata === 'undefined') return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title || 'Unknown Title',
        artist: track.artist || 'Unknown Artist',
        album: track.album || 'Unknown Album',
        artwork: track.artworkUrl
          ? [{ src: track.artworkUrl, sizes: '512x512', type: 'image/png' }]
          : [],
      });
    } catch {
      /* ignore metadata errors */
    }
  }

  updatePlaybackState(isPlaying) {
    if (!this.supported) return;
    try {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      /* ignore */
    }
  }

  updatePositionState(position, duration) {
    if (!this.supported || typeof navigator.mediaSession.setPositionState !== 'function') return;
    if (!Number.isFinite(duration) || duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: 1,
        position: Math.max(0, Math.min(position || 0, duration)),
      });
    } catch {
      /* ignore */
    }
  }
}
