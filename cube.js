/*
 * Cube model: a 3x3x3 cube as 54 sticker locations.
 *
 * Every location has a cubie position (x, y, z in -1..1) and an outward
 * normal. A move turns the stickers in some layers 90 degrees about one axis.
 * Each basic quarter turn is precomputed once as a permutation of the 54
 * locations, so applying a move is a single array shuffle.
 *
 * Axes: x points right (R), y points up (U), z points to the front (F).
 * A "positive" quarter turn is clockwise when you look at the +axis face,
 * i.e. the direction of R, U and F.
 */
(function (root) {
  'use strict';

  const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
  const NORMAL = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
  // WCA scrambling orientation: white on top, green in front.
  const COLOR = { U: '#f4f4f0', R: '#e8293a', F: '#22b45c', D: '#ffd23f', L: '#ff8a1f', B: '#2a6cf0' };
  const COLOR_NAME = { U: 'white', R: 'red', F: 'green', D: 'yellow', L: 'orange', B: 'blue' };

  // Move table: axis (0 x, 1 y, 2 z), layer mask (bit0 = layer -1, bit1 = 0, bit2 = +1),
  // and direction relative to the positive turn.
  const MOVES = {
    R: [0, 4, 1], L: [0, 1, -1], M: [0, 2, -1], r: [0, 6, 1], l: [0, 3, -1], x: [0, 7, 1],
    U: [1, 4, 1], D: [1, 1, -1], E: [1, 2, -1], u: [1, 6, 1], d: [1, 3, -1], y: [1, 7, 1],
    F: [2, 4, 1], B: [2, 1, -1], S: [2, 2, 1], f: [2, 6, 1], b: [2, 3, -1], z: [2, 7, 1]
  };
  const WIDE = { Rw: 'r', Lw: 'l', Uw: 'u', Dw: 'd', Fw: 'f', Bw: 'b' };

  // ---------------------------------------------------------------- geometry
  const locations = [];
  for (const f of FACES) {
    const n = NORMAL[f], axis = n.findIndex(v => v !== 0);
    const others = [0, 1, 2].filter(a => a !== axis);
    for (let a = 1; a >= -1; a--) {
      for (let b = -1; b <= 1; b++) {
        const p = [0, 0, 0];
        p[axis] = n[axis];
        // rows top to bottom, columns left to right as you face the sticker
        p[others[0]] = others[0] === 1 ? a : b;
        p[others[1]] = others[1] === 1 ? a : (others[0] === 1 ? b : a);
        locations.push({ face: f, pos: p, normal: n.slice() });
      }
    }
  }
  const key = (p, n) => p.join(',') + '|' + n.join(',');
  const index = new Map(locations.map((l, i) => [key(l.pos, l.normal), i]));
  if (index.size !== 54) throw new Error('cube geometry is broken');

  // Rotate a vector by one positive quarter turn about an axis (-90 degrees).
  function rot([x, y, z], axis) {
    if (axis === 0) return [x, z, -y];
    if (axis === 1) return [-z, y, x];
    return [y, -x, z];
  }

  // perm[axis][mask][q] : new location of the sticker at each location.
  const PERM = [0, 1, 2].map(axis => {
    const byMask = {};
    for (let mask = 1; mask <= 7; mask++) {
      const one = locations.map(l => {
        if (!(mask & (1 << (l.pos[axis] + 1)))) return index.get(key(l.pos, l.normal));
        return index.get(key(rot(l.pos, axis), rot(l.normal, axis)));
      });
      const q2 = one.map(i => one[i]), q3 = one.map(i => one[one[i]]);
      byMask[mask] = [null, one, q2, q3];
    }
    return byMask;
  });

  // ---------------------------------------------------------------- moves
  // Parse one move token ("R", "U2", "F'", "Rw2'", "r", "M'", "x2") into
  // { axis, mask, q } where q is 1..3 positive quarter turns (0 = no-op).
  function parseMove(text) {
    const m = /^([URFDLB]w|[URFDLBMESudlrfbxyz])(\d*)('?)$/.exec(text.replace(/’/g, "'"));
    if (!m) return null;
    const base = WIDE[m[1]] || m[1];
    const [axis, mask, dir] = MOVES[base];
    const n = m[2] === '' ? 1 : parseInt(m[2], 10);
    const q = (((dir * n * (m[3] ? -1 : 1)) % 4) + 4) % 4;
    return { axis, mask, q };
  }

  // The standard name for a move, e.g. { axis: 0, mask: 4, q: 3 } -> "R'".
  function moveName(mv) {
    for (const [name, [axis, mask, dir]] of Object.entries(MOVES)) {
      if (axis === mv.axis && mask === mv.mask) {
        const turns = (((mv.q * dir) % 4) + 4) % 4;
        return name + ['', '', '2', "'"][turns];
      }
    }
    return '?';
  }

  const invert = mv => ({ ...mv, q: (4 - mv.q) % 4 });
  const isRotation = mv => mv.mask === 7;

  // ---------------------------------------------------------------- state
  const FACE_INDEX = Object.fromEntries(FACES.map((f, i) => [f, i]));
  function solved() { return Uint8Array.from(locations, l => FACE_INDEX[l.face]); }

  function apply(state, mv) {
    if (!mv.q) return state;
    const p = PERM[mv.axis][mv.mask][mv.q];
    const out = new Uint8Array(54);
    for (let i = 0; i < 54; i++) out[p[i]] = state[i];
    return out;
  }
  const applyAll = (state, moves) => moves.reduce(apply, state);

  // ---------------------------------------------------------------- checks
  // Each check compares stickers with the centre of their own face, so whole-cube
  // rotations (x, y, z) do not count as mistakes.
  const centreOf = {};
  locations.forEach((l, i) => { if (l.pos.filter(v => v === 0).length === 2) centreOf[l.face] = i; });

  function wrongStickers(state, filter) {
    let wrong = 0;
    locations.forEach((l, i) => {
      if (filter(l) && state[i] !== state[centreOf[l.face]]) wrong++;
    });
    return wrong;
  }
  const ALL = () => true;
  const zeros = l => l.pos.filter(v => v === 0).length;
  const isCorner = l => zeros(l) === 0;
  const CROSS = l => l.pos[1] === -1 && zeros(l) === 1;   // the 4 bottom edges, both stickers
  const LOWER_TWO = l => l.face === 'D' || (l.face !== 'U' && l.pos[1] <= 0);
  const F2L_AND_TOP = l => LOWER_TWO(l) || l.face === 'U';
  const LINE = l => l.pos[0] === 0 && l.pos[1] === -1 && zeros(l) === 1;          // bottom-front and bottom-back edges
  const BLOCK_222 = l => l.pos[0] <= 0 && l.pos[1] <= 0 && l.pos[2] <= 0;        // back-left-bottom 2x2x2
  const BLOCK_223 = l => l.pos[0] <= 0 && l.pos[1] <= 0;                         // left-bottom 2x2x3
  const LEFT_BLOCK = l => l.pos[0] === -1 && l.pos[1] <= 0;                      // Roux first block (1x2x3)
  const TWO_BLOCKS = l => Math.abs(l.pos[0]) === 1 && l.pos[1] <= 0;
  const BLOCKS_AND_CORNERS = l => TWO_BLOCKS(l) || (l.pos[1] === 1 && isCorner(l));

  // Edge orientation: an edge is "good" when its top/bottom colour (or, if it
  // has none, its front/back colour) is on the slot's top/bottom sticker (or
  // front/back sticker for the middle layer). Good edges never need a front or
  // back quarter turn. Each bad edge counts as two wrong stickers.
  const EDGE_SLOTS = [];
  locations.forEach((l, i) => {
    if (zeros(l) !== 1) return;
    const primary = l.pos[1] !== 0 ? l.normal[1] !== 0 : l.normal[2] !== 0;
    if (!primary) return;
    const other = locations.findIndex((m, j) => j !== i && m.pos.join(',') === l.pos.join(','));
    EDGE_SLOTS.push([i, other]);
  });
  function badEdges(s) {
    const ud = [s[centreOf.U], s[centreOf.D]], fb = [s[centreOf.F], s[centreOf.B]];
    let bad = 0;
    for (const [p, q] of EDGE_SLOTS) {
      const a = s[p], b = s[q];
      const ref = ud.includes(a) ? a : ud.includes(b) ? b : fb.includes(a) ? a : b;
      if (a !== ref) bad++;
    }
    return bad;
  }
  // Roux turns the middle slice freely, which moves the top, front, bottom and
  // back centres. Block checks therefore line the middle slice up first: they
  // try all four positions of M and keep the best.
  const M_TURNS = [1, 2, 3].map(q => PERM[0][2][q]);
  function sliceAligned(s, filter) {
    let best = wrongStickers(s, filter);
    for (const p of M_TURNS) {
      const t = new Uint8Array(54);
      for (let i = 0; i < 54; i++) t[p[i]] = s[i];
      best = Math.min(best, wrongStickers(t, filter));
    }
    return best;
  }

  // label: used in compiler messages. plain: used in the simple view.
  const CHECKS = {
    solved: { label: 'solved', plain: 'solved', test: s => wrongStickers(s, ALL) },
    cross: { label: 'the cross on the bottom face is solved', plain: 'showing a finished cross on the bottom', test: s => wrongStickers(s, CROSS) },
    f2l: { label: 'first two layers solved', plain: 'solved on the bottom two layers', test: s => wrongStickers(s, LOWER_TWO) },
    oll: { label: 'first two layers solved and top face one colour', plain: 'solved on the bottom two layers, with the top all one colour', test: s => wrongStickers(s, F2L_AND_TOP) },
    eo: { label: 'every edge is oriented', plain: 'free of flipped edges', test: s => 2 * badEdges(s) },
    eoline: { label: 'every edge is oriented and the bottom-front and bottom-back edges are in place', plain: 'free of flipped edges, with the bottom line in place', test: s => 2 * badEdges(s) + wrongStickers(s, LINE) },
    block_222: { label: 'the 2×2×2 block at the back-left-bottom is built', plain: 'showing a finished 2×2×2 block', test: s => wrongStickers(s, BLOCK_222) },
    block_223: { label: 'the 2×2×3 block on the left-bottom is built', plain: 'showing a finished 2×2×3 block', test: s => wrongStickers(s, BLOCK_223) },
    first_block: { label: 'the left 1×2×3 block is built', plain: 'showing a finished left block', test: s => sliceAligned(s, LEFT_BLOCK) },
    two_blocks: { label: 'both 1×2×3 side blocks are built', plain: 'showing both side blocks finished', test: s => sliceAligned(s, TWO_BLOCKS) },
    cmll: { label: 'both side blocks and the four top corners are solved', plain: 'showing both side blocks and the top corners finished', test: s => sliceAligned(s, BLOCKS_AND_CORNERS) }
  };

  root.Cube = {
    FACES, COLOR, COLOR_NAME, locations, parseMove, moveName, invert, isRotation,
    solved, apply, applyAll, CHECKS, faceOf: i => FACES[i],
    // where each sticker location goes under a move (used by the CFOP solver)
    perm: mv => (mv.q ? PERM[mv.axis][mv.mask][mv.q] : locations.map((_, i) => i)),
    centreOf
  };
  if (typeof module !== 'undefined') module.exports = root.Cube;
})(typeof window !== 'undefined' ? window : globalThis);
