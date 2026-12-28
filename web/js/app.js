import { ISLAND_MODES, STORAGE_KEYS } from './config.js';
import { AudioEngine } from './core/audio-engine.js';
import { EventBus } from './core/event-bus.js';
import { PlayerController } from './core/player-controller.js';
import { StateManager } from './core/state-manager.js';
import { ContextMenu } from './components/context-menu.js';
import { DynamicIslandPlayer } from './components/mini-player.js';
import { ModalDialog } from './components/modal.js';
import { NowPlayingView } from './components/now-playing.js';
import { PlayerBar } from './components/player-bar.js';
import { QueueDrawer } from './components/queue-drawer.js';
import { SearchOverlay } from './components/search-overlay.js';
import { renderMobileNav, renderSidebar } from './components/sidebar.js';
import { ToastManager } from './components/toast.js';
import { renderAlbumDetailPage, renderAlbumsPage } from './pages/albums.js';
import { renderArtistDetailPage, renderArtistsPage } from './pages/artists.js';
import { renderHomePage } from './pages/home.js';
import { renderLibraryPage } from './pages/library.js';
import { renderPlaylistDetailPage, renderPlaylistsPage } from './pages/playlists.js';
import { coverColor } from './services/cover-color.js';
import { MediaSessionService } from './services/media-session.js';
import { FloatingIslandPiP } from './services/floating-island-pip.js';
import { MusicLibrary } from './services/music-library.js';
import { storageService } from './services/storage-service.js';
import { THEMES, resolveFinish, resolveTheme } from './themes.js';
import { icon } from './utils/icons.js';
import { registerKeyboardShortcuts } from './utils/keyboard-shortcuts.js';

class MomentoApp {
  constructor() {
    this.root = document.getElementById('app');
    this.bus = new EventBus();

    const theme = resolveTheme(storageService.getString(STORAGE_KEYS.THEME, ''));

    this.state = new StateManager({
      theme,
      route: 'home',
      routeParam: '',
      tracks: [],
      favorites: [],
      playlists: [],
      recentlyPlayed: [],
      playCounts: {},
      queue: [],
      originalQueue: [],
      queueIndex: 0,
      currentTrackId: '',
      currentTime: 0,
      duration: 0,
      isPlaying: false,
      volume: 0.85,
      muted: false,
      shuffle: false,
      repeat: 'off',
      isLoadingLibrary: true,
      librarySource: 'storage/',
      libraryError: '',
      libraryFilter: '',
      sortBy: 'title',
      sortDir: 'asc',
      viewMode: storageService.getString(STORAGE_KEYS.VIEW_MODE, 'list'),
      isSidebarCollapsed: storageService.get(STORAGE_KEYS.SIDEBAR_COLLAPSED, false),
      isPlayerMinimized: storageService.get(STORAGE_KEYS.PLAYER_MINIMIZED, false),
      islandMode: storageService.getString(STORAGE_KEYS.ISLAND_MODE, ISLAND_MODES.COMPACT),
      islandStyle: resolveFinish(storageService.getString(STORAGE_KEYS.ISLAND_STYLE, '')),
      isQueueOpen: false,
      isNowPlayingOpen: false,
      isFloatingPipOpen: false,
    });

    this.engine = new AudioEngine();
    this.library = new MusicLibrary(this.state, this.bus);
    this.player = new PlayerController(this.engine, this.state, this.library, this.bus);
    this.floatingPiP = new FloatingIslandPiP({
      player: this.player,
      state: this.state,
      bus: this.bus,
    });
    this.mediaSession = new MediaSessionService(
      this.player,
      this.state,
      this.bus,
      () => this.floatingPiP.open()
    );
    this.toast = new ToastManager(this.bus);
    this.modal = new ModalDialog();

    this.queueDrawer = new QueueDrawer({
      player: this.player,
      library: this.library,
      state: this.state,
    });

    this.nowPlaying = new NowPlayingView({
      player: this.player,
      library: this.library,
      state: this.state,
      bus: this.bus,
      onToggleQueue: () => this.queueDrawer.toggle(),
    });

    this.miniPlayer = new DynamicIslandPlayer({
      player: this.player,
      state: this.state,
      bus: this.bus,
      onRestoreBar: () => this.setPlayerMinimized(false),
      onOpenNowPlaying: () => this.nowPlaying.open(),
      onFloatWindow: () => this.floatingPiP.toggle(),
    });

    this.searchOverlay = new SearchOverlay({
      library: this.library,
      player: this.player,
      state: this.state,
      onNavigate: (route, param) => this.navigate(route, param),
    });

    this.contextMenu = new ContextMenu({
      library: this.library,
      player: this.player,
      state: this.state,
      onNavigate: (route, param) => this.navigate(route, param),
      onNewPlaylistWithTrack: (trackId) => this.handleCreatePlaylist([trackId]),
    });

    this.playerBar = new PlayerBar({
      player: this.player,
      library: this.library,
      state: this.state,
      bus: this.bus,
      onOpenNowPlaying: () => this.nowPlaying.open(),
      onToggleQueue: () => this.queueDrawer.toggle(),
      onMinimizeToIsland: () => this.setPlayerMinimized(true),
      onFloatWindow: () => this.floatingPiP.toggle(),
    });

    this.applyTheme(theme);
    this.mountShell();
    this.bindInteractions();
    this.init();
  }

