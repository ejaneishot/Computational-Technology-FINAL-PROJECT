/*
 * This file handles the Roux, ZZ and Petrus solving methods.
 * CFOP is in solver.js. All methods share the same search helpers.
 *
 * The search uses small numbers for important pieces instead of the full
 * 54-sticker cube. This makes it faster. It uses tables or step-by-step
 * searching to find a short solution: a breadth-first search (BFS) table
 * when a stage is small enough, otherwise IDA* search with pruning tables.
 */
// Wrapped in a function so our variables stay private. Only window.Methods is shared at the end.
(function (root) {
  // strict mode: turns silent mistakes into errors
  'use strict';
  // the cube model (cube.js), from the page or loaded with require() in Node
  const Cube = root.Cube || (typeof require !== 'undefined' ? require('./cube.js') : null);
  // the CFOP solver (solver.js); we reuse it and its last-layer helpers
  const CFOP = root.CFOP || (typeof require !== 'undefined' ? require('./solver.js') : null);
  // shared helpers from solver.js: bruteForce, the OLL/PLL algorithm lists, and so on
  const LIB = CFOP.lib;
  // the 54 sticker places
  const LOC = Cube.locations;
  // face letter -> face number (U = 0, R = 1, ...)
  const FI = Object.fromEntries(Cube.FACES.map((f, i) => [f, i]));
  // a solved cube, used to read the home colours of pieces
  const SOLVED = Cube.solved();
  // a millisecond clock that works in the browser and in Node
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  // ---------------------------------------------------------------- turns
  // The turns our searches may use: the 6 faces, the M slice (Roux) and the wide r turn (Roux).
  const BASES = ['U', 'D', 'R', 'L', 'F', 'B', 'M', 'r'];
  // GM = every turn: each base in 3 ways (normal, 2, ')
  const GM = [];
  for (const b of BASES) for (const sfx of ['', '2', "'"]) {
    // turn the text into a move object
    const mv = Cube.parseMove(b + sfx);
    // keep its name, its base letter, the move and its sticker table together
    GM.push({ name: b + sfx, base: b, mv, perm: Cube.perm(mv) });
  }
  // how many turns there are (24)
  const NM = GM.length;
  // the numbers of the turns that use the given base letters, e.g. movesOf(['R', 'U'])
  const movesOf = bases => GM.map((_, i) => i).filter(i => bases.includes(GM[i].base));
  // a fixed order of base letters, used to skip duplicate orders of turns on the same axis
  const ORDER = Object.fromEntries(BASES.map((b, i) => [b, i]));

  // ---------------------------------------------------------------- pieces
  // how many of x, y, z are 0: 1 = edge sticker, 0 = corner sticker
  const zeros = l => l.pos.filter(v => v === 0).length;
  // EDGE_LOCS and CORNER_LOCS: the 24 edge sticker places and the 24 corner sticker places
  const EDGE_LOCS = [], CORNER_LOCS = [];
  LOC.forEach((l, i) => { if (zeros(l) === 1) EDGE_LOCS.push(i); else if (zeros(l) === 0) CORNER_LOCS.push(i); });
  // EIDX and CIDX: sticker number (0..53) -> its place in those lists (0..23), or -1
  const EIDX = new Int16Array(54).fill(-1), CIDX = new Int16Array(54).fill(-1);
  EDGE_LOCS.forEach((loc, i) => { EIDX[loc] = i; });
  CORNER_LOCS.forEach((loc, i) => { CIDX[loc] = i; });

  // Edge slots store where one edge belongs and whether it is oriented correctly.
  // SLOT_KEYS: the 12 edge positions, as text like "0,1,1"
  const SLOT_KEYS = [];
  // collect each edge position once
  EDGE_LOCS.forEach(i => { const k = LOC[i].pos.join(','); if (!SLOT_KEYS.includes(k)) SLOT_KEYS.push(k); });
  // slotOf = which of the 12 slots a sticker is in; isPrimary = 1 if it is the edge's primary sticker
  const slotOf = new Int8Array(54).fill(-1), isPrimary = new Uint8Array(54);
  // PRI[s] and SEC[s]: the primary and secondary sticker of slot s
  const PRI = [], SEC = [];
  // fill in the tables above for every edge sticker
  EDGE_LOCS.forEach(i => {
    // the sticker's place and its slot number
    const l = LOC[i], s = SLOT_KEYS.indexOf(l.pos.join(','));
    slotOf[i] = s;
    // Primary sticker: the U/D sticker on top and bottom edges, the F/B sticker on middle edges
    // (the same rule as in cube.js, used for edge orientation).
    isPrimary[i] = l.pos[1] !== 0 ? (l.normal[1] !== 0 ? 1 : 0) : (l.normal[2] !== 0 ? 1 : 0);
    if (isPrimary[i]) PRI[s] = i; else SEC[s] = i;
  });

  // Lets us name a piece by its faces, e.g. "DL" = the edge between D and L. Each letter sets one axis.
  const POS = { U: [1, 1], D: [1, -1], R: [0, 1], L: [0, -1], F: [2, 1], B: [2, -1] };
  // "DLF" -> position [-1, -1, 1]
  const posOf = name => { const p = [0, 0, 0]; for (const ch of name) p[POS[ch][0]] = POS[ch][1]; return p; };
  // finds the sticker on a given face at a given position
  const locAt = (face, pos) => LOC.findIndex(l => l.face === face && l.pos.join(',') === pos.join(','));
  // group the edge and corner stickers by the position of their piece
  const groups = new Map();
  LOC.forEach((l, i) => { if (zeros(l) < 2) { const k = l.pos.join(','); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); } });
  // every edge and corner piece, as a list of sticker numbers
  const PIECES = [...groups.values()];

  // Find where the piece with these colours keeps its reference colour.
  // Returns the sticker place where the piece with these colours shows the colour "ref".
  function findRef(state, colours, ref) {
    // look at every piece
    for (const g of PIECES) {
      // wrong size (edge vs corner)
      if (g.length !== colours.length) continue;
      // does it have all the colours we want?
      let all = true;
      for (const c of colours) if (!g.some(i => state[i] === c)) { all = false; break; }
      // found it
      if (all) return g.find(i => state[i] === ref);
    }
    // not found (should not happen on a real cube)
    return -1;
  }
  // A piece by its home, e.g. "DL" or "DLF". Edges are referenced by their
  // primary sticker, corners by their top/bottom sticker.
  // Looks up a piece's colours and the sticker we follow for it, on a solved cube.
  function pieceHome(name) {
    // the piece's position
    const pos = posOf(name);
    // its stickers
    const g = groups.get(pos.join(','));
    // its colours on a solved cube
    const colours = g.map(i => SOLVED[i]);
    // the sticker we follow
    let refLoc;
    // an edge: follow its primary sticker
    if (g.length === 2) refLoc = PRI[slotOf[g[0]]];
    // a corner: follow its top or bottom sticker
    else refLoc = g.find(i => LOC[i].normal[1] !== 0);
    return { colours, ref: SOLVED[refLoc], refLoc };
  }

  // ---------------------------------------------------------------- coordinate move tables
  // Coordinate move tables: for each turn, where each small number goes.
  // EMT: edge sticker place (0..23) -> new edge sticker place (position AND flip)
  const EMT = GM.map(m => Int8Array.from(EDGE_LOCS, loc => EIDX[m.perm[loc]]));
  // CMT: corner sticker place (0..23) -> new corner sticker place (position AND twist)
  const CMT = GM.map(m => Int8Array.from(CORNER_LOCS, loc => CIDX[m.perm[loc]]));
  // SMT: edge slot (0..11) -> new edge slot (position only, the flip is ignored)
  const SMT = GM.map(m => Int8Array.from(PRI, loc => slotOf[m.perm[loc]]));
  // EOMT: the flip pattern of all 12 edges (a 12-bit number, 4096 values) -> the new pattern.
  // Bit s is 1 when the edge in slot s is flipped.
  const EOMT = GM.map(m => {
    // one entry for each of the 4096 patterns
    const t = new Uint16Array(4096);
    // for every pattern...
    for (let p = 0; p < 4096; p++) {
      // ...build the pattern after the turn
      let out = 0;
      // for each slot:
      for (let s = 0; s < 12; s++) {
        // the sticker that holds the edge's main colour (secondary if this edge is flipped)
        const loc = (p >> s) & 1 ? SEC[s] : PRI[s];
        // where that sticker goes after the turn
        const nl = m.perm[loc];
        // if it lands on a secondary sticker, the edge in its new slot is flipped
        if (!isPrimary[nl]) out |= 1 << slotOf[nl];
      }
      t[p] = out;
    }
    return t;
  });
  // the move tables by coordinate kind
  const MT = { e: EMT, c: CMT, s: SMT, eo: EOMT };

  // Coordinates: { kind, size, goal, read(state) }
  // coordE: one edge, tracked by position and flip (24 values)
  const coordE = name => { const h = pieceHome(name); return { kind: 'e', size: 24, name, goal: EIDX[h.refLoc], read: st => EIDX[findRef(st, h.colours, h.ref)] }; };
  // coordS: one edge, tracked by position only (12 values). Used after the edges are already oriented.
  const coordS = name => { const h = pieceHome(name); return { kind: 's', size: 12, name, goal: slotOf[h.refLoc], read: st => slotOf[findRef(st, h.colours, h.ref)] }; };
  // coordC: one corner, tracked by position and twist (24 values)
  const coordC = name => { const h = pieceHome(name); return { kind: 'c', size: 24, name, goal: CIDX[h.refLoc], read: st => CIDX[findRef(st, h.colours, h.ref)] }; };
  // the top/bottom colours and the front/back colours (for edge orientation)
  const UD = new Set([FI.U, FI.D]), FB = new Set([FI.F, FI.B]);
  // Reads the flip pattern of all 12 edges from the cube (same rule as badEdges in cube.js).
  function eoPattern(st) {
    // the pattern being built
    let p = 0;
    // for each slot
    for (let s = 0; s < 12; s++) {
      // the colours on its primary and secondary sticker
      const a = st[PRI[s]], b = st[SEC[s]];
      // the edge's main colour: its U/D colour if it has one, otherwise its F/B colour
      const ref = UD.has(a) || UD.has(b) ? (UD.has(a) ? a : b) : (FB.has(a) ? a : b);
      // the main colour is not on the primary sticker: the edge is flipped
      if (a !== ref) p |= 1 << s;
    }
    return p;
  }
  // coordEO: the flip pattern of all 12 edges (4096 values). The goal is 0 = no edge flipped.
  const coordEO = () => ({ kind: 'eo', size: 4096, name: 'eo', goal: 0, read: eoPattern });

  // ---------------------------------------------------------------- tables
  // Breadth-first search from the goal over some of a stage's coordinates.
  // coords = the coordinates this table covers, moves = the turns allowed
  function buildTable(coords, moves) {
    // k = how many coordinates, sizes = how many values each has, mts = their move tables
    const k = coords.length, sizes = coords.map(c => c.size), mts = coords.map(c => MT[c.kind]);
    // N = the number of entries (all sizes multiplied)
    let N = 1;
    for (const s of sizes) N *= s;
    // the distance from the goal for each entry; -1 = not reached yet
    const dist = new Int8Array(N).fill(-1);
    // pack the coordinate values into one number (like digits with different bases)
    const enc = v => { let x = 0; for (let i = 0; i < k; i++) x = x * sizes[i] + v[i]; return x; };
    // the goal position
    const start = enc(coords.map(c => c.goal));
    dist[start] = 0;
    // frontier = the positions found in the last round, depth = their distance
    let frontier = [start], depth = 0, count = 1;
    // the unpacked values, reused to save memory
    const vals = new Int32Array(k);
    // BFS: one round per distance, until nothing new is found
    while (frontier.length) {
      const next = [];
      // for each position found in the last round
      for (const x0 of frontier) {
        let x = x0;
        // unpack it into its coordinate values
        for (let i = k - 1; i >= 0; i--) { vals[i] = x % sizes[i]; x = (x - vals[i]) / sizes[i]; }
        // try every allowed turn
        for (const m of moves) {
          let y = 0;
          // pack the new values
          for (let i = 0; i < k; i++) y = y * sizes[i] + mts[i][m][vals[i]];
          // first time reached: one turn further away
          if (dist[y] < 0) { dist[y] = depth + 1; next.push(y); count++; }
        }
      }
      frontier = next;
      depth++;
    }
    // the table, how many positions it reached, and the deepest distance
    return { sizes, dist, count, depth: depth - 1 };
  }

  // A stage: coordinates, allowed turns, and the pruning tables (each a list
  // of coordinate positions). With one table covering everything, solving is
  // a walk downhill; otherwise IDA*.
  // spec = { key, turns, coords, tables, maxDepth } (see the stage definitions further down)
  function makeStage(spec) {
    // moves = the allowed turns, built = the tables (built the first time they are needed)
    const st = { ...spec, moves: movesOf(spec.turns), built: null, buildMs: 0 };
    // builds this stage's tables, once
    st.build = () => {
      // already built
      if (st.built) return;
      const t0 = now();
      // one pruning table for each list of coordinate numbers in spec.tables
      st.built = spec.tables.map(idx => ({ idx, ...shareTable(idx.map(i => st.coords[i]), st.moves, spec.turns) }));
      // how long it took
      st.buildMs = now() - t0;
    };
    return st;
  }
  // Tables are shared between stages: the right-block table is used by both ZZ and Petrus.
  const tableCache = new Map();
  // returns the table for these coordinates and turns, building it only the first time
  function shareTable(coords, moves, turns) {
    // a text key that describes the table
    const key = coords.map(c => c.kind + ':' + c.name).join('|') + '#' + turns.join('');
    if (!tableCache.has(key)) tableCache.set(key, buildTable(coords, moves));
    return tableCache.get(key);
  }
  // the index of a position in one table (only the coordinates that table covers)
  function tIndex(t, v) {
    let x = 0;
    for (let i = 0; i < t.idx.length; i++) x = x * t.sizes[i] + v[t.idx[i]];
    return x;
  }
  // the IDA* estimate: the biggest distance found in any of the stage's tables
  function heuristic(st, v) {
    let h = 0;
    // -1 means "cannot be reached with these turns", so return a huge number (99)
    for (const t of st.built) { const d = t.dist[tIndex(t, v)]; if (d < 0) return 99; if (d > h) h = d; }
    return h;
  }
  // the coordinate values after turn m
  function stepVals(st, v, m) {
    return v.map((x, i) => MT[st.coords[i].kind][m][x]);
  }
  // Should we try turn m right after turn "last"? Skips turns that only repeat work.
  function allowed(m, last) {
    // the first turn: anything is fine
    if (last < 0) return true;
    const a = GM[m], b = GM[last];
    // the same base twice (R then R2) is the same as one turn, which is tried anyway
    if (a.base === b.base) return false;
    // turns about the same axis commute: only try them in one order
    if (a.mv.axis === b.mv.axis && ORDER[a.base] < ORDER[b.base]) return false;
    return true;
  }

  // Solves one stage: finds the fewest allowed turns that bring every coordinate to its goal.
  // budget = the most positions to look at before giving up.
  function solveStage(st, state, budget = 3e6) {
    // build the tables the first time
    st.build();
    // read the starting value of each coordinate from the cube
    let v = st.coords.map(c => c.read(state));
    // a piece could not be found: this is a bug, so stop loudly
    if (v.some(x => x < 0 || x === undefined)) throw new Error('piece not found in stage ' + st.key);
    // the turns found
    const path = [];
    // one table covers every coordinate: it knows the exact distance
    if (st.built.length === 1 && st.built[0].idx.length === st.coords.length) {
      // exact table: walk downhill
      // the table
      const t = st.built[0];
      // the distance from the goal now
      let d = t.dist[tIndex(t, v)];
      // cannot be reached with these turns
      if (d < 0) return null;
      // step by step until the distance is 0
      while (d > 0) {
        // did we find a step?
        let moved = false;
        // try each turn
        for (const m of st.moves) {
          // the values after this turn
          const w = stepVals(st, v, m);
          // one step closer: take it
          if (t.dist[tIndex(t, w)] === d - 1) { v = w; d--; path.push(m); moved = true; break; }
        }
        // no turn gets closer (should not happen)
        if (!moved) return null;
      }
      // turn the turn numbers into move objects
      return path.map(m => GM[m].mv);
    }
    // IDA*
    // how many positions we looked at
    let nodes = 0;
    // depth-first search: v = values now, g = turns used, bound = the most turns allowed this round, last = last turn
    const dfs = (v, g, bound, last) => {
      nodes++;
      // the estimate from here
      const h = heuristic(st, v);
      // the goal is reached
      if (h === 0) return true;
      // cannot finish within the bound, or out of budget: go back
      if (g + h > bound || nodes > budget) return false;
      // try every allowed turn
      for (const m of st.moves) {
        // skip useless orders
        if (!allowed(m, last)) continue;
        // take the turn and search deeper
        path.push(m);
        if (dfs(stepVals(st, v, m), g + 1, bound, m)) return true;
        // dead end: take it back
        path.pop();
      }
      return false;
    };
    // iterative deepening: allow more turns each round, starting from the estimate
    for (let bound = heuristic(st, v); bound <= (st.maxDepth || 14); bound++) {
      // start a fresh path
      path.length = 0;
      // found the solution
      if (dfs(v, 0, bound, -1)) return path.map(m => GM[m].mv);
      // too much work: give up
      if (nodes > budget) return null;
    }
    // no solution within maxDepth turns
    return null;
  }

  // ---------------------------------------------------------------- Roux: last six edges
  // The last step of Roux: solve the last 6 edges (UF, UL, UB, UR, DF, DB) with only M and U turns.
  // The whole stage is small enough for one exact table, so it always finds the shortest answer.
  const LSE = (() => {
    // the slot numbers of the six edges
    const slots = ['UF', 'UL', 'UB', 'UR', 'DF', 'DB'].map(n => slotOf[PRI[SLOT_KEYS.indexOf(posOf(n).join(','))]]);
    // their colours and followed stickers
    const homes = ['UF', 'UL', 'UB', 'UR', 'DF', 'DB'].map(pieceHome);
    // locIdx: sticker place -> 0..11 (slot j * 2 + 0 for primary, + 1 for secondary); LOCS is the reverse
    const locIdx = new Int8Array(54).fill(-1), LOCS = [];
    // fill in both tables
    slots.forEach((s, j) => { locIdx[PRI[s]] = j * 2; locIdx[SEC[s]] = j * 2 + 1; LOCS[j * 2] = PRI[s]; LOCS[j * 2 + 1] = SEC[s]; });
    // M turns move the centres of U, F, D and B, so we also track where the white centre is
    const CENTRES = ['U', 'F', 'D', 'B'].map(f => Cube.centreOf[f]);
    // centre sticker place -> 0..3
    const cenIdx = new Int8Array(54).fill(-1); CENTRES.forEach((l, i) => { cenIdx[l] = i; });
    // U turns move the top corners; tracking one corner tells us how the top layer is turned
    const UCORN = ['UFR', 'UFL', 'UBL', 'UBR'].map(n => locAt('U', posOf(n)));
    // corner sticker place -> 0..3
    const corIdx = new Int8Array(54).fill(-1); UCORN.forEach((l, i) => { corIdx[l] = i; });
    // the UFR corner is the one we follow
    const corner = pieceHome('UFR');
    // only M and U turns
    const moves = movesOf(['M', 'U']);
    // small move tables for edges (ET), centres (CT) and the corner (KT)
    const ET = moves.map(m => Int8Array.from(LOCS, l => locIdx[GM[m].perm[l]]));
    const CT = moves.map(m => Int8Array.from(CENTRES, l => cenIdx[GM[m].perm[l]]));
    const KT = moves.map(m => Int8Array.from(UCORN, l => corIdx[GM[m].perm[l]]));
    // factorials 5! to 0!, for numbering the arrangements of 6 edges
    const FACT = [120, 24, 6, 2, 1, 1];
    // 720 edge arrangements x 64 flip patterns x 4 centre positions x 4 top-layer positions
    const N = 720 * 64 * 16;
    // Packs the whole state into one number.
    // slot = where each of the 6 edges is, ori = whether each is flipped, c = centre, k = corner
    const encode = (slot, ori, c, k) => {
      let r = 0, o = 0;
      // The arrangement number (Lehmer code): for each edge, count the later edges with a smaller slot.
      for (let i = 0; i < 6; i++) {
        let smaller = 0;
        for (let j = i + 1; j < 6; j++) if (slot[j] < slot[i]) smaller++;
        r += smaller * FACT[i];
        // one bit per edge for the flips
        o |= ori[i] << i;
      }
      // combine everything into one number
      return ((r * 64 + o) * 4 + c) * 4 + k;
    };
    // Unpacks the number back into slot, ori, c and k (the reverse of encode)
    const decode = (x, slot, ori) => {
      const k = x % 4; x = (x - k) / 4;
      const c = x % 4; x = (x - c) / 4;
      const o = x % 64; let r = (x - o) / 64;
      // the slots not used yet
      const left = [0, 1, 2, 3, 4, 5];
      // rebuild the arrangement from the Lehmer code, and the flips from the bits
      for (let i = 0; i < 6; i++) { const d = Math.floor(r / FACT[i]); r -= d * FACT[i]; slot[i] = left.splice(d, 1)[0]; ori[i] = (o >> i) & 1; }
      return [c, k];
    };
    // Applies turn number mi to a state and writes the new edge state into s2 and o2.
    const apply = (slot, ori, c, k, mi, s2, o2) => {
      // each edge's new place (its slot and whether it is flipped)
      for (let i = 0; i < 6; i++) { const nl = ET[mi][slot[i] * 2 + ori[i]]; s2[i] = nl >> 1; o2[i] = nl & 1; }
      // the new centre and corner positions
      return [CT[mi][c], KT[mi][k]];
    };
    // the table (built the first time it is needed) and how long building took
    let dist = null, buildMs = 0;
    // the goal: every edge home and not flipped, white centre on top, top layer lined up
    const goal = () => encode([0, 1, 2, 3, 4, 5], [0, 0, 0, 0, 0, 0], 0, corIdx[corner.refLoc]);
    // Builds the exact table with a BFS from the goal (737,280 entries).
    function build() {
      // already built
      if (dist) return;
      const t0 = now();
      // -1 = not reached yet
      dist = new Int8Array(N).fill(-1);
      const g = goal();
      // the goal is 0 turns away
      dist[g] = 0;
      let frontier = [g], depth = 0;
      // work arrays, reused to save memory
      const slot = new Int8Array(6), ori = new Int8Array(6), s2 = new Int8Array(6), o2 = new Int8Array(6);
      // one round per distance
      while (frontier.length) {
        const next = [];
        // each position found in the last round
        for (const x of frontier) {
          // unpack it
          const [c, k] = decode(x, slot, ori);
          // try every M and U turn
          for (let mi = 0; mi < moves.length; mi++) {
            const [c2, k2] = apply(slot, ori, c, k, mi, s2, o2);
            // pack the new state
            const y = encode(s2, o2, c2, k2);
            // first time reached: one turn further away
            if (dist[y] < 0) { dist[y] = depth + 1; next.push(y); }
          }
        }
        frontier = next;
        depth++;
      }
      buildMs = now() - t0;
    }
    // Solves the last six edges by walking downhill in the table.
    function solve(state) {
      // build the table the first time
      build();
      // read the cube into the same form as the table
      let slot = new Int8Array(6), ori = new Int8Array(6);
      // where each of the six edges is, and whether it is flipped
      homes.forEach((h, i) => { const l = locIdx[findRef(state, h.colours, h.ref)]; slot[i] = l >> 1; ori[i] = l & 1; });
      // which of the 4 centres is white (U)
      let c = 0;
      for (let i = 0; i < 4; i++) if (state[CENTRES[i]] === FI.U) c = i;
      // where the UFR corner is
      let k = corIdx[findRef(state, corner.colours, corner.ref)];
      // not found: the earlier steps went wrong
      if (k < 0) return null;
      // the table index and its distance
      let x = encode(slot, ori, c, k), d = dist[x];
      // cannot be solved with M and U only
      if (d < 0) return null;
      // the turns found
      const path = [];
      // the last turn, to avoid two turns of the same kind in a row
      let last = -1;
      // step by step until the distance is 0
      while (d > 0) {
        let moved = false;
        // try each M and U turn
        for (let mi = 0; mi < moves.length; mi++) {
          // skip M after M, or U after U
          if (last >= 0 && GM[moves[mi]].base === GM[moves[last]].base) continue;
          // new arrays for the state after this turn
          const s2 = new Int8Array(6), o2 = new Int8Array(6);
          const [c2, k2] = apply(slot, ori, c, k, mi, s2, o2);
          const y = encode(s2, o2, c2, k2);
          // one step closer: take it
          if (dist[y] === d - 1) { slot = s2; ori = o2; c = c2; k = k2; d--; path.push(GM[moves[mi]].mv); last = mi; moved = true; break; }
        }
        // no turn gets closer (should not happen)
        if (!moved) return null;
      }
      return path;
    }
    // what the solvers use: solve, build, and how long building took
    return { solve, build, get ms() { return buildMs; } };
  })();

  // ---------------------------------------------------------------- stage definitions
  // the 6 outer faces, each turned 3 ways (18 turns)
  const ALL18 = ['U', 'D', 'R', 'L', 'F', 'B'];
  // Every search stage for Roux, ZZ and Petrus.
  // turns = the allowed turns, coords = the pieces to place, tables = which coordinates each pruning table covers
  // (by number in coords), maxDepth = the most turns to try.
  const ST = {
    // Roux
    // First block: the 1x2x3 block on the left (3 edges + 2 corners). Uses 3 tables of 4 pieces each
    // because one table with all 5 would be too big.
    rouxFB: makeStage({ key: 'fb', turns: ALL18, maxDepth: 12,
      coords: ['DL', 'FL', 'BL'].map(coordE).concat(['DLF', 'DLB'].map(coordC)),
      tables: [[0, 1, 2, 3], [0, 1, 2, 4], [1, 2, 3, 4]] }),
    // Second block: the same on the right, using only R, r, U and M (so the first block stays solved)
    rouxSB: makeStage({ key: 'sb', turns: ['R', 'r', 'U', 'M'],
      coords: ['DR', 'FR', 'BR'].map(coordE).concat(['DRF', 'DRB'].map(coordC)),
      tables: [[0, 1, 2, 3, 4]] }),
    // ZZ
    // EOLine: flip every edge right, and place the DF and DB edges (only their slots matter)
    zzEOLine: makeStage({ key: 'eoline', turns: ALL18,
      coords: [coordEO(), coordS('DF'), coordS('DB')], tables: [[0, 1, 2]] }),
    // ZZ left block, with L, U and R only (no F or B, so the edges stay oriented)
    zzLeft: makeStage({ key: 'lb', turns: ['L', 'U', 'R'],
      coords: ['DL', 'FL', 'BL'].map(coordS).concat(['DLF', 'DLB'].map(coordC)), tables: [[0, 1, 2, 3, 4]] }),
    // Right block with R and U only. Used by ZZ and also by Petrus to finish the first two layers.
    rightRU: makeStage({ key: 'rb', turns: ['R', 'U'],
      coords: ['DR', 'FR', 'BR'].map(coordS).concat(['DRF', 'DRB'].map(coordC)), tables: [[0, 1, 2, 3, 4]] }),
    // Petrus
    // Petrus 2x2x2 block: 3 edges and 1 corner at the back-left-bottom
    pet222: makeStage({ key: 'b222', turns: ALL18,
      coords: ['DL', 'DB', 'BL'].map(coordE).concat([coordC('DLB')]), tables: [[0, 1, 2, 3]] }),
    // grow it to 2x2x3 with R, U and F only (these do not break the 2x2x2 block)
    pet223: makeStage({ key: 'b223', turns: ['R', 'U', 'F'],
      coords: ['DF', 'FL'].map(coordE).concat([coordC('DLF')]), tables: [[0, 1, 2]] }),
    // fix the flipped edges, keeping the 2x2x3 block. Two tables: one for the flips, one for the block.
    petEO: makeStage({ key: 'eo', turns: ['R', 'U', 'F'], maxDepth: 14,
      coords: [coordEO()].concat(['DF', 'FL'].map(coordE), [coordC('DLF')]), tables: [[0], [1, 2, 3]] })
  };

  // ---------------------------------------------------------------- last layer helpers
  // the sticker places of the 4 top corners
  const U_CORNER_STICKERS = LOC.map((l, i) => i).filter(i => LOC[i].pos[1] === 1 && zeros(LOC[i]) === 0);
  // both side blocks (and their centres) plus the top corners, exactly in place
  const CMLL_STICKERS = LOC.map((l, i) => i).filter(i => (Math.abs(LOC[i].pos[0]) === 1 && LOC[i].pos[1] <= 0) || U_CORNER_STICKERS.includes(i));
  // true when both blocks and the top corners are solved
  const topCornersDone = s => CMLL_STICKERS.every(i => s[i] === SOLVED[i]);
  // true when every top corner has its white sticker facing up
  const topCornersOriented = s => U_CORNER_STICKERS.every(i => LOC[i].face !== 'U' || s[i] === FI.U);

  // CMLL in two looks: twist the corners (OCLL), then place them with any
  // PLL recipe (edges don't matter yet). Shortest combination wins.
  // Short corner recipes that keep both blocks but may disturb top edges
  // (fine in Roux, because the last step fixes the edges anyway).
  // turns text like "R U R'" into a list of move objects
  const parseAlg = t => t.split(/\s+/).map(Cube.parseMove);
  // the extra corner recipes from the comment above
  const CORNER_EXTRA = ["R U' L' U R' U' L", "L' U R U' L U R'", "F R U' R' U' R U R' F'", "F R U R' U' F'",
    "R U R' U' R' F R F'", "R' U' R U R B' R' B", "R U2 R' U' R U2 L' U R' U' L", "L' U2 L U L' U2 R U' L U R'"].map(parseAlg);
  // Finds the shortest CMLL: U turn + twist, then U turn + place + U turn.
  function cmll(state) {
    // the shortest solution so far
    let best = null;
    // step 1: try every U turn and every twisting recipe
    for (const a of LIB.AUF) for (const o of LIB.OCLL.concat(CORNER_EXTRA)) {
      // the moves of step 1
      const first = a.concat(o);
      // the cube after step 1
      const s1 = Cube.applyAll(state, first);
      // the corners are not all facing up yet: try the next one
      if (!topCornersOriented(s1)) continue;
      // step 2: U turn, placing recipe, U turn
      for (const b of LIB.AUF) {
        const s2 = Cube.applyAll(s1, b);
        for (const p of [[]].concat(LIB.PLL, CORNER_EXTRA)) {
          const s3 = Cube.applyAll(s2, p);
          for (const c of LIB.AUF) {
            // the total length
            const len = first.length + b.length + p.length + c.length;
            // already longer than the best: skip it
            if (best && len >= best.length) continue;
            // everything is in place: this is the new best
            if (topCornersDone(Cube.applyAll(s3, c))) best = first.concat(b, p, c);
          }
        }
      }
    }
    // the shortest recipe found (null if none)
    return best;
  }
  // Edges already oriented: OLL only twists corners.
  const ocllOnly = s => LIB.bruteForce(s, [LIB.AUF, LIB.OCLL], LIB.ollDone);
  // PLL: one full algorithm first, otherwise two looks (corners, then edges)
  function pll(s) {
    return LIB.bruteForce(s, [LIB.AUF, [[]].concat(LIB.PLL), LIB.AUF], LIB.solvedCheck)
      || LIB.bruteForce(s, [LIB.AUF, LIB.CP, LIB.AUF, LIB.EP, LIB.AUF], LIB.solvedCheck);
  }

  // ---------------------------------------------------------------- methods
  // Each stage: key, name, plain words, the Kubus check that proves it, a
  // name for the generated program, and the turns it is allowed to use.
  // Shown in the page: the method's name, who it is named after, a short description, and its stages.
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
  // the order the methods are shown and compared in
  const ORDER_OF_METHODS = ['cfop', 'roux', 'zz', 'petrus'];

  // Runs a method's stages in order. plan = a list of [stage key, function that finds that stage's moves].
  function runStages(input, plan) {
    // start the timer
    const t0 = now();
    // re-colour the cube so a turned cube still solves (see normalise in solver.js)
    let state = LIB.normalise(input);
    // the moves of each stage
    const stages = [];
    // each stage in order
    for (const [key, fn] of plan) {
      // find the moves
      const moves = fn(state);
      // no moves found: this stage failed
      if (!moves) return { ok: false, reason: `stage ${key} failed`, stages };
      // do them on our copy of the cube
      state = Cube.applyAll(state, moves);
      // remember them
      stages.push({ key, moves });
    }
    // ok = the cube really ended up solved
    return { ok: Cube.CHECKS.solved.test(state) === 0, stages, ms: now() - t0 };
  }

  // One solver function for each method. Each returns { ok, stages, ms }.
  const SOLVERS = {
    // CFOP lives in solver.js; here we only reshape its result
    cfop(input) {
      const r = CFOP.solve(input);
      // it failed: pass the reason on
      if (!r.ok) return r;
      // F2L gets its 4 pairs as separate parts, so the page can show and play them one by one
      return { ok: true, ms: r.ms, stages: r.stages.map(st => st.key === 'f2l'
        ? { key: 'f2l', moves: st.moves, parts: st.pairs.map((p, i) => ({ moves: p.moves, label: `pair ${i + 1} of ${st.pairs.length}`, note: p.slot })) }
        : { key: st.key, moves: st.moves }) };
    },
    // Roux: first block, second block, top corners, last six edges
    roux: input => runStages(input, [
      ['fb', s => solveStage(ST.rouxFB, s)],
      ['sb', s => solveStage(ST.rouxSB, s)],
      ['cmll', cmll],
      ['lse', s => LSE.solve(s)]]),
    // ZZ: EOLine, left block, right block, top corners twist, PLL
    zz: input => runStages(input, [
      ['eoline', s => solveStage(ST.zzEOLine, s)],
      ['lb', s => solveStage(ST.zzLeft, s)],
      ['rb', s => solveStage(ST.rightRU, s)],
      ['oll', ocllOnly],
      ['pll', pll]]),
    // Petrus: 2x2x2 block, 2x2x3 block, fix edges, finish two layers, top corners twist, PLL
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
    // leave out rotations (mask 7) and moves that do nothing (q = 0)
    const turns = moves.filter(m => m.q && m.mask !== 7);
    // stm = every turn counts 1; htm = a middle-slice turn (mask 2) counts 2
    return { stm: turns.length, htm: turns.reduce((n, m) => n + (m.mask === 2 ? 2 : 1), 0) };
  }

  // Solves the cube with one method and adds up its move counts.
  function solve(method, input) {
    // run that method's solver
    const r = SOLVERS[method](input);
    // it failed: say which method and why
    if (!r.ok) return { method, ok: false, reason: r.reason || 'failed' };
    // all the moves of every stage in one list
    const all = r.stages.flatMap(s => s.moves);
    // the result, with stm and htm added
    return { method, ok: true, stages: r.stages, ms: r.ms, ...count(all), moves: all };
  }

  // Solves the same cube with all four methods, to compare them.
  function compare(input) {
    // run each method
    const results = ORDER_OF_METHODS.map(m => {
      // if one method crashes, record it as failed so the others still show
      try { return solve(m, input); } catch (err) { return { method: m, ok: false, reason: String(err.message || err) }; }
    });
    // only the methods that worked
    const ok = results.filter(r => r.ok);
    // best = fewest turns (STM), with HTM to break ties
    const best = ok.length ? ok.reduce((a, b) => (b.stm < a.stm || (b.stm === a.stm && b.htm < a.htm) ? b : a)) : null;
    // quickest = took the least time to compute
    const quickest = ok.length ? ok.reduce((a, b) => (b.ms < a.ms ? b : a)) : null;
    // the results, and the names of the best and quickest methods
    return { results, best: best && best.method, quickest: quickest && quickest.method };
  }

  // Build every table (about a second the first time).
  // method = one method name, or nothing for all four. Returns how long it took.
  function warmUp(method) {
    // which methods to prepare
    const which = method ? [method] : ORDER_OF_METHODS;
    const t0 = now();
    // build the tables each method needs
    for (const m of which) {
      if (m === 'cfop') CFOP.warmUp();
      if (m === 'roux') { ST.rouxFB.build(); ST.rouxSB.build(); LSE.build(); }
      if (m === 'zz') { ST.zzEOLine.build(); ST.zzLeft.build(); ST.rightRU.build(); }
      if (m === 'petrus') { ST.pet222.build(); ST.pet223.build(); ST.petEO.build(); ST.rightRU.build(); }
    }
    return now() - t0;
  }

  // The same work in small pieces, so a page can build the tables while idle.
  // app.js runs these one at a time with small pauses, so the page never freezes while they build.
  const warmSteps = [() => CFOP.warmUp(), () => ST.zzEOLine.build(), () => ST.zzLeft.build(), () => ST.rightRU.build(),
    () => ST.pet222.build(), () => ST.pet223.build(), () => ST.petEO.build(), () => ST.rouxFB.build(), () => ST.rouxSB.build(), () => LSE.build()];

  // What other files can use. _debug gives tests and tools access to the inside parts.
  root.Methods = { INFO, ORDER: ORDER_OF_METHODS, solve, compare, warmUp, warmSteps, count,
    _debug: { ST, LSE, tableCache, eoPattern } };
  // in Node, also export it with require()
  if (typeof module !== 'undefined') module.exports = root.Methods;
// run the function right away, passing window (browser) or globalThis (Node)
})(typeof window !== 'undefined' ? window : globalThis);
