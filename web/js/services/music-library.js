import { AUDIO_EXTENSIONS, MANIFEST_URL, STORAGE_KEYS } from '../config.js';
import { cleanTitleFromFilename } from '../utils/format-time.js';
import { extractTrackMetadata } from './metadata-service.js';
import { storageService } from './storage-service.js';
import { listPlaylist, lookUpVideo, parseYouTubeLink } from './youtube.js';

function isSupportedAudioFile(name) {
  const idx = name.lastIndexOf('.');
  if (idx === -1) return false;
  return AUDIO_EXTENSIONS.has(name.slice(idx).toLowerCase());
}

/** One track as the rest of the app sees it, before its tags have been read. */
function newTrack({ id, cacheKey, src, filename, path = '', addedAt, rev = 0, missing = false, file }) {
  return {
    id,
    cacheKey,
    src,
    file,
    filename,
    path,
    rev,
    missing,
    addedAt: addedAt || Date.now(),
    title: cleanTitleFromFilename(filename),
    artist: 'Loading…',
    album: 'Loading…',
    year: '',
    trackNumber: null,
    duration: 0,
    artworkUrl: '',
    thumbUrl: '', // the same cover for small places
    metadataLoaded: false,
  };
}

/** A YouTube video as a song. `page` is where web/youtube.html is served. */
function newYouTubeTrack({ id, title, artist, addedAt, duration = 0 }, page) {
  return {
    ...newTrack({ id: `youtube:${id}`, cacheKey: `youtube:${id}`, src: `${page}#v=${id}`, filename: title, addedAt }),
    youtubeId: id,
    title,
    artist,
    album: 'YouTube',
    duration,
    artworkUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    thumbUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    metadataLoaded: true,
  };
}

const plural = (n) => `${n} song${n === 1 ? '' : 's'}`;

/**
 * Every song, plus favorites, playlists and history.
 *
 * On the desktop the list itself lives in src-tauri/src/library.rs, which links to files and follows
 * them when they move; this class mirrors it. In a browser, songs come from the manifest or last
 * until the tab is closed.
 */
export class MusicLibrary {
  constructor(stateManager, eventBus) {
    this.state = stateManager;
    this.bus = eventBus;
    this.reading = new Set();
    this.youtubePage = './youtube.html';
    this.known = {};
  }

  /** What `make` works out from the songs, kept until the songs change. */
  fromTracks(name, make) {
    const tracks = this.state.get('tracks');
    if (this.known.tracks !== tracks) this.known = { tracks };
    return (this.known[name] ??= make(tracks));
  }

  byId() {
    return this.fromTracks('byId', (tracks) => new Map(tracks.map((t) => [t.id, t])));
  }

  isTauri() {
    return typeof window !== 'undefined' && Boolean(window.__TAURI__?.core?.invoke);
  }

  /** Runs a desktop command. Failures become a message on screen and `undefined` here. */
  async ask(command, args) {
    try {
      return await window.__TAURI__.core.invoke(command, args);
    } catch (err) {
      this.bus.emit('toast', { message: String(err?.message || err), duration: 5000 });
      return undefined;
    }
  }

  async init() {
    const list = (key) => {
      const saved = storageService.get(key, []);
      return Array.isArray(saved) ? saved : [];
    };
    const playCounts = storageService.get(STORAGE_KEYS.PLAY_COUNTS, {});
    this.state.setState({
      favorites: list(STORAGE_KEYS.FAVORITES),
      playlists: list(STORAGE_KEYS.PLAYLISTS).filter((p) => p?.id && typeof p.name === 'string' && Array.isArray(p.trackIds)),
      recentlyPlayed: list(STORAGE_KEYS.RECENTLY_PLAYED),
      playCounts: playCounts && typeof playCounts === 'object' ? playCounts : {},
    });

    if (this.isTauri()) {
      const { listen } = window.__TAURI__.event;
      listen('momento://library-changed', async () => {
        await this.refresh();
        this.state.setState({ isCheckingLibrary: false });
      });
      listen('momento://music-dropped', ({ payload }) => this.afterAdding(payload));
      await this.refresh();
    } else {
      await this.loadManifest();
    }
    this.state.setState({ isLoadingLibrary: false });
  }

