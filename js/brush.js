// ─────────────────────────────────────────────────────────────
//  BRUSH — one ink-and-brush medium for the whole project
// ─────────────────────────────────────────────────────────────
//
//  Every gesture (home screen, the room around the mirror, memory masks,
//  the core memory) is painted with the same procedural brush, so the three
//  emotions read as three reactions of one person, not three characters.
//
//  A stroke = a list of points {x, y, w} (w = brush width at that point).
//  It is painted as:
//    • a faint bleeding halo (ink soaking into the paper),
//    • a translucent body,
//    • many thin bristle lines with irregular opacity that run dry and
//      leave gaps (dry-brush texture). A brush can carry two inks.

const TAU = Math.PI * 2;

// Seeded random numbers: a gesture is hand-made-looking but repeatable.
export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Smooth 1-D value noise in 0..1.
export function noise1(rand) {
  const v = new Float32Array(256);
  for (let i = 0; i < 256; i++) v[i] = rand();
  return (x) => {
    const i = Math.floor(x), f = x - i, t = f * f * (3 - 2 * f);
    const a = v[i & 255], b = v[(i + 1) & 255];
    return a + (b - a) * t;
  };
}

// Reused scratch arrays (no allocations per stroke in the live layer).
let NX = new Float32Array(512), NY = new Float32Array(512), WJ = new Float32Array(512);
function ensure(n) {
  if (NX.length >= n) return;
  NX = new Float32Array(n * 2); NY = new Float32Array(n * 2); WJ = new Float32Array(n * 2);
}

const PRNG = rng(9001);
const SHARED_NOISE = noise1(rng(77));

// Paint one stroke.
//   o.colors  one or two inks, e.g. ['#742B42', '#B92F50']
//   o.alpha   overall opacity
//   o.body    opacity of the solid body under the bristles (0..1)
//   o.bristles number of bristle lines (default: from the width)
//   o.dry     how fast the ink runs out along the stroke (0 = never)
//   o.grain   how broken the bristles are
//   o.bleed   0..1 soft halo of ink soaking outward
export function paintStroke(ctx, pts, o = {}) {
  const n = pts.length;
  if (n < 2) return;
  ensure(n);
  const rand = o.rand || PRNG;
  const nz = o.noise || SHARED_NOISE;
  const colors = o.colors || ['#E5DED6'];
  const alpha = o.alpha ?? 1;
  const dry = o.dry ?? 0.35;
  const grain = o.grain ?? 0.55;
  const off = rand() * 100;

  let wmax = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let dx = b.x - a.x, dy = b.y - a.y;
    const l = Math.hypot(dx, dy) || 1;
    NX[i] = -dy / l; NY[i] = dx / l;
    WJ[i] = 0.78 + 0.42 * nz(off + i * 0.11);
    if (pts[i].w > wmax) wmax = pts[i].w;
  }

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Bleed: the ink soaks a little into the paper around the stroke
  if (o.bleed) {
    ctx.strokeStyle = colors[0];
    for (let k = 0; k < 3; k++) {
      ctx.globalAlpha = alpha * o.bleed * (0.07 - k * 0.018);
      ctx.lineWidth = wmax * (1.35 + k * 0.55);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < n; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }
  }

  // 2. Body: a translucent ribbon whose edge wavers like a real brush
  const body = o.body ?? 0.45;
  if (body > 0) {
    ctx.globalAlpha = alpha * body;
    ctx.fillStyle = colors[0];
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const h = pts[i].w * 0.5 * WJ[i];
      const x = pts[i].x + NX[i] * h, y = pts[i].y + NY[i] * h;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    for (let i = n - 1; i >= 0; i--) {
      const h = pts[i].w * 0.5 * (1.6 - WJ[i]);
      ctx.lineTo(pts[i].x - NX[i] * h, pts[i].y - NY[i] * h);
    }
    ctx.closePath();
    ctx.fill();
  }

  // 3. Bristles: thin lines with irregular opacity that run dry and break up
  const B = o.bristles ?? Math.max(4, Math.min(26, Math.round(wmax / 2.6)));
  for (let b = 0; b < B; b++) {
    const lane = (rand() - 0.5) * 1.05;          // where across the brush this hair sits
    const thirst = 0.55 + rand() * 0.9;          // some hairs run dry sooner
    const lw = Math.max(0.6, (wmax / B) * (0.5 + rand() * 1.5));
    ctx.globalAlpha = alpha * (0.22 + 0.78 * rand());
    ctx.strokeStyle = colors[(rand() * colors.length) | 0];
    ctx.lineWidth = lw;
    ctx.beginPath();
    let pen = false;
    const ph = off + b * 13.7;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const ink = 1 - t * dry * thirst + (nz(ph + i * 0.37) - 0.5) * grain;
      const x = pts[i].x + NX[i] * lane * pts[i].w, y = pts[i].y + NY[i] * lane * pts[i].w;
      if (ink > 0.42) {
        if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
      } else pen = false;
    }
    ctx.stroke();
  }
  ctx.restore();
}

