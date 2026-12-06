// ─────────────────────────────────────────────────────────────
//  MEMORY — recording reactions, the memory fragments
// ─────────────────────────────────────────────────────────────
//
//  The recorder keeps the last ~1.2 s of the raw reflection in memory (never
//  saved or uploaded), with the face position and the emotion strength of
//  every frame. A strong reaction becomes a memory: a small, organic
//  photographic fragment that loops the reaction. Because the raw frames are
//  kept, the reveal can replay them through the same emotional rendering.
//
//  Fragments share one treatment but move like their emotion:
//    joy      expanding, overlapping, elastic layers
//    anger    irregular, compressed, splitting layers that jolt
//    sadness  elongated, translucent layers that trail and dissolve downward

import { PALETTE, rgba, intensityTone } from './palette.js?v=20';
import { grade } from './effects.js?v=20';
import { rng } from './brush.js?v=20';

const TAU = Math.PI * 2;
const ORB_FPS = 10;
const P = 256;        // fragment canvas size
const RB = 78;        // fragment base radius inside it

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export class FrameRecorder {
  constructor(seconds = 1.2, fps = ORB_FPS, width = 480) {
    this.n = Math.round(seconds * fps);
    this.interval = 1 / fps;
    this.width = width;
    this.frames = [];
    this.meta = [];
    this.head = 0; this.count = 0; this.acc = 0;
  }

  resize(W, H) {
    this.w = this.width;
    this.h = Math.round((this.width * H) / W);
    this.scale = this.w / W;            // canvas pixels → frame pixels
    this.frames = Array.from({ length: this.n }, () => makeCanvas(this.w, this.h));
    this.meta = new Array(this.n).fill(null);
    this.head = 0; this.count = 0;
  }

  // drawSource(ctx) draws the raw reflection in canvas pixels; meta = { face, fx }
  push(drawSource, meta, dt) {
    this.acc += dt;
    if (this.acc < this.interval) return;
    this.acc %= this.interval;
    const g = this.frames[this.head].getContext('2d');
    g.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    drawSource(g);
    g.setTransform(1, 0, 0, 1, 0, 0);
    this.meta[this.head] = meta;
    this.head = (this.head + 1) % this.n;
    this.count = Math.min(this.count + 1, this.n);
  }

  // Copies the recorded frames, oldest first.
  snapshot() {
    const frames = [], meta = [];
    for (let i = 0; i < this.count; i++) {
      const idx = (this.head - this.count + i + this.n) % this.n;
      const c = makeCanvas(this.w, this.h);
      c.getContext('2d').drawImage(this.frames[idx], 0, 0);
      frames.push(c);
      meta.push(this.meta[idx]);
    }
    return { frames, meta };
  }
}

// The outline of a fragment (unit radius), shaped by its emotion.
function makeShape(key, seed) {
  const r = rng(seed);
  const p = new Path2D();
  if (key === 'anger') {
    const m = 7 + ((r() * 3) | 0), a0 = r() * TAU;
    for (let k = 0; k < m; k++) {
      const a = a0 + (k / m) * TAU + (r() - 0.5) * 0.5, rr = 0.68 + r() * 0.36;
      const x = Math.cos(a) * rr * 1.08, y = Math.sin(a) * rr * 0.8;
      if (k) p.lineTo(x, y); else p.moveTo(x, y);
    }
  } else {
    const ph = r() * TAU, ph2 = r() * TAU, drip = r() * 0.3 + 0.35;
    for (let k = 0; k <= 48; k++) {
      const a = (k / 48) * TAU;
      let x, y;
      if (key === 'joy') {
        const rr = 1 + 0.09 * Math.sin(2 * a + ph) + 0.05 * Math.sin(5 * a + ph2);
        x = Math.cos(a) * rr * 1.04; y = Math.sin(a) * rr * 0.98;
      } else {
        const s = Math.sin(a);
        x = Math.cos(a) * 0.74 * (1 + 0.05 * Math.sin(3 * a + ph));
        y = s * 1.1 + (s > 0 ? Math.pow(s, 5) * 0.25 + 0.22 * Math.exp(-Math.pow((Math.cos(a) - drip + 0.5) * 5, 2)) * s : 0);
      }
      if (k) p.lineTo(x, y); else p.moveTo(x, y);
    }
  }
  p.closePath();
  return p;
}

export function makeOrb(key, recorder, face, W, H, now) {
  const { frames, meta } = recorder.snapshot();
  const s = recorder.scale;
  // the peak of the reaction: the recorded frame where this emotion was strongest
  let peak = Math.floor(frames.length * 0.7);
  let best = -1;
  meta.forEach((m, i) => { if (m && m.fx && m.fx[key] > best && m.face) { best = m.fx[key]; peak = i; } });
  const f = face || (meta[peak] && meta[peak].face) || { center: { x: W / 2, y: H / 2 }, width: H * 0.4, roll: 0 };
  const seed = (Math.random() * 1e9) | 0;
  return {
    key, frames, meta, peak,
    strength: Math.max(0.5, best),
    rs: s,                             // canvas → frame pixel scale
    face: face || null,
    crop: { x: f.center.x * s, y: f.center.y * s, r: f.width * 0.5 * s },
    x: f.center.x, y: f.center.y,      // current position on screen
    born: now,
    seed,
    shape: makeShape(key, seed),
    c: makeCanvas(P, P), lastIdx: -1,
    jx: 0, jtx: 0, jnext: 0,
  };
}

