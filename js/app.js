// ─────────────────────────────────────────────────────────────
//  WHY SO EXTRA — The Other Me
//  Main file: camera, face tracking, the 4 phases of the experience.
// ─────────────────────────────────────────────────────────────
//
//  1. MIRROR    (4 s)    the calm self: a quiet, neutral reflection. We learn her neutral face.
//  2. TAKEOVER           every reaction overflows the reflection (js/effects.js) and a
//                        strong one becomes a memory fragment (js/memory.js), until 6.
//  3. REVEAL    (~5–8 s) she is asked to stay still… and the reflection keeps reacting
//                        without her, replaying her own reactions through the same effects.
//  4. ENDING             all memories become one layered portrait, the core memory (js/core.js).
//
//  Interactions: facial expression (which emotion), distance to the camera
//  (how strong it is), head position and tilt (effects and memories follow her head).

import { FaceLandmarker, FilesetResolver } from '../vendor/mediapipe/vision_bundle.js';
import { EMOTIONS, EMOTION_KEYS, RECIPES, AGAINST, EmotionReader, faceGeometry } from './emotions.js?v=20';
import { ExpressionModel } from './expressions.js?v=20';
import { Scene, drawMirroredVideo } from './effects.js?v=20';
import { FrameRecorder, makeOrb, drawOrb, clipAt } from './memory.js?v=20';
import { createCoreMemory, exportMemory } from './core.js?v=20';
import { initHome } from './home.js?v=20';
import { PALETTE, intensityTone } from './palette.js?v=20';
import { Sound } from './sound.js?v=20';

// Everything is stored with the site (vendor/), so the mirror also works offline and inside the app.
const WASM_URL = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const MODEL_URL = new URL('../vendor/mediapipe/face_landmarker.task', import.meta.url).href;

// ---------- Things to fine-tune ----------

