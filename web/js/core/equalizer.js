export const BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const MAX_GAIN = 12;

const FLAT = BANDS.map(() => 0);
export const PRESETS = {
  Flat: FLAT,
  'Bass boost': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  'Treble boost': [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  Vocals: [-3, -2, -1, 1, 3, 4, 4, 2, 0, -1],
  Pop: [-1, 0, 1, 3, 4, 3, 1, 0, 0, 1],
  Rock: [5, 4, 2, 0, -1, -1, 1, 3, 4, 4],
  'Hip-hop': [6, 5, 3, 2, -1, -1, 1, 0, 2, 3],
  Electronic: [5, 4, 1, 0, -2, 1, 0, 2, 4, 5],
  Jazz: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
  Classical: [4, 3, 2, 1, 0, 0, 0, 2, 3, 3],
  Podcast: [-6, -4, -1, 1, 3, 4, 3, 1, -1, -3],
};

export const presetOf = (gains) =>
  Object.keys(PRESETS).find((name) => PRESETS[name].every((gain, i) => gain === gains[i])) || '';

const within = (value, min, max, fallback) => (Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback);

/** Settings as they came from storage or a slider, made safe to hand to the audio hardware. */
export function cleanSound(raw) {
  const { on, gains, preamp, balance, speed } = raw && typeof raw === 'object' ? raw : {};
  return {
    on: Boolean(on),
    gains: FLAT.map((zero, i) => within(gains?.[i], -MAX_GAIN, MAX_GAIN, zero)),
    preamp: within(preamp, -MAX_GAIN, MAX_GAIN, 0),
    balance: within(balance, -1, 1, 0),
    speed: within(speed, 0.5, 2, 1),
  };
}

/**
 * Shapes the sound of one <audio> element: preamp, ten bands, balance, then a limiter so boosts
 * don't crackle. Nothing is touched until the equalizer is first turned on; from then on the
 * element's sound can only come through here, so "off" is a straight wire.
 */
export class Equalizer {
  constructor(audio) {
    this.audio = audio;
    this.sound = cleanSound();
    this.loudness = 1;
    // Browsers keep audio processing asleep until something is played.
    audio.addEventListener('play', () => this.apply(this.sound));
  }

  setVolume(volume, muted) {
    this.loudness = muted ? 0 : volume;
    if (this.context) {
      this.output.gain.setTargetAtTime(this.loudness, this.context.currentTime, 0.015);
    } else {
      this.audio.volume = volume;
      this.audio.muted = muted;
    }
  }

  apply(sound) {
    this.sound = sound;
    if (!this.context) {
      if (!sound.on || this.audio.paused) return;
      this.build();
    }
    if (this.context.state !== 'running') this.context.resume();
    const glide = (param, value) => param.setTargetAtTime(value, this.context.currentTime, 0.015);
    glide(this.preamp.gain, 10 ** (sound.preamp / 20));
    this.filters.forEach((filter, i) => glide(filter.gain, sound.gains[i]));
    glide(this.panner.pan, sound.balance);
    if (this.isRouted === sound.on) return;
    this.isRouted = sound.on;
    this.source.disconnect();
    this.source.connect(sound.on ? this.preamp : this.output);
  }

  build() {
    const context = new AudioContext({ latencyHint: 'playback' });
    this.context = context;
    this.source = context.createMediaElementSource(this.audio);
    // WebKit on Linux ignores the element's own volume from here on and other browsers don't, so
    // the volume is set at the end of the chain instead.
    this.output = new GainNode(context, { gain: this.loudness });
    this.output.connect(context.destination);
    this.audio.volume = 1;
    this.audio.muted = false;
    // Always two channels: panning a mono song would otherwise make it quieter.
    this.preamp = new GainNode(context, { channelCount: 2, channelCountMode: 'explicit' });
    this.filters = BANDS.map((frequency, i) => {
      const type = i === 0 ? 'lowshelf' : i === BANDS.length - 1 ? 'highshelf' : 'peaking';
      return new BiquadFilterNode(context, { type, frequency, Q: 1.4 });
    });
    this.panner = new StereoPannerNode(context);
    const limiter = new DynamicsCompressorNode(context, { threshold: -1, knee: 0, ratio: 20, attack: 0.002, release: 0.1 });
    [this.preamp, ...this.filters, this.panner, limiter, this.output].reduce((from, to) => from.connect(to));
  }
}
