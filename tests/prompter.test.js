import test from 'node:test';
import assert from 'node:assert/strict';
import * as p from '../prompter.js';

test('words: dashes are not words, Hindi and Odia are', () => {
  assert.equal(p.countWords('Pain - then  vomiting.\n\nThink again!'), 5);
  assert.equal(p.countWords('यह एक जाँच है।'), 4);
  assert.equal(p.countWords('ଏହା ଏକ ପରୀକ୍ଷା'), 3);
  assert.equal(p.countWords('  \n '), 0);
});
test('time: 130 words at 130 a minute is one minute', () => {
  assert.equal(p.duration(p.secondsFor(130, 130)), '1 min');
  assert.equal(p.duration(80), '1 min 20 s');
  assert.equal(p.duration(59.7), '1 min');
  assert.equal(p.clock(65.9), '1:05');
});
test('long words, numbers and full stops take longer', () => {
  assert.ok(p.weight('cholecystectomy') > p.weight('gut'));
  assert.ok(p.weight('2027') > p.weight('year'));
  assert.ok(p.weight('gut.') > p.weight('gut,') && p.weight('gut,') > p.weight('gut'));
  assert.equal(p.weight('-'), 0);
  assert.ok(p.weight('है।') > p.weight('है'));
});
test('track: starts at the first line, ends at the end, never goes back, and turns round exactly', () => {
  const track = p.makeTrack([{ top: 0, weight: 10 }, { top: 40, weight: 30 }, { top: 100, weight: 10 }], 140);
  assert.equal(track.yAt(0), 0);
  assert.equal(track.yAt(0.2), 40);
  assert.equal(track.yAt(0.8), 100);
  assert.equal(track.yAt(1), 140);
  let last = -1;
  for (let i = 0; i <= 100; i += 1) { const y = track.yAt(i / 100); assert.ok(y >= last); last = y; assert.ok(Math.abs(track.at(y) - i / 100) < 1e-9); }
  assert.equal(p.makeTrack([], 0).yAt(0.5), 0);
});

const speak = (seconds, level = -25) => Array.from({ length: Math.round(seconds * 10) }, (_, i) => (i % 4 === 3 ? level - 15 : level + (i % 3)));
const hush = (seconds) => Array.from({ length: Math.round(seconds * 10) }, (_, i) => -62 + (i % 3));
test('speech time leaves out the start, the end and long pauses', () => {
  const levels = [...hush(4), ...speak(20), ...hush(6), ...speak(10), ...hush(5)];
  assert.ok(Math.abs(p.speechSeconds(levels) - 30) < 1, String(p.speechSeconds(levels)));
  const breath = [...hush(2), ...speak(10), ...hush(1), ...speak(10), ...hush(2)];
  assert.ok(Math.abs(p.speechSeconds(breath) - 21) < 1);
  assert.equal(p.speechSeconds(hush(30)), 0);
  assert.equal(p.speechSeconds([]), 0);
});
test('pace: 60 words in 30 seconds is 120, and short or silent takes teach nothing', () => {
  const levels = [...hush(3), ...speak(30), ...hush(3)];
  assert.ok(Math.abs(p.measurePace(60, levels) - 120) <= 3);
  assert.equal(p.measurePace(10, levels), null);
  assert.equal(p.measurePace(60, hush(40)), null);
  assert.equal(p.measurePace(500, levels), null);
});
test('learning uses the middle of the last three takes, so one odd take does not rule', () => {
  let state = { samples: [] };
  for (const wpm of [120, 140, 250]) state = p.learn(state.samples, wpm);
  assert.deepEqual(state, { samples: [120, 140, 250], wpm: 140 });
  assert.deepEqual(p.learn(state.samples, 150), { samples: [140, 250, 150], wpm: 150 });
});
test('mic check', () => {
  assert.equal(p.micState([]), 'waiting');
  assert.equal(p.micState(hush(3)), 'silent');
  assert.equal(p.micState([-100, -100]), 'dead');
  assert.equal(p.micState([-50]), 'quiet');
  assert.equal(p.micState(speak(3)), 'good');
  assert.equal(p.micState([-3]), 'loud');
});

