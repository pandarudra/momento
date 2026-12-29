import { escapeHtml, formatDuration } from '../utils/format-time.js';
import { icon, playGlyph } from '../utils/icons.js';
import { renderScrubber, setScrubber } from '../utils/scrubber.js';

const SIZE_ORDER = ['minimal', 'compact', 'expanded'];
const NEXT_ON_CLICK = { minimal: 'compact', compact: 'expanded', expanded: 'compact' };
const PEEK_MS = 2600;
const MORPH_MS = 320; // a little longer than --dur in playback.css

/**
 * The Dynamic Island itself, with no idea where it lives. The app, the desktop window,
 * the pop-out and the landing page each mount one and handle `onAction`.
 *
 * The DOM is built once and then patched; rebuilding it would cancel the morph.
 */
export class IslandView {
  /**
   * @param {HTMLElement} root
   * @param {object} o
   * @param {(type: string, detail?: any) => void} o.onAction play, next, prev, shuffle, repeat, seek, mode, open, or an extra's id
   * @param {{id: string, label: string}[]} [o.extras] text buttons along the bottom of the expanded size
   * @param {(mode: string) => any} [o.onResize] lets a native window grow before, and shrink after, the morph
   * @param {() => void} [o.onDrag] called when the pill is dragged instead of clicked
   * @param {boolean} [o.fill] fill the window instead of floating as a pill
   */
  constructor(root, { onAction, extras = [], onResize, onDrag, fill = false }) {
    this.onAction = onAction;
    this.onResize = onResize;
    this.state = { mode: 'compact', finish: 'theme', title: '', artist: '', art: '' };
    this.scrubbing = false;

    const el = root.ownerDocument.createElement('div');
    el.className = `island${fill ? ' island--fill' : ''}`;
    el.dataset.mode = fill ? 'expanded' : 'compact';
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', 'Mini player');
    const btn = (act, label, body) =>
      `<button type="button" class="island__part island__btn island__btn--${act}" data-act="${act}" aria-label="${label}" title="${label}">${body}</button>`;
    el.innerHTML = `
      <div class="island__glow"></div>
      <button type="button" class="island__hit" data-act="hit"></button>
      <button type="button" class="island__part island__art" data-act="open" aria-label="Open Now Playing"></button>
      <div class="island__part island__text"><span class="island__title"></span><span class="island__artist"></span></div>
      <span class="island__part eq-bars" aria-hidden="true"><span></span><span></span><span></span><span></span></span>
      ${btn('shuffle', 'Shuffle', icon('shuffle'))}
      ${btn('prev', 'Previous track', icon('prev'))}
      ${btn('play', 'Play', `<span class="island__ring"></span>${playGlyph(false)}`)}
      ${btn('next', 'Next track', icon('next'))}
      ${btn('repeat', 'Repeat', icon('repeat'))}
      <div class="island__part island__seek">
        <span data-cur>0:00</span>${renderScrubber({ label: 'Seek' })}<span data-dur>0:00</span>
      </div>
      <div class="island__part island__corner">
        <button type="button" class="island__btn" data-act="minimal" aria-label="Shrink to indicator" title="Shrink to indicator">${icon('minimize')}</button>
        <button type="button" class="island__btn" data-act="compact" aria-label="Collapse" title="Collapse">${icon('arrowUp')}</button>
      </div>
      <div class="island__part island__foot">
        ${extras.map((x) => `<button type="button" data-act="${x.id}">${x.label}</button>`).join('')}
      </div>`;
    root.append(el);
    this.el = el;
    this.$ = (s) => el.querySelector(s);
    this.range = this.$('.scrubber__input');

    let dragFrom = null;
    let dragged = false;
    el.addEventListener('pointerdown', (e) => {
      dragged = false;
      dragFrom = onDrag && !e.target.closest('.island__btn, .island__foot, .island__seek') ? [e.clientX, e.clientY] : null;
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragFrom || Math.hypot(e.clientX - dragFrom[0], e.clientY - dragFrom[1]) < 5) return;
      dragFrom = null;
      dragged = true;
      onDrag();
    });
    el.addEventListener('pointerup', () => (dragFrom = null));

