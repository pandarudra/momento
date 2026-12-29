import { icon } from '../utils/icons.js';

const BUTTONS = [
  ['minimize', 'Minimize', 'windowMinimize'],
  ['toggleMaximize', 'Maximize', 'windowMaximize'],
  ['close', 'Close', 'close'],
];

/**
 * The desktop window has no system title bar, so the app draws its own buttons in the theme's colours.
 * Empty space marked data-tauri-drag-region moves the window. macOS keeps its own buttons, laid over the page.
 */
export function mountWindowBar() {
  const win = window.__TAURI__?.window?.getCurrentWindow?.();
  if (!win) return;
  const root = document.documentElement;
  root.dataset.frame = /Mac/.test(navigator.platform) ? 'mac' : /Win/.test(navigator.platform) ? 'windows' : 'linux';
  if (root.dataset.frame === 'mac') return;

  const bar = document.createElement('div');
  bar.className = 'window-bar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Window');
  bar.innerHTML = BUTTONS.map(
    ([act, label, glyph]) =>
      `<button type="button" class="icon-btn window-bar__${act}" data-win="${act}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`
  ).join('');
  bar.addEventListener('click', (e) => {
    const act = e.target.closest('[data-win]')?.dataset.win;
    if (act) win[act]();
  });
  document.body.append(bar);

  const max = bar.querySelector('[data-win=toggleMaximize]');
  const sync = async () => {
    const on = await win.isMaximized();
    if (root.hasAttribute('data-maximized') === on) return;
    root.toggleAttribute('data-maximized', on);
    max.title = on ? 'Restore' : 'Maximize';
    max.setAttribute('aria-label', max.title);
    max.innerHTML = icon(on ? 'windowRestore' : 'windowMaximize');
  };
  win.onResized(sync);
  sync();
}