const TEXT = {
  title: 'WHY SO EXTRA',
  tagline: "You don't feel things quietly.",
  statement: 'My emotions are not something I do. They are who I am.',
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
  mirror: 4,         // seconds of the calm, neutral mirror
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

// Phones and tablets get a lighter version (fewer pixels, simpler effects) to stay smooth.
const IS_MOBILE = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const DEBUG = new URLSearchParams(location.search).has('debug');

const $ = (id) => document.getElementById(id);
const video = $('cam');
const canvas = $('stage');
const ctx = canvas.getContext('2d');
const scene = new Scene(canvas, { mobile: IS_MOBILE });
const BASE_QUALITY = scene.q;

const ui = {
  caption: $('caption'), label: $('emotion-label'), dots: $('orb-dots'), hint: $('hint'),
  ending: $('ending'), endingTitle: $('ending-title'), tagline: $('ending-tagline'), statement: $('ending-statement'),
  intro: $('intro'), introTitle: $('intro-title'), start: $('start'), note: $('intro-note'),
  debug: $('debug'), corner: $('corner'), restart: $('btn-restart'),
  cornerRight: $('corner-right'), exit: $('btn-exit'), exitLabel: $('btn-exit-label'),
  again: $('btn-again'), save: $('btn-save'), sound: $('btn-sound'),
};
const INTRO_NOTE = ui.note.textContent;

const reader = new EmotionReader();
const expressions = new ExpressionModel(IS_MOBILE ? 0.15 : 0.08);
expressions.load().catch((e) => console.warn('Expression model unavailable, using face measurements only', e));
const recorder = new FrameRecorder(1.2, 10, IS_MOBILE ? 480 : 560);
let landmarker = null;

let W = 0, H = 0;
let L = { ox: 0, oy: 0, dw: 1, dh: 1, vw: 1, vh: 1 }; // where the video sits on the canvas
let now = 0, lastTs = performance.now(), lastVideoTime = -1, fps = 60;

const S = {
  phase: 'intro', t: 0,
  face: null, blend: null, smooth: null, faceSeen: -9,
  orbs: [], pending: null, hold: { ...ZERO }, lastCapture: -9, blockedAt: -9, peak: { ...ZERO },
  flash: { color: '#ffffff', a: 0 }, clipIdx: -1,
  portrait: null, portraitAt: 0,
};

// ---------- Home screen ----------
// Three ink gestures you can drag, throw and tap (js/home.js), and a title sized to overflow.
const sound = new Sound();
initHome(ui.intro, $('gestures'), {
  brush: (speed, kind) => sound.brush(speed, kind),
  multiply: (kind) => sound.multiply(kind),
});

// ---------- Sound ----------
// Starts with the first tap or key press (browsers require it). The button mutes everything.
const wakeSound = () => sound.start();
addEventListener('pointerdown', wakeSound, true);
addEventListener('keydown', wakeSound, true);
function showSound() {
  ui.sound.setAttribute('aria-pressed', String(sound.muted));
  const label = sound.muted ? 'Turn sound on' : 'Mute sound';
  ui.sound.setAttribute('aria-label', label);
  ui.sound.title = label + ' (M)';
}
ui.sound.addEventListener('click', () => { sound.toggle(); showSound(); });
showSound();
function fitTitle() {
  const h1 = ui.introTitle, main = h1.querySelector('.main');
  if (!main) return;
  h1.style.setProperty('--extra-size', '100px');
  const perPx = main.getBoundingClientRect().width / 100 || 3.6;
  const tall = innerHeight > innerWidth;
  // EXTRA is as big as the screen allows, but the whole word and its coloured echoes stay
  // inside equal side margins. What the animated echoes add beyond the word's box
  // (measured over their whole animation, in px per px of font size):
  //   left:  almost nothing (the E's side bearing absorbs anger's skew)
  //   right: the joy echo swelling outward, ~3.7% of the word's width at its widest
  const margin = Math.max(16, innerWidth * (tall ? 0.05 : 0.045));
  const avail = h1.clientWidth - 2 * margin;
  const left = 0.012, right = 0.037 * perPx;
  let size = avail / (perPx + left + right + 0.01 * perPx); // + 1% safety
  size = Math.min(size, innerHeight * (tall ? 0.3 : 0.42));
  const titleLeft = margin + left * size;
  h1.style.setProperty('--title-left', `${titleLeft.toFixed(1)}px`);
  ui.intro.style.setProperty('--title-left', `${titleLeft.toFixed(1)}px`);
  h1.style.setProperty('--extra-size', `${size.toFixed(1)}px`);
  h1.style.setProperty('--why-size', `${(size * (tall ? 0.5 : 0.36)).toFixed(1)}px`);
  ui.intro.style.setProperty('--why-size', `${(size * (tall ? 0.5 : 0.36)).toFixed(1)}px`);
  ui.intro.style.setProperty('--extra-size', `${size.toFixed(1)}px`);
}
fitTitle();
document.fonts.ready.then(fitTitle);
addEventListener('resize', fitTitle);

ui.tagline.textContent = TEXT.tagline;
ui.statement.textContent = TEXT.statement;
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
  scene.resize(W, H);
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
  scene.clearInk();
  S.orbs = [];
  S.pending = null;
  S.portrait = null;
  updateDots();
  setPhase('intro');
  setCaption('');
  ctx.fillStyle = PALETTE.neutral[0];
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
  ui.exit.classList.toggle('hidden', p === 'intro');
  sound.setMode(p);
  ui.exitLabel.textContent = p === 'ending' ? 'Exit' : 'Cancel';
  ui.exit.setAttribute('aria-label', p === 'ending' ? 'Exit to the start screen' : 'Cancel and go back to the start');
  ui.dots.style.opacity = ['mirror', 'takeover', 'reveal'].includes(p) ? 1 : 0;
  if (p === 'mirror') setCaption(TEXT.mirror);
  if (p === 'takeover') setCaption(TEXT.takeover);
  if (p === 'reveal') { setCaption(TEXT.absorb); S.clipIdx = -1; sound.absorb(TIMING.absorb); }
  ui.caption.classList.remove('uncanny');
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
  scene.clearInk();
  S.portrait = null;
  updateDots();
  setPhase('mirror');
}

