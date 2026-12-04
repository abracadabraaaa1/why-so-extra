// ─────────────────────────────────────────────────────────────
//  WHY SO EXTRA — The Other Me
//  Main file: camera, face tracking, the 4 phases of the experience.
// ─────────────────────────────────────────────────────────────
//
//  1. MIRROR    (4 s)    a calm, grey reflection. We learn her neutral face.
//  2. TAKEOVER  (≤13 s)  every reaction floods the mirror (Filter 1), gets exaggerated
//                        (Filter 3) and is captured as a memory orb (Filter 2).
//  3. REVEAL    (~5–8 s) she is asked to stay still… and the reflection keeps reacting
//                        without her, replaying her own reactions.
//  4. ENDING             all orbs merge into one "core memory".
//
//  Interactions: facial expression (which emotion), distance to the camera
//  (how strong it is), head tilt (tears, flames and orbs follow her head).

import { FaceLandmarker, FilesetResolver } from '../vendor/mediapipe/vision_bundle.js';
import { EMOTIONS, EMOTION_KEYS, RECIPES, AGAINST, EmotionReader, faceGeometry } from './emotions.js?v=8';
import { ExpressionModel } from './expressions.js?v=13';
import { drawMirroredVideo, dripSmear, applyAmplifier, grade, Particles, emitEmotion, emitSparkle } from './effects.js?v=8';
import { FrameRecorder, makeOrb, drawOrb, drawPlayback, drawCoreMemory } from './memory.js?v=8';

// Everything is stored with the site (vendor/), so the mirror also works offline and inside the app.
const WASM_URL = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const MODEL_URL = new URL('../vendor/mediapipe/face_landmarker.task', import.meta.url).href;

// ---------- Things to fine-tune ----------

const TEXT = {
  title: 'WHY SO EXTRA',
  tagline: "You don't feel things quietly.",
  start: 'Look in the mirror',
  mirror: 'Look at yourself.',
  takeover: 'Now react.',
  absorb: 'Stay still.',
  playback: 'It keeps reacting. Without you.',
  hintNoFace: 'Look at the mirror',
  hintCloser: 'Come closer',
  hintAnother: 'Try another feeling',
};

const TIMING = {
  mirror: 4,         // seconds of calm grey mirror
  takeoverMax: Infinity, // no time limit: the takeover ends when 6 orbs are collected
  absorb: 1.2,       // orbs fly back into her face
  clip: 1.2,         // length of each replayed reaction
};

const CAPTURE = {
  threshold: 0.5,    // how strong an emotion must be to become an orb (0..1)
  hold: 0.35,        // …for this many seconds
  delay: 0.4,        // record a little after the peak, so the clip shows the full reaction
  cooldown: 1.0,     // minimum seconds between two orbs
  maxOrbs: 6,
  perEmotion: 6,     // any mix of emotions can fill the 6 orbs
};

// ---------- Setup ----------

