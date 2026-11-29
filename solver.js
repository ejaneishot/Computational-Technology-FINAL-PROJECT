/*
 * CFOP solver: solves any cube state the way speedcubers do.
 *
 *   1. Cross  - the 4 bottom edges, solved optimally with a pruning table
 *               (breadth-first search over all 190,080 positions of those edges).
 *   2. F2L    - the 4 corner+edge pairs of the first two layers. Each pair is
 *               found with IDA* search; the heuristic is the largest of several
 *               small pruning tables (this pair, the pairs already solved, and
 *               each cross edge). The easiest remaining pair is always solved first.
 *   3. OLL    - make the top face one colour, "2-look": orient the edges, then
 *               the corners, choosing from 3 + 7 standard algorithms.
 *   4. PLL    - move the top pieces into place: one of 18 standard algorithms if
 *               one fits, otherwise "2-look" (corners, then edges).
 *
 * Bottom = the face opposite the top centre. Works from any position, including
 * after whole-cube rotations, because colours are read relative to the centres.
 */
(function (root) {
  'use strict';
  const Cube = root.Cube || (typeof require !== 'undefined' ? require('./cube.js') : null);
  const LOC = Cube.locations;
  const FACE_INDEX = Object.fromEntries(Cube.FACES.map((f, i) => [f, i]));
  const U = FACE_INDEX.U, D = FACE_INDEX.D;

  // ---------------------------------------------------------------- moves
  const FACE_ORDER = ['U', 'D', 'R', 'L', 'F', 'B'];
  const AXIS = { U: 1, D: 1, R: 0, L: 0, F: 2, B: 2 };
  const ALL_MOVES = [];
  for (const f of FACE_ORDER) for (const sfx of ['', '2', "'"]) {
    const mv = Cube.parseMove(f + sfx);
    ALL_MOVES.push({ name: f + sfx, face: f, mv, perm: Cube.perm(mv) });
  }
  const F2L_MOVES = ALL_MOVES.filter(m => m.face !== 'D');
  const parse = text => text.trim().split(/\s+/).filter(Boolean).map(t => Cube.parseMove(t));

  // ---------------------------------------------------------------- pieces
  const zeros = l => l.pos.filter(v => v === 0).length;
  const EDGE_LOCS = [], CORNER_LOCS = [];
  LOC.forEach((l, i) => { if (zeros(l) === 1) EDGE_LOCS.push(i); else if (zeros(l) === 0) CORNER_LOCS.push(i); });
  const EIDX = new Int16Array(54).fill(-1), CIDX = new Int16Array(54).fill(-1);
  EDGE_LOCS.forEach((loc, i) => { EIDX[loc] = i; });
  CORNER_LOCS.forEach((loc, i) => { CIDX[loc] = i; });
  // groups of locations that make up one piece
  const groups = new Map();
  LOC.forEach((l, i) => { if (zeros(l) < 2) { const k = l.pos.join(','); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); } });
  const PIECES = [...groups.values()];
  const locOf = (face, pos) => LOC.findIndex(l => l.face === face && l.pos.join(',') === pos.join(','));
  // where piece stickers move: tables over the 24 edge or 24 corner sticker locations
  const EMOVE = ALL_MOVES.map(m => Int8Array.from(EDGE_LOCS, loc => EIDX[m.perm[loc]]));
  const CMOVE = ALL_MOVES.map(m => Int8Array.from(CORNER_LOCS, loc => CIDX[m.perm[loc]]));
  const F2L_IDX = F2L_MOVES.map(m => ALL_MOVES.indexOf(m));

  // Find where the piece with these colours has its reference-colour sticker.
  function findRef(state, colours, ref) {
    const want = colours.slice().sort().join(',');
    for (const g of PIECES) {
      if (g.length !== colours.length) continue;
      if (g.map(i => state[i]).sort().join(',') !== want) continue;
      return g.find(i => state[i] === ref);
    }
    return -1;
  }

  // ---------------------------------------------------------------- targets
  // Cross edges: bottom sticker is the reference.
  const CROSS = [['F', [0, -1, 1]], ['R', [1, -1, 0]], ['B', [0, -1, -1]], ['L', [-1, -1, 0]]].map(([side, pos]) => ({
    colours: [D, FACE_INDEX[side]], home: EIDX[locOf('D', pos)]
  }));
  // F2L slots: corner (bottom sticker is the reference) + middle-layer edge (front/back sticker is the reference).
  const SLOTS = [
    { name: 'front-right', c: ['F', 'R', [1, -1, 1]], e: ['F', 'R', [1, 0, 1]] },
    { name: 'front-left', c: ['F', 'L', [-1, -1, 1]], e: ['F', 'L', [-1, 0, 1]] },
    { name: 'back-right', c: ['B', 'R', [1, -1, -1]], e: ['B', 'R', [1, 0, -1]] },
    { name: 'back-left', c: ['B', 'L', [-1, -1, -1]], e: ['B', 'L', [-1, 0, -1]] }
  ].map(s => ({
    name: s.name,
    cColours: [D, FACE_INDEX[s.c[0]], FACE_INDEX[s.c[1]]], cHome: CIDX[locOf('D', s.c[2])],
    eColours: [FACE_INDEX[s.e[0]], FACE_INDEX[s.e[1]]], eRef: FACE_INDEX[s.e[0]], eHome: EIDX[locOf(s.e[0], s.e[2])]
  }));

  // ---------------------------------------------------------------- pruning tables (built on first use)
  let tables = null;
  function build() {
    const t0 = now();
    // Cross: all four bottom edges together, every move allowed.
    const N = 24 * 24 * 24 * 24;
    const cross = new Int8Array(N).fill(-1);
    const enc = (a, b, c, d) => ((a * 24 + b) * 24 + c) * 24 + d;
    const start = enc(...CROSS.map(e => e.home));
    const queue = new Int32Array(200000);
    let head = 0, tail = 0;
    cross[start] = 0; queue[tail++] = start;
    while (head < tail) {
      const x = queue[head++], dist = cross[x];
      const a = (x / 13824) | 0, b = ((x / 576) | 0) % 24, c = ((x / 24) | 0) % 24, d = x % 24;
      for (let m = 0; m < 18; m++) {
        const t = EMOVE[m];
        const y = enc(t[a], t[b], t[c], t[d]);
        if (cross[y] < 0) { cross[y] = dist + 1; queue[tail++] = y; }
      }
    }
    // One cross edge on its own, F2L moves only.
    const edge = CROSS.map(e => bfs24(e.home, EMOVE));
    // One F2L pair (corner + edge), F2L moves only.
    const pair = SLOTS.map(s => {
      const tab = new Int8Array(576).fill(-1), q = [s.cHome * 24 + s.eHome];
      tab[q[0]] = 0;
      for (let h = 0; h < q.length; h++) {
        const x = q[h], c = (x / 24) | 0, e = x % 24;
        for (const m of F2L_IDX) {
          const y = CMOVE[m][c] * 24 + EMOVE[m][e];
          if (tab[y] < 0) { tab[y] = tab[x] + 1; q.push(y); }
        }
      }
      return tab;
    });
    tables = { cross, enc, edge, pair, ms: now() - t0 };
  }
  function bfs24(home, moveTable) {
    const tab = new Int8Array(24).fill(-1), q = [home];
    tab[home] = 0;
    for (let h = 0; h < q.length; h++) for (const m of F2L_IDX) {
      const y = moveTable[m][q[h]];
      if (tab[y] < 0) { tab[y] = tab[q[h]] + 1; q.push(y); }
    }
    return tab;
  }

  // ---------------------------------------------------------------- 1. cross
  function solveCross(state) {
    const pos = CROSS.map(e => EIDX[findRef(state, e.colours, D)]);
    const moves = [];
    let x = tables.enc(...pos);
    while (tables.cross[x] > 0) {
      const dist = tables.cross[x];
      for (let m = 0; m < 18; m++) {
        const t = EMOVE[m];
        const y = tables.enc(t[pos[0]], t[pos[1]], t[pos[2]], t[pos[3]]);
        if (tables.cross[y] === dist - 1) {
          for (let k = 0; k < 4; k++) pos[k] = t[pos[k]];
          moves.push(ALL_MOVES[m]);
          x = y;
          break;
        }
      }
    }
    return moves;
  }

  // ---------------------------------------------------------------- 2. F2L (IDA*)
  function solvePair(state, solvedSlots, candidates, maxDepth, budget) {
    const cross = CROSS.map(e => EIDX[findRef(state, e.colours, D)]);
    const pc = SLOTS.map(s => CIDX[findRef(state, s.cColours, D)]);
    const pe = SLOTS.map(s => EIDX[findRef(state, s.eColours, s.eRef)]);
    const path = [];
    let nodes = 0;

    function h(target, cr, c, e) {
      let v = tables.pair[target][c[target] * 24 + e[target]];
      for (const s of solvedSlots) { const d = tables.pair[s][c[s] * 24 + e[s]]; if (d > v) v = d; }
      for (let k = 0; k < 4; k++) { const d = tables.edge[k][cr[k]]; if (d > v) v = d; }
      return v;
    }
    function dfs(target, g, bound, cr, c, e, lastFace) {
      nodes++;
      const hv = h(target, cr, c, e);
      if (hv === 0) return true;
      if (g + hv > bound || nodes > budget) return false;
      for (const mi of F2L_IDX) {
        const mvf = ALL_MOVES[mi].face;
        if (mvf === lastFace) continue;
        if (lastFace && AXIS[mvf] === AXIS[lastFace] && FACE_ORDER.indexOf(mvf) < FACE_ORDER.indexOf(lastFace)) continue;
        const et = EMOVE[mi], ct = CMOVE[mi];
        const cr2 = [et[cr[0]], et[cr[1]], et[cr[2]], et[cr[3]]];
        const c2 = [ct[c[0]], ct[c[1]], ct[c[2]], ct[c[3]]];
        const e2 = [et[e[0]], et[e[1]], et[e[2]], et[e[3]]];
        path.push(ALL_MOVES[mi]);
        if (dfs(target, g + 1, bound, cr2, c2, e2, mvf)) return true;
        path.pop();
      }
      return false;
    }
    // Iterative deepening across all remaining slots: the first pair found is
    // the one that needs the fewest moves.
    for (let bound = 1; bound <= maxDepth; bound++) {
      for (const target of candidates) {
        path.length = 0;
        if (dfs(target, 0, bound, cross, pc, pe, null)) return { slot: target, moves: path.slice(), nodes };
        if (nodes > budget) return null;
      }
    }
    return null;
  }

  // ---------------------------------------------------------------- 3 & 4. last layer by algorithms
  const AUF = ['', 'U', 'U2', "U'"].map(parse);
  const EO = ['', "F R U R' U' F'", "f R U R' U' f'", "F R U R' U' F' f R U R' U' f'"].map(parse);
  const OCLL = ['', "R U R' U R U2 R'", "R U2 R' U' R U' R'", "F R U R' U' R U R' U' R U R' U' F'",
    "R U2 R2 U' R2 U' R2 U2 R", "R2 D R' U2 R D' R' U2 R'", "r U R' U' r' F R F'", "F' r U R' U' r' F R"].map(parse);
  const PLL = ["R U R' U' R' F R2 U' R' U' R U R' F'", "R U R' F' R U R' U' R' F R2 U' R'", "L' U' L F L' U' L U L F' L2 U L",
    "R U' R' U' R U R D R' U' R D' R' U2 R'", "R2 F R U R U' R' F' R U2 R' U2 R", "x R' U R' D2 R U' R' D2 R2 x'",
    "x R2 D2 R U R' D2 R U' R x'", "M2 U M U2 M' U M2", "M2 U' M U2 M' U' M2", "M2 U M2 U2 M2 U M2",
    "M' U M2 U M2 U M' U2 M2", "F R U' R' U' R U R' F' R U R' U' R' F R F'", "R' U' F' R U R' U' R' F R2 U' R' U' R U R' U R",
    "R' U R' U' y R' F' R2 U' R' U R' F R F y'", "x' L' U L D' L' U' L D L' U' L D' L' U L D x",
    "R U R' U R U R' F' R U R' U' R' F R2 U' R' U2 R U' R'", "R' U R U' R' F' U' F R U R' F R' F' R U' R",
    "R' U' R U D' R2 U R' U R U' R U' R2 D"].map(parse);
  const CP = ['', "R U R' U' R' F R2 U' R' U' R U R' F'", "F R U' R' U' R U R' F' R U R' U' R' F R F'"].map(parse);
  const EP = ['', "M2 U M U2 M' U M2", "M2 U' M U2 M' U' M2", "M2 U M2 U2 M2 U M2", "M' U M2 U M2 U M' U2 M2"].map(parse);

  // Try every combination of the given algorithm lists and keep the shortest
  // one that passes the check.
  function bruteForce(state, lists, ok) {
    let best = null;
    const walk = (i, s, acc) => {
      if (i === lists.length) {
        if (ok(s) && (!best || acc.length < best.length)) best = acc;
        return;
      }
      for (const alg of lists[i]) walk(i + 1, Cube.applyAll(s, alg), acc.concat(alg));
    };
    walk(0, state, []);
    return best;
  }
  const ollDone = s => Cube.CHECKS.oll.test(s) === 0;
  const solvedCheck = s => Cube.CHECKS.solved.test(s) === 0;

  // ---------------------------------------------------------------- solve
  // Re-colour the state so every sticker is named by the face whose centre has
  // its colour. Then face turns alone can solve it, whatever the orientation.
  function normalise(state) {
    const byColour = {};
    Cube.FACES.forEach((f, i) => { byColour[state[Cube.centreOf[f]]] = i; });
    return Uint8Array.from(state, c => byColour[c]);
  }

  function solve(input, opts = {}) {
    if (!tables) build();
    const t0 = now();
    let state = normalise(input);
    const stages = [];
    const run = (moves) => { state = Cube.applyAll(state, moves.map(m => m.mv || m)); };

    const cross = solveCross(state);
    run(cross);
    stages.push({ key: 'cross', moves: cross.map(m => m.mv) });

    const pairs = [];
    const solved = [];
    let remaining = [0, 1, 2, 3];
    // pairs already in place count as solved
    remaining = remaining.filter(i => {
      const s = SLOTS[i];
      const done = CIDX[findRef(state, s.cColours, D)] === s.cHome && EIDX[findRef(state, s.eColours, s.eRef)] === s.eHome;
      if (done) solved.push(i);
      return !done;
    });
    while (remaining.length) {
      const found = solvePair(state, solved, remaining, opts.maxDepth || 12, opts.budget || 4e6);
      if (!found) return { ok: false, reason: 'F2L search gave up' };
      run(found.moves);
      pairs.push({ slot: SLOTS[found.slot].name, moves: found.moves.map(m => m.mv) });
      solved.push(found.slot);
      remaining = remaining.filter(i => i !== found.slot);
    }
    stages.push({ key: 'f2l', pairs, moves: pairs.flatMap(p => p.moves) });

    const oll = bruteForce(state, [AUF, EO, AUF, OCLL], ollDone);
    if (!oll) return { ok: false, reason: 'no OLL found' };
    run(oll);
    stages.push({ key: 'oll', moves: oll });

    let pll = bruteForce(state, [AUF, [[]].concat(PLL), AUF], solvedCheck);
    if (!pll) pll = bruteForce(state, [AUF, CP, AUF, EP, AUF], solvedCheck);
    if (!pll) return { ok: false, reason: 'no PLL found' };
    run(pll);
    stages.push({ key: 'pll', moves: pll });

    return { ok: Cube.CHECKS.solved.test(state) === 0, stages, ms: now() - t0, tableMs: tables.ms };
  }

  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  root.CFOP = {
    solve, warmUp: () => { if (!tables) build(); },
    // shared with the other methods (methods.js)
    lib: { bruteForce, normalise, AUF, OCLL, PLL, CP, EP, ollDone, solvedCheck, ALL_MOVES }
  };
  if (typeof module !== 'undefined') module.exports = root.CFOP;
})(typeof window !== 'undefined' ? window : globalThis);
