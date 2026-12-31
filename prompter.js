// prompter.js: words, timing, pace and framing. Pure functions, no screen, no camera.

export const PACE = { min: 60, max: 260, start: 130, step: 5 };
export const SIZE = { min: 18, max: 64, start: 30 };
export const WIDTH = { min: 40, max: 100, start: 90 };
export const DARK = { min: 0, max: 95, start: 60 };
export const COUNTDOWNS = [3, 5, 10];
/** Meta's margins for Reels ads. Instagram publishes none for ordinary reels. */
export const REEL_GUIDE = { top: 14, bottom: 35, side: 6 };

export const clamp = (n, { min, max }) => Math.min(max, Math.max(min, n));
export const defaults = () => ({ wpm: PACE.start, size: SIZE.start, width: WIDTH.start, dark: DARK.start, countdown: 3, guides: true, lens: 'auto', redraw: false, mic: '', samples: [] });

/** Settings read back from storage. Anything missing or damaged falls back to its default. */
export function cleanSettings(saved) {
  const base = defaults();
  const number = (key, range) => (Number.isFinite(saved?.[key]) ? Math.round(clamp(saved[key], range)) : base[key]);
  return { wpm: number('wpm', PACE), size: number('size', SIZE), width: number('width', WIDTH), dark: number('dark', DARK),
    countdown: COUNTDOWNS.includes(saved?.countdown) ? saved.countdown : base.countdown, guides: saved?.guides !== false, lens: ['auto', 'other'].includes(saved?.lens) ? saved.lens : 'auto',
    redraw: saved?.redraw === true, mic: typeof saved?.mic === 'string' ? saved.mic : '', samples: Array.isArray(saved?.samples) ? saved.samples.filter((n) => Number.isFinite(n) && n > 0).slice(-3) : [] };
}

/* ================= Words, sentences and cues ================= */

