// ─────────────────────────────────────────────────────────────
//  EXPRESSION MODEL — a neural network trained on real emotional faces
// ─────────────────────────────────────────────────────────────
//
//  MediaPipe tells us where the face is and how each muscle moves, but it was never
//  trained to recognise emotions. face-api.js's expression network was: it looks at a
//  112×112 picture of the face and answers "how happy / sad / angry / surprised /
//  fearful does this look?" (probabilities 0..1).
//
//  We crop her face using MediaPipe's points, ask the network about 10 times per second,
//  and pass its answers on as extra values (m_happy, m_sad, m_angry…) next to the
//  muscle values and face-shape measurements. The library and model are stored with the site
//  (vendor/face-api), so it works offline too. If it fails to load, the mirror still works without it.
//
//  Library: @vladmandic/face-api (maintained version of face-api.js), TensorFlow.js inside.

const LIB_URL = new URL('../vendor/face-api/face-api.esm.js', import.meta.url).href;
const MODEL_URL = new URL('../vendor/face-api/model', import.meta.url).href;
const KEEP = ['happy', 'sad', 'angry', 'surprised', 'fearful'];
const SMOOTH = 0.6;    // 1 = no smoothing

export class ExpressionModel {
  // interval = seconds between predictions (phones use a longer one)
  constructor(interval = 0.08) {
    this.interval = interval;
    this.ready = false;
    this.busy = false;
    this.last = -1;
    this.values = {};   // { m_happy, m_sad, m_angry, m_surprised, m_fearful }
    this.raw = null;    // last full answer (for the debug panel)
    this.crop = document.createElement('canvas');
    this.crop.width = this.crop.height = 112;
  }

  async load() {
    const faceapi = await import(LIB_URL);
    try { await faceapi.tf.setBackend('webgl'); } catch { /* falls back to CPU */ }
    await faceapi.tf.ready();
    await faceapi.nets.faceExpressionNet.loadFromUri(MODEL_URL);
    this.net = faceapi.nets.faceExpressionNet;
    this.ready = true;
  }

  // video = camera, lm = MediaPipe face points (0..1), now = seconds.
  // Runs in the background; the newest answer is always in this.values.
  update(video, lm, vw, vh, now) {
    if (!this.ready || this.busy || now - this.last < this.interval) return;
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (const p of lm) {
      if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
    }
    const cx = ((x0 + x1) / 2) * vw, cy = ((y0 + y1) / 2) * vh;
    const s = Math.max((x1 - x0) * vw, (y1 - y0) * vh);
    this.crop.getContext('2d').drawImage(video, cx - s / 2, cy - s / 2, s, s, 0, 0, 112, 112);

    this.busy = true;
    this.last = now;
    this.net.predictExpressions(this.crop)
      .then((r) => {
        this.raw = r;
        for (const k of KEEP) {
          const prev = this.values['m_' + k] ?? r[k];
          this.values['m_' + k] = prev + (r[k] - prev) * SMOOTH;
        }
      })
      .catch((e) => console.warn('expression model', e))
      .finally(() => { this.busy = false; });
  }

  clear() { this.values = {}; this.raw = null; }
}