const ZERO = Object.fromEntries(EMOTION_KEYS.map((k) => [k, 0]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mapRange = (v, a, b, c, d) => c + ((v - a) / (b - a)) * (d - c);
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const easeOutBack = (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

// Phones and tablets get a lighter version (fewer pixels, fewer particles) to stay smooth.
const IS_MOBILE = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const DEBUG = new URLSearchParams(location.search).has('debug');

const $ = (id) => document.getElementById(id);
const video = $('cam');
const canvas = $('stage');
const ctx = canvas.getContext('2d');
const tmp = document.createElement('canvas'); // scratch canvas for the amplifier
tmp.width = tmp.height = 640;

const ui = {
  caption: $('caption'), label: $('emotion-label'), dots: $('orb-dots'), hint: $('hint'),
  ending: $('ending'), endingTitle: $('ending-title'), tagline: $('ending-tagline'),
  intro: $('intro'), introTitle: $('intro-title'), start: $('start'), note: $('intro-note'),
  debug: $('debug'), corner: $('corner'), restart: $('btn-restart'),
  cornerRight: $('corner-right'), exit: $('btn-exit'), exitLabel: $('btn-exit-label'),
  again: $('btn-again'), save: $('btn-save'),
};
const INTRO_NOTE = ui.note.textContent;

const reader = new EmotionReader();
const expressions = new ExpressionModel(IS_MOBILE ? 0.15 : 0.08);
expressions.load().catch((e) => console.warn('Expression model unavailable, using face measurements only', e));
const particles = new Particles(IS_MOBILE ? 420 : 750);
const recorder = new FrameRecorder(1.2, 10);
let landmarker = null;

let W = 0, H = 0;
let L = { ox: 0, oy: 0, dw: 1, dh: 1, vw: 1, vh: 1 }; // where the video sits on the canvas
let now = 0, lastTs = performance.now(), lastVideoTime = -1, fps = 60;

const S = {
  phase: 'intro', t: 0,
  face: null, blend: null, smooth: null, faceSeen: -9,
  orbs: [], pending: null, hold: { ...ZERO }, lastCapture: -9, blockedAt: -9, peak: { ...ZERO },
  flash: { color: '#ffffff', a: 0 }, clipIdx: -1, shake: '',
};

// Home screen title: each word in its own emotion colour, slightly tilted, like hand lettering
TEXT.title.split(' ').forEach((word, i) => {
  const span = document.createElement('span');
  span.className = `w w${(i % 3) + 1}`;
  span.textContent = word;
  ui.introTitle.append(span, ' ');
});

// ---------- Home screen art: abstract crayon marks, one per emotion ----------
// Seeded randomness: the marks look hand-drawn but are the same on every visit.
function seeded(seed) {
  return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
}
function addStroke(g, d, color, width, opacity) {
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', d);
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', color);
  p.setAttribute('stroke-width', width);
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  p.setAttribute('opacity', opacity);
  g.appendChild(p);
}
// A loose loop drawn several times around a centre, like a quick crayon scribble.
// spikes > 0 makes it jagged instead of smooth.
function loopPath(rand, cx, cy, r, loops, wobble, spikes = 0) {
  const steps = 26 * loops, pts = [];
  const start = rand() * Math.PI * 2;
  for (let i = 0; i <= steps; i++) {
    const a = start + (i / 26) * Math.PI * 2;
    const k = i / steps; // 0 → 1 along the whole scribble
    let rr = r * (1 + (rand() - 0.5) * wobble) * (1 - 0.18 * k); // each loop a little tighter
    if (spikes) rr *= i % 2 ? 1 + spikes : 1 - spikes;
    const dx = Math.sin(k * Math.PI * 2) * r * 0.08, dy = Math.cos(k * Math.PI * 1.5) * r * 0.06; // hand drifts
    pts.push([cx + dx + Math.cos(a) * rr, cy + dy + Math.sin(a) * rr * 0.92]);
  }
  const f = (v) => v.toFixed(1);
  if (spikes) return 'M' + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L');
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += `Q${f(pts[i][0])} ${f(pts[i][1])} ${f(mx)} ${f(my)}`;
  }
  return d;
}
function drawHomeMarks() {
  const joy = document.querySelector('.m-joy g');
  const anger = document.querySelector('.m-anger g');
  const sad = document.querySelector('.m-sad g');
  if (!joy || !anger || !sad) return;
  const f = (v) => v.toFixed(1);

  // Joy: a bright loop with short rays bursting outwards
  let rand = seeded(7);
  addStroke(joy, loopPath(rand, 100, 100, 58, 4, 0.22), '#FFC93C', 4.5, 0.85);
  addStroke(joy, loopPath(rand, 100, 100, 42, 2, 0.14), '#FFE08A', 2.5, 0.55);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + rand() * 0.2, r1 = 72 + rand() * 6, r2 = r1 + 12 + rand() * 14;
    addStroke(joy, `M${f(100 + Math.cos(a) * r1)} ${f(100 + Math.sin(a) * r1)}L${f(100 + Math.cos(a) * r2)} ${f(100 + Math.sin(a) * r2)}`, '#FFC93C', 3.5, 0.7);
  }

  // Anger: a jagged, overworked scribble with a few hard slashes
  rand = seeded(21);
  addStroke(anger, loopPath(rand, 100, 100, 58, 2, 0.12, 0.13), '#FF4B33', 4.5, 0.9);
  addStroke(anger, loopPath(rand, 100, 100, 40, 2, 0.2, 0.18), '#FF8A3D', 2.5, 0.65);
  addStroke(anger, 'M34 50L76 74M156 38L120 70M164 152L128 128', '#FF4B33', 5, 0.75);

  // Sadness: a heavy loop that drips downwards
  rand = seeded(33);
  addStroke(sad, loopPath(rand, 100, 84, 56, 4, 0.18), '#4D86FF', 4.5, 0.85);
  addStroke(sad, loopPath(rand, 100, 84, 40, 2, 0.12), '#9CC0FF', 2.5, 0.55);
  for (let i = 0; i < 5; i++) {
    const x = 66 + i * 17 + (rand() - 0.5) * 6, y1 = 132 + rand() * 8, len = 22 + rand() * 46;
    addStroke(sad, `M${f(x)} ${f(y1)}q${f((rand() - 0.5) * 6)} ${f(len / 2)} 0 ${f(len)}`, '#4D86FF', 4 - i * 0.3, 0.75 - i * 0.06);
  }
}
drawHomeMarks();

// ---------- Home screen: grab, drag and throw the crayon marks ----------
// Mouse or finger: a mark follows the pointer while held, keeps its speed when
// let go, slows down with friction and bounces off the edges of the screen.
// Moving the pointer around also nudges all marks a little (parallax).
function makeMarksPlayful() {
  const items = [...document.querySelectorAll('#intro .mark')].map((el, i) => ({
    el, x: 0, y: 0, vx: 0, vy: 0, drag: null, depth: [18, 26, 14][i] || 20, px: 0, py: 0,
  }));
  if (!items.length) return;
  let aimX = 0, aimY = 0; // where the pointer is, from -0.5 to 0.5

  ui.intro.addEventListener('pointermove', (e) => {
    aimX = e.clientX / innerWidth - 0.5;
    aimY = e.clientY / innerHeight - 0.5;
  });

  for (const it of items) {
    it.el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      it.el.setPointerCapture(e.pointerId);
      it.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
      it.vx = it.vy = 0;
      it.el.classList.add('grabbed');
    });
    it.el.addEventListener('pointermove', (e) => {
      if (!it.drag || e.pointerId !== it.drag.id) return;
      const now = performance.now(), dt = Math.max(8, now - it.drag.t) / 1000;
      const dx = e.clientX - it.drag.x, dy = e.clientY - it.drag.y;
      it.x += dx;
      it.y += dy;
      it.vx = it.vx * 0.4 + (dx / dt) * 0.6; // remember the throw speed
      it.vy = it.vy * 0.4 + (dy / dt) * 0.6;
      it.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: now };
    });
    const release = (e) => {
      if (!it.drag || e.pointerId !== it.drag.id) return;
      if (performance.now() - it.drag.t > 80) it.vx = it.vy = 0; // held still: no throw
      it.drag = null;
      it.el.classList.remove('grabbed');
    };
    it.el.addEventListener('pointerup', release);
    it.el.addEventListener('pointercancel', release);
  }

  let last = performance.now();
  (function tick(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!ui.intro.classList.contains('hidden')) {
      for (const it of items) {
        if (!it.drag) {
          it.x += it.vx * dt;
          it.y += it.vy * dt;
          const friction = Math.exp(-dt * 2.4);
          it.vx *= friction;
          it.vy *= friction;
          // bounce off the screen edges, keeping at least 40% of the mark visible
          const r = it.el.getBoundingClientRect();
          const minX = -r.width * 0.4, maxX = innerWidth - r.width * 0.6;
          const minY = -r.height * 0.4, maxY = innerHeight - r.height * 0.6;
          if (r.left < minX) { it.x += minX - r.left; it.vx = Math.abs(it.vx) * 0.6; }
          if (r.left > maxX) { it.x -= r.left - maxX; it.vx = -Math.abs(it.vx) * 0.6; }
          if (r.top < minY) { it.y += minY - r.top; it.vy = Math.abs(it.vy) * 0.6; }
          if (r.top > maxY) { it.y -= r.top - maxY; it.vy = -Math.abs(it.vy) * 0.6; }
        }
        // gentle parallax: marks lean away from the pointer
        it.px += (-aimX * it.depth - it.px) * Math.min(1, dt * 4);
        it.py += (-aimY * it.depth - it.py) * Math.min(1, dt * 4);
        it.el.style.translate = `${(it.x + it.px).toFixed(1)}px ${(it.y + it.py).toFixed(1)}px`;
      }
    }
    requestAnimationFrame(tick);
  })(last);
}
makeMarksPlayful();
ui.endingTitle.textContent = TEXT.title;
ui.tagline.textContent = TEXT.tagline;
for (let i = 0; i < CAPTURE.maxOrbs; i++) ui.dots.appendChild(document.createElement('span'));

