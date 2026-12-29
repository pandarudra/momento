export function registerKeyboardShortcuts({
  player,
  library,
  searchOverlay,
  nowPlaying,
  queueDrawer,
  contextMenu,
  state,
}) {
  // :focus-visible turns on with any key press, so remember how focus really got there.
  let tabbed = false;
  document.addEventListener('pointerdown', () => (tabbed = false), true);

  /** Whether the focused control needs this key itself: typing, moving a slider, pressing a button. */
  const isTaken = (target, key) => {
    if (target.matches?.('input[type="range"]')) return key.startsWith('Arrow');
    if (target.matches?.('input, textarea, select') || target.isContentEditable) return true;
    // Space presses a button reached with Tab. After a mouse click it goes on meaning play or pause.
    return key === ' ' && tabbed && Boolean(target.closest?.('button, [role="button"]'));
  };

  const handler = (e) => {
    if (e.key === 'Tab') tabbed = true;
    if (document.querySelector('dialog.modal-card[open]')) return; // a question is waiting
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

    if (isTaken(e.target, e.key)) return;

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
