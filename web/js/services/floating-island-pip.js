import { STORAGE_KEYS } from '../config.js';
import { storageService } from './storage-service.js';
import { IslandView } from '../components/island-view.js';

export class FloatingIslandPiP {
  constructor({ player, state, bus }) {
    this.player = player;
    this.state = state;
    this.bus = bus;

    this.pipWindow = null;

    this.tauriIslandOpen = false;
    this.tauriUserDismissed = false;
    this.openedByItself = false;
    this.windowClosed = false;
    this.artworkDataCache = new Map();
    this.lastTimeSync = 0;

    if (this.isTauri()) {
      this.setupTauriBridge();
    }

    this.state.subscribe(
      ['currentTrackId', 'isPlaying', 'tracks', 'shuffle', 'repeat', 'islandMode', 'islandStyle', 'theme', 'coverColor'],
      () => {
        if (this.isTauri() && this.tauriIslandOpen) {
          this.syncTauriIslandState();
        }
        if (this.pipWindow && !this.pipWindow.closed) {
          this.renderDocumentPiP();
        }
      }
    );

    this.bus.on('player:time', ({ currentTime, duration }) => {
      this.pipView?.setTime(currentTime, duration);
      if (this.isTauri() && this.tauriIslandOpen) {
        const now = Date.now();
        if (now - this.lastTimeSync >= 450) {
          this.lastTimeSync = now;
          this.syncTauriIslandState(currentTime, duration);
        }
      }
    });
  }

  isTauri() {
    return typeof window !== 'undefined' && Boolean(window.__TAURI__?.core?.invoke);
  }

