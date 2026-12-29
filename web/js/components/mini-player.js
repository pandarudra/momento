import { ISLAND_MODES, STORAGE_KEYS } from '../config.js';
import { storageService } from '../services/storage-service.js';
import { IslandView } from './island-view.js';

/** The island inside the app window. Shown while the bottom player bar is put away. */
export class DynamicIslandPlayer {
  constructor({ player, state, bus, onRestoreBar, onOpenNowPlaying, onFloatWindow, canFloat }) {
    this.player = player;
    this.state = state;

    this.host = document.createElement('div');
    this.host.className = 'island-host is-away';
    document.body.appendChild(this.host);

    const actions = {
      play: () => player.togglePlay(),
      next: () => player.next(false),
      prev: () => player.previous(),
      shuffle: () => player.toggleShuffle(),
      repeat: () => player.cycleRepeat(),
      seek: (seconds) => player.seek(seconds),
      open: onOpenNowPlaying,
      float: onFloatWindow,
      dock: onRestoreBar,
      mode: (mode) => {
        state.setState({ islandMode: mode });
        storageService.setString(STORAGE_KEYS.ISLAND_MODE, mode);
      },
    };
    this.view = new IslandView(this.host, {
      onAction: (type, detail) => actions[type]?.(detail),
      extras: [
        { id: 'open', label: 'Now Playing' },
        ...(canFloat ? [{ id: 'float', label: 'Pop out' }] : []),
        { id: 'dock', label: 'Back to player bar' },
      ],
    });

    state.subscribe(
      ['isPlayerMinimized', 'isFloatingPipOpen', 'islandMode', 'islandStyle', 'currentTrackId', 'isPlaying', 'shuffle', 'repeat', 'tracks'],
      () => this.render()
    );
    bus.on('player:time', ({ currentTime, duration }) => {
      if (this.visible) this.view.setTime(currentTime, duration);
    });

    // Tap elsewhere, or press Escape, to fold the expanded card back into a pill.
    const fold = () => {
      if (this.visible && state.get('islandMode') === ISLAND_MODES.EXPANDED) this.view.requestMode(ISLAND_MODES.COMPACT);
    };
    document.addEventListener('pointerdown', (e) => {
      if (!this.host.contains(e.target)) fold();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') fold();
    });
    this.render();
  }

  render() {
    const get = (k) => this.state.get(k);
    const track = this.player.getCurrentTrack();
    this.visible = Boolean(get('isPlayerMinimized') && !get('isFloatingPipOpen')); // never two islands at once
    this.host.classList.toggle('is-away', !this.visible);
    this.host.inert = !this.visible;
    this.view.update({
      mode: get('islandMode') || ISLAND_MODES.COMPACT,
      finish: get('islandStyle'),
      title: track?.title || 'Nothing playing',
      artist: track?.artist || 'Pick a song to start',
      art: track?.artworkUrl || '',
      isPlaying: get('isPlaying'),
      shuffle: get('shuffle'),
      repeat: get('repeat'),
      currentTime: get('currentTime') || 0,
      duration: get('duration') || track?.duration || 0,
    });
  }
}