// Canvas resolution: sharp enough for the screen, but capped to a pixel budget
// so the effects stay smooth (especially on phones with very dense screens).
function resize() {
  const iw = innerWidth, ih = innerHeight;
  const budget = IS_MOBILE ? 0.85e6 : 1.6e6;
  const k = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(budget / (iw * ih)));
  W = canvas.width = Math.round(iw * k);
  H = canvas.height = Math.round(ih * k);
  recorder.resize(W, H);
  computeLayout();
  S.smooth = null; // face positions must be re-read in the new size
}
function computeLayout() {
  const vw = video.videoWidth || 1280, vh = video.videoHeight || 720;
  const s = Math.max(W / vw, H / vh);
  L = { ox: (W - vw * s) / 2, oy: (H - vh * s) / 2, dw: vw * s, dh: vh * s, vw, vh };
}
addEventListener('resize', resize);
addEventListener('orientationchange', () => setTimeout(resize, 250));
video.addEventListener('loadedmetadata', computeLayout);
video.addEventListener('resize', computeLayout); // phones swap width/height when rotated
resize();

// ---------- Loading the face tracker ----------

async function loadModel() {
  const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: true,
  });
  try {
    landmarker = await FaceLandmarker.createFromOptions(fileset, options('GPU'));
  } catch (e) {
    console.warn('GPU not available, using CPU', e);
    landmarker = await FaceLandmarker.createFromOptions(fileset, options('CPU'));
  }
}

