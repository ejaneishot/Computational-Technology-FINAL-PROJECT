# Kubus Studio

A small programming language for Rubik's cube algorithms, with a compiler and a GUI that animates a 3D cube.

## Run it

Open `index.html` in Chrome, Edge or Firefox. There's nothing to install and no server needed.

The page opens in the **simple view**, made for people who have never touched a cube or a compiler. You turn the cube with colour-coded buttons labelled in real cube notation (`R`, `R'`, `R2`) or with the keyboard, and a card explains in plain words what the compiler did. No program code is shown.

- Tap **Show the code** (or open the page with `#code` at the end of its address) for the full code view: the program behind your taps, the four compiler stages, and the Step by step, Messages, Moves, Check algorithms, Tokens, Syntax tree and Grammar tabs.
- Both views share one program. Every tap in the simple view adds a move to it, and the same compiler runs it.
- **Take the tour** explains whichever view you're in.

## The language

```
let sexy = [R, U]                 // commutator [A, B] = A B A' B'
let sune = R U R' U R U2 R'
apply sune sune'                  // the optimizer cancels all 14 moves
expect solved                     // checked at compile time on the cube model
apply (sexy)6                     // repeat
apply [R: U]                      // conjugate [A: B] = A B A'
apply (R U R')'                   // inverse
reset                             // back to solved
```

- **Moves:** `U D L R F B` with `'`, `2` or `2'`; slices `M E S`; wide moves `Rw` or `r`; rotations `x y z`. Uppercase moves can be written together: `RUR'U'`.
- **Statements:** `let name = moves`, `apply moves`, `expect State`, `reset`.
- **`expect` checks the cube at that point.** There is one state for each stage of the four solving methods:
  - `solved`: every face is one colour.
  - CFOP: `cross` (four bottom edges form a cross), `f2l` (first two layers solved), `oll` (first two layers solved and the top face one colour).
  - Roux: `first_block` (left 1×2×3 block), `two_blocks` (both side blocks), `cmll` (both blocks and the four top corners). These line up the middle slice first, because Roux turns it freely.
  - ZZ: `eoline` (every edge oriented, bottom-front and bottom-back edges in place).
  - Petrus: `block_222` (back-left-bottom 2×2×2 block), `block_223` (left-bottom 2×2×3 block), `eo` (every edge oriented).

## Files

```
index.html       page layout
css/style.css    styling
js/app.js        the GUI (keep this)
js/kubus.js      PROTOTYPE compiler: DFA lexer, recursive descent parser, checker,
                 expander, peephole optimizer, grammar analysis (replace this)
js/cube.js       cube model: 54 stickers, moves as precomputed permutations
js/solver.js     CFOP solver
js/methods.js    Roux, ZZ and Petrus solvers on one search engine, plus the comparison
js/render.js     3D cube drawn on a canvas, with turn animations
js/examples.js   examples in the "Load" menu and the sample algorithm set
```

## Compiler pipeline

1. **Lexer:** a hand-built DFA with longest match. Lowercase moves are matched as identifiers, then reclassified, the same way keywords are.
2. **Parser:** recursive descent over an LL(1) grammar (77 table entries, 0 conflicts, shown in the Grammar tab), with panic-mode recovery at the next statement.
3. **Checker:** unknown names (with "did you mean"), a `let` that uses itself, duplicate names, unused names, zero or huge repeats, and moves that could be merged (`R R R` can be written `R'`).
4. **Expander (IR):** names, groups, repeats, inverses, commutators and conjugates become a flat list of moves `{ axis, layers, quarter turns }`.
5. **Optimizer:** a peephole pass with a stack. Turns about the same axis commute, so it merges across them (`R L R'` becomes `L`), and cancellations cascade (`sune sune'` becomes nothing).
6. **Evaluation:** the optimized moves run on the cube model, and every `expect` is checked.

## Replacing the prototype compiler with your own

`app.js` only uses `Kubus.compile`, `Kubus.checkAlgs`, `Kubus.speedTest`, `Kubus.metrics` and `Kubus.grammar`. Keep those names and return shapes (see the top of `kubus.js`), and you can rewrite the lexer, parser and checker one at a time while the GUI keeps working.

## Data for the evaluation chapter

- **Check algorithms tab:** verifies a list of algorithms. The sample has 18 PLLs, 3 OLLs and one deliberate typo, which it catches. Paste in a full public algorithm collection to look for broken entries.
- **Speed test:** compiles 1,000 to 10,000 random scrambles through the whole pipeline. For the report, run the same test on the scrambles table in the WCA results export (worldcubeassociation.org/export/results).

## AI use

These files were generated with Claude. The project spec asks for a declaration of Generative AI use, so list them in it.

## Turning the cube