  async resolveArtworkDataUrl(artworkUrl) {
    if (!artworkUrl) return '';
    if (artworkUrl.startsWith('data:')) return artworkUrl;
    if (this.artworkDataCache.has(artworkUrl)) {
      return this.artworkDataCache.get(artworkUrl);
    }

    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = artworkUrl;
      });
      const c = document.createElement('canvas');
      c.width = 160;
      c.height = 160;
      const cx = c.getContext('2d');
      cx.drawImage(img, 0, 0, 160, 160);
      const dataUrl = c.toDataURL('image/jpeg', 0.82);
      this.artworkDataCache.set(artworkUrl, dataUrl);
      return dataUrl;
    } catch {
      return '';
    }
  }

  async syncTauriIslandState(overrideTime = null, overrideDuration = null) {
    if (!this.isTauri()) return;
    const track = this.player.getCurrentTrack();
    const artworkDataUrl = track?.artworkUrl
      ? await this.resolveArtworkDataUrl(track.artworkUrl)
      : '';

    const payload = {
      mode: this.state.get('islandMode') || 'compact',
      finish: this.state.get('islandStyle') || 'theme',
      theme: this.state.get('theme'),
      artHue: this.state.get('coverColor')?.hue,
      artChroma: this.state.get('coverColor')?.chroma,
      title: track?.title || 'Nothing playing',
      artist: track?.artist || 'Pick a song to start',
      artworkDataUrl,
      isPlaying: Boolean(this.state.get('isPlaying')),
      shuffle: Boolean(this.state.get('shuffle')),
      repeat: this.state.get('repeat') || 'off',
      currentTime: overrideTime ?? (this.state.get('currentTime') || 0),
      duration: overrideDuration ?? (this.state.get('duration') || track?.duration || 0),
      windowClosed: this.windowClosed,
    };

    try {
      await window.__TAURI__.core.invoke('sync_island_state', { payload });
    } catch {
      /* ignore */
    }
  }

  setupTauriBridge() {
    const tauri = window.__TAURI__;
    if (tauri?.event?.listen) {
      tauri.event.listen('momento://island-action', ({ payload }) => {
        if (!payload) return;
        if (payload.type === 'play') this.player.togglePlay();
        else if (payload.type === 'next') this.player.next(false);
        else if (payload.type === 'prev') this.player.previous();
        else if (payload.type === 'shuffle') this.player.toggleShuffle();
        else if (payload.type === 'repeat') this.player.cycleRepeat();
        else if (payload.type === 'seek' && typeof payload.seconds === 'number') {
          this.player.seek(payload.seconds);
        } else if (payload.type === 'setMode' && payload.mode) {
          this.state.setState({ islandMode: payload.mode });
          storageService.setString(STORAGE_KEYS.ISLAND_MODE, payload.mode);
        } else if (payload.type === 'ready') {
          this.syncTauriIslandState();
        } else if (payload.type === 'closed') {
          if (this.windowClosed) tauri.core.invoke('quit'); // nothing would be left on screen
          this.tauriIslandOpen = false;
          this.openedByItself = false;
          this.tauriUserDismissed = true;
          this.state.setState({ isFloatingPipOpen: false });
        }
      });

      // Rust keeps the window until the island is up, then hides it. The music never stops.
      tauri.event.listen('momento://window-closing', async () => {
        const wasOpen = this.tauriIslandOpen;
        this.windowClosed = true;
        if (!(await this.open(false))) return tauri.core.invoke('quit');
        this.openedByItself = !wasOpen;
        await tauri.core.invoke('hide_main');
      });
      this.state.subscribe(['currentTrackId', 'islandStays'], () => {
        const { currentTrackId, islandStays } = this.state.getState();
        tauri.core.invoke('set_stays', { on: Boolean(currentTrackId && islandStays) });
      });
    }

    // Step out over other apps while a song plays, and step back in when the window returns.
    window.addEventListener('blur', async () => {
      const { isPlaying, autoIsland, isPicking } = this.state.getState();
      if (isPlaying && autoIsland && !isPicking && !this.tauriIslandOpen && !this.tauriUserDismissed) {
        this.openedByItself = true;
        await this.open(false);
        if (document.hasFocus()) this.close(); // came back while it was opening
      }
    });

    const stepBackIn = async () => {
      this.windowClosed = false;
      if (this.openedByItself) await this.close();
      else if (this.tauriIslandOpen) this.syncTauriIslandState();
      this.tauriUserDismissed = false;
    };
    window.addEventListener('focus', stepBackIn);
    tauri?.event?.listen('momento://window-opened', stepBackIn); // it can open without getting focus
  }

  isDocumentPiPSupported() {
    return typeof window !== 'undefined' && 'documentPictureInPicture' in window;
  }

  isSupported() {
    return this.isTauri() || this.isDocumentPiPSupported();
  }

  isOpen() {
    if (this.isTauri()) return this.tauriIslandOpen;
    return Boolean(this.pipWindow && !this.pipWindow.closed);
  }

  async toggle() {
    if (this.isOpen()) {
      await this.close();
      return false;
    }
    this.tauriUserDismissed = false;
    return this.open(true);
  }

  async open(reposition = true) {
    if (this.isTauri()) {
      try {
        const mode = this.state.get('islandMode') || 'compact';
        await window.__TAURI__.core.invoke('show_island', { mode, reposition, dpr: devicePixelRatio });
        this.tauriIslandOpen = true;
        this.state.setState({ isFloatingPipOpen: true });
        await this.syncTauriIslandState();
        return true;
      } catch {
        return false;
      }
    }

    if (this.isOpen()) return true;

    if (this.isDocumentPiPSupported()) {
      try {
        const win = await window.documentPictureInPicture.requestWindow({
          width: 392,
          height: 228,
        });
        this.pipWindow = win;
        this.state.setState({ isFloatingPipOpen: true });

        for (const href of ['css/themes.css', 'css/playback.css']) {
          const link = win.document.createElement('link');
          link.rel = 'stylesheet';
          link.href = new URL(href, document.baseURI).href;
          win.document.head.append(link);
        }
        win.document.title = 'Momento';
        win.document.body.style.margin = '0';
        this.pipView = new IslandView(win.document.body, {
          fill: true,
          onAction: (type, detail) => this.handlePipAction(type, detail),
          extras: [{ id: 'open', label: 'Back to Momento' }],
        });

        win.addEventListener('pagehide', () => {
          this.pipWindow = null;
          this.pipView = null;
          this.state.setState({ isFloatingPipOpen: false });
        });

        this.renderDocumentPiP();
        return true;
      } catch (err) {
        if (err?.name === 'NotAllowedError') {
          this.bus.emit('toast', {
            message: 'The browser needs a click first. Open the island and choose Pop out.',
          });
          return false;
        }
      }
    }

    return false;
  }

  async close() {
    if (this.isTauri()) {
      try {
        await window.__TAURI__.core.invoke('hide_island');
      } catch {
        /* ignore */
      }
      this.tauriIslandOpen = false;
      this.openedByItself = false;
      this.tauriUserDismissed = true;
      this.state.setState({ isFloatingPipOpen: false });
      return;
    }

    if (this.pipWindow && !this.pipWindow.closed) {
      this.pipWindow.close();
      this.pipWindow = null;
    }
    this.state.setState({ isFloatingPipOpen: false });
  }

  handlePipAction(type, detail) {
    if (type === 'play') this.player.togglePlay();
    else if (type === 'next') this.player.next(false);
    else if (type === 'prev') this.player.previous();
    else if (type === 'shuffle') this.player.toggleShuffle();
    else if (type === 'repeat') this.player.cycleRepeat();
    else if (type === 'seek') this.player.seek(detail);
    else if (type === 'open') {
      window.focus();
      this.close();
    }
  }

  renderDocumentPiP() {
    if (!this.pipView) return;
    const track = this.player.getCurrentTrack();
    const root = this.pipWindow.document.documentElement;
    root.dataset.theme = this.state.get('theme');
    root.style.cssText = document.documentElement.style.cssText;
    this.pipView.update({
      finish: this.state.get('islandStyle'),
      title: track?.title || 'Nothing playing',
      artist: track?.artist || 'Pick a song to start',
      art: track?.artworkUrl || '',
      isPlaying: this.state.get('isPlaying'),
      shuffle: this.state.get('shuffle'),
      repeat: this.state.get('repeat'),
      currentTime: this.state.get('currentTime') || 0,
      duration: this.state.get('duration') || track?.duration || 0,
    });
  }
}
