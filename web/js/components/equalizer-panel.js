import { BANDS, MAX_GAIN, PRESETS, presetOf } from '../core/equalizer.js';
import { icon } from '../utils/icons.js';
import { renderScrubber, setScrubber } from '../utils/scrubber.js';

const decibels = (v) => `${v > 0 ? '+' : ''}${v} dB`;
const side = (v) => (v === 0 ? 'Centre' : `${Math.round(Math.abs(v) * 100)}% ${v < 0 ? 'left' : 'right'}`);

const DIALS = {
  preamp: { label: 'Preamp', min: -MAX_GAIN, max: MAX_GAIN, step: 0.5, show: decibels, centred: true },
  balance: { label: 'Balance', min: -1, max: 1, step: 0.05, show: side, centred: true },
  speed: { label: 'Speed', min: 0.5, max: 2, step: 0.05, show: (v) => `${v}×` },
};

/** Everything that changes how a song sounds. The settings themselves live in AudioEngine.sound. */
export class EqualizerPanel {
  constructor({ engine, player }) {
    this.engine = engine;
    this.player = player;
    this.el = document.createElement('dialog');
    this.el.className = 'modal-card equalizer';
    this.el.setAttribute('aria-label', 'Equalizer');
    document.body.append(this.el);

    this.el.addEventListener('click', (e) => {
      if (e.target === this.el || e.target.closest('[data-eq-close]')) this.el.close();
      else if (e.target.closest('[data-eq-reset]')) this.set({ gains: PRESETS.Flat, preamp: 0, balance: 0, speed: 1 });
    });
    this.el.addEventListener('input', ({ target }) => {
      if (target.matches('[data-eq-on]')) {
        this.set({ on: target.checked });
      } else if (target.matches('[data-eq-preset]')) {
        this.set({ on: true, gains: PRESETS[target.value] });
      } else if (target.dataset.eqBand) {
        const gains = [...engine.sound.gains];
        gains[target.dataset.eqBand] = Number(target.value);
        this.set({ on: true, gains });
      } else if (target.dataset.eqDial) {
        const name = target.dataset.eqDial;
        // Speed works by itself. Touching anything else means the equalizer is wanted.
        this.set({ [name]: Number(target.value), ...(name === 'speed' ? {} : { on: true }) });
      }
    });
  }

  set(patch) {
    this.engine.setSound(patch);
    this.sync();
  }

  open() {
    if (this.el.open) return;
    this.render();
    this.sync();
    this.el.showModal();
  }

  sync() {
    const { sound } = this.engine;
    const $ = (s) => this.el.querySelector(s);
    const move = (input, value, text) => {
      setScrubber(input, value, Number(input.max), { time: false });
      input.setAttribute('aria-valuetext', text);
    };
    this.el.classList.toggle('is-off', !sound.on);
    $('[data-eq-on]').checked = sound.on;
    $('[data-eq-preset]').value = presetOf(sound.gains);
    sound.gains.forEach((gain, i) => {
      const input = $(`[data-eq-band="${i}"]`);
      move(input, gain, decibels(gain));
      input.closest('.eq-band').querySelector('output').textContent = gain > 0 ? `+${gain}` : gain;
    });
    for (const [name, dial] of Object.entries(DIALS)) {
      move($(`[data-eq-dial="${name}"]`), sound[name], dial.show(sound[name]));
      $(`[data-eq-value="${name}"]`).textContent = dial.show(sound[name]);
    }
  }

  render() {
    const hz = (f) => (f < 1000 ? `${f}` : `${f / 1000}k`);
    this.el.innerHTML = `
      <div class="modal-card__form">
        <div class="modal-card__head">
          <h2 class="section-heading">Equalizer</h2>
          <button type="button" class="icon-btn" data-eq-close aria-label="Close">${icon('close')}</button>
        </div>
        ${
          this.player.getCurrentTrack()?.youtubeId
            ? '<p class="secondary">This song plays inside YouTube’s own player, so only the speed changes. The rest applies to your files.</p>'
            : ''
        }
        <div class="equalizer__top">
          <label class="equalizer__switch"><input type="checkbox" role="switch" class="switch" data-eq-on /> On</label>
          <select class="select-field" data-eq-preset aria-label="Preset">
            <option value="" disabled hidden>Custom</option>
            ${Object.keys(PRESETS).map((name) => `<option>${name}</option>`).join('')}
          </select>
        </div>
        <div class="equalizer__bands" role="group" aria-label="Bands">
          ${BANDS.map(
            (f, i) => `
            <div class="eq-band is-centred">
              <output class="tnum" aria-hidden="true"></output>
              <div class="eq-band__slide">${renderScrubber({ min: -MAX_GAIN, max: MAX_GAIN, step: 0.5, label: `${hz(f)} hertz`, attrs: `data-eq-band="${i}"` })}</div>
              <span class="muted tnum" aria-hidden="true">${hz(f)}</span>
            </div>`
          ).join('')}
        </div>
        <div class="equalizer__dials">
          ${Object.entries(DIALS)
            .map(
              ([name, d]) => `
            <div class="eq-dial eq-dial--${name}${d.centred ? ' is-centred' : ''}">
              <span>${d.label}</span>
              ${renderScrubber({ min: d.min, max: d.max, step: d.step, label: d.label, attrs: `data-eq-dial="${name}"` })}
              <span class="muted tnum" data-eq-value="${name}"></span>
            </div>`
            )
            .join('')}
        </div>
        <div class="modal-card__actions">
          <button type="button" class="btn btn--secondary btn--sm" data-eq-reset>Reset</button>
        </div>
      </div>`;
  }
}
