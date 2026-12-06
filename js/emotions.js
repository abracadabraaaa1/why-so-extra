// ─────────────────────────────────────────────────────────────
//  EMOTIONS — turning her face into Joy / Sadness / Anger
// ─────────────────────────────────────────────────────────────
//
//  Every frame we read three kinds of numbers from her face:
//
//  • Expression model (js/expressions.js): a neural network trained on thousands of
//    real faces says how happy / sad / angry she looks (m_happy, m_sad, m_angry…).
//  • Muscle values: MediaPipe gives 52 "blendshapes", from 0 to 1, for how much
//    each face muscle moves (mouthSmileLeft, browDownRight, mouthFrownLeft…).
//  • Face shape (faceGeometry below): our own measurements from the 478 face
//    points, such as how far the mouth corners drop, how high the eyebrows sit and how
//    close together they are. These catch small frowns and pouts the muscle
//    values miss, and keep working when glasses make the eyebrow muscles unreliable.
//
//  Two ways to turn those numbers into an emotion:
//  1. RECIPES: a fixed weighted mix, works for anyone from the first second.
//  2. LEARNED FACES: while she uses the mirror, every moment where the recipe AND the
//     trained model are both clearly sure becomes an example of *her* face for that
//     emotion (silently, no extra screens). Later, subtler versions of her own
//     expressions match those examples. Saved in this browser, so it improves each visit.
//
//  To tune: press D during the experience to see every value live.

export const EMOTIONS = {
  // color = the emotion's strongest readable tone (full ranges: js/palette.js)
  joy:     { label: 'JOY',     color: '#EBA069' },
  sadness: { label: 'SADNESS', color: '#8589AD' },
  anger:   { label: 'ANGER',   color: '#EF6270' },
};
export const EMOTION_KEYS = Object.keys(EMOTIONS);

// Which values make each emotion, and how much each one counts.
//   m_…  = the trained expression model (js/expressions.js): the most reliable signal
//   g_…  = our face-shape measurements
//   rest = MediaPipe muscles
// Built from the Facial Action Coding System (FACS), the standard used by psychologists:
//   Sadness = inner brows up (AU1) + brows together (AU4) + mouth corners down (AU15) + chin up (AU17)
//   Anger   = brows down & together (AU4) + glare (AU5/7) + lips pressed (AU23/24)
// Both share "brows together", which is why it is NOT used to tell them apart.
// Eye-squint/eye-wide are left out on purpose: glasses make them flicker.
export const RECIPES = {
  joy: { mouthSmileLeft: 0.5, mouthSmileRight: 0.5 },
  sadness: {
    m_sad: 0.3,  // the model often misses quieter sad faces, so the face shape counts more
    g_mouthCornerDown: 0.35, mouthFrownLeft: 0.05, mouthFrownRight: 0.05,    // AU15 corners down
    browInnerUp: 0.1,                                                        // AU1 inner brows up
    mouthShrugLower: 0.05, mouthRollLower: 0.05, mouthPucker: 0.05,          // AU17 pout
  },
  anger: {
    m_angry: 0.4,
    g_browLower: 0.1, browDownLeft: 0.15, browDownRight: 0.15,               // AU4 brows down
    mouthPressLeft: 0.05, mouthPressRight: 0.05,                             // AU23/24 lips pressed
  },
};

// Signs that it is NOT this emotion (subtracted). This is what stops sad and angry
// being confused: raised inner brows and dropping mouth corners mean sad, not angry.
export const AGAINST = {
  joy: { m_fearful: 0.4, m_sad: 0.3, m_angry: 0.3 }, // a scared grimace stretches the mouth like a smile
  sadness: { m_happy: 0.3, m_angry: 0.3, mouthSmileLeft: 0.2, mouthSmileRight: 0.2 },
  anger: { m_happy: 0.3, m_sad: 0.3, browInnerUp: 0.3, g_mouthCornerDown: 0.1 },
};

// Multiplier so a clear (not exaggerated) expression reaches about 1.0.
// Raise a value if an emotion is hard to trigger, lower it if it triggers by accident.
export const GAIN = { joy: 1.7, sadness: 2.6, anger: 2.6 };

// Values under this are treated as "no emotion" (removes jitter on a neutral face).
const DEAD_ZONE = 0.12;

// How fast the emotion appears / fades (seconds). Fast attack = she reacts instantly.
const ATTACK = 0.07;
const RELEASE = 0.3;

// Values ignored when comparing to learned faces: blinking and eye direction are just noise,
// and eye squint / wide flicker with glasses (reflections on the lenses).
const IGNORED = /^(_neutral|eyeBlink|eyeLook|eyeSquint|eyeWide)/;
const STORE_KEY = 'whysoextra.faces.v4'; // new name: forgets faces learned before the anger fix