const TALL = { width: 1080, height: 1920 };
const WIDE = { width: 1920, height: 1080 };
test('cues are shown, not counted; sentences know their first word', () => {
  const script = p.parseScript('Dr. Rao sees pain. It starts here [show: McBurney point] and moves.\n[pause]\nThink of 3 signs');
  assert.equal(script.words, 13);
  assert.deepEqual(script.sentences.map((s) => [s.first, s.text]), [[0, 'Dr. Rao sees pain.'], [4, 'It starts here and moves.'], [9, 'Think of 3 signs']]);
  assert.deepEqual(script.blocks.flat().filter((x) => x.cue).map((x) => [x.cue, x.i]), [['show: McBurney point', 7], ['pause', 9]]);
  assert.equal(p.countWords('[only a cue]'), 0);
  assert.equal(p.parseScript('open [ bracket').words, 2);
});
test('clap: goes back to this sentence, or the one before right after a full stop', () => {
  const { sentences } = p.parseScript('One two three four. Five six seven eight. Nine ten.');
  assert.equal(p.sentenceToRepeat(sentences, 0), 0);
  assert.equal(p.sentenceToRepeat(sentences, 3), 0);
  assert.equal(p.sentenceToRepeat(sentences, 5), 0);
  assert.equal(p.sentenceToRepeat(sentences, 6), 1);
});
test('bullets: one line, one point, marks removed, cues kept apart', () => {
  assert.deepEqual(p.parsePoints('- Pain first [show: abdomen]\n\n2. Vomiting later\n• 24 hours'), [{ text: 'Pain first', cues: ['show: abdomen'] }, { text: 'Vomiting later', cues: [] }, { text: '24 hours', cues: [] }]);
});
test('pieces: after 4 minutes at a silence, by 5 minutes in any case, and never above 500 MB', () => {
  const due = (seconds, bytes, silent) => p.pieceIsDue({ seconds, bytes, silent });
  assert.equal(due(200, 3e8, true), false);
  assert.equal(due(241, 3e8, false), false);
  assert.equal(due(241, 3e8, true), true);
  assert.equal(due(300, 3e8, false), true);
  assert.equal(due(100, 3.9e8, true), true);
  assert.equal(due(100, 4.6e8, false), true);
  assert.ok(((p.BITRATE + 128000) / 8) * p.PIECE.latest < 5e8);
  assert.equal(p.isSilence([...speak(20), ...hush(1)]), true);
  assert.equal(p.isSilence(speak(20)), false);
});
test('edit file: places every time in the right piece', () => {
  const take = { title: 'Appendix', at: Date.UTC(2026, 11, 31), mode: 'script', tall: false, width: 1920, height: 1080, seconds: 500, wpm: 130, mime: 'video/mp4', script: 'A b. C d.', lines: ['A b.', 'C d.'],
    parts: [{ at: 0, seconds: 250.2, bytes: 1 }, { at: 250.1, seconds: 249.9, bytes: 2 }], visits: [{ at: 0, line: 0 }, { at: 260, line: 1 }, { at: 270, line: 1 }], cues: [{ at: 100, cue: 'show: gut' }], marks: [{ at: 268, line: 1, from: 260 }] };
  const file = p.editFile(take);
  assert.deepEqual(file.mistakes, [{ at: 268, piece: 2, inPiece: 17.9, cutFrom: 260, line: 2, text: 'C d.' }]);
  assert.deepEqual(file.cues, [{ at: 100, piece: 1, inPiece: 100, show: 'show: gut' }]);
  assert.match(file.pieces[1].file, /-piece2\.mp4$/);
  assert.equal(p.startedAt(take.visits, 1, 268), 260);
  assert.equal(p.startedAt(take.visits, 1, 290), 270);
});
test('recording: direct when the camera and the screen agree', () => {
  assert.equal(p.recordingPlan({ tall: true, drawn: TALL, track: TALL }).mode, 'direct');
  assert.equal(p.recordingPlan({ tall: false, drawn: WIDE, track: WIDE }).mode, 'direct');
});
test('recording: redraws the whole picture when Safari reports the wrong shape', () => {
  for (const [tall, drawn, track] of [[true, TALL, WIDE], [false, WIDE, TALL], [true, TALL, {}]]) {
    const plan = p.recordingPlan({ tall, drawn, track });
    assert.deepEqual([plan.mode, plan.x, plan.y, plan.width, plan.height], ['redraw', 0, 0, drawn.width, drawn.height]);
  }
  assert.equal(p.recordingPlan({ tall: true, drawn: TALL, track: TALL, redraw: true }).mode, 'redraw');
});
test('recording: cuts the middle when the camera only gives the other shape', () => {
  assert.deepEqual(p.recordingPlan({ tall: true, drawn: WIDE, track: WIDE }), { mode: 'redraw', x: 657, y: 0, w: 606, h: 1080, width: 606, height: 1080 });
  assert.deepEqual(p.recordingPlan({ tall: false, drawn: TALL, track: TALL }), { mode: 'redraw', x: 0, y: 657, w: 1080, h: 606, width: 1080, height: 606 });
});
test('lens: top when upright, left or right when sideways, and it can be swapped', () => {
  assert.equal(p.lensSide({ tall: true, angle: 0 }), 'top');
  assert.equal(p.lensSide({ tall: false, angle: 90 }), 'left');
  assert.equal(p.lensSide({ tall: false, angle: -90 }), 'right');
  assert.equal(p.lensSide({ tall: false, angle: 270 }), 'right');
  assert.equal(p.lensSide({ tall: false, angle: 90, lens: 'other' }), 'right');
});
test('settings: damaged values fall back', () => {
  assert.deepEqual(p.cleanSettings(undefined), p.defaults());
  const s = p.cleanSettings({ wpm: 900, size: 'x', countdown: 4, lens: 'up', guides: false, samples: [100, null, 'a', 120] });
  assert.deepEqual([s.wpm, s.size, s.countdown, s.lens, s.guides, s.samples], [260, 30, 3, 'auto', false, [100, 120]]);
});
test('files: safe names, sizes and free minutes', () => {
  const at = new Date(2026, 11, 31, 9, 5, 7).getTime();
  assert.equal(p.fileName('Hernia: 3 / signs!', at, 'video/mp4'), 'Hernia-3-signs-20261231-090507.mp4');
  assert.equal(p.fileName('???', at, 'video/webm;codecs=vp9'), 'take-20261231-090507.webm');
  assert.equal(p.fileName('हर्निया', at, 'video/mp4'), 'हर्निया-20261231-090507.mp4');
  assert.equal(p.megabytes(91e6), '91 MB');
  assert.equal(p.megabytes(1.45e9), '1.4 GB');
  assert.equal(p.minutesFree(10e9), 87);
});
