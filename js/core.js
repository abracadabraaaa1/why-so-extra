// ─────────────────────────────────────────────────────────────
//  CORE MEMORY — one layered self-portrait made of every reaction
// ─────────────────────────────────────────────────────────────
//
//  "My emotions are not something I do. They are who I am."
//
//  The six captured memories are not divided into coloured slices. They are
//  aligned on the face and exposed on top of each other, like an experimental
//  multiple-exposure print:
//    • the strongest memory of the most frequent emotion is the base portrait;
//    • every other memory is laid over it through an organic, brush-painted
//      mask, moved the way its emotion moves (joy expands upward, anger is cut
//      and slips sideways, sadness is stretched and sinks);
//    • the same brush gestures leave traces on top; the edges overflow.
//  The faces, the masks and the layout come from the real memories and a
//  per-session seed, so every portrait is different.

import { PALETTE, rgba, intensityTone } from './palette.js?v=20';
import { grade, softDot } from './effects.js?v=20';
import { rng, renderGesture, GESTURES, paintStroke, grainTile } from './brush.js?v=20';

const TAU = Math.PI * 2;
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

// A per-session seed from the memories themselves (pixels + when) so no two portraits match.
function seedFrom(orbs) {
  let h = Date.now() & 0xffffff;
  for (const o of orbs) {
    const f = o.frames[o.peak];
    try {
      const d = f.getContext('2d').getImageData((f.width / 2) | 0, (f.height / 2) | 0, 4, 1).data;
      for (let i = 0; i < d.length; i++) h = (h * 31 + d[i]) >>> 0;
    } catch { /* ignore */ }
    h = (h * 17 + o.key.length * 7919 + o.seed) >>> 0;
  }
  return h;
}