// ---------- Path helpers ----------

// Turns a few control points into a smooth curve (Catmull-Rom).
export function smooth(ctrl, perSeg = 12) {
  const out = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
    for (let k = 0; k < perSeg; k++) {
      const t = k / perSeg, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y), w: f(p0.w, p1.w, p2.w, p3.w) });
    }
  }
  out.push({ ...ctrl[ctrl.length - 1] });
  return out;
}

// Straight segments with sharp corners, sampled densely (for anger).
export function sharp(ctrl, step) {
  const out = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const a = ctrl[i], b = ctrl[i + 1];
    const k = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let j = 0; j < k; j++) {
      const t = j / k;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t });
    }
  }
  out.push({ ...ctrl[ctrl.length - 1] });
  return out;
}

// ---------- The three gestures ----------
// Each returns a list of strokes in a unit box (0..1; strokes may leave the
// box on purpose: the feeling does not fit). Scale with renderGesture.

const swell = (t) => Math.pow(Math.sin(Math.PI * Math.min(1, t)), 0.55);

// JOY — Overflow: big sweeping circular strokes that keep growing,
// overlapping, drifting up and out, bending elastically.
export function joyGesture(seed = 7) {
  const r = rng(seed), nz = noise1(r);
  const S = [];
  const inks = [['#6C473D', '#BB7154'], ['#BB7154', '#EBA069'], ['#EBA069', '#FFD6A0'], ['#BB7154', '#FFD6A0']];
  for (let i = 0; i < 9; i++) {
    // every loop starts from a slightly different centre and is pushed further out and up
    const drift = r() * TAU;
    const cx = 0.5 + Math.cos(drift) * 0.09 * r(), cy = 0.56 + Math.sin(drift) * 0.06 * r() - i * 0.012;
    const r0 = 0.1 + r() * 0.22, grow = 0.08 + r() * 0.14;
    const a0 = r() * TAU, span = TAU * (0.55 + r() * 0.75), ph = r() * TAU;
    const squash = 0.75 + r() * 0.35, stretch = 1.05 + r() * 0.3;
    const wide = i < 3 ? 0.09 + r() * 0.05 : 0.03 + r() * 0.05;
    const pts = [];
    const steps = 120;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, a = a0 + span * t;
      const el = 1 + 0.13 * Math.sin(a * 2 + ph) + 0.08 * (nz(i * 9 + t * 5) - 0.5); // elastic deformation
      const rr = (r0 + grow * t) * el;
      pts.push({ x: cx + Math.cos(a) * rr * stretch, y: cy + Math.sin(a) * rr * squash - t * 0.08, w: wide * (0.2 + 0.8 * swell(t * 1.15)) });
    }
    S.push({ pts, colors: inks[i < 3 ? i % 2 : 1 + (i % 3)], alpha: 0.92, body: 0.3, dry: 0.55, grain: 0.75, bleed: 0.9 });
  }
  // a few broad arcs escaping the cluster, up and outward (they leave the box)
  for (let i = 0; i < 4; i++) {
    const a = -Math.PI / 2 + (i - 1.5) * 0.75 + (r() - 0.5) * 0.3;
    const ctrl = [];
    for (let k = 0; k <= 4; k++) {
      const t = k / 4, rr = 0.25 + t * (0.32 + r() * 0.1), aa = a + t * (i % 2 ? 0.7 : -0.7);
      ctrl.push({ x: 0.5 + Math.cos(aa) * rr * 1.15, y: 0.52 + Math.sin(aa) * rr, w: 0.05 * Math.pow(1 - t, 0.7) + 0.003 });
    }
    S.push({ pts: smooth(ctrl, 16), colors: ['#EBA069', '#FFD6A0'], alpha: 0.85, body: 0.35, dry: 0.85, grain: 0.8 });
  }
  return S;
}

