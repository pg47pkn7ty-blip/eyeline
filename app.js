// app.js: the screens. Rules live in prompter.js, the camera in camera.js, storage in db.js.

import * as p from './prompter.js';
import * as db from './db.js';
import { Camera, supported } from './camera.js';

/* ================= Small helpers ================= */

const SVG = 'http://www.w3.org/2000/svg';
function build(node, props, children) {
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (['value', 'checked', 'disabled', 'hidden', 'muted', 'playsInline', 'src'].includes(key)) node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
const h = (tag, props, ...children) => build(document.createElement(tag), props, children);
const ICONS = { back: 'M15 5l-7 7 7 7', tune: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5', close: 'M6 6l12 12M18 6 6 18' };
const icon = (name) => build(document.createElementNS(SVG, 'svg'), { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [build(document.createElementNS(SVG, 'path'), { d: ICONS[name] }, [])]);
const view = document.getElementById('view');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const when = (at) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(at));
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

let toastTimer = 0;
function toast(text, label = null, act = null, stay = false) {
  const box = document.getElementById('toast');
  clearTimeout(toastTimer);
  box.replaceChildren(h('span', {}, text), ...(act ? [h('button', { type: 'button', onclick: () => { box.hidden = true; act(); } }, label)] : []));
  box.hidden = false;
  if (!stay) toastTimer = setTimeout(() => { box.hidden = true; }, act ? 7000 : 4500);
}
const hideToast = () => { document.getElementById('toast').hidden = true; };

let settings = p.defaults();
const saveSettings = (changes) => { settings = p.cleanSettings({ ...settings, ...changes }); return db.setMeta('settings', settings).catch(() => {}); };
const params = new URLSearchParams(location.search);
/** ?piece=10 makes short pieces, to try the joining without a five minute recording. */
const PIECE = Number(params.get('piece')) >= 3 ? { ...p.PIECE, seconds: Number(params.get('piece')), latest: Number(params.get('piece')) * 1.5 } : p.PIECE;

const go = (route) => { if (location.hash === `#/${route}`) render(); else location.hash = `#/${route}`; };
let leave = null; // work to do before the next screen opens
let turn = 0;
async function render() {
  const mine = turn += 1;
  hideToast();
  await leave?.();
  leave = null;
  if (mine !== turn) return;
  const [name, id] = location.hash.replace(/^#\//, '').split('/');
  const screen = { script: scriptView, camera: cameraView, take: takeView }[name] || homeView;
  document.body.classList.toggle('studio', screen === cameraView);
  const nodes = await screen(id, () => mine === turn);
  if (mine !== turn || !nodes) return;
  view.replaceChildren(...[nodes].flat().filter(Boolean));
  scrollTo(0, 0);
  view.focus({ preventScroll: true });
}

/* ================= Home ================= */

const isBullets = (script) => script.mode === 'bullets';
function lengthText(script) {
  if (isBullets(script)) return plural(p.parsePoints(script.text).length, 'point');
  const words = p.countWords(script.text);
  return words ? `${plural(words, 'word')}, ${p.duration(p.secondsFor(words, settings.wpm))}` : 'Empty';
}
const takeBytes = (take) => take.parts.reduce((sum, part) => sum + part.bytes, 0);
const shapeName = (take) => (take.tall ? 'Reel' : 'YouTube');

async function homeView() {
  const [scripts, takes] = await Promise.all([db.allScripts(), db.allTakes()]);
  const create = () => go(`script/${newId()}`);
  return [
    h('div', { class: 'masthead' }, h('h1', {}, 'Eyeline'), scripts.length ? h('button', { type: 'button', class: 'primary', onclick: create }, 'New script') : null),
    scripts.length ? h('ul', { class: 'sheets' }, scripts.map((script) => h('li', {}, h('button', { type: 'button', class: 'sheet-row', onclick: () => go(`script/${script.id}`) },
      h('b', {}, script.title || 'Untitled'), h('span', { class: 'start' }, script.text.slice(0, 160)), h('span', { class: 'small' }, lengthText(script))))))
      : h('div', { class: 'empty' }, h('p', {}, 'Paste a script, then record yourself reading it. The script is never in the video.'), h('div', { class: 'stack' }, h('button', { type: 'button', class: 'primary wide', onclick: create }, 'New script'))),
    takes.length ? [h('h2', {}, `Recordings, ${p.megabytes(takes.reduce((sum, take) => sum + takeBytes(take), 0))}`),
      h('ul', { class: 'reels' }, takes.map((take) => h('li', {}, h('button', { type: 'button', onclick: () => go(`take/${take.id}`) }, h('span', { class: `shape${take.tall ? '' : ' wide-shape'}`, 'aria-hidden': 'true' }),
        h('span', {}, h('b', {}, take.title), h('span', { class: 'small quiet' }, `${shapeName(take)}, ${p.duration(take.seconds)}, ${when(take.at)}`))))))] : null,
    h('p', { class: 'small quiet facts' }, 'Everything stays on this device. Deleting the app deletes scripts and recordings.'),
  ].flat();
}

/* ================= Script ================= */

async function scriptView(id) {
  const saved = await db.getScript(id);
  const script = saved || { id, title: '', text: '', mode: 'script', updated: Date.now() };
  let changed = false;
  let timer = 0;
  const save = async () => {
    clearTimeout(timer);
    if (!changed) return;
    changed = false;
    script.updated = Date.now();
    if (script.title.trim() || script.text.trim()) await db.putScript({ ...script, title: script.title.trim() }).catch(() => toast('Not saved. The device may be out of space.'));
  };
  leave = save;
  const facts = h('p', { class: 'facts', role: 'status' });
  const record = h('button', { type: 'button', class: 'primary wide', onclick: async () => { await save(); go(`camera/${id}`); } }, 'Open camera');
  const show = () => {
    const cues = isBullets(script) ? p.parsePoints(script.text).flatMap((x) => x.cues).length : p.parseScript(script.text).blocks.flat().filter((x) => x.cue).length;
    const has = isBullets(script) ? p.parsePoints(script.text).length : p.countWords(script.text);
    facts.textContent = has ? `${lengthText(script)}${isBullets(script) ? '' : ` at ${settings.wpm} words a minute`}${cues ? `, ${plural(cues, 'cue')}` : ''}` : 'Nothing to read yet.';
    record.disabled = !has;
  };
  const edit = (key) => (event) => { script[key] = event.target.value; changed = true; show(); clearTimeout(timer); timer = setTimeout(save, 500); };
  const text = h('textarea', { value: script.text, oninput: edit('text'), placeholder: 'Type or paste your script', spellcheck: 'true' });
  const modes = h('div', { class: 'choice', role: 'group', 'aria-label': 'How to show it' });
  const drawModes = () => modes.replaceChildren(...[['script', 'Full script'], ['bullets', 'Bullets']].map(([mode, name]) => h('button', { type: 'button', 'aria-pressed': String((script.mode || 'script') === mode),
    onclick: () => { script.mode = mode; changed = true; drawModes(); show(); save(); } }, name)));
  drawModes();
  show();
  return [
    h('div', { class: 'masthead' }, h('button', { type: 'button', class: 'plain', onclick: () => go('') }, icon('back'), 'Scripts'),
      saved ? h('button', { type: 'button', class: 'plain', onclick: async () => { clearTimeout(timer); changed = false; await db.deleteScript(id); await go(''); setTimeout(() => toast('Script deleted', 'Undo', async () => { await db.putScript(script); render(); }), 150); } }, 'Delete') : null),
    modes,
    h('label', { class: 'field' }, 'Title', h('input', { type: 'text', value: script.title, maxlength: '80', oninput: edit('title'), placeholder: 'Used for the file name' })),
    h('label', { class: 'field' }, 'Script', text),
    facts,
    h('p', { class: 'small quiet facts' }, 'Cues in square brackets are shown in yellow and not counted: [show: McBurney point]. In Bullets, each line is one point.'),
    h('div', { class: 'stack' }, record),
  ];
}

/* ================= Prompter ================= */

/** The text on the glass. Script mode scrolls by pace; bullet mode shows one point at a time. */
class Prompter {
  constructor(script, onvisit, oncue) {
    this.script = script;
    this.bullets = isBullets(script);
    this.data = this.bullets ? null : p.parseScript(script.text);
    this.points = this.bullets ? p.parsePoints(script.text) : null;
    this.lines = this.bullets ? this.points.map((x) => x.text || x.cues.join(', ')) : this.data.sentences.map((x) => x.text);
    this.at = 0;
    this.point = 0;
    this.playing = false;
    this.onvisit = onvisit;
    this.oncue = oncue;
    this.glass = h('div', { class: 'glass' });
    this.body = this.bullets ? h('div', { class: 'point' }) : h('div', { class: 'text' });
    this.mark = this.bullets ? null : h('div', { class: 'mark' });
    this.hold = h('div', { class: 'hold', hidden: true });
    this.node = h('div', { class: 'prompt', role: 'button', tabindex: '0', 'aria-label': this.bullets ? 'Script. Tap for the next point' : 'Script. Tap to scroll or pause, drag to move' }, this.glass, this.body, this.mark, this.hold);
    if (!this.bullets) this.fill();
    this.node.addEventListener('pointerdown', (event) => this.press(event));
    this.node.addEventListener('keydown', (event) => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); this.tap(); } });
    this.last = 0;
    this.frame = requestAnimationFrame((time) => this.tick(time));
  }

  fill() {
    this.pieces = [];
    for (const block of this.data.blocks) {
      const line = h('p');
      for (const piece of block) {
        const node = h('span', piece.cue ? { class: 'cue' } : {}, piece.cue || piece.word);
        this.pieces.push({ ...piece, node, weight: piece.cue ? 1 : p.weight(piece.word) });
        line.append(node, ' ');
      }
      this.body.append(line);
    }
    const total = this.pieces.reduce((sum, piece) => sum + piece.weight, 0) || 1;
    let sum = 0;
    for (const piece of this.pieces) { piece.at = sum / total; sum += piece.weight; }
    this.seconds = p.secondsFor(this.data.words, 1);
  }

  /** Measures the lines again after the size or shape changed. */
  layout({ left, top, width, height, size, dark, middle }) {
    Object.assign(this.node.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, fontSize: `${size}px` });
    this.glass.style.opacity = String(dark / 100);
    if (this.bullets) { this.body.style.justifyContent = middle ? 'center' : 'flex-start'; this.draw(); return; }
    const row = size * 1.35;
    this.eye = middle ? (height - row) / 2 : 6;
    this.mark.style.top = `${this.eye + row / 2 - 7}px`;
    const lines = [];
    for (const piece of this.pieces) {
      const y = piece.node.offsetTop + piece.node.offsetHeight / 2;
      const last = lines.at(-1);
      if (last && Math.abs(last.middle - y) < size * 0.6) last.weight += piece.weight;
      else lines.push({ middle: y, top: y - row / 2, weight: piece.weight });
    }
    this.track = p.makeTrack(lines, lines.length ? lines.at(-1).top + row : 0);
    this.row = row;
    this.draw();
  }

  get word() { let word = 0; for (const piece of this.pieces) { if (piece.at > this.at + 1e-6) break; if (piece.spoken) word = piece.i; } return word; }
  get line() { return this.bullets ? this.point : Math.max(0, this.data.sentences.findLastIndex((x) => x.first <= this.word)); }
  get ended() { return this.bullets ? this.point >= this.points.length - 1 : this.at >= 0.999; }

  draw() {
    if (this.bullets) {
      const [now, next] = [this.points[this.point], this.points[this.point + 1]];
      this.body.replaceChildren(h('div', { class: 'number' }, `${this.point + 1} of ${this.points.length}`), h('div', {}, now.text), ...now.cues.map((cue) => h('div', { class: 'cue' }, cue)), next ? h('div', { class: 'next' }, next.text || next.cues.join(', ')) : '');
    } else if (this.track) this.body.style.transform = `translateY(${(this.eye - this.track.yAt(this.at)).toFixed(2)}px)`;
  }

  tick(time) {
    const passed = Math.min(0.25, (time - this.last) / 1000);
    this.last = time;
    if (this.playing && !this.bullets && !this.dragging && time >= (this.resumeAt || 0)) {
      const before = this.at;
      this.at = Math.min(1, this.at + (passed * settings.wpm) / this.seconds);
      if (this.at !== before) {
        for (const piece of this.pieces) if (piece.cue && piece.at > before - (before === 0 ? 1 : 0) && piece.at <= this.at) this.oncue(piece.cue);
        this.draw();
        this.visit();
      }
      this.say(this.ended ? 'End' : null);
    } else if (!this.bullets && !this.dragging) this.say(this.playing ? 'Say it again' : 'Tap to scroll');
    this.frame = requestAnimationFrame((t) => this.tick(t));
  }
  say(text) { const show = this.quiet ? null : text; if (this.said === show) return; this.said = show; this.hold.hidden = !show; this.hold.textContent = show || ''; }
  visit(force = false) { const { line } = this; if (line !== this.visited || force) { this.visited = line; this.onvisit(line); } }

  /** Starts from the place now on screen. */
  begin() {
    if (this.ended) { this.at = 0; this.point = 0; }
    this.playing = true;
    this.draw();
    this.visit(true);
    if (this.bullets) this.points[this.point].cues.forEach(this.oncue);
  }
  move(at) { this.at = Math.min(1, Math.max(0, at)); this.draw(); this.visit(); }
  step(by) {
    const point = Math.min(this.points.length - 1, Math.max(0, this.point + by));
    if (point === this.point) return;
    this.point = point;
    this.draw();
    this.visit();
    if (by > 0) this.points[point].cues.forEach(this.oncue);
  }
  tap() { if (this.locked) return; if (this.bullets) this.step(1); else { if (this.ended && !this.playing) this.move(0); this.playing = !this.playing; this.resumeAt = 0; } }

  press(event) {
    if (this.locked) return;
    const start = { y: event.clientY, x: event.clientX, top: this.track?.yAt(this.at), word: this.bullets ? 0 : this.word };
    let moved = false;
    this.node.setPointerCapture?.(event.pointerId);
    const drag = (e) => {
      if (!moved && Math.hypot(e.clientY - start.y, e.clientX - start.x) < 8) return;
      moved = true;
      if (this.bullets) return;
      this.dragging = true;
      this.at = Math.min(1, Math.max(0, this.track.at(start.top - (e.clientY - start.y))));
      this.draw();
    };
    const end = (e) => {
      this.node.removeEventListener('pointermove', drag);
      this.node.removeEventListener('pointerup', end);
      this.node.removeEventListener('pointercancel', end);
      this.dragging = false;
      if (!moved) { if (e.type === 'pointerup') this.tap(); return; }
      if (this.bullets) { const way = Math.abs(e.clientX - start.x) > Math.abs(e.clientY - start.y) ? e.clientX - start.x : e.clientY - start.y; this.step(way > 0 ? -1 : 1); return; }
      this.onmoved?.(start.word - this.word);
      this.visit();
    };
    this.node.addEventListener('pointermove', drag);
    this.node.addEventListener('pointerup', end);
    this.node.addEventListener('pointercancel', end);
  }

  /** Clap: goes back to the sentence to say again. Returns its number and how many words are repeated. */
  clap() {
    if (this.bullets) return { line: this.point, words: 0 };
    const { word } = this;
    const line = p.sentenceToRepeat(this.data.sentences, word);
    const { first } = this.data.sentences[line];
    this.at = this.pieces.find((piece) => piece.spoken && piece.i === first).at;
    this.playing = true;
    this.resumeAt = performance.now() + 1500;
    this.draw();
    this.visit(true);
    return { line, words: word - first };
  }
  close() { cancelAnimationFrame(this.frame); }
}

