import { ISLAND_MODES, STORAGE_KEYS } from './config.js';
import { AudioEngine } from './core/audio-engine.js';
import { EventBus } from './core/event-bus.js';
import { PlayerController } from './core/player-controller.js';
import { StateManager } from './core/state-manager.js';
import { ContextMenu } from './components/context-menu.js';
import { EqualizerPanel } from './components/equalizer-panel.js';
import { DynamicIslandPlayer } from './components/mini-player.js';
import { ModalDialog } from './components/modal.js';
import { NowPlayingView } from './components/now-playing.js';
import { mountWindowBar } from './components/window-bar.js';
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
import { renderSettingsPage } from './pages/settings.js';
import { coverColor } from './services/cover-color.js';
import { MediaSessionService } from './services/media-session.js';
import { FloatingIslandPiP } from './services/floating-island-pip.js';
import { MusicLibrary } from './services/music-library.js';
import { storageService } from './services/storage-service.js';
import { checkKey, parseYouTubeLink } from './services/youtube.js';
import { THEMES, resolveFinish, resolveTheme } from './themes.js';
import { debounce } from './utils/debounce.js';
import { icon } from './utils/icons.js';
import { registerKeyboardShortcuts } from './utils/keyboard-shortcuts.js';

/** Changes that only some pages show. Any other change redraws whichever page is open. */
const SHOWN_ON = {
  playCounts: ['home', 'settings'],
  recentlyPlayed: ['home', 'recent', 'artist', 'settings'],
  playlists: ['home', 'playlists', 'playlist'],
  favorites: ['favorites'],
  folders: ['settings'],
  isCheckingLibrary: ['settings'],
  version: ['settings'],
  showVideo: ['settings'],
  youtubeKey: ['settings'],
  theme: [],
};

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
      folders: [],
      databasePath: '',
      isCheckingLibrary: false,
      isPicking: false,
      version: '',
      libraryError: '',
      libraryFilter: '',
      listPage: 1,
      sortBy: storageService.getString(STORAGE_KEYS.SORT_BY, 'title'),
      sortDir: storageService.getString(STORAGE_KEYS.SORT_DIR, 'asc'),
      viewMode: storageService.getString(STORAGE_KEYS.VIEW_MODE, 'list'),
      isSidebarCollapsed: storageService.get(STORAGE_KEYS.SIDEBAR_COLLAPSED, false),
      isPlayerMinimized: storageService.get(STORAGE_KEYS.PLAYER_MINIMIZED, false),
      islandMode: storageService.getString(STORAGE_KEYS.ISLAND_MODE, ISLAND_MODES.COMPACT),
      islandStyle: resolveFinish(storageService.getString(STORAGE_KEYS.ISLAND_STYLE, '')),
      autoIsland: storageService.get(STORAGE_KEYS.AUTO_ISLAND, true),
      islandStays: storageService.get(STORAGE_KEYS.ISLAND_STAYS, true),
      showVideo: storageService.get(STORAGE_KEYS.SHOW_VIDEO, false),
      youtubeKey: storageService.getString(STORAGE_KEYS.YOUTUBE_KEY, ''),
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
      onToggleVideo: () => this.setShowVideo(!this.state.get('showVideo')),
    });

    this.miniPlayer = new DynamicIslandPlayer({
      player: this.player,
      state: this.state,
      bus: this.bus,
      onRestoreBar: () => this.setPlayerMinimized(false),
      onOpenNowPlaying: () => this.nowPlaying.open(),
      onFloatWindow: () => this.floatingPiP.toggle(),
      canFloat: this.floatingPiP.isSupported(),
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

    this.equalizerPanel = new EqualizerPanel({ engine: this.engine, player: this.player });

    this.playerBar = new PlayerBar({
      player: this.player,
      library: this.library,
      state: this.state,
      bus: this.bus,
      onOpenNowPlaying: () => this.nowPlaying.open(),
      onToggleQueue: () => this.queueDrawer.toggle(),
      onOpenEqualizer: () => this.equalizerPanel.open(),
      onToggleVideo: () => this.setShowVideo(!this.state.get('showVideo')),
      onMinimizeToIsland: () => this.setPlayerMinimized(true),
    });

    this.applyTheme(theme);
    this.setShowVideo(this.state.get('showVideo'));
    this.mountShell();
    mountWindowBar();
    this.bindInteractions();
    this.init();
  }

  async init() {
    window.__TAURI__?.app?.getVersion().then((version) => this.state.setState({ version }));
    this.bus.on('library:loaded', () => this.player.syncWithLibrary());
    await this.library.init();
    this.player.restoreSessionTrack();
    this.renderWorkspace();
  }

  mountShell() {
    this.root.innerHTML = `
      <div id="sidebar-mount" style="display:contents;"></div>
      <main id="main-content" class="main-region">
        <header class="topbar" data-tauri-drag-region="deep">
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
            <button type="button" class="icon-btn topbar__settings" data-route="settings" title="Settings" aria-label="Settings">
              ${icon('settings')}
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
        'folders',
        'isCheckingLibrary',
        'version',
        'showVideo',
        'youtubeKey',
      ],
      (_, changed) => {
        const navDirty = changed.some((k) =>
          k === 'route' || k === 'tracks' || k === 'favorites' || k === 'playlists'
        );
        if (navDirty) {
          this.renderChrome();
        }
        const route = this.state.get('route');
        if (changed.some((k) => !SHOWN_ON[k] || SHOWN_ON[k].includes(route))) this.renderWorkspace();
        else if (changed.includes('favorites')) this.syncFavoritesInDom();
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

    const rows = `.song-row.is-playing, .song-row[data-track-id="${CSS.escape(currentId)}"]`;
    this.mainScroll.querySelectorAll(rows).forEach((row) => {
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

  syncFavoritesInDom() {
    const favorites = new Set(this.state.get('favorites'));
    this.mainScroll.querySelectorAll('.song-row [data-action="toggle-favorite"]').forEach((btn) => {
      const on = favorites.has(btn.dataset.trackId);
      if (btn.classList.contains('is-active') === on) return;
      btn.classList.toggle('is-active', on);
      btn.title = on ? 'Remove from favorites' : 'Add to favorites';
      btn.setAttribute('aria-label', btn.title);
      btn.innerHTML = icon(on ? 'heartFilled' : 'heart');
    });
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

  setAutoIsland(on) {
    this.state.setState({ autoIsland: on });
    storageService.set(STORAGE_KEYS.AUTO_ISLAND, on);
  }

  setShowVideo(on) {
    this.state.setState({ showVideo: Boolean(on) });
    storageService.set(STORAGE_KEYS.SHOW_VIDEO, Boolean(on));
    document.documentElement.toggleAttribute('data-video', Boolean(on));
  }

  async addYouTubeKey() {
    const key = await this.modal.prompt({
      title: 'Search YouTube',
      label: 'Your Google API key',
      placeholder: 'AIza…',
      confirmText: 'Save',
      maxLength: 200,
      check: (value) =>
        /^[\w.-]{20,}$/.test(value) ? checkKey(value).then(() => '', (err) => err.message) : "That doesn't look like a Google API key",
    });
    if (key) this.library.setYouTubeKey(key);
  }

  setIslandStays(on) {
    this.state.setState({ islandStays: on });
    storageService.set(STORAGE_KEYS.ISLAND_STAYS, on);
  }

  async addMusic() {
    const source = await this.modal.chooseSource(this.library.isTauri());
    if (source === 'youtube') this.addYouTube();
    else if (source) this.library.addMusic({ folder: source === 'folder' });
  }

  async addYouTube() {
    const link = await this.modal.prompt({
      title: 'Add from YouTube',
      label: 'Link to a video or playlist, from YouTube or YouTube Music',
      placeholder: 'https://music.youtube.com/watch?v=…',
      confirmText: 'Add',
      maxLength: 500,
      check: (value) => (parseYouTubeLink(value) ? '' : "That isn't a link to a YouTube video or playlist"),
    });
    if (link) this.library.addYouTube(link);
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
    this.state.setState({ route, routeParam, libraryFilter: '', listPage: 1 });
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

    // Rebuilding the page drops keyboard focus, so put it back on the same control afterwards.
    const active = this.mainScroll.contains(document.activeElement) ? document.activeElement : null;
    const caret = active?.matches('[data-library-filter]') ? [active.selectionStart, active.selectionEnd] : null;

    const st = this.state.getState();
    const { route, routeParam } = st;
    const page = `${route}/${routeParam}`;
    let html = '';

    if (route === 'home') {
      html = renderHomePage({ state: st, library: this.library, player: this.player });
    } else if (route === 'library') {
      html = st.isLoadingLibrary
        ? renderHomePage({ state: st, library: this.library, player: this.player }) // its loading placeholder
        : renderLibraryPage({
            state: st,
            tracks: st.tracks,
            title: 'Library',
            emptyHtml: `<p class="secondary">Your songs will be listed here.</p>
              <button type="button" class="btn btn--primary" data-action="add-music">${icon('plus')} <span>Add music</span></button>`,
          });
    } else if (route === 'recent') {
      html = renderLibraryPage({
        state: st,
        tracks: this.library.getRecentlyPlayedTracks(),
        title: 'Recently played',
        emptyHtml: '<p class="secondary">Songs you play will appear here.</p>',
        ordered: true,
      });
    } else if (route === 'favorites') {
      html = renderLibraryPage({
        state: st,
        tracks: this.library.getFavoriteTracks(),
        title: 'Favorites',
        emptyHtml: '<p class="secondary">Tap the heart on any song to save it here.</p>',
      });
    } else if (route === 'settings') {
      html = renderSettingsPage({ state: st, isDesktop: this.library.isTauri() });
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

    // Only animate arriving on a page, not every update to it.
    if (page === this.renderedPage) html = html.replace(' animate-view', '');
    this.renderedPage = page;
    this.mainScroll.innerHTML = html;

    if (active?.id) {
      const again = document.getElementById(active.id);
      again?.focus({ preventScroll: true });
      if (caret) again?.setSelectionRange(...caret);
    }
  }

  checkPlaylistName(name, ownId = '') {
    const taken = this.state.get('playlists').some((p) => p.id !== ownId && p.name.toLowerCase() === name.toLowerCase());
    return taken ? 'You already have a playlist with that name' : '';
  }

  async handleCreatePlaylist(initialTrackIds = []) {
    const name = await this.modal.prompt({
      title: 'New playlist',
      label: 'Name',
      placeholder: 'Late Night Rotation',
      confirmText: 'Create',
      check: (value) => this.checkPlaylistName(value),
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
      check: (value) => this.checkPlaylistName(value, playlistId),
    });
    if (name) this.library.renamePlaylist(playlistId, name);
  }

  async handleDeletePlaylist(playlistId) {
    const pl = this.state.get('playlists').find((p) => p.id === playlistId);
    if (!pl) return;
    const sure = await this.modal.confirm({
      title: `Delete "${pl.name}"?`,
      message: 'The songs in it stay in your library.',
      confirmText: 'Delete playlist',
    });
    if (!sure) return;
    this.library.deletePlaylist(playlistId);
    this.navigate('playlists');
  }

  async handleRemoveFolder(path) {
    const folder = this.state.get('folders').find((f) => f.path === path);
    const sure = await this.modal.confirm({
      title: 'Unlink this folder?',
      message: `Its ${folder.songs} song${folder.songs === 1 ? '' : 's'} will leave your library. The files stay on your computer.`,
      confirmText: 'Unlink folder',
    });
    if (sure) this.library.removeFolder(path);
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

    // Browser pickers. The desktop app opens its own dialogs instead.
    for (const id of ['audio-files-picker', 'folder-picker']) {
      document.getElementById(id).addEventListener('change', (e) => {
        if (e.target.files.length > 0) this.library.addFiles(e.target.files);
        e.target.value = '';
      });
    }

    // Dropping files anywhere. On the desktop the window receives them, so only the hint is drawn here.
    const hint = (on) => document.body.classList.toggle('is-dropping', on);
    const desktop = window.__TAURI__?.event;
    desktop?.listen('tauri://drag-enter', ({ payload }) => hint(payload.paths?.length > 0));
    desktop?.listen('tauri://drag-leave', () => hint(false));
    desktop?.listen('tauri://drag-drop', () => hint(false));
    document.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer?.types.includes('Files')) hint(true);
    });
    document.addEventListener('dragleave', (e) => {
      if (!e.relatedTarget) hint(false);
    });
    document.addEventListener('drop', (e) => {
      e.preventDefault();
      hint(false);
      if (e.dataTransfer?.files?.length > 0) this.library.addFiles(e.dataTransfer.files);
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
        } else if (act === 'open-search') {
          this.searchOverlay.open();
        } else if (act === 'add-music') {
          this.addMusic();
        } else if (act === 'open-equalizer') {
          this.equalizerPanel.open();
        } else if (act === 'add-youtube-key') {
          this.addYouTubeKey();
        } else if (act === 'remove-youtube-key') {
          this.library.setYouTubeKey('');
        } else if (act === 'locate-track') {
          this.library.locateTrack(actionBtn.dataset.trackId);
        } else if (act === 'remove-track') {
          this.library.removeTrack(actionBtn.dataset.trackId);
        } else if (act === 'show-folder') {
          this.library.showInFolder({ folder: actionBtn.dataset.path });
        } else if (act === 'remove-folder') {
          this.handleRemoveFolder(actionBtn.dataset.path);
        } else if (act === 'check-library') {
          this.library.checkNow();
        } else if (act === 'clear-history') {
          this.library.clearHistory();
        } else if (act === 'shuffle-all') {
          const ids = this.state.get('tracks').filter((t) => !t.missing).map((t) => t.id);
          this.player.playCollection(ids, true);
        } else if (act === 'create-playlist') {
          this.handleCreatePlaylist([]);
        } else if (act === 'toggle-sort-dir') {
          const nextDir = this.state.get('sortDir') === 'asc' ? 'desc' : 'asc';
          this.state.setState({ sortDir: nextDir, listPage: 1 });
          storageService.setString(STORAGE_KEYS.SORT_DIR, nextDir);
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
          });
        } else if (act === 'pl-move') {
          const { playlistId, trackId, step } = actionBtn.dataset;
          this.library.moveTrackInPlaylist(playlistId, trackId, Number(step));
        }
        return;
      }

      const pageBtn = e.target.closest('[data-list-page]');
      if (pageBtn) {
        this.state.setState({ listPage: Number(pageBtn.dataset.listPage) });
        this.renderWorkspace();
        this.mainScroll.querySelector('.pager').previousElementSibling.scrollIntoView({ behavior: 'instant' });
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
        this.handleDeletePlaylist(deletePlBtn.dataset.deletePlaylist);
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
        const ctxIds = JSON.parse(row.closest('[data-context-tracks]').dataset.contextTracks);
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
    const redrawSoon = debounce(() => this.renderWorkspace(), 100);
    this.root.addEventListener('input', (e) => {
      if (e.target.matches('[data-library-filter]')) {
        this.state.setState({ libraryFilter: e.target.value, listPage: 1 });
        redrawSoon();
      }
    });

    this.root.addEventListener('change', (e) => {
      if (e.target.matches('[data-library-sort]')) {
        this.state.setState({ sortBy: e.target.value, listPage: 1 });
        storageService.setString(STORAGE_KEYS.SORT_BY, e.target.value);
      } else if (e.target.name === 'theme') {
        const card = e.target.closest('.theme-card').getBoundingClientRect();
        this.setTheme(e.target.value, { x: card.left + card.width / 2, y: card.top + card.height / 2 });
      } else if (e.target.name === 'finish') {
        this.setIslandFinish(e.target.value);
      } else if (e.target.id === 'auto-island') {
        this.setAutoIsland(e.target.checked);
      } else if (e.target.id === 'show-video') {
        this.setShowVideo(e.target.checked);
      } else if (e.target.id === 'island-stays') {
        this.setIslandStays(e.target.checked);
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