function showNote(text, isError = false) {
  ui.note.textContent = text;
  ui.note.classList.toggle('error', isError);
}

// Apps like Instagram, TikTok or Messenger open links in their own browser,
// which usually can't use the camera.
const IN_APP_BROWSER = /Instagram|FBAN|FBAV|FB_IAB|Messenger|TikTok|musical_ly|Snapchat|Line\/|LinkedInApp|Twitter/i.test(navigator.userAgent);
const CAMERA_POSSIBLE = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext;

if (IN_APP_BROWSER) {
  showNote('This app\'s built-in browser can\'t open the camera. Tap ··· and choose "Open in browser" (Safari or Chrome).', true);
} else if (!CAMERA_POSSIBLE) {
  showNote('This browser can\'t open the camera. Try the latest Chrome, Safari, Edge or Firefox.', true);
}

loadModel()
  .then(() => {
    ui.start.disabled = false;
    ui.start.textContent = TEXT.start;
  })
  .catch((e) => {
    console.error(e);
    ui.start.textContent = 'Could not load';
    showNote('The mirror could not load. Check your internet connection and reload the page.', true);
  });

function cameraErrorMessage(e) {
  switch (e && e.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return IS_MOBILE
        ? 'Camera access was blocked. Allow the camera for this site in your browser settings, then reload.'
        : 'Camera access was blocked. Click the camera icon in the address bar to allow it, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera was found on this device.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera is busy. Close other apps or tabs using it, then try again.';
    default:
      return 'The camera could not start. Reload the page and try again.';
  }
}

async function openCamera() {
  if (video.srcObject) { ui.intro.classList.add('hidden'); return true; }
  if (!CAMERA_POSSIBLE) return false;
  ui.start.disabled = true;
  showNote('Opening the camera…');
  try {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch (e) {
      if (e.name !== 'OverconstrainedError') throw e;
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    }
    video.srcObject = stream;
    await video.play();
  } catch (e) {
    console.error(e);
    ui.start.disabled = false;
    showNote(cameraErrorMessage(e), true);
    return false;
  }
  computeLayout();
  ui.intro.classList.add('hidden');
  ui.corner.classList.remove('hidden');
  keepAwake();
  return true;
}

// Keep the phone screen from dimming while someone is looking into the mirror.
let wakeLock = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* not supported */ }
  if (wakeLock) wakeLock.addEventListener('release', () => { wakeLock = null; }, { once: true });
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.phase !== 'intro') keepAwake();
});

ui.start.addEventListener('click', async () => { if (await openCamera()) restart(); });
ui.restart.addEventListener('click', () => restart());
ui.again.addEventListener('click', () => restart());
ui.save.addEventListener('click', () => saveMemory());
ui.exit.addEventListener('click', () => exitToStart());

