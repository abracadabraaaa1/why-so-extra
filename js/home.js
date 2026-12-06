// ─────────────────────────────────────────────────────────────
//  HOME — the three gestures on the start screen
// ─────────────────────────────────────────────────────────────
//
//  Three ink gestures (joy, anger, sadness) painted with the shared brush.
//  Each one breathes in its own rhythm. With a mouse or a finger you can:
//    • grab and drag one — it STRETCHES along the movement and leaves a TRAIL;
//    • throw it — it keeps going, slows down and bounces off the edges,
//      and MULTIPLIES into echoes that move the way its emotion moves;
//    • tap it — it multiplies on the spot.
//  Moving the pointer around nudges them a little (parallax).

import { gestureSprite } from './brush.js?v=20';

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

// where each gesture sits (fractions of the screen; they may overflow the edges)
const LAYOUT = {
  wide: [
    { kind: 'joy', seed: 7, x: 0.79, y: 0.24, size: 0.52, depth: 18 },
    { kind: 'anger', seed: 21, x: 0.56, y: 0.62, size: 0.4, depth: 26 },
    { kind: 'sadness', seed: 33, x: 0.9, y: 0.78, size: 0.46, depth: 14 },
  ],
  tall: [
    { kind: 'joy', seed: 7, x: 0.8, y: 0.36, size: 0.66, depth: 18 },
    { kind: 'anger', seed: 21, x: 0.16, y: 0.5, size: 0.56, depth: 26 },
    { kind: 'sadness', seed: 33, x: 0.9, y: 0.6, size: 0.5, depth: 14 },
  ],
};

