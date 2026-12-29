export const MANIFEST_URL = './data/library-manifest.json';

export const STORAGE_KEYS = {
  THEME: 'momento.theme',
  FAVORITES: 'momento.favorites',
  PLAYLISTS: 'momento.playlists',
  QUEUE: 'momento.queue',
  QUEUE_INDEX: 'momento.queueIndex',
  VOLUME: 'momento.volume',
  MUTED: 'momento.muted',
  SHUFFLE: 'momento.shuffle',
  REPEAT: 'momento.repeat',
  RECENTLY_PLAYED: 'momento.recentlyPlayed',
  PLAY_COUNTS: 'momento.playCounts',
  LAST_TRACK: 'momento.lastTrack',
  LAST_POSITION: 'momento.lastPosition',
  SIDEBAR_COLLAPSED: 'momento.sidebarCollapsed',
  ISLAND_MODE: 'momento.islandMode',
  ISLAND_STYLE: 'momento.islandStyle',
  PLAYER_MINIMIZED: 'momento.playerMinimized',
  SEARCH_HISTORY: 'momento.searchHistory',
  VIEW_MODE: 'momento.viewMode',
  SORT_BY: 'momento.sortBy',
  SORT_DIR: 'momento.sortDir',
  AUTO_ISLAND: 'momento.autoIsland',
  ISLAND_STAYS: 'momento.islandStays',
  SOUND: 'momento.sound',
  YOUTUBE: 'momento.youtube',
  YOUTUBE_KEY: 'momento.youtubeKey',
  SHOW_VIDEO: 'momento.showVideo',
};

export const REPEAT_MODES = {
  OFF: 'off',
  ALL: 'all',
  ONE: 'one',
};

export const ISLAND_MODES = {
  EXPANDED: 'expanded',
  COMPACT: 'compact',
  MINIMAL: 'minimal',
};

export const ROUTES = [
  { id: 'home', label: 'Home', icon: 'home', mobile: true },
  { id: 'library', label: 'Library', icon: 'music', mobile: true },
  { id: 'albums', label: 'Albums', icon: 'disc', mobile: true },
  { id: 'artists', label: 'Artists', icon: 'mic', mobile: false },
  { id: 'playlists', label: 'Playlists', icon: 'listMusic', mobile: true },
  { id: 'recent', label: 'Recently played', icon: 'clock', mobile: false },
  { id: 'favorites', label: 'Favorites', icon: 'heart', mobile: true },
];

export const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.wav',
  '.ogg',
  '.flac',
  '.m4a',
  '.aac',
  '.opus',
  '.webm',
]);