// Cancel / Exit: turn the camera off and go back to the start screen.
function exitToStart() {
  const stream = video.srcObject;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  particles.clear();
  S.orbs = [];
  S.pending = null;
  updateDots();
  setPhase('intro');
  setCaption('');
  setShake(0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ui.start.disabled = !landmarker;
  showNote(INTRO_NOTE);
  ui.intro.classList.remove('hidden');
}

// ---------- Face tracking ----------

// Turns MediaPipe's 478 face points into the few positions the effects need (in canvas pixels).
function readFace(lm) {
  const P = (i) => ({ x: L.ox + (1 - lm[i].x) * L.dw, y: L.oy + lm[i].y * L.dh }); // mirrored
  const eyeA = mid(P(33), P(133)), eyeB = mid(P(263), P(362));
  const [left, right] = eyeA.x < eyeB.x ? [eyeA, eyeB] : [eyeB, eyeA];
  const forehead = P(10), chin = P(152);
  const mouthL = P(61), mouthR = P(291);
  return {
    eyeA, eyeB,
    lidA: P(145), lidB: P(374),
    eyeW: dist(P(33), P(133)),
    mouth: mid(P(13), P(14)), mouthL, mouthR, mouthW: dist(mouthL, mouthR),
    nose: P(1), snout: mid(P(1), P(0)),
    crown: [forehead, P(109), P(338), P(67), P(297)],
    center: mid(forehead, chin),
    width: dist(P(234), P(454)),
    norm: Math.abs(lm[454].x - lm[234].x),   // face width as a share of the camera image = distance
    roll: Math.atan2(right.y - left.y, right.x - left.x), // head tilt
  };
}

function detect(ts) {
  if (!landmarker || video.readyState < 2 || video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  const res = landmarker.detectForVideo(video, ts);
  const lm = res.faceLandmarks && res.faceLandmarks[0];
  const bs = res.faceBlendshapes && res.faceBlendshapes[0];
  if (lm) {
    // Smooth the points a little so effects don't jitter
    if (!S.smooth || S.smooth.length !== lm.length) S.smooth = lm.map((p) => ({ x: p.x, y: p.y }));
    else for (let i = 0; i < lm.length; i++) {
      S.smooth[i].x += (lm[i].x - S.smooth[i].x) * 0.6;
      S.smooth[i].y += (lm[i].y - S.smooth[i].y) * 0.6;
    }
    S.face = readFace(S.smooth);
    S.blend = bs ? bs.categories : null;
    S.faceSeen = now;
    // Extra values next to MediaPipe's muscles: our face-shape measurements (g_…)
    // and the trained expression model's latest answer (m_…)
    expressions.update(video, S.smooth, L.vw, L.vh, now);
    S.geo = { ...faceGeometry(S.smooth, L.vw, L.vh), ...expressions.values };
    if (S.phase === 'mirror' && S.t > 1 && S.blend) reader.calibrate(S.blend, S.geo);
  } else {
    S.blend = null;
    if (now - S.faceSeen > 0.3) S.face = null;
  }
}

// ---------- Phases ----------

function setPhase(p) {
  S.phase = p;
  S.t = 0;
  ui.ending.classList.toggle('hidden', p !== 'ending');
  ui.corner.classList.toggle('hidden', p === 'ending' || p === 'intro');
  ui.cornerRight.classList.toggle('hidden', p === 'intro');
  ui.exitLabel.textContent = p === 'ending' ? 'Exit' : 'Cancel';
  ui.exit.setAttribute('aria-label', p === 'ending' ? 'Exit to the start screen' : 'Cancel and go back to the start');
  ui.dots.style.opacity = ['mirror', 'takeover', 'reveal'].includes(p) ? 1 : 0;
  if (p === 'mirror') setCaption(TEXT.mirror);
  if (p === 'takeover') setCaption(TEXT.takeover);
  if (p === 'reveal') { setCaption(TEXT.absorb); S.clipIdx = -1; }
  if (p === 'ending') setCaption('');
  if (p !== 'takeover') { setHint(''); setLabel(null); }
}

function restart() {
  S.orbs = [];
  S.pending = null;
  S.hold = { ...ZERO };
  S.peak = { ...ZERO };
  S.lastCapture = -9;
  S.blockedAt = -9;
  reader.reset();
  particles.clear();
  updateDots();
  setPhase('mirror');
}

function step(dt) {
  S.t += dt;
  const f = S.face;

  switch (S.phase) {
    case 'mirror': {
      renderLive(ZERO, 0.92, dt);
      recorder.push(canvas, dt);
      drawFlash(dt);
      if (S.t > TIMING.mirror) setPhase('takeover');
      break;
    }

    case 'takeover': {
      reader.update(S.blend, S.geo, dt);
      // Distance: closer to the mirror = stronger emotions
      const intensity = f ? clamp(mapRange(f.norm, 0.15, 0.42, 0.6, 1.4), 0.6, 1.4) : 1;
      const fx = {};
      let total = 0;
      for (const k of EMOTION_KEYS) {
        fx[k] = Math.min(1.3, reader.scores[k] * intensity);
        total += reader.scores[k];
        S.peak[k] = Math.max(S.peak[k], reader.scores[k]);
      }
      const grey = 0.92 * (1 - clamp(total * 1.6, 0, 1)); // calm = grey, feeling = colour

      renderLive(fx, grey, dt);
      recorder.push(canvas, dt);
      updateCapture(dt);
      drawOrbsAround(f, dt);
      drawFlash(dt);

      // Text
      if (S.t > 2.5) setCaption('');
      const dom = reader.dominant();
      setLabel(dom.value > 0.25 ? dom.key : null);
      if (!f) setHint(TEXT.hintNoFace);
      else if (f.norm < 0.17) setHint(TEXT.hintCloser);
      else if (now - S.blockedAt < 1.5) setHint(TEXT.hintAnother);
      else setHint('');

      // End: enough orbs, or time is up
      const full = S.orbs.length >= CAPTURE.maxOrbs && now - S.lastCapture > 0.8;
      if ((full || S.t > TIMING.takeoverMax) && !S.pending) {
        if (!S.orbs.length) { // she barely reacted: keep her strongest moment anyway
          const best = EMOTION_KEYS.reduce((a, b) => (S.peak[b] > S.peak[a] ? b : a));
          S.orbs.push(makeOrb(best, recorder, f, W, H, now, canvas));
        }
        setPhase('reveal');
      }
      break;
    }

    case 'reveal': {
      const n = S.orbs.length;
      const reps = n < 3 ? 2 : 1;
      if (S.t < TIMING.absorb) {
        // The orbs fly back into her face…
        renderLive(ZERO, 1, dt);
        const k = easeInOut(S.t / TIMING.absorb);
        const cx = f ? f.center.x : W / 2, cy = f ? f.center.y : H / 2;
        const R = orbRadius(f) * (1 - k);
        for (const o of S.orbs) drawOrb(ctx, o, o.x + (cx - o.x) * k, o.y + (cy - o.y) * k, R, now, 1 - k * 0.4);
      } else {
        // …and the reflection starts reacting on its own.
        const tt = S.t - TIMING.absorb;
        const ci = Math.floor(tt / TIMING.clip);
        if (ci >= n * reps) { setPhase('ending'); renderLive(ZERO, 1, dt); break; }
        const orb = S.orbs[ci % n];
        const local = (tt - ci * TIMING.clip) / TIMING.clip;
        if (ci !== S.clipIdx) {
          S.clipIdx = ci;
          S.flash = { color: EMOTIONS[orb.key].color, a: 0.6 };
          setCaption(TEXT.playback);
        }
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, W, H);
        drawPlayback(ctx, orb, local, W, H);
        emitEmotion(particles, orb.key, 1.1, orb.face, dt, W, H);
        particles.update(dt, orb.face ? orb.face.roll : 0);
        particles.draw(ctx);
      }
      setShake(0);
      drawFlash(dt);
      break;
    }

    case 'ending': {
      renderLive(ZERO, 1, dt);
      ctx.fillStyle = `rgba(5,5,7,${0.62 * Math.min(1, S.t / 0.8)})`;
      ctx.fillRect(0, 0, W, H);
      const R = Math.min(W, H) * 0.24 * easeOutBack(Math.min(1, S.t / 0.9));
      const cx = W / 2, cy = H * 0.5;
      const n = particles.count('glint', 40, dt);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const o = S.orbs[(Math.random() * S.orbs.length) | 0];
        const sp = 40 + Math.random() * 90;
        emitSparkle(particles, cx + Math.cos(a) * R * 1.06, cy + Math.sin(a) * R * 1.06,
          Math.cos(a) * sp, Math.sin(a) * sp, EMOTIONS[o.key].color, 2 + Math.random() * 3);
      }
      particles.update(dt, 0);
      particles.draw(ctx);
      drawCoreMemory(ctx, S.orbs, cx, cy, R, now);
      drawFlash(dt);
      break;
    }
  }
}