// ANGER — Pressure: dense, compressed, intersecting marks with sharp turns,
// friction, and a few abrupt strokes erupting out of the knot.
export function angerGesture(seed = 21) {
  const r = rng(seed);
  const S = [];
  const dirs = [-0.3 + r() * 0.1, 0.42 + r() * 0.1, Math.PI - 0.12];
  const marks = [];
  for (let i = 0; i < 38; i++) {
    const a = r() * TAU, d = Math.sqrt(r());
    const sx = 0.5 + Math.cos(a) * d * 0.24, sy = 0.55 + Math.sin(a) * d * 0.085; // compressed knot
    const dir = dirs[(r() * dirs.length) | 0] + (r() - 0.5) * 0.18;
    const len = 0.1 + r() * 0.2, kink = (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.7);
    const w = 0.035 + r() * 0.05, heat = r();
    const p1 = { x: sx + Math.cos(dir) * len * 0.65, y: sy + Math.sin(dir) * len * 0.65, w: w * 0.85 };
    const p2 = { x: p1.x + Math.cos(dir + kink) * len * 0.35, y: p1.y + Math.sin(dir + kink) * len * 0.35, w: w * 0.1 };
    marks.push({ heat, st: { pts: sharp([{ x: sx - Math.cos(dir) * 0.01, y: sy, w: w * 0.6 }, { x: sx, y: sy, w }, p1, p2], 0.005) } });
  }
  marks.sort((a, b) => a.heat - b.heat); // dark pressure underneath, hot colours on top
  for (const m of marks) {
    const k = m.heat;
    m.st.colors = k < 0.35 ? ['#382029', '#742B42'] : k < 0.75 ? ['#742B42', '#B92F50'] : ['#B92F50', '#EF6270'];
    Object.assign(m.st, { alpha: 0.95, body: 0.6, dry: 0.8, grain: 0.85, bleed: 0.35 });
    S.push(m.st);
  }
  // eruption: abrupt strokes shooting out of the knot, accelerating
  for (let i = 0; i < 6; i++) {
    const a = dirs[i % 3] + (i % 2 ? Math.PI : 0) + (r() - 0.5) * 0.25;
    const sx = 0.5 + Math.cos(a) * 0.16, sy = 0.55 + Math.sin(a) * 0.06;
    const len = 0.32 + r() * 0.26;
    const pts = [];
    for (let k = 0; k <= 44; k++) {
      const t = Math.pow(k / 44, 1.7);
      pts.push({ x: sx + Math.cos(a) * len * t, y: sy + Math.sin(a) * len * t + Math.sin(t * 11) * 0.003, w: 0.04 * (1 - t * 0.92) + 0.002 });
    }
    S.push({ pts, colors: ['#B92F50', '#EF6270'], alpha: 0.92, body: 0.45, dry: 0.95, grain: 0.9 });
  }
  // friction: quick thin hatching across the knot
  for (let i = 0; i < 26; i++) {
    const dir = dirs[(r() * 3) | 0] + Math.PI / 2 + (r() - 0.5) * 0.3;
    const cx = 0.5 + (r() - 0.5) * 0.42, cy = 0.55 + (r() - 0.5) * 0.14, len = 0.03 + r() * 0.06;
    S.push({
      pts: sharp([{ x: cx - Math.cos(dir) * len, y: cy - Math.sin(dir) * len, w: 0.007 }, { x: cx + Math.cos(dir) * len, y: cy + Math.sin(dir) * len, w: 0.003 }], 0.005),
      colors: ['#EF6270', '#B92F50'], alpha: 0.75, body: 0.8, dry: 0.5, bristles: 2,
    });
  }
  return S;
}