  async init() {
    await this.library.init();
    this.player.restoreSessionTrack();
    this.renderWorkspace();
  }

  mountShell() {
    this.root.innerHTML = `
      <div id="sidebar-mount" style="display:contents;"></div>
      <main id="main-content" class="main-region">
        <header class="topbar">
          <div class="topbar__left">
            <button type="button" class="search-trigger" data-action="open-search" aria-label="Search library (Ctrl+K)">
              ${icon('search')}
              <span class="search-trigger__text">Search your music</span>
              <span class="kbd">${/Mac|iP/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</span>
            </button>
          </div>
          <div class="topbar__right">
            <button type="button" class="btn btn--secondary" data-action="add-music">
              ${icon('plus')} <span>Add music</span>
            </button>
            <button type="button" class="icon-btn" data-action="appearance" title="Appearance" aria-label="Appearance">
              ${icon('palette')}
            </button>
            <button type="button" class="icon-btn" data-action="show-shortcuts" title="Keyboard shortcuts" aria-label="Keyboard shortcuts">
              <span style="font-weight:650;">?</span>
            </button>
          </div>
        </header>
        <div class="main-scroll" id="main-scroll"></div>
      </main>
      <div id="mobile-nav-mount" style="display:contents;"></div>
    `;

    this.sidebarMount = document.getElementById('sidebar-mount');
    this.mobileNavMount = document.getElementById('mobile-nav-mount');
    this.mainScroll = document.getElementById('main-scroll');

    this.playerBar.mount(this.root);
    this.syncShellClasses();
    this.renderChrome();
    this.renderWorkspace();

    this.state.subscribe(
      [
        'route',
        'routeParam',
        'tracks',
        'favorites',
        'playlists',
        'recentlyPlayed',
        'playCounts',
        'isLoadingLibrary',
        'libraryError',
        'sortBy',
        'sortDir',
        'viewMode',
        'theme',
      ],
      (_, changed) => {
        const navDirty = changed.some((k) =>
          k === 'route' || k === 'tracks' || k === 'favorites' || k === 'playlists' || k === 'theme'
        );
        if (navDirty) {
          this.renderChrome();
        }
        const themeOnly = changed.length === 1 && changed[0] === 'theme';
        if (!themeOnly) {
          this.renderWorkspace();
        }
      }
    );

    this.state.subscribe(['currentTrackId', 'isPlaying'], (_, changed) => {
      if (this.state.get('route') === 'home' && changed.includes('currentTrackId')) {
        this.renderWorkspace();
      } else {
        this.syncPlaybackInDom();
      }
    });

    this.state.subscribe(['currentTrackId', 'tracks'], () => this.syncCoverColor());

    this.state.subscribe(['isSidebarCollapsed', 'isPlayerMinimized'], () => {
      this.syncShellClasses();
    });
  }

