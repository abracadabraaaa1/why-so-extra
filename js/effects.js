// ─────────────────────────────────────────────────────────────
//  EFFECTS — what each emotion does to the reflection
// ─────────────────────────────────────────────────────────────
//
//  Filter 1 "The Takeover":  colour grade + vignette + particles per emotion
//  Filter 3 "The Amplifier": magnifies / squashes face parts (×10 reactions)
//
//  Everything is drawn with the plain Canvas 2D API.

import { EMOTIONS, EMOTION_KEYS } from './emotions.js?v=8';

const TAU = Math.PI * 2;
const R = Math.random;

export function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// ---------- Camera image ----------

// Draws the webcam mirrored, filling the screen ("cover").
export function drawMirroredVideo(ctx, video, L, W) {
  ctx.save();
  ctx.translate(W, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, L.ox, L.oy, L.dw, L.dh);
  ctx.restore();
}

// Sadness: the image blurs and melts downward, like a crying eye / rain on glass.
export function dripSmear(ctx, amt, allowBlur = true) {
  const c = ctx.canvas;
  const a = Math.min(1, amt);
  ctx.save();
  if (allowBlur && 'filter' in ctx) {
    ctx.filter = `blur(${(2 + 4 * a).toFixed(1)}px)`;
    ctx.globalAlpha = 0.55 * a;
    ctx.drawImage(c, 0, 0);
    ctx.filter = 'none';
  }
  ctx.globalAlpha = 0.16 * a;
  for (let i = 1; i <= 3; i++) ctx.drawImage(c, 0, i * 7 * a);
  ctx.restore();
}

// ---------- Filter 3: The Amplifier ----------

// Takes a round area of the picture around (cx, cy) and stretches it:
// sx / sy > 1 magnify, < 1 squash. The edge is feathered so it blends in.
export function amplify(ctx, tmp, cx, cy, r, sx, sy) {
  const size = Math.min(tmp.width, Math.ceil(r * 2));
  if (size < 8) return;
  const t = tmp.getContext('2d');
  t.globalCompositeOperation = 'source-over';
  t.clearRect(0, 0, size, size);
  const sw = size / sx, sh = size / sy;
  t.drawImage(ctx.canvas, cx - sw / 2, cy - sh / 2, sw, sh, 0, 0, size, size);
  t.globalCompositeOperation = 'destination-in';
  const g = t.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.55, 'rgba(0,0,0,1)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  t.fillStyle = g;
  t.fillRect(0, 0, size, size);
  ctx.drawImage(tmp, 0, 0, size, size, cx - size / 2, cy - size / 2, size, size);
}

// How each emotion exaggerates her face.
export function applyAmplifier(ctx, tmp, f, fx) {
  const { joy: j, sadness: s, anger: a } = fx;
  // Joy: the smile grows huge
  if (j > 0.03) amplify(ctx, tmp, f.mouth.x, f.mouth.y, f.mouthW * 0.95, 1 + 0.6 * j, 1 + 0.5 * j);
  // Sadness: big watery puppy eyes
  if (s > 0.03) for (const e of [f.eyeA, f.eyeB]) amplify(ctx, tmp, e.x, e.y, f.eyeW * 1.3, 1 + 0.45 * s, 1 + 0.45 * s);
  // Anger: eyes narrow into a glare
  if (a > 0.03) for (const e of [f.eyeA, f.eyeB]) amplify(ctx, tmp, e.x, e.y, f.eyeW * 1.35, 1 + 0.15 * a, 1 - 0.3 * a);
}

// ---------- Filter 1: The Takeover (colour) ----------

