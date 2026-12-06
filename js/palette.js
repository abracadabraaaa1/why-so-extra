// ─────────────────────────────────────────────────────────────
//  PALETTE — the approved tonal ranges
// ─────────────────────────────────────────────────────────────
//
//  Every emotion is a range from its darkest, most subdued tone to its
//  richest, lightest one. Low intensity only ever reaches the dark end;
//  strong reactions travel up the range. Colour shows HOW MUCH is felt,
//  not just WHICH feeling it is.
//
//  NEUTRAL is the calm self: the interface and the room before reacting.

export const PALETTE = {
  joy:     ['#6C473D', '#BB7154', '#EBA069', '#FFD6A0'], // Euphoria
  anger:   ['#382029', '#742B42', '#B92F50', '#EF6270'], // Eruption
  sadness: ['#292D40', '#535674', '#8589AD', '#C3BFD9'], // Vulnerability
  neutral: ['#181719', '#302E30', '#858080', '#E5DED6'], // The calm self
};

const cache = new Map();
export function rgbOf(hex) {
  let v = cache.get(hex);
  if (!v) {
    const n = parseInt(hex.slice(1), 16);
    v = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    cache.set(hex, v);
  }
  return v;
}

export function rgba(hex, a = 1) {
  const [r, g, b] = rgbOf(hex);
  return `rgba(${r},${g},${b},${a})`;
}

// A colour somewhere along an emotion's range. t = 0 → darkest tone, 1 → lightest.
export function toneAt(key, t, a = 1) {
  const p = PALETTE[key];
  const x = Math.max(0, Math.min(1, t)) * (p.length - 1);
  const i = Math.min(p.length - 2, Math.floor(x));
  const k = x - i;
  const A = rgbOf(p[i]), B = rgbOf(p[i + 1]);
  return `rgba(${Math.round(A[0] + (B[0] - A[0]) * k)},${Math.round(A[1] + (B[1] - A[1]) * k)},${Math.round(A[2] + (B[2] - A[2]) * k)},${a})`;
}

// The tone that represents an emotion at a given intensity (0..1).
// Quiet feelings stay in the deep half of the range; only strong ones reach the light end.
export const intensityTone = (key, amount, a = 1) => toneAt(key, 0.15 + 0.8 * Math.min(1, amount), a);
