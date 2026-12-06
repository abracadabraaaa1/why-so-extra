// ─────────────────────────────────────────────────────────────
//  EFFECTS — the mirror, the room around it, and what each
//  emotion does to the reflection
// ─────────────────────────────────────────────────────────────
//
//  Nothing is pasted on top of the face: every effect is made from the
//  camera reflection itself (copies, echoes, fragments, smears), plus ink
//  gestures painted with the shared brush (js/brush.js).
//
//    JOY      expansion + multiplication: features grow, delayed echoes of
//             the face spill up and out past the mirror, warmth rises.
//    ANGER    fragmentation + tension: the face is compressed, cut into
//             misaligned bands and shards that jump abruptly; dense marks.
//    SADNESS  weight + dissolution: the face is stretched and smeared down,
//             leaves slow trails, bleeds ink and starts to dissolve.
//
//  The room is the calm self: charcoal, ink and grain. The stronger the
//  reaction, the more the emotion leaks out of the mirror into the room.
//
//  Performance: every buffer is created once (on resize) and reused.
//  The room's ink runs at half resolution; echoes and trails use small reduced copies.

import { PALETTE, rgba, toneAt, intensityTone } from './palette.js?v=20';
import { paintStroke, rng, grainTile } from './brush.js?v=20';

const TAU = Math.PI * 2;
const R = Math.random;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mk = (w = 2, h = 2) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

// ---------- Camera image ----------

// Draws the webcam mirrored, filling the screen ("cover").
export function drawMirroredVideo(ctx, video, L, W) {
  ctx.save();
  ctx.translate(W, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, L.ox, L.oy, L.dw, L.dh);
  ctx.restore();
}

// ---------- The Amplifier (face parts exaggerated, kept from the first version) ----------

// Takes a round area of the picture around (cx, cy) and stretches it:
// sx / sy > 1 magnify, < 1 squash. The edge is feathered so it blends in.
export function amplify(ctx, tmp, cx, cy, r, sx, sy, dy = 0) {
  const size = Math.min(tmp.width, Math.ceil(r * 2));
  if (size < 8) return;
  const t = tmp.getContext('2d');
  t.globalCompositeOperation = 'source-over';
  t.clearRect(0, 0, size, size);
  const sw = size / sx, sh = size / sy;
  t.drawImage(ctx.canvas, cx - sw / 2, cy - sh / 2, sw, sh, 0, 0, size, size);
  t.globalCompositeOperation = 'destination-in';
  t.drawImage(softDot(), 0, 0, size, size);
  ctx.drawImage(tmp, 0, 0, size, size, cx - size / 2, cy - size / 2 + dy, size, size);
}

// How each emotion exaggerates the face.
export function applyAmplifier(ctx, tmp, f, fx) {
  const { joy: j, sadness: s, anger: a } = fx;
  // Joy: the smile expands
  if (j > 0.03) amplify(ctx, tmp, f.mouth.x, f.mouth.y, f.mouthW * 1.0, 1 + 0.65 * j, 1 + 0.5 * j);
  // Sadness: the eyes get heavy, stretched and pulled downward
  if (s > 0.03) for (const e of [f.eyeA, f.eyeB]) amplify(ctx, tmp, e.x, e.y, f.eyeW * 1.35, 1 + 0.12 * s, 1 + 0.5 * s, f.eyeW * 0.18 * s);
  // Anger: the eyes narrow and the mouth is compressed
  if (a > 0.03) {
    for (const e of [f.eyeA, f.eyeB]) amplify(ctx, tmp, e.x, e.y, f.eyeW * 1.35, 1 + 0.18 * a, 1 - 0.32 * a);
    amplify(ctx, tmp, f.mouth.x, f.mouth.y, f.mouthW * 0.9, 1 + 0.12 * a, 1 - 0.3 * a);
  }
}

// ---------- Shared sprites ----------

