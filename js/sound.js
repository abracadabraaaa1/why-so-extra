// ─────────────────────────────────────────────────────────────
//  SOUND — synthesized live with Web Audio (no audio files)
// ─────────────────────────────────────────────────────────────
//
//  Nothing literal: no laughs, no growls, no sobs. Every emotion is a texture
//  that reacts the way its visuals do, and grows with intensity.
//
//    ROOM     a low, dark drone with a little air. The calm self.
//    JOY      overflow: warm partials that open up, brighten and echo outward.
//    ANGER    pressure: a low, saturated mass that moves in abrupt steps and
//             gets denser and harsher the stronger it is. Very little space.
//    SADNESS  absorption: a soft low chord that sinks in pitch, soaked in
//             reverb, with occasional drops of ink falling into it.
//
//  Events: a memory is pressed like an ink stamp; the reveal is a reversed
//  swell; during the replay everything wavers slightly (it isn't you any more);
//  the core memory settles into a quiet mix of the emotions you showed.
//
//  Audio only starts after a tap or a key press (browser rule). Muting is
//  remembered on this device, and a muted mirror never creates any audio at all.

const STORE = 'why-so-extra:muted';
const VOLUME = 0.75;
const KEYS = ['joy', 'anger', 'sadness'];

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[(Math.random() * a.length) | 0];
const clamp01 = (v) => Math.max(0, Math.min(1, v));

function readMuted() {
  try { return localStorage.getItem(STORE) === '1'; } catch { return false; }
}
function writeMuted(v) {
  try { localStorage.setItem(STORE, v ? '1' : '0'); } catch { /* private mode: fine */ }
}