// ---------- Drawing ----------

// The live mirror with all emotion effects applied.
// fx = strength of each emotion (0 = off), grey = how black-and-white.
function renderLive(fx, grey, dt) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);

  drawMirroredVideo(ctx, video, L, W);
  const f = S.face;
  if (f) applyAmplifier(ctx, tmp, f, fx);           // Filter 3
  if (fx.sadness > 0.02) dripSmear(ctx, fx.sadness, !IS_MOBILE); // the blur is too heavy for phones
  grade(ctx, W, H, fx, grey);                        // Filter 1
  for (const k of EMOTION_KEYS) emitEmotion(particles, k, fx[k], f, dt, W, H);
  particles.update(dt, f ? f.roll : 0);
  particles.draw(ctx);
  setShake(fx.anger);
}

// Anger shakes the whole mirror (done with CSS so the tracking isn't affected).
function setShake(anger) {
  let t = '';
  if (anger > 0.05) {
    const amp = 16 * Math.pow(Math.min(anger, 1.3), 1.5);
    t = `translate(${((Math.random() - 0.5) * amp).toFixed(1)}px, ${((Math.random() - 0.5) * amp).toFixed(1)}px) scale(1.04)`;
  }
  if (t !== S.shake) { canvas.style.transform = t; S.shake = t; }
}