  /** Mirrors the desktop library, keeping what is already known about songs that did not change. */
  async refresh() {
    const lib = await this.ask('get_library');
    if (!lib) return;
    const known = new Map(this.state.get('tracks').map((t) => [t.id, t]));
    // By name rather than number: record labels' videos refuse to play from 127.0.0.1.
    this.youtubePage = `http://localhost:${new URL(lib.media).port}/youtube`;
    const files = lib.tracks.map((item) => {
      const old = known.get(item.id);
      if (!old || old.rev !== item.rev) {
        const version = item.rev ? `:${item.rev}` : '';
        return newTrack({
          ...item,
          cacheKey: `manifest:${item.id}${version}`,
          src: `${lib.media}/${encodeURIComponent(item.id)}${item.rev ? `?v=${item.rev}` : ''}`,
        });
      }
      if (old.path === item.path && old.missing === item.missing) return old;
      const title = old.untitled ? cleanTitleFromFilename(item.filename) : old.title;
      return { ...old, title, filename: item.filename, path: item.path, missing: item.missing };
    });
    const tracks = [...files, ...this.savedVideos().map((v) => known.get(`youtube:${v.id}`) || newYouTubeTrack(v, this.youtubePage))];
    this.state.setState({ tracks, folders: lib.folders, databasePath: lib.database });
    this.bus.emit('library:loaded');
    this.readTags(tracks.filter((t) => !t.metadataLoaded));
  }

  savedVideos() {
    const saved = storageService.get(STORAGE_KEYS.YOUTUBE, []);
    return Array.isArray(saved) ? saved : [];
  }

  /** Keeps the key that searching YouTube needs. An empty one forgets it. */
  setYouTubeKey(key) {
    this.state.setState({ youtubeKey: key });
    storageService.setString(STORAGE_KEYS.YOUTUBE_KEY, key);
    this.bus.emit('toast', { message: key ? 'Key saved. Search now finds YouTube songs too' : 'Key removed', duration: 3600 });
  }

  /** Fills in a length that was only found out by playing the song. */
  setDuration(id, duration) {
    const track = this.getTrackById(id);
    if (!track || track.duration || !duration) return;
    this.state.setState({ tracks: this.state.get('tracks').map((t) => (t.id === id ? { ...t, duration } : t)) });
    if (!track.youtubeId) return;
    storageService.set(STORAGE_KEYS.YOUTUBE, this.savedVideos().map((v) => (v.id === track.youtubeId ? { ...v, duration } : v)));
  }