export class Sound {
  constructor() {
    this.muted = readMuted();
    this.ctx = null;
    this.mode = 'home';
    this.modeT = 0;
    this.target = { joy: 0, anger: 0, sadness: 0 };
    this.cur = { joy: 0, anger: 0, sadness: 0 };
    this.shares = { joy: 0, anger: 0, sadness: 0 };
    this.brushLevel = 0;
    this.brushKind = 'joy';
    this.paramT = 0;
    this.nextDrift = 2;
    this.nextStep = 0;
    this.nextDrip = 0;
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend().catch(() => {});
      else if (!this.muted) this.ctx.resume().catch(() => {});
    });
  }

  // Call from a user gesture (tap, click, key).
  start() {
    if (this.muted) return;
    if (this.ctx) {
      if (this.ctx.state !== 'running' && !document.hidden) this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.build(new AC({ latencyHint: 'playback' }));
      this.ctx.resume().catch(() => {});
    } catch (e) {
      console.warn('Sound unavailable', e);
      this.ctx = null;
    }
  }

  toggle() { this.setMuted(!this.muted); return this.muted; }

  setMuted(m) {
    this.muted = m;
    writeMuted(m);
    if (!m) { this.start(); if (this.ctx) this.master.gain.setTargetAtTime(VOLUME, this.ctx.currentTime, 0.25); return; }
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    clearTimeout(this._sus);
    this._sus = setTimeout(() => { if (this.muted) this.ctx.suspend().catch(() => {}); }, 300);
  }

  get live() { return this.ctx && !this.muted && this.ctx.state === 'running'; }

  // ---------- The graph ----------

  build(ctx) {
    this.ctx = ctx;
    const t = ctx.currentTime;
    this.noise = noiseBuffer(ctx, 3);

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 14; comp.ratio.value = 4;
    comp.attack.value = 0.01; comp.release.value = 0.35;
    comp.connect(ctx.destination);
    this.master = gain(ctx, 0, comp);
    this.master.gain.setTargetAtTime(this.muted ? 0 : VOLUME, t, 1.4); // fade in, never a jump

    // a long, dark reverb (generated, so it costs no download)
    const rev = ctx.createConvolver();
    rev.buffer = impulse(ctx, 3.4, 2.4);
    gain(ctx, 0.8, this.master, rev);
    this.revIn = gain(ctx, 1, rev);

    // an echo for joy: things repeat outward
    const delay = ctx.createDelay(1.5);
    delay.delayTime.value = 0.37;
    const dLp = filter(ctx, 'lowpass', 2400, 0.4);
    const fb = gain(ctx, 0.36);
    delay.connect(dLp); dLp.connect(fb); fb.connect(delay);
    const echoOut = gain(ctx, 0.55, this.master, dLp);
    echoOut.connect(this.revIn);
    this.echoIn = gain(ctx, 1, delay);

    // everything that wavers during the replay ("it isn't you")
    this.waver = gain(ctx, 0);
    lfo(ctx, 0.37, 1, this.waver);
    const detuned = [];

    // ROOM: drone + air
    this.bed = gain(ctx, 0, this.master);
    send(ctx, this.bed, this.revIn, 0.45);
    const bedLp = filter(ctx, 'lowpass', 330, 0.6, this.bed);
    lfo(ctx, 0.041, 110, bedLp.frequency);
    for (const [f, type, g] of [[55, 'sine', 0.2], [82.6, 'triangle', 0.08], [110.3, 'sine', 0.14], [164.4, 'sine', 0.05], [220.6, 'sine', 0.02]]) {
      const o = osc(ctx, type, f, gain(ctx, g, bedLp));
      o.detune.value = rand(-5, 5);
      detuned.push(o);
    }
    const airG = gain(ctx, 0.04, this.bed);
    lfo(ctx, 0.067, 0.02, airG.gain);
    loopNoise(ctx, this.noise, filter(ctx, 'bandpass', 650, 0.5, airG));

    // JOY: overflow
    const J = (this.joy = {});
    J.out = gain(ctx, 1, this.master);
    send(ctx, J.out, this.echoIn, 0.55);
    send(ctx, J.out, this.revIn, 0.5);
    J.lp = filter(ctx, 'lowpass', 900, 0.7, J.out);
    J.parts = [1, 1.5, 2, 2.5, 3, 4].map((m, i) => {
      const trem = gain(ctx, 0.75, J.lp);
      lfo(ctx, 0.19 + i * 0.11, 0.25, trem.gain);
      const g = gain(ctx, 0, trem);
      const o = osc(ctx, i % 2 ? 'sine' : 'triangle', 196 * m, g);
      o.detune.value = rand(-6, 6);
      detuned.push(o);
      return { o, g };
    });

    // ANGER: pressure
    const A = (this.anger = {});
    A.out = gain(ctx, 1, this.master);
    send(ctx, A.out, this.revIn, 0.12);
    A.amp = gain(ctx, 0, A.out);
    A.lp = filter(ctx, 'lowpass', 180, 5, A.amp);
    const shaper = ctx.createWaveShaper();
    shaper.curve = driveCurve(3.2);
    shaper.oversample = '2x';
    shaper.connect(A.lp);
    A.pre = gain(ctx, 0, shaper);
    for (const [f, type, g] of [[46.25, 'sawtooth', 0.5], [46.25 * 1.011, 'sawtooth', 0.5], [69.3, 'square', 0.25]]) {
      detuned.push(osc(ctx, type, f, gain(ctx, g, A.pre)));
    }
    A.grit = gain(ctx, 0, A.amp);
    loopNoise(ctx, this.noise, filter(ctx, 'bandpass', 1900, 2.2, A.grit));

    // SADNESS: absorption
    const D = (this.sadness = {});
    D.out = gain(ctx, 0.5, this.master);
    D.wet = gain(ctx, 1, this.revIn);
    D.lp = filter(ctx, 'lowpass', 500, 0.5, D.out);
    D.lp.connect(D.wet);
    const breath = gain(ctx, 0.8, D.lp);
    lfo(ctx, 0.11, 0.2, breath.gain);
    D.parts = [[98, 'sine'], [146.8, 'triangle'], [233.1, 'sine'], [293.7, 'sine']].map(([f, type]) => {
      const g = gain(ctx, 0, breath);
      const o = osc(ctx, type, f, g);
      detuned.push(o);
      return { o, g };
    });

    // the brush: dragging a gesture on the home screen
    this.brushG = gain(ctx, 0, this.master);
    send(ctx, this.brushG, this.revIn, 0.35);
    this.brushF = filter(ctx, 'bandpass', 700, 0.9, this.brushG);
    loopNoise(ctx, this.noise, this.brushF);

    for (const o of detuned) this.waver.connect(o.detune);
    this.setMode(this.mode, true);
  }

  // ---------- What the app tells us ----------

  setMode(mode, force = false) {
    if (mode === 'intro') mode = 'home';
    if (mode === this.mode && !force) return;
    this.mode = mode;
    this.modeT = 0;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const bed = { home: 0.55, mirror: 0.4, takeover: 0.3, reveal: 0.22, ending: 0.42 }[mode] ?? 0.4;
    this.bed.gain.setTargetAtTime(bed, t, 1.2);
    this.waver.gain.setTargetAtTime(mode === 'reveal' ? 16 : 0, t, 0.6);
    if (mode !== 'takeover' && mode !== 'reveal') this.setLevels(null);
  }

  // Strength of each emotion right now (0 … ~1.3), or null for calm.
  setLevels(fx) {
    for (const k of KEYS) this.target[k] = fx ? clamp01((fx[k] || 0) / 1.15) : 0;
  }

  // The core memory: it keeps a quiet mix of the emotions she showed.
  ending(orbs) {
    const n = Math.max(1, orbs.length);
    for (const k of KEYS) this.shares[k] = orbs.filter((o) => o.key === k).length / n;
    this.setMode('ending');
    if (!this.live) return;
    const t = this.ctx.currentTime;
    this.thump(t, 0.7);
    [98, 146.8, 196].forEach((f, i) => this.tone(f, t + 0.15 + i * 0.12, 0.05, 4.5, { wet: 1, dry: 0.45 }));
  }

  // A memory is captured: an ink stamp, coloured by its emotion.
  stamp(key, k = 1) {
    if (!this.live) return;
    const t = this.ctx.currentTime;
    this.thump(t, k);
    this.paper(t, 0.12 * k);
    this.accent(key, t, k);
  }

  // Home screen: tapping or throwing a gesture multiplies it.
  multiply(key) {
    if (!this.live) return;
    const t = this.ctx.currentTime;
    this.thump(t, 0.35);
    this.accent(key, t, 0.55);
  }

  // Home screen: dragging a gesture (speed in CSS px per second).
  brush(speed, key) {
    this.brushLevel = Math.max(this.brushLevel, Math.min(1, speed / 2200));
    this.brushKind = key;
  }

  // The memories fly back into her face: a reversed swell that cuts off.
  absorb(dur = 1.2) {
    if (!this.live) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const f = filter(ctx, 'bandpass', 180, 1.3);
    const g = gain(ctx, 0, this.master);
    send(ctx, g, this.revIn, 0.5);
    f.connect(g);
    const src = noiseSource(ctx, this.noise, f);
    f.frequency.setValueAtTime(180, t);
    f.frequency.exponentialRampToValueAtTime(2600, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.16, t + dur * 0.95);
    g.gain.linearRampToValueAtTime(0, t + dur * 0.95 + 0.04);
    src.start(t); src.stop(t + dur + 0.1);
    this.tone(55, t, 0.12, dur + 0.05, { attack: dur * 0.9, dry: 1, wet: 0.3, cut: true });
  }

  // ---------- Every frame ----------

  update(dt) {
    if (!this.live) return;
    const ctx = this.ctx, t = ctx.currentTime;
    this.modeT += dt;

    if (this.mode === 'ending') {
      const k = 0.16 + 0.16 * Math.exp(-this.modeT / 4);
      for (const e of KEYS) this.target[e] = this.shares[e] * k;
    }
    for (const e of KEYS) {
      const up = this.target[e] > this.cur[e];
      const rate = e === 'anger' ? (up ? 9 : 3) : e === 'joy' ? (up ? 5 : 1.6) : (up ? 2 : 0.8);
      this.cur[e] += (this.target[e] - this.cur[e]) * (1 - Math.exp(-dt * rate));
    }
    this.brushLevel *= Math.exp(-dt * 7);

    // anger moves in abrupt steps, not smoothly (like its visuals)
    const a = this.cur.anger;
    if (a > 0.03 && t >= this.nextStep) {
      this.nextStep = t + rand(0.07, 0.32) * (1.45 - a * 0.75);
      const base = 160 + 1400 * Math.pow(a, 1.3);
      this.anger.amp.gain.setTargetAtTime(a * rand(0.4, 1) * 0.55, t, 0.006);
      this.anger.lp.frequency.setTargetAtTime(base * rand(0.65, 1.35), t, 0.01);
    } else if (a <= 0.03) {
      this.anger.amp.gain.setTargetAtTime(0, t, 0.1);
    }

    // sadness: drops of ink, more often the stronger it is
    const s = this.cur.sadness;
    if (s > 0.3 && t >= this.nextDrip) {
      this.nextDrip = t + rand(0.8, 3) * (1.5 - s);
      this.drip(t, s);
    }

    // ambient drift on the home screen and on the core memory
    if ((this.mode === 'home' || this.mode === 'ending') && t >= this.nextDrift) {
      this.nextDrift = t + rand(5, 11);
      this.drift(t);
    }

    // continuous parameters, ~30 times a second
    if ((this.paramT += dt) < 0.033) return;
    this.paramT = 0;
    const j = this.cur.joy;
    this.joy.parts.forEach((p, i) => {
      p.g.gain.setTargetAtTime(0.1 * Math.pow(j, 1 + i * 0.7), t, 0.08);
      p.o.frequency.setTargetAtTime(196 * [1, 1.5, 2, 2.5, 3, 4][i] * Math.pow(2, (22 * j) / 1200), t, 0.3);
    });
    this.joy.lp.frequency.setTargetAtTime(650 + 3600 * j, t, 0.1);

    this.anger.pre.gain.setTargetAtTime(0.75 * Math.sqrt(a), t, 0.03);
    this.anger.grit.gain.setTargetAtTime(0.3 * a * a, t, 0.03);

    this.sadness.parts.forEach((p, i) => {
      p.g.gain.setTargetAtTime(0.13 * Math.pow(s, 1 + i * 0.45), t, 0.25);
      p.o.frequency.setTargetAtTime([98, 146.8, 233.1, 293.7][i] * Math.pow(2, (-150 * s) / 1200), t, 1.8); // it sinks
    });
    this.sadness.lp.frequency.setTargetAtTime(320 + 900 * s, t, 0.3);

    const b = this.brushLevel, bk = this.brushKind;
    this.brushG.gain.setTargetAtTime(0.11 * b, t, 0.03);
    this.brushF.frequency.setTargetAtTime((bk === 'joy' ? 900 : bk === 'anger' ? 600 : 380) * (0.6 + b * 1.6), t, 0.04);
    this.brushF.Q.setTargetAtTime(bk === 'anger' ? 3 : 0.9, t, 0.05);
  }

  // ---------- Small sounds ----------

  // a pressed, felt thump (no click)
  thump(t, k) {
    const ctx = this.ctx;
    const g = gain(ctx, 0, this.master);
    send(ctx, g, this.revIn, 0.25);
    const o = osc(ctx, 'sine', 82, g, false);
    o.frequency.setValueAtTime(82, t);
    o.frequency.exponentialRampToValueAtTime(41, t + 0.32);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.34 * k, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.5);
    o.start(t); o.stop(t + 0.55);
  }

  // the paper under the stamp
  paper(t, v) {
    const ctx = this.ctx;
    const g = gain(ctx, 0, this.master);
    const src = noiseSource(ctx, this.noise, filter(ctx, 'lowpass', 1300, 0.7, g));
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.18);
    src.start(t, rand(0, 2)); src.stop(t + 0.2);
  }

  // a single soft tone with its own envelope
  tone(f, t, v, dur, { type = 'sine', attack = 0.02, wet = 0.6, dry = 0.6, echo = 0, glide = 1, cut = false } = {}) {
    const ctx = this.ctx;
    const g = gain(ctx, 0);
    if (dry) send(ctx, g, this.master, dry);
    if (wet) send(ctx, g, this.revIn, wet);
    if (echo) send(ctx, g, this.echoIn, echo);
    const o = osc(ctx, type, f, g, false);
    if (glide !== 1) o.frequency.exponentialRampToValueAtTime(f * glide, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + attack);
    if (cut) g.gain.linearRampToValueAtTime(0, t + dur);
    else g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.start(t); o.stop(t + dur + 0.05);
  }

  accent(key, t, k) {
    if (key === 'joy') {
      // a bloom of partials that keeps echoing outward
      [392, 587.3, 784, 987.8].forEach((f, i) => this.tone(f, t + i * 0.045, 0.045 * k, 1.8, { type: i ? 'sine' : 'triangle', attack: 0.04, echo: 0.8, wet: 0.5, dry: 0.5 }));
    } else if (key === 'anger') {
      // a second, harder press and a short saturated crack
      this.thump(t + 0.09, 0.8 * k);
      const ctx = this.ctx;
      const g = gain(ctx, 0, this.master);
      const sh = ctx.createWaveShaper();
      sh.curve = driveCurve(6);
      const bp = filter(ctx, 'bandpass', 850, 1.1, sh);
      sh.connect(g);
      const src = noiseSource(ctx, this.noise, bp);
      const t2 = t + 0.09;
      g.gain.setValueAtTime(0, t2);
      g.gain.linearRampToValueAtTime(0.09 * k, t2 + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0005, t2 + 0.22);
      src.start(t2, rand(0, 2)); src.stop(t2 + 0.25);
    } else {
      // one low note that sinks and soaks into the room
      this.tone(196, t + 0.05, 0.07 * k, 3, { attack: 0.12, glide: 0.89, wet: 1, dry: 0.35 });
      this.tone(98, t + 0.05, 0.05 * k, 3.4, { attack: 0.2, glide: 0.89, wet: 0.8, dry: 0.4 });
    }
  }

  drip(t, s) {
    const f = rand(420, 640);
    this.tone(f, t, 0.05 * s, 0.9, { attack: 0.008, glide: 0.42, wet: 1, dry: 0.3 });
  }

  drift(t) {
    const f = pick([220, 246.9, 293.7, 329.6, 392, 440]) * (Math.random() < 0.35 ? 0.5 : 1);
    const ctx = this.ctx;
    const g = gain(ctx, 0);
    const lp = filter(ctx, 'lowpass', 1000, 0.5, g);
    let out = g;
    if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = rand(-0.6, 0.6); g.connect(p); out = p; }
    send(ctx, out, this.master, 0.35);
    send(ctx, out, this.revIn, 1);
    const o1 = osc(ctx, 'triangle', f, lp, false);
    const o2 = osc(ctx, 'sine', f * 1.004, lp, false);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.035, t + 3.5);
    g.gain.linearRampToValueAtTime(0, t + 9);
    for (const o of [o1, o2]) { o.start(t); o.stop(t + 9.1); }
  }
}