function drawFlash(dt) {
  if (S.flash.a <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = S.flash.a;
  ctx.fillStyle = S.flash.color;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
  S.flash.a -= dt * 2.2;
}

const orbRadius = (f) => clamp(f ? f.width * 0.16 : H * 0.06, H * 0.045, H * 0.1);

// Orbs float in a ring around her head; the ring tilts with her head.
function drawOrbsAround(f, dt) {
  const cx = f ? f.center.x : W / 2, cy = f ? f.center.y : H / 2;
  const rx = f ? f.width * 0.95 : W * 0.25, ry = f ? f.width * 1.15 : H * 0.32;
  const roll = f ? f.roll : 0;
  const R = orbRadius(f);
  const follow = 1 - Math.exp(-dt * 4);
  S.orbs.forEach((o, i) => {
    const a = -Math.PI / 2 + ((i + 0.5) * Math.PI * 2) / CAPTURE.maxOrbs + now * 0.25;
    const px = Math.cos(a) * rx, py = Math.sin(a) * ry;
    const tx = clamp(cx + px * Math.cos(roll) - py * Math.sin(roll), R * 1.4, W - R * 1.4); // stay on screen
    const ty = clamp(cy + px * Math.sin(roll) + py * Math.cos(roll), R * 1.4, H - R * 1.4);
    o.x += (tx - o.x) * follow;
    o.y += (ty - o.y) * follow;
    const pop = easeOutBack(Math.min(1, (now - o.born) / 0.45));
    drawOrb(ctx, o, o.x, o.y, R * pop, now);
  });
}

// A strong reaction held for a moment becomes a memory orb.
function updateCapture(dt) {
  if (S.pending) {
    S.pending.t -= dt;
    if (S.pending.t <= 0) {
      const o = makeOrb(S.pending.key, recorder, S.face || S.pending.face, W, H, now, canvas);
      S.orbs.push(o);
      S.flash = { color: EMOTIONS[o.key].color, a: 0.45 };
      S.pending = null;
      S.lastCapture = now;
      updateDots();
    }
    return;
  }
  if (S.orbs.length >= CAPTURE.maxOrbs) return;
  const cooling = now - S.lastCapture < CAPTURE.cooldown;
  for (const k of EMOTION_KEYS) {
    S.hold[k] = reader.scores[k] > CAPTURE.threshold ? S.hold[k] + dt : 0;
    if (cooling || S.hold[k] < CAPTURE.hold) continue;
    if (S.orbs.filter((o) => o.key === k).length >= CAPTURE.perEmotion) { S.blockedAt = now; continue; }
    S.pending = { key: k, t: CAPTURE.delay, face: S.face };
    S.hold = { ...ZERO };
    break;
  }
}

// ---------- Text layer ----------

function setCaption(text) {
  const el = ui.caption;
  if (el._target === text) return;
  el._target = text;
  clearTimeout(el._timer);
  el.classList.add('out');
  el._timer = setTimeout(() => {
    el.textContent = text;
    if (text) el.classList.remove('out');
  }, el.textContent ? 250 : 0);
}

function setHint(text) {
  if (ui.hint.textContent !== text) ui.hint.textContent = text;
}

function setLabel(key) {
  if (ui.label._key === key) return;
  ui.label._key = key;
  if (!key) { ui.label.style.opacity = 0; return; }
  ui.label.textContent = EMOTIONS[key].label;
  ui.label.style.color = EMOTIONS[key].color;
  ui.label.style.opacity = 1;
}

function updateDots() {
  [...ui.dots.children].forEach((d, i) => {
    const o = S.orbs[i];
    d.className = o ? 'on' : '';
    d.style.color = o ? EMOTIONS[o.key].color : '';
  });
}

// ---------- Debug panel (press D) ----------

function drawDebug() {
  if (ui.debug.classList.contains('hidden')) return;
  const bar = (v) => '█'.repeat(Math.round(clamp(v, 0, 1) * 20)).padEnd(20, '·');
  const lines = [`phase ${S.phase}  ${S.t.toFixed(1)}s   orbs ${S.orbs.length}   ${fps.toFixed(0)} fps`, ''];
  for (const k of EMOTION_KEYS) {
    lines.push(`${EMOTIONS[k].label.padEnd(8)} ${bar(reader.scores[k])} ${reader.scores[k].toFixed(2)}${reader.scores[k] > CAPTURE.threshold ? '  ●' : '   '}  ${reader.templates[k] ? 'learned' : 'recipe'}`);
  }
  lines.push('', `capture at ${CAPTURE.threshold}`, '');
  const f = S.face;
  lines.push(f ? `distance ${f.norm.toFixed(2)}   tilt ${((f.roll * 180) / Math.PI).toFixed(0)}°` : 'no face');
  const r = expressions.raw;
  lines.push(r
    ? `model    happy ${r.happy.toFixed(2)}  sad ${r.sad.toFixed(2)}  angry ${r.angry.toFixed(2)}  neutral ${r.neutral.toFixed(2)}`
    : `model    ${expressions.ready ? 'waiting for a face' : 'not loaded'}`);
  for (const k of EMOTION_KEYS) {
    lines.push('', `${EMOTIONS[k].label}  (+ for, − against)`);
    const rows = [...Object.keys(RECIPES[k]).map((n) => ['+', n]), ...Object.keys(AGAINST[k]).map((n) => ['−', n])];
    for (const [sign, name] of rows) {
      const v = reader.shapes[name] || 0, b = reader.baseline[name] || 0;
      lines.push(`${sign} ${name.padEnd(18)} ${v.toFixed(2)}  (neutral ${b.toFixed(2)})`);
    }
  }
  ui.debug.textContent = lines.join('\n');
}

// ---------- Saving / sharing the core memory ----------

// Builds a picture of the mirror with the title and tagline on it, then opens the
// phone's share sheet (save to photos, send on WhatsApp…) or downloads it on a computer.
async function saveMemory() {
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const o = out.getContext('2d');
  o.drawImage(canvas, 0, 0);
  const unit = Math.min(W, H);
  o.textAlign = 'center';
  o.textBaseline = 'top';
  const titleSize = Math.round(unit * 0.09);
  o.font = `${titleSize}px "Luckiest Guy", Outfit, system-ui, sans-serif`;
  const tw = o.measureText(TEXT.title).width;
  const grad = o.createLinearGradient(W / 2 - tw / 2, 0, W / 2 + tw / 2, 0);
  grad.addColorStop(0, EMOTIONS.joy.color);
  grad.addColorStop(0.5, EMOTIONS.anger.color);
  grad.addColorStop(1, EMOTIONS.sadness.color);
  o.fillStyle = grad;
  o.fillText(TEXT.title, W / 2, H * 0.06);
  o.font = `${Math.round(unit * 0.04)}px "Luckiest Guy", Outfit, system-ui, sans-serif`;
  o.fillStyle = '#f4f1ea';
  o.textBaseline = 'bottom';
  o.fillText(TEXT.tagline, W / 2, H * 0.93);
  if (!/^(localhost|127\.|$)/.test(location.hostname)) {
    o.font = `${Math.round(unit * 0.022)}px "Luckiest Guy", Outfit, system-ui, sans-serif`;
    o.fillStyle = 'rgba(244,241,234,0.55)';
    o.fillText(location.hostname, W / 2, H * 0.975);
  }

  const blob = await new Promise((r) => out.toBlob(r, 'image/png'));
  if (!blob) return;
  const file = new File([blob], 'why-so-extra-memory.png', { type: 'image/png' });
  if (IS_MOBILE && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: TEXT.title }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ---------- Keyboard shortcuts (computer) ----------

addEventListener('keydown', (e) => {
  if (e.code === 'Space' && S.phase !== 'intro') { e.preventDefault(); restart(); }
  if (e.code === 'Escape' && S.phase !== 'intro') exitToStart();
  if (e.code === 'KeyD') ui.debug.classList.toggle('hidden');
  if (e.code === 'KeyS' && S.phase !== 'intro') saveMemory();
});

// Open the page with ?debug to show live detection values (and reach internals from the console).
if (DEBUG) {
  ui.debug.classList.remove('hidden');
  window.whySoExtra = { S, reader, TIMING, CAPTURE };
}

// ---------- Main loop ----------

let debugTick = 0;
function frame(ts) {
  const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
  lastTs = ts;
  now += dt;
  if (dt > 0) fps += (1 / dt - fps) * 0.05;
  if (S.phase !== 'intro') {
    detect(ts);
    step(dt);
  }
  if ((debugTick += dt) > 0.1) { debugTick = 0; drawDebug(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