// grey = how black-and-white the mirror is (calm = grey, emotion = colour floods in).
export function grade(ctx, W, H, fx, grey) {
  ctx.save();
  if (grey > 0.01) {
    ctx.globalCompositeOperation = 'saturation';
    ctx.globalAlpha = grey;
    ctx.fillStyle = '#888';
    ctx.fillRect(0, 0, W, H);
  }
  const inner = Math.min(W, H) * 0.32, outer = Math.max(W, H) * 0.75;
  for (const key of EMOTION_KEYS) {
    const a = Math.min(1, fx[key] || 0);
    if (a < 0.02) continue;
    const col = EMOTIONS[key].color;
    ctx.globalCompositeOperation = 'color';
    ctx.globalAlpha = a * 0.5;
    ctx.fillStyle = col;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = a * 0.45;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    const g = ctx.createRadialGradient(W / 2, H / 2, inner, W / 2, H / 2, outer);
    g.addColorStop(0, hexA(col, 0));
    g.addColorStop(1, hexA(col, 0.55 * a));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  // The mirror's own dark edge, always there
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.4, W / 2, H / 2, Math.max(W, H) * 0.72);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

// ---------- Particles ----------

const JOY_COLORS = ['#FFC93C', '#FFF1B8', '#FFB347'];
const FLAME_COLORS = ['#FFE27A', '#FF8A1F', '#FF2A10'];

// Pre-drawn soft glow dots (much faster than drawing a gradient per particle).
const sprites = new Map();
function glowSprite(color, whiteCore = true) {
  const id = color + whiteCore;
  if (sprites.has(id)) return sprites.get(id);
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, whiteCore ? 'rgba(255,255,255,1)' : color);
  gr.addColorStop(0.2, color);
  gr.addColorStop(0.5, hexA(color, 0.35));
  gr.addColorStop(1, hexA(color, 0));
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  sprites.set(id, c);
  return c;
}

export class Particles {
  constructor(max = 750) { this.list = []; this.max = max; this.acc = {}; }

  clear() { this.list.length = 0; this.acc = {}; }

  add(p) {
    if (this.list.length >= this.max) return;
    this.list.push({ age: 0, seed: R() * TAU, drag: 0, g: 0, vx: 0, vy: 0, ...p });
  }

  // How many particles to spawn this frame for a given rate per second.
  count(key, perSecond, dt) {
    const a = (this.acc[key] || 0) + perSecond * dt;
    const n = Math.floor(a);
    this.acc[key] = a - n;
    return n;
  }

  // roll = head tilt. Gravity follows her head, so tilting pours tears/flames sideways.
  update(dt, roll) {
    const th = roll * 1.3;
    const gx = -Math.sin(th), gy = Math.cos(th);
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const p = L[i];
      p.age += dt;
      if (p.age >= p.life) { L[i] = L[L.length - 1]; L.pop(); continue; }
      p.vx += gx * p.g * dt;
      p.vy += gy * p.g * dt;
      const k = Math.max(0, 1 - p.drag * dt);
      p.vx *= k; p.vy *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  draw(ctx) {
    ctx.save();
    for (const p of this.list) {
      const k = p.age / p.life; // 0 = just born, 1 = about to die
      switch (p.type) {
        case 'spark': {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = (1 - k) * (0.55 + 0.45 * Math.sin(p.seed + p.age * 18));
          const s = p.size * 4;
          ctx.drawImage(glowSprite(p.color), p.x - s / 2, p.y - s / 2, s, s);
          break;
        }
        case 'flame': {
          ctx.globalCompositeOperation = 'lighter';
          const col = FLAME_COLORS[k < 0.3 ? 0 : k < 0.65 ? 1 : 2];
          ctx.globalAlpha = (1 - k) * 0.85;
          const s = p.size * (1 - k * 0.5) * 2.2;
          ctx.drawImage(glowSprite(col, false), p.x - s / 2, p.y - s / 2, s, s);
          break;
        }
        case 'tear': {
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = Math.min(1, (1 - k) * 2) * 0.9;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(Math.atan2(p.vy, p.vx) - Math.PI / 2);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.ellipse(0, 0, p.size * 0.55, p.size * 1.25, 0, 0, TAU);
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.8)';
          ctx.beginPath();
          ctx.arc(-p.size * 0.15, p.size * 0.35, p.size * 0.18, 0, TAU);
          ctx.fill();
          ctx.restore();
          break;
        }
        case 'rain': {
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = 0.35 * (1 - k * 0.5);
          ctx.strokeStyle = '#BFD8FF';
          ctx.lineWidth = p.size;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
          ctx.stroke();
          break;
        }
      }
    }
    ctx.restore();
  }
}

