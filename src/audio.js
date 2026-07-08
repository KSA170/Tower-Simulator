// Procedural WebAudio sound effects — no assets, everything synthesized.

let ac = null;
let master = null;
let muted = false;
let lastThud = 0;

function ensureCtx() {
  if (ac) return true;
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 6;
    master = ac.createGain();
    master.gain.value = 0.55;
    master.connect(comp);
    comp.connect(ac.destination);
  } catch { return false; }
  return true;
}

export function unlockAudio() {
  if (!ensureCtx()) return;
  if (ac.state === 'suspended') ac.resume();
}

export function setMuted(m) { muted = m; }
export function isMuted() { return muted; }

let noiseBuf = null;
function noise() {
  if (!noiseBuf) {
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = ac.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  return src;
}

function env(gainNode, t0, attack, peak, decay) {
  const g = gainNode.gain;
  g.setValueAtTime(0.0001, t0);
  g.exponentialRampToValueAtTime(Math.max(peak, 0.0001), t0 + attack);
  g.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
}

// impact thud — intensity 0..1
export function thud(intensity) {
  if (muted || !ensureCtx()) return;
  const now = performance.now();
  if (now - lastThud < 35) return;
  lastThud = now;
  const t = ac.currentTime;
  const src = noise();
  src.playbackRate.value = 0.6 + Math.random() * 0.6;
  const f = ac.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = 140 + 420 * intensity;
  const g = ac.createGain();
  env(g, t, 0.003, 0.1 + 0.5 * intensity, 0.07 + 0.13 * intensity);
  src.connect(f).connect(g).connect(master);
  src.start(t);
  src.stop(t + 0.3);
}

// explosion boom — size 0..1 (1 = nuke)
export function boom(size) {
  if (muted || !ensureCtx()) return;
  const t = ac.currentTime;
  const dur = 0.5 + size * 2.2;
  // low sine body
  const o = ac.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(90 + 40 * size, t);
  o.frequency.exponentialRampToValueAtTime(26, t + dur);
  const og = ac.createGain();
  env(og, t, 0.005, 0.5 + 0.5 * size, dur);
  o.connect(og).connect(master);
  o.start(t); o.stop(t + dur + 0.1);
  // noise blast
  const n = noise();
  const f = ac.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(900 + 2500 * size, t);
  f.frequency.exponentialRampToValueAtTime(120, t + dur * 0.8);
  const ng = ac.createGain();
  env(ng, t, 0.004, 0.35 + 0.45 * size, dur * 0.8);
  n.connect(f).connect(ng).connect(master);
  n.start(t); n.stop(t + dur);
}

export function whoosh(dur = 0.5, vol = 0.2) {
  if (muted || !ensureCtx()) return;
  const t = ac.currentTime;
  const n = noise();
  const f = ac.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = 1.2;
  f.frequency.setValueAtTime(240, t);
  f.frequency.exponentialRampToValueAtTime(1400, t + dur);
  const g = ac.createGain();
  env(g, t, dur * 0.4, vol, dur * 0.6);
  n.connect(f).connect(g).connect(master);
  n.start(t); n.stop(t + dur + 0.1);
}

export function pew() {
  if (muted || !ensureCtx()) return;
  const t = ac.currentTime;
  const o = ac.createOscillator();
  o.type = 'square';
  o.frequency.setValueAtTime(200 + Math.random() * 60, t);
  o.frequency.exponentialRampToValueAtTime(70, t + 0.05);
  const g = ac.createGain();
  env(g, t, 0.002, 0.12, 0.05);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + 0.08);
}

export function crack() {
  if (muted || !ensureCtx()) return;
  const t = ac.currentTime;
  const n = noise();
  const f = ac.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 1800;
  const g = ac.createGain();
  env(g, t, 0.002, 0.5, 0.1);
  n.connect(f).connect(g).connect(master);
  n.start(t); n.stop(t + 0.15);
  setTimeout(() => boom(0.18), 60);
}

export function popSound() {
  if (muted || !ensureCtx()) return;
  const t = ac.currentTime;
  const o = ac.createOscillator();
  o.type = 'triangle';
  o.frequency.setValueAtTime(500, t);
  o.frequency.exponentialRampToValueAtTime(90, t + 0.1);
  const g = ac.createGain();
  env(g, t, 0.003, 0.25, 0.1);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + 0.15);
}

// a discordant cluster for the falling piano
export function pianoChord() {
  if (muted || !ensureCtx()) return;
  const t = ac.currentTime;
  for (const f of [138.6, 185, 233.1, 311.1, 466.2]) {
    const o = ac.createOscillator();
    o.type = 'triangle';
    o.frequency.value = f * (1 + (Math.random() - 0.5) * 0.02);
    const g = ac.createGain();
    env(g, t, 0.004, 0.12, 0.9 + Math.random() * 0.5);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + 1.6);
  }
}

export function rumble(dur = 4) {
  if (muted || !ensureCtx()) return;
  const t = ac.currentTime;
  const n = noise();
  n.playbackRate.value = 0.3;
  const f = ac.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = 90;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.5, t + 0.3);
  g.gain.setValueAtTime(0.5, t + dur - 0.6);
  g.gain.linearRampToValueAtTime(0.0001, t + dur);
  n.connect(f).connect(g).connect(master);
  n.start(t); n.stop(t + dur + 0.1);
}
