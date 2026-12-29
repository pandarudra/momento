const { THEMES, IslandView } = window.Momento;
const $ = (s) => document.querySelector(s);
const root = document.documentElement;

/* ---------- Downloads ---------- */
const REPO = root.dataset.repo;
const released = !REPO.startsWith('OWNER/');
const SYSTEMS = { mac: 'Mac', windows: 'Windows', linux: 'Linux' };

const ua = navigator.userAgent;
const phone = /Android|iPhone|iPad/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1);
const yours = /Win/.test(ua) ? 'windows' : /Mac/.test(ua) ? 'mac' : 'linux';

if (phone) {
  $('#get span').textContent = 'See downloads';
  $('#get use').setAttribute('href', '#i-down');
  delete $('#get').dataset.os;
} else {
  $('#get').dataset.os = yours;
  $('#get span').textContent = `Download for ${SYSTEMS[yours]}`;
  $('#get use').setAttribute('href', `#os-${yours}`);
  $(`#also [data-os="${yours}"]`).remove();
  $(`[data-system="${yours}"] .files`).classList.add('is-yours');
}

const notYet = () => ($('#status').textContent = 'The first release is on its way. Downloads will open here.');
if (released) {
  const github = `https://github.com/${REPO}`;
  $('[data-repo-name]').textContent = REPO;
  document.querySelectorAll('[data-gh]').forEach((a) => (a.href = github));
  document.querySelectorAll('[data-file], [data-os]').forEach((a) => (a.href = `${github}/releases/latest`));
  // Point straight at the installers. If this fails, the links above still open the release page.
  fetch(`https://api.github.com/repos/${REPO}/releases/latest`)
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then(({ assets, tag_name }) => {
      document.querySelectorAll('[data-file]').forEach((a) => {
        const file = assets.find((f) => new RegExp(a.dataset.file).test(f.name));
        if (file) a.href = file.browser_download_url;
        else a.hidden = true;
      });
      document.querySelectorAll('[data-os]').forEach((a) => {
        a.href = $(`[data-system="${a.dataset.os}"] [data-file]`).href;
      });
      $('#status').textContent = `Latest version: ${tag_name.replace(/^v/, '')}`;
    })
    .catch((status) => status === 404 && notYet());
} else {
  document.querySelectorAll('[data-file], [data-os]').forEach((a) => a.addEventListener('click', notYet));
}

/* ---------- Themes ---------- */
$('#themes').insertAdjacentHTML(
  'beforeend',
  THEMES.map((t) => `<label class="chip"><input type="radio" name="theme" value="${t.id}" /><i data-theme="${t.id}"></i>${t.name}</label>`).join('')
);
function wear(id) {
  root.dataset.theme = id;
  $('meta[name="theme-color"]').content = THEMES.find((t) => t.id === id).bar;
  $('#shot').src = `assets/shots/${id}.webp`;
  $(`#themes [value="${id}"]`).checked = true;
}
$('#themes').addEventListener('change', async (e) => {
  const id = e.target.value;
  const next = new Image();
  next.src = `assets/shots/${id}.webp`;
  await next.decode().catch(() => {});
  if (!e.target.checked) return; // a newer choice won while the picture loaded
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return wear(id);
  const r = e.target.closest('.chip').getBoundingClientRect();
  const [x, y] = [r.left + 22, r.top + 22];
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  document.startViewTransition(() => wear(id)).ready.then(
    () => root.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] }, { duration: 560, easing: 'cubic-bezier(0.3, 0, 0.2, 1)', pseudoElement: '::view-transition-new(root)' }),
    () => {}
  );
});