  syncPlaybackInDom() {
    if (!this.mainScroll) return;
    const currentId = this.state.get('currentTrackId');
    const isPlaying = Boolean(this.state.get('isPlaying'));

    this.mainScroll.querySelectorAll('.song-row').forEach((row) => {
      const isCurrent = row.dataset.trackId === currentId;
      row.classList.toggle('is-playing', isCurrent);
      const eq = row.querySelector('.song-row__eq');
      if (eq) eq.classList.toggle('is-playing', isCurrent && isPlaying);
      const playEl = row.querySelector('.song-row__play-icon');
      if (playEl) playEl.innerHTML = isCurrent && isPlaying ? icon('pause') : icon('play');
    });

    const stage = this.mainScroll.querySelector('.stage');
    if (stage) {
      const on = isPlaying && stage.dataset.trackId === currentId;
      stage.querySelector('.sleeve').classList.toggle('is-playing', on);
      stage.querySelector('.pp').classList.toggle('is-playing', on);
      stage.querySelector('[data-stage-label]').textContent = on ? 'Pause' : 'Play';
    }
  }

  syncShellClasses() {
    this.root.classList.toggle('is-sidebar-collapsed', Boolean(this.state.get('isSidebarCollapsed')));
    this.root.classList.toggle('is-player-minimized', Boolean(this.state.get('isPlayerMinimized')));
  }

  applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    storageService.setString(STORAGE_KEYS.THEME, theme);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', THEMES.find((t) => t.id === theme).bar);
  }

  /** Switches theme, spreading the new colours out from where the person clicked. */
  setTheme(theme, origin) {
    const apply = () => {
      this.applyTheme(theme);
      this.state.setState({ theme });
    };
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      apply();
      return;
    }
    const { x, y } = origin;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(apply).ready.then(
      () =>
        document.documentElement.animate(
          { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
          { duration: 520, easing: 'cubic-bezier(0.3, 0, 0.2, 1)', pseudoElement: '::view-transition-new(root)' }
        ),
      () => {} // skipped because another switch started
    );
  }

  setIslandFinish(finish) {
    this.state.setState({ islandStyle: finish });
    storageService.setString(STORAGE_KEYS.ISLAND_STYLE, finish);
  }

  /** Feeds the Cover theme. Runs for every theme so switching to Cover is instant. */
  async syncCoverColor() {
    const url = this.player.getCurrentTrack()?.artworkUrl || '';
    if (url === this.coverUrl) return;
    this.coverUrl = url;
    const color = await coverColor(url);
    if (url !== this.coverUrl) return;
    document.documentElement.style.setProperty('--art-h', color.hue);
    document.documentElement.style.setProperty('--art-c', color.chroma);
    this.state.setState({ coverColor: color });
  }

  setPlayerMinimized(minimized) {
    this.state.setState({
      isPlayerMinimized: Boolean(minimized),
      islandMode: minimized ? ISLAND_MODES.COMPACT : this.state.get('islandMode'),
    });
    storageService.set(STORAGE_KEYS.PLAYER_MINIMIZED, Boolean(minimized));
  }

  navigate(route, routeParam = '') {
    this.state.setState({ route, routeParam });
    if (this.mainScroll) this.mainScroll.scrollTop = 0;
  }

  renderChrome() {
    const st = this.state.getState();
    if (this.sidebarMount) {
      this.sidebarMount.innerHTML = renderSidebar(st);
    }
    if (this.mobileNavMount) {
      this.mobileNavMount.innerHTML = renderMobileNav(st);
    }
  }

  renderWorkspace() {
    if (!this.mainScroll) return;

    // Preserve active filter input focus & cursor when re-rendering library
    const activeEl = document.activeElement;
    const wasFiltering = activeEl && activeEl.matches('[data-library-filter]');
    const selStart = wasFiltering ? activeEl.selectionStart : null;
    const selEnd = wasFiltering ? activeEl.selectionEnd : null;

    const st = this.state.getState();
    const { route, routeParam } = st;
    let html = '';

    if (route === 'home') {
      html = renderHomePage({ state: st, library: this.library, player: this.player });
    } else if (route === 'library') {
      html = renderLibraryPage({
        state: st,
        tracks: st.tracks,
        title: 'Library',
        subtitle: `${st.tracks.length} song${st.tracks.length === 1 ? '' : 's'}`,
        emptyMessage: 'No tracks match your filter.',
      });
    } else if (route === 'recent') {
      const recent = this.library.getRecentlyPlayedTracks();
      html = renderLibraryPage({
        state: st,
        tracks: recent,
        title: 'Recently played',
        subtitle: `${recent.length} song${recent.length === 1 ? '' : 's'}`,
        emptyMessage: 'Songs you play will appear here.',
      });
    } else if (route === 'favorites') {
      const favs = this.library.getFavoriteTracks();
      html = renderLibraryPage({
        state: st,
        tracks: favs,
        title: 'Favorites',
        subtitle: `${favs.length} song${favs.length === 1 ? '' : 's'}`,
        emptyMessage: 'Tap the heart on any song to save it to Favorites.',
      });
    } else if (route === 'albums') {
      html = renderAlbumsPage({ state: st, library: this.library });
    } else if (route === 'album') {
      html = renderAlbumDetailPage({ state: st, library: this.library, albumId: routeParam });
    } else if (route === 'artists') {
      html = renderArtistsPage({ library: this.library });
    } else if (route === 'artist') {
      html = renderArtistDetailPage({ state: st, library: this.library, artistId: routeParam });
    } else if (route === 'playlists') {
      html = renderPlaylistsPage({ state: st, library: this.library });
    } else if (route === 'playlist') {
      html = renderPlaylistDetailPage({ state: st, library: this.library, playlistId: routeParam });
    } else {
      html = renderHomePage({ state: st, library: this.library, player: this.player });
    }

    this.mainScroll.innerHTML = html;

    if (wasFiltering) {
      const nextInput = this.mainScroll.querySelector('[data-library-filter]');
      if (nextInput) {
        nextInput.focus();
        if (selStart !== null && selEnd !== null) {
          nextInput.setSelectionRange(selStart, selEnd);
        }
      }
    }
  }

  async handleCreatePlaylist(initialTrackIds = []) {
    const name = await this.modal.prompt({
      title: 'New playlist',
      label: 'Name',
      placeholder: 'Late Night Rotation',
      confirmText: 'Create',
    });
    if (!name) return;
    const pl = this.library.createPlaylist(name, initialTrackIds);
    if (pl && initialTrackIds.length === 0) {
      this.navigate('playlist', pl.id);
    }
  }

  async handleRenamePlaylist(playlistId) {
    const pl = (this.state.get('playlists') || []).find((p) => p.id === playlistId);
    if (!pl) return;
    const name = await this.modal.prompt({
      title: 'Rename playlist',
      label: 'New name',
      initialValue: pl.name,
      confirmText: 'Save',
    });
    if (name) this.library.renamePlaylist(playlistId, name);
  }

  bindInteractions() {
    registerKeyboardShortcuts({
      player: this.player,
      library: this.library,
      searchOverlay: this.searchOverlay,
      nowPlaying: this.nowPlaying,
      queueDrawer: this.queueDrawer,
      contextMenu: this.contextMenu,
      state: this.state,
    });

    // File & folder inputs
    const filesInput = document.getElementById('audio-files-picker');
    filesInput?.addEventListener('change', (e) => {
      if (e.target.files?.length > 0) {
        this.library.loadFromFileList(e.target.files, 'Added Files', { append: true });
      }
      e.target.value = '';
    });

    const fallbackInput = document.getElementById('folder-picker-fallback');
    fallbackInput?.addEventListener('change', (e) => {
      if (e.target.files?.length > 0) {
        this.library.loadFromFileList(e.target.files, 'Local Folder', { append: true });
      }
      e.target.value = '';
    });

    // Drag & drop audio files anywhere
    document.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    document.addEventListener('drop', (e) => {
      e.preventDefault();
      if (e.dataTransfer?.files?.length > 0) {
        this.library.loadFromFileList(e.dataTransfer.files, 'Dropped Files', { append: true });
      }
    });

    // Delegated click handler inside #app
    this.root.addEventListener('click', (e) => {
      const routeBtn = e.target.closest('[data-route]');
      if (routeBtn) {
        this.navigate(routeBtn.dataset.route);
        return;
      }

      const openArtistBtn = e.target.closest('[data-open-artist]');
      if (openArtistBtn) {
        this.navigate('artist', openArtistBtn.dataset.openArtist);
        return;
      }

      const actionBtn = e.target.closest('[data-action]');
      if (actionBtn) {
        const act = actionBtn.dataset.action;
        if (act === 'toggle-sidebar') {
          const next = !this.state.get('isSidebarCollapsed');
          this.state.setState({ isSidebarCollapsed: next });
          storageService.set(STORAGE_KEYS.SIDEBAR_COLLAPSED, next);
        } else if (act === 'appearance') {
          this.modal.showAppearance({
            theme: this.state.get('theme'),
            finish: this.state.get('islandStyle'),
            onTheme: (id, origin) => this.setTheme(id, origin),
            onFinish: (id) => this.setIslandFinish(id),
          });
        } else if (act === 'open-search') {
          this.searchOverlay.open();
        } else if (act === 'add-music') {
          this.modal.showAddMusic({
            onSelectFiles: () => this.library.openAudioFiles(),
            onSelectFolder: () => this.library.openLocalDirectory(),
          });
        } else if (act === 'open-folder') {
          this.library.openLocalDirectory();
        } else if (act === 'show-shortcuts') {
          this.modal.showShortcuts();
        } else if (act === 'shuffle-all') {
          const ids = (this.state.get('tracks') || []).map((t) => t.id);
          this.player.playCollection(ids, true);
        } else if (act === 'create-playlist') {
          this.handleCreatePlaylist([]);
        } else if (act === 'toggle-sort-dir') {
          const nextDir = this.state.get('sortDir') === 'asc' ? 'desc' : 'asc';
          this.state.setState({ sortDir: nextDir });
        } else if (act === 'toggle-favorite') {
          e.stopPropagation();
          this.library.toggleFavorite(actionBtn.dataset.trackId);
        } else if (act === 'open-context') {
          e.stopPropagation();
          const rect = actionBtn.getBoundingClientRect();
          this.contextMenu.open({
            x: rect.left - 160,
            y: rect.bottom + 6,
            trackId: actionBtn.dataset.trackId,
            playlistId: actionBtn.dataset.playlistId || '',
            trackIndex: Number(actionBtn.dataset.trackIndex ?? -1),
          });
        } else if (act === 'pl-move-up') {
          e.stopPropagation();
          const idx = Number(actionBtn.dataset.index);
          this.library.moveTrackInPlaylist(actionBtn.dataset.playlistId, idx, idx - 1);
        } else if (act === 'pl-move-down') {
          e.stopPropagation();
          const idx = Number(actionBtn.dataset.index);
          this.library.moveTrackInPlaylist(actionBtn.dataset.playlistId, idx, idx + 1);
        }
        return;
      }

      const playTrackBtn = e.target.closest('[data-play-track]');
      if (playTrackBtn) {
        const tid = playTrackBtn.dataset.playTrack;
        if (tid === this.state.get('currentTrackId')) {
          this.player.togglePlay();
        } else {
          this.player.playTrack(tid);
        }
        return;
      }

      const playColBtn = e.target.closest('[data-play-collection]');
      if (playColBtn) {
        const ids = JSON.parse(playColBtn.dataset.playCollection || '[]');
        this.player.playCollection(ids, false);
        return;
      }

      const shuffleColBtn = e.target.closest('[data-shuffle-collection]');
      if (shuffleColBtn) {
        const ids = JSON.parse(shuffleColBtn.dataset.shuffleCollection || '[]');
        this.player.playCollection(ids, true);
        return;
      }

      const renamePlBtn = e.target.closest('[data-rename-playlist]');
      if (renamePlBtn) {
        this.handleRenamePlaylist(renamePlBtn.dataset.renamePlaylist);
        return;
      }

      const deletePlBtn = e.target.closest('[data-delete-playlist]');
      if (deletePlBtn) {
        this.library.deletePlaylist(deletePlBtn.dataset.deletePlaylist);
        this.navigate('playlists');
        return;
      }

      const addPlBtn = e.target.closest('[data-add-to-pl]');
      if (addPlBtn) {
        this.library.addTrackToPlaylist(addPlBtn.dataset.addToPl, addPlBtn.dataset.trackId);
        return;
      }

      const viewModeBtn = e.target.closest('[data-view-mode]');
      if (viewModeBtn) {
        const mode = viewModeBtn.dataset.viewMode;
        storageService.setString(STORAGE_KEYS.VIEW_MODE, mode);
        this.state.setState({ viewMode: mode });
        return;
      }

      const cardPlay = e.target.closest('[data-card-play]');
      if (cardPlay) {
        e.stopPropagation();
        const kind = cardPlay.dataset.cardPlay;
        const id = cardPlay.dataset.cardId;
        this.playCardTarget(kind, id);
        return;
      }

      const card = e.target.closest('[data-card-kind]');
      if (card) {
        const kind = card.dataset.cardKind;
        const id = card.dataset.cardId;
        if (kind === 'track') this.player.playTrack(id);
        else if (kind === 'album') this.navigate('album', id);
        else if (kind === 'artist') this.navigate('artist', id);
        else if (kind === 'playlist') this.navigate('playlist', id);
        return;
      }

      const row = e.target.closest('.song-row');
      if (row) {
        const trackId = row.dataset.trackId;
        if (trackId === this.state.get('currentTrackId')) {
          this.player.togglePlay();
          return;
        }
        let ctxIds = null;
        try {
          ctxIds = JSON.parse(row.dataset.contextTracks || 'null');
        } catch {
          ctxIds = null;
        }
        this.player.playTrack(trackId, ctxIds);
      }
    });

    // Right-click context menu on song rows
    this.root.addEventListener('contextmenu', (e) => {
      const row = e.target.closest('.song-row');
      if (!row) return;
      e.preventDefault();
      this.contextMenu.open({
        x: e.clientX,
        y: e.clientY,
        trackId: row.dataset.trackId,
        playlistId: row.dataset.playlistId || '',
        trackIndex: Number(row.dataset.trackIndex ?? -1),
      });
    });

    // Keyboard activation on cards/rows
    this.root.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const row = e.target.closest('.song-row');
      if (row && e.target === row) {
        row.click();
        return;
      }
      const card = e.target.closest('.media-card');
      if (card && e.target === card) {
        card.click();
      }
    });

    // Library filter and sort inputs
    this.root.addEventListener('input', (e) => {
      if (e.target.matches('[data-library-filter]')) {
        this.state.setState({ libraryFilter: e.target.value });
        this.renderWorkspace();
      }
    });

    this.root.addEventListener('change', (e) => {
      if (e.target.matches('[data-library-sort]')) {
        this.state.setState({ sortBy: e.target.value });
      }
    });
  }

  playCardTarget(kind, id) {
    if (kind === 'track') {
      this.player.playTrack(id);
    } else if (kind === 'album') {
      const album = this.library.getAlbums().find((a) => a.id === id);
      if (album) this.player.playCollection(album.tracks.map((t) => t.id));
    } else if (kind === 'artist') {
      const artist = this.library.getArtists().find((a) => a.id === id);
      if (artist) this.player.playCollection(artist.tracks.map((t) => t.id));
    } else if (kind === 'playlist') {
      const pl = (this.state.get('playlists') || []).find((p) => p.id === id);
      if (pl) {
        const tracks = this.library.getPlaylistTracks(pl);
        this.player.playCollection(tracks.map((t) => t.id));
      }
    }
  }
}

new MomentoApp();
