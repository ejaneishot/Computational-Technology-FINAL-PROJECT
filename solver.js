/*
 * This file solves a cube using CFOP: Cross, F2L, OLL and PLL.
 * It uses search tables to find the cross and F2L moves, then tries known
 * algorithms for the top layer. The cross uses a BFS pruning table (190,080
 * positions); each F2L pair uses IDA* search.
 */
// Wrapped in a function so our variables stay private. Only window.CFOP is shared at the end.
(function (root) {
  // strict mode: turns silent mistakes into errors
  'use strict';
  // the cube model: from the page (window.Cube) or, in Node, loaded with require()
  const Cube = root.Cube || (typeof require !== 'undefined' ? require('./cube.js') : null);
  // the 54 sticker places from cube.js
  const LOC = Cube.locations;
  // face letter -> face number (U = 0, R = 1, ...)
  const FACE_INDEX = Object.fromEntries(Cube.FACES.map((f, i) => [f, i]));
  // the colour numbers of the top and bottom faces (the cross is built on the bottom)
  const U = FACE_INDEX.U, D = FACE_INDEX.D;

  // ---------------------------------------------------------------- moves
  // The order we try faces in. Faces on the same axis (U/D, R/L, F/B) sit next to each other.
  const FACE_ORDER = ['U', 'D', 'R', 'L', 'F', 'B'];
  // which axis each face turns around (x = 0, y = 1, z = 2)
  const AXIS = { U: 1, D: 1, R: 0, L: 0, F: 2, B: 2 };
  // ALL_MOVES: the 18 face turns (6 faces x 3 ways: normal, 2, ')
  const ALL_MOVES = [];
  // U, U2, U', D, D2, D', ...
  for (const f of FACE_ORDER) for (const sfx of ['', '2', "'"]) {
    // turn the text into a move object
    const mv = Cube.parseMove(f + sfx);
    // keep the name, the face, the move and its sticker table together
    ALL_MOVES.push({ name: f + sfx, face: f, mv, perm: Cube.perm(mv) });
  }
  // F2L never turns the bottom face, because that would break the finished cross
  const F2L_MOVES = ALL_MOVES.filter(m => m.face !== 'D');
  // turns "R U R' U'" into a list of move objects
  const parse = text => text.trim().split(/\s+/).filter(Boolean).map(t => Cube.parseMove(t));

  // ---------------------------------------------------------------- pieces
  // how many of x, y, z are 0: 1 = edge sticker, 0 = corner sticker
  const zeros = l => l.pos.filter(v => v === 0).length;
  // EDGE_LOCS and CORNER_LOCS: the 24 edge sticker places and the 24 corner sticker places
  const EDGE_LOCS = [], CORNER_LOCS = [];
  // sort every sticker place into one of the two lists
  LOC.forEach((l, i) => { if (zeros(l) === 1) EDGE_LOCS.push(i); else if (zeros(l) === 0) CORNER_LOCS.push(i); });
  // EIDX and CIDX turn a sticker number (0..53) into its place in those lists (0..23), or -1
  const EIDX = new Int16Array(54).fill(-1), CIDX = new Int16Array(54).fill(-1);
  EDGE_LOCS.forEach((loc, i) => { EIDX[loc] = i; });
  CORNER_LOCS.forEach((loc, i) => { CIDX[loc] = i; });
  // groups of locations that make up one piece
  // key = the piece's position, value = its stickers (2 for an edge, 3 for a corner)
  const groups = new Map();
  // group the edge and corner stickers by the position of their piece
  LOC.forEach((l, i) => { if (zeros(l) < 2) { const k = l.pos.join(','); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); } });
  // every edge and corner piece, as a list of sticker numbers
  const PIECES = [...groups.values()];
  // finds the sticker on a given face at a given position
  const locOf = (face, pos) => LOC.findIndex(l => l.face === face && l.pos.join(',') === pos.join(','));
  // where piece stickers move: tables over the 24 edge or 24 corner sticker locations
  // EMOVE[m][i] = where edge sticker i goes after move m. Small tables like these make the search fast.
  const EMOVE = ALL_MOVES.map(m => Int8Array.from(EDGE_LOCS, loc => EIDX[m.perm[loc]]));
  // the same for corner stickers
  const CMOVE = ALL_MOVES.map(m => Int8Array.from(CORNER_LOCS, loc => CIDX[m.perm[loc]]));
  // the place of each F2L move inside ALL_MOVES
  const F2L_IDX = F2L_MOVES.map(m => ALL_MOVES.indexOf(m));

  // Find where the piece with these colours has its reference-colour sticker.
  // colours = the piece's colours, ref = the colour we track. We follow one sticker per piece,
  // and its place tells us both where the piece is and which way it is twisted.
  function findRef(state, colours, ref) {
    // the piece's colours, sorted, as text (so the order does not matter)
    const want = colours.slice().sort().join(',');
    // look at every piece on the cube
    for (const g of PIECES) {
      // wrong size (edge vs corner)
      if (g.length !== colours.length) continue;
      // wrong colours
      if (g.map(i => state[i]).sort().join(',') !== want) continue;
      // found it: return the place of its reference sticker
      return g.find(i => state[i] === ref);
    }
    // not found (should not happen on a real cube)
    return -1;
  }

  // ---------------------------------------------------------------- targets
  // Cross edges: bottom sticker is the reference.
  // The 4 cross edges: their colours and their home place (bottom sticker in the bottom layer).
  const CROSS = [['F', [0, -1, 1]], ['R', [1, -1, 0]], ['B', [0, -1, -1]], ['L', [-1, -1, 0]]].map(([side, pos]) => ({
    colours: [D, FACE_INDEX[side]], home: EIDX[locOf('D', pos)]
  }));
  // F2L slots: corner (bottom sticker is the reference) + middle-layer edge (front/back sticker is the reference).
  // The 4 F2L slots (one corner and one edge each), with their colours and their home places.
  const SLOTS = [
    { name: 'front-right', c: ['F', 'R', [1, -1, 1]], e: ['F', 'R', [1, 0, 1]] },
    { name: 'front-left', c: ['F', 'L', [-1, -1, 1]], e: ['F', 'L', [-1, 0, 1]] },
    { name: 'back-right', c: ['B', 'R', [1, -1, -1]], e: ['B', 'R', [1, 0, -1]] },
    { name: 'back-left', c: ['B', 'L', [-1, -1, -1]], e: ['B', 'L', [-1, 0, -1]] }
  // turn the face letters and positions above into colour numbers and sticker places
  ].map(s => ({
    name: s.name,
    // the corner: bottom colour plus two side colours, and its home place
    cColours: [D, FACE_INDEX[s.c[0]], FACE_INDEX[s.c[1]]], cHome: CIDX[locOf('D', s.c[2])],
    // the edge: two side colours, the colour we track, and its home place
    eColours: [FACE_INDEX[s.e[0]], FACE_INDEX[s.e[1]]], eRef: FACE_INDEX[s.e[0]], eHome: EIDX[locOf(s.e[0], s.e[2])]
  }));

  // ---------------------------------------------------------------- pruning tables (built on first use)
  // the tables are built the first time solve() is called, so the page loads fast
  let tables = null;
  // Builds the 3 pruning tables. A pruning table stores, for each position, how many moves it is
  // from solved. It is filled with a breadth-first search (BFS) that starts at solved.
  function build() {
    // time it, to show in the page
    const t0 = now();
    // Cross: all four bottom edges together, every move allowed.
    // the 4 cross edges can each be on any of 24 places: 24^4 combinations
    const N = 24 * 24 * 24 * 24;
    // -1 = not reached yet. Int8Array keeps the table small (one byte each).
    const cross = new Int8Array(N).fill(-1);
    // pack 4 places (each 0..23) into one number, like digits in base 24
    const enc = (a, b, c, d) => ((a * 24 + b) * 24 + c) * 24 + d;
    // the solved cross
    const start = enc(...CROSS.map(e => e.home));
    // the BFS queue; only 190,080 positions are reachable (24 x 22 x 20 x 18), so 200,000 is enough
    const queue = new Int32Array(200000);
    // head = next to read, tail = next free spot
    let head = 0, tail = 0;
    // solved is 0 moves away; start the search from it
    cross[start] = 0; queue[tail++] = start;
    // BFS: take positions in order, so each one is found by the shortest route
    while (head < tail) {
      // the next position and its distance
      const x = queue[head++], dist = cross[x];
      // unpack the 4 places from the number
      const a = (x / 13824) | 0, b = ((x / 576) | 0) % 24, c = ((x / 24) | 0) % 24, d = x % 24;
      // try all 18 moves
      for (let m = 0; m < 18; m++) {
        // the edge move table for this move
        const t = EMOVE[m];
        // where the 4 edges end up after it
        const y = enc(t[a], t[b], t[c], t[d]);
        // not seen before: it is one move further away, and goes on the queue
        if (cross[y] < 0) { cross[y] = dist + 1; queue[tail++] = y; }
      }
    }
    // One cross edge on its own, F2L moves only.
    // a separate small table (24 entries) for each cross edge
    const edge = CROSS.map(e => bfs24(e.home, EMOVE));
    // One F2L pair (corner + edge), F2L moves only.
    // one table per slot, 24 corner places x 24 edge places = 576 entries
    const pair = SLOTS.map(s => {
      // tab = the distances, q = the BFS queue (starting from the solved pair)
      const tab = new Int8Array(576).fill(-1), q = [s.cHome * 24 + s.eHome];
      // the solved pair is 0 moves away
      tab[q[0]] = 0;
      // BFS over the queue (it grows while we read it)
      for (let h = 0; h < q.length; h++) {
        // unpack the corner place and the edge place
        const x = q[h], c = (x / 24) | 0, e = x % 24;
        // try every F2L move
        for (const m of F2L_IDX) {
          // where the pair ends up after this move
          const y = CMOVE[m][c] * 24 + EMOVE[m][e];
          // not seen before: one move further away
          if (tab[y] < 0) { tab[y] = tab[x] + 1; q.push(y); }
        }
      }
      return tab;
    });
    // save the tables and how long they took to build
    tables = { cross, enc, edge, pair, ms: now() - t0 };
  }
  // BFS over one piece (24 places), using F2L moves only. Returns its distance table.
  function bfs24(home, moveTable) {
    // -1 = not reached yet
    const tab = new Int8Array(24).fill(-1), q = [home];
    // home is 0 moves away
    tab[home] = 0;
    // for every place in the queue, try every F2L move
    for (let h = 0; h < q.length; h++) for (const m of F2L_IDX) {
      const y = moveTable[m][q[h]];
      // first time we reach this place: one move further than where we came from
      if (tab[y] < 0) { tab[y] = tab[q[h]] + 1; q.push(y); }
    }
    return tab;
  }

  // ---------------------------------------------------------------- 1. cross
  // Solves the cross in the fewest moves, by walking "downhill" in the cross table.
  function solveCross(state) {
    // where the 4 cross edges are now
    const pos = CROSS.map(e => EIDX[findRef(state, e.colours, D)]);
    // the moves we pick
    const moves = [];
    // the table index of the current position
    let x = tables.enc(...pos);
    // keep going until the distance is 0 (cross solved)
    while (tables.cross[x] > 0) {
      // how far we are now
      const dist = tables.cross[x];
      // try each move...
      for (let m = 0; m < 18; m++) {
        const t = EMOVE[m];
        // ...and look at the position it leads to
        const y = tables.enc(t[pos[0]], t[pos[1]], t[pos[2]], t[pos[3]]);
        // one move closer: take it
        if (tables.cross[y] === dist - 1) {
          // update where the edges are
          for (let k = 0; k < 4; k++) pos[k] = t[pos[k]];
          // remember the move
          moves.push(ALL_MOVES[m]);
          x = y;
          // start again from the new position
          break;
        }
      }
    }
    return moves;
  }

  // ---------------------------------------------------------------- 2. F2L (IDA*)
  // Finds the shortest moves that solve one more F2L pair (from "candidates"),
  // without breaking the cross or the pairs already solved. Uses IDA* search.
  function solvePair(state, solvedSlots, candidates, maxDepth, budget) {
    // where the cross edges, pair corners and pair edges are now
    const cross = CROSS.map(e => EIDX[findRef(state, e.colours, D)]);
    const pc = SLOTS.map(s => CIDX[findRef(state, s.cColours, D)]);
    const pe = SLOTS.map(s => EIDX[findRef(state, s.eColours, s.eRef)]);
    // the moves of the current search path
    const path = [];
    // how many positions we looked at (so we can give up if it takes too long)
    let nodes = 0;

    // Heuristic: a lower bound on the moves still needed. It is the biggest of: the target pair's distance,
    // the distance of any solved pair (it must be put back), and the distance of any cross edge.
    // Because it never guesses too high, IDA* still finds the shortest answer.
    function h(target, cr, c, e) {
      // the target pair
      let v = tables.pair[target][c[target] * 24 + e[target]];
      // pairs that are already solved
      for (const s of solvedSlots) { const d = tables.pair[s][c[s] * 24 + e[s]]; if (d > v) v = d; }
      // the cross edges
      for (let k = 0; k < 4; k++) { const d = tables.edge[k][cr[k]]; if (d > v) v = d; }
      return v;
    }
    // Depth-first search with a limit: g = moves used so far, bound = the most moves allowed this round.
    function dfs(target, g, bound, cr, c, e, lastFace) {
      nodes++;
      // the estimate from here
      const hv = h(target, cr, c, e);
      // done: the target pair, the cross and the other pairs are all solved
      if (hv === 0) return true;
      // cannot finish within the bound (or we ran out of budget): go back
      if (g + hv > bound || nodes > budget) return false;
      // try every F2L move
      for (const mi of F2L_IDX) {
        const mvf = ALL_MOVES[mi].face;
        // never turn the same face twice in a row (R R is just R2, which is tried anyway)
        if (mvf === lastFace) continue;
        // R L and L R give the same result, so only try one order
        if (lastFace && AXIS[mvf] === AXIS[lastFace] && FACE_ORDER.indexOf(mvf) < FACE_ORDER.indexOf(lastFace)) continue;
        // the move tables for this move
        const et = EMOVE[mi], ct = CMOVE[mi];
        // new positions of the cross edges, the pair corners and the pair edges
        const cr2 = [et[cr[0]], et[cr[1]], et[cr[2]], et[cr[3]]];
        const c2 = [ct[c[0]], ct[c[1]], ct[c[2]], ct[c[3]]];
        const e2 = [et[e[0]], et[e[1]], et[e[2]], et[e[3]]];
        // add the move and search deeper
        path.push(ALL_MOVES[mi]);
        if (dfs(target, g + 1, bound, cr2, c2, e2, mvf)) return true;
        // dead end: take the move back off
        path.pop();
      }
      return false;
    }
    // Iterative deepening across all remaining slots: the first pair found is
    // the one that needs the fewest moves.
    // allow 1 move, then 2, then 3... (that is the "iterative deepening" part)
    for (let bound = 1; bound <= maxDepth; bound++) {
      // try every unsolved slot at this depth
      for (const target of candidates) {
        // start a fresh path
        path.length = 0;
        // found a solution
        if (dfs(target, 0, bound, cross, pc, pe, null)) return { slot: target, moves: path.slice(), nodes };
        // too much work: give up
        if (nodes > budget) return null;
      }
    }
    // no solution within maxDepth moves
    return null;
  }

  // ---------------------------------------------------------------- 3 & 4. last layer by algorithms
  // AUF = "adjust U face": a U turn (or none) before or after an algorithm, to line it up
  const AUF = ['', 'U', 'U2', "U'"].map(parse);
  // EO = algorithms that flip the top edges the right way (none, line, L shape, dot)
  const EO = ['', "F R U R' U' F'", "f R U R' U' f'", "F R U R' U' F' f R U R' U' f'"].map(parse);
  // OCLL = algorithms that twist the top corners the right way (the 7 cases plus "already done")
  const OCLL = ['', "R U R' U R U2 R'", "R U2 R' U' R U' R'", "F R U R' U' R U R' U' R U R' U' F'",
    "R U2 R2 U' R2 U' R2 U2 R", "R2 D R' U2 R D' R' U2 R'", "r U R' U' r' F R F'", "F' r U R' U' r' F R"].map(parse);
  // The full PLL algorithms, which move every top piece into place in one go:
  // T, Jb, Ja, Ra, Rb, Aa, Ab, Ua, Ub, H, Z, Y, F, V, E, Na, Nb and Gb.
  const PLL = ["R U R' U' R' F R2 U' R' U' R U R' F'", "R U R' F' R U R' U' R' F R2 U' R'", "L' U' L F L' U' L U L F' L2 U L",
    "R U' R' U' R U R D R' U' R D' R' U2 R'", "R2 F R U R U' R' F' R U2 R' U2 R", "x R' U R' D2 R U' R' D2 R2 x'",
    "x R2 D2 R U R' D2 R U' R x'", "M2 U M U2 M' U M2", "M2 U' M U2 M' U' M2", "M2 U M2 U2 M2 U M2",
    "M' U M2 U M2 U M' U2 M2", "F R U' R' U' R U R' F' R U R' U' R' F R F'", "R' U' F' R U R' U' R' F R2 U' R' U' R U R' U R",
    "R' U R' U' y R' F' R2 U' R' U R' F R F y'", "x' L' U L D' L' U' L D L' U' L D' L' U L D x",
    "R U R' U R U R' F' R U R' U' R' F R2 U' R' U2 R U' R'", "R' U R U' R' F' U' F R U R' F R' F' R U' R",
    "R' U' R U D' R2 U R' U R U' R U' R2 D"].map(parse);
  // For "two-look PLL": first place the corners (CP)...
  const CP = ['', "R U R' U' R' F R2 U' R' U' R U R' F'", "F R U' R' U' R U R' F' R U R' U' R' F R F'"].map(parse);
  // ...then the edges (EP). Used if no single PLL fits.
  const EP = ['', "M2 U M U2 M' U M2", "M2 U' M U2 M' U' M2", "M2 U M2 U2 M2 U M2", "M' U M2 U M2 U M' U2 M2"].map(parse);

  // Try every combination of the given algorithm lists and keep the shortest
  // one that passes the check.
  // lists = a list of algorithm lists, one from each is used in turn. ok = the test the result must pass.
  function bruteForce(state, lists, ok) {
    // the shortest working combination found so far
    let best = null;
    // i = which list we are choosing from, s = the cube so far, acc = the moves so far
    const walk = (i, s, acc) => {
      // one algorithm chosen from every list
      if (i === lists.length) {
        // keep it if it passes the test and is shorter than the best so far
        if (ok(s) && (!best || acc.length < best.length)) best = acc;
        return;
      }
      // try each algorithm in this list, then move on to the next list
      for (const alg of lists[i]) walk(i + 1, Cube.applyAll(s, alg), acc.concat(alg));
    };
    // start with no moves
    walk(0, state, []);
    return best;
  }
  // true when the first two layers and the top colour are done
  const ollDone = s => Cube.CHECKS.oll.test(s) === 0;
  // true when the whole cube is solved
  const solvedCheck = s => Cube.CHECKS.solved.test(s) === 0;

  // ---------------------------------------------------------------- solve
  // Re-colour the state so every sticker is named by the face whose centre has
  // its colour. Then face turns alone can solve it, whatever the orientation.
  // This also means a cube that was turned with x, y or z still solves correctly.
  function normalise(state) {
    // colour -> the face where that colour's centre is now
    const byColour = {};
    // read each face's centre colour
    Cube.FACES.forEach((f, i) => { byColour[state[Cube.centreOf[f]]] = i; });
    // re-colour every sticker
    return Uint8Array.from(state, c => byColour[c]);
  }

  // Solves the cube with CFOP. input = the cube state, opts = optional search limits.
  function solve(input, opts = {}) {
    // build the tables the first time
    if (!tables) build();
    // start the timer
    const t0 = now();
    // work on a re-coloured copy (see normalise above)
    let state = normalise(input);
    // the moves of each stage, for the page and the program it writes
    const stages = [];
    // applies moves to our working cube
    const run = (moves) => { state = Cube.applyAll(state, moves.map(m => m.mv || m)); };

    // Stage 1: the cross
    const cross = solveCross(state);
    run(cross);
    stages.push({ key: 'cross', moves: cross.map(m => m.mv) });

    // Stage 2: F2L, one pair at a time
    const pairs = [];
    // the slots that are done
    const solved = [];
    // the slots still to do
    let remaining = [0, 1, 2, 3];
    // pairs already in place count as solved
    remaining = remaining.filter(i => {
      const s = SLOTS[i];
      const done = CIDX[findRef(state, s.cColours, D)] === s.cHome && EIDX[findRef(state, s.eColours, s.eRef)] === s.eHome;
      if (done) solved.push(i);
      return !done;
    });
    // solve the pair that needs the fewest moves, until all four are done
    while (remaining.length) {
      // default limits: at most 12 moves per pair and 4 million search nodes
      const found = solvePair(state, solved, remaining, opts.maxDepth || 12, opts.budget || 4e6);
      // the search gave up (very rare)
      if (!found) return { ok: false, reason: 'F2L search gave up' };
      // do the moves on our cube
      run(found.moves);
      // remember the moves and which slot they solved
      pairs.push({ slot: SLOTS[found.slot].name, moves: found.moves.map(m => m.mv) });
      // this slot is now done
      solved.push(found.slot);
      remaining = remaining.filter(i => i !== found.slot);
    }
    // save all four pairs as one stage
    stages.push({ key: 'f2l', pairs, moves: pairs.flatMap(p => p.moves) });

    // Stage 3: OLL. Try every combination of: U turn, edge flip, U turn, corner twist.
    const oll = bruteForce(state, [AUF, EO, AUF, OCLL], ollDone);
    if (!oll) return { ok: false, reason: 'no OLL found' };
    run(oll);
    stages.push({ key: 'oll', moves: oll });

    // Stage 4: PLL. First try one full PLL (with U turns before and after)...
    let pll = bruteForce(state, [AUF, [[]].concat(PLL), AUF], solvedCheck);
    // ...and if none fits, do it in two looks: corners, then edges
    if (!pll) pll = bruteForce(state, [AUF, CP, AUF, EP, AUF], solvedCheck);
    if (!pll) return { ok: false, reason: 'no PLL found' };
    run(pll);
    stages.push({ key: 'pll', moves: pll });

    // ok = the cube really is solved (it always should be). tableMs = how long the tables took.
    return { ok: Cube.CHECKS.solved.test(state) === 0, stages, ms: now() - t0, tableMs: tables.ms };
  }

  // a millisecond clock that works in the browser and in Node
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  // What other files can use: solve() and warmUp() (builds the tables ahead of time).
  root.CFOP = {
    solve, warmUp: () => { if (!tables) build(); },
    // shared with the other methods (methods.js)
    lib: { bruteForce, normalise, AUF, OCLL, PLL, CP, EP, ollDone, solvedCheck, ALL_MOVES }
  };
  // in Node, also export it with require()
  if (typeof module !== 'undefined') module.exports = root.CFOP;
// run the function right away, passing window (browser) or globalThis (Node)
})(typeof window !== 'undefined' ? window : globalThis);
