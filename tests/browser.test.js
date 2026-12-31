// Full run in a phone-sized Chromium with a pretend camera and microphone. Needs Playwright and ffmpeg.
// Run: npm run test:browser      Optional: PLAYWRIGHT=/path/to/playwright SHOTS=/folder/for/screenshots
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
let failed = 0;
const ok = (value, name, extra = '') => { if (!value) failed += 1; console.log(`${value ? 'ok  ' : 'FAIL'} ${name}${value ? '' : ` ${extra}`}`); };

const server = createServer(async (request, response) => {
  const path = normalize(new URL(request.url, 'http://x').pathname).replace(/^\/eyeline\//, '/');
  try { const body = await readFile(join(ROOT, path === '/' ? 'index.html' : path)); response.writeHead(200, { 'content-type': TYPES[extname(path)] || 'text/html' }).end(body); } catch { response.writeHead(404).end(); }
});
await new Promise((resolve) => { server.listen(0, resolve); });
const ORIGIN = `http://localhost:${server.address().port}`;
const HOME = `${ORIGIN}/eyeline/`;
const work = await mkdtemp(join(tmpdir(), 'eyeline-'));
const ff = (...args) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args]);
// Picture: left third red, middle blue, right green. Sound: 3 s of voice-like noise, then 1 s of near silence, repeated.
ff('-f', 'lavfi', '-i', 'color=c=0x902020:s=1920x1080:r=30:d=2', '-vf', 'drawbox=x=640:w=640:h=1080:color=0x203090:t=fill,drawbox=x=1280:w=640:h=1080:color=0x207030:t=fill', '-pix_fmt', 'yuvj420p', '-q:v', '3', join(work, 'cam.mjpeg'));
ff('-f', 'lavfi', '-i', "aevalsrc='(0.0008+0.25*lt(mod(t,4),3))*(random(0)-0.5)':s=48000:d=40", '-ac', '1', join(work, 'mic.wav'));
const errors = [];
const outside = [];
const SHARE = () => {
  window.shared = [];
  navigator.canShare = () => true;
  navigator.share = async ({ files }) => { window.shared.push({ name: files[0].name, type: files[0].type, size: files[0].size, file: files[0] }); };
};

async function open(folder, { width = 390, height = 844, mic = 'mic.wav', insets = { top: 47, bottom: 34, left: 0, right: 0 } } = {}) {
  const context = await chromium.launchPersistentContext(join(work, folder), { viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata', acceptDownloads: true, permissions: ['camera', 'microphone'],
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${join(work, 'cam.mjpeg')}`, `--use-file-for-fake-audio-capture=${join(work, mic)}`] });
  await context.addInitScript(SHARE);
  const page = context.pages()[0] || await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
  page.on('crash', () => errors.push('page crashed'));
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
  context.on('request', (r) => { if (!r.url().startsWith(ORIGIN) && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) outside.push(r.url()); });
  const button = (name) => page.getByRole('button', { name, exact: true });
  return { context, page, button, wait: (ms) => page.waitForTimeout(ms),
    shot: async (n) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${n}.png`) }); },
    fits: () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    small: () => page.evaluate(() => [...document.querySelectorAll('button:not([hidden]), select, input[type=range]')].filter((b) => b.offsetParent && (b.offsetHeight < 43.5 || b.offsetWidth < 43.5)).map((b) => `${b.textContent || b.ariaLabel} ${b.offsetWidth}x${b.offsetHeight}`)) };
}
const y = (page) => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.text')).transform).m42);
const scriptText = 'Stop calling every belly pain gastritis. [show: abdomen] The appendix is a small tube. It starts with pain around the navel. Then the pain moves down to the right side. '
  + 'Press gently and watch the face. If the child cannot jump, think again. Do not wait for fever. Send them to a surgeon today. This is for education only.';

