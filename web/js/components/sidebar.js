import { ROUTES } from '../config.js';
import { icon } from '../utils/icons.js';

export function renderSidebar(state) {
  const activeRoute = state.route || 'home';
  const trackCount = state.tracks?.length || 0;
  const favCount = state.favorites?.length || 0;
  const playlistCount = state.playlists?.length || 0;

  // Detail pages belong to their list, so keep that one lit.
  const section = { album: 'albums', artist: 'artists', playlist: 'playlists' }[activeRoute] || activeRoute;

  const badgeFor = (id) => {
    if (id === 'library' && trackCount > 0) return String(trackCount);
    if (id === 'favorites' && favCount > 0) return String(favCount);
    if (id === 'playlists' && playlistCount > 0) return String(playlistCount);
    return '';
  };

  const navItems = ROUTES.map((route) => {
    const badge = badgeFor(route.id);
    const active = section === route.id ? ' is-active' : '';
    return `
      <button
        type="button"
        class="nav-item${active}"
        data-route="${route.id}"
        aria-current="${activeRoute === route.id ? 'page' : 'false'}"
        title="${route.label}"
      >
        ${icon(route.icon)}
        <span class="nav-item__label">${route.label}</span>
        ${badge ? `<span class="nav-item__badge">${badge}</span>` : ''}
      </button>
    `;
  }).join('');

  return `
    <aside class="sidebar" aria-label="Primary navigation">
      <div class="sidebar__top">
        <div class="brand" data-tauri-drag-region="deep">
          <button type="button" class="brand__link" data-route="home" aria-label="Momento Home">
            ${icon('brand', 'brand__mark')}
            <span class="brand__name">Momento</span>
          </button>
          <button
            type="button"
            class="sidebar__collapse-btn"
            data-action="toggle-sidebar"
            aria-label="Toggle compact sidebar"
            title="Toggle sidebar"
          >
            ${icon('sidebar')}
          </button>
        </div>

        <nav class="sidebar__nav">
          ${navItems}
        </nav>
      </div>

      <div class="sidebar__footer">
        <button type="button" class="nav-item${activeRoute === 'settings' ? ' is-active' : ''}" data-route="settings" aria-current="${activeRoute === 'settings' ? 'page' : 'false'}" title="Settings">
          ${icon('settings')}
          <span class="nav-item__label">Settings</span>
        </button>
      </div>
    </aside>
  `;
}

export function renderMobileNav(state) {
  const activeRoute = state.route || 'home';
  const mobileRoutes = ROUTES.filter((r) => r.mobile);
  return `
    <nav class="mobile-nav" aria-label="Mobile navigation">
      ${mobileRoutes
        .map(
          (r) => `
          <button
            type="button"
            class="mobile-nav__item${activeRoute === r.id ? ' is-active' : ''}"
            data-route="${r.id}"
          >
            ${icon(r.icon)}
            <span>${r.label}</span>
          </button>
        `
        )
        .join('')}
    </nav>
  `;
}
