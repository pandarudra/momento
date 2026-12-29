import { IslandView } from './components/island-view.js';
import { DEFAULT_THEME } from './themes.js';

/** Always-on-top desktop window. The main window owns playback; this one mirrors it over Tauri events. */
const tauri = window.__TAURI__;
const invoke = async (cmd, args) => {
  try {
    await tauri?.core?.invoke(cmd, args);
  } catch (err) {
    console.error(`${cmd} failed`, err);
  }
};
const send = (type, extra = {}) => invoke('island_action', { payload: { type, ...extra } });
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 24)));

const view = new IslandView(document.getElementById('island-root'), {
  onAction: (type, detail) => {
    if (type === 'open') invoke('focus_main');
    else if (type === 'hide') invoke('hide_island').then(() => send('closed'));
    else if (type === 'seek') send('seek', { seconds: detail });
    else if (type === 'mode') send('setMode', { mode: detail });
    else send(type);
  },
  extras: [
    { id: 'open', label: 'Open Momento' },
    { id: 'hide', label: 'Hide island' },
  ],
  onResize: async (mode) => {
    await invoke('show_island', { mode, reposition: false, dpr: devicePixelRatio });
    await nextFrame();
  },
  onDrag: () => tauri?.window?.getCurrentWindow().startDragging(),
});

await tauri?.event?.listen('momento://island-state', ({ payload }) => {
  if (!('title' in payload)) {
    view.setTime(payload.currentTime, payload.duration);
    return;
  }
  const { theme, artHue, artChroma, artworkDataUrl, currentTime, duration, windowClosed, ...rest } = payload;
  const root = document.documentElement;
  root.dataset.theme = theme || DEFAULT_THEME;
  root.style.setProperty('--art-h', artHue ?? 250);
  root.style.setProperty('--art-c', artChroma ?? 1);
  view.$('[data-act=hide]').textContent = windowClosed ? 'Quit Momento' : 'Hide island';
  view.update({ ...rest, art: artworkDataUrl || '', currentTime, duration });
});

send('ready');