async function write(t, title, text, bullets = false) {
  await t.page.goto(HOME);
  await t.button('New script').first().click();
  await t.page.getByLabel('Title').fill(title);
  await t.page.getByRole('textbox', { name: 'Script', exact: true }).fill(text);
  if (bullets) await t.button('Bullets').click();
}
async function record(t, seconds, during = async () => {}) {
  await t.button('Record').click();
  await t.page.waitForSelector('.count');
  await t.page.waitForSelector('.clock', { timeout: 9000 });
  const begun = Date.now();
  await during();
  await t.wait(Math.max(0, seconds * 1000 - (Date.now() - begun)));
  await t.button('Stop').click();
  await t.page.waitForSelector('.player', { timeout: 15000 });
  await t.wait(700);
}
/** Saves a shared file to disk. */
async function take(t, label, name) {
  await t.button(label).click();
  await t.wait(200);
  const data = await t.page.evaluate(async () => { const { file, name: n, type } = window.shared.at(-1); const bytes = new Uint8Array(await file.arrayBuffer()); let text = ''; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192)); return { n, type, base: btoa(text) }; });
  const path = join(work, name);
  await writeFile(path, Buffer.from(data.base, 'base64'));
  return { path, name: data.n, type: data.type };
}
const info = (path) => { const out = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=codec_type,width,height,nb_read_packets', '-of', 'json', path])); return { video: out.streams.find((s) => s.codec_type === 'video'), audio: out.streams.find((s) => s.codec_type === 'audio') }; };
/** Reads pixels of one frame, 60 wide. */
function pixels(path, at, height) { return execFileSync('ffmpeg', ['-loglevel', 'error', '-ss', String(at), '-i', path, '-frames:v', '1', '-vf', `scale=60:${height}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1e8 }); }
const near = (px, i, [r, g, b]) => Math.abs(px[i] - r) < 40 && Math.abs(px[i + 1] - g) < 40 && Math.abs(px[i + 2] - b) < 40;

/* ---------- Upright: script, scroll, clap, clean video ---------- */
{
  const t = await open('a');
  const { page } = t;
  await page.goto(HOME);
  await page.waitForSelector('.empty');
  await t.shot('01-empty');
  await write(t, 'Appendix: 3 signs', scriptText);
  ok(/57 words, 26 s at 130 words a minute, 1 cue/.test(await page.innerText('.facts')), 'script shows words, time and cues', await page.innerText('.facts'));
  await t.shot('02-script');
  await t.button('Open camera').click();
  await page.waitForFunction(() => document.querySelector('video')?.videoWidth > 0);
  await page.waitForFunction(() => /Mic good/.test(document.querySelector('.mic').textContent));
  ok(true, 'camera opens, mic check says good');
  await t.wait(300);
  ok(await page.evaluate(() => { const s = document.querySelector('.prompt').getBoundingClientRect(); const f = document.querySelector('.frame').getBoundingClientRect(); return s.top >= 47 && s.top < 56 && Math.abs(f.width / f.height - 9 / 16) < 0.01; }), 'script sits at the top near the lens, frame is 9:16');
  ok(/^matrix\(-1/.test(await page.evaluate(() => getComputedStyle(document.querySelector('video')).transform)), 'preview is mirrored');
  await t.shot('03-camera');
  await page.locator('.prompt').click();
  const a = await y(page); await t.wait(1500); const b = await y(page);
  ok(b < a - 5, 'tap scrolls the script to rehearse', `${a} ${b}`);
  await page.locator('.prompt').click();
  const c = await y(page); await t.wait(500);
  ok(Math.abs(await y(page) - c) < 1, 'tap again pauses');
  const box = await page.locator('.prompt').boundingBox();
  await page.mouse.move(200, box.y + 40); await page.mouse.down(); await page.mouse.move(200, box.y + 90, { steps: 4 }); await page.mouse.move(200, box.y + 340, { steps: 4 }); await page.mouse.up();
  ok(await y(page) > c + 5, 'drag moves back to the start', `${c} ${await y(page)}`);
  await t.button('Text and camera settings').click();
  await page.getByLabel('Text size').fill('40');
  await page.getByLabel('Dark background').fill('80');
  await page.getByLabel('Pace, words a minute').fill('170');
  await t.shot('04-settings');
  ok(await page.evaluate(() => document.querySelector('.prompt').style.fontSize === '40px' && document.querySelector('.glass').style.opacity === '0.8'), 'text size and background change live');
  ok((await t.small()).length === 0, 'settings: every control is at least 44 px', String(await t.small()));
  await t.button('Close settings').click();
  let clapped = 0;
  await record(t, 14, async () => {
    const top = await y(page); await t.wait(1000); ok(await y(page) < top, 'script scrolls while recording');
    ok((await t.small()).length === 0, 'recording: every control is at least 44 px', String(await t.small()));
    await t.shot('05-recording');
    await t.wait(5000); const before = await y(page); await t.button('Clap').click(); await t.wait(200); clapped = await y(page);
    ok(clapped > before + 5, 'clap moves the script back', `${before} ${clapped}`);
    await t.shot('06-clap');
    await t.wait(900); ok(Math.abs(await y(page) - clapped) < 1, 'and waits before scrolling again');
    await t.wait(1500); ok(await y(page) < clapped, 'then scrolls on');
  });
  ok(/Reel 606×1080, 14 s, .*1 clap/.test(await page.innerText('.facts')), 'review shows shape, length and claps', await page.innerText('.facts'));
  ok(await page.locator('.note.warn:visible').count() === 0, 'no false warnings');
  await t.shot('07-review');
  const video = await take(t, 'Save video', 'reel');
  const probe = info(video.path);
  ok(probe.video.height > probe.video.width && probe.audio, 'saved video is upright and has sound', JSON.stringify(probe));
  ok(Number(probe.video.nb_read_packets) > 14 * 20, `video keeps its frames (${probe.video.nb_read_packets} in 14 s)`);
  ok(/^Appendix-3-signs-\d{8}-\d{6}\.(mp4|webm)$/.test(video.name), 'file name comes from the title', video.name);
  const px = pixels(video.path, 6, 106);
  let clean = true; for (let i = 0; i < px.length; i += 3) if (!near(px, i, [0x20, 0x30, 0x90])) clean = false;
  ok(clean, 'no script, guide or button is in the video: every pixel is the camera picture');
  const edit = await take(t, 'Save edit file', 'edit.json');
  const file = JSON.parse(await readFile(edit.path, 'utf8'));
  ok(edit.name.endsWith('-edit.json') && file.pieces[0].file === video.name && file.script === scriptText, 'edit file names the video and holds the script');
  ok(file.mistakes.length === 1 && file.mistakes[0].cutFrom < file.mistakes[0].at && file.mistakes[0].at > 5.5 && file.mistakes[0].at < 8, 'edit file has the clap and where to cut from', JSON.stringify(file.mistakes));
  ok(file.cues.length === 1 && file.cues[0].show === 'show: abdomen' && file.cues[0].at > 1 && file.cues[0].at < 5, 'edit file has the cue at its time', JSON.stringify(file.cues));
  ok(file.timeline.length >= 4 && file.timeline.every((v, i) => !i || v.at >= file.timeline[i - 1].at) && file.timeline[0].line === 1, 'edit file has the script timeline');
  ok(/Did you read to the end\?/.test(await page.innerText('main')), 'pace question appears');
  const learnt = Number((await page.innerText('main')).match(/pace was (\d+)/)[1]);
  await t.button('Yes, learn it').click(); await t.wait(200);
  ok((await page.innerText('#toast')).includes(`Scroll set to ${learnt}`), 'pace is learned');
  await page.goto(HOME); await t.wait(300);
  ok(/Recordings/.test(await page.innerText('main')) && await t.fits(), 'recording is listed'); await t.shot('08-home');
  await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await t.wait(300);
  await t.context.setOffline(true); server.closeAllConnections();
  await page.reload(); await page.waitForSelector('.sheet-row');
  await page.locator('.sheet-row').click(); await t.button('Open camera').click(); await page.waitForFunction(() => document.querySelector('video')?.videoWidth > 0);
  ok(true, 'opens and films offline'); await t.context.setOffline(false);
  await t.button('Record').click(); await page.waitForSelector('.clock', { timeout: 9000 }); await t.wait(4500);
  await page.reload(); await t.wait(900); await page.goto(HOME); await t.wait(500);
  ok(await page.locator('.reels li').count() === 2, 'a recording cut off by a crash is kept', String(await page.locator('.reels li').count()));
  await page.locator('.reels button').first().click(); await page.waitForSelector('.player'); await t.wait(500);
  ok(/was cut off/.test(await page.innerText('main')), 'and says so');
  const cut = info((await take(t, 'Save video', 'cut')).path); ok(Number(cut.video.nb_read_packets) > 60, `and still plays (${cut.video.nb_read_packets} frames)`, JSON.stringify(cut));
  page.once('dialog', (d) => d.accept()); await t.button('Delete').click(); await t.wait(500);
  ok(await page.locator('.reels li').count() === 1, 'recording can be deleted');
  ok(await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('eyeline'); q.onsuccess = () => { const g = q.result.transaction('pieces').objectStore('pieces').getAllKeys(); g.onsuccess = () => r(new Set(g.result.map((k) => k[0])).size === 1); }; })), 'and its video data is gone');
  await page.locator('.sheet-row').click(); await t.button('Delete').click(); await t.wait(400); ok(await page.locator('.sheet-row').count() === 0, 'script can be deleted'); await t.button('Undo').click(); await t.wait(300); ok(await page.locator('.sheet-row').count() === 1, 'and brought back');
  await t.context.close();
}
/* ---------- Sideways: YouTube, bullets, pieces, turning the phone ---------- */
{
  const t = await open('b', { width: 844, height: 390, insets: { top: 0, bottom: 21, left: 47, right: 47 } });
  const { page } = t;
  await write(t, 'हर्निया basics', '- Lump in the groin [show: inguinal canal]\n- Comes when crying\n- Hard and painful means emergency\n- See a surgeon', true);
  ok(/4 points, 1 cue/.test(await page.innerText('.facts')), 'bullets are counted');
  await t.button('Open camera').click(); await page.waitForFunction(() => document.querySelector('video')?.videoWidth > 0); await t.wait(500);
  ok(await page.evaluate(() => { const s = document.querySelector('.prompt').getBoundingClientRect(); const f = document.querySelector('.frame').getBoundingClientRect(); return s.left >= 47 && s.left < 56 && Math.abs((s.top + s.bottom) / 2 - 195) < 4 && Math.abs(f.width / f.height - 16 / 9) < 0.01 && f.left === 0; }), 'sideways: script sits beside the lens at its height, frame is 16:9');
  ok(await page.evaluate(() => [...document.querySelectorAll('.desk button')].every((b) => { const r = b.getBoundingClientRect(); return r.right <= innerWidth - 47 + 0.5 && r.bottom <= innerHeight - 21 && r.top >= 0; })), 'sideways: buttons stay clear of the corners and the home bar');
  ok((await t.small()).length === 0 && await t.fits(), 'sideways: controls fit and are large enough', String(await t.small()));
  await t.shot('09-bullets');
  await t.button('Text and camera settings').click(); await page.getByLabel('Lens is on the other side').check(); await t.wait(150);
  ok(await page.evaluate(() => { const s = document.querySelector('.prompt').getBoundingClientRect(); return s.right > 785 && s.right <= 797; }), 'the script can move to the other side'); await t.shot('10-lens-right');
  await page.getByLabel('Lens is on the other side').uncheck(); await t.button('Close settings').click();
  await page.goto(`${HOME}?piece=4#/${(await page.evaluate(() => location.hash)).slice(2)}`); await page.waitForFunction(() => document.querySelector('video')?.videoWidth > 0); await t.wait(400);
  await record(t, 13, async () => { await t.wait(3000); await page.locator('.prompt').click(); await t.wait(200); ok(/2 of 4/.test(await page.innerText('.point')), 'tap shows the next point'); await t.shot('11-bullets-recording'); await t.wait(1500); await t.button('Clap').click(); });
  const count = await page.getByRole('group', { name: 'Pieces' }).getByRole('button').count();
  ok(count >= 2 && count <= 4, `long recording is split into pieces (${count})`);
  await t.shot('12-pieces');
  const edit = JSON.parse(await readFile((await take(t, 'Save edit file', 'edit2.json')).path, 'utf8'));
  ok(edit.pieces.length === count && edit.mode === 'bullets' && edit.shape === '16:9' && edit.cues[0].show === 'show: inguinal canal' && edit.mistakes[0].text === 'Comes when crying', 'edit file covers all pieces', JSON.stringify(edit).slice(0, 400));
  ok(edit.pieces.slice(1).every((x) => { const phase = x.startsAt; return phase > 3.9; }), 'pieces start after the set time');
  let sum = 0; const paths = [];
  for (let i = 0; i < count; i += 1) {
    if (i) { await page.getByRole('button', { name: `Piece ${i + 1}`, exact: true }).click(); await t.wait(400); }
    const got = await take(t, `Save piece ${i + 1} of ${count}`, `p${i}`); paths.push(got.path); const x = info(got.path);
    ok(x.video.width === 1920 && x.video.height === 1080 && x.audio && got.name.includes(`-piece${i + 1}.`), `piece ${i + 1} plays on its own in 1920×1080 with sound`, JSON.stringify(x));
    sum += Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', got.path]).toString().trim().split('\n').at(-1).replace(',', ''));
  }
  if (process.env.KEEP) { for (const [i, path] of paths.entries()) execFileSync('cp', [path, `${process.env.KEEP}/p${i}`]); await writeFile(`${process.env.KEEP}/edit.json`, JSON.stringify(edit)); }
  ok(Math.abs(sum - edit.seconds) < 0.6, `pieces add up to the whole (${sum.toFixed(1)} of ${edit.seconds} s)`);
  const px = pixels(paths[0], 1, 34); let clean = true; for (let r = 0; r < 34; r += 1) for (const [x, color] of [[5, [0x90, 0x20, 0x20]], [30, [0x20, 0x30, 0x90]], [55, [0x20, 0x70, 0x30]]]) if (!near(px, (r * 60 + x) * 3, color)) clean = false;
  ok(clean, 'sideways video is clean and not mirrored');
  await t.button('Record again').click(); await page.waitForFunction(() => document.querySelector('video')?.videoWidth > 0); await t.wait(300);
  await t.button('Record').click(); await t.wait(500); await t.button('Cancel').click(); ok(await page.locator('.count').count() === 0 && await t.button('Record').isVisible(), 'countdown can be cancelled');
  await t.button('Record').click(); await page.waitForSelector('.clock', { timeout: 9000 }); await t.wait(2500);
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForSelector('.player', { timeout: 9000 });
  ok(/phone was turned/.test(await page.innerText('main')), 'turning the phone stops and saves');
  await t.context.close();
}
/* ---------- Turning like an iPhone: the page hears "resize" before the screen has its new shape, and nothing after ---------- */
{
  const t = await open('d');
  const { page } = t;
  await page.addInitScript(() => { addEventListener('resize', (event) => { if (!event.isEarly) event.stopImmediatePropagation(); }, true); });
  await write(t, 'Turn', scriptText); await t.button('Open camera').click(); await page.waitForFunction(() => document.querySelector('video')?.videoWidth > 0); await t.wait(400);
  const turn = async (width, height) => {
    await page.evaluate(([w, h]) => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => w }); Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => h });
      const event = new Event('resize'); event.isEarly = true; dispatchEvent(event);
    }, [width, height]);
    await t.wait(60); await page.setViewportSize({ width, height }); await t.wait(1200);
    return page.evaluate(() => { const f = document.querySelector('.frame').getBoundingClientRect(); const s = document.querySelector('.prompt').getBoundingClientRect(); const W = document.documentElement.clientWidth; const H = document.documentElement.clientHeight;
      return { frame: [f.left, f.top, f.width, f.height].map(Math.round), prompt: [s.left, s.top, s.width, s.height].map(Math.round), inside: [f, s].every((r) => r.left >= -1 && r.top >= -1 && r.right <= W + 1 && r.bottom <= H + 1), ratio: f.width / f.height, area: (f.width * f.height) / (W * H), label: document.querySelector('.status').textContent }; });
  };
  for (const [width, height, ratio, label] of [[844, 390, 16 / 9, /YouTube/], [390, 844, 9 / 16, /Reel/], [844, 390, 16 / 9, /YouTube/], [390, 844, 9 / 16, /Reel/]]) {
    const now = await turn(width, height);
    ok(now.inside && Math.abs(now.ratio - ratio) < 0.01 && now.area > 0.7 && label.test(now.label), `turned to ${width}×${height}: picture and script fill the right place`, JSON.stringify(now));
    if (width > height) await t.shot('15-turned'); else await t.shot('16-turned-back');
  }
  await t.context.close();
}
/* ---------- Silence, blocked camera, a wrongly turned file, Safari with bars ---------- */
{
  ff('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '10', join(work, 'none.wav'));
  const t = await open('c', { width: 390, height: 664, mic: 'none.wav', insets: { top: 0, bottom: 0, left: 0, right: 0 } });
  const { page } = t;
  await write(t, 'Quiet', scriptText); ok(await t.fits(), 'fits inside Safari with its bars showing'); await t.button('Open camera').click();
  await page.waitForFunction(() => /Mic hears nothing/.test(document.querySelector('.mic')?.textContent)); ok(true, 'silent microphone is reported before recording');
  ok((await t.small()).length === 0 && await t.fits(), 'camera controls fit there too', String(await t.small())); await t.shot('13-small');
  await record(t, 4); ok(/No voice was found/.test(await page.innerText('main')), 'and after recording'); ok(!/Did you read/.test(await page.innerText('main')), 'a silent take teaches no pace');
  await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('eyeline'); q.onsuccess = () => { const s = q.result.transaction('takes', 'readwrite').objectStore('takes'); const g = s.getAll(); g.onsuccess = () => { s.put({ ...g.result[0], tall: false, method: 'direct' }).onsuccess = r; }; }; }));
  await page.reload(); await page.waitForSelector('.note.warn:has-text("came out turned")'); await t.wait(200);
  ok(await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('eyeline'); q.onsuccess = () => { const g = q.result.transaction('meta').objectStore('meta').get('settings'); g.onsuccess = () => r(g.result.value.redraw); }; })), 'a turned video is noticed and the other method is used next');
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError'); }; });
  await page.goto(HOME); await page.reload(); await page.locator('.sheet-row').click(); await t.button('Open camera').click(); await page.waitForSelector('text=Camera and microphone are blocked');
  ok(true, 'blocked camera explains what to do'); await t.shot('14-blocked');
  await t.context.close();
}
ok(outside.length === 0, 'nothing leaves the device', String(outside)); ok(errors.length === 0, 'no errors', errors.join(' | '));
server.closeAllConnections(); server.close(); await rm(work, { recursive: true, force: true });
console.log(failed ? `${failed} browser checks failed` : 'all browser checks passed'); process.exit(failed ? 1 : 0);