// When the brows are pushed down, what looks "sad" is really anger: move it over.
// browVote > 0 means brows down (anger), < 0 means inner brows up (sadness).
function sortAngerFromSadness(s, browVote) {
  const k = Math.max(0, Math.min(1, (browVote - 0.08) / 0.15)); // 0 = no angry brows, 1 = clearly angry
  if (k <= 0) return;
  const moved = s.sadness * k;
  s.sadness -= moved;
  s.anger = Math.max(s.anger, moved);
}

// Silent learning: when to keep a moment as an example of her face.
const MODEL_KEY = { joy: 'm_happy', sadness: 'm_sad', anger: 'm_angry' };
const LEARN = {
  recipe: 0.7,   // the rules must be this sure…
  model: 0.6,    // …and the trained model must agree this much…
  others: 0.25,  // …while no other emotion shows above this
  samples: 24,   // frames collected before the example is (re)built
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const zeros = () => Object.fromEntries(EMOTION_KEYS.map((k) => [k, 0]));
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function loadTemplates() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
}

// ---------- Face-shape measurements ----------

// lm = MediaPipe face points (0..1), vw/vh = camera size in pixels.
// Everything is measured in a frame that follows her head (so tilting doesn't count)
// and divided by the distance between her eyes (so distance to the camera doesn't count).
// Each value is scaled so a clear expression changes it by roughly 0.3–0.6.
export function faceGeometry(lm, vw, vh) {
  const P = (i) => ({ x: lm[i].x * vw, y: lm[i].y * vh });
  const eyeR = mid(P(33), P(133)), eyeL = mid(P(263), P(362));
  const D = Math.hypot(eyeL.x - eyeR.x, eyeL.y - eyeR.y) || 1;
  const ax = (eyeL.x - eyeR.x) / D, ay = (eyeL.y - eyeR.y) / D; // along the eyes
  const X = (i) => { const p = P(i); return (p.x * ax + p.y * ay) / D; };
  const Y = (i) => { const p = P(i); return (-p.x * ay + p.y * ax) / D; }; // down the face

  return {
    // + when the mouth corners sit lower than the middle of the lips (frown)
    g_mouthCornerDown: ((Y(61) + Y(291)) / 2 - (Y(13) + Y(14)) / 2) * 10,
    // + when the inner ends of the eyebrows rise above the inner eye corners (sad brows)
    g_browInnerRaise: ((Y(133) - Y(55)) + (Y(362) - Y(285))) / 2 * 6,
    // + when the middle of the eyebrows comes down towards the eyelids (angry brows)
    g_browLower: -((Y(159) - Y(105)) + (Y(386) - Y(334))) / 2 * 6,
    // + when the eyebrows pull together
    g_browSqueeze: -Math.abs(X(285) - X(55)) * 8,
    // + when the lower lip pushes up towards the nose (pout)
    g_chinUp: -(Y(152) - Y(17)) * 6,
  };
}

// ---------- Reader ----------

export class EmotionReader {
  constructor() {
    this.templates = loadTemplates(); // her learned faces: { joy: {value: change, …}, … }
    this.learning = {};               // frames being collected right now
    this.reset();
  }

  reset() {
    this.baseline = {};    // her neutral face, measured during the mirror phase
    this.samples = 0;
    this.scores = zeros(); // smoothed 0..1 per emotion (what the effects use)
    this.targets = zeros();
    this.shapes = {};      // last raw values (for the debug panel)
  }

  // categories = MediaPipe muscles; extra = face-shape (g_) + expression-model (m_) values
  static toMap(categories, extra) {
    const m = {};
    for (const c of categories) m[c.categoryName] = c.score;
    return Object.assign(m, extra);
  }

  // Silent learning, called every frame during the takeover.
  // m = all values this frame, recipe = what the rules alone say (0..1).
  // A frame counts only when the rules and the trained model clearly agree on one
  // emotion, so a wrong guess can't teach the mirror the wrong face.
  autoLearn(m, recipe) {
    if (!this.samples) return; // her relaxed face isn't known yet
    for (const key of EMOTION_KEYS) {
      if (m[MODEL_KEY[key]] === undefined) return; // trained model not loaded: don't learn
      if (recipe[key] < LEARN.recipe || m[MODEL_KEY[key]] < LEARN.model) continue;
      if (EMOTION_KEYS.some((k) => k !== key && recipe[k] > LEARN.others)) continue;
      const acc = (this.learning[key] ||= { sum: {}, n: 0 });
      for (const name in m) {
        if (IGNORED.test(name)) continue;
        acc.sum[name] = (acc.sum[name] || 0) + (m[name] - (this.baseline[name] || 0));
      }
      acc.n++;
      if (acc.n >= LEARN.samples) {
        this.absorb(key, acc);
        this.learning[key] = { sum: {}, n: 0 };
      }
    }
  }

