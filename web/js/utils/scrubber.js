import { formatDuration } from './format-time.js';

const ratioOf = (value, max, min = 0) => (max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0);

/** Range slider with a visible track. `attrs` is trusted markup such as a data hook. */
export function renderScrubber({ value = 0, min = 0, max = 0, step = 0.25, label, attrs = '' }) {
  return `
    <div class="scrubber" style="--p:${ratioOf(value, max, min)}">
      <div class="scrubber__track"><div class="scrubber__fill"></div></div>
      <span class="scrubber__thumb"></span>
      <input type="range" class="scrubber__input" min="${min}" max="${max || 100}" step="${step}" value="${value}" aria-label="${label}" ${attrs} />
    </div>`;
}

/** Moves a slider without re-rendering it, so a drag in progress is never interrupted. */
export function setScrubber(input, value, max, { time = true } = {}) {
  if (!input) return;
  input.max = max || 100;
  input.value = value || 0;
  if (time) input.setAttribute('aria-valuetext', `${formatDuration(value)} of ${formatDuration(max)}`);
  input.parentElement.style.setProperty('--p', ratioOf(value, max, Number(input.min)));
}