function step(dt) {
  S.t += dt;
  const f = S.face;

  switch (S.phase) {
    case 'mirror': {
      renderLive(ZERO, dt);
      recorder.push(liveSource, { face: S.face, fx: ZERO }, dt);
      drawFlash(dt);
      if (S.t > TIMING.mirror) setPhase('takeover');
      break;
    }

    case 'takeover': {
      reader.update(S.blend, S.geo, dt);
      // Distance: closer to the mirror = stronger emotions
      const intensity = f ? clamp(mapRange(f.norm, 0.15, 0.42, 0.6, 1.4), 0.6, 1.4) : 1;
      const fx = {};
      for (const k of EMOTION_KEYS) {
        fx[k] = Math.min(1.3, reader.scores[k] * intensity);
        S.peak[k] = Math.max(S.peak[k], reader.scores[k]);
      }

      renderLive(fx, dt);
      sound.setLevels(fx);
      recorder.push(liveSource, { face: S.face, fx }, dt);
      updateCapture(dt);
      drawOrbsAround(f, dt);
      drawFlash(dt);

      // Text
      if (S.t > 2.5) setCaption('');
      const dom = reader.dominant();
      setLabel(dom.value > 0.25 ? dom.key : null, fx[dom.key] || 0);
      if (!f) setHint(TEXT.hintNoFace);
      else if (f.norm < 0.17) setHint(TEXT.hintCloser);
      else if (now - S.blockedAt < 1.5) setHint(TEXT.hintAnother);
      else setHint('');

      // End: enough orbs, or time is up
      const full = S.orbs.length >= CAPTURE.maxOrbs && now - S.lastCapture > 0.8;
      if ((full || S.t > TIMING.takeoverMax) && !S.pending) {
        if (!S.orbs.length) { // she barely reacted: keep her strongest moment anyway
          const best = EMOTION_KEYS.reduce((a, b) => (S.peak[b] > S.peak[a] ? b : a));
          S.orbs.push(makeOrb(best, recorder, f, W, H, now));
        }
        setPhase('reveal');
      }
      break;
    }

    case 'reveal': {
      const n = S.orbs.length;
      const reps = n < 3 ? 2 : 1;
      if (S.t < TIMING.absorb) {
        // The memories fly back into her face…
        renderLive(ZERO, dt);
        sound.setLevels(null);
        const k = easeInOut(S.t / TIMING.absorb);
        const cx = f ? f.center.x : W / 2, cy = f ? f.center.y : H / 2;
        const R = orbRadius(f) * (1 - k * 0.85);
        for (const o of S.orbs) drawOrb(ctx, o, o.x + (cx - o.x) * k, o.y + (cy - o.y) * k, R, now, 1 - k * 0.7);
      } else {
        // …and the reflection starts reacting on its own, through the same emotional rendering.
        const tt = S.t - TIMING.absorb;
        const ci = Math.floor(tt / TIMING.clip);
        if (ci >= n * reps) {
          S.portrait = createCoreMemory(S.orbs, IS_MOBILE ? 720 : 960);
          S.portraitAt = now;
          setPhase('ending');
          sound.ending(S.orbs);
          renderEnding(dt);
          break;
        }
        const orb = S.orbs[ci % n];
        const local = (tt - ci * TIMING.clip) / TIMING.clip;
        if (ci !== S.clipIdx) {
          S.clipIdx = ci;
          S.flash = { color: intensityTone(orb.key, 0.9), a: 0.22 };
          setCaption(TEXT.playback);
          ui.caption.classList.add('uncanny');
        }
        const { frame, meta } = clipAt(orb, local);
        // the recorded reaction, shown at least as strongly as it was felt
        const fx = { ...ZERO, ...(meta && meta.fx) };
        fx[orb.key] = Math.max(fx[orb.key], 0.85 * Math.min(1.2, orb.strength + 0.25));
        sound.setLevels(fx);
        scene.render((g) => g.drawImage(frame, 0, 0, W, H), (meta && meta.face) || orb.face, fx, dt, {
          // the real, still face shows through faintly: it is reacting without her
          afterMirror: (c) => {
            c.save();
            c.globalAlpha = 0.13;
            c.globalCompositeOperation = 'luminosity';
            drawMirroredVideo(c, video, L, W);
            c.restore();
          },
        });
      }
      drawFlash(dt);
      break;
    }

    case 'ending': {
      renderEnding(dt);
      drawFlash(dt);
      break;
    }
  }
}

// ---------- Drawing ----------

// The live mirror. fx = strength of each emotion (0 = calm).
const liveSource = (g) => drawMirroredVideo(g, video, L, W);
function renderLive(fx, dt) {
  scene.render(liveSource, S.face, fx, dt);
}

// Where the core memory sits on screen: left on wide screens, centred on tall ones.
function portraitRect() {
  const p = S.portrait, ar = p ? p.height / p.width : 1.25;
  if (W > H * 1.05 && W > 700) {
    const h = H * 0.84, w = h / ar;
    return { x: Math.max(W * 0.04, W * 0.3 - w / 2), y: H * 0.08, w, h };
  }
  const h = Math.min(H * 0.5, (W * 0.88) * ar), w = h / ar;
  return { x: (W - w) / 2, y: H * 0.2, w, h };
}

// The ending: the calm room, and the portrait appearing in it, slowly breathing.
function renderEnding(dt) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(scene.bg, 0, 0);
  ctx.drawImage(scene.ink, 0, 0, W, H);
  if (!S.portrait) return;
  const r = portraitRect();
  const k = easeInOut(Math.min(1, (now - S.portraitAt) / 1.4));
  const breathe = 1 + 0.008 * Math.sin(now * 0.8);
  const sc = (0.94 + 0.06 * k) * breathe;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  ctx.globalAlpha = k;
  ctx.drawImage(S.portrait, cx - (r.w * sc) / 2, cy - (r.h * sc) / 2, r.w * sc, r.h * sc);
  // one exposure keeps drifting: the portrait is still reacting
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = 0.1 * k;
  const d = 1.03 + 0.015 * Math.sin(now * 0.55);
  ctx.drawImage(S.portrait, cx - (r.w * sc * d) / 2, cy - (r.h * sc * d) / 2 - r.h * 0.012, r.w * sc * d, r.h * sc * d);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}