// SADNESS — Absorption: ink pools at the top, then runs down in long,
// heavy, wavering strokes that thin out, bleed and dissolve.
export function sadGesture(seed = 33) {
  const r = rng(seed);
  const S = [];
  // smeared washes dragged downward
  for (let i = 0; i < 5; i++) {
    const x = 0.24 + r() * 0.52, y0 = 0.16 + r() * 0.08, len = 0.4 + r() * 0.5;
    const pts = [];
    for (let k = 0; k <= 40; k++) { const t = k / 40; pts.push({ x: x + Math.sin(t * 2.5 + i * 2) * 0.03, y: y0 + len * t, w: (0.1 + 0.07 * r()) * (1 - t * 0.55) }); }
    S.push({ pts, colors: ['#535674', '#292D40'], alpha: 0.42, body: 0.4, dry: 0.9, grain: 0.95, bleed: 1 });
  }
  // the pool: an irregular, sagging blot of short heavy strokes
  for (let i = 0; i < 12; i++) {
    const a = r() * TAU, d = Math.sqrt(r());
    const cx = 0.5 + Math.cos(a) * d * 0.26, cy = 0.2 + Math.sin(a) * d * 0.06 + Math.pow(1 - Math.abs(Math.cos(a) * d), 2) * 0.03;
    const dir = (r() - 0.5) * 0.9, len = 0.05 + r() * 0.09;
    S.push({
      pts: smooth([{ x: cx - Math.cos(dir) * len, y: cy - Math.sin(dir) * len, w: 0.025 }, { x: cx, y: cy + 0.012, w: 0.07 + r() * 0.05 }, { x: cx + Math.cos(dir) * len, y: cy + Math.sin(dir) * len + 0.01, w: 0.02 }], 14),
      colors: i % 3 ? ['#292D40', '#535674'] : ['#535674', '#8589AD'], alpha: 0.95, body: 0.65, dry: 0.3, grain: 0.5, bleed: 1,
    });
  }
  // the drips: uneven spacing and widths, heavy and wavering, a drop at the end, some running dry
  let x = 0.2 + r() * 0.05;
  for (let i = 0; i < 12 && x < 0.82; i++) {
    const y0 = 0.17 + r() * 0.08, len = 0.15 + Math.pow(r(), 0.55) * 0.8, ph = r() * TAU, lean = (r() - 0.5) * 0.08;
    const thin = r() < 0.4;
    const w0 = thin ? 0.006 + r() * 0.01 : 0.02 + r() * 0.05;
    const ctrl = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      const drop = 0.8 * Math.exp(-Math.pow((t - 0.95) / 0.06, 2));
      ctrl.push({ x: x + lean * t * t + Math.sin(t * 4 + ph) * 0.02 * Math.sqrt(t), y: y0 + len * Math.pow(t, 0.75), w: w0 * (1.25 - t * 0.85 + drop) });
    }
    const tone = r();
    S.push({ pts: smooth(ctrl, 14), colors: tone > 0.8 ? ['#8589AD', '#C3BFD9'] : tone > 0.4 ? ['#535674', '#8589AD'] : ['#292D40', '#535674'], alpha: 0.85 + r() * 0.15, body: 0.75, dry: 0.4 + r() * 0.5, grain: 0.5, bleed: 1, bristles: thin ? 2 : 4 });
    x += 0.015 + r() * 0.08;
  }
  return S;
}

export const GESTURES = { joy: joyGesture, anger: angerGesture, sadness: sadGesture };

// Paints gesture strokes (unit box) into ctx at (x, y) with size s.
// recolor: paint every stroke in one colour (used for masks).
export function renderGesture(ctx, strokes, x, y, s, { recolor, alphaK = 1, seed = 1 } = {}) {
  const rand = rng(seed);
  for (const st of strokes) {
    const pts = st.pts.map((p) => ({ x: x + p.x * s, y: y + p.y * s, w: Math.max(0.8, p.w * s) }));
    paintStroke(ctx, pts, { ...st, colors: recolor ? [recolor] : st.colors, alpha: (st.alpha ?? 1) * alphaK, rand });
  }
}

// A gesture pre-painted into its own canvas (with room to overflow its box).
export function gestureSprite(kind, size, seed) {
  const pad = Math.round(size * 0.6);
  const c = document.createElement('canvas');
  c.width = c.height = Math.round(size + pad * 2);
  const g = c.getContext('2d');
  renderGesture(g, GESTURES[kind](seed), pad, pad, size, { seed });
  return { canvas: c, pad, size };
}

// Fine paper grain, tiled.
export function grainTile(size = 192, strength = 0.09, seed = 5) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  const r = rng(seed);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = r();
    const on = v > 0.5;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = on ? 229 : 10;
    img.data[i + 3] = Math.round(Math.abs(v - 0.5) * 2 * 255 * strength);
  }
  g.putImageData(img, 0, 0);
  return c;
}
