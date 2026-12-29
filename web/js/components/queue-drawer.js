import { escapeHtml, formatDuration } from '../utils/format-time.js';
import { icon } from '../utils/icons.js';
import { renderArtwork } from './artwork.js';

export class QueueDrawer {
  constructor({ player, library, state }) {
    this.player = player;
    this.library = library;
    this.state = state;

    this.el = document.createElement('aside');
    this.el.className = 'queue-drawer';
    this.el.setAttribute('aria-label', 'Playback Queue');
    this.el.inert = true;
    document.body.appendChild(this.el);

    this.state.subscribe(
      ['isQueueOpen', 'queue', 'queueIndex', 'currentTrackId', 'isPlaying', 'tracks'],
      () => this.render()
    );
  }

  toggle() {
    this.state.setState({ isQueueOpen: !this.state.get('isQueueOpen') });
  }

  close() {
    this.state.setState({ isQueueOpen: false });
  }

  render() {
    const isOpen = Boolean(this.state.get('isQueueOpen'));
    this.el.classList.toggle('is-open', isOpen);
    this.el.inert = !isOpen;
    if (!isOpen) return;

    const queue = this.state.get('queue') || [];
    const queueIndex = this.state.get('queueIndex') || 0;
    const currentId = queue[queueIndex];
    const currentTrack = currentId ? this.library.getTrackById(currentId) : null;
    const upNext = queue.slice(queueIndex + 1).map((id, offset) => ({
      track: this.library.getTrackById(id),
      pos: queueIndex + 1 + offset,
    })).filter((item) => item.track);

    this.el.innerHTML = `
      <div class="queue-drawer__head">
        <div>
          <h2 class="section-heading">Queue</h2>
          <span class="muted" style="font-size:12px;">${queue.length} song${queue.length === 1 ? '' : 's'}</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          ${
            upNext.length > 0
              ? `<button type="button" class="btn btn--ghost btn--sm" data-qd="clear">Clear</button>`
              : ''
          }
          <button type="button" class="icon-btn" data-qd="close" aria-label="Close queue">${icon('close')}</button>
        </div>
      </div>

      <div class="queue-drawer__body">
        ${
          currentTrack
            ? `
          <div>
            <h3 class="queue-drawer__label">Now playing</h3>
            <div class="queue-item is-current">
              ${renderArtwork(currentTrack.artworkUrl, currentTrack.title, { className: 'queue-item__art' })}
              <div style="flex:1;min-width:0;">
                <div class="truncate" style="font-size:13px;font-weight:600;color:var(--accent);">${escapeHtml(currentTrack.title)}</div>
                <div class="truncate muted" style="font-size:12px;">${escapeHtml(currentTrack.artist)}</div>
              </div>
              <span class="tnum muted" style="font-size:11px;">${formatDuration(currentTrack.duration)}</span>
            </div>
          </div>
        `
            : ''
        }

        <div>
          <h3 class="queue-drawer__label">Up next</h3>
          ${
            upNext.length === 0
              ? `<p class="muted" style="font-size:13px;">Nothing after this. Right-click a song and choose Play next.</p>`
              : upNext
                  .map(
                    ({ track, pos }) => `
              <div class="queue-item" data-qd-jump="${pos}" role="button" tabindex="0" aria-label="Play ${escapeHtml(track.title)}">
                ${renderArtwork(track.artworkUrl, track.title, { className: 'queue-item__art' })}
                <div style="flex:1;min-width:0;">
                  <div class="truncate" style="font-size:13px;font-weight:500;">${escapeHtml(track.title)}</div>
                  <div class="truncate muted" style="font-size:12px;">${escapeHtml(track.artist)}</div>
                </div>
                <button type="button" class="icon-btn" data-qd-remove="${pos}" aria-label="Remove ${escapeHtml(track.title)} from queue">
                  ${icon('close')}
                </button>
              </div>
            `
                  )
                  .join('')
          }
        </div>
      </div>
    `;

    this.el.onkeydown = (e) => {
      if (e.key === 'Enter' && e.target.matches('[data-qd-jump]')) e.target.click();
    };

    this.el.onclick = (e) => {
      const btn = e.target.closest('[data-qd]');
      if (btn) {
        if (btn.dataset.qd === 'close') this.close();
        else if (btn.dataset.qd === 'clear') this.player.clearQueue();
        return;
      }

      const rem = e.target.closest('[data-qd-remove]');
      if (rem) {
        e.stopPropagation();
        this.player.removeFromQueue(Number(rem.dataset.qdRemove));
        return;
      }

      const jump = e.target.closest('[data-qd-jump]');
      if (jump) {
        this.player.loadQueueIndex(Number(jump.dataset.qdJump), true);
      }
    };
  }
}
