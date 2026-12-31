// camera.js: the front camera, the microphone level and the recorder. The script is drawn by the page above the picture, never into it.

import { BITRATE, LEVEL_STEP, recordingPlan } from './prompter.js';

const TYPES = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
export const supported = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
export const isUpright = () => innerHeight >= innerWidth;

export class Camera {
  constructor(video) { this.video = video; this.levels = []; this.stream = null; this.recorder = null; }

  async open(mic) {
    this.close();
    // Sideways numbers on purpose: Safari then turns the picture to match how the phone is held.
    const video = { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } };
    const audio = { echoCancellation: false, noiseSuppression: false, ...(mic ? { deviceId: { ideal: mic } } : {}) };
    const opening = navigator.mediaDevices.getUserMedia({ video, audio });
    const turn = this.turn = {};
    const stream = await opening;
    if (this.turn !== turn) { stream.getTracks().forEach((t) => t.stop()); return false; } // closed while the phone was asking
    this.stream = stream;
    this.video.srcObject = stream;
    this.video.muted = true;
    await this.video.play().catch(() => {});
    for (const track of stream.getTracks()) track.addEventListener('ended', () => this.onlost?.());
    this.listen(stream);
    return true;
  }

  /** Measures the sound ten times a second. */
  listen(stream) {
    this.context = new (window.AudioContext || window.webkitAudioContext)();
    this.context.resume?.().catch(() => {});
    const analyser = this.context.createAnalyser();
    analyser.fftSize = 2048;
    this.context.createMediaStreamSource(stream).connect(analyser);
    const wave = new Float32Array(analyser.fftSize);
    this.meter = setInterval(() => {
      if (this.context.state !== 'running') { this.context.resume?.().catch(() => {}); return; }
      analyser.getFloatTimeDomainData(wave);
      const level = 10 * Math.log10(wave.reduce((sum, x) => sum + x * x, 0) / wave.length + 1e-10);
      this.levels.push(level);
      if (!this.recording && this.levels.length > 50) this.levels.shift();
      this.onlevel?.(level);
    }, LEVEL_STEP * 1000);
  }

  async mics() {
    const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    return all.filter((d) => d.kind === 'audioinput' && d.deviceId).map((d, i) => ({ id: d.deviceId, name: d.label || `Microphone ${i + 1}` }));
  }

  /** The shape really shown on screen: one frame on a tiny canvas, then look at which corner has paint. */
  drawnShape() {
    const { videoWidth, videoHeight } = this.video;
    if (!videoWidth) return null;
    const probe = document.createElement('canvas');
    probe.width = probe.height = 16;
    const pen = probe.getContext('2d', { willReadFrequently: true });
    pen.scale(16 / Math.max(videoWidth, videoHeight), 16 / Math.max(videoWidth, videoHeight));
    pen.drawImage(this.video, 0, 0);
    const painted = (x, y) => pen.getImageData(x, y, 1, 1).data[3] > 0;
    const [long, short] = [Math.max(videoWidth, videoHeight), Math.min(videoWidth, videoHeight)];
    const [low, right] = [painted(1, 14), painted(14, 1)];
    if (low && !right) return { width: short, height: long };
    if (right && !low) return { width: long, height: short };
    return { width: videoWidth, height: videoHeight };
  }

  get recording() { return this.recorder?.state === 'recording'; }

  /** Starts recording. onpiece(part, blob) is called every second and once more at the end of each part. */
  start({ redraw, onpiece }) {
    const drawn = this.drawnShape();
    if (!drawn) throw new Error('The camera has no picture yet. Wait a second, then try again.');
    const settings = this.stream.getVideoTracks()[0].getSettings();
    const plan = recordingPlan({ tall: isUpright(), drawn, track: { width: settings.width, height: settings.height }, redraw });
    this.source = plan.mode === 'redraw' ? this.redraw(plan) : this.stream;
    this.onpiece = onpiece;
    this.part = -1;
    this.finishing = [];
    this.levels = [];
    this.run();
    return { ...plan, mime: this.recorder.mimeType || TYPES.find((type) => MediaRecorder.isTypeSupported(type)) || 'video/mp4' };
  }

  run() {
    const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(this.source, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: BITRATE, audioBitsPerSecond: 128_000, videoKeyFrameIntervalDuration: 1000 });
    const part = this.part + 1;
    recorder.ondataavailable = (event) => { if (event.data.size) this.onpiece(part, event.data); };
    const finished = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.onerror = () => { if (this.recorder === recorder) this.onlost?.(); };
    recorder.start(1000);
    this.finishing.push(finished);
    this.part = part;
    this.recorder = recorder;
  }

  /** Ends this part and carries on in a new one. The new recorder starts first, so nothing falls between them. */
  split() {
    const old = this.recorder;
    this.run();
    old.stop();
  }

  /** Copies each camera frame to a canvas of the right shape and records that. */
  redraw({ x, y, w, h, width, height }) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const pen = canvas.getContext('2d', { alpha: false });
    const paint = () => pen.drawImage(this.video, x, y, w, h, 0, 0, width, height);
    const next = this.video.requestVideoFrameCallback ? (f) => this.video.requestVideoFrameCallback(f) : (f) => requestAnimationFrame(f);
    const token = this.painting = {};
    const loop = () => { if (this.painting !== token) return; paint(); next(loop); };
    paint();
    next(loop);
    const stream = canvas.captureStream(30);
    this.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
    return stream;
  }

  async stop() {
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    await Promise.all(this.finishing || []);
    if (this.source && this.source !== this.stream) this.source.getVideoTracks().forEach((track) => track.stop());
    this.source = null;
    this.painting = null;
    const levels = this.levels;
    this.levels = [];
    return levels;
  }

  close() {
    this.turn = null;
    this.painting = null;
    clearInterval(this.meter);
    this.context?.close().catch(() => {});
    this.context = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.levels = [];
  }
}