function frameIndex(orb, time) {
  const i = Math.floor((time - orb.born) * ORB_FPS);
  const n = orb.frames.length;
  return ((i % n) + n) % n;
}

// The frame (and its face/fx) to show at a point (0..1) of a replayed reaction.
export function clipAt(orb, local) {
  const n = orb.frames.length;
  const i = Math.min(n - 1, Math.max(0, Math.floor(local * n)));
  return { frame: orb.frames[i], meta: orb.meta[i] };
}

// Paints the fragment's current frame into its own small canvas: graded in its
// emotion's tones, cut to its organic shape, with an ink edge.
function paintFragment(orb, idx) {
  const c = orb.c, g = c.getContext('2d');
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.fillStyle = PALETTE.neutral[0];
  g.fillRect(0, 0, P, P);
  const s = orb.crop.r * 2.7, d = RB * 2.7;
  g.drawImage(orb.frames[idx], orb.crop.x - s / 2, orb.crop.y - s / 2, s, s, P / 2 - d / 2, P / 2 - d / 2, d, d);
  const v = 0.55 + 0.4 * Math.min(1, orb.strength);
  grade(g, P, P, orb.key === 'joy' ? v : 0, orb.key === 'anger' ? v : 0, orb.key === 'sadness' ? v : 0);
  // cut to shape
  g.globalCompositeOperation = 'destination-in';
  g.setTransform(RB, 0, 0, RB, P / 2, P / 2);
  g.fill(orb.shape);
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (orb.key === 'sadness') { // the bottom dissolves
    g.globalCompositeOperation = 'destination-out';
    const lg = g.createLinearGradient(0, P / 2 + RB * 0.2, 0, P / 2 + RB * 1.4);
    lg.addColorStop(0, 'rgba(0,0,0,0)');
    lg.addColorStop(1, 'rgba(0,0,0,0.85)');
    g.fillStyle = lg;
    g.fillRect(0, 0, P, P);
  }
  // ink edge
  g.globalCompositeOperation = 'source-over';
  g.setTransform(RB, 0, 0, RB, P / 2, P / 2);
  g.lineJoin = 'round';
  g.strokeStyle = rgba(PALETTE[orb.key][0], 0.85);
  g.lineWidth = 3 / RB;
  g.stroke(orb.shape);
  g.strokeStyle = intensityTone(orb.key, 0.9, 0.5);
  g.lineWidth = 1.2 / RB;
  g.stroke(orb.shape);
  g.setTransform(1, 0, 0, 1, 0, 0);
}

// Draws a memory fragment at (x, y) with radius R.
export function drawOrb(ctx, orb, x, y, R, time, alpha = 1) {
  if (R < 1 || alpha <= 0) return;
  const idx = frameIndex(orb, time);
  if (idx !== orb.lastIdx) { paintFragment(orb, idx); orb.lastIdx = idx; }
  const k = R / RB;            // canvas → screen
  const S = P * k;
  const t = time + (orb.seed % 100);
  ctx.save();
  if (orb.key === 'joy') {
    // expanding, overlapping, elastic layers
    const el = 1 + 0.06 * Math.sin(t * 4.2);
    const layers = [[1.42, 0.16, -0.16], [1.18, 0.32, -0.07], [1, 1, 0]];
    for (const [sc, al, lift] of layers) {
      const s2 = S * sc * (sc > 1 ? el : 1);
      ctx.globalAlpha = alpha * al;
      ctx.globalCompositeOperation = sc > 1 ? 'screen' : 'source-over';
      ctx.drawImage(orb.c, x - s2 / 2, y - s2 / 2 + lift * R, s2, s2);
    }
  } else if (orb.key === 'anger') {
    // compressed, split into two slipping layers that jolt
    if (time >= orb.jnext) { orb.jtx = (Math.random() - 0.5) * 0.4; orb.jnext = time + 0.2 + Math.random() * 0.5; }
    orb.jx += (orb.jtx - orb.jx) * 0.45;
    const h = S * 0.86, cut = 0.48;
    ctx.globalAlpha = alpha;
    ctx.drawImage(orb.c, 0, 0, P, P * cut, x - S / 2 + orb.jx * R, y - h / 2, S, h * cut);
    ctx.drawImage(orb.c, 0, P * cut, P, P * (1 - cut), x - S / 2 - orb.jx * R * 0.6, y - h / 2 + h * cut + R * 0.04, S, h * (1 - cut));
    ctx.globalAlpha = alpha * 0.25;
    ctx.drawImage(orb.c, x - S * 0.6, y - h * 0.5, S * 1.2, h * 0.9);
  } else {
    // elongated, translucent trails sinking below
    const sway = Math.sin(t * 0.9) * R * 0.05;
    for (let i = 3; i >= 1; i--) {
      ctx.globalAlpha = alpha * (0.32 / i);
      ctx.drawImage(orb.c, x - S / 2 + sway * i, y - S / 2 + R * 0.32 * i, S, S * (1 + 0.18 * i));
    }
    ctx.globalAlpha = alpha;
    ctx.drawImage(orb.c, x - S / 2, y - S * 0.55, S, S * 1.1);
  }
  ctx.restore();
}