  // Turns collected frames into her example for that emotion, blended with
  // any example from earlier visits, and saves it in this browser.
  absorb(key, acc) {
    const diff = {};
    for (const name in acc.sum) diff[name] = acc.sum[name] / acc.n;
    const old = this.templates[key];
    if (old) {
      for (const name of new Set([...Object.keys(diff), ...Object.keys(old)])) {
        diff[name] = 0.5 * (diff[name] || 0) + 0.5 * (old[name] || 0);
      }
    }
    // Keep only the values that clearly moved, so unrelated flicker
    // (glasses reflections, talking) can't spoil the comparison.
    let biggest = 0, len = 0;
    for (const name in diff) biggest = Math.max(biggest, Math.abs(diff[name]));
    const T = {};
    for (const name in diff) {
      if (Math.abs(diff[name]) >= biggest * 0.15) { T[name] = diff[name]; len += diff[name] ** 2; }
    }
    if (Math.sqrt(len) < 0.12) return;
    this.templates[key] = T;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(this.templates)); } catch { /* private window: works until reload */ }
  }

  // How much her face right now looks like her learned example (0..1).
  // proj = how far along the way to that face she is; cos = is it the same *kind* of face.
  templateScore(m, T) {
    let dot = 0, tt = 0, vv = 0;
    for (const name in T) {
      const v = (m[name] || 0) - (this.baseline[name] || 0);
      dot += v * T[name];
      tt += T[name] * T[name];
      vv += v * v;
    }
    if (tt < 1e-6 || vv < 1e-6) return 0;
    const proj = dot / tt;
    const cos = dot / Math.sqrt(tt * vv);
    // ×2.2: about half of her full expression already counts as the whole emotion
    return clamp01(proj * 2.2) * clamp01((cos - 0.3) / 0.35);
  }

  // Called during the calm mirror phase: learns what "neutral" looks like on her face,
  // so someone whose resting face looks a bit sad or a bit smiley still starts at zero.
  calibrate(categories, geometry) {
    const m = EmotionReader.toMap(categories, geometry);
    this.samples++;
    for (const name in m) {
      // never learn a big muscle movement as "neutral" (face-shape values are positions, no cap)
      // (some faces rest with high values, e.g. browDown with heavy brows or glasses, hence 0.6)
      const v = name.startsWith('g_') ? m[name] : Math.min(m[name], 0.6);
      const b = this.baseline[name] ?? v;
      this.baseline[name] = b + (v - b) / this.samples;
    }
  }

  // categories = MediaPipe blendshapes for this frame, or null when no face is visible.
  update(categories, geometry, dt) {
    const t = zeros();

    if (categories) {
      const m = EmotionReader.toMap(categories, geometry);
      this.shapes = m;
      const change = (name) => Math.max(0, (m[name] || 0) - (this.baseline[name] || 0));

      const recipe = {}, againstOf = {};
      for (const key of EMOTION_KEYS) {
        let forIt = 0, against = 0;
        for (const [name, weight] of Object.entries(RECIPES[key])) forIt += weight * change(name);
        for (const [name, weight] of Object.entries(AGAINST[key])) against += weight * change(name);
        recipe[key] = clamp01((forIt - against) * GAIN[key]);
        againstOf[key] = against;
      }
      // Anger vs sadness: both pull the brows together and can drop the mouth corners,
      // and the trained model often mixes them up. The brows decide (FACS):
      // brows pushed DOWN = anger (AU4), inner brows pulled UP = sadness (AU1).
      const browVote = (change('browDownLeft') + change('browDownRight')) / 2 - change('browInnerUp');
      sortAngerFromSadness(recipe, browVote);
      for (const key of EMOTION_KEYS) {
        t[key] = recipe[key];
        // Learned face: use it when it is more confident, but the "NOT this emotion"
        // signs still apply, so a learned face can't turn a smile into anger.
        if (this.templates[key]) {
          t[key] = Math.max(t[key], clamp01(this.templateScore(m, this.templates[key]) - againstOf[key] * GAIN[key]));
        }
      }
      sortAngerFromSadness(t, browVote);
      this.autoLearn(m, recipe);

      for (const key of EMOTION_KEYS) t[key] = clamp01((t[key] - DEAD_ZONE) / (1 - DEAD_ZONE));
    }

    for (const key of EMOTION_KEYS) {
      const tau = t[key] > this.scores[key] ? ATTACK : RELEASE;
      this.scores[key] += (t[key] - this.scores[key]) * (1 - Math.exp(-dt / tau));
    }
    this.targets = t;
  }

  dominant() {
    let best = null, value = 0;
    for (const key of EMOTION_KEYS) if (this.scores[key] > value) { best = key; value = this.scores[key]; }
    return { key: best, value };
  }
}
