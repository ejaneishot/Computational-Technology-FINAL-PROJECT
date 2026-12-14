/*
 * This file draws the 3D cube on the canvas. It uses 26 small cubies and
 * 54 coloured stickers, drawn back to front (painter's algorithm). It also makes turns look smooth and lets the user
 * drag the cube to rotate the view.
 */
// Wrapped in a function so our variables stay private. Only CubeView is shared at the end.
(function (root) {
  // strict mode: turns silent mistakes into errors
  'use strict';
  // the cube model from cube.js (sticker places, colours, moves)
  const Cube = root.Cube;
  // Sizes in cube units: HALF = half the width of one small cubie (a bit under 0.5 so there are gaps),
  // STICKER = half the width of a sticker, LIFT = how far stickers sit out from the centre so they show
  // on top of the black plastic, CAMERA = how far the camera is from the cube.
  const HALF = 0.47, STICKER = 0.39, LIFT = 0.475, CAMERA = 9;

  // '#e8293a' -> [232, 41, 58], so we can make colours darker or lighter for shading
  const hexToRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  // each face's colour as [red, green, blue] numbers
  const RGB = Object.fromEntries(Cube.FACES.map(f => [f, hexToRgb(Cube.COLOR[f])]));

  // Small 3D vector helpers. sub = a - b
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  // cross product: an arrow at right angles to both a and b (used to find which way a square faces)
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // dot product: how much two arrows point the same way (used for lighting and hiding back faces)
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // scale an arrow to length 1 (the "|| 1" avoids dividing by zero)
  const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  // Rotates point v by angle ang (in radians) around the x, y or z axis.
  function rotate(v, axis, ang) {
    // c and s are the cosine and sine of the angle, used in the rotation formulas below
    const c = Math.cos(ang), s = Math.sin(ang), [x, y, z] = v;
    // around x
    if (axis === 0) return [x, y * c - z * s, y * s + z * c];
    // around y
    if (axis === 1) return [x * c + z * s, y, -x * s + z * c];
    // around z
    return [x * c - y * s, x * s + y * c, z];
  }

  // Make a square that faces outward and sits at one cube position.
  // ctr = centre of the square, n = the direction it faces, w = half its width
  function square(ctr, n, w) {
    // the axis the square faces along
    const axis = n.findIndex(v => v !== 0);
    // the two axes that run across the square
    const [a, b] = [0, 1, 2].filter(k => k !== axis);
    // u and v are two arrows along the square's sides
    const u = [0, 0, 0], v = [0, 0, 0];
    u[a] = w; v[b] = w;
    // order the corners so the computed normal points outward
    // the four corners: centre plus/minus u and v
    const pts = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => [ctr[0] + u[0] * i + v[0] * j, ctr[1] + u[1] * i + v[1] * j, ctr[2] + u[2] * i + v[2] * j]);
    // the direction these corners face, worked out from their order
    const nn = cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]));
    // if it faces inward, reverse the order so it faces outward
    return dot(nn, n) < 0 ? pts.reverse() : pts;
  }

  // Precompute the geometry once.
  // cubies: the 26 small cubes (the black plastic bodies)
  const cubies = [];
  // every position from -1 to 1 on each axis...
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    // ...except the very middle, which you can never see
    if (x === 0 && y === 0 && z === 0) continue;
    // the 6 sides of this cubie
    const faces = [];
    // one side for each direction: -x, +x, -y, +y, -z, +z
    for (let axis = 0; axis < 3; axis++) for (const s of [-1, 1]) {
      // n = the direction of this side
      const n = [0, 0, 0]; n[axis] = s;
      // a square pushed out from the cubie centre to this side
      faces.push(square([x + n[0] * HALF, y + n[1] * HALF, z + n[2] * HALF], n, HALF));
    }
    // store the cubie's position and its 6 sides
    cubies.push({ pos: [x, y, z], faces });
  }
  // stickers: the 54 coloured squares, in the same order as Cube.locations
  const stickers = Cube.locations.map(l => ({
    // where the sticker's cubie is (used to know if it moves in a turn)
    pos: l.pos,
    label: l.pos.filter(v => v === 0).length === 2 ? l.face : null,   // centre stickers carry the face name
    // the sticker's 4 corners, lifted a little above the cubie
    pts: square([l.pos[0] + l.normal[0] * LIFT, l.pos[1] + l.normal[1] * LIFT, l.pos[2] + l.normal[2] * LIFT], l.normal, STICKER)
  }));

  // CubeView draws one cube on one canvas and plays move animations. app.js makes one of these.
  function CubeView(canvas) {
    // the 2D drawing context of the canvas
    const ctx = canvas.getContext('2d');
    // true if the user asked their system for less motion; then turns jump instead of animating
    const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    // the colours of the 54 stickers right now
    let state = Cube.solved();
    // the camera angles: yaw = turn left/right, pitch = tilt up/down
    let yaw = -0.62, pitch = 0.46;
    let anim = null;          // { move, start, duration, done }
    // jobs waiting to run (moves, waits, state changes)
    let queue = [];
    // how long one quarter turn takes, in milliseconds
    let msPerTurn = 260;
    // the id of the next animation frame, so we can cancel it
    let raf = 0;
    // whether to draw the face letters (U, R, F...) on the centre stickers
    let showLabels = true;

    // true if the piece at "pos" is in a layer that the move turns (uses the layer mask from cube.js)
    const inLayer = (pos, mv) => (mv.mask & (1 << (pos[mv.axis] + 1))) !== 0;
    // how far a move turns, in radians. 3 quarter turns are drawn as 1 quarter turn the other way.
    const turnAngle = mv => (mv.q === 3 ? 1 : -mv.q) * (Math.PI / 2);

    // Turns a 3D point to match the camera: first around y (yaw), then around x (pitch).
    function view(p) {
      let v = rotate(p, 1, yaw);
      v = rotate(v, 0, pitch);
      return v;
    }

    // Draws one frame. During a turn it is called again and again with a growing angle.
    function draw() {
      // the screen's pixel density (2 on retina screens), so the drawing is sharp
      const dpr = root.devicePixelRatio || 1;
      // the canvas size on the page, in CSS pixels
      const w = canvas.clientWidth, h = canvas.clientHeight;
      // if the canvas changed size, resize its pixel buffer to match
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      }
      // draw in CSS pixels from now on
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // wipe the last frame
      ctx.clearRect(0, 0, w, h);
      // focal length: how big the cube looks, based on the canvas size
      const focal = Math.min(w, h) * 1.6;
      // the middle of the canvas
      const cx = w / 2, cy = h / 2;

      // t = how far through the turn we are (0 to 1), mv = the move being animated
      let t = 0, mv = null;
      if (anim) {
        // a turn is running
        mv = anim.move;
        // time passed divided by how long the turn should take, at most 1
        t = anim.duration ? Math.min(1, (performance.now() - anim.start) / anim.duration) : 1;
        t = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;   // ease in-out
      }
      // the angle the moving layer is turned to right now
      const ang = mv ? turnAngle(mv) * t : 0;
      // place a point: turn it with the layer if it is moving, then turn it to face the camera
      const place = (p, moving) => view(moving ? rotate(p, mv.axis, ang) : p);

      // every square we might draw this frame
      const quads = [];
      // the direction the light comes from (top left, front)
      const light = norm([-0.4, 0.8, 0.6]);
      // Adds one square to the list: works out if it is visible, how bright it is, and where it is on screen.
      const push = (pts3, fill, kind, label) => {
        // the direction this square faces
        const n = norm(cross(sub(pts3[1], pts3[0]), sub(pts3[2], pts3[0])));
        // the centre of the square (average of its 4 corners)
        const centre = pts3.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4, a[2] + p[2] / 4], [0, 0, 0]);
        if (dot(n, sub([0, 0, CAMERA], centre)) <= 0) return;   // facing away
        // squares facing the light are brighter (between 72% and 100%)
        const shade = 0.72 + 0.28 * Math.max(0, dot(n, light));
        // perspective: things further away are drawn smaller
        const pts = pts3.map(p => { const f = focal / (CAMERA - p[2]); return [cx + p[0] * f, cy - p[1] * f]; });
        // depth is used to sort the squares far to near
        quads.push({ pts, depth: CAMERA - centre[2], fill, shade, kind, label });
      };

      // add the 6 sides of every cubie (dark grey)
      for (const c of cubies) {
        // does this cubie move in the current turn?
        const moving = mv && inLayer(c.pos, mv);
        for (const f of c.faces) push(f.map(p => place(p, moving)), [17, 18, 22], 'body');
      }
      // add every sticker, coloured with its current colour from "state"
      stickers.forEach((s, i) => {
        const moving = mv && inLayer(s.pos, mv);
        push(s.pts.map(p => place(p, moving)), RGB[Cube.FACES[state[i]]], 'sticker', s.label);
      });

      // painter's algorithm: draw the furthest squares first, so nearer ones cover them
      quads.sort((a, b) => b.depth - a.depth);
      for (const q of quads) {
        // apply the shading to the colour
        const [r, g, b] = q.fill.map(v => Math.round(v * q.shade));
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        // start a new shape
        ctx.beginPath();
        // stickers get rounded corners
        if (q.kind === 'sticker') roundedPath(q.pts, 0.18);
        // cubie sides are plain 4-sided shapes
        else { ctx.moveTo(q.pts[0][0], q.pts[0][1]); q.pts.slice(1).forEach(p => ctx.lineTo(p[0], p[1])); ctx.closePath(); }
        ctx.fill();
        // thin dark outline on the cubie sides so the pieces look separate
        if (q.kind === 'body') { ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1; ctx.stroke(); }
        // draw the face letter on centre stickers
        if (showLabels && q.label) drawLabel(q, r, g, b);
      }

      // the turn has reached its end: make it permanent
      if (anim && t >= 1) finishTurn();
    }

    // Face name on a centre sticker, dark on light stickers and light on dark ones.
    function drawLabel(q, r, g, b) {
      // the centre of the sticker on screen
      const cx = q.pts.reduce((a, p) => a + p[0], 0) / 4, cy = q.pts.reduce((a, p) => a + p[1], 0) / 4;
      // the letter size, based on how big the sticker looks
      const size = Math.hypot(q.pts[0][0] - q.pts[2][0], q.pts[0][1] - q.pts[2][1]) * 0.42;
      // too small to read, so skip it
      if (size < 7) return;
      ctx.font = `700 ${Math.round(size)}px "Bricolage Grotesque", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // choose dark text on bright stickers and white text on dark ones (based on brightness)
      ctx.fillStyle = 0.299 * r + 0.587 * g + 0.114 * b > 150 ? 'rgba(10,12,18,0.78)' : 'rgba(255,255,255,0.9)';
      ctx.fillText(q.label, cx, cy + size * 0.04);
    }

    // Draws a 4-sided shape with rounded corners. k = how much of each side is used for the curve.
    function roundedPath(pts, k) {
      // a point part of the way from a to b
      const mid = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      const n = pts.length;
      // for each corner: draw a straight line to near the corner, then a curve around it
      for (let i = 0; i < n; i++) {
        const p = pts[i], prev = pts[(i + n - 1) % n], next = pts[(i + 1) % n];
        const a = mid(p, prev, k), b = mid(p, next, k);
        if (i === 0) ctx.moveTo(a[0], a[1]); else ctx.lineTo(a[0], a[1]);
        ctx.quadraticCurveTo(p[0], p[1], b[0], b[1]);
      }
      ctx.closePath();
    }

    // Called when a turn animation ends.
    function finishTurn() {
      // the callback to run when this move is done
      const done = anim.done;
      // apply the move to the real cube state
      state = Cube.apply(state, anim.move);
      // no turn is running now
      anim = null;
      // tell app.js the move is finished
      if (done) done();
      // start the next job in the queue
      startNext();
    }

    // Takes the next job from the queue and starts it.
    function startNext() {
      // busy, or nothing to do
      if (anim || !queue.length) return;
      // take the first job
      const job = queue.shift();
      // 'state' job: jump straight to a cube state (used for reset)
      if (job.type === 'state') { state = job.state; if (job.done) job.done(); draw(); startNext(); return; }
      // 'wait' job: pause for some time (used to show "expect" results between moves)
      if (job.type === 'wait') { if (job.before) job.before(); setTimeout(() => { if (job.done) job.done(); startNext(); }, reduceMotion ? 0 : job.ms); return; }
      // 'move' job: run the "before" callback (app.js uses it to update the status text)
      if (job.before) job.before();
      // start the turn animation; half turns take a bit longer
      anim = { move: job.move, start: performance.now(), duration: reduceMotion ? 0 : msPerTurn * (job.move.q === 2 ? 1.4 : 1), done: job.done };
      // start drawing frames
      loop();
    }

    // Asks the browser to call draw() every frame while a turn is running.
    function loop() {
      // stop any old loop so we never run two at once
      cancelAnimationFrame(raf);
      // draw, and ask for another frame if the turn is not finished yet
      const tick = () => { draw(); if (anim) raf = requestAnimationFrame(tick); };
      raf = requestAnimationFrame(tick);
    }

    // Drag to orbit.
    // the start of a drag (mouse or finger), or null if not dragging
    let drag = null;
    // remember where the drag started; pointer capture keeps the drag going if the pointer leaves the canvas
    canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, yaw, pitch }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => {
      // only react while dragging
      if (!drag) return;
      // dragging sideways turns the view left/right
      yaw = drag.yaw + (e.clientX - drag.x) * 0.01;
      // dragging up/down tilts the view, limited so the cube never flips upside down
      pitch = Math.max(-1.3, Math.min(1.3, drag.pitch + (e.clientY - drag.y) * 0.01));
      // redraw now (during a turn, the animation loop redraws anyway)
      if (!anim) draw();
    });
    // the drag ends when the button is released or the browser cancels it
    const endDrag = () => { drag = null; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    // redraw when the canvas changes size (window resize, switching views)
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (!anim) draw(); }).observe(canvas);

    // What app.js can use to control the cube view.
    return {
      // jump to a state with no animation
      setState(s) { this.stop(); state = s; draw(); },
      // the colours shown right now
      getState: () => state,
      // jobs: { type: 'move', move, before, done } | { type: 'state', state, done } | { type: 'wait', ms, done }
      // add jobs to the queue and start if idle
      enqueue(jobs) { queue.push(...jobs); startNext(); },
      // cancel everything: clear the queue and stop the current turn
      stop() { queue = []; if (anim) { anim = null; } cancelAnimationFrame(raf); draw(); },
      // true while something is playing or waiting
      busy: () => !!anim || queue.length > 0,
      // change the turn speed (from the speed slider)
      setSpeed(ms) { msPerTurn = ms; },
      // show or hide the face letters
      setLabels(on) { showLabels = on; if (!anim) draw(); },
      // put the camera back to the starting angle
      resetView() { yaw = -0.62; pitch = 0.46; draw(); },
      draw
    };
  }

  // make CubeView available to app.js
  root.CubeView = CubeView;
})(window);
