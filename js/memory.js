// ─────────────────────────────────────────────────────────────
//  MEMORY — Filter 2 "The Orbs"
// ─────────────────────────────────────────────────────────────
//
//  The recorder keeps the last ~1.2 s of the mirror in memory (never saved or uploaded).
//  When she has a strong reaction, those frames become a memory orb: a glowing sphere
//  that loops her own reaction. In the reveal the orbs replay without her,
//  and at the end they merge into one "core memory" made of all her faces.

import { EMOTIONS } from './emotions.js?v=7';

const TAU = Math.PI * 2;
const ORB_FPS = 10;

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export class FrameRecorder {
  constructor(seconds = 1.2, fps = ORB_FPS) {
    this.n = Math.round(seconds * fps);
    this.interval = 1 / fps;
    this.frames = [];
    this.head = 0; this.count = 0; this.acc = 0;
  }

  resize(W, H) {
    this.w = 480;
    this.h = Math.round((480 * H) / W);
    this.frames = Array.from({ length: this.n }, () => makeCanvas(this.w, this.h));
    this.head = 0; this.count = 0;
  }

  push(src, dt) {
    this.acc += dt;
    if (this.acc < this.interval) return;
    this.acc %= this.interval;
    this.frames[this.head].getContext('2d').drawImage(src, 0, 0, this.w, this.h);
    this.head = (this.head + 1) % this.n;
    this.count = Math.min(this.count + 1, this.n);
  }

  // Copies the recorded frames, oldest first.
  snapshot(fallbackSrc) {
    const out = [];
    for (let i = 0; i < this.count; i++) {
      const idx = (this.head - this.count + i + this.n) % this.n;
      const c = makeCanvas(this.w, this.h);
      c.getContext('2d').drawImage(this.frames[idx], 0, 0);
      out.push(c);
    }
    if (!out.length && fallbackSrc) {
      const c = makeCanvas(this.w, this.h);
      c.getContext('2d').drawImage(fallbackSrc, 0, 0, this.w, this.h);
      out.push(c);
    }
    return out;
  }
}

export function makeOrb(key, recorder, face, W, H, now, src) {
  const frames = recorder.snapshot(src);
  const s = recorder.w / W; // screen → small frame scale
  const f = face || { center: { x: W / 2, y: H / 2 }, width: H * 0.4 };
  return {
    key,
    frames,
    face: face || null,                // face position at that moment (to re-emit particles in the reveal)
    crop: { x: f.center.x * s, y: f.center.y * s, r: f.width * 0.5 * s },
    x: f.center.x, y: f.center.y,      // current position on screen
    born: now,
  };
}

function frameAt(orb, time) {
  const i = Math.floor((time - orb.born) * ORB_FPS);
  return orb.frames[((i % orb.frames.length) + orb.frames.length) % orb.frames.length];
}

// Glassy highlight + darker rim, so orbs read as spheres.
function glass(ctx, x, y, R) {
  const h = ctx.createRadialGradient(x - R * 0.35, y - R * 0.4, 0, x - R * 0.35, y - R * 0.4, R * 0.9);
  h.addColorStop(0, 'rgba(255,255,255,0.45)');
  h.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = h;
  ctx.beginPath(); ctx.arc(x, y, R, 0, TAU); ctx.fill();
  const rim = ctx.createRadialGradient(x, y, R * 0.6, x, y, R);
  rim.addColorStop(0, 'rgba(0,0,0,0)');
  rim.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = rim;
  ctx.beginPath(); ctx.arc(x, y, R, 0, TAU); ctx.fill();
}

export function drawOrb(ctx, orb, x, y, R, time, alpha = 1) {
  if (R < 1 || alpha <= 0) return;
  const col = EMOTIONS[orb.key].color;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = col;
  ctx.shadowBlur = R * 0.9;
  ctx.fillStyle = col;
  ctx.beginPath(); ctx.arc(x, y, R, 0, TAU); ctx.fill();
  ctx.shadowBlur = 0;

  ctx.beginPath(); ctx.arc(x, y, R * 0.92, 0, TAU); ctx.clip();
  const s = orb.crop.r * 2.6;
  ctx.drawImage(frameAt(orb, time), orb.crop.x - s / 2, orb.crop.y - s / 2, s, s, x - R, y - R, R * 2, R * 2);
  ctx.globalCompositeOperation = 'color';
  ctx.globalAlpha = alpha * 0.35;
  ctx.fillStyle = col;
  ctx.fillRect(x - R, y - R, R * 2, R * 2);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = alpha;
  glass(ctx, x, y, R);
  ctx.restore();
}

// Full-screen replay of one orb (the reflection reacting on its own).
export function drawPlayback(ctx, orb, local, W, H) {
  const frames = orb.frames;
  const f = frames[Math.min(frames.length - 1, Math.floor(local * frames.length))];
  const cx = orb.face ? orb.face.center.x : W / 2;
  const cy = orb.face ? orb.face.center.y : H / 2;
  const z = 1 + 0.07 * local; // slow push-in
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(z, z);
  ctx.translate(-cx, -cy);
  ctx.drawImage(f, 0, 0, W, H);
  ctx.restore();
}

// The final "core memory": one sphere split into slices, one slice per reaction.
// Every slice is centred on her face at the same size, so together they form
// a single face made of all her emotions at once.
export function drawCoreMemory(ctx, orbs, cx, cy, R, time) {
  const n = orbs.length;
  if (!n || R < 1) return;
  const rot = time * 0.35;
  const seg = TAU / n;
  ctx.save();

  ctx.lineWidth = R * 0.07;
  for (let i = 0; i < n; i++) {
    const col = EMOTIONS[orbs[i].key].color;
    const a0 = rot + i * seg;
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = R * 0.35;
    ctx.beginPath(); ctx.arc(cx, cy, R * 1.04, a0, a0 + seg); ctx.stroke();
  }
  ctx.shadowBlur = 0;

  for (let i = 0; i < n; i++) {
    const o = orbs[i];
    const a0 = rot + i * seg;
    ctx.save();
    ctx.beginPath();
    if (n > 1) ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, R, a0, a0 + seg);
    ctx.closePath();
    ctx.clip();
    const s = o.crop.r * 2.6;
    ctx.drawImage(frameAt(o, time), o.crop.x - s / 2, o.crop.y - s / 2, s, s, cx - R, cy - R, R * 2, R * 2);
    ctx.globalCompositeOperation = 'color';
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = EMOTIONS[o.key].color;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    ctx.restore();
  }

  if (n > 1) {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 2;
    for (let i = 0; i < n; i++) {
      const a0 = rot + i * seg;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a0) * R, cy + Math.sin(a0) * R);
      ctx.stroke();
    }
  }
  glass(ctx, cx, cy, R);
  ctx.restore();
}
