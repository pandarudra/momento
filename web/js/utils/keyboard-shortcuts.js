export function registerKeyboardShortcuts({
  player,
  library,
  searchOverlay,
  nowPlaying,
  queueDrawer,
  contextMenu,
  state,
}) {
  const isEditableTarget = (target) => {
    if (!target) return false;
    const tag = target.tagName;
    return (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      target.isContentEditable
    );
  };

  const handler = (e) => {
    const mod = e.ctrlKey || e.metaKey;

    if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (searchOverlay.isOpen()) searchOverlay.close();
      else searchOverlay.open();
      return;
    }

    if (e.key === 'Escape') {
      if (searchOverlay.isOpen()) {
        searchOverlay.close();
        return;
      }
      contextMenu.close();
      if (state.get('isNowPlayingOpen')) {
        nowPlaying.close();
        return;
      }
      if (state.get('isQueueOpen')) {
        queueDrawer.close();
      }
      return;
    }

    if (isEditableTarget(e.target)) return;

    if (e.code === 'Space') {
      e.preventDefault();
      player.togglePlay();
    } else if (mod && e.key === 'ArrowRight') {
      e.preventDefault();
      player.next(false);
    } else if (mod && e.key === 'ArrowLeft') {
      e.preventDefault();
      player.previous();
    } else if (!mod && e.key === 'ArrowRight') {
      e.preventDefault();
      player.seekBy(5);
    } else if (!mod && e.key === 'ArrowLeft') {
      e.preventDefault();
      player.seekBy(-5);
    } else if (!mod && e.key.toLowerCase() === 'm') {
      e.preventDefault();
      player.toggleMute();
    } else if (!mod && e.key.toLowerCase() === 'f') {
      const current = player.getCurrentTrack();
      if (current) {
        e.preventDefault();
        library.toggleFavorite(current.id);
      }
    }
  };

  document.addEventListener('keydown', handler);
  return () => document.removeEventListener('keydown', handler);
}
