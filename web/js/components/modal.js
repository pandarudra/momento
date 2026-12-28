import { escapeHtml } from '../utils/format-time.js';
import { ISLAND_FINISHES, THEMES } from '../themes.js';
import { icon } from '../utils/icons.js';

export class ModalDialog {
  constructor() {
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'modal-backdrop';
    this.backdrop.hidden = true;
    document.body.appendChild(this.backdrop);

    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.backdrop.hidden) this.close();
    });
  }

  prompt({ title, label, initialValue = '', placeholder = '', confirmText = 'Save' }) {
    return new Promise((resolve) => {
      this.backdrop.innerHTML = `
        <form class="modal-card animate-pop" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
          <div class="modal-card__head">
            <h2 class="section-heading">${escapeHtml(title)}</h2>
            <button type="button" class="icon-btn" data-modal-close aria-label="Close">${icon('close')}</button>
          </div>
          <label style="display:flex;flex-direction:column;gap:8px;">
            <span class="secondary" style="font-size:13px;">${escapeHtml(label)}</span>
            <input
              type="text"
              class="input-field"
              value="${escapeHtml(initialValue)}"
              placeholder="${escapeHtml(placeholder)}"
              required
              maxlength="80"
            />
          </label>
          <div class="modal-card__actions">
            <button type="button" class="btn btn--secondary" data-modal-close>Cancel</button>
            <button type="submit" class="btn btn--primary">${escapeHtml(confirmText)}</button>
          </div>
        </form>
      `;

      this.backdrop.hidden = false;
      const input = this.backdrop.querySelector('input');
      const form = this.backdrop.querySelector('form');
      input.focus();
      input.select();

      const finish = (val) => {
        this.close();
        resolve(val);
      };

      this.backdrop.querySelectorAll('[data-modal-close]').forEach((btn) => {
        btn.addEventListener('click', () => finish(null));
      });

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        finish(input.value.trim());
      });
    });
  }

  showShortcuts() {
    const shortcuts = [
      ['Space', 'Play or pause'],
      ['← / →', 'Skip 5 seconds back or forward'],
      ['Ctrl →', 'Next track'],
      ['Ctrl ←', 'Previous track'],
      ['Ctrl K', 'Search'],
      ['M', 'Mute or unmute'],
      ['F', 'Favorite the current song'],
      ['Esc', 'Close whatever is open'],
    ];

    this.backdrop.innerHTML = `
      <div class="modal-card animate-pop" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <div class="modal-card__head">
          <h2 class="section-heading">Keyboard shortcuts</h2>
          <button type="button" class="icon-btn" data-modal-close aria-label="Close">${icon('close')}</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${shortcuts
            .map(
              ([key, desc]) => `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
              <span class="secondary" style="font-size:13px;">${escapeHtml(desc)}</span>
              <span class="kbd">${escapeHtml(key)}</span>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `;
    this.backdrop.hidden = false;
    this.backdrop
      .querySelectorAll('[data-modal-close]')
      .forEach((btn) => btn.addEventListener('click', () => this.close()));
  }

  showAppearance({ theme, finish, onTheme, onFinish }) {
    this.backdrop.innerHTML = `
      <div class="modal-card modal-card--wide animate-pop" role="dialog" aria-modal="true" aria-label="Appearance">
        <div class="modal-card__head">
          <h2 class="section-heading">Appearance</h2>
          <button type="button" class="icon-btn" data-modal-close aria-label="Close">${icon('close')}</button>
        </div>
        <fieldset class="theme-grid">
          <legend class="sr-only">Theme</legend>
          ${THEMES.map(
            (t) => `
            <label class="theme-card">
              <input type="radio" name="theme" value="${t.id}" ${t.id === theme ? 'checked' : ''} />
              <span class="theme-card__preview" data-theme="${t.id}" aria-hidden="true">
                <span class="theme-card__island"></span>
                <span class="theme-card__word">Aa</span>
                <span class="theme-card__dot"></span>
                <span class="theme-card__bar"></span>
              </span>
              <span class="theme-card__name">${t.name}</span>
              <span class="theme-card__note">${t.note}</span>
            </label>`
          ).join('')}
        </fieldset>
        <fieldset class="finish-row">
          <legend>Dynamic Island</legend>
          <div class="segmented">
            ${ISLAND_FINISHES.map(
              (f) => `
              <label class="segmented__btn">
                <input type="radio" name="finish" value="${f.id}" ${f.id === finish ? 'checked' : ''} />${f.name}
              </label>`
            ).join('')}
          </div>
        </fieldset>
      </div>
    `;
    this.backdrop.hidden = false;
    const card = this.backdrop.firstElementChild;
    card.querySelector('[data-modal-close]').addEventListener('click', () => this.close());
    card.addEventListener('change', (e) => {
      if (e.target.name === 'finish') return onFinish(e.target.value);
      const r = e.target.closest('.theme-card').getBoundingClientRect();
      onTheme(e.target.value, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
    });
    card.querySelector('[name="theme"]:checked')?.focus();
  }

  showAddMusic({ onSelectFiles, onSelectFolder }) {
    this.backdrop.innerHTML = `
      <div class="modal-card animate-pop" role="dialog" aria-modal="true" aria-label="Add music">
        <div class="modal-card__head">
          <h2 class="section-heading">Add music</h2>
          <button type="button" class="icon-btn" data-modal-close aria-label="Close">${icon('close')}</button>
        </div>
        <p class="secondary" style="font-size:13px;line-height:1.55;">
          MP3, WAV, FLAC, OGG and M4A all work. You can also drop files anywhere on the window.${
            window.__TAURI__ ? ' <strong>Files you choose here are moved out of their current folder and into Momento’s own.</strong>' : ''
          }
        </p>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <button type="button" class="btn btn--primary" data-add-choice="files">
            ${icon('music')} <span>Choose files</span>
          </button>
          <button type="button" class="btn btn--secondary" data-add-choice="folder">
            ${icon('folder')} <span>Choose a folder</span>
          </button>
        </div>
      </div>
    `;
    this.backdrop.hidden = false;
    this.backdrop
      .querySelectorAll('[data-modal-close]')
      .forEach((btn) => btn.addEventListener('click', () => this.close()));

    this.backdrop.querySelector('[data-add-choice="files"]')?.addEventListener('click', () => {
      this.close();
      onSelectFiles();
    });
    this.backdrop.querySelector('[data-add-choice="folder"]')?.addEventListener('click', () => {
      this.close();
      onSelectFolder();
    });
  }

  close() {
    this.backdrop.hidden = true;
    this.backdrop.innerHTML = '';
  }
}