export function initHome(root, canvas, hooks = {}) {
  const ctx = canvas.getContext('2d');
  const trail = document.createElement('canvas');
  const tctx = trail.getContext('2d');
  let W = 0, H = 0, dpr = 1, tall = false;
  let items = [];
  const echoes = [];
  let aimX = 0, aimY = 0;
  let fadeAcc = 0;

  function build() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = canvas.width = Math.round(innerWidth * dpr);
    H = canvas.height = Math.round(innerHeight * dpr);
    trail.width = W; trail.height = H;
    tall = innerHeight > innerWidth;
    const unit = Math.min(W, H) * (tall ? 1 : 1.35);
    const old = items;
    items = (tall ? LAYOUT.tall : LAYOUT.wide).map((L, i) => {
      const size = Math.min(unit * L.size, 1100);
      const prev = old[i];
      return {
        ...L,
        sprite: gestureSprite(L.kind, size, L.seed),
        size,
        hx: L.x * W, hy: L.y * H,             // home position
        x: prev ? prev.x : 0, y: prev ? prev.y : 0, // offset from home
        vx: 0, vy: 0, drag: null,
        st: 1, stA: 0, stV: 0,                // stretch amount, angle, spring velocity
        px: 0, py: 0, jx: 0, jy: 0, jt: 0, stamp: 0,
      };
    });
  }

  function hit(cx, cy) {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      const dx = cx * dpr - (it.hx + it.x + it.px), dy = cy * dpr - (it.hy + it.y + it.py);
      if ((dx * dx) / (it.size * it.size * 0.2) + (dy * dy) / (it.size * it.size * 0.14) < 1) return it;
    }
    return null;
  }

  function multiply(it, n, speed) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      echoes.push({
        it, x: it.hx + it.x + it.px, y: it.hy + it.y + it.py,
        vx: (it.vx || Math.cos(a) * speed) * (0.5 + Math.random() * 0.6) + Math.cos(a) * speed * 0.4,
        vy: (it.vy || Math.sin(a) * speed) * (0.5 + Math.random() * 0.6) + Math.sin(a) * speed * 0.4,
        age: 0, life: 1.2 + Math.random() * 0.8, sc: 0.75 + Math.random() * 0.3, rot: (Math.random() - 0.5) * 0.5,
      });
    }
    while (echoes.length > 18) echoes.shift();
    if (hooks.multiply) hooks.multiply(it.kind);
  }

  root.addEventListener('pointermove', (e) => {
    aimX = e.clientX / innerWidth - 0.5;
    aimY = e.clientY / innerHeight - 0.5;
  });
  root.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a')) return;
    const it = hit(e.clientX, e.clientY);
    if (!it) return;
    e.preventDefault();
    root.setPointerCapture(e.pointerId);
    it.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), sx: e.clientX, sy: e.clientY };
    it.vx = it.vy = 0;
    root.classList.add('grabbing');
  });
  root.addEventListener('pointermove', (e) => {
    const it = items.find((i) => i.drag && i.drag.id === e.pointerId);
    if (!it) return;
    const now = performance.now(), dt = Math.max(8, now - it.drag.t) / 1000;
    const dx = (e.clientX - it.drag.x) * dpr, dy = (e.clientY - it.drag.y) * dpr;
    it.x += dx; it.y += dy;
    it.vx = it.vx * 0.4 + (dx / dt) * 0.6;
    it.vy = it.vy * 0.4 + (dy / dt) * 0.6;
    it.drag.x = e.clientX; it.drag.y = e.clientY; it.drag.t = now;
    if (hooks.brush) hooks.brush(Math.hypot(it.vx, it.vy) / dpr, it.kind);
  });
  const release = (e) => {
    const it = items.find((i) => i.drag && i.drag.id === e.pointerId);
    if (!it) return;
    const moved = Math.hypot(e.clientX - it.drag.sx, e.clientY - it.drag.sy);
    if (performance.now() - it.drag.t > 80) it.vx = it.vy = 0; // held still: no throw
    const sp = Math.hypot(it.vx, it.vy);
    if (moved < 6) multiply(it, 3, 380 * dpr);            // a tap: it multiplies
    else if (sp > 500 * dpr) multiply(it, 2 + Math.min(3, (sp / (900 * dpr)) | 0), 0); // a throw: it multiplies as it flies
    it.drag = null;
    root.classList.remove('grabbing');
  };
  root.addEventListener('pointerup', release);
  root.addEventListener('pointercancel', release);

  function drawSprite(g, it, x, y, sc, rot, alpha, stretch, stA) {
    const s = it.sprite, full = s.canvas.width;
    g.save();
    g.globalAlpha = alpha;
    g.translate(x, y);
    // stretch along the movement, thinner across it (like pulling paint)
    g.rotate(stA);
    g.scale(stretch, 1 / Math.sqrt(stretch));
    g.rotate(-stA + rot);
    g.scale(sc, sc);
    const d = (full * it.size) / s.size;
    g.drawImage(s.canvas, -d / 2, -d / 2, d, d);
    g.restore();
  }

  let last = performance.now(), t = 0;
  function tick(now) {
    requestAnimationFrame(tick);
    if (root.classList.contains('hidden')) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    t += dt;
    ctx.clearRect(0, 0, W, H);

    // the trail slowly fades
    fadeAcc += dt * 0.9;
    if (fadeAcc > 0.06) {
      tctx.globalCompositeOperation = 'destination-out';
      tctx.globalAlpha = Math.min(1, fadeAcc);
      tctx.fillRect(0, 0, W, H);
      tctx.globalCompositeOperation = 'source-over';
      tctx.globalAlpha = 1;
      fadeAcc = 0;
    }
    ctx.drawImage(trail, 0, 0);

    // echoes: copies that move like their emotion and fade
    for (let i = echoes.length - 1; i >= 0; i--) {
      const e = echoes[i];
      e.age += dt;
      if (e.age > e.life) { echoes.splice(i, 1); continue; }
      const k = e.age / e.life;
      let sc = e.sc, rot = e.rot;
      if (e.it.kind === 'joy') { e.vy -= 260 * dpr * dt; sc *= 1 + k * 0.9; }                 // rises, expands
      else if (e.it.kind === 'anger') { if (Math.random() < dt * 10) { e.x += (Math.random() - 0.5) * 40 * dpr; rot += (Math.random() - 0.5) * 0.4; e.rot = rot; } sc *= 1 - k * 0.2; } // jolts
      else { e.vy += 140 * dpr * dt; e.vx *= 0.96; }                                        // sinks
      e.vx *= Math.exp(-dt * 1.6); e.vy *= Math.exp(-dt * 1.2);
      e.x += e.vx * dt; e.y += e.vy * dt;
      drawSprite(ctx, e.it, e.x, e.y, sc, rot, 0.55 * (1 - k), e.it.kind === 'sadness' ? 1 + k * 0.5 : 1, Math.PI / 2);
    }

    for (const it of items) {
      // throw physics
      if (!it.drag) {
        it.x += it.vx * dt; it.y += it.vy * dt;
        const f = Math.exp(-dt * 2.4);
        it.vx *= f; it.vy *= f;
        // drift back home slowly
        it.x *= 1 - dt * 0.08; it.y *= 1 - dt * 0.08;
        // bounce off the screen edges, keeping part of it visible
        const cx = it.hx + it.x, cy = it.hy + it.y, m = it.size * 0.3;
        if (cx < -m) { it.x += -m - cx; it.vx = Math.abs(it.vx) * 0.6; }
        if (cx > W + m) { it.x -= cx - W - m; it.vx = -Math.abs(it.vx) * 0.6; }
        if (cy < -m) { it.y += -m - cy; it.vy = Math.abs(it.vy) * 0.6; }
        if (cy > H + m) { it.y -= cy - H - m; it.vy = -Math.abs(it.vy) * 0.6; }
      }
      // stretch follows speed; springs back in the emotion's own way
      const sp = Math.hypot(it.vx, it.vy) / dpr;
      const want = 1 + Math.min(1.1, sp / 1400);
      if (sp > 40) it.stA = Math.atan2(it.vy, it.vx);
      const stiff = it.kind === 'joy' ? 60 : it.kind === 'anger' ? 260 : 14;
      const damp = it.kind === 'joy' ? 5 : it.kind === 'anger' ? 28 : 7;
      it.stV += ((want - it.st) * stiff - it.stV * damp) * dt;
      it.st += it.stV * dt;
      // the trail: while it moves, it leaves stamps of itself
      it.stamp += dt;
      if (sp > 120 && it.stamp > 0.035) {
        it.stamp = 0;
        drawSprite(tctx, it, it.hx + it.x + it.px, it.hy + it.y + it.py, 1, 0, 0.16, it.st, it.stA);
      }
      // idle rhythm
      let sc = 1, rot = 0, bobY = 0;
      if (!REDUCED) {
        if (it.kind === 'joy') { sc = 1 + 0.035 * Math.sin(t * 1.7); bobY = -6 * dpr * Math.sin(t * 0.9); }
        else if (it.kind === 'anger') {
          it.jt -= dt;
          if (it.jt <= 0) { it.jx = (Math.random() - 0.5) * 5 * dpr; it.jy = (Math.random() - 0.5) * 3 * dpr; it.jt = 0.12 + Math.random() * 0.5; }
          sc = 0.985 + 0.015 * Math.sin(t * 2.3);
        } else { sc = 1; bobY = 5 * dpr * Math.sin(t * 0.45); }
      }
      // parallax
      it.px += (-aimX * it.depth * dpr - it.px) * Math.min(1, dt * 4);
      it.py += (-aimY * it.depth * dpr - it.py) * Math.min(1, dt * 4);
      const sadStretch = it.kind === 'sadness' && !REDUCED ? 1 + 0.03 * (1 + Math.sin(t * 0.6)) : 1;
      drawSprite(ctx, it,
        it.hx + it.x + it.px + it.jx, it.hy + it.y + it.py + bobY + it.jy,
        sc, rot, 0.95,
        it.st * sadStretch, it.kind === 'sadness' && it.st < 1.02 ? Math.PI / 2 : it.stA);
    }
  }

  build();
  addEventListener('resize', () => { clearTimeout(build._t); build._t = setTimeout(build, 150); });
  requestAnimationFrame(tick);
}