const SPOKEN = /[\p{L}\p{N}]/u;
const STOP = /[.!?।]["')\]”’]*$/u;
const SHORT = /^(?:dr|mr|mrs|ms|prof|vs|e\.g|i\.e|etc|fig|no|st|approx|[a-z])\.$/i; // these dots do not end a sentence

/** How long a word takes compared with others: letters, digits (spoken in full), and a breath after a sentence. */
export function weight(word) {
  const letters = (word.match(/\p{L}|\p{M}/gu) || []).length;
  const digits = (word.match(/\p{N}/gu) || []).length;
  const stop = STOP.test(word) ? 4 : /[,;:]$/u.test(word) ? 1.5 : 0;
  return letters + digits * 3 + (letters + digits ? 2 : 0) + stop;
}

/**
 * Reads a script. Text in [square brackets] is a cue: shown in another color, not counted, not read aloud.
 * blocks: paragraphs of { word, i, s } (i: word number, s: sentence number) and { cue, i } (i: the word that follows).
 */
export function parseScript(text) {
  const blocks = [];
  const sentences = [];
  let words = 0;
  let open = false;
  for (const line of text.split(/\n+/)) {
    const block = [];
    for (const piece of line.match(/\[[^[\]]+\]|[^\s[]+|\[/g) || []) {
      if (/^\[.+\]$/.test(piece)) { const cue = piece.slice(1, -1).trim(); if (cue) block.push({ cue, i: words }); continue; }
      const spoken = SPOKEN.test(piece);
      if (spoken && !open) { sentences.push({ first: words, text: '' }); open = true; }
      const s = Math.max(0, sentences.length - 1);
      if (open) sentences[s].text += `${sentences[s].text ? ' ' : ''}${piece}`;
      block.push({ word: piece, i: words, s, spoken });
      if (spoken) words += 1;
      if (STOP.test(piece) && !SHORT.test(piece)) open = false;
    }
    if (block.length) blocks.push(block);
    open = false; // a new line starts a new sentence
  }
  return { blocks, sentences, words };
}
export const countWords = (text) => parseScript(text).words;
/** Bullet mode: one line is one point. Cues are kept beside the point. */
export const parsePoints = (text) => text.split(/\n+/).map((line) => line.trim().replace(/^(?:[-*•–]|\d+[.)])\s+/, '')).filter(Boolean)
  .map((line) => ({ text: line.replace(/\[[^[\]]+\]/g, ' ').replace(/\s+/g, ' ').trim(), cues: [...line.matchAll(/\[([^[\]]+)\]/g)].map((m) => m[1].trim()).filter(Boolean) }));

/** After a mistake: the sentence to say again. In the first two words of a sentence, the mistake was in the one before. */
export function sentenceToRepeat(sentences, word) {
  let now = 0;
  sentences.forEach((sentence, i) => { if (sentence.first <= word) now = i; });
  return now > 0 && word - sentences[now].first < 2 ? now - 1 : now;
}

export const secondsFor = (words, wpm) => (words / wpm) * 60;
export function duration(seconds) {
  const all = Math.max(0, Math.round(seconds));
  const [min, sec] = [Math.floor(all / 60), all % 60];
  return min ? `${min} min${sec ? ` ${sec} s` : ''}` : `${sec} s`;
}
export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/**
 * Joins reading progress (0 to 1) to a height in the script. Each line gets the time its words need, so a line of long words moves slower.
 * lines: [{ top, weight }] in reading order; end: height where the last line finishes.
 */
export function makeTrack(lines, end) {
  const total = lines.reduce((sum, line) => sum + line.weight, 0);
  const points = [];
  let sum = 0;
  for (const line of lines) { points.push({ at: total ? sum / total : 0, y: line.top }); sum += line.weight; }
  points.push({ at: 1, y: end });
  const between = (value, from, to) => {
    if (value <= points[0][from]) return points[0][to];
    for (let i = 1; i < points.length; i += 1) {
      const [a, b] = [points[i - 1], points[i]];
      if (value <= b[from]) return b[from] === a[from] ? b[to] : a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
    }
    return points.at(-1)[to];
  };
  return { yAt: (at) => between(at, 'at', 'y'), at: (y) => between(y, 'y', 'at') };
}

/* ================= Pace learning ================= */

export const LEVEL_STEP = 0.1; // seconds between two sound levels
const GAP = 1.5; // a silence longer than this is a pause, not speech

/** The level that separates voice from room noise, or null when there is no voice. */
export function voiceLimit(levels) {
  const known = levels.filter(Number.isFinite).sort((a, b) => a - b);
  if (known.length < 20) return null;
  const quiet = known[Math.floor(known.length * 0.05)];
  const loud = known[Math.floor(known.length * 0.95)];
  if (loud < -55) return null;
  return Math.max(-60, loud - quiet < 12 ? loud - 12 : quiet + (loud - quiet) * 0.4);
}

/** Seconds of speech in a list of sound levels (decibels, one per LEVEL_STEP). Short breaths count, long pauses do not. */
export function speechSeconds(levels) {
  const limit = voiceLimit(levels);
  if (limit === null) return 0;
  let steps = 0;
  let last = -1;
  levels.forEach((level, i) => {
    if (!(level > limit)) return;
    steps += last >= 0 && (i - last) * LEVEL_STEP <= GAP ? i - last : 1;
    last = i;
  });
  return steps * LEVEL_STEP;
}

/** Words a minute in one take, or null when the take cannot show it. */
export function measurePace(words, levels) {
  const seconds = speechSeconds(levels);
  if (words < 20 || seconds < 8) return null;
  const wpm = Math.round((words / seconds) * 60);
  return wpm >= PACE.min && wpm <= PACE.max ? wpm : null;
}

/** The next scroll speed: the middle of the last three measured takes. */
export function learn(samples, wpm) {
  const list = [...samples, wpm].slice(-3);
  const sorted = [...list].sort((a, b) => a - b);
  const mid = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return { samples: list, wpm: Math.round(clamp(mid, PACE)) };
}

/* ================= Pieces ================= */

/** One upload may hold 500 MB. A new piece starts at a silence after 4 minutes, and at 5 minutes at the latest. */
export const PIECE = { seconds: 240, latest: 300, bytes: 380e6, most: 460e6 };
export const isSilence = (levels) => {
  const limit = voiceLimit(levels.slice(-600));
  const last = levels.slice(-5);
  return last.length === 5 && (limit === null || last.every((level) => level < limit));
};
export function pieceIsDue({ seconds, bytes, silent }, piece = PIECE) {
  if (seconds >= piece.latest || bytes >= piece.most) return true;
  return silent && (seconds >= piece.seconds || bytes >= piece.bytes);
}

/* ================= Edit file ================= */

const tenth = (n) => Math.round(n * 10) / 10;
/** Everything the editor needs besides the video. Times are seconds from the start of the whole recording, and inside each piece. */
export function editFile(take) {
  const place = (at) => {
    let part = 0;
    take.parts.forEach((p, i) => { if (p.at <= at + 0.05) part = i; });
    return { at: tenth(at), piece: part + 1, inPiece: tenth(Math.max(0, at - take.parts[part].at)) };
  };
  const text = (i) => take.lines[i] ?? '';
  return {
    app: 'Eyeline', version: 1, title: take.title, recorded: new Date(take.at).toISOString(), mode: take.mode, shape: take.tall ? '9:16' : '16:9', width: take.width, height: take.height,
    seconds: tenth(take.seconds), wordsPerMinute: take.mode === 'bullets' ? null : take.wpm,
    notes: 'Times come from the scroll position, so they are close, not exact: check them against the speech. mistakes: the speaker tapped Clap, then said the line again. Cut from cutFrom to at.',
    pieces: take.parts.map((p, i) => ({ piece: i + 1, file: fileName(take.title, take.at, take.mime, take.parts.length > 1 ? i + 1 : 0), startsAt: tenth(p.at), seconds: tenth(p.seconds), bytes: p.bytes })),
    mistakes: take.marks.map((m) => ({ ...place(m.at), cutFrom: tenth(m.from), line: m.line + 1, text: text(m.line) })),
    cues: take.cues.map((c) => ({ ...place(c.at), show: c.cue })),
    timeline: take.visits.map((v) => ({ ...place(v.at), line: v.line + 1, text: text(v.line) })),
    script: take.script,
  };
}
/** When the line that has to be cut was last started. */
export function startedAt(visits, line, at) {
  for (let i = visits.length - 1; i >= 0; i -= 1) if (visits[i].line === line && visits[i].at <= at) return visits[i].at;
  return at;
}

/* ================= Sound check ================= */

export function micState(levels) {
  const recent = levels.slice(-30).filter(Number.isFinite);
  if (!recent.length) return 'waiting';
  const peak = Math.max(...recent);
  if (peak < -80) return 'dead'; // even a silent room is louder than this
  if (peak < -55) return 'silent';
  if (peak < -45) return 'quiet';
  return peak > -6 ? 'loud' : 'good';
}

/* ================= Framing ================= */

/**
 * How to record. Some iPhone versions say one shape and record another (WebKit bug 323550), so the picture really drawn on screen decides.
 * tall: the phone is upright; drawn: the shape seen on screen; track: the shape the camera reports; redraw: a past take came out turned.
 */
export function recordingPlan({ tall, drawn, track, redraw }) {
  const isTall = (size) => size.height > size.width;
  const wanted = tall ? 9 / 16 : 16 / 9;
  if (isTall(drawn) === tall) {
    if (!redraw && track.width && isTall(track) === tall) return { mode: 'direct', width: drawn.width, height: drawn.height };
    return { mode: 'redraw', x: 0, y: 0, w: drawn.width, h: drawn.height, width: drawn.width, height: drawn.height };
  }
  // The camera gives the other shape: cut the middle out.
  const even = (n) => Math.floor(n / 2) * 2;
  const w = tall ? even(drawn.height * wanted) : even(drawn.width);
  const h = tall ? even(drawn.height) : even(drawn.width / wanted);
  return { mode: 'redraw', x: Math.round((drawn.width - w) / 2), y: Math.round((drawn.height - h) / 2), w, h, width: w, height: h };
}

/** Which side the front lens is on. angle: 90 when the top of the phone points left. */
export function lensSide({ tall, angle, lens }) {
  if (tall) return 'top';
  const side = angle === -90 || angle === 270 ? 'right' : 'left';
  if (lens !== 'other') return side;
  return side === 'left' ? 'right' : 'left';
}

/* ================= Files ================= */

export const megabytes = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
export const BITRATE = 12_000_000;
/** Whole minutes of video that fit in the free space, keeping a fifth unused. */
export const minutesFree = (bytes) => Math.floor((bytes * 0.8) / ((BITRATE + 128_000) / 8) / 60);
export function fileName(title, at, mime, part = 0) {
  const base = title.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'take';
  const two = (n) => String(n).padStart(2, '0');
  const d = new Date(at);
  return `${base}-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}${part ? `-piece${part}` : ''}.${mime.includes('mp4') ? 'mp4' : 'webm'}`;
}
