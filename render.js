/*
 * 3D cube view drawn on a 2D canvas: 26 cubie bodies plus 54 stickers, each a
 * quad, projected with perspective and drawn back to front (painter's
 * algorithm). Turns are animated by rotating the quads of the moving layers.
 * Drag the cube to look around it.
 */
(function (root) {
  'use strict';
  const Cube = root.Cube;
  const HALF = 0.47, STICKER = 0.39, LIFT = 0.475, CAMERA = 9;

  const hexToRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const RGB = Object.fromEntries(Cube.FACES.map(f => [f, hexToRgb(Cube.COLOR[f])]));

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  function rotate(v, axis, ang) {
    const c = Math.cos(ang), s = Math.sin(ang), [x, y, z] = v;
    if (axis === 0) return [x, y * c - z * s, y * s + z * c];
    if (axis === 1) return [x * c + z * s, y, -x * s + z * c];
    return [x * c - y * s, x * s + y * c, z];
  }

  // A square of half-size w centred at ctr, facing along the unit axis vector n.
  function square(ctr, n, w) {
    const axis = n.findIndex(v => v !== 0);
    const [a, b] = [0, 1, 2].filter(k => k !== axis);
    const u = [0, 0, 0], v = [0, 0, 0];
    u[a] = w; v[b] = w;
    // order the corners so the computed normal points outward
    const pts = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => [ctr[0] + u[0] * i + v[0] * j, ctr[1] + u[1] * i + v[1] * j, ctr[2] + u[2] * i + v[2] * j]);
    const nn = cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]));
    return dot(nn, n) < 0 ? pts.reverse() : pts;
  }

  // Precompute the geometry once.
  const cubies = [];
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    if (x === 0 && y === 0 && z === 0) continue;
    const faces = [];
    for (let axis = 0; axis < 3; axis++) for (const s of [-1, 1]) {
      const n = [0, 0, 0]; n[axis] = s;
      faces.push(square([x + n[0] * HALF, y + n[1] * HALF, z + n[2] * HALF], n, HALF));
    }
    cubies.push({ pos: [x, y, z], faces });
  }
  const stickers = Cube.locations.map(l => ({
    pos: l.pos,
    label: l.pos.filter(v => v === 0).length === 2 ? l.face : null,   // centre stickers carry the face name
    pts: square([l.pos[0] + l.normal[0] * LIFT, l.pos[1] + l.normal[1] * LIFT, l.pos[2] + l.normal[2] * LIFT], l.normal, STICKER)
  }));

  function CubeView(canvas) {
    const ctx = canvas.getContext('2d');
    const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    let state = Cube.solved();
    let yaw = -0.62, pitch = 0.46;
    let anim = null;          // { move, start, duration, done }
    let queue = [];
    let msPerTurn = 260;
    let raf = 0;
    let showLabels = true;

    const inLayer = (pos, mv) => (mv.mask & (1 << (pos[mv.axis] + 1))) !== 0;
    const turnAngle = mv => (mv.q === 3 ? 1 : -mv.q) * (Math.PI / 2);

    function view(p) {
      let v = rotate(p, 1, yaw);
      v = rotate(v, 0, pitch);
      return v;
    }

    function draw() {
      const dpr = root.devicePixelRatio || 1;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const focal = Math.min(w, h) * 1.6;
      const cx = w / 2, cy = h / 2;

      let t = 0, mv = null;
      if (anim) {
        mv = anim.move;
        t = anim.duration ? Math.min(1, (performance.now() - anim.start) / anim.duration) : 1;
        t = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;   // ease in-out
      }
      const ang = mv ? turnAngle(mv) * t : 0;
      const place = (p, moving) => view(moving ? rotate(p, mv.axis, ang) : p);

      const quads = [];
      const light = norm([-0.4, 0.8, 0.6]);
      const push = (pts3, fill, kind, label) => {
        const n = norm(cross(sub(pts3[1], pts3[0]), sub(pts3[2], pts3[0])));
        const centre = pts3.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4, a[2] + p[2] / 4], [0, 0, 0]);
        if (dot(n, sub([0, 0, CAMERA], centre)) <= 0) return;   // facing away
        const shade = 0.72 + 0.28 * Math.max(0, dot(n, light));
        const pts = pts3.map(p => { const f = focal / (CAMERA - p[2]); return [cx + p[0] * f, cy - p[1] * f]; });
        quads.push({ pts, depth: CAMERA - centre[2], fill, shade, kind, label });
      };

      for (const c of cubies) {
        const moving = mv && inLayer(c.pos, mv);
        for (const f of c.faces) push(f.map(p => place(p, moving)), [17, 18, 22], 'body');
      }
      stickers.forEach((s, i) => {
        const moving = mv && inLayer(s.pos, mv);
        push(s.pts.map(p => place(p, moving)), RGB[Cube.FACES[state[i]]], 'sticker', s.label);
      });

      quads.sort((a, b) => b.depth - a.depth);
      for (const q of quads) {
        const [r, g, b] = q.fill.map(v => Math.round(v * q.shade));
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.beginPath();
        if (q.kind === 'sticker') roundedPath(q.pts, 0.18);
        else { ctx.moveTo(q.pts[0][0], q.pts[0][1]); q.pts.slice(1).forEach(p => ctx.lineTo(p[0], p[1])); ctx.closePath(); }
        ctx.fill();
        if (q.kind === 'body') { ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1; ctx.stroke(); }
        if (showLabels && q.label) drawLabel(q, r, g, b);
      }

      if (anim && t >= 1) finishTurn();
    }

    // Face name on a centre sticker, dark on light stickers and light on dark ones.
    function drawLabel(q, r, g, b) {
      const cx = q.pts.reduce((a, p) => a + p[0], 0) / 4, cy = q.pts.reduce((a, p) => a + p[1], 0) / 4;
      const size = Math.hypot(q.pts[0][0] - q.pts[2][0], q.pts[0][1] - q.pts[2][1]) * 0.42;
      if (size < 7) return;
      ctx.font = `700 ${Math.round(size)}px "Bricolage Grotesque", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 0.299 * r + 0.587 * g + 0.114 * b > 150 ? 'rgba(10,12,18,0.78)' : 'rgba(255,255,255,0.9)';
      ctx.fillText(q.label, cx, cy + size * 0.04);
    }

    function roundedPath(pts, k) {
      const mid = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const p = pts[i], prev = pts[(i + n - 1) % n], next = pts[(i + 1) % n];
        const a = mid(p, prev, k), b = mid(p, next, k);
        if (i === 0) ctx.moveTo(a[0], a[1]); else ctx.lineTo(a[0], a[1]);
        ctx.quadraticCurveTo(p[0], p[1], b[0], b[1]);
      }
      ctx.closePath();
    }

    function finishTurn() {
      const done = anim.done;
      state = Cube.apply(state, anim.move);
      anim = null;
      if (done) done();
      startNext();
    }

    function startNext() {
      if (anim || !queue.length) return;
      const job = queue.shift();
      if (job.type === 'state') { state = job.state; if (job.done) job.done(); draw(); startNext(); return; }
      if (job.type === 'wait') { if (job.before) job.before(); setTimeout(() => { if (job.done) job.done(); startNext(); }, reduceMotion ? 0 : job.ms); return; }
      if (job.before) job.before();
      anim = { move: job.move, start: performance.now(), duration: reduceMotion ? 0 : msPerTurn * (job.move.q === 2 ? 1.4 : 1), done: job.done };
      loop();
    }

    function loop() {
      cancelAnimationFrame(raf);
      const tick = () => { draw(); if (anim) raf = requestAnimationFrame(tick); };
      raf = requestAnimationFrame(tick);
    }

    // Drag to orbit.
    let drag = null;
    canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, yaw, pitch }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => {
      if (!drag) return;
      yaw = drag.yaw + (e.clientX - drag.x) * 0.01;
      pitch = Math.max(-1.3, Math.min(1.3, drag.pitch + (e.clientY - drag.y) * 0.01));
      if (!anim) draw();
    });
    const endDrag = () => { drag = null; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (!anim) draw(); }).observe(canvas);

    return {
      setState(s) { this.stop(); state = s; draw(); },
      getState: () => state,
      // jobs: { type: 'move', move, before, done } | { type: 'state', state, done } | { type: 'wait', ms, done }
      enqueue(jobs) { queue.push(...jobs); startNext(); },
      stop() { queue = []; if (anim) { anim = null; } cancelAnimationFrame(raf); draw(); },
      busy: () => !!anim || queue.length > 0,
      setSpeed(ms) { msPerTurn = ms; },
      setLabels(on) { showLabels = on; if (!anim) draw(); },
      resetView() { yaw = -0.62; pitch = 0.46; draw(); },
      draw
    };
  }

  root.CubeView = CubeView;
})(window);