    el.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act || dragged) return;
      const mode = this.el.dataset.mode;
      // Artwork only opens Now Playing at full size; in the pills it is part of the tap target.
      if (act === 'hit' || (act === 'open' && mode !== 'expanded')) this.requestMode(NEXT_ON_CLICK[mode]);
      else if (act === 'minimal' || act === 'compact') this.requestMode(act);
      else this.onAction(act);
    });

    this.range.addEventListener('input', () => {
      this.scrubbing = true;
      this.setTime(Number(this.range.value), this.state.duration, true);
    });
    this.range.addEventListener('change', () => {
      this.scrubbing = false;
      this.onAction('seek', Number(this.range.value));
    });

    this.update(this.state);
  }

  requestMode(mode) {
    this.state.mode = mode;
    this.show(mode);
    this.onAction('mode', mode);
  }

  /** Changes size without telling the host; used directly by peek(). */
  async show(mode) {
    clearTimeout(this.peekTimer);
    clearTimeout(this.shrinkTimer);
    if (this.el.classList.contains('island--fill')) return;
    const from = this.el.dataset.mode;
    if (mode !== from && SIZE_ORDER.indexOf(mode) > SIZE_ORDER.indexOf(from)) await this.onResize?.(mode);
    else this.shrinkTimer = setTimeout(() => this.onResize?.(mode), MORPH_MS);
    this.el.dataset.mode = mode;
    this.syncLabels();
  }

  /** While shrunk, open briefly to announce a new track, then settle back. */
  async peek() {
    await this.show('compact');
    this.peekTimer = setTimeout(() => this.show(this.state.mode), PEEK_MS);
  }

  syncLabels() {
    const mode = this.el.dataset.mode;
    this.$('.island__hit').setAttribute('aria-label', mode === 'expanded' ? 'Collapse mini player' : 'Expand mini player');
    this.$('.island__art').tabIndex = mode === 'expanded' ? 0 : -1;
  }

  update(patch) {
    const prev = this.state;
    const s = (this.state = { ...prev, ...patch });
    const calm = this.el.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.el.dataset.finish = s.finish;
    this.$('.eq-bars').classList.toggle('is-playing', Boolean(s.isPlaying));
    this.$('.pp').classList.toggle('is-playing', Boolean(s.isPlaying));
    const play = this.$('.island__btn--play');
    play.title = s.isPlaying ? 'Pause' : 'Play';
    play.setAttribute('aria-label', play.title);
    const toggle = (name, on) => {
      const b = this.$(`.island__btn--${name}`);
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
      return b;
    };
    toggle('shuffle', Boolean(s.shuffle));
    const repeat = toggle('repeat', Boolean(s.repeat) && s.repeat !== 'off');
    if (s.repeat !== prev.repeat) repeat.innerHTML = icon(s.repeat === 'one' ? 'repeatOne' : 'repeat');

    if (s.title !== this.shownTitle || s.artist !== this.shownArtist) {
      const announce = this.shownTitle && s.title !== this.shownTitle;
      this.shownTitle = s.title;
      this.shownArtist = s.artist;
      this.$('.island__title').textContent = s.title;
      this.$('.island__title').parentElement.title = s.title;
      this.$('.island__artist').textContent = s.artist;
      if (announce && !calm) {
        for (const n of this.$('.island__text').children) {
          n.animate([{ opacity: 0, filter: 'blur(6px)' }, { opacity: 1, filter: 'blur(0)' }], { duration: 320, easing: 'ease-out' });
        }
      }
      if (announce && this.el.dataset.mode === 'minimal' && s.mode === 'minimal') this.peek();
    }

    if (s.art !== this.shownArt || !s.art) {
      const art = this.$('.island__art');
      this.shownArt = s.art;
      this.$('.island__glow').style.backgroundImage = s.art ? `url("${s.art}")` : '';
      if (s.art) {
        const img = art.ownerDocument.createElement('img');
        img.alt = '';
        img.draggable = false;
        img.src = s.art;
        const old = [...art.childNodes];
        art.append(img);
        const done = () => old.forEach((n) => n.remove());
        if (calm || !old.length) done();
        else img.animate([{ opacity: 0, transform: 'scale(1.25)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: 'ease-out' }).finished.then(done, done);
      } else {
        art.innerHTML = escapeHtml((s.title || 'M').trim().slice(0, 2).toUpperCase());
      }
    }

    if (patch.mode && patch.mode !== prev.mode) this.show(patch.mode);
    else this.syncLabels();
    this.setTime(s.currentTime, s.duration);
  }

  setTime(currentTime = 0, duration = 0, force = false) {
    this.state.currentTime = currentTime;
    this.state.duration = duration;
    if (this.scrubbing && !force) return;
    this.el.style.setProperty('--p', duration > 0 ? Math.min(1, currentTime / duration) : 0);
    setScrubber(this.range, currentTime, duration);
    this.$('[data-cur]').textContent = formatDuration(currentTime);
    this.$('[data-dur]').textContent = formatDuration(duration);
  }
}
