/*
 * Four speedcubing methods on one search engine: CFOP (solver.js), Roux, ZZ
 * and Petrus. Each method is a list of stages; each stage is a small goal
 * ("these five pieces in place, using only these turns").
 *
 * The engine works on coordinates, not on the 54 stickers:
 *   e  where one edge's reference sticker is        (24 values)
 *   s  which slot one edge is in, when edges can't flip   (12 values)
 *   c  where one corner's reference sticker is       (24 values)
 *   eo which edges are flipped                       (4096 patterns)
 * Every turn becomes a lookup table per coordinate, so a search step is a
 * handful of array reads.
 *
 * A stage is solved one of two ways:
 *   table   breadth-first search from the goal over the stage's coordinates
 *           gives the exact distance of every position; then we walk downhill.
 *           Used when the whole stage fits (up to about a million positions).
 *   IDA*    iterative-deepening search, pruned by several smaller tables.
 * Both give the fewest turns possible for the stage with the allowed turns.
 *
 * Roux's last six edges use their own table, because middle-slice turns move
 * the centres: 6 edges x flips x centre position x top-layer turn.
 */
(function (root) {
  'use strict';
  const Cube = root.Cube || (typeof require !== 'undefined' ? require('./cube.js') : null);
  const CFOP = root.CFOP || (typeof require !== 'undefined' ? require('./solver.js') : null);
  const LIB = CFOP.lib;
  const LOC = Cube.locations;
  const FI = Object.fromEntries(Cube.FACES.map((f, i) => [f, i]));
  const SOLVED = Cube.solved();
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  // ---------------------------------------------------------------- turns
  const BASES = ['U', 'D', 'R', 'L', 'F', 'B', 'M', 'r'];
  const GM = [];
  for (const b of BASES) for (const sfx of ['', '2', "'"]) {
    const mv = Cube.parseMove(b + sfx);
    GM.push({ name: b + sfx, base: b, mv, perm: Cube.perm(mv) });
  }
  const NM = GM.length;
  const movesOf = bases => GM.map((_, i) => i).filter(i => bases.includes(GM[i].base));
  const ORDER = Object.fromEntries(BASES.map((b, i) => [b, i]));

  // ---------------------------------------------------------------- pieces
  const zeros = l => l.pos.filter(v => v === 0).length;
  const EDGE_LOCS = [], CORNER_LOCS = [];
  LOC.forEach((l, i) => { if (zeros(l) === 1) EDGE_LOCS.push(i); else if (zeros(l) === 0) CORNER_LOCS.push(i); });
  const EIDX = new Int16Array(54).fill(-1), CIDX = new Int16Array(54).fill(-1);
  EDGE_LOCS.forEach((loc, i) => { EIDX[loc] = i; });
  CORNER_LOCS.forEach((loc, i) => { CIDX[loc] = i; });

  // Edge slots. The "primary" sticker of a slot is its top/bottom sticker, or
  // its front/back sticker for the four middle-layer slots. An edge is
  // oriented ("good") when its own primary colour sits on the primary sticker.
  const SLOT_KEYS = [];
  EDGE_LOCS.forEach(i => { const k = LOC[i].pos.join(','); if (!SLOT_KEYS.includes(k)) SLOT_KEYS.push(k); });
  const slotOf = new Int8Array(54).fill(-1), isPrimary = new Uint8Array(54);
  const PRI = [], SEC = [];
  EDGE_LOCS.forEach(i => {
    const l = LOC[i], s = SLOT_KEYS.indexOf(l.pos.join(','));
    slotOf[i] = s;
    isPrimary[i] = l.pos[1] !== 0 ? (l.normal[1] !== 0 ? 1 : 0) : (l.normal[2] !== 0 ? 1 : 0);
    if (isPrimary[i]) PRI[s] = i; else SEC[s] = i;
  });

  const POS = { U: [1, 1], D: [1, -1], R: [0, 1], L: [0, -1], F: [2, 1], B: [2, -1] };
  const posOf = name => { const p = [0, 0, 0]; for (const ch of name) p[POS[ch][0]] = POS[ch][1]; return p; };
  const locAt = (face, pos) => LOC.findIndex(l => l.face === face && l.pos.join(',') === pos.join(','));
  const groups = new Map();
  LOC.forEach((l, i) => { if (zeros(l) < 2) { const k = l.pos.join(','); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); } });
  const PIECES = [...groups.values()];

  // Find where the piece with these colours keeps its reference colour.
  function findRef(state, colours, ref) {
    for (const g of PIECES) {
      if (g.length !== colours.length) continue;
      let all = true;
      for (const c of colours) if (!g.some(i => state[i] === c)) { all = false; break; }
      if (all) return g.find(i => state[i] === ref);
    }
    return -1;
  }
  // A piece by its home, e.g. "DL" or "DLF". Edges are referenced by their
  // primary sticker, corners by their top/bottom sticker.
  function pieceHome(name) {
    const pos = posOf(name);
    const g = groups.get(pos.join(','));
    const colours = g.map(i => SOLVED[i]);
    let refLoc;
    if (g.length === 2) refLoc = PRI[slotOf[g[0]]];
    else refLoc = g.find(i => LOC[i].normal[1] !== 0);
    return { colours, ref: SOLVED[refLoc], refLoc };
  }

  // ---------------------------------------------------------------- coordinate move tables
  const EMT = GM.map(m => Int8Array.from(EDGE_LOCS, loc => EIDX[m.perm[loc]]));
  const CMT = GM.map(m => Int8Array.from(CORNER_LOCS, loc => CIDX[m.perm[loc]]));
  const SMT = GM.map(m => Int8Array.from(PRI, loc => slotOf[m.perm[loc]]));
  const EOMT = GM.map(m => {
    const t = new Uint16Array(4096);
    for (let p = 0; p < 4096; p++) {
      let out = 0;
      for (let s = 0; s < 12; s++) {
        const loc = (p >> s) & 1 ? SEC[s] : PRI[s];
        const nl = m.perm[loc];
        if (!isPrimary[nl]) out |= 1 << slotOf[nl];
      }
      t[p] = out;
    }
    return t;
  });
  const MT = { e: EMT, c: CMT, s: SMT, eo: EOMT };

  // Coordinates: { kind, size, goal, read(state) }
  const coordE = name => { const h = pieceHome(name); return { kind: 'e', size: 24, name, goal: EIDX[h.refLoc], read: st => EIDX[findRef(st, h.colours, h.ref)] }; };
  const coordS = name => { const h = pieceHome(name); return { kind: 's', size: 12, name, goal: slotOf[h.refLoc], read: st => slotOf[findRef(st, h.colours, h.ref)] }; };
  const coordC = name => { const h = pieceHome(name); return { kind: 'c', size: 24, name, goal: CIDX[h.refLoc], read: st => CIDX[findRef(st, h.colours, h.ref)] }; };
  const UD = new Set([FI.U, FI.D]), FB = new Set([FI.F, FI.B]);
  function eoPattern(st) {
    let p = 0;
    for (let s = 0; s < 12; s++) {
      const a = st[PRI[s]], b = st[SEC[s]];
      const ref = UD.has(a) || UD.has(b) ? (UD.has(a) ? a : b) : (FB.has(a) ? a : b);
      if (a !== ref) p |= 1 << s;
    }
    return p;
  }
  const coordEO = () => ({ kind: 'eo', size: 4096, name: 'eo', goal: 0, read: eoPattern });

  // ---------------------------------------------------------------- tables
  // Breadth-first search from the goal over some of a stage's coordinates.
  function buildTable(coords, moves) {
    const k = coords.length, sizes = coords.map(c => c.size), mts = coords.map(c => MT[c.kind]);
    let N = 1;
    for (const s of sizes) N *= s;
    const dist = new Int8Array(N).fill(-1);
    const enc = v => { let x = 0; for (let i = 0; i < k; i++) x = x * sizes[i] + v[i]; return x; };
    const start = enc(coords.map(c => c.goal));
    dist[start] = 0;
    let frontier = [start], depth = 0, count = 1;
    const vals = new Int32Array(k);
    while (frontier.length) {
      const next = [];
      for (const x0 of frontier) {
        let x = x0;
        for (let i = k - 1; i >= 0; i--) { vals[i] = x % sizes[i]; x = (x - vals[i]) / sizes[i]; }
        for (const m of moves) {
          let y = 0;
          for (let i = 0; i < k; i++) y = y * sizes[i] + mts[i][m][vals[i]];
          if (dist[y] < 0) { dist[y] = depth + 1; next.push(y); count++; }
        }
      }
      frontier = next;
      depth++;
    }
    return { sizes, dist, count, depth: depth - 1 };
  }

  // A stage: coordinates, allowed turns, and the pruning tables (each a list
  // of coordinate positions). With one table covering everything, solving is
  // a walk downhill; otherwise IDA*.
  function makeStage(spec) {
    const st = { ...spec, moves: movesOf(spec.turns), built: null, buildMs: 0 };
    st.build = () => {
      if (st.built) return;
      const t0 = now();
      st.built = spec.tables.map(idx => ({ idx, ...shareTable(idx.map(i => st.coords[i]), st.moves, spec.turns) }));
      st.buildMs = now() - t0;
    };
    return st;
  }
  const tableCache = new Map();
  function shareTable(coords, moves, turns) {
    const key = coords.map(c => c.kind + ':' + c.name).join('|') + '#' + turns.join('');
    if (!tableCache.has(key)) tableCache.set(key, buildTable(coords, moves));
    return tableCache.get(key);
  }
  function tIndex(t, v) {
    let x = 0;
    for (let i = 0; i < t.idx.length; i++) x = x * t.sizes[i] + v[t.idx[i]];
    return x;
  }
  function heuristic(st, v) {
    let h = 0;
    for (const t of st.built) { const d = t.dist[tIndex(t, v)]; if (d < 0) return 99; if (d > h) h = d; }
    return h;
  }
  function stepVals(st, v, m) {
    return v.map((x, i) => MT[st.coords[i].kind][m][x]);
  }
  function allowed(m, last) {
    if (last < 0) return true;
    const a = GM[m], b = GM[last];
    if (a.base === b.base) return false;
    // turns about the same axis commute: only try them in one order
    if (a.mv.axis === b.mv.axis && ORDER[a.base] < ORDER[b.base]) return false;
    return true;
  }

  function solveStage(st, state, budget = 3e6) {
    st.build();
    let v = st.coords.map(c => c.read(state));
    if (v.some(x => x < 0 || x === undefined)) throw new Error('piece not found in stage ' + st.key);
    const path = [];
    if (st.built.length === 1 && st.built[0].idx.length === st.coords.length) {
      // exact table: walk downhill
      const t = st.built[0];
      let d = t.dist[tIndex(t, v)];
      if (d < 0) return null;
      while (d > 0) {
        let moved = false;
        for (const m of st.moves) {
          const w = stepVals(st, v, m);
          if (t.dist[tIndex(t, w)] === d - 1) { v = w; d--; path.push(m); moved = true; break; }
        }
        if (!moved) return null;
      }
      return path.map(m => GM[m].mv);
    }
    // IDA*
    let nodes = 0;
    const dfs = (v, g, bound, last) => {
      nodes++;
      const h = heuristic(st, v);
      if (h === 0) return true;
      if (g + h > bound || nodes > budget) return false;
      for (const m of st.moves) {
        if (!allowed(m, last)) continue;
        path.push(m);
        if (dfs(stepVals(st, v, m), g + 1, bound, m)) return true;
        path.pop();
      }
      return false;
    };
    for (let bound = heuristic(st, v); bound <= (st.maxDepth || 14); bound++) {
      path.length = 0;
      if (dfs(v, 0, bound, -1)) return path.map(m => GM[m].mv);
      if (nodes > budget) return null;
    }
    return null;
  }

  // ---------------------------------------------------------------- Roux: last six edges
  const LSE = (() => {
    const slots = ['UF', 'UL', 'UB', 'UR', 'DF', 'DB'].map(n => slotOf[PRI[SLOT_KEYS.indexOf(posOf(n).join(','))]]);
    const homes = ['UF', 'UL', 'UB', 'UR', 'DF', 'DB'].map(pieceHome);
    const locIdx = new Int8Array(54).fill(-1), LOCS = [];
    slots.forEach((s, j) => { locIdx[PRI[s]] = j * 2; locIdx[SEC[s]] = j * 2 + 1; LOCS[j * 2] = PRI[s]; LOCS[j * 2 + 1] = SEC[s]; });
    const CENTRES = ['U', 'F', 'D', 'B'].map(f => Cube.centreOf[f]);
    const cenIdx = new Int8Array(54).fill(-1); CENTRES.forEach((l, i) => { cenIdx[l] = i; });
    const UCORN = ['UFR', 'UFL', 'UBL', 'UBR'].map(n => locAt('U', posOf(n)));
    const corIdx = new Int8Array(54).fill(-1); UCORN.forEach((l, i) => { corIdx[l] = i; });
    const corner = pieceHome('UFR');
    const moves = movesOf(['M', 'U']);
    const ET = moves.map(m => Int8Array.from(LOCS, l => locIdx[GM[m].perm[l]]));
    const CT = moves.map(m => Int8Array.from(CENTRES, l => cenIdx[GM[m].perm[l]]));
    const KT = moves.map(m => Int8Array.from(UCORN, l => corIdx[GM[m].perm[l]]));
    const FACT = [120, 24, 6, 2, 1, 1];
    const N = 720 * 64 * 16;
    const encode = (slot, ori, c, k) => {
      let r = 0, o = 0;
      for (let i = 0; i < 6; i++) {
        let smaller = 0;
        for (let j = i + 1; j < 6; j++) if (slot[j] < slot[i]) smaller++;
        r += smaller * FACT[i];
        o |= ori[i] << i;
      }
      return ((r * 64 + o) * 4 + c) * 4 + k;
    };
    const decode = (x, slot, ori) => {
      const k = x % 4; x = (x - k) / 4;
      const c = x % 4; x = (x - c) / 4;
      const o = x % 64; let r = (x - o) / 64;
      const left = [0, 1, 2, 3, 4, 5];
      for (let i = 0; i < 6; i++) { const d = Math.floor(r / FACT[i]); r -= d * FACT[i]; slot[i] = left.splice(d, 1)[0]; ori[i] = (o >> i) & 1; }
      return [c, k];
    };
    const apply = (slot, ori, c, k, mi, s2, o2) => {
      for (let i = 0; i < 6; i++) { const nl = ET[mi][slot[i] * 2 + ori[i]]; s2[i] = nl >> 1; o2[i] = nl & 1; }
      return [CT[mi][c], KT[mi][k]];
    };
    let dist = null, buildMs = 0;
    const goal = () => encode([0, 1, 2, 3, 4, 5], [0, 0, 0, 0, 0, 0], 0, corIdx[corner.refLoc]);
    function build() {
      if (dist) return;
      const t0 = now();
      dist = new Int8Array(N).fill(-1);
      const g = goal();
      dist[g] = 0;
      let frontier = [g], depth = 0;
      const slot = new Int8Array(6), ori = new Int8Array(6), s2 = new Int8Array(6), o2 = new Int8Array(6);
      while (frontier.length) {
        const next = [];
        for (const x of frontier) {
          const [c, k] = decode(x, slot, ori);
          for (let mi = 0; mi < moves.length; mi++) {
            const [c2, k2] = apply(slot, ori, c, k, mi, s2, o2);
            const y = encode(s2, o2, c2, k2);
            if (dist[y] < 0) { dist[y] = depth + 1; next.push(y); }
          }
        }
        frontier = next;
        depth++;
      }
      buildMs = now() - t0;
    }
    function solve(state) {
      build();
      let slot = new Int8Array(6), ori = new Int8Array(6);
      homes.forEach((h, i) => { const l = locIdx[findRef(state, h.colours, h.ref)]; slot[i] = l >> 1; ori[i] = l & 1; });
      let c = 0;
      for (let i = 0; i < 4; i++) if (state[CENTRES[i]] === FI.U) c = i;
      let k = corIdx[findRef(state, corner.colours, corner.ref)];
      if (k < 0) return null;
      let x = encode(slot, ori, c, k), d = dist[x];
      if (d < 0) return null;
      const path = [];
      let last = -1;
      while (d > 0) {
        let moved = false;
        for (let mi = 0; mi < moves.length; mi++) {
          if (last >= 0 && GM[moves[mi]].base === GM[moves[last]].base) continue;
          const s2 = new Int8Array(6), o2 = new Int8Array(6);
          const [c2, k2] = apply(slot, ori, c, k, mi, s2, o2);
          const y = encode(s2, o2, c2, k2);
          if (dist[y] === d - 1) { slot = s2; ori = o2; c = c2; k = k2; d--; path.push(GM[moves[mi]].mv); last = mi; moved = true; break; }
        }
        if (!moved) return null;
      }
      return path;
    }
    return { solve, build, get ms() { return buildMs; } };
  })();

  // ---------------------------------------------------------------- stage definitions
  const ALL18 = ['U', 'D', 'R', 'L', 'F', 'B'];
  const ST = {
    // Roux
    rouxFB: makeStage({ key: 'fb', turns: ALL18, maxDepth: 12,
      coords: ['DL', 'FL', 'BL'].map(coordE).concat(['DLF', 'DLB'].map(coordC)),
      tables: [[0, 1, 2, 3], [0, 1, 2, 4], [1, 2, 3, 4]] }),
    rouxSB: makeStage({ key: 'sb', turns: ['R', 'r', 'U', 'M'],
      coords: ['DR', 'FR', 'BR'].map(coordE).concat(['DRF', 'DRB'].map(coordC)),
      tables: [[0, 1, 2, 3, 4]] }),
    // ZZ
    zzEOLine: makeStage({ key: 'eoline', turns: ALL18,
      coords: [coordEO(), coordS('DF'), coordS('DB')], tables: [[0, 1, 2]] }),
    zzLeft: makeStage({ key: 'lb', turns: ['L', 'U', 'R'],
      coords: ['DL', 'FL', 'BL'].map(coordS).concat(['DLF', 'DLB'].map(coordC)), tables: [[0, 1, 2, 3, 4]] }),
    rightRU: makeStage({ key: 'rb', turns: ['R', 'U'],
      coords: ['DR', 'FR', 'BR'].map(coordS).concat(['DRF', 'DRB'].map(coordC)), tables: [[0, 1, 2, 3, 4]] }),
    // Petrus
    pet222: makeStage({ key: 'b222', turns: ALL18,
      coords: ['DL', 'DB', 'BL'].map(coordE).concat([coordC('DLB')]), tables: [[0, 1, 2, 3]] }),
    pet223: makeStage({ key: 'b223', turns: ['R', 'U', 'F'],
      coords: ['DF', 'FL'].map(coordE).concat([coordC('DLF')]), tables: [[0, 1, 2]] }),
    petEO: makeStage({ key: 'eo', turns: ['R', 'U', 'F'], maxDepth: 14,
      coords: [coordEO()].concat(['DF', 'FL'].map(coordE), [coordC('DLF')]), tables: [[0], [1, 2, 3]] })
  };

  // ---------------------------------------------------------------- last layer helpers
  const U_CORNER_STICKERS = LOC.map((l, i) => i).filter(i => LOC[i].pos[1] === 1 && zeros(LOC[i]) === 0);
  // both side blocks (and their centres) plus the top corners, exactly in place
  const CMLL_STICKERS = LOC.map((l, i) => i).filter(i => (Math.abs(LOC[i].pos[0]) === 1 && LOC[i].pos[1] <= 0) || U_CORNER_STICKERS.includes(i));
  const topCornersDone = s => CMLL_STICKERS.every(i => s[i] === SOLVED[i]);
  const topCornersOriented = s => U_CORNER_STICKERS.every(i => LOC[i].face !== 'U' || s[i] === FI.U);

  // CMLL in two looks: twist the corners (OCLL), then place them with any
  // PLL recipe (edges don't matter yet). Shortest combination wins.
  // Short corner recipes that keep both blocks but may disturb top edges
  // (fine in Roux, because the last step fixes the edges anyway).
  const parseAlg = t => t.split(/\s+/).map(Cube.parseMove);
  const CORNER_EXTRA = ["R U' L' U R' U' L", "L' U R U' L U R'", "F R U' R' U' R U R' F'", "F R U R' U' F'",
    "R U R' U' R' F R F'", "R' U' R U R B' R' B", "R U2 R' U' R U2 L' U R' U' L", "L' U2 L U L' U2 R U' L U R'"].map(parseAlg);
  function cmll(state) {
    let best = null;
    for (const a of LIB.AUF) for (const o of LIB.OCLL.concat(CORNER_EXTRA)) {
      const first = a.concat(o);
      const s1 = Cube.applyAll(state, first);
      if (!topCornersOriented(s1)) continue;
      for (const b of LIB.AUF) {
        const s2 = Cube.applyAll(s1, b);
        for (const p of [[]].concat(LIB.PLL, CORNER_EXTRA)) {
          const s3 = Cube.applyAll(s2, p);
          for (const c of LIB.AUF) {
            const len = first.length + b.length + p.length + c.length;
            if (best && len >= best.length) continue;
            if (topCornersDone(Cube.applyAll(s3, c))) best = first.concat(b, p, c);
          }
        }
      }
    }
    return best;
  }
  // Edges already oriented: OLL only twists corners.
  const ocllOnly = s => LIB.bruteForce(s, [LIB.AUF, LIB.OCLL], LIB.ollDone);
  function pll(s) {
    return LIB.bruteForce(s, [LIB.AUF, [[]].concat(LIB.PLL), LIB.AUF], LIB.solvedCheck)
      || LIB.bruteForce(s, [LIB.AUF, LIB.CP, LIB.AUF, LIB.EP, LIB.AUF], LIB.solvedCheck);
  }

  // ---------------------------------------------------------------- methods
  // Each stage: key, name, plain words, the Kubus check that proves it, a
  // name for the generated program, and the turns it is allowed to use.
  const INFO = {
    cfop: { name: 'CFOP', by: 'Jessica Fridrich and others', short: 'The most popular method: cross, pairs, then the top layer in two steps.',
      stages: [
        { key: 'cross', name: 'Cross', plain: 'Make a plus sign on the bottom, each edge matching its side.', check: 'cross', let: 'make_cross' },
        { key: 'f2l', name: 'First two layers', plain: 'Pair each bottom corner with its edge and drop the pair into its slot. Four pairs.', check: 'f2l', let: 'pair' },
        { key: 'oll', name: 'Top colour (OLL)', plain: 'Make the top face one colour with standard recipes.', check: 'oll', let: 'top_colour' },
        { key: 'pll', name: 'Top layer (PLL)', plain: 'Move the top pieces to their places.', check: 'solved', let: 'top_layer' }] },
    roux: { name: 'Roux', by: 'Gilles Roux', short: 'Two side blocks, the top corners, then six edges with middle-slice turns. Few turns.',
      stages: [
        { key: 'fb', name: 'First block', plain: 'Build a 1×2×3 block on the left side.', check: 'first_block', let: 'left_block' },
        { key: 'sb', name: 'Second block', plain: 'Build the matching right block, using only right, top and middle-slice turns.', check: 'two_blocks', let: 'right_block' },
        { key: 'cmll', name: 'Top corners (CMLL)', plain: 'Solve the four top corners. The edges can stay messy.', check: 'cmll', let: 'top_corners' },
        { key: 'lse', name: 'Last six edges', plain: 'Finish with only top and middle-slice turns.', check: 'solved', let: 'last_six_edges' }] },
    zz: { name: 'ZZ', by: 'Zbigniew Zborowski', short: 'Flip every edge the right way first, so the rest needs no front or back turns.',
      stages: [
        { key: 'eoline', name: 'EOLine', plain: 'Flip every edge the right way and put the front and back bottom edges in place.', check: 'eoline', let: 'orient_edges' },
        { key: 'lb', name: 'Left block', plain: 'Build the left 1×2×3 block with left, right and top turns only.', check: 'first_block', let: 'left_block' },
        { key: 'rb', name: 'Right block', plain: 'Build the right block with right and top turns only.', check: 'f2l', let: 'right_block' },
        { key: 'oll', name: 'Top colour (OCLL)', plain: 'The top edges are already flipped right, so only the corners need twisting.', check: 'oll', let: 'top_colour' },
        { key: 'pll', name: 'Top layer (PLL)', plain: 'Move the top pieces to their places.', check: 'solved', let: 'top_layer' }] },
    petrus: { name: 'Petrus', by: 'Lars Petrus', short: 'Grow one block step by step, fix the flipped edges, then finish with two faces.',
      stages: [
        { key: 'b222', name: '2×2×2 block', plain: 'Build a small 2×2×2 block at the back-left-bottom corner.', check: 'block_222', let: 'small_block' },
        { key: 'b223', name: '2×2×3 block', plain: 'Grow it to 2×2×3 without breaking it: right, top and front turns only.', check: 'block_223', let: 'big_block' },
        { key: 'eo', name: 'Fix the edges', plain: 'Flip the "bad" edges, so the rest can be done with right and top turns.', check: 'eo', let: 'fix_edges' },
        { key: 'f2l', name: 'Finish two layers', plain: 'Complete the first two layers with only right and top turns.', check: 'f2l', let: 'finish_f2l' },
        { key: 'oll', name: 'Top colour (OCLL)', plain: 'Only the top corners need twisting, because the edges are fixed.', check: 'oll', let: 'top_colour' },
        { key: 'pll', name: 'Top layer (PLL)', plain: 'Move the top pieces to their places.', check: 'solved', let: 'top_layer' }] }
  };
  const ORDER_OF_METHODS = ['cfop', 'roux', 'zz', 'petrus'];

  function runStages(input, plan) {
    const t0 = now();
    let state = LIB.normalise(input);
    const stages = [];
    for (const [key, fn] of plan) {
      const moves = fn(state);
      if (!moves) return { ok: false, reason: `stage ${key} failed`, stages };
      state = Cube.applyAll(state, moves);
      stages.push({ key, moves });
    }
    return { ok: Cube.CHECKS.solved.test(state) === 0, stages, ms: now() - t0 };
  }

  const SOLVERS = {
    cfop(input) {
      const r = CFOP.solve(input);
      if (!r.ok) return r;
      return { ok: true, ms: r.ms, stages: r.stages.map(st => st.key === 'f2l'
        ? { key: 'f2l', moves: st.moves, parts: st.pairs.map((p, i) => ({ moves: p.moves, label: `pair ${i + 1} of ${st.pairs.length}`, note: p.slot })) }
        : { key: st.key, moves: st.moves }) };
    },
    roux: input => runStages(input, [
      ['fb', s => solveStage(ST.rouxFB, s)],
      ['sb', s => solveStage(ST.rouxSB, s)],
      ['cmll', cmll],
      ['lse', s => LSE.solve(s)]]),
    zz: input => runStages(input, [
      ['eoline', s => solveStage(ST.zzEOLine, s)],
      ['lb', s => solveStage(ST.zzLeft, s)],
      ['rb', s => solveStage(ST.rightRU, s)],
      ['oll', ocllOnly],
      ['pll', pll]]),
    petrus: input => runStages(input, [
      ['b222', s => solveStage(ST.pet222, s)],
      ['b223', s => solveStage(ST.pet223, s)],
      ['eo', s => solveStage(ST.petEO, s)],
      ['f2l', s => solveStage(ST.rightRU, s)],
      ['oll', ocllOnly],
      ['pll', pll]])
  };

  // Turn counts: "turns" counts every face or middle-slice turn once and
  // whole-cube rotations not at all (STM); HTM counts a slice turn as two.
  function count(moves) {
    const turns = moves.filter(m => m.q && m.mask !== 7);
    return { stm: turns.length, htm: turns.reduce((n, m) => n + (m.mask === 2 ? 2 : 1), 0) };
  }

  function solve(method, input) {
    const r = SOLVERS[method](input);
    if (!r.ok) return { method, ok: false, reason: r.reason || 'failed' };
    const all = r.stages.flatMap(s => s.moves);
    return { method, ok: true, stages: r.stages, ms: r.ms, ...count(all), moves: all };
  }

  function compare(input) {
    const results = ORDER_OF_METHODS.map(m => {
      try { return solve(m, input); } catch (err) { return { method: m, ok: false, reason: String(err.message || err) }; }
    });
    const ok = results.filter(r => r.ok);
    const best = ok.length ? ok.reduce((a, b) => (b.stm < a.stm || (b.stm === a.stm && b.htm < a.htm) ? b : a)) : null;
    const quickest = ok.length ? ok.reduce((a, b) => (b.ms < a.ms ? b : a)) : null;
    return { results, best: best && best.method, quickest: quickest && quickest.method };
  }

  // Build every table (about a second the first time).
  function warmUp(method) {
    const which = method ? [method] : ORDER_OF_METHODS;
    const t0 = now();
    for (const m of which) {
      if (m === 'cfop') CFOP.warmUp();
      if (m === 'roux') { ST.rouxFB.build(); ST.rouxSB.build(); LSE.build(); }
      if (m === 'zz') { ST.zzEOLine.build(); ST.zzLeft.build(); ST.rightRU.build(); }
      if (m === 'petrus') { ST.pet222.build(); ST.pet223.build(); ST.petEO.build(); ST.rightRU.build(); }
    }
    return now() - t0;
  }

  // The same work in small pieces, so a page can build the tables while idle.
  const warmSteps = [() => CFOP.warmUp(), () => ST.zzEOLine.build(), () => ST.zzLeft.build(), () => ST.rightRU.build(),
    () => ST.pet222.build(), () => ST.pet223.build(), () => ST.petEO.build(), () => ST.rouxFB.build(), () => ST.rouxSB.build(), () => LSE.build()];

  root.Methods = { INFO, ORDER: ORDER_OF_METHODS, solve, compare, warmUp, warmSteps, count,
    _debug: { ST, LSE, tableCache, eoPattern } };
  if (typeof module !== 'undefined') module.exports = root.Methods;
})(typeof window !== 'undefined' ? window : globalThis);
