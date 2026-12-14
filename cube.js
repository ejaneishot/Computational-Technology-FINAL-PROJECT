/*
 * This file stores the 3x3x3 cube. It keeps track of 54 stickers,
 * and each sticker has a position and a direction facing outward.
 *
 * We calculate a move table ahead of time for each basic turn. That way,
 * applying a turn only means moving stickers to their new positions.
 *
 * The axes are: x is right, y is up, and z is front.
 * A positive turn is clockwise when we look at that face.
 * For example, R, U and F are positive turns.
 */
// Everything is wrapped in a function so our variables stay private.
// "root" is window in the browser and globalThis in Node, so the file works in both.
(function (root) {
  // strict mode: JavaScript turns silent mistakes (like typos in variable names) into errors
  'use strict';

  // The six faces: Up, Right, Front, Down, Left, Back. This order is used everywhere (face index 0..5).
  const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
  // The direction each face points to, as an (x, y, z) arrow. Used to place the stickers in 3D.
  const NORMAL = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
  // This uses the normal WCA scramble view: white on top and green facing us.
  const COLOR = { U: '#f4f4f0', R: '#e8293a', F: '#22b45c', D: '#ffd23f', L: '#ff8a1f', B: '#2a6cf0' };
  // Colour names, used in plain-language text in the simple view.
  const COLOR_NAME = { U: 'white', R: 'red', F: 'green', D: 'yellow', L: 'orange', B: 'blue' };

  // Move data: axis (x, y or z), which cube layers move, and the turn direction.
  // Example: R: [0, 4, 1] means axis 0 (x), layer mask 4, direction +1.
  // Layer mask is a 3-bit set: 1 = the -1 layer (L, D or B side), 2 = the middle layer,
  // 4 = the +1 layer (R, U or F side). So r = 6 (middle + right) and x = 7 (all three layers).
  // Direction -1 is for faces seen from the other side (L, D, B), whose clockwise is the other way.
  const MOVES = {
    R: [0, 4, 1], L: [0, 1, -1], M: [0, 2, -1], r: [0, 6, 1], l: [0, 3, -1], x: [0, 7, 1],
    U: [1, 4, 1], D: [1, 1, -1], E: [1, 2, -1], u: [1, 6, 1], d: [1, 3, -1], y: [1, 7, 1],
    F: [2, 4, 1], B: [2, 1, -1], S: [2, 2, 1], f: [2, 6, 1], b: [2, 3, -1], z: [2, 7, 1]
  };
  // Wide moves can be written two ways: Rw is the same as r. This maps the long form to the short one.
  const WIDE = { Rw: 'r', Lw: 'l', Uw: 'u', Dw: 'd', Fw: 'f', Bw: 'b' };

  // ---------------------------------------------------------------- geometry
  // locations: the 54 sticker places. Each one stores its face, its 3D position and its outward direction.
  const locations = [];
  // build the 9 stickers of each face in turn
  for (const f of FACES) {
    // n = this face's direction; axis = which of x, y, z it points along
    const n = NORMAL[f], axis = n.findIndex(v => v !== 0);
    // the other two axes are the ones that run across the face
    const others = [0, 1, 2].filter(a => a !== axis);
    // a and b go -1, 0, 1 across the face: 3 x 3 = 9 stickers
    for (let a = 1; a >= -1; a--) {
      for (let b = -1; b <= 1; b++) {
        // start at the centre of the cube...
        const p = [0, 0, 0];
        // ...then push it out to the face
        p[axis] = n[axis];
        // rows top to bottom, columns left to right as you face the sticker
        p[others[0]] = others[0] === 1 ? a : b;
        p[others[1]] = others[1] === 1 ? a : (others[0] === 1 ? b : a);
        // save this sticker place (n.slice() gives each sticker its own copy of the direction array)
        locations.push({ face: f, pos: p, normal: n.slice() });
      }
    }
  }
  // A text key for a position + direction, so we can look stickers up in a Map.
  const key = (p, n) => p.join(',') + '|' + n.join(',');
  // Map from key -> sticker number (0..53), for fast lookups.
  const index = new Map(locations.map((l, i) => [key(l.pos, l.normal), i]));
  // Safety check: if two stickers ended up in the same place, the maths above is wrong.
  if (index.size !== 54) throw new Error('cube geometry is broken');

  // Turn a position (x, y, z) by a quarter turn around one axis (-90 degrees).
  // Used below to work out where each sticker goes when a layer turns.
  function rot([x, y, z], axis) {
    // quarter turn around x
    if (axis === 0) return [x, z, -y];
    // quarter turn around y
    if (axis === 1) return [-z, y, x];
    // quarter turn around z
    return [y, -x, z];
  }

  // We work these out once when the page loads, so every move later is just a table lookup (fast).
  // perm[axis][mask][q] : new location of the sticker at each location.
  // one entry per axis (x, y, z)
  const PERM = [0, 1, 2].map(axis => {
    const byMask = {};
    // every possible set of layers (masks 1 to 7)
    for (let mask = 1; mask <= 7; mask++) {
      // one = where each sticker goes after one quarter turn
      const one = locations.map(l => {
        // stickers outside the turning layers stay where they are
        if (!(mask & (1 << (l.pos[axis] + 1)))) return index.get(key(l.pos, l.normal));
        // stickers inside the turning layers are rotated (both position and direction)
        return index.get(key(rot(l.pos, axis), rot(l.normal, axis)));
      });
      // a half turn is two quarter turns, three quarter turns is one turn the other way
      const q2 = one.map(i => one[i]), q3 = one.map(i => one[one[i]]);
      // index by number of quarter turns: [unused, 1, 2, 3]
      byMask[mask] = [null, one, q2, q3];
    }
    return byMask;
  });

  // ---------------------------------------------------------------- moves
  // Read one move like R, U2 or F'. Turn it into an axis, a set of layers,
  // and the number of quarter turns. R' has a value of 3 here.
  // Returns null if the text is not a valid move, so the caller can report an error.
  function parseMove(text) {
    // regex: a face letter (with optional w), or a slice/lowercase/rotation letter, then digits, then an optional '.
    // The curly apostrophe (’) is replaced first, because phones and word processors type it instead of '.
    const m = /^([URFDLB]w|[URFDLBMESudlrfbxyz])(\d*)('?)$/.exec(text.replace(/’/g, "'"));
    // not a move
    if (!m) return null;
    // turn Rw into r etc.
    const base = WIDE[m[1]] || m[1];
    // look up the axis, layers and direction for this move
    const [axis, mask, dir] = MOVES[base];
    // the number after the letter (R2 -> 2), or 1 if there is none
    const n = m[2] === '' ? 1 : parseInt(m[2], 10);
    // count quarter turns in the positive direction, kept between 0 and 3.
    // (The "+ 4) % 4" is needed because % in JavaScript can give negative numbers.)
    const q = (((dir * n * (m[3] ? -1 : 1)) % 4) + 4) % 4;
    // the move in the form the rest of the program uses
    return { axis, mask, q };
  }

  // The standard name for a move, e.g. { axis: 0, mask: 4, q: 3 } -> "R'".
  // This is the opposite of parseMove. It is used to print moves back to the user.
  function moveName(mv) {
    // find the move letter with this axis and these layers
    for (const [name, [axis, mask, dir]] of Object.entries(MOVES)) {
      if (axis === mv.axis && mask === mv.mask) {
        // change the quarter turns back into the letter's own direction
        const turns = (((mv.q * dir) % 4) + 4) % 4;
        // 0 or 1 quarter turn -> no suffix, 2 -> "2", 3 -> "'"
        return name + ['', '', '2', "'"][turns];
      }
    }
    // should never happen, but better than crashing
    return '?';
  }

  // The opposite move: 1 quarter turn becomes 3 and 3 becomes 1 (R becomes R').
  const invert = mv => ({ ...mv, q: (4 - mv.q) % 4 });
  // A whole-cube rotation (x, y, z) turns all 3 layers.
  const isRotation = mv => mv.mask === 7;

  // ---------------------------------------------------------------- state
  // face letter -> face number, e.g. { U: 0, R: 1, ... }
  const FACE_INDEX = Object.fromEntries(FACES.map((f, i) => [f, i]));
  // A cube is stored as 54 numbers (one colour per sticker). Solved = every sticker has its own face colour.
  function solved() { return Uint8Array.from(locations, l => FACE_INDEX[l.face]); }

  // Applies one move and returns a NEW cube. The old one is not changed, so we can keep earlier states.
  function apply(state, mv) {
    // zero quarter turns: nothing to do
    if (!mv.q) return state;
    // the table that says where every sticker goes
    const p = PERM[mv.axis][mv.mask][mv.q];
    // Uint8Array: a compact array of small numbers, fast to copy
    const out = new Uint8Array(54);
    // move the colour at place i to its new place p[i]
    for (let i = 0; i < 54; i++) out[p[i]] = state[i];
    return out;
  }
  // Applies a list of moves one after another.
  const applyAll = (state, moves) => moves.reduce(apply, state);

  // ---------------------------------------------------------------- checks
  // Each check compares stickers with the centre of their own face, so whole-cube
  // rotations (x, y, z) do not count as mistakes.
  // centreOf: the sticker number of each face's centre, e.g. centreOf.U
  const centreOf = {};
  // a centre sticker has two zeros in its position (it is in the middle of its face)
  locations.forEach((l, i) => { if (l.pos.filter(v => v === 0).length === 2) centreOf[l.face] = i; });

  // Counts the stickers (chosen by "filter") that do not match their face's centre colour. 0 = all good.
  function wrongStickers(state, filter) {
    // number of wrong stickers found so far
    let wrong = 0;
    // check every sticker the filter cares about
    locations.forEach((l, i) => {
      if (filter(l) && state[i] !== state[centreOf[l.face]]) wrong++;
    });
    // 0 means this part of the cube is correct
    return wrong;
  }
  // Filters: each one picks the stickers that one check looks at.
  // ALL = every sticker (used for "solved").
  const ALL = () => true;
  // how many of x, y, z are 0: 2 = centre, 1 = edge, 0 = corner
  const zeros = l => l.pos.filter(v => v === 0).length;
  // a corner piece has no zero in its position
  const isCorner = l => zeros(l) === 0;
  // CROSS: used by "expect cross"
  const CROSS = l => l.pos[1] === -1 && zeros(l) === 1;   // the 4 bottom edges, both stickers
  // LOWER_TWO: the bottom face plus the side stickers in the bottom two rows (used by "expect f2l")
  const LOWER_TWO = l => l.face === 'D' || (l.face !== 'U' && l.pos[1] <= 0);
  // F2L_AND_TOP: the first two layers plus the top face (used by "expect oll")
  const F2L_AND_TOP = l => LOWER_TWO(l) || l.face === 'U';
  // LINE: used by ZZ's "expect eoline"
  const LINE = l => l.pos[0] === 0 && l.pos[1] === -1 && zeros(l) === 1;          // bottom-front and bottom-back edges
  // BLOCK_222 and BLOCK_223: used by Petrus
  const BLOCK_222 = l => l.pos[0] <= 0 && l.pos[1] <= 0 && l.pos[2] <= 0;        // back-left-bottom 2x2x2
  const BLOCK_223 = l => l.pos[0] <= 0 && l.pos[1] <= 0;                         // left-bottom 2x2x3
  // LEFT_BLOCK: used by Roux's "expect first_block"
  const LEFT_BLOCK = l => l.pos[0] === -1 && l.pos[1] <= 0;                      // Roux first block (1x2x3)
  // TWO_BLOCKS: both 1x2x3 blocks on the left and right (Roux's "expect two_blocks")
  const TWO_BLOCKS = l => Math.abs(l.pos[0]) === 1 && l.pos[1] <= 0;
  // BLOCKS_AND_CORNERS: both blocks plus the top corners (Roux's "expect cmll")
  const BLOCKS_AND_CORNERS = l => TWO_BLOCKS(l) || (l.pos[1] === 1 && isCorner(l));

  // Find the 12 edge slots, and count how many edges are flipped.
  // Each flipped edge counts as two wrong stickers.
  // EDGE_SLOTS: list of [primary sticker, other sticker] for each of the 12 edges.
  const EDGE_SLOTS = [];
  // look at every sticker and keep the "primary" sticker of each edge
  locations.forEach((l, i) => {
    // only edge stickers (exactly one zero in the position)
    if (zeros(l) !== 1) return;
    // Primary sticker: on top/bottom edges it is the U/D sticker, on middle edges it is the F/B sticker.
    // This is the usual rule for "good" and "bad" edges in ZZ and Petrus.
    const primary = l.pos[1] !== 0 ? l.normal[1] !== 0 : l.normal[2] !== 0;
    // skip the non-primary sticker, it is found below as "other"
    if (!primary) return;
    // the other sticker of the same edge (same position, different direction)
    const other = locations.findIndex((m, j) => j !== i && m.pos.join(',') === l.pos.join(','));
    EDGE_SLOTS.push([i, other]);
  });
  // Counts flipped ("bad") edges. An edge is good when its most important colour is on its primary sticker.
  function badEdges(s) {
    // the current top/bottom colours and front/back colours (read from the centres, so rotations do not matter)
    const ud = [s[centreOf.U], s[centreOf.D]], fb = [s[centreOf.F], s[centreOf.B]];
    // number of flipped edges
    let bad = 0;
    for (const [p, q] of EDGE_SLOTS) {
      // the two colours of this edge
      const a = s[p], b = s[q];
      // The colour that must be on the primary sticker: a U/D colour if the edge has one, otherwise its F/B colour.
      const ref = ud.includes(a) ? a : ud.includes(b) ? b : fb.includes(a) ? a : b;
      // the wrong colour is on the primary sticker: this edge is flipped
      if (a !== ref) bad++;
    }
    return bad;
  }
  // Roux turns the middle slice freely, which moves the top, front, bottom and
  // back centres. Block checks therefore line the middle slice up first: they
  // try all four positions of M and keep the best.
  // the three M turns (M, M2, M'), taken from the move tables
  const M_TURNS = [1, 2, 3].map(q => PERM[0][2][q]);
  // Returns the smallest number of wrong stickers over the 4 positions of the middle slice.
  function sliceAligned(s, filter) {
    // first try the cube as it is
    let best = wrongStickers(s, filter);
    // then try it with each M turn applied
    for (const p of M_TURNS) {
      const t = new Uint8Array(54);
      // apply the M turn by hand (same as apply())
      for (let i = 0; i < 54; i++) t[p[i]] = s[i];
      // keep the best result
      best = Math.min(best, wrongStickers(t, filter));
    }
    return best;
  }

  // label: used in compiler messages. plain: used in the simple view.
  // CHECKS: every state an "expect" line can test. Each test returns the number of wrong stickers (0 = pass).
  const CHECKS = {
    // every sticker matches its centre
    solved: { label: 'solved', plain: 'solved', test: s => wrongStickers(s, ALL) },
    // the four bottom edges (CFOP step 1)
    cross: { label: 'the cross on the bottom face is solved', plain: 'showing a finished cross on the bottom', test: s => wrongStickers(s, CROSS) },
    // the first two layers (CFOP step 2)
    f2l: { label: 'first two layers solved', plain: 'solved on the bottom two layers', test: s => wrongStickers(s, LOWER_TWO) },
    // first two layers and the top colour (CFOP step 3)
    oll: { label: 'first two layers solved and top face one colour', plain: 'solved on the bottom two layers, with the top all one colour', test: s => wrongStickers(s, F2L_AND_TOP) },
    // no flipped edges; times 2 so it is counted in stickers like the others
    eo: { label: 'every edge is oriented', plain: 'free of flipped edges', test: s => 2 * badEdges(s) },
    // ZZ step 1: no flipped edges and the two bottom line edges in place
    eoline: { label: 'every edge is oriented and the bottom-front and bottom-back edges are in place', plain: 'free of flipped edges, with the bottom line in place', test: s => 2 * badEdges(s) + wrongStickers(s, LINE) },
    // Petrus steps 1 and 2
    block_222: { label: 'the 2×2×2 block at the back-left-bottom is built', plain: 'showing a finished 2×2×2 block', test: s => wrongStickers(s, BLOCK_222) },
    block_223: { label: 'the 2×2×3 block on the left-bottom is built', plain: 'showing a finished 2×2×3 block', test: s => wrongStickers(s, BLOCK_223) },
    // Roux steps 1 to 3 (these allow the middle slice to be turned)
    first_block: { label: 'the left 1×2×3 block is built', plain: 'showing a finished left block', test: s => sliceAligned(s, LEFT_BLOCK) },
    two_blocks: { label: 'both 1×2×3 side blocks are built', plain: 'showing both side blocks finished', test: s => sliceAligned(s, TWO_BLOCKS) },
    cmll: { label: 'both side blocks and the four top corners are solved', plain: 'showing both side blocks and the top corners finished', test: s => sliceAligned(s, BLOCKS_AND_CORNERS) }
  };

  // ---------------------------------------------------------------- orientation
  // Some published algorithms end with the whole cube turned (for example an
  // x' at the start that is never undone, or a wide move like l, which is L plus
  // a middle-slice turn). The pieces are still right, but the cube is held
  // differently, so checks that look at "the bottom two layers" would look at
  // the wrong layers. There are 24 ways to hold a cube; we list them once
  // (breadth-first search over x, y and z) and turn the cube back to the one
  // where every centre is on its home face.
  // Works out all 24 rotations once, when the page loads.
  const ROTATIONS = (() => {
    // the 9 rotation moves we can build from
    const steps = ['x', 'x2', "x'", 'y', 'y2', "y'", 'z', 'z2', "z'"].map(parseMove);
    // home = solved cube, seen = orientations already found, out = the rotations we keep
    const home = solved(), seen = new Set(), out = [];
    // start with the empty rotation (cube held normally)
    let level = [[]];
    // breadth-first: try all 1-move rotations, then 2-move ones, until nothing new is found
    while (level.length) {
      const next = [];
      // each rotation sequence found at this level
      for (const seq of level) {
        // k = which colour is on each face's centre, so it describes how the cube is held
        const s = applyAll(home, seq), k = FACES.map(f => s[centreOf[f]]).join('');
        // already found a shorter way to hold the cube like this
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(seq);
        // add one more rotation, but never on the same axis twice in a row (x then x2 is just x')
        for (const st of steps) if (!seq.length || seq[seq.length - 1].axis !== st.axis) next.push([...seq, st]);
      }
      // move on to the next level
      level = next;
    }
    // the list of 24 rotations, shortest first
    return out;
  })();
  // Returns the cube turned back so every centre is home, and the rotation
  // that did it ('' if the cube was already held the usual way). This only
  // works when the centres are on different faces, which is always true for a
  // real cube; a middle-slice turn that is not undone (like a lone M) cannot
  // be fixed by a rotation, and then the state is returned unchanged.
  // Turns the cube so that it is held the usual way (white on top, green in front).
  function normalize(state) {
    // try every rotation, shortest first, so we report the simplest fix
    for (const seq of ROTATIONS) {
      // the cube after this rotation
      const t = applyAll(state, seq);
      // every centre is on its own face: found it. Also return the rotation as text, e.g. "x".
      if (FACES.every((f, i) => t[centreOf[f]] === i)) return { state: t, rotation: seq.map(moveName).join(' ') };
    }
    // no rotation works (the middle slices are moved), so give the cube back unchanged
    return { state, rotation: null };
  }

  // Everything other files can use. They call it as Cube.parseMove, Cube.apply, and so on.
  root.Cube = {
    FACES, COLOR, COLOR_NAME, locations, parseMove, moveName, invert, isRotation,
    solved, apply, applyAll, CHECKS, normalize, ROTATIONS, faceOf: i => FACES[i],
    // where each sticker location goes under a move (used by the CFOP solver)
    perm: mv => (mv.q ? PERM[mv.axis][mv.mask][mv.q] : locations.map((_, i) => i)),
    centreOf
  };
  // In Node (for tests and tools), also export it with require().
  if (typeof module !== 'undefined') module.exports = root.Cube;
// Run the function right away, passing window (browser) or globalThis (Node).
})(typeof window !== 'undefined' ? window : globalThis);