/* ================= Camera ================= */

const MIC = { waiting: 'Mic starting', dead: 'Mic hears nothing', silent: 'Speak to test mic', quiet: 'Too quiet', good: 'Mic good', loud: 'Too loud' };
const REASONS = {
  NotAllowedError: ['Camera and microphone are blocked', 'Open iPhone Settings, Apps, Safari, then set Camera and Microphone to Ask or Allow. Then try again.'],
  NotFoundError: ['No camera or microphone found', 'Eyeline needs both to record.'],
  NotReadableError: ['The camera is busy', 'Close other apps that use the camera or microphone, or end the call. Then try again.'],
};

async function cameraView(id, current) {
  const script = await db.getScript(id);
  if (!script || !(isBullets(script) ? p.parsePoints(script.text).length : p.countWords(script.text))) { go(''); return null; }
  const back = () => go(`script/${id}`);
  if (!supported()) return h('div', { class: 'message' }, h('h1', {}, 'This browser cannot record'), h('p', {}, 'Open Eyeline in Safari on an iPhone, or in Chrome.'), h('button', { type: 'button', onclick: back }, 'Back'));

  const video = h('video', { playsInline: true, muted: true, autoplay: true, playsinline: true });
  const camera = new Camera(video);
  let take = null; // the recording in progress
  let state = 'idle'; // idle, counting, recording, saving
  let started = 0;
  let writes = [];
  let bytes = [];
  let repeated = 0;
  let beganAt = 0;
  let lock = null;
  let mics = [];
  let wasTall = true;
  const now = () => (performance.now() - started) / 1000;
  const recording = () => state === 'recording';

  const prompter = new Prompter(script, (line) => { if (recording()) take.visits.push({ at: now(), line }); }, (cue) => { if (recording()) take.cues.push({ at: now(), cue }); });
  prompter.onmoved = (words) => { if (recording()) repeated += words; };
  const frame = h('div', { class: 'frame' }, video);
  const stage = h('div', { class: 'stage' }, frame, prompter.node);
  const desk = h('div', { class: 'desk' });
  const set = h('div', { class: 'set' }, stage, desk);
  const root = h('div', { class: 'studio-root' }, set);
  const bar = h('i');
  const micText = h('span', {}, MIC.waiting);
  const meter = h('span', { class: 'meter', 'aria-hidden': 'true' }, bar);
  const mic = h('span', { class: 'mic' }, meter, micText);
  const time = h('span', { class: 'clock' }, '0:00');
  const paceText = h('span');
  root.style.height = '100%';
  /** The shape of the screen as it is really laid out. While an iPhone turns, innerWidth and innerHeight change before the page does. */
  const isTall = () => (root.isConnected && root.clientWidth ? root.clientHeight >= root.clientWidth : innerHeight >= innerWidth);

  function layout() {
    if (!stage.isConnected) return;
    const tall = isTall();
    const angle = typeof window.orientation === 'number' ? window.orientation : screen.orientation?.angle ?? 0;
    const lens = p.lensSide({ tall, angle, lens: settings.lens });
    set.className = `set lens-${lens}`;
    const [W, H] = [stage.clientWidth, stage.clientHeight];
    const ratio = tall ? 9 / 16 : 16 / 9;
    const w = Math.min(W, H * ratio);
    const box = { width: w, height: w / ratio, left: tall ? (W - w) / 2 : lens === 'left' ? 0 : W - w, top: tall ? 0 : (H - w / ratio) / 2 };
    for (const [key, value] of Object.entries(box)) frame.style[key] = `${value}px`;
    frame.querySelectorAll('.guide').forEach((node) => node.remove());
    if (settings.guides) {
      const guide = h('div', { class: 'guide box' }, h('span', {}, tall ? 'Clear of Instagram buttons' : 'Reel crop'));
      const g = p.REEL_GUIDE;
      Object.assign(guide.style, tall ? { top: `${g.top}%`, bottom: `${g.bottom}%`, left: `${g.side}%`, right: `${g.side}%` } : { top: '0', bottom: '0', left: `${50 - (81 / 256) * 50}%`, right: `${50 - (81 / 256) * 50}%` });
      frame.append(guide);
    }
    const inset = (side) => parseFloat(getComputedStyle(probe)[`padding${side}`]) || 0;
    const { size } = settings;
    const row = size * 1.35;
    if (tall) {
      const top = inset('Top') + 4;
      const width = ((W - 12) * settings.width) / 100;
      prompter.layout({ left: (W - width) / 2, top, width, height: Math.min(row * 5 + 12, H * 0.5), size, dark: settings.dark, middle: false });
    } else {
      const edge = lens === 'left' ? inset('Left') : inset('Right');
      const width = ((W - edge) * 0.62 * settings.width) / 100;
      const height = Math.min(H - 16, row * 7);
      prompter.layout({ left: lens === 'left' ? edge + 4 : W - edge - width - 4, top: (H - height) / 2, width, height, size, dark: settings.dark, middle: true });
    }
  }
  const probe = h('div', { 'aria-hidden': 'true' });
  Object.assign(probe.style, { position: 'fixed', visibility: 'hidden', width: '0', height: '0', padding: 'env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)' });

  const setPace = (by) => { saveSettings({ wpm: settings.wpm + by }); paceText.textContent = `${settings.wpm} words a minute`; };
  function drawDesk() {
    const on = recording();
    paceText.textContent = prompter.bullets ? 'Tap for next point' : `${settings.wpm} words a minute`;
    const status = h('div', { class: 'status' }, on ? time : h('span', {}, isTall() ? 'Reel 9:16' : 'YouTube 16:9'), mic, on && !prompter.bullets ? paceText : null);
    const press = h('button', { type: 'button', class: `record${on ? ' on' : ''}`, 'aria-label': on ? 'Stop' : 'Record', disabled: state === 'saving', onclick: () => (on ? finish() : count()) });
    const left = on ? h('button', { type: 'button', class: 'clap', onclick: clap }, 'Clap') : h('button', { type: 'button', 'aria-label': 'Back', onclick: back }, icon('back'));
    let right;
    if (state === 'counting') right = h('button', { type: 'button', onclick: cancelCount }, 'Cancel');
    else if (!on) right = h('button', { type: 'button', 'aria-label': 'Text and camera settings', onclick: panel }, icon('tune'));
    else if (prompter.bullets) right = h('button', { type: 'button', onclick: () => prompter.step(-1) }, 'Back');
    else right = h('div', { class: 'pace', role: 'group', 'aria-label': 'Scroll pace' }, h('button', { type: 'button', 'aria-label': 'Slower', onclick: () => setPace(-p.PACE.step) }, '−'), h('button', { type: 'button', 'aria-label': 'Faster', onclick: () => setPace(p.PACE.step) }, '+'));
    desk.replaceChildren(status, h('div', { class: 'buttons' }, left, press, right));
  }

  function closePanel() { root.querySelector('.panel')?.remove(); }
  function panel() {
    closePanel();
    const slider = (name, key, range, unit) => { const out = h('span', {}, `${settings[key]}${unit}`); return h('label', {}, h('span', {}, name, out), h('input', { type: 'range', min: range.min, max: range.max, step: range.step || 1, value: settings[key], 'aria-label': name,
      oninput: (event) => { saveSettings({ [key]: Number(event.target.value) }); out.textContent = `${settings[key]}${unit}`; layout(); drawDesk(); } })); };
    const counts = h('div', { class: 'choice row', role: 'group', 'aria-label': 'Countdown' });
    const drawCounts = () => counts.replaceChildren(...p.COUNTDOWNS.map((n) => h('button', { type: 'button', 'aria-pressed': String(settings.countdown === n), onclick: () => { saveSettings({ countdown: n }); drawCounts(); } }, `${n} s`)));
    drawCounts();
    root.append(h('div', { class: 'panel' },
      h('header', {}, 'Text and camera', h('button', { type: 'button', 'aria-label': 'Close settings', onclick: closePanel }, icon('close'))),
      prompter.bullets ? null : slider('Pace, words a minute', 'wpm', p.PACE, ''), slider('Text size', 'size', p.SIZE, ''), slider('Text width', 'width', p.WIDTH, '%'), slider('Dark background', 'dark', p.DARK, '%'),
      h('div', { class: 'row' }, 'Countdown'), counts,
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: settings.guides, onchange: (event) => { saveSettings({ guides: event.target.checked }); layout(); } }), 'Show framing guide'),
      isTall() ? null : h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: settings.lens === 'other', onchange: (event) => { saveSettings({ lens: event.target.checked ? 'other' : 'auto' }); layout(); } }), 'Lens is on the other side'),
      mics.length > 1 ? h('label', {}, 'Microphone', h('select', { onchange: async (event) => { await saveSettings({ mic: event.target.value }); open(); } }, mics.map((m) => h('option', { value: m.id, selected: m.id === settings.mic }, m.name)))) : null));
  }

  /* ---------- Recording ---------- */

  let counting = 0;
  function count() {
    if (state !== 'idle' || !camera.stream) return;
    closePanel();
    hideToast();
    state = 'counting';
    prompter.playing = false;
    prompter.locked = true;
    let left = settings.countdown;
    const number = h('div', { class: 'count', role: 'timer' }, String(left));
    prompter.node.append(number);
    drawDesk();
    counting = setInterval(() => { left -= 1; if (left > 0) { number.textContent = String(left); return; } endCount(); begin(); }, 1000);
  }
  function endCount() { clearInterval(counting); prompter.node.querySelector('.count')?.remove(); prompter.locked = false; }
  function cancelCount() { endCount(); state = 'idle'; drawDesk(); }

  function begin() {
    try {
      writes = [];
      bytes = [];
      const counts = [];
      const takeId = newId();
      const plan = camera.start({ tall: isTall(), redraw: settings.redraw, onpiece: (part, blob) => {
        bytes[part] = (bytes[part] || 0) + blob.size;
        const n = counts[part] = (counts[part] ?? -1) + 1;
        writes.push(db.putPiece(takeId, part, n, blob).catch(() => { camera.failed = [...(camera.failed || []), [part, n, blob]]; if (recording()) finish('The device is full, so recording stopped.'); }));
      } });
      started = performance.now();
      wasTall = isTall();
      repeated = 0;
      take = { id: takeId, scriptId: id, title: script.title || 'Untitled', at: Date.now(), script: script.text, mode: prompter.bullets ? 'bullets' : 'script', lines: prompter.lines, tall: wasTall, width: plan.width, height: plan.height, method: plan.mode, mime: plan.mime,
        wpm: settings.wpm, seconds: 0, parts: [{ at: 0, seconds: 0, bytes: 0 }], marks: [], visits: [], cues: [], done: false };
      db.putTake(take).catch(() => {});
      state = 'recording';
      prompter.quiet = false;
      prompter.begin();
      beganAt = prompter.bullets ? 0 : prompter.word;
      drawDesk();
    } catch (error) { state = 'idle'; drawDesk(); toast(error.message || 'Recording did not start. Try again.'); }
  }

  function clap() {
    if (!recording()) return;
    const at = now();
    const { line, words } = prompter.clap();
    repeated += words;
    take.marks.push({ at, line, from: p.startedAt(take.visits.filter((v) => v.at < at - 0.05), line, at) });
    toast(prompter.bullets ? 'Marked. Say this point again.' : 'Marked. Say it again.');
    toastTimer = setTimeout(hideToast, 1200);
  }

  let ticks = 0;
  camera.onlevel = (level) => {
    const heard = p.micState(camera.levels);
    bar.style.transform = `scaleX(${Math.min(1, Math.max(0, (level + 60) / 60))})`;
    meter.classList.toggle('bad', heard !== 'good');
    if (micText.textContent !== MIC[heard]) micText.textContent = MIC[heard];
    if (!recording()) return;
    const at = now();
    const part = take.parts.at(-1);
    take.seconds = at;
    part.seconds = at - part.at;
    part.bytes = bytes[take.parts.length - 1] || 0;
    time.textContent = p.clock(at);
    if (p.pieceIsDue({ seconds: part.seconds, bytes: part.bytes, silent: p.isSilence(camera.levels) }, PIECE)) {
      try { camera.split(); take.parts.push({ at: now(), seconds: 0, bytes: 0 }); } catch { /* keep the current piece and try again at the next silence */ }
    }
    ticks += 1;
    if (ticks % 50 === 0) db.putTake(take).catch(() => {});
  };

  async function finish(reason = null) {
    if (!recording()) return;
    state = 'saving';
    const end = now();
    prompter.playing = false;
    prompter.quiet = true;
    drawDesk();
    const levels = await camera.stop();
    await Promise.all(writes);
    for (const [part, n, blob] of camera.failed || []) await db.putPiece(take.id, part, n, blob).catch(() => {});
    take.seconds = end;
    take.parts.at(-1).seconds = end - take.parts.at(-1).at;
    take.parts = take.parts.map((part, i) => ({ ...part, bytes: bytes[i] || 0 })).filter((part) => part.bytes);
    const total = prompter.bullets ? 0 : prompter.data.words - beganAt + repeated;
    take.pace = prompter.bullets ? null : p.measurePace(total, levels);
    take.silent = p.voiceLimit(levels) === null;
    take.reason = typeof reason === 'string' ? reason : null;
    take.done = true;
    if (!take.parts.length) { await db.deleteTake(take.id); state = 'idle'; drawDesk(); toast('Nothing was recorded. Try again.'); return; }
    await db.putTake(take).catch(() => {});
    go(`take/${take.id}`);
  }

  /* ---------- Opening and closing ---------- */

  async function wake() { try { if (!document.hidden) lock = await navigator.wakeLock?.request('screen'); } catch { /* the screen may dim */ } }
  async function open() {
    closePanel();
    try {
      if (!(await camera.open(settings.mic)) || !current()) return;
      mics = await camera.mics();
      wake();
      const free = await navigator.storage?.estimate?.().catch(() => null);
      if (free?.quota) { const minutes = p.minutesFree(free.quota - free.usage); if (minutes < 15) toast(`Space for about ${plural(minutes, 'minute')} of video. Delete old recordings first.`); }
    } catch (error) {
      if (!current()) return;
      camera.close();
      const [title, help] = REASONS[error.name] || ['The camera did not open', 'Close Eyeline fully, open it again and retry.'];
      view.replaceChildren(h('div', { class: 'message' }, h('h1', {}, title), h('p', {}, help), h('div', { class: 'pair' }, h('button', { type: 'button', onclick: render }, 'Try again'), h('button', { type: 'button', onclick: back }, 'Back'))));
    }
  }
  camera.onlost = () => { if (recording()) finish('The camera or microphone was interrupted, so recording stopped.'); else if (state !== 'saving') { if (state === 'counting') cancelCount(); toast('The camera stopped.', 'Open again', open, true); } };
  let shown = null; // the shape the controls were last drawn for
  const resized = () => {
    const tall = isTall();
    if (recording() && tall !== wasTall) finish('The phone was turned, so recording stopped.');
    layout();
    if (tall === shown) return;
    shown = tall;
    if (state === 'idle') { closePanel(); drawDesk(); }
  };
  // Measures again whenever the page really changes size, and a few times after a turn, because the reported angle can come late.
  const watcher = new ResizeObserver(resized);
  let later = [];
  const turned = () => { later.forEach(clearTimeout); later = [0, 150, 400, 900].map((ms) => setTimeout(resized, ms)); };
  const hidden = () => { if (document.hidden) { if (state === 'counting') cancelCount(); if (recording()) finish('You left Eyeline, so recording stopped.'); } else { wake(); if (state === 'idle' && camera.stream?.getTracks().some((track) => track.readyState === 'ended')) open(); } };
  addEventListener('resize', turned);
  addEventListener('orientationchange', turned);
  document.addEventListener('visibilitychange', hidden);
  leave = async () => {
    if (recording()) await finish();
    endCount();
    removeEventListener('resize', turned);
    removeEventListener('orientationchange', turned);
    watcher.disconnect();
    later.forEach(clearTimeout);
    document.removeEventListener('visibilitychange', hidden);
    prompter.close();
    camera.close();
    lock?.release().catch(() => {});
  };
  drawDesk();
  requestAnimationFrame(() => { resized(); watcher.observe(root); watcher.observe(stage); document.fonts?.ready.then(layout); });
  open();
  return [root, probe];
}

