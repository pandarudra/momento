import { IslandView } from '../components/island-view.js';

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx, text, maxWidth) {
  const str = String(text || '');
  if (ctx.measureText(str).width <= maxWidth) return str;
  let out = str;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

export class FloatingIslandPiP {
  constructor({ player, state, bus }) {
    this.player = player;
    this.state = state;
    this.bus = bus;

    this.pipWindow = null;
    this.videoEl = null;
    this.canvasEl = null;
    this.ctx = null;
    this.canvasImg = null;
    this.canvasImgSrc = '';
    this.eqTimer = null;

    this.tauriIslandOpen = false;
    this.tauriUserDismissed = false;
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
        if (this.videoEl && document.pictureInPictureElement === this.videoEl) {
          this.syncVideoAnimationLoop();
          this.drawVideoFrame();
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
        } else if (payload.type === 'ready') {
          this.syncTauriIslandState();
        } else if (payload.type === 'closed') {
          this.tauriIslandOpen = false;
          this.tauriUserDismissed = true;
          this.state.setState({ isFloatingPipOpen: false });
        }
      });
    }

    // Automatically float the native Dynamic Island when switching away from Momento while playing
    window.addEventListener('blur', () => {
      if (this.state.get('isPlaying') && !this.tauriIslandOpen && !this.tauriUserDismissed) {
        this.open(false);
      }
    });

    window.addEventListener('focus', () => {
      this.tauriUserDismissed = false;
    });
  }

  isDocumentPiPSupported() {
    return typeof window !== 'undefined' && 'documentPictureInPicture' in window;
  }

  isVideoPiPSupported() {
    return (
      typeof document !== 'undefined' &&
      document.pictureInPictureEnabled &&
      typeof HTMLCanvasElement !== 'undefined' &&
      typeof HTMLCanvasElement.prototype.captureStream === 'function'
    );
  }

  isSupported() {
    return this.isTauri() || this.isDocumentPiPSupported() || this.isVideoPiPSupported();
  }

  isOpen() {
    if (this.isTauri()) return this.tauriIslandOpen;
    return (
      Boolean(this.pipWindow && !this.pipWindow.closed) ||
      Boolean(this.videoEl && document.pictureInPictureElement === this.videoEl)
    );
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
        await window.__TAURI__.core.invoke('show_island', { mode, reposition });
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
            message: 'Click the Float button inside Momento to pop out the Dynamic Island.',
          });
          return false;
        }
      }
    }

    if (this.isVideoPiPSupported()) {
      try {
        await this.openVideoPiP();
        return true;
      } catch {
        this.bus.emit('toast', {
          message: 'Floating Picture-in-Picture was blocked by the browser.',
        });
        return false;
      }
    }

    this.bus.emit('toast', {
      message: 'Picture-in-Picture is not supported in this browser.',
    });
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
      this.tauriUserDismissed = true;
      this.state.setState({ isFloatingPipOpen: false });
      return;
    }

    if (this.pipWindow && !this.pipWindow.closed) {
      this.pipWindow.close();
      this.pipWindow = null;
    }
    if (document.pictureInPictureElement) {
      try {
        await document.exitPictureInPicture();
      } catch {
        /* ignore */
      }
    }
    this.stopVideoAnimationLoop();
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

  async openVideoPiP() {
    if (!this.canvasEl) {
      this.canvasEl = document.createElement('canvas');
      this.canvasEl.width = 640;
      this.canvasEl.height = 240;
      this.ctx = this.canvasEl.getContext('2d');
    }
    if (!this.videoEl) {
      this.videoEl = document.createElement('video');
      this.videoEl.muted = true;
      this.videoEl.playsInline = true;
      this.videoEl.style.position = 'fixed';
      this.videoEl.style.width = '1px';
      this.videoEl.style.height = '1px';
      this.videoEl.style.opacity = '0';
      this.videoEl.style.pointerEvents = 'none';
      document.body.appendChild(this.videoEl);
      this.videoEl.srcObject = this.canvasEl.captureStream(10);
      this.videoEl.addEventListener('leavepictureinpicture', () => {
        this.stopVideoAnimationLoop();
        this.state.setState({ isFloatingPipOpen: false });
      });
    }

    this.drawVideoFrame();
    await this.videoEl.play();
    await this.videoEl.requestPictureInPicture();
    this.state.setState({ isFloatingPipOpen: true });
    this.syncVideoAnimationLoop();
  }

  syncVideoAnimationLoop() {
    this.stopVideoAnimationLoop();
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (
      this.state.get('isPlaying') &&
      !reduceMotion &&
      document.pictureInPictureElement === this.videoEl
    ) {
      this.eqTimer = setInterval(() => this.drawVideoFrame(), 220);
    }
  }

  stopVideoAnimationLoop() {
    if (this.eqTimer) {
      clearInterval(this.eqTimer);
      this.eqTimer = null;
    }
  }

  drawVideoFrame() {
    if (!this.ctx || !this.canvasEl) return;
    const ctx = this.ctx;
    const w = this.canvasEl.width;
    const h = this.canvasEl.height;
    const track = this.player.getCurrentTrack();
    const isPlaying = this.state.get('isPlaying');
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--island-accent') || '#ffffff';

    ctx.save();
    ctx.fillStyle = '#0c0c0f';
    ctx.fillRect(0, 0, w, h);

    if (track?.artworkUrl && this.canvasImgSrc !== track.artworkUrl) {
      this.canvasImgSrc = track.artworkUrl;
      this.canvasImg = new Image();
      this.canvasImg.onload = () => this.drawVideoFrame();
      this.canvasImg.src = track.artworkUrl;
    }

    const hasArt = this.canvasImg && this.canvasImg.complete && this.canvasImg.naturalWidth > 0;

    if (hasArt) {
      ctx.save();
      ctx.filter = 'blur(34px) saturate(1.25) brightness(0.42)';
      ctx.drawImage(this.canvasImg, -40, -180, w + 80, w + 80);
      ctx.restore();
    }

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(10, 10, 12, 0.35)');
    grad.addColorStop(0.55, 'rgba(10, 10, 12, 0.58)');
    grad.addColorStop(1, 'rgba(10, 10, 12, 0.94)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const artX = 28;
    const artY = 26;
    const artSize = 132;
    ctx.save();
    drawRoundedRect(ctx, artX, artY, artSize, artSize, 16);
    ctx.clip();
    if (hasArt) {
      ctx.drawImage(this.canvasImg, artX, artY, artSize, artSize);
    } else {
      ctx.fillStyle = '#1d1d24';
      ctx.fillRect(artX, artY, artSize, artSize);
    }
    ctx.restore();

    ctx.save();
    drawRoundedRect(ctx, artX, artY, artSize, artSize, 16);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    const textX = artX + artSize + 24;
    const maxTextW = w - textX - 28;

    ctx.fillStyle = accent;
    ctx.font = '600 12px Archivo, sans-serif';
    ctx.fillText('Now playing', textX, 50);

    const eqX = w - 46;
    const t = Date.now() / 160;
    for (let i = 0; i < 4; i += 1) {
      const barH = isPlaying ? 5 + Math.abs(Math.sin(t + i * 0.9)) * 12 : 4;
      ctx.fillStyle = accent;
      ctx.fillRect(eqX + i * 5, 52 - barH, 3, barH);
    }

    ctx.fillStyle = '#f4f4f1';
    ctx.font = '700 28px Archivo, sans-serif';
    ctx.fillText(fitText(ctx, track?.title || 'Momento', maxTextW), textX, 92);

    ctx.fillStyle = '#b8b8c2';
    ctx.font = '500 17px Archivo, sans-serif';
    const sub = track ? `${track.artist}, ${track.album}` : 'Pick a song to start';
    ctx.fillText(fitText(ctx, sub, maxTextW), textX, 124);

    ctx.restore();
  }
}