/* ---------- The island, with a small synth behind it ---------- */
const SONGS = [
  { title: 'Night Bus Home', artist: 'The Late Fares', art: 'night-bus', hue: 84, duration: 96, beat: 0.27, wave: 'triangle', chords: [[57, 60, 64, 67], [53, 57, 60, 64], [48, 55, 60, 64], [55, 59, 62, 67]] },
  { title: 'Low Tide', artist: 'Marigold Pier', art: 'low-tide', hue: 185, duration: 120, beat: 0.36, wave: 'sine', chords: [[50, 57, 62, 66], [55, 59, 62, 69], [47, 54, 62, 66], [57, 61, 64, 69]] },
  { title: 'Second Summer', artist: 'Kite Weather', art: 'second-summer', hue: 48, duration: 84, beat: 0.21, wave: 'triangle', chords: [[52, 59, 64, 68], [57, 61, 64, 69], [49, 56, 61, 64], [59, 63, 66, 71]] },
  { title: 'Small Rooms', artist: 'Hallway Choir', art: 'small-rooms', hue: 5, duration: 108, beat: 0.31, wave: 'sine', chords: [[53, 60, 65, 69], [50, 57, 62, 65], [58, 62, 65, 70], [48, 55, 64, 67]] },
];
const PATTERN = [0, 2, 1, 3, 2, 1, 3, 2];
let index = 0;
let playing = false;
let shuffle = false;
let repeat = 'off';
let position = 0;
let last = 0;
let step = -1;
let audio;
const views = [];

function note(midi, song, when, level, length) {
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = song.wave;
  osc.frequency.value = 440 * 2 ** ((midi - 69) / 12);
  gain.gain.setValueAtTime(0, when);
  gain.gain.linearRampToValueAtTime(level, when + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + length);
  osc.connect(gain).connect(audio.master);
  osc.start(when);
  osc.stop(when + length);
}

function tick() {
  if (!playing) return;
  const now = performance.now();
  position += (now - last) / 1000;
  last = now;
  const song = SONGS[index];
  if (position >= song.duration) return repeat === 'one' ? ((position = 0), (step = -1)) : change(1);
  const s = Math.floor(position / song.beat);
  if (s !== step) {
    step = s;
    const chord = song.chords[Math.floor(s / 8) % 4];
    note(chord[PATTERN[s % 8]] + 12, song, audio.currentTime, 0.11, song.beat * 4);
    if (s % 8 === 0) note(chord[0] - 12, song, audio.currentTime, 0.16, song.beat * 8);
  }
  views.forEach((v) => v.setTime(position, song.duration));
}
setInterval(tick, 40);

function sync() {
  const song = SONGS[index];
  root.style.setProperty('--art-h', song.hue);
  views.forEach((v) =>
    v.update({ title: song.title, artist: song.artist, art: `assets/covers/${song.art}.svg`, isPlaying: playing, shuffle, repeat, currentTime: position, duration: song.duration })
  );
}
function setPlaying(on) {
  if (on && !audio) {
    audio = new AudioContext();
    audio.master = audio.createGain();
    audio.master.connect(audio.destination);
  }
  audio?.[on ? 'resume' : 'suspend']();
  playing = on;
  last = performance.now();
  sync();
}
function change(by) {
  index = shuffle && by > 0 ? (index + 1 + Math.floor(Math.random() * (SONGS.length - 1))) % SONGS.length : (index + by + SONGS.length) % SONGS.length;
  position = 0;
  step = -1;
  sync();
}
const actions = {
  play: () => setPlaying(!playing),
  next: () => change(1),
  prev: () => (position > 3 ? ((position = 0), (step = -1), sync()) : change(-1)),
  shuffle: () => ((shuffle = !shuffle), sync()),
  repeat: () => ((repeat = { off: 'all', all: 'one', one: 'off' }[repeat]), sync()),
  seek: (s) => ((position = s), (step = -1), sync()),
  download: () => $('#download').scrollIntoView(),
};
const mount = (el, mode) => {
  const v = new IslandView(el, { onAction: (type, detail) => actions[type]?.(detail), extras: [{ id: 'download', label: 'Get Momento' }] });
  v.update({ mode });
  v.el.dataset.mode = mode;
  views.push(v);
  return v;
};
const dock = mount($('#island'), 'compact');
document.querySelectorAll('.slot').forEach((el) => mount(el, el.dataset.size));
const fold = () => dock.state.mode === 'expanded' && dock.requestMode('compact');
document.addEventListener('pointerdown', (e) => !$('#island').contains(e.target) && fold());
document.addEventListener('keydown', (e) => e.key === 'Escape' && fold());

wear('midnight');
sync();
