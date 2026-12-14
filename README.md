# Kubus Studio

Kubus Studio is a small Rubik's Cube project made for our Compilation Techniques final assignment.

It lets us type or click cube moves, then a small compiler reads the moves and a 3D cube shows what happens.

**Group members:** Anastasia Larasati, Catherine Isabelle Ong, Darrus Loamayer, Evelyn Jane Sutjiadi

## What the project does

The project has two main views:

- **Simple view:** We made this for people who are new to Rubik's Cubes or compilers. You can press the coloured buttons or use the keyboard. It does not show programming code here.
- **Code view:** This shows the Kubus program, the compiler stages, errors, the syntax tree and the cube result.

You can switch to the code view by clicking **Show the code**. You can also open `index.html#code`.

In the code view, **Copy share link** puts the program into the page link (`index.html#p=...`) and copies it, so anyone who opens the link sees the same program. **Save** downloads the program as a `.kubus` text file, and **Open** loads one from your computer.

Keyboard shortcuts in the code view (Cmd on a Mac, Ctrl elsewhere): **Cmd/Ctrl + Enter** plays or pauses the program, **Cmd/Ctrl + Shift + Enter** skips to the end, **Cmd/Ctrl + S** saves it and **Cmd/Ctrl + O** opens a file. They are also listed in the Notation tab. The **Shortcuts** button at the top of the page lists every keyboard shortcut, for both views and both key layouts.

## How to run

There is no need to install anything or set up a server.

1. Open `index.html` in a browser like Chrome, Edge or Firefox.
2. Turn the cube using the buttons or the keyboard.
3. Watch the cube move or open the code view to see how the compiler works.

## Basic Kubus language

Here are a few examples:

```text
let sexy = [R, U]
let sune = R U R' U R U2 R'
apply sune sune'
expect solved
apply (sexy)6
apply [R: U]
apply (R U R')'
reset
```

### Moves

- `U`, `D`, `L`, `R`, `F`, and `B` are normal face turns.
- Add `'` to turn a face in the opposite direction, such as `R'`.
- Add `2` for a half turn, such as `R2`.
- Cube slices can use `M`, `E`, or `S`.
- Wide moves can use `Rw` or `r`.
- Whole-cube rotations can use `x`, `y`, or `z`.
- Multiple normal moves can be written together, for example `RUR'U'`.
- A group can be repeated and reversed in either order: `(R U)2'` and `(R U)'2` mean the same thing.

### Statements

- `let name = moves` saves a move sequence.
- `apply moves` applies moves to the cube.
- `expect State` checks that the cube matches a certain state.
- `reset` brings the cube back to solved.

Names can contain lowercase letters, numbers and `_`, for example `my_sune`. Names cannot use capital letters or be the same as a move name.

## The compiler

The project has four main compiler stages:

1. **Lexer**
   
   It reads the text and splits it into small pieces called tokens. It catches characters that are not allowed (like `#` or `{`) and keywords written with capitals (`Apply` → "Did you mean apply?").

2. **Parser**
   
   It checks the order of the statements and creates a syntax tree. It gives a clear message for common mistakes, for example a misspelled keyword (`aply`), a bracket with no partner (`)`), a comma outside `[ ]`, a number with no move before it (`apply 2`), or a misspelled state (`expect sovled` → "Did you mean solved?"). After an error it skips to the next statement, so one mistake does not hide the others.

3. **Checker**
   
   It finds mistakes such as unknown names (with "did you mean"), names used before their `let`, names that use themselves, names defined twice or never used, too many repeats, a line that would make more than 100,000 moves, unusual move numbers (`R22` → "Did you mean R2?"), `R''`, empty brackets, and moves that can be merged (`R R R` → `R'`). It also checks `expect` statements using the cube model.

   The size of every `let` and `apply` line is worked out from the syntax tree before anything is expanded, so a short program with nested commutators can no longer grow into millions of moves (see `eval/size_check_before_after.md`).

   It also works out the **order** of a move sequence: how many times it must be repeated to bring the cube back to where it started (the LCM of the sticker cycle lengths). `R U R' U'` has order 6 and `R U` has order 105. This is used to warn about repeats longer than needed (`(R U R' U')7` is the same as doing it once) and names that do nothing. It also adds a note when a statement carries on onto the next line, since newlines do not end a statement, and when `reset` is used on a cube that is already solved.