  /** Adds the video or playlist behind a pasted link. Only its address and title are kept. */
  async addYouTube(link) {
    const say = (message) => this.bus.emit('toast', { message, duration: 4200 });
    const target = parseYouTubeLink(link);
    if (!target) return say("That isn't a link to a YouTube video or playlist");
    try {
      if (target.list) say('Reading the playlist…');
      const ids = [...new Set(target.list ? await listPlaylist(this.youtubePage, target.list) : [target.video])];
      const queue = ids.filter((id) => !this.getTrackById(`youtube:${id}`));
      const known = ids.length - queue.length;
      if (queue.length === 0) return say('Already in your library');
      const found = new Map();
      let problem;
      const order = [...queue];
      const worker = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
          try {
            found.set(id, await lookUpVideo(id));
          } catch (err) {
            problem = err;
          }
        }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      if (found.size === 0) throw problem;
      const now = Date.now();
      const videos = order.filter((id) => found.has(id)).map((id, i) => ({ ...found.get(id), addedAt: now + i }));
      const all = new Map([...this.savedVideos(), ...videos].map((v) => [v.id, v]));
      if (!storageService.set(STORAGE_KEYS.YOUTUBE, [...all.values()])) return say('There is no room left to save more songs');
      this.addTracks(videos.map((v) => newYouTubeTrack(v, this.youtubePage)));
      const skipped = order.length - videos.length;
      say(
        videos.length === 1 && !skipped
          ? `Added "${videos[0].title}"`
          : `Added ${plural(videos.length)}${known ? `. ${known} already here` : ''}${skipped ? `. ${skipped} couldn't be added` : ''}`
      );
    } catch (err) {
      say(err.message);
    }
  }

  async loadManifest() {
    this.addTracks(this.savedVideos().map((v) => newYouTubeTrack(v, this.youtubePage)));
    try {
      const res = await fetch(MANIFEST_URL, { cache: 'no-cache' });
      // The manifest is generated per machine and not committed, so a missing one just means an empty library.
      if (!res.ok && res.status !== 404) throw new Error(`The song list could not be loaded (${res.status}).`);
      const items = res.ok ? (await res.json()).tracks || [] : [];
      if (items.length > 0 && !(await fetch(items[0].path, { method: 'HEAD' })).ok) {
        throw new Error('Your songs could not be reached. Serve the project folder, not web/.');
      }
      this.addTracks(items.map((item) => newTrack({ ...item, cacheKey: `manifest:${item.id}`, src: item.path })));
    } catch (err) {
      this.state.setState({ libraryError: err?.message || 'The song list could not be loaded.' });
    }
  }

  addTracks(added) {
    const byId = new Map([...this.state.get('tracks'), ...added].map((t) => [t.id, t]));
    this.state.setState({ tracks: [...byId.values()], libraryError: '' });
    this.bus.emit('library:loaded');
    this.readTags(added);
  }

  /** Reads titles and covers a few files at a time, updating the screen in steps rather than per song. */
  async readTags(tracks) {
    const queue = tracks.filter((t) => !t.metadataLoaded && !this.reading.has(t.cacheKey));
    queue.forEach((t) => this.reading.add(t.cacheKey));
    let ready = new Map();
    const show = () => {
      if (ready.size === 0) return;
      const fresh = ready;
      ready = new Map();
      this.state.setState({
        // Skip results for songs that were changed or removed while their tags were being read.
        tracks: this.state.get('tracks').map((t) => {
          const done = fresh.get(t.id);
          return done && done.cacheKey === t.cacheKey ? { ...t, ...done } : t;
        }),
      });
    };
    let shownAt = 0;
    const worker = async () => {
      for (let track = queue.shift(); track; track = queue.shift()) {
        const tags = await extractTrackMetadata(track);
        this.reading.delete(track.cacheKey);
        ready.set(track.id, { ...tags, cacheKey: track.cacheKey });
        // Redrawing takes longer the more songs there are, so do it less often.
        if (Date.now() - shownAt > Math.max(350, this.state.get('tracks').length)) {
          shownAt = Date.now();
          show();
        }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    show();
  }

  /** Lets the person pick songs or folders to add. */
  async addMusic({ folder = false } = {}) {
    if (this.isTauri()) {
      this.state.setState({ isPicking: true });
      const summary = await this.ask('add_music', { folder });
      this.state.setState({ isPicking: false });
      if (summary) await this.afterAdding(summary);
      return;
    }
    document.getElementById(folder ? 'folder-picker' : 'audio-files-picker').click();
  }

  async afterAdding({ added = 0, known = 0, error = '' }) {
    let message = error;
    if (!message && added) message = `Added ${plural(added)}${known ? `. ${known} already here` : ''}`;
    if (!message) message = known ? `Already in your library` : 'No songs found there. Momento plays MP3, FLAC, WAV, OGG, M4A, AAC and Opus';
    await this.refresh();
    this.bus.emit('toast', { message, duration: 3600 });
  }

  /** Browser only: files from a picker or a drop. They play until the tab is closed. */
  addFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => isSupportedAudioFile(f.name));
    const here = new Set(this.state.get('tracks').map((t) => t.id));
    const added = [];
    for (const file of files) {
      const id = `file:${file.name}:${file.size}:${file.lastModified}`;
      if (here.has(id)) continue;
      here.add(id);
      added.push(
        newTrack({ id, cacheKey: id, src: URL.createObjectURL(file), filename: file.name, addedAt: Date.now(), file })
      );
    }
    if (added.length) this.addTracks(added);
    const known = files.length - added.length;
    this.bus.emit('toast', {
      message: added.length ? `Added ${plural(added.length)}` : known ? 'Already in your library' : 'No songs found there',
    });
  }

  /** Takes a song out of the library. The file itself is never touched. */
  async removeTrack(trackId) {
    const track = this.getTrackById(trackId);
    if (!track) return;
    if (track.youtubeId) {
      storageService.set(STORAGE_KEYS.YOUTUBE, this.savedVideos().filter((v) => v.id !== track.youtubeId));
    }
    if (this.isTauri() && !track.youtubeId) {
      if ((await this.ask('remove_song', { id: trackId })) === undefined) return;
      await this.refresh();
    } else {
      this.state.setState({ tracks: this.state.get('tracks').filter((t) => t.id !== trackId) });
      this.bus.emit('library:loaded');
    }
    this.bus.emit('toast', {
      message: `Removed "${track.title}"${track.missing || track.youtubeId ? '' : '. The file is still where it was'}`,
      duration: 3600,
    });
  }

  async removeFolder(path) {
    if ((await this.ask('remove_folder', { path })) !== undefined) await this.refresh();
  }

  /** Points a lost song at its file. */
  async locateTrack(id) {
    this.state.setState({ isPicking: true });
    const found = await this.ask('locate_song', { id });
    this.state.setState({ isPicking: false });
    if (found) await this.refresh();
  }

  /** Looks at every linked file and folder again. The answer arrives as a library-changed event. */
  checkNow() {
    this.state.setState({ isCheckingLibrary: true });
    this.ask('check_library');
  }

  showInFolder(where) {
    this.ask('show_in_folder', where);
  }

  clearHistory() {
    this.state.setState({ recentlyPlayed: [], playCounts: {} });
    storageService.set(STORAGE_KEYS.RECENTLY_PLAYED, []);
    storageService.set(STORAGE_KEYS.PLAY_COUNTS, {});
    storageService.set(STORAGE_KEYS.SEARCH_HISTORY, []);
    this.bus.emit('toast', { message: 'Listening history cleared' });
  }

  getTrackById(id) {
    return this.byId().get(id) || null;
  }

  getAlbums() {
    return this.fromTracks('albums', (tracks) => this.findAlbums(tracks));
  }

  findAlbums(tracks) {
    const map = new Map();
    for (const track of tracks) {
      const albumName = track.album || 'Unknown Album';
      const artistName = track.artist || 'Unknown Artist';
      const key = `${albumName}::${artistName}`.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          id: key,
          title: albumName,
          artist: artistName,
          year: track.year || '',
          artworkUrl: track.artworkUrl || '',
          tracks: [],
          totalDuration: 0,
        });
      }
      const album = map.get(key);
      album.tracks.push(track);
      album.totalDuration += track.duration || 0;
      if (!album.artworkUrl && track.artworkUrl) album.artworkUrl = track.artworkUrl;
      if (!album.year && track.year) album.year = track.year;
    }

    return Array.from(map.values()).map((album) => ({
      ...album,
      tracks: [...album.tracks].sort((a, b) => {
        if (a.trackNumber && b.trackNumber) return a.trackNumber - b.trackNumber;
        return a.title.localeCompare(b.title);
      }),
    }));
  }

  getArtists() {
    return this.fromTracks('artists', (tracks) => this.findArtists(tracks));
  }

  findArtists(tracks) {
    const map = new Map();
    for (const track of tracks) {
      const name = track.artist || 'Unknown Artist';
      const id = name.toLowerCase();
      if (!map.has(id)) {
        map.set(id, {
          id,
          name,
          artworkUrl: track.artworkUrl || '',
          tracks: [],
          albums: new Set(),
        });
      }
      const artist = map.get(id);
      artist.tracks.push(track);
      artist.albums.add(track.album || 'Unknown Album');
      if (!artist.artworkUrl && track.artworkUrl) artist.artworkUrl = track.artworkUrl;
    }

    const albums = this.getAlbums();
    return Array.from(map.values()).map((artist) => ({
      ...artist,
      albumCount: artist.albums.size,
      albumsList: albums.filter((alb) => alb.artist.toLowerCase() === artist.id),
    }));
  }

  isFavorite(trackId) {
    return this.state.get('favorites').includes(trackId);
  }

  toggleFavorite(trackId) {
    if (!trackId) return false;
    const current = this.state.get('favorites');
    const exists = current.includes(trackId);
    const updated = exists ? current.filter((id) => id !== trackId) : [trackId, ...current];
    this.state.setState({ favorites: updated });
    storageService.set(STORAGE_KEYS.FAVORITES, updated);
    this.bus.emit('toast', {
      message: exists ? 'Removed from favorites' : 'Added to favorites',
    });
    return !exists;
  }

  recordPlay(trackId) {
    if (!trackId) return;
    const recent = [trackId, ...this.state.get('recentlyPlayed').filter((id) => id !== trackId)].slice(0, 30);
    const counts = { ...this.state.get('playCounts') };
    counts[trackId] = (counts[trackId] || 0) + 1;

    this.state.setState({ recentlyPlayed: recent, playCounts: counts });
    storageService.set(STORAGE_KEYS.RECENTLY_PLAYED, recent);
    storageService.set(STORAGE_KEYS.PLAY_COUNTS, counts);
  }

  /** The songs with these ids, in that order, minus any no longer here. */
  pick(ids) {
    return ids.map((id) => this.byId().get(id)).filter(Boolean);
  }

  getRecentlyPlayedTracks() {
    return this.pick(this.state.get('recentlyPlayed'));
  }

  getFavoriteTracks() {
    return this.pick(this.state.get('favorites'));
  }

  /** Songs that have been played, most often first. */
  getPopularTracks() {
    const counts = this.state.get('playCounts') || {};
    return this.state
      .get('tracks')
      .filter((t) => counts[t.id])
      .sort((a, b) => counts[b.id] - counts[a.id] || a.title.localeCompare(b.title));
  }

  // Playlist CRUD & Reordering
  createPlaylist(name, initialTrackIds = []) {
    const clean = String(name || '').trim();
    if (!clean) return null;
    const playlist = {
      id: `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: clean,
      trackIds: [...new Set(initialTrackIds)],
      createdAt: Date.now(),
    };
    const playlists = [...this.state.get('playlists'), playlist];
    this.savePlaylists(playlists);
    this.bus.emit('toast', { message: `Created playlist "${clean}"` });
    return playlist;
  }

  renamePlaylist(playlistId, newName) {
    const clean = String(newName || '').trim();
    if (!clean) return false;
    const playlists = this.state.get('playlists').map((pl) =>
      pl.id === playlistId ? { ...pl, name: clean } : pl
    );
    this.savePlaylists(playlists);
    this.bus.emit('toast', { message: `Renamed playlist to "${clean}"` });
    return true;
  }

  deletePlaylist(playlistId) {
    const playlists = this.state.get('playlists').filter((pl) => pl.id !== playlistId);
    this.savePlaylists(playlists);
    this.bus.emit('toast', { message: 'Playlist deleted' });
  }

  addTrackToPlaylist(playlistId, trackId) {
    const target = this.state.get('playlists').find((p) => p.id === playlistId);
    if (!target) return;
    if (target.trackIds.includes(trackId)) {
      this.bus.emit('toast', { message: `Already in "${target.name}"` });
      return;
    }
    this.editPlaylist(playlistId, (ids) => [...ids, trackId]);
    this.bus.emit('toast', { message: `Added to "${target.name}"` });
  }

  removeTrackFromPlaylist(playlistId, trackId) {
    this.editPlaylist(playlistId, (ids) => ids.filter((id) => id !== trackId));
  }

  /** Swaps a song with the one shown above (-1) or below (+1) it. */
  moveTrackInPlaylist(playlistId, trackId, step) {
    const here = this.byId();
    this.editPlaylist(playlistId, (ids) => {
      const next = [...ids];
      const from = next.indexOf(trackId);
      let to = from + step;
      while (to >= 0 && to < next.length && !here.has(next[to])) to += step; // step over songs no longer in the library
      if (from === -1 || to < 0 || to >= next.length) return ids;
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
  }

  editPlaylist(playlistId, edit) {
    this.savePlaylists(
      this.state.get('playlists').map((pl) => (pl.id === playlistId ? { ...pl, trackIds: edit(pl.trackIds) } : pl))
    );
  }

  getPlaylistTracks(playlist) {
    return this.pick(playlist?.trackIds || []);
  }

  savePlaylists(playlists) {
    this.state.setState({ playlists });
    storageService.set(STORAGE_KEYS.PLAYLISTS, playlists);
  }
}