/* ================= Recording review ================= */

async function takeView(id, current) {
  const take = await db.getTake(id);
  if (!take) { go(''); return null; }
  let url = null;
  let blob = null;
  let part = 0;
  leave = () => { if (url) URL.revokeObjectURL(url); };
  const many = take.parts.length > 1;
  const nameOf = (i) => p.fileName(take.title, take.at, take.mime, many ? i + 1 : 0);
  const player = h('video', { class: 'player', controls: true, playsinline: true, preload: 'metadata' });
  const turned = h('div', { class: 'note warn', hidden: true }, 'This video came out turned. Eyeline has switched to its other recording method, so record a short test again.');
  const saveVideo = h('button', { type: 'button', class: 'primary wide', onclick: () => share(blob, nameOf(part)) });
  const picks = h('div', { class: 'choice', role: 'group', 'aria-label': 'Pieces' });

  async function load(i) {
    part = i;
    saveVideo.disabled = true;
    blob = await db.videoOf(take, i);
    if (!current()) return;
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    player.src = url;
    saveVideo.disabled = false;
    saveVideo.textContent = many ? `Save piece ${i + 1} of ${take.parts.length}` : 'Save video';
    picks.replaceChildren(...take.parts.map((x, n) => h('button', { type: 'button', 'aria-pressed': String(n === i), 'aria-label': `Piece ${n + 1}`, onclick: () => load(n) }, String(n + 1))));
  }
  player.addEventListener('loadedmetadata', () => {
    if (!player.videoWidth || (player.videoHeight > player.videoWidth) === take.tall) return;
    turned.hidden = false;
    if (take.method === 'direct') saveSettings({ redraw: true });
    else turned.textContent = 'This video came out turned, with both recording methods. Tell Claude: it needs a fix.';
  });

  const broken = h('div', { class: 'note warn', hidden: true }, 'This video does not play. It was cut off before anything usable was saved.');
  player.addEventListener('error', () => { if (player.src) broken.hidden = false; });

  async function share(file, name) {
    const item = new File([file], name, { type: file.type });
    if (navigator.canShare?.({ files: [item] })) {
      try { await navigator.share({ files: [item] }); return; } catch (error) { if (error.name === 'AbortError') return; }
    }
    const link = h('a', { href: URL.createObjectURL(item), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }
  const editName = nameOf(0).replace(/(-piece1)?\.\w+$/, '-edit.json');
  const editBlob = new Blob([JSON.stringify(p.editFile(take), null, 1)], { type: 'application/json' });

  const pace = h('div', { class: 'note' });
  function drawPace() {
    if (!take.pace || take.learned) { pace.hidden = true; return; }
    pace.replaceChildren(h('p', {}, `Did you read to the end? Then your pace was ${take.pace} words a minute.`), h('div', { class: 'pair facts' },
      h('button', { type: 'button', onclick: async () => {
        const before = { wpm: settings.wpm, samples: settings.samples };
        await saveSettings(p.learn(settings.samples, take.pace));
        take.learned = 'yes';
        await db.putTake(take);
        drawPace();
        toast(`Scroll set to ${settings.wpm} words a minute`, 'Undo', () => saveSettings(before));
      } }, 'Yes, learn it'),
      h('button', { type: 'button', onclick: async () => { take.learned = 'no'; await db.putTake(take); drawPace(); } }, 'No')));
  }
  drawPace();
  load(0);
  const script = await db.getScript(take.scriptId);
  const warnings = [take.recovered ? 'This recording was cut off. What was saved until then was kept.' : null, take.reason, take.silent ? 'No voice was found in this recording. Play it and check the sound.' : null].filter(Boolean);
  return [
    h('div', { class: 'masthead' }, h('button', { type: 'button', class: 'plain', onclick: () => go('') }, icon('back'), 'Scripts'),
      h('button', { type: 'button', class: 'plain', onclick: () => { if (confirm('Delete this recording? This cannot be undone.')) db.deleteTake(id).then(() => go('')); } }, 'Delete')),
    h('h1', {}, take.title),
    h('p', { class: 'facts' }, [`${shapeName(take)} ${take.width}×${take.height}`, p.duration(take.seconds), p.megabytes(takeBytes(take)), take.marks.length ? plural(take.marks.length, 'clap') : null].filter(Boolean).join(', ')),
    player,
    h('div', { class: 'stack' }, many ? picks : null, turned, broken, warnings.map((text) => h('div', { class: 'note warn' }, text)), pace, saveVideo,
      h('button', { type: 'button', class: 'wide', onclick: () => share(editBlob, editName) }, 'Save edit file'),
      script ? h('button', { type: 'button', class: 'wide', onclick: () => go(`camera/${script.id}`) }, 'Record again') : null,
      h('p', { class: 'small quiet' }, 'For editing by Claude, choose Save to Files for both. The edit file holds the script, claps and cues.')),
  ];
}

/* ================= Start ================= */

async function start() {
  try { await db.openStore(); } catch { view.replaceChildren(h('p', {}, 'Storage did not open. Close other Eyeline tabs and private windows, then open it again.')); return; }
  settings = p.cleanSettings(await db.getMeta('settings'));
  for (const take of await db.allTakes()) if (!take.done) await db.recover(take).catch(() => {});
  addEventListener('hashchange', render);
  await render();
  navigator.storage?.persist?.().catch(() => {});
  if (!('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.register('sw.js').catch(() => null);
  if (!registration) return;
  const had = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloading) { reloading = true; location.reload(); } });
  const offer = (worker) => { if (worker && navigator.serviceWorker.controller && !document.body.classList.contains('studio')) toast('A new version is ready', 'Reload', () => worker.postMessage('activate'), true); };
  offer(registration.waiting);
  registration.addEventListener('updatefound', () => { const worker = registration.installing; worker?.addEventListener('statechange', () => { if (worker.state === 'installed') offer(worker); }); });
  addEventListener('hashchange', () => setTimeout(() => offer(registration.waiting), 300));
}
start();
