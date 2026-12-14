// Ready-made programs for the Load menu and algorithm checks.
// The example programs shown in the "Example" menu of the code view.
// Each one has an id (used in code and tests), a label (shown in the menu) and the Kubus source text.
window.KUBUS_EXAMPLES = [
  // Example 1: a short tour of the language (let, apply, expect, reset).
  {
    // id: a short name used in code (tests.js looks some of them up by id)
    id: 'tour',
    // label: the text shown in the Example menu
    label: '1. Start here: a quick tour',
    // source: the Kubus program itself. The // lines inside it are Kubus comments, not JavaScript ones.
    source: `// Welcome to Kubus. Lines starting with // are notes.
// Click a line, then open "Step by step" to see what happens.

// "let" gives a set of moves a name so we can reuse it.
let sexy = [R, U]                 // means R U R' U'
let sune = R U R' U R U2 R'       // a famous speedcubing algorithm

// 1. sune' means "sune backwards", so these cancel out completely
apply sune sune'
expect solved                     // check: is the cube solved here?

// 2. Doing "sexy" 6 times (24 moves) brings the cube back to solved
apply (sexy)6
expect solved

// 3. A T-perm only swaps pieces in the top layer
let t_perm = R U R' U' R' F R2 U' R' U' R U R' F'
apply t_perm
expect oll                        // bottom two layers and top colour still done
reset                             // back to a solved cube

// 4. Scramble the cube. Press Play on the right to watch it.
apply F2 D' L2 U R2 D2 B2 U' F2 R' B D L' B' U2 R F' L U2 F
`
  },
  // Example 2: shows each kind of thing the optimizer can shorten or cancel.
  {
    id: 'optimizer',
    label: '2. How the optimizer saves moves',
    source: `// Each line shows one thing the optimizer does.
// Open the "Moves" tab to compare what you wrote with what runs.
apply R R R          // three quarter turns: R'
apply U U2           // U'
apply R L R'         // R and L turn the same axis, so R and R' still cancel: L
apply [R: U]         // conjugate [A: B] = A B A': R U R'
apply (R U R')'      // inverse: R U' R'
apply (R U)3 (U' R')3   // cancels completely
reset
`
  },
  // Example 3: Sune passes "expect f2l" but fails "expect oll".
  // It shows a failing check on purpose (tests.js expects exactly 1 error here).
  {
    id: 'oll',
    label: '3. Checking an algorithm (Sune)',
    source: `// Sune keeps the first two layers, so "expect f2l" holds.
// It twists three top corners, so "expect oll" fails.
apply R U R' U R U2 R'
expect f2l
expect oll
`
  },
  // Example 4: the superflip, then its inverse, to show the cube comes back to solved.
  {
    id: 'superflip',
    label: '4. The superflip: every edge flipped',
    source: `// The superflip flips every edge. It needs 20 moves, the most
// any position on a 3x3 needs.
let superflip = U R2 F B R B2 R U2 L B2 R U' D' R2 F R' L B2 U2 F2
apply superflip
apply superflip'
expect solved
apply superflip
`
  },
  // Example 5: one mistake for each compiler stage.
  // It has errors on purpose (tests.js expects exactly 4 errors here).
  {
    id: 'errors',
    label: '5. Mistakes the compiler catches',
    source: `// One mistake for each compiler stage
let sexy = [R, U
apply sexy
apply R Q U          // lexer: Q is not a move
apply sexyy          // checker: unknown name
apply (R U)0         // checker: repeats zero times
expect sovled        // parser: not a known state
`
  },
  // Example 6: a real Roux solve, with an expect after each step to prove that step worked.
  {
    id: 'roux',
    label: '6. A Roux solve, checked step by step',
    source: `// A competition scramble, solved with the Roux method in 37 turns.
// Each step is a named recipe, and each expect proves that step worked.
apply D2 F2 U' B2 R2 U F2 D' L2 U2 F' L' D R' B' U2 F R2 D' F

let left_block = U B2 D2 B' D B' D2 L'         // a 1x2x3 block on the left
let right_block = U' M2 U' R r U' R U' R2      // the same on the right: only R, r, U, M
let top_corners = L' U R U' L U R' U2          // CMLL: the four top corners
let last_six_edges = M U M2 U M U2 M' U M U M' U2   // only M and U turns

apply left_block
expect first_block
apply right_block
expect two_blocks
apply top_corners
expect cmll
apply last_six_edges
expect solved
`
  }
];

// The starting list in the "Check algorithms" tab. Each line is: name | class | moves.
// "Jb-x" has a typo on purpose, so the checker has something to catch
// (tests.js checks that Jb-x is the only one that fails).
window.KUBUS_ALGSET = `// name | class | algorithm     (class: PLL, OLL, ZBLL, COLL or ID)
// The full sets (2,702 algorithms) are in the data folder: paste one in here.
// Edit freely. One of these has a typo on purpose.
T     | PLL | R U R' U' R' F R2 U' R' U' R U R' F'
Jb    | PLL | R U R' F' R U R' U' R' F R2 U' R'
Ja    | PLL | L' U' L F L' U' L U L F' L2 U L
Ra    | PLL | R U' R' U' R U R D R' U' R D' R' U2 R'
Rb    | PLL | R2 F R U R U' R' F' R U2 R' U2 R
Aa    | PLL | x R' U R' D2 R U' R' D2 R2 x'
Ab    | PLL | x R2 D2 R U R' D2 R U' R x'
Ua    | PLL | M2 U M U2 M' U M2
Ub    | PLL | M2 U' M U2 M' U' M2
H     | PLL | M2 U M2 U2 M2 U M2
Z     | PLL | M' U M2 U M2 U M' U2 M2
Y     | PLL | F R U' R' U' R U R' F' R U R' U' R' F R F'
F     | PLL | R' U' F' R U R' U' R' F R2 U' R' U' R U R' U R
V     | PLL | R' U R' U' y R' F' R2 U' R' U R' F R F
E     | PLL | x' L' U L D' L' U' L D L' U' L D' L' U L D x
Na    | PLL | R U R' U R U R' F' R U R' U' R' F R2 U' R' U2 R U' R'
Nb    | PLL | R' U R U' R' F' U' F R U R' F R' F' R U' R
Gb    | PLL | R' U' R U D' R2 U R' U R U' R U' R2 D
Sune  | OLL | R U R' U R U2 R'
Anti  | OLL | R U2 R' U' R U' R'
T-OLL | OLL | R U R' U' R' F R F'
Jb-x  | PLL | R U R' F' R U R' U' R' F R2 U' R U'
Sexy6 | ID  | (R U R' U')6
`;