// A soft bloom of colour when a memory is made (never a bright flash).
function drawFlash(dt) {
  if (S.flash.a <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'soft-light';
  ctx.globalAlpha = Math.min(0.3, S.flash.a);
  ctx.fillStyle = S.flash.color;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
  S.flash.a -= dt * 0.9;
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
      const o = makeOrb(S.pending.key, recorder, S.face || S.pending.face, W, H, now);
      S.orbs.push(o);
      S.flash = { color: intensityTone(o.key, 0.9), a: 0.3 };
      sound.stamp(o.key, 0.7 + 0.3 * Math.min(1, o.strength));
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

// The emotion's name takes the emotion's shape: joy stretches wide, anger is
// compressed and heavy, sadness is thin, spaced out and sinking.
const LABEL_SHAPE = {
  joy:     (v) => ({ wd: 100 + 50 * v, wg: 500 + 400 * v, ls: 0.05 + 0.35 * v, dy: -6 * v, sk: 0 }),
  anger:   (v) => ({ wd: 90 - 40 * v, wg: 650 + 250 * v, ls: 0.06 - 0.1 * v, dy: 0, sk: -10 * v }),
  sadness: (v) => ({ wd: 85 - 20 * v, wg: 420 - 250 * v, ls: 0.25 + 0.45 * v, dy: 14 * v, sk: 0 }),
};
function setLabel(key, value = 0) {
  if (!key) {
    if (ui.label._key !== null) { ui.label._key = null; ui.label.style.opacity = 0; }
    return;
  }
  const v = Math.round(clamp(value, 0, 1) * 20) / 20;
  if (ui.label._key === key && ui.label._v === v) return;
  if (ui.label._key !== key) ui.label.textContent = EMOTIONS[key].label;
  ui.label._key = key;
  ui.label._v = v;
  const sh = LABEL_SHAPE[key](v);
  const st = ui.label.style;
  st.setProperty('--wd', `${sh.wd}%`);
  st.setProperty('--wg', sh.wg);
  st.setProperty('--ls', `${sh.ls}em`);
  st.setProperty('--dy', `${sh.dy}px`);
  st.setProperty('--sk', `${sh.sk}deg`);
  st.color = intensityTone(key, v);
  st.opacity = 0.35 + 0.65 * v;
}

function updateDots() {
  [...ui.dots.children].forEach((d, i) => {
    const o = S.orbs[i];
    d.className = o ? 'on' : '';
    d.style.color = o ? intensityTone(o.key, 0.85) : '';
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
  lines.push(`detail ${scene.q.toFixed(2)}`);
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

// Builds a 4:5 print of the core memory with the title and the ending words, then
// opens the phone's share sheet (save to photos, send on WhatsApp…) or downloads it.
async function saveMemory() {
  let portrait = S.portrait;
  if (!portrait && S.orbs.length) portrait = createCoreMemory(S.orbs, IS_MOBILE ? 720 : 960);
  if (!portrait) portrait = canvas;
  const out = await exportMemory(portrait, {
    title: TEXT.title, tagline: TEXT.tagline, statement: TEXT.statement,
    host: /^(localhost|127\.|$)/.test(location.hostname) ? '' : location.hostname,
  });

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
  if (e.code === 'KeyM' && !e.repeat) { sound.toggle(); showSound(); }
  if (e.code === 'KeyD') ui.debug.classList.toggle('hidden');
  if (e.code === 'KeyS' && S.phase !== 'intro') saveMemory();
});

// Open the page with ?debug to show live detection values (and reach internals from the console).
if (DEBUG) {
  ui.debug.classList.remove('hidden');
  window.whySoExtra = { S, reader, TIMING, CAPTURE, scene, sound };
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
    adaptQuality(dt);
  }
  sound.update(dt);
  if ((debugTick += dt) > 0.1) { debugTick = 0; drawDebug(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// If the device struggles, the effects get simpler (fewer echoes, fragments and marks)
// so the face tracking stays smooth. If it copes, detail comes back.
let slowFor = 0, fastFor = 0;
function adaptQuality(dt) {
  if (fps < 38) { slowFor += dt; fastFor = 0; } else if (fps > 54) { fastFor += dt; slowFor = 0; } else { slowFor = fastFor = 0; }
  if (slowFor > 2 && scene.q > 0.4) { scene.q = Math.max(0.4, scene.q - 0.15); slowFor = 0; }
  if (fastFor > 5 && scene.q < BASE_QUALITY) { scene.q = Math.min(BASE_QUALITY, scene.q + 0.1); fastFor = 0; }
}
