import { AUDIO_EXTENSIONS, MANIFEST_URL, STORAGE_KEYS } from '../config.js';
import { cleanTitleFromFilename } from '../utils/format-time.js';
import { extractTrackMetadata } from './metadata-service.js';
import { storageService } from './storage-service.js';

function isSupportedAudioFile(name) {
  const idx = name.lastIndexOf('.');
  if (idx === -1) return false;
  return AUDIO_EXTENSIONS.has(name.slice(idx).toLowerCase());
}

function slugId(input) {
  return String(input)
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export class MusicLibrary {
  constructor(stateManager, eventBus) {
    this.state = stateManager;
    this.bus = eventBus;
    this.objectUrls = [];
    this.mediaBaseUrl = '';
  }

  isTauri() {
    return typeof window !== 'undefined' && Boolean(window.__TAURI__?.core?.invoke);
  }

  resolveTrackSrc(rawPath) {
    if (!this.mediaBaseUrl) return rawPath;
    const rel = String(rawPath || '').replace(/^\.\.\//, '').replace(/^\.\//, '');
    return `${this.mediaBaseUrl}/${encodeURI(rel)}`;
  }

  async init() {
    this.state.setState({ isLoadingLibrary: true, libraryError: '' });

    const favorites = storageService.get(STORAGE_KEYS.FAVORITES, []);
    const playlists = storageService.get(STORAGE_KEYS.PLAYLISTS, []);
    const recentlyPlayed = storageService.get(STORAGE_KEYS.RECENTLY_PLAYED, []);
    const playCounts = storageService.get(STORAGE_KEYS.PLAY_COUNTS, {});

    this.state.setState({
      favorites: Array.isArray(favorites) ? favorites : [],
      playlists: Array.isArray(playlists) ? playlists : [],
      recentlyPlayed: Array.isArray(recentlyPlayed) ? recentlyPlayed : [],
      playCounts: playCounts && typeof playCounts === 'object' ? playCounts : {},
    });

    try {
      if (this.isTauri()) {
        try {
          this.mediaBaseUrl = await window.__TAURI__.core.invoke('get_media_base_url');
        } catch {
          this.mediaBaseUrl = '';
        }
      }

      let rawTracks = [];
      if (this.isTauri()) {
        try {
          const storageTracks = await window.__TAURI__.core.invoke('list_storage_tracks');
          if (Array.isArray(storageTracks) && storageTracks.length > 0) {
            rawTracks = storageTracks;
          }
        } catch {
          /* fallback to manifest */
        }
      }

      if (rawTracks.length === 0) {
        const res = await fetch(MANIFEST_URL, { cache: 'no-cache' });
        // The manifest is generated per machine and not committed, so a missing one just means an empty library.
        if (!res.ok && res.status !== 404) throw new Error(`Manifest returned ${res.status}`);
        const manifest = res.ok ? await res.json() : {};
        rawTracks = Array.isArray(manifest.tracks) ? manifest.tracks : [];
      }

      if (rawTracks.length === 0) {
        this.state.setState({
          tracks: [],
          isLoadingLibrary: false,
          librarySource: 'manifest (empty)',
        });
        return [];
      }

      const firstSrc = this.resolveTrackSrc(rawTracks[0].path);
      const firstReachable = await this.checkReachable(firstSrc);
      if (!firstReachable) {
        this.state.setState({
          tracks: [],
          isLoadingLibrary: false,
          librarySource: 'folder-needed',
          libraryError:
            'Your saved songs could not be reached. If you are running from source, serve the project root, not web/.',
        });
        return [];
      }

      const initialTracks = rawTracks.map((item) => ({
        id: item.id,
        cacheKey: `manifest:${item.id}`,
        src: this.resolveTrackSrc(item.path),
        filename: item.filename,
        folder: item.folder || '',
        addedAt: item.addedAt || Date.now(),
        title: cleanTitleFromFilename(item.filename),
        artist: 'Loading…',
        album: 'Loading…',
        year: '',
        trackNumber: null,
        duration: 0,
        artworkUrl: '',
        metadataLoaded: false,
      }));

      this.state.setState({
        tracks: initialTracks,
        isLoadingLibrary: false,
        librarySource: this.isTauri() ? 'desktop library' : 'storage/ manifest',
        libraryError: '',
      });

      await this.enrichTracks(initialTracks);
      return this.state.get('tracks');
    } catch (err) {
      this.state.setState({
        tracks: [],
        isLoadingLibrary: false,
        librarySource: 'folder-needed',
        libraryError: err?.message || 'Unable to load local library manifest.',
      });
      return [];
    }
  }

  async checkReachable(url) {
    const controller = new AbortController();
    try {
      const res = await fetch(url, { signal: controller.signal });
      const ok = res.ok;
      try {
        await res.body?.cancel();
      } catch {
        /* ignore */
      }
      controller.abort();
      return ok;
    } catch {
      return false;
    }
  }

  async enrichTracks(trackList) {
    // Fast-path: hydrate all tracks concurrently in small groups with single state commits
    const batchSize = 6;
    for (let i = 0; i < trackList.length; i += batchSize) {
      const batch = trackList.slice(i, i + batchSize);
      const enriched = await Promise.all(
        batch.map(async (track) => {
          const meta = await extractTrackMetadata(track);
          return {
            ...track,
            ...meta,
            metadataLoaded: true,
          };
        })
      );

      const current = [...this.state.get('tracks')];
      for (const updated of enriched) {
        const idx = current.findIndex((t) => t.id === updated.id);
        if (idx !== -1) current[idx] = updated;
      }
      this.state.setState({ tracks: current });
      this.bus.emit('library:updated', current);
    }
  }

  async openAudioFiles() {
    if (this.isTauri()) {
      try {
        const moved = await window.__TAURI__.core.invoke('pick_and_move_music_files');
        if (Array.isArray(moved) && moved.length > 0) {
          await this.mergeStorageEntries(moved);
          return true;
        }
        return false;
      } catch (err) {
        this.bus.emit('toast', { message: `Could not move files: ${err}` });
        return false;
      }
    }

    const fileInput = document.getElementById('audio-files-picker');
    if (fileInput) {
      fileInput.click();
      return true;
    }
    return false;
  }

  async openLocalDirectory() {
    if (this.isTauri()) {
      try {
        const moved = await window.__TAURI__.core.invoke('pick_and_move_music_folder');
        if (Array.isArray(moved) && moved.length > 0) {
          await this.mergeStorageEntries(moved);
          return true;
        }
        return false;
      } catch (err) {
        this.bus.emit('toast', { message: `Could not move folder: ${err}` });
        return false;
      }
    }

    if (typeof window.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
        const files = [];
        await this.collectDirectoryFiles(dirHandle, dirHandle.name, files);
        if (files.length === 0) {
          this.bus.emit('toast', { message: 'No supported audio files found in that folder.' });
          return false;
        }
        await this.loadFromFileEntries(files, `Folder: ${dirHandle.name}`, { append: true });
        return true;
      } catch (err) {
        if (err?.name === 'AbortError') return false;
      }
    }

    const fallbackInput = document.getElementById('folder-picker-fallback');
    if (fallbackInput) {
      fallbackInput.click();
      return true;
    }
    return false;
  }

  async collectDirectoryFiles(dirHandle, prefix, out) {
    for await (const entry of dirHandle.values()) {
      if (entry.kind === 'file' && isSupportedAudioFile(entry.name)) {
        const file = await entry.getFile();
        out.push({ file, folder: prefix });
      } else if (entry.kind === 'directory' && !entry.name.startsWith('.')) {
        await this.collectDirectoryFiles(entry, `${prefix}/${entry.name}`, out);
      }
    }
  }

  async loadFromFileList(fileList, sourceLabel = 'Added Music', { append = true } = {}) {
    const entries = [];
    for (const file of Array.from(fileList || [])) {
      if (isSupportedAudioFile(file.name)) {
        const rel = file.webkitRelativePath || file.name;
        const folder = rel.includes('/') ? rel.split('/').slice(0, -1).join('/') : '';
        entries.push({ file, folder });
      }
    }
    if (entries.length === 0) {
      this.bus.emit('toast', { message: 'No supported audio files found.' });
      return false;
    }
    await this.loadFromFileEntries(entries, sourceLabel, { append });
    return true;
  }

  async mergeStorageEntries(entries) {
    const addedTracks = entries.map((item) => ({
      id: item.id,
      cacheKey: `manifest:${item.id}`,
      src: this.resolveTrackSrc(item.storagePath || item.path),
      filename: item.filename,
      folder: item.folder || '',
      addedAt: item.addedAt || Date.now(),
      title: cleanTitleFromFilename(item.filename),
      artist: 'Loading…',
      album: 'Loading…',
      year: '',
      trackNumber: null,
      duration: 0,
      artworkUrl: '',
      metadataLoaded: false,
    }));

    const existing = [...(this.state.get('tracks') || [])];
    const byId = new Map(existing.map((t) => [t.id, t]));
    for (const track of addedTracks) {
      byId.set(track.id, track);
    }
    const merged = Array.from(byId.values());

    this.state.setState({
      tracks: merged,
      isLoadingLibrary: false,
      librarySource: 'desktop storage/',
      libraryError: '',
    });
    this.bus.emit('toast', {
      message: `Moved ${addedTracks.length} track${addedTracks.length === 1 ? '' : 's'} into Momento.`,
    });
    await this.enrichTracks(addedTracks);
  }

  async loadFromFileEntries(entries, sourceLabel, { append = true } = {}) {
    const sorted = [...entries].sort((a, b) => a.file.name.localeCompare(b.file.name));
    const addedTracks = [];

    if (this.isTauri() && this.mediaBaseUrl) {
      for (const { file } of sorted) {
        try {
          const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
          const saved = await window.__TAURI__.core.invoke('save_to_storage', {
            filename: file.name,
            bytes,
          });
          addedTracks.push({
            id: saved.id,
            cacheKey: `manifest:${saved.id}`,
            src: this.resolveTrackSrc(saved.storagePath || saved.path),
            file,
            filename: saved.filename,
            folder: saved.folder || '',
            addedAt: saved.addedAt || Date.now(),
            title: cleanTitleFromFilename(saved.filename),
            artist: 'Loading…',
            album: 'Loading…',
            year: '',
            trackNumber: null,
            duration: 0,
            artworkUrl: '',
            metadataLoaded: false,
          });
        } catch {
          /* skip failed file */
        }
      }
    } else {
      if (!append) {
        for (const url of this.objectUrls) URL.revokeObjectURL(url);
        this.objectUrls = [];
      }
      for (const { file, folder } of sorted) {
        const objectUrl = URL.createObjectURL(file);
        this.objectUrls.push(objectUrl);
        const id = `local-${slugId(`${folder}-${file.name}`)}-${file.size}`;
        addedTracks.push({
          id,
          cacheKey: `file:${file.name}:${file.size}:${file.lastModified}`,
          src: objectUrl,
          file,
          filename: file.name,
          folder,
          addedAt: file.lastModified || Date.now(),
          title: cleanTitleFromFilename(file.name),
          artist: 'Loading…',
          album: 'Loading…',
          year: '',
          trackNumber: null,
          duration: 0,
          artworkUrl: '',
          metadataLoaded: false,
        });
      }
    }

    if (addedTracks.length === 0) {
      this.bus.emit('toast', { message: 'Could not import selected audio files.' });
      return;
    }

    const existing = append ? [...(this.state.get('tracks') || [])] : [];
    const byId = new Map(existing.map((t) => [t.id, t]));
    for (const track of addedTracks) {
      byId.set(track.id, track);
    }
    const merged = Array.from(byId.values());

    this.state.setState({
      tracks: merged,
      isLoadingLibrary: false,
      librarySource: this.isTauri() ? 'desktop library' : sourceLabel,
      libraryError: '',
    });
    this.bus.emit('toast', {
      message: `Added ${addedTracks.length} track${addedTracks.length === 1 ? '' : 's'} to Momento.`,
    });
    await this.enrichTracks(addedTracks);
  }

  getTrackById(id) {
    return this.state.get('tracks').find((t) => t.id === id) || null;
  }

  getAlbums() {
    const tracks = this.state.get('tracks');
    const map = new Map();
    for (const track of tracks) {
      const albumName = track.album || 'Unknown Album';
      const artistName = track.artist || 'Unknown Artist';
      const key = `${albumName}::${artistName}`;
      if (!map.has(key)) {
        map.set(key, {
          id: slugId(key),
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
    const tracks = this.state.get('tracks');
    const map = new Map();
    for (const track of tracks) {
      const name = track.artist || 'Unknown Artist';
      const id = slugId(name);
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

    return Array.from(map.values()).map((artist) => ({
      ...artist,
      albumCount: artist.albums.size,
      albumsList: this.getAlbums().filter((alb) => alb.artist === artist.name),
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

  getRecentlyPlayedTracks() {
    const map = new Map(this.state.get('tracks').map((t) => [t.id, t]));
    return this.state.get('recentlyPlayed').map((id) => map.get(id)).filter(Boolean);
  }

  getFavoriteTracks() {
    const map = new Map(this.state.get('tracks').map((t) => [t.id, t]));
    return this.state.get('favorites').map((id) => map.get(id)).filter(Boolean);
  }

  getPopularTracks() {
    const counts = this.state.get('playCounts') || {};
    const favs = new Set(this.state.get('favorites'));
    return [...this.state.get('tracks')].sort((a, b) => {
      const scoreA = (counts[a.id] || 0) * 2 + (favs.has(a.id) ? 1 : 0);
      const scoreB = (counts[b.id] || 0) * 2 + (favs.has(b.id) ? 1 : 0);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return a.title.localeCompare(b.title);
    });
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
    const playlists = this.state.get('playlists').map((pl) => {
      if (pl.id !== playlistId) return pl;
      if (pl.trackIds.includes(trackId)) return pl;
      return { ...pl, trackIds: [...pl.trackIds, trackId] };
    });
    this.savePlaylists(playlists);
    const target = playlists.find((p) => p.id === playlistId);
    this.bus.emit('toast', {
      message: target ? `Added to "${target.name}"` : 'Added to playlist',
    });
  }

  removeTrackFromPlaylist(playlistId, trackIndex) {
    const playlists = this.state.get('playlists').map((pl) => {
      if (pl.id !== playlistId) return pl;
      const next = [...pl.trackIds];
      next.splice(trackIndex, 1);
      return { ...pl, trackIds: next };
    });
    this.savePlaylists(playlists);
  }

  moveTrackInPlaylist(playlistId, fromIndex, toIndex) {
    const playlists = this.state.get('playlists').map((pl) => {
      if (pl.id !== playlistId) return pl;
      if (toIndex < 0 || toIndex >= pl.trackIds.length) return pl;
      const next = [...pl.trackIds];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return { ...pl, trackIds: next };
    });
    this.savePlaylists(playlists);
  }

  getPlaylistTracks(playlist) {
    if (!playlist) return [];
    const map = new Map(this.state.get('tracks').map((t) => [t.id, t]));
    return playlist.trackIds.map((id) => map.get(id)).filter(Boolean);
  }

  savePlaylists(playlists) {
    this.state.setState({ playlists });
    storageService.set(STORAGE_KEYS.PLAYLISTS, playlists);
  }
}