// ---------- Helpers ----------

function gain(ctx, v, to, from) {
  const g = ctx.createGain();
  g.gain.value = v;
  if (from) from.connect(g);
  if (to) g.connect(to);
  return g;
}
function send(ctx, from, to, v) { return gain(ctx, v, to, from); }
function filter(ctx, type, f, q, to) {
  const n = ctx.createBiquadFilter();
  n.type = type; n.frequency.value = f; n.Q.value = q;
  if (to) n.connect(to);
  return n;
}
function osc(ctx, type, f, to, start = true) {
  const o = ctx.createOscillator();
  o.type = type; o.frequency.value = f;
  if (to) o.connect(to);
  if (start) o.start();
  return o;
}
function lfo(ctx, rate, depth, param) {
  const o = osc(ctx, 'sine', rate, null);
  const g = gain(ctx, depth, param, o);
  return g;
}
function noiseBuffer(ctx, seconds) {
  const b = ctx.createBuffer(1, Math.round(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = b.getChannelData(0);
  // slightly pink (softer than white noise)
  let p = 0;
  for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; p = p * 0.86 + w * 0.14; d[i] = (w * 0.35 + p * 1.6) * 0.8; }
  return b;
}
function noiseSource(ctx, buf, to) {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.connect(to);
  return s;
}
function loopNoise(ctx, buf, to) {
  const s = noiseSource(ctx, buf, to);
  s.loop = true;
  s.start(0, Math.random() * buf.duration);
  return s;
}
function impulse(ctx, seconds, decay) {
  const len = Math.round(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let y = 0;
    for (let i = 0; i < len; i++) {
      const k = i / len;
      const a = 0.9 - 0.75 * k; // the tail gets darker
      y += ((Math.random() * 2 - 1) - y) * a;
      d[i] = y * Math.pow(1 - k, decay) * 0.5;
    }
  }
  return b;
}
function driveCurve(drive) {
  const n = 1024, c = new Float32Array(n), norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(x * drive) / norm; }
  return c;
}