// Spawns the particles of one emotion around her face.
// amt = how strong the emotion is right now (0..~1.3). face can be null (rain still falls).
export function emitEmotion(ps, key, amt, face, dt, W, H) {
  if (amt < 0.04) return;

  if (key === 'sadness') {
    const n = ps.count('rain', 70 * amt, dt);
    for (let i = 0; i < n; i++) {
      ps.add({ type: 'rain', x: R() * W, y: -30, vx: -20, vy: 700 + R() * 500, life: H / 700 + 0.3, size: 1 + R() * 1.5 });
    }
  }
  if (!face) return;

  const sc = face.width / 320;           // closer face → bigger particles
  const th = face.roll * 1.3;
  const ux = Math.sin(th), uy = -Math.cos(th); // "up" for her head

  switch (key) {
    case 'joy': { // golden sparks burst from the corners of the smile
      const n = ps.count('joy', 110 * amt, dt);
      for (let i = 0; i < n; i++) {
        const c = R() < 0.5 ? face.mouthL : face.mouthR;
        const ox = c.x - face.mouth.x, oy = c.y - face.mouth.y;
        const ol = Math.hypot(ox, oy) || 1;
        const up = (80 + R() * 160) * sc, out = (60 + R() * 120) * sc;
        ps.add({
          type: 'spark', x: c.x + (R() - 0.5) * 10 * sc, y: c.y + (R() - 0.5) * 10 * sc,
          vx: ux * up + (ox / ol) * out, vy: uy * up + (oy / ol) * out,
          g: -40 * sc, drag: 0.8, life: 0.7 + R() * 0.8, size: (2.5 + R() * 4) * sc,
          color: JOY_COLORS[(R() * JOY_COLORS.length) | 0],
        });
      }
      break;
    }
    case 'sadness': { // tears roll out of the lower eyelids
      const n = ps.count('tear', 14 * amt, dt);
      for (let i = 0; i < n; i++) {
        const lid = R() < 0.5 ? face.lidA : face.lidB;
        ps.add({
          type: 'tear', x: lid.x + (R() - 0.5) * 8 * sc, y: lid.y + 4 * sc,
          vx: 0, vy: 20 * sc, g: 700 * sc, drag: 0.2, life: 1.6,
          size: (4 + R() * 3) * sc * (0.8 + amt * 0.4), color: '#6FA8FF',
        });
      }
      break;
    }
    case 'anger': { // flames rise from the top of her head
      const n = ps.count('flame', 160 * amt, dt);
      for (let i = 0; i < n; i++) {
        const pt = face.crown[(R() * face.crown.length) | 0];
        const sp = (120 + R() * 180) * sc;
        ps.add({
          type: 'flame',
          x: pt.x + (R() - 0.5) * face.width * 0.25 + ux * face.width * 0.08,
          y: pt.y + uy * face.width * 0.08,
          vx: ux * sp + (R() - 0.5) * 50 * sc, vy: uy * sp + (R() - 0.5) * 20 * sc,
          g: -250 * sc, drag: 1.2, life: 0.45 + R() * 0.4,
          size: (14 + R() * 18) * sc * (0.7 + amt * 0.4),
        });
      }
      break;
    }
  }
}

// Little glints around the core memory at the end.
export function emitSparkle(ps, x, y, vx, vy, color, size) {
  ps.add({ type: 'spark', x, y, vx, vy, g: 0, drag: 1.5, life: 0.8 + R() * 0.8, size, color });
}