// The memory's face, aligned: centre on the face, same size, head tilt removed.
function faceTile(o, PW, PH, fx0, fy0, fwT, jitter) {
  const t = mk(PW, PH), g = t.getContext('2d');
  g.fillStyle = PALETTE.neutral[0];
  g.fillRect(0, 0, PW, PH);
  const m = o.meta[o.peak];
  const face = (m && m.face) || o.face;
  const frame = o.frames[o.peak];
  if (face) {
    const sc = fwT / (face.width * o.rs);
    g.translate(fx0 + jitter.x, fy0 + jitter.y);
    g.rotate(-face.roll + jitter.r);
    g.scale(sc, sc);
    g.drawImage(frame, -face.center.x * o.rs, -face.center.y * o.rs);
  } else {
    const sc = Math.max(PW / frame.width, PH / frame.height);
    g.drawImage(frame, (PW - frame.width * sc) / 2, (PH - frame.height * sc) / 2, frame.width * sc, frame.height * sc);
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  return t;
}

function gradeFor(c, key, v) {
  grade(c.getContext('2d'), c.width, c.height, key === 'joy' ? v : 0, key === 'anger' ? v : 0, key === 'sadness' ? v : 0);
}

// Broad white brush washes, used to build organic masks.
function wash(g, pts, w, r) {
  paintStroke(g, pts.map((p) => ({ x: p[0], y: p[1], w: w * (p[2] ?? 1) })), { colors: ['#fff'], alpha: 1, body: 0.85, dry: 0.45, grain: 0.8, bristles: 18, rand: r });
}

// Where each feeling lives on the face, as an organic mask (face centre cx, cy; face width fw).
function emotionMask(key, PW, PH, cx, cy, fw, r) {
  const m = mk(PW, PH), g = m.getContext('2d');
  const blob = (x, y, rx, ry, a = 1) => { g.globalAlpha = a; g.drawImage(softDot(), x - rx, y - ry, rx * 2, ry * 2); g.globalAlpha = 1; };
  const eyeY = cy - fw * 0.12, mouthY = cy + fw * 0.3;
  if (key === 'joy') {
    // the eyes and the smile, with sweeping curves spilling up and out
    blob(cx - fw * 0.24, eyeY, fw * 0.42, fw * 0.32);
    blob(cx + fw * 0.24, eyeY, fw * 0.42, fw * 0.32);
    blob(cx, mouthY, fw * 0.55, fw * 0.32);
    for (let i = 0; i < 3; i++) {
      const rr = fw * (0.55 + r() * 0.35), a0 = Math.PI * (0.9 + r() * 0.3), span = Math.PI * (0.8 + r() * 0.5);
      const pts = [];
      for (let k = 0; k <= 12; k++) { const t = k / 12, an = a0 + span * t; pts.push([cx + Math.cos(an) * rr * 1.1, cy + Math.sin(an) * rr - t * fw * 0.2, 0.4 + Math.sin(Math.PI * t)]); }
      wash(g, pts, fw * 0.16, r);
    }
  } else if (key === 'anger') {
    // the brow and the jaw, with short heavy angled strokes
    blob(cx, eyeY - fw * 0.05, fw * 0.6, fw * 0.22);
    blob(cx, mouthY + fw * 0.05, fw * 0.5, fw * 0.24);
    for (let i = 0; i < 4; i++) {
      const y = cy + (r() - 0.5) * fw * 1.1, a0 = (r() - 0.5) * 0.7, len = fw * (0.6 + r() * 0.5), x = cx + (r() - 0.5) * fw * 0.4;
      wash(g, [[x - Math.cos(a0) * len / 2, y - Math.sin(a0) * len / 2, 1.1], [x, y, 1], [x + Math.cos(a0) * len / 2, y + Math.sin(a0) * len / 2, 0.3]], fw * (0.12 + r() * 0.08), r);
    }
  } else {
    // from the eyes down to the chin, with long downward washes
    blob(cx, cy + fw * 0.2, fw * 0.5, fw * 0.75);
    for (let i = 0; i < 4; i++) {
      const x = cx + (r() - 0.5) * fw * 0.9, y0 = eyeY - fw * 0.05, len = fw * (0.8 + r() * 0.7);
      wash(g, [[x, y0, 1], [x + (r() - 0.5) * fw * 0.1, y0 + len * 0.5, 0.8], [x + (r() - 0.5) * fw * 0.15, y0 + len, 0.25]], fw * (0.1 + r() * 0.1), r);
    }
  }
  return m;
}

// The head as an organic shape: a soft core with brushed edges.
function headMask(PW, PH, cx, cy, fw, r) {
  const m = mk(PW, PH), g = m.getContext('2d');
  g.drawImage(softDot(), cx - fw * 1.05, cy - fw * 1.35, fw * 2.1, fw * 2.75);
  for (let i = 0; i < 7; i++) {
    const an = r() * Math.PI * 2, d = fw * (0.35 + r() * 0.35);
    const x = cx + Math.cos(an) * d, y = cy + Math.sin(an) * d * 1.2;
    const dir = an + Math.PI / 2 + (r() - 0.5) * 0.8, len = fw * (0.5 + r() * 0.6);
    wash(g, [[x - Math.cos(dir) * len / 2, y - Math.sin(dir) * len / 2, 0.5], [x, y, 1], [x + Math.cos(dir) * len / 2, y + Math.sin(dir) * len / 2, 0.4]], fw * (0.25 + r() * 0.15), r);
  }
  return m;
}

function applyMask(c, mask) {
  const g = c.getContext('2d');
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(mask, 0, 0);
  g.globalCompositeOperation = 'source-over';
}

export function createCoreMemory(orbs, size = 900) {
  const PW = size, PH = Math.round(size * 1.25);
  const out = mk(PW, PH), g = out.getContext('2d');
  if (!orbs.length) return out;
  const r = rng(seedFrom(orbs));
  const fx0 = PW / 2, fy0 = PH * 0.46, fwT = PW * 0.42;

  // the ground: charcoal, a few dry ink washes
  g.fillStyle = PALETTE.neutral[0];
  g.fillRect(0, 0, PW, PH);
  for (let i = 0; i < 5; i++) {
    const y = r() * PH, x0 = -PW * 0.2, len = PW * 1.4, w = PW * (0.15 + r() * 0.2);
    const pts = [];
    for (let k = 0; k <= 20; k++) { const t = k / 20; pts.push({ x: x0 + len * t, y: y + Math.sin(t * 3 + i) * w * 0.4, w }); }
    paintStroke(g, pts, { colors: [PALETTE.neutral[1]], alpha: 0.4, body: 0.4, dry: 0.9, grain: 0.95, bristles: 16, rand: r });
  }

  // which emotion is this person made of, most of all?
  const count = { joy: 0, anger: 0, sadness: 0 };
  for (const o of orbs) count[o.key]++;
  const main = Object.keys(count).reduce((a, b) => (count[b] > count[a] ? b : a));
  const base = orbs.filter((o) => o.key === main).sort((a, b) => b.strength - a.strength)[0];

  // each feeling leaves one large gesture in the ground, behind the head, overflowing the print
  Object.keys(count).filter((k) => count[k]).forEach((k, i) => {
    const s = PW * (1.1 + r() * 0.4);
    const an = (k === 'joy' ? -Math.PI / 2 : k === 'anger' ? (r() < 0.5 ? 0.2 : Math.PI - 0.2) : Math.PI / 2) + (r() - 0.5) * 0.6;
    const x = fx0 + Math.cos(an) * fwT * 0.9 - s / 2, y = fy0 + Math.sin(an) * fwT * 1.0 - s / 2;
    g.save();
    g.globalCompositeOperation = k === 'joy' ? 'screen' : 'source-over';
    renderGesture(g, GESTURES[k]((r() * 1e9) | 0), x, y, s, { alphaK: 0.22 + 0.26 * (count[k] / orbs.length), seed: i * 97 + 3 });
    g.restore();
  });
  // the head shape every layer is held inside (so the room behind the person never shows)
  const head = headMask(PW, PH, fx0, fy0, fwT, r);

  // 1. the base portrait: recognisable, quietly toned, its head cut out with brushed edges
  const bt = faceTile(base, PW, PH, fx0, fy0, fwT, { x: 0, y: 0, r: 0 });
  gradeFor(bt, main, 0.35);
  applyMask(bt, head);
  g.drawImage(bt, 0, 0);

  // 2. every other memory, exposed only where its feeling lives, moved the way it moves
  let layers = orbs.filter((o) => o !== base);
  if (!layers.length) layers = [base];
  layers.forEach((o) => {
    const jit = { x: (r() - 0.5) * fwT * 0.12, y: (r() - 0.5) * fwT * 0.08, r: (r() - 0.5) * 0.1 }; // controlled misalignment
    const tile = faceTile(o, PW, PH, fx0, fy0, fwT, jit);
    gradeFor(tile, o.key, (o.key === 'anger' ? 0.5 : 0.6) + 0.3 * Math.min(1, o.strength));
    applyMask(tile, emotionMask(o.key, PW, PH, fx0 + jit.x, fy0 + jit.y, fwT, r));
    applyMask(tile, head);
    g.save();
    if (o.key === 'joy') {
      // expansion: the features again, larger and lifted, and once more beyond
      for (const [k, al] of [[1.06 + r() * 0.06, 0.42], [1.2 + r() * 0.1, 0.16]]) {
        g.globalCompositeOperation = 'screen';
        g.globalAlpha = al;
        const lift = fwT * 0.08 * (k - 1) * 5;
        g.drawImage(tile, fx0 - fx0 * k, fy0 - fy0 * k - lift, PW * k, PH * k);
      }
    } else if (o.key === 'anger') {
      // fragmentation: one or two torn bands across the face, slipped sideways and compressed
      const nb = 1 + ((r() * 2) | 0);
      const x0 = fx0 - fwT * 0.95, w = fwT * 1.9;
      for (let b = 0; b < nb; b++) {
        const h = fwT * (0.1 + r() * 0.14), y = fy0 + (r() - 0.6) * fwT * 1.1;
        const dx = (r() < 0.5 ? -1 : 1) * fwT * (0.05 + r() * 0.1);
        g.save();
        g.beginPath();
        g.moveTo(x0, y + (r() - 0.5) * h * 0.6);
        for (let k = 1; k <= 7; k++) g.lineTo(x0 + (w * k) / 7, y + (r() - 0.5) * h * 0.6);
        for (let k = 7; k >= 0; k--) g.lineTo(x0 + (w * k) / 7, y + h + (r() - 0.5) * h * 0.6);
        g.closePath();
        g.clip();
        g.globalAlpha = 0.7;
        const sq = 0.82 + r() * 0.1;
        g.drawImage(tile, x0, y, w, h, x0 + dx, y + (h * (1 - sq)) / 2, w, h * sq);
        g.restore();
      }
      g.globalAlpha = 0.3;
      g.drawImage(tile, 0, 0); // the rest of the angry face, quieter, misaligned
    } else {
      // weight: stretched downward from the eyes, with slow fading trails
      const k = 1.12 + r() * 0.12, eyes = fy0 - fwT * 0.15;
      g.globalAlpha = 0.55;
      g.drawImage(tile, 0, eyes * (1 - k), PW, PH * k);
      for (let t = 1; t <= 3; t++) {
        g.globalAlpha = 0.12 / t;
        g.drawImage(tile, 0, eyes * (1 - k) + t * fwT * 0.12, PW, PH * k * (1 + t * 0.05));
      }
    }
    g.restore();
  });

  // 4. a gentle warmth of all the feelings together, never a flat flood
  g.save();
  g.globalCompositeOperation = 'soft-light';
  for (const k of Object.keys(count)) {
    if (!count[k]) continue;
    g.globalAlpha = 0.12 * (count[k] / orbs.length);
    g.fillStyle = intensityTone(k, 0.8);
    g.fillRect(0, 0, PW, PH);
  }
  g.restore();

  // 5. paper grain
  g.globalAlpha = 0.55;
  g.fillStyle = g.createPattern(grainTile(160, 0.12, 11), 'repeat');
  g.fillRect(0, 0, PW, PH);
  g.globalAlpha = 1;

  // 6. no hard frame: the print fades into the ground at its edges
  g.globalCompositeOperation = 'destination-out';
  const f = PW * 0.12;
  for (const [x0, y0, x1, y1, rx, ry, rw, rh] of [
    [0, 0, 0, f, 0, 0, PW, f], [0, PH, 0, PH - f, 0, PH - f, PW, f],
    [0, 0, f, 0, 0, 0, f, PH], [PW, 0, PW - f, 0, PW - f, 0, f, PH]]) {
    const lg = g.createLinearGradient(x0, y0, x1, y1);
    lg.addColorStop(0, 'rgba(0,0,0,1)');
    lg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = lg;
    g.fillRect(rx, ry, rw, rh);
  }
  g.globalCompositeOperation = 'source-over';
  return out;
}

// ---------- The saved image ----------
// A 4:5 print: the portrait, the oversized title and the ending words.

export async function exportMemory(portrait, { title, tagline, statement, host }) {
  const W = 1080, H = 1350;
  const c = mk(W, H), g = c.getContext('2d');
  try { await Promise.all([document.fonts.load('900 100px Anybody'), document.fonts.load('400 30px Outfit')]); } catch { /* ignore */ }
  g.fillStyle = PALETTE.neutral[0];
  g.fillRect(0, 0, W, H);
  // portrait, slightly off-centre, large
  const pw = W * 0.86, ph = pw * (portrait.height / portrait.width);
  const px = W * 0.1, py = H * 0.1;
  g.drawImage(portrait, px, py, pw, ph);

  // WHY SO — small and condensed; EXTRA — expanded, too large for the page
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  g.fillStyle = PALETTE.neutral[3];
  setFont(g, '820 ultra-condensed 78px Anybody, Outfit, sans-serif', '820 70px Anybody, Outfit, sans-serif');
  g.fillText(title.split(' ').slice(0, -1).join(' '), W * 0.06, H * 0.088);
  const big = title.split(' ').slice(-1)[0];
  setFont(g, '900 ultra-expanded 100px Anybody, Outfit, sans-serif', '900 100px Anybody, Outfit, sans-serif');
  const size = Math.min(320, (W * 1.1) / (g.measureText(big).width / 100)); // a little too wide for the page
  setFont(g, `900 ultra-expanded ${size.toFixed(0)}px Anybody, Outfit, sans-serif`, `900 ${size.toFixed(0)}px Anybody, Outfit, sans-serif`);
  const bx = W * 0.025, by = H * 0.955;
  // echoes of the word, each moving like its feeling: sadness sinks and stretches,
  // anger is compressed and skewed, joy swells upward
  const echo = (col, a, m) => { g.save(); g.globalAlpha = a; g.fillStyle = col; g.setTransform(...m); g.fillText(big, 0, 0); g.restore(); };
  echo(PALETTE.sadness[2], 0.4, [1, 0, 0, 1.28, bx, by + 30]);
  echo(PALETTE.anger[2], 0.65, [1.01, 0, -0.1, 0.86, bx + 26, by + 8]);
  echo(PALETTE.joy[2], 0.55, [1.04, 0, 0, 1.1, bx - 14, by - 22]);
  g.fillStyle = PALETTE.neutral[3];
  g.fillText(big, bx, by);

  // the words
  g.textAlign = 'right';
  g.font = '500 34px Outfit, sans-serif';
  g.fillStyle = PALETTE.neutral[3];
  g.fillText(tagline, W * 0.94, H * 0.06);
  g.font = '300 22px Outfit, sans-serif';
  g.fillStyle = rgba(PALETTE.neutral[3], 0.7);
  g.fillText(statement, W * 0.94, H * 0.09);
  if (host) {
    g.save();
    g.translate(W * 0.975, H * 0.5);
    g.rotate(Math.PI / 2);
    g.textAlign = 'center';
    g.font = '400 18px Outfit, sans-serif';
    g.fillStyle = rgba(PALETTE.neutral[2], 0.9);
    g.fillText(host, 0, 0);
    g.restore();
  }
  g.globalAlpha = 0.5;
  g.fillStyle = g.createPattern(grainTile(160, 0.1, 3), 'repeat');
  g.fillRect(0, 0, W, H);
  return c;
}

// Some browsers don't accept a width keyword in a canvas font: fall back to the plain weight.
function setFont(g, wanted, fallback) {
  g.font = '10px serif';
  g.font = wanted;
  if (!/Anybody/.test(g.font)) g.font = fallback;
}