let SOFT = null;
// A soft round alpha mask (white centre, transparent edge), drawn once.
export function softDot() {
  if (SOFT) return SOFT;
  SOFT = mk(128, 128);
  const g = SOFT.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(0,0,0,1)');
  gr.addColorStop(0.55, 'rgba(0,0,0,1)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  return SOFT;
}

let BLOB = null;
// An organic, irregular soft mask (for the echoes and trails).
function blobMask() {
  if (BLOB) return BLOB;
  BLOB = mk(256, 256);
  const g = BLOB.getContext('2d');
  g.globalAlpha = 0.9;
  g.drawImage(softDot(), 28, 28, 200, 200);
  g.globalAlpha = 1;
  const r = rng(12);
  for (let i = 0; i < 26; i++) {
    const a = r() * TAU, d = 30 + r() * 70;
    const x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d * 1.1, s = 30 + r() * 60;
    g.globalAlpha = 0.25 + r() * 0.5;
    g.drawImage(softDot(), x - s, y - s, s * 2, s * 2);
  }
  return BLOB;
}

// ---------- The scene ----------

export class Scene {
  constructor(canvas, { mobile = false } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mobile = mobile;
    this.q = mobile ? 0.65 : 1;        // visual complexity (lowered automatically if frames drop)
    this.time = 0;
    this.refl = mk();                  // the reflection, full size
    this.rctx = this.refl.getContext('2d', { willReadFrequently: false });
    this.tmp = mk(640, 640);           // amplifier scratch
    this.feat = mk(384, 384);          // feathered feature copies
    this.ink = mk();                   // the room's ink (half size)
    this.bg = mk();                    // the calm room (static)
    this.dis = mk();                   // dissolve texture
    this.hist = [];                    // recent reflections (small), for echoes and trails
    this.histHead = 0; this.histCount = 0; this.histAcc = 0;
    this.grain = null;
    this.jag = new Float32Array(64); this.jagT = new Float32Array(64); this.jagNext = 0;
    this.sag = new Float32Array(64);
    this.dripLen = new Float32Array(6); this.dripAt = Array.from({ length: 6 }, () => 0.25 + R() * 0.5);
    this.shards = makeShards(18);
    this.bands = Array.from({ length: 5 }, () => ({ dx: 0, tx: 0, next: 0 }));
    this.drips = [];
    this.inkAcc = { joy: 0, anger: 0, sadness: 0, fade: 0 };
    this.lastFace = null; this.faceVel = { x: 0, y: 0 };
    this.oval = { cx: 0, cy: 0, rx: 1, ry: 1 };
    this.path = null;
  }

  resize(W, H) {
    this.W = W; this.H = H;
    this.refl.width = W; this.refl.height = H;
    const hw = Math.ceil(W / 2), hh = Math.ceil(H / 2);
    this.ink.width = hw; this.ink.height = hh;
    const hs = this.mobile ? 0.25 : 0.33;
    this.hw = Math.round(W * hs); this.hh = Math.round(H * hs);
    this.hist = Array.from({ length: 10 }, () => mk(this.hw, this.hh));
    this.histHead = 0; this.histCount = 0;
    // the mirror: a tall oval, centred, leaving room around it for the emotion to leak into
    const portrait = H > W;
    const ry = portrait ? Math.min(H * 0.34, W * 0.6) : H * 0.4;
    const rx = portrait ? Math.min(W * 0.43, ry * 0.8) : Math.min(W * 0.42, ry * 0.8);
    this.oval = { cx: W / 2, cy: portrait ? H * 0.44 : H * 0.48, rx, ry };
    this.buildRoom();
    this.buildDissolve();
    this.drips.length = 0;
  }

  clearInk() {
    this.ink.getContext('2d').clearRect(0, 0, this.ink.width, this.ink.height);
    this.drips.length = 0;
    this.histCount = 0;
  }

  // The calm room: charcoal, a few dry washes of ink, paper grain. Painted once.
  buildRoom() {
    const { W, H } = this;
    const c = this.bg;
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = PALETTE.neutral[0];
    g.fillRect(0, 0, W, H);
    const r = rng(404);
    const u = Math.min(W, H);
    for (let i = 0; i < 7; i++) {
      const x0 = r() * W, y0 = r() * H, a = (r() - 0.5) * 0.9 + (r() < 0.5 ? 0 : Math.PI / 2);
      const len = u * (0.5 + r() * 0.8), w = u * (0.12 + r() * 0.2);
      const pts = [];
      for (let k = 0; k <= 24; k++) {
        const t = k / 24;
        pts.push({ x: x0 + Math.cos(a) * len * t, y: y0 + Math.sin(a) * len * t + Math.sin(t * 3 + i) * w * 0.2, w: w * (0.6 + 0.4 * Math.sin(Math.PI * t)) });
      }
      paintStroke(g, pts, { colors: [PALETTE.neutral[1]], alpha: 0.35, body: 0.4, dry: 0.9, grain: 0.95, bristles: 18, rand: r });
    }
    // darker edges keep the eye on the mirror
    const v = g.createRadialGradient(W / 2, H / 2, u * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.62);
    v.addColorStop(0, 'rgba(10,9,11,0)');
    v.addColorStop(1, 'rgba(10,9,11,0.55)');
    g.fillStyle = v;
    g.fillRect(0, 0, W, H);
    this.grain = this.ctx.createPattern(grainTile(192, 0.1), 'repeat');
    g.fillStyle = this.grain;
    g.globalAlpha = 0.6;
    g.fillRect(0, 0, W, H);
    g.globalAlpha = 1;
  }

  // Soft irregular blotches used to erase the reflection when sadness is strong.
  buildDissolve() {
    const w = Math.max(8, Math.round(this.W / 6)), h = Math.max(8, Math.round(this.H / 6));
    const c = this.dis;
    c.width = w; c.height = h * 2;
    const g = c.getContext('2d');
    g.clearRect(0, 0, w, h * 2);
    const r = rng(88);
    for (let i = 0; i < 70; i++) {
      const x = r() * w, y = r() * h, s = (0.03 + r() * 0.09) * w;
      g.globalAlpha = 0.3 + r() * 0.7;
      for (const oy of [0, h]) g.drawImage(softDot(), x - s, y + oy - s * 1.8, s * 2, s * 3.6); // tiles vertically
    }
    g.globalAlpha = 1;
  }

  // ---------- one frame ----------
  //   drawSource(ctx)  draws the raw reflection (live camera or a recorded frame) at W×H
  //   F                the face (canvas pixels) or null
  //   fx               {joy, anger, sadness}, 0..~1.3
  //   o.afterMirror    optional extra drawing inside the mirror (the reveal's ghost)
  render(drawSource, F, fx, dt, o = {}) {
    const { ctx, W, H } = this;
    this.time += dt;
    const j = clamp01(fx.joy || 0), a = clamp01(fx.anger || 0), s = clamp01(fx.sadness || 0);
    this.trackFace(F, dt);

    // 1. the reflection
    const r = this.rctx;
    r.setTransform(1, 0, 0, 1, 0, 0);
    r.globalAlpha = 1;
    r.globalCompositeOperation = 'source-over';
    r.fillStyle = PALETTE.neutral[0];
    r.fillRect(0, 0, W, H);
    drawSource(r);
    if (F) applyAmplifier(r, this.tmp, F, fx);
    grade(r, W, H, j, a, s);
    if (s > 0.3) this.dissolve(r, s);
    this.pushHistory(dt);

    // 2. the room
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.bg, 0, 0);
    this.roomTone(j, a, s);
    this.updateInk(F, j, a, s, dt);
    ctx.drawImage(this.ink, 0, 0, W, H);

    // 3. the mirror
    const path = this.ovalPath(j, a, s, dt);
    ctx.save();
    ctx.clip(path);
    ctx.drawImage(this.refl, 0, 0);
    if (F) {
      if (s > 0.04) this.sadSmear(F, s);
      if (a > 0.04) this.angerBands(F, a, dt);
      if (j > 0.04) this.joyFeatures(F, j);
    }
    if (o.afterMirror) o.afterMirror(ctx);
    ctx.restore();

    // 4. the emotion leaks out of the mirror
    if (F && (j > 0.04 || s > 0.04)) this.overflow(F, j, s);
    if (F && a > 0.04) this.fragments(F, a, dt);
    this.rim(path, j, a, s);

    // 5. paper grain over everything
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = this.grain;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }

  trackFace(F, dt) {
    if (F && this.lastFace && dt > 0) {
      const vx = (F.center.x - this.lastFace.x) / dt, vy = (F.center.y - this.lastFace.y) / dt;
      this.faceVel.x += (vx - this.faceVel.x) * 0.3;
      this.faceVel.y += (vy - this.faceVel.y) * 0.3;
    }
    this.lastFace = F ? { x: F.center.x, y: F.center.y } : null;
  }

  pushHistory(dt) {
    this.histAcc += dt;
    if (this.histAcc < 0.06) return;
    this.histAcc = 0;
    const c = this.hist[this.histHead];
    const g = c.getContext('2d');
    g.globalCompositeOperation = 'copy';
    g.drawImage(this.refl, 0, 0, c.width, c.height);
    g.globalCompositeOperation = 'source-over';
    this.histHead = (this.histHead + 1) % this.hist.length;
    this.histCount = Math.min(this.histCount + 1, this.hist.length);
  }
  // age 0 = newest
  past(age) {
    if (!this.histCount) return null;
    const k = Math.min(age, this.histCount - 1);
    return this.hist[(this.histHead - 1 - k + this.hist.length * 2) % this.hist.length];
  }

  // The room slowly takes on the feeling (never a flat flood: soft-light, low alpha).
  roomTone(j, a, s) {
    const { ctx, W, H } = this;
    const list = [['joy', j], ['anger', a], ['sadness', s]];
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    for (const [k, v] of list) {
      if (v < 0.05) continue;
      ctx.globalAlpha = 0.35 * v;
      ctx.fillStyle = intensityTone(k, v);
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }

  // ---------- The mirror's edge ----------

  ovalPath(j, a, s, dt) {
    const { cx, cy, rx, ry } = this.oval;
    const t = this.time, N = 64;
    // anger: the outline jumps to new tense shapes in abrupt steps
    if (a > 0.08 && t >= this.jagNext) {
      for (let i = 0; i < N; i++) this.jagT[i] = (R() - 0.5) * 2 * (R() < 0.3 ? 1 : 0.35);
      this.jagNext = t + 0.08 + R() * 0.16;
      this.dash = [0.02 + 0.05 * R(), 0.006 + 0.012 * R(), 0.01 + 0.04 * R(), 0.008 + 0.01 * R()];
    }
    const kj = Math.min(1, dt * 22);
    for (let i = 0; i < N; i++) {
      this.jag[i] += ((a > 0.08 ? this.jagT[i] : 0) - this.jag[i]) * kj;
    }
    // sadness: drips grow slowly from the bottom edge, and shrink back slowly
    for (let d = 0; d < this.dripLen.length; d++) {
      const target = s * (0.08 + 0.22 * ((d * 0.37 + 0.2) % 1));
      this.dripLen[d] += (target - this.dripLen[d]) * Math.min(1, dt * 0.7);
    }
    const p = new Path2D();
    for (let i = 0; i < N; i++) {
      const th = (i / N) * TAU;
      const c = Math.cos(th), sn = Math.sin(th);
      let k = 1 + j * (0.05 + 0.035 * Math.sin(3 * th - t * 2.6) + 0.02 * Math.sin(5 * th + t * 1.7)); // elastic swelling
      k *= 1 + a * 0.06 * this.jag[i];
      let x = cx + c * rx * k * (1 - a * 0.07);  // pressure squeezes it
      let y = cy + sn * ry * k * (1 + a * 0.02);
      if (sn > 0) {
        y += s * ry * 0.1 * sn * sn * sn;       // the bottom sags
        for (let d = 0; d < this.dripLen.length; d++) {
          const at = 0.3 + this.dripAt[d] * 0.4;  // drips along the lower half
          const dd = (th / TAU - at) * 26;
          y += ry * this.dripLen[d] * Math.exp(-dd * dd) * sn;
        }
      }
      if (i) p.lineTo(x, y); else p.moveTo(x, y);
    }
    p.closePath();
    this.path = p;
    return p;
  }

  rim(path, j, a, s) {
    const { ctx } = this;
    const { cx, cy } = this.oval;
    const I = Math.max(j, a, s);
    const u = Math.min(this.W, this.H);
    ctx.save();
    ctx.lineJoin = 'round';
    // the calm edge: a thin warm-grey line
    ctx.strokeStyle = rgba(PALETTE.neutral[2], 0.5 * (1 - I * 0.5));
    ctx.lineWidth = Math.max(1, u * 0.0022);
    ctx.stroke(path);
    // joy: the edge repeats outward, like ripples of the same outline
    if (j > 0.05) {
      for (let i = 1; i <= 3; i++) {
        const k = 1 + i * 0.035 * j * (1 + 0.3 * Math.sin(this.time * 3 - i));
        ctx.setTransform(k, 0, 0, k, cx * (1 - k), cy * (1 - k) - i * u * 0.012 * j);
        ctx.strokeStyle = intensityTone('joy', j, 0.55 * j / i);
        ctx.lineWidth = u * 0.004 / k;
        ctx.stroke(path);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    // anger: a heavy edge under pressure, doubled by tense offset strokes that jump
    if (a > 0.05) {
      const d = this.dash || [0, 0, 0, 0];
      ctx.strokeStyle = rgba(PALETTE.anger[0], 0.9 * a);
      ctx.lineWidth = u * (0.006 + 0.01 * a);
      ctx.stroke(path);
      for (let i = 0; i < 2; i++) {
        const k = 1 + (d[i] - 0.03) * 0.5 * a;
        ctx.setTransform(k, 0, 0, 1 / k, cx * (1 - k) + (d[i + 2] - 0.02) * u * a, cy * (1 - 1 / k));
        ctx.strokeStyle = intensityTone('anger', a, 0.7 * a);
        ctx.lineWidth = u * (0.0025 + 0.003 * a);
        ctx.stroke(path);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    // sadness: the edge smears downward
    if (s > 0.05) {
      for (let i = 1; i <= 3; i++) {
        ctx.setTransform(1, 0, 0, 1, 0, i * u * 0.008 * s);
        ctx.strokeStyle = intensityTone('sadness', s, 0.45 * s / i);
        ctx.lineWidth = u * 0.004;
        ctx.stroke(path);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.restore();
  }

  // ---------- Joy: expansion and multiplication ----------

  // Translucent, enlarged copies of the smile and eyes, rising and spreading.
  joyFeatures(F, j) {
    const { ctx } = this;
    const up = upOf(F);
    const n = 1 + Math.round(2.4 * j * this.q);
    const t = this.time;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let c = 1; c <= n; c++) {
      const el = 1 + 0.12 * Math.sin(t * 5.2 - c * 0.9);      // elastic pulse
      const k = 1 + c * 0.24 * j * el;
      const lift = c * F.eyeW * 0.55 * j;
      const al = (0.3 * j) / Math.sqrt(c);
      // the smile
      this.featherCopy(F.mouth.x, F.mouth.y, F.mouthW * 1.5, F.mouthW * 1.0, k * 1.12, k,
        F.mouth.x + up.x * lift, F.mouth.y + up.y * lift, al);
      // the eyes, pushed apart
      for (const e of [F.eyeA, F.eyeB]) {
        const ox = (e.x - F.center.x) * (k - 1) * 0.6;
        this.featherCopy(e.x, e.y, F.eyeW * 2.2, F.eyeW * 1.6, k, k,
          e.x + ox + up.x * lift * 1.3, e.y + up.y * lift * 1.3, al * 0.8);
      }
    }
    ctx.restore();
  }

  // Copies a region of the reflection with a soft edge, scaled, to (dx, dy).
  featherCopy(sx, sy, sw, sh, kx, ky, dx, dy, alpha) {
    const c = this.feat, g = c.getContext('2d');
    const w = Math.min(c.width, Math.ceil(sw)), h = Math.min(c.height, Math.ceil(sh));
    if (w < 4 || h < 4) return;
    g.globalCompositeOperation = 'copy';
    g.drawImage(this.refl, sx - sw / 2, sy - sh / 2, sw, sh, 0, 0, w, h);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(softDot(), 0, 0, w, h);
    g.globalCompositeOperation = 'source-over';
    this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(c, 0, 0, w, h, dx - (sw * kx) / 2, dy - (sh * ky) / 2, sw * kx, sh * ky);
    this.ctx.globalAlpha = 1;
  }

  // Delayed echoes (joy) and slow trails (sadness), allowed past the mirror's edge.
  // Each is a soft-edged cut-out of the head from a moment ago, so there are no hard frame edges.
  overflow(F, j, s) {
    const { ctx } = this;
    const up = upOf(F);
    const cx = F.center.x, cy = F.center.y, fw = F.width;
    const bw = fw * 1.9, bh = fw * 2.3;            // the head region
    const t = this.time;
    ctx.save();
    if (j > 0.04) {
      // JOY: older moments come back larger and higher, stacking like exposures
      const n = 1 + Math.round(4 * j * this.q);
      ctx.globalCompositeOperation = 'lighten';
      for (let i = n; i >= 1; i--) {
        const k = 1 + i * (0.13 + 0.04 * Math.sin(t * 3.1 + i)) * j;
        const lift = i * fw * 0.1 * j;
        const spread = (i % 2 ? 1 : -1) * i * fw * 0.05 * j;  // outward, alternating sides
        this.echo(this.past(i * 2 - 1), cx, cy, bw, bh, k, k,
          cx + up.x * lift + spread, cy + up.y * lift, 0.62 * j * (1 - i / (n + 1.5)));
      }
    }
    if (s > 0.04) {
      // SADNESS: older moments hang below, stretched and fading — slow, heavy trails
      const n = 1 + Math.round(4 * s * this.q);
      ctx.globalCompositeOperation = 'source-over';
      for (let i = n; i >= 1; i--) {
        const drop = i * fw * 0.13 * s * (1 + 0.1 * Math.sin(t * 0.7 + i));
        const ky = 1 + i * 0.1 * s;
        this.echo(this.past(i * 2), cx, cy, bw * 0.9, bh, 1 - i * 0.02, ky,
          cx, cy + drop + (bh * (ky - 1)) / 2, 0.5 * s * (1 - i / (n + 1.2)));
      }
    }
    ctx.restore();
  }

  // Draws a feathered cut-out of a past reflection (region centred on sx, sy in canvas pixels).
  echo(src, sx, sy, sw, sh, kx, ky, dx, dy, alpha) {
    if (!src || alpha <= 0.01) return;
    const hs = this.hw / this.W;
    const c = this.feat, g = c.getContext('2d');
    const w = Math.min(c.width, Math.ceil(sw * hs)), h = Math.min(c.height, Math.ceil(sh * hs));
    if (w < 4 || h < 4) return;
    g.globalCompositeOperation = 'copy';
    g.drawImage(src, (sx - sw / 2) * hs, (sy - sh / 2) * hs, sw * hs, sh * hs, 0, 0, w, h);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(blobMask(), 0, 0, w, h);
    g.globalCompositeOperation = 'source-over';
    this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(c, 0, 0, w, h, dx - (sw * kx) / 2, dy - (sh * ky) / 2, sw * kx, sh * ky);
    this.ctx.globalAlpha = 1;
  }

  // ---------- Anger: fragmentation and tension ----------

  // The face is cut into jagged bands that slip sideways in abrupt jolts and are squeezed.
  angerBands(F, a, dt) {
    const { ctx } = this;
    const nb = 1 + Math.round(2 * a);
    const fw = F.width;
    const x0 = F.center.x - fw * 1.1, w = fw * 2.2;
    const t = this.time;
    for (let b = 0; b < nb; b++) {
      const band = this.bands[b];
      if (t >= band.next) {
        // a new tear: somewhere across the face, of a different height, maybe not moving at all
        band.tx = R() < 0.25 ? 0 : (R() - 0.5) * 2 * fw * (0.05 + 0.14 * a);
        band.y = (R() - 0.55) * fw * 1.1;
        band.h = fw * (0.08 + 0.22 * R()) * (0.6 + 0.6 * a);
        band.seed = (R() * 1e6) | 0;
        band.next = t + 0.15 + R() * 0.5;
      }
      band.dx += (band.tx - band.dx) * Math.min(1, dt * 30); // snaps, doesn't glide
      const y0 = F.center.y + (band.y || 0), h = band.h || fw * 0.15;
      ctx.save();
      ctx.beginPath();
      jaggedBand(ctx, x0, y0, w, h, 9, band.seed || b);
      ctx.clip();
      const squeeze = 1 - 0.28 * a;
      ctx.drawImage(this.refl, x0, y0, w, h, x0 + band.dx, y0 + (h * (1 - squeeze)) / 2, w, h * squeeze);
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.35 * a;
      ctx.fillStyle = toneAt('anger', 0.45 + 0.4 * a);
      ctx.fillRect(x0, y0, w, h);
      ctx.restore();
    }
  }

  // Irregular shards of the reflection, displaced, compressed, breaking past the mirror.
  fragments(F, a, dt) {
    const { ctx } = this;
    const n = Math.round((2 + 12 * a * a) * this.q);
    const t = this.time;
    const fw = F.width;
    ctx.save();
    for (let i = 0; i < n; i++) {
      const sh = this.shards[i];
      if (t >= sh.next) {
        sh.tx = (0.15 + R() * 0.85) * a; sh.trot = (R() - 0.5) * 0.4 * a;
        sh.next = t + 0.1 + R() * 0.45;
      }
      const k = Math.min(1, dt * 26);
      sh.d += (sh.tx - sh.d) * k; sh.rot += (sh.trot - sh.rot) * k;
      const sx = F.center.x + Math.cos(sh.ang) * sh.rad * fw * 0.55;
      const sy = F.center.y + Math.sin(sh.ang) * sh.rad * fw * 0.65;
      const push = fw * (0.15 + 0.9 * sh.d);
      const dx = sx + Math.cos(sh.ang) * push, dy = sy + Math.sin(sh.ang) * push * 0.7;
      const size = fw * sh.size * (0.6 + 0.6 * a);
      ctx.save();
      ctx.translate(dx, dy);
      ctx.rotate(sh.rot);
      ctx.scale(1 + 0.15 * a, 1 - 0.3 * a); // compressed
      ctx.beginPath();
      polygon(ctx, sh.pts, size);
      ctx.clip();
      ctx.globalAlpha = 0.55 + 0.45 * a;
      ctx.drawImage(this.refl, sx - size, sy - size, size * 2, size * 2, -size, -size, size * 2, size * 2);
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.12 + 0.2 * a;
      ctx.fillStyle = toneAt('anger', 0.3 + 0.4 * sh.heat);
      ctx.fillRect(-size, -size, size * 2, size * 2);
      ctx.restore();
      // a dark ink edge on one side
      ctx.save();
      ctx.translate(dx, dy);
      ctx.rotate(sh.rot);
      ctx.scale(1 + 0.15 * a, 1 - 0.3 * a);
      ctx.beginPath();
      polygon(ctx, sh.pts, size);
      ctx.strokeStyle = rgba(PALETTE.anger[0], 0.6 * a);
      ctx.lineWidth = Math.max(1, size * 0.02);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  // ---------- Sadness: weight and dissolution ----------

  // The lower face is smeared downward in slow, heavy layers.
  sadSmear(F, s) {
    const { ctx } = this;
    const fw = F.width;
    const x = F.center.x - fw * 0.8, w = fw * 1.6;
    const y = F.center.y - fw * 0.15, h = fw * 0.9;
    const t = this.time;
    ctx.save();
    for (let i = 1; i <= 3; i++) {
      const drop = i * fw * 0.12 * s * (1 + 0.15 * Math.sin(t * 0.8 + i));
      ctx.globalAlpha = 0.17 * s;
      ctx.drawImage(this.refl, x, y, w, h, x, y + drop, w, h * (1 + 0.25 * i * s));
    }
    ctx.restore();
  }

  // Parts of the reflection wear away in soft blotches that drift downward.
  dissolve(r, s) {
    const { W, H } = this;
    const h = this.dis.height / 2;
    const off = ((this.time * 0.035) % 1) * h; // slow downward drift
    r.save();
    r.globalCompositeOperation = 'destination-out';
    r.globalAlpha = Math.min(0.75, (s - 0.3) * 1.1);
    r.drawImage(this.dis, 0, h - off, this.dis.width, h, 0, 0, W, H);
    r.restore();
  }

  // ---------- The room's ink: gestures painted by the face's reactions ----------

  updateInk(F, j, a, s, dt) {
    const g = this.ink.getContext('2d');
    const acc = this.inkAcc;
    // fade: anger burns off fast, sadness lingers
    acc.fade += dt * (0.25 + 1.3 * a + 0.5 * j + (j + a + s < 0.05 ? 0.6 : 0));
    if (acc.fade >= 0.08) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'destination-out';
      g.globalAlpha = Math.min(1, acc.fade);
      g.fillRect(0, 0, this.ink.width, this.ink.height);
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
      acc.fade = 0;
    }
    g.setTransform(0.5, 0, 0, 0.5, 0, 0);
    if (F) {
      const fw = F.width, up = upOf(F);
      const q = this.q;
      // JOY: sweeping arcs around the head, rising
      acc.joy += dt * j * 9 * q;
      while (acc.joy >= 1) {
        acc.joy -= 1;
        const rr = fw * (0.75 + R() * 1.0) * (1 + 0.4 * j);
        const a0 = -Math.PI / 2 + (R() - 0.5) * 2.6, span = (0.9 + R() * 1.4) * (R() < 0.5 ? 1 : -1);
        const cx = F.center.x + up.x * fw * 0.3, cy = F.center.y + up.y * fw * 0.3;
        const pts = [];
        for (let k = 0; k <= 24; k++) {
          const t = k / 24, an = a0 + span * t, el = 1 + 0.12 * Math.sin(t * 6);
          pts.push({ x: cx + Math.cos(an) * rr * 1.15 * el, y: cy + Math.sin(an) * rr * el - t * fw * 0.2, w: fw * (0.04 + 0.1 * j) * Math.pow(Math.sin(Math.PI * t), 0.6) + 1 });
        }
        paintStroke(g, pts, { colors: [intensityTone('joy', j * 0.7), intensityTone('joy', j)], alpha: 0.8, body: 0.35, dry: 0.65, grain: 0.7, bristles: Math.round(5 + 6 * q) });
      }
      // ANGER: dense short marks thrown off the head, aligned with its movement
      acc.anger += dt * a * 26 * q;
      const sp = Math.hypot(this.faceVel.x, this.faceVel.y);
      while (acc.anger >= 1) {
        acc.anger -= 1;
        const dirM = sp > fw * 0.4 ? Math.atan2(-this.faceVel.y, -this.faceVel.x) : R() * TAU;
        const ang = dirM + (R() - 0.5) * 1.6;
        const r0 = fw * (0.55 + R() * 0.35);
        const x0 = F.center.x + Math.cos(ang) * r0 * 1.1, y0 = F.center.y + Math.sin(ang) * r0 * 1.25;
        const len = fw * (0.15 + 0.45 * a * R()), dir = ang + (R() - 0.5) * 0.5, kink = (R() - 0.5) * 1.6;
        const w = fw * (0.02 + 0.035 * a);
        const p1 = { x: x0 + Math.cos(dir) * len * 0.65, y: y0 + Math.sin(dir) * len * 0.65, w: w * 0.8 };
        const p2 = { x: p1.x + Math.cos(dir + kink) * len * 0.35, y: p1.y + Math.sin(dir + kink) * len * 0.35, w: w * 0.1 };
        const pts = [{ x: x0, y: y0, w }, p1, p2];
        const dense = [];
        for (let i = 0; i < 2; i++) for (let k = 0; k < 6; k++) {
          const A = pts[i], B = pts[i + 1], t = k / 6;
          dense.push({ x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t, w: A.w + (B.w - A.w) * t });
        }
        dense.push(p2);
        const heat = R();
        paintStroke(g, dense, { colors: heat < 0.4 ? [PALETTE.anger[0], PALETTE.anger[1]] : [PALETTE.anger[1], intensityTone('anger', a)], alpha: 0.9, body: 0.6, dry: 0.8, grain: 0.85, bristles: Math.round(3 + 3 * q) });
      }
      // SADNESS: ink drips start under the eyes and the chin and run down slowly
      acc.sadness += dt * s * 3.2 * q;
      while (acc.sadness >= 1 && this.drips.length < 24) {
        acc.sadness -= 1;
        // from the jaw line, or from the bottom edge of the mirror itself
        let x, y;
        if (R() < 0.55) {
          const an = Math.PI * (0.15 + 0.7 * R());
          x = F.center.x + Math.cos(an) * fw * 0.5; y = F.center.y + Math.sin(an) * fw * 0.62;
        } else {
          const an = Math.PI * (0.2 + 0.6 * R()), o = this.oval;
          x = o.cx + Math.cos(an) * o.rx; y = o.cy + Math.sin(an) * o.ry * (1 + 0.1 * s);
        }
        this.drips.push({ x, y, w: fw * (0.03 + 0.05 * R()) * (0.6 + s), v: fw * (0.1 + 0.22 * R()), wob: R() * TAU, col: R() });
      }
      if (acc.sadness > 1) acc.sadness = 1;
    }
    // drips keep running even if the face is lost: solid ink, so the run stays continuous
    g.lineCap = 'round';
    g.globalAlpha = 1;
    for (let i = this.drips.length - 1; i >= 0; i--) {
      const d = this.drips[i];
      const ny = d.y + d.v * dt, nx = d.x + Math.sin(this.time * 1.3 + d.wob) * d.w * 0.05;
      const nw = d.w * (1 - dt * 0.12);
      g.strokeStyle = d.col > 0.8 ? PALETTE.sadness[1] : PALETTE.sadness[0];
      g.lineWidth = (d.w + nw) / 2;
      g.beginPath();
      g.moveTo(d.x, d.y);
      g.lineTo(nx, ny);
      g.stroke();
      d.x = nx; d.y = ny; d.w = nw; d.v *= 1 - dt * 0.1;
      if (d.w < 0.8 || d.y > this.H + 20) this.drips.splice(i, 1);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
  }
}

// ---------- Colour ----------

// The calm self is a warm grey; each emotion rises through its own tonal range.
// It works like a duotone print: the shadows sink into the emotion's darkest tone,
// the lights take a tone that climbs the range as the feeling gets stronger.
// Low intensity: deep, subdued tones. High intensity: richer, lighter, more saturated.
export function grade(c, W, H, j, a, s) {
  c.save();
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'saturation';
  c.fillStyle = '#808080';
  c.fillRect(0, 0, W, H);                       // the camera's own colours are removed…
  c.globalCompositeOperation = 'multiply';
  c.fillStyle = PALETTE.neutral[3];
  c.fillRect(0, 0, W, H);                       // …warm paper-white highlights
  c.globalCompositeOperation = 'lighten';
  c.fillStyle = PALETTE.neutral[0];
  c.fillRect(0, 0, W, H);                       // …charcoal instead of black
  for (const [k, v0] of [['sadness', s], ['anger', a], ['joy', j]]) {
    if (v0 < 0.02) continue;
    const v = Math.min(1, v0);
    const P = PALETTE[k];
    // lights: a tone further up the range the stronger the feeling
    c.globalCompositeOperation = 'multiply';
    c.globalAlpha = 0.1 + 0.8 * Math.pow(v, 1.6);
    c.fillStyle = toneAt(k, k === 'anger' ? 0.38 + 0.5 * v : k === 'sadness' ? 0.55 + 0.45 * v : 0.5 + 0.5 * v);
    c.fillRect(0, 0, W, H);
    // shadows: the darkest tone
    c.globalCompositeOperation = 'screen';
    c.globalAlpha = 0.2 + 0.65 * v;
    c.fillStyle = P[0];
    c.fillRect(0, 0, W, H);
    // saturation follows intensity
    c.globalCompositeOperation = 'color';
    c.globalAlpha = 0.08 + 0.35 * v * v;
    c.fillStyle = intensityTone(k, v);
    c.fillRect(0, 0, W, H);
    if (k === 'joy') {                          // warmth and light pour in
      c.globalCompositeOperation = 'screen';
      c.globalAlpha = 0.12 * v * v;
      c.fillStyle = P[3];
      c.fillRect(0, 0, W, H);
    } else if (k === 'anger') {                 // contrast and density
      c.globalCompositeOperation = 'soft-light';
      c.globalAlpha = 0.5 * v;
      c.fillStyle = P[2];
      c.fillRect(0, 0, W, H);
    } else {                                    // muted, heavy, low contrast
      c.globalCompositeOperation = 'screen';
      c.globalAlpha = 0.18 * v;
      c.fillStyle = P[1];
      c.fillRect(0, 0, W, H);
    }
  }
  c.restore();
}

// ---------- small helpers ----------

function upOf(F) {
  const th = F.roll;
  return { x: Math.sin(th), y: -Math.cos(th) };
}

function polygon(ctx, pts, s) {
  ctx.moveTo(pts[0] * s, pts[1] * s);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] * s, pts[i + 1] * s);
  ctx.closePath();
}

// A horizontal band whose top and bottom edges are torn.
function jaggedBand(ctx, x, y, w, h, n, seed) {
  const r = rng(seed + 1);
  const tear = () => (r() - 0.5) * h * 0.9 * (r() < 0.3 ? 1.6 : 1);
  ctx.moveTo(x, y + tear());
  for (let i = 1; i <= n; i++) ctx.lineTo(x + (w * (i + (r() - 0.5) * 0.6)) / n, y + tear());
  for (let i = n; i >= 0; i--) ctx.lineTo(x + (w * (i + (r() - 0.5) * 0.6)) / n, y + h + tear());
  ctx.closePath();
}

// Irregular shard shapes (unit polygons), positions around the face.
function makeShards(n) {
  const r = rng(616);
  return Array.from({ length: n }, (_, i) => {
    const m = 4 + ((r() * 3) | 0), pts = [];
    const a0 = r() * TAU;
    for (let k = 0; k < m; k++) {
      const an = a0 + (k / m) * TAU + (r() - 0.5) * 0.7, rr = 0.45 + r() * 0.55;
      pts.push(Math.cos(an) * rr * 1.25, Math.sin(an) * rr * 0.75);
    }
    return {
      pts, ang: (i / n) * TAU + r() * 0.5, rad: 0.25 + r() * 0.95, size: 0.16 + r() * 0.24,
      heat: r(), d: 0, tx: 0, rot: 0, trot: 0, next: 0,
    };
  });
}