4. **Optimizer**
   
   It removes wasted moves. For example, `R R'` becomes nothing, and repeated moves can be shortened.

After optimization, the moves are run on the cube model.

The **Moves** tab shows, for every `apply` line, the moves before and after the optimizer and three move counts: **HTM** (each face turn counts 1, so `R2` = 1), **QTM** (quarter turns, so `R2` = 2) and **STM** (a middle slice like `M` also counts 1). Whole-cube turns are not counted. It also shows the line's **order** (how many repeats bring the cube back), and **Copy inverse** copies the moves that undo the line.

## Keyboard controls

In the simple view, you can control the cube with either keyboard layout.

### Letter layout

- `U`, `R`, `F`, `D`, `L`, `B` turn the matching face clockwise.
- Hold `Shift` to turn the other way.
- Press `2` to make the previous turn a half turn.
- `M`, `E`, and `S` turn the middle slices.
- `X`, `Y`, and `Z` rotate the whole cube.
- Backspace removes the last turn.

### csTimer layout

The app also supports a csTimer-style layout:

- `I` / `K` = `R` / `R'`
- `J` / `F` = `U` / `U'`
- `H` / `G` = `F` / `F'`
- Other keys are shown in the page when this layout is selected.

## Learning to solve

For beginners, the simple view has a **Learn to solve** card (the welcome card links to it). It teaches the beginner layer-by-layer method in 7 steps (after mixing it up in step 0): a yellow cross on the bottom, the bottom corners, the middle layer, a white cross on top, the whole top white, the top corners, then the top edges. It starts with **step 0, Mix it up**, which tells you to mix up a real cube first and plays the mix-up on the screen cube. Then each step's **Show me** button plays only that step's recipe on it, so the cube is solved a step at a time: after step 1 only the cross is done, and the cube is solved only after step 7. Each step explains the goal and what to do in plain words and shows its recipe as coloured move chips (hover over one to see it in words). When a step finishes, the next one opens. The mixed-up cube is made by undoing all seven recipes from a solved cube, and the walkthrough is a normal Kubus program, so the compiler checks it with `expect cross`, `expect f2l`, `expect oll` and `expect solved`. Every recipe was checked on the cube model: each keeps everything the earlier steps solved.

The card starts with how to read a recipe (U D F B L R, `'` and `2`). The **Rubik's glossary** button at the top of the page explains the words cubers use (edge, corner, F2L, OLL, PLL, ...). Cubing words in the speed method cards (CFOP, F2L, OLL, PLL, CMLL, EOLine, ...) have a dotted underline and explain themselves when you hover over them.

## Solving the cube

The app can solve the current cube using four methods:

- CFOP
- Roux
- ZZ
- Petrus

It can also compare the methods and show how many turns each one needs. The chosen solve can be played step by step.

## Solving methods

| Method | Main stages |
|---|---|
| CFOP | Cross, F2L, OLL, PLL |
| Roux | First block, second block, CMLL, last six edges |
| ZZ | EOLine, left block, right block, OCLL, PLL |
| Petrus | 2×2×2 block, 2×2×3 block, edge orientation, rest of F2L, OCLL, PLL |

The solution is also written as a Kubus program. Each solving stage is followed by an `expect` statement, so the compiler can check whether the stage is correct.

## Checking algorithm collections

The **Check algorithms** tab (and `node tools/evaluate.js`) reads lines written as `name | class | moves`, runs each algorithm on a solved cube and checks it does what its class promises:

| Class | The algorithm must |
|---|---|
| `PLL` | keep the first two layers and the top colour, and not do nothing |
| `OLL` | keep the first two layers and change the top colour (otherwise it is really a PLL) |
| `ZBLL`, `COLL` | keep the first two layers and every edge oriented, and not do nothing |
| `ID` | bring the cube back to solved |

If an algorithm ends with the whole cube turned (for example it starts with `x'` and never undoes it), Kubus turns the cube back before checking and adds a note saying which rotation to add.

## Short description of the files