- **Buttons:** each side has `U`, `U'` and `U2` style buttons. The "Middle slices and whole-cube turns" panel adds `M E S` and `x y z`.
- **Keyboard (Letters):** `U R F D L B` turn a side clockwise, Shift turns it the other way, `2` makes the last turn a half turn, `M E S` turn slices, `X Y Z` turn the whole cube, Backspace undoes.
- **Keyboard (csTimer style):** the layout of csTimer's virtual cube (`I`/`K` = R/R', `J`/`F` = U/U', `H`/`G` = F/F', and so on). The page shows the full map when this layout is on.

## Solving methods

The **Solve it like a speedcuber** card solves the current cube with CFOP, Roux, ZZ or Petrus and plays the chosen one step by step. The other three solve the same cube too, and a comparison shows which needs the fewest turns (with a time estimate at 6 turns a second). **Watch** plays any of them. The solution is written into the program as named steps, each followed by the `expect` check for that stage, so the compiler verifies every stage.

| Method | Steps (and the check after each) |
|---|---|
| CFOP | cross (`cross`), four F2L pairs (`f2l`), OLL (`oll`), PLL (`solved`) |
| Roux | first block (`first_block`), second block (`two_blocks`), CMLL (`cmll`), last six edges (`solved`) |
| ZZ | EOLine (`eoline`), left block (`first_block`), right block (`f2l`), OCLL (`oll`), PLL (`solved`) |
| Petrus | 2×2×2 (`block_222`), 2×2×3 (`block_223`), edge orientation (`eo`), rest of F2L (`f2l`), OCLL (`oll`), PLL (`solved`) |

### How the search works (`methods.js`)

Each stage is a goal ("these five pieces in place") plus the turns it may use. The engine works on coordinates instead of stickers: where one edge or corner is (24 values), which slot an edge is in when edges can't flip (12), or which edges are flipped (4,096 patterns). Every turn becomes a lookup table per coordinate.

- **Exact tables:** when a whole stage fits, a breadth-first search from the goal records the distance of every position, and the solver walks downhill. This gives the fewest possible turns for that stage. Used for ZZ's EOLine (270,336 positions), left block (362,880, `L U R` only) and right block (56,700, `R U` only), Roux's second block (1,088,640, `R r U M`), and Petrus's 2×2×2 and 2×2×3.
- **IDA*:** Roux's first block and Petrus's edge orientation use iterative-deepening search, pruned by the largest of several smaller tables.
- **Roux's last six edges:** middle-slice turns move the centres, so this stage has its own table over 6 edges, their flips, the centre position and the top-layer turn (737,280 slots, 2 turns: `M` and `U`).
- **Last layer:** CMLL, OCLL and PLL try combinations of standard algorithms with the four top-layer turns and keep the shortest that passes the check.

Tables take about 1.5 s to build in total. The page builds them in small pieces while it's idle.

### Results

1,000 random scrambles, solved with all four methods: every solve correct, and every stage passed its check (a separate run checked 9,500 stages). Average turns (a middle-slice turn counts as one):

| Method | Turns | Per step | Solve time |
|---|---|---|---|
| Roux | 44.7 | first block 7.1, second block 9.9, CMLL 16.7, last six edges 11.1 | ~1 ms |
| ZZ | 50.2 | EOLine 6.1, left 9.7, right 10.1, OCLL 8.9, PLL 15.5 | ~1 ms |
| Petrus | 52.4 | 2×2×2 6.0, 2×2×3 6.2, edges 5.4, F2L 10.0, OCLL 9.0, PLL 15.8 | ~1 ms |
| CFOP | 59.3 | cross 5.8, F2L 23.2, OLL 14.9, PLL 15.5 | ~25 ms |

Roux had the fewest turns on 64% of scrambles, ZZ on 21%, Petrus on 13% and CFOP on 3%. That matches what speedcubers say: Roux is the most move-efficient, CFOP needs the most turns but its turns are easy to do fast.

### The CFOP solver (`solver.js`)

1. **Cross:** the four bottom edges, solved optimally. A breadth-first search fills a pruning table over all 190,080 positions of those edges, and the solver follows it downhill.
2. **First two layers:** each corner and edge pair is found with IDA* search. The heuristic is the largest of several small pruning tables: the pair itself (576 positions), the pairs already solved, and each cross edge. The easiest remaining pair always goes first.
3. **Top colour (OLL):** "2-look". It orients the edges (3 algorithms), then the corners (7 algorithms), trying each with the four possible turns of the top layer and keeping the shortest combination that works.
4. **Top layer (PLL):** one of 18 standard algorithms if one fits, otherwise "2-look" (corners, then edges).

Results: 2,300 random scrambles, every one solved, with every stage passing its check. A solve averages about 16 ms (worst about 0.45 s) and about 59 turns: cross 5.8, F2L 23, OLL 15, PLL 15.5. That's roughly what a speedcuber uses.