```text
index.html    Main page layout
style.css     Design and page styling
app.js        Buttons, views and user interface
kubus.js      Compiler, parser, checker and optimizer
cube.js       54 stickers and cube movements
solver.js     CFOP solver
methods.js    Roux, ZZ and Petrus solvers
render.js     3D cube drawing and turn animation
examples.js   Example programs and the Load menu
tests.js      Automatic tests for the compiler

data/         2,702 real algorithms (PLL, OLL, COLL, ZBLL) from SpeedCubeDB
eval/         Evaluation results for the report (results.md and CSV files)
tests/        golden.json: the compiler's answers for 69 programs, used to spot unwanted changes
tools/        evaluate.js (makes eval/), make_golden.js (makes tests/golden.json),
              import_algsets.py (makes data/)
```

## Test results

We tested the solvers by creating random cube scrambles.

- 1,000 random scrambles were solved using all four methods. Every final solve and stage check was correct.
- Roux used about 44.7 turns on average.
- ZZ used about 50.2 turns on average.
- Petrus used about 52.4 turns on average.
- CFOP used about 59.3 turns on average.

Roux was the shortest method for 64% of the tested scrambles. ZZ was shortest for 21%, Petrus for 13%, and CFOP for 3%.

We also tested CFOP with 2,300 random scrambles. Every scramble was solved and every stage passed its check. Its average solving time was about 16 milliseconds.

### Compiler tests

Run the tests with Node.js:

```
node tests.js
```

The file runs 50 small programs and checks that each one gives the right message, checks that all 6 example programs and the 23 sample algorithms give the expected results, checks the algorithm classes and cube rotations, compiles 20,000 random programs to make sure the compiler never crashes, checks that deeply nested programs are rejected quickly, checks the order of 8 known sequences, checks the three move counts (HTM, QTM, STM), checks that algorithms followed by their inverse give back the solved cube, and checks the cube model itself (every move done 4 times does nothing, a scramble followed by its inverse gives back the solved cube, R and L commute but R and U do not). It also compiles the 69 saved programs in `tests/golden.json` again and checks the answers have not changed. Current result: 165 passed, 0 failed. The compiler handles about 25,000 scrambles per second.

Testing found three bugs, which are now fixed:

- An unclosed bracket at the end of the program (`apply (R U`) used to crash the compiler.
- The 100,000-move limit only covered repeats. Seven lines of nested commutators expanded to 65 million moves and crashed the page. Now every line's size is checked before it is expanded.
- In the simple view, the middle slice and whole-cube buttons (M, E, S, x, y, z) did nothing when clicked, because only the face buttons had a click handler. They now work.

## Evaluation

Run `node tools/evaluate.js` (about 40 seconds). It writes `eval/results.md` with these results:

- **Real algorithms:** all 2,702 algorithms from SpeedCubeDB (104 PLL, 240 OLL, 160 COLL, 2,198 ZBLL) pass their class check, and every one matches the case it is listed under. 29 of them end with the whole cube turned, which Kubus points out.
- **Typo test:** we made every possible single typo in those algorithms (146,122 typos: a deleted move, a flipped move, a wrong half turn, or two moves swapped). The class check catches 97.5% of the typos that change what the algorithm does. Swapped moves are the hardest to catch (91%).
- **End to end:** 1,000 random scrambles solved with CFOP, Roux, ZZ and Petrus, every stage checked with `expect`: 4,000 of 4,000 verified. The optimizer removes 1 to 3% of the solvers' moves, where one stage cancels with the next.
- **Speed:** from 1,000 to 50,000 scrambles (1 million moves) the time per move stays at about 1.7 microseconds, so the compiler is linear in the size of its input.

## Using AI tools

We used Claude, an AI tool made by Anthropic, to help write the code and README and to help find and fix bugs. We reviewed the results and tested the project as a group before finishing it.

The project in this folder (the compiler in `kubus.js`, the cube model, the solvers and the web page) was written with Claude. Claude also wrote the files in `tools/`, the size check in `kubus.js`, the rotation and ZBLL/COLL checks, the share link, the order and the QTM/STM move counts in the Moves tab, the Copy inverse button, Save and Open, the code view keyboard shortcuts and the Shortcuts list, the Learn to solve guide, the Rubik's glossary, and most of the tests. The algorithms in `data/` come from SpeedCubeDB, not from us or from AI.

Our own work was planning the project and the Kubus language, testing the compiler and the app, finding bugs, reviewing and merging the changes, and making sure each of us can explain how every compiler stage works.
