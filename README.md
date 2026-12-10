# Kubus Studio

Kubus Studio is a small Rubik's Cube project made for our final assignment for COMP6062001 Compilation Techniques at BINUS University International.

It lets us type or click cube moves, then a small compiler reads the moves and a 3D cube shows what happens.

**Group members:** Anastasia Larasati, Catherine Isabelle Ong, Darrus Loamayer, Evelyn Jane Sutjiadi

## What the project does

The project has two main views:

- **Simple view:** We made this for people who are new to Rubik's Cubes or compilers. You can press the coloured buttons or use the keyboard. It does not show programming code here.
- **Code view:** This shows the Kubus program, the compiler stages, errors, the syntax tree and the cube result.

You can switch to the code view by clicking **Show the code**. You can also open `index.html#code`.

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

### Statements

- `let name = moves` saves a move sequence.
- `apply moves` applies moves to the cube.
- `expect State` checks that the cube matches a certain state.
- `reset` brings the cube back to solved.

Names can contain lowercase letters, numbers and `_`, for example `my_sune`. Names cannot use capital letters or be the same as a move name.

## The compiler

The project has four main compiler stages:

1. **Lexer**
   
   It reads the text and splits it into small pieces called tokens.

2. **Parser**
   
   It checks the order of the statements and creates a syntax tree.

3. **Checker**
   
   It finds mistakes such as unknown names or names that repeat themselves. It also checks `expect` statements using the cube model.

4. **Optimizer**
   
   It removes wasted moves. For example, `R R'` becomes nothing, and repeated moves can be shortened.

After optimization, the moves are run on the cube model.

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

## Using AI tools

We used Claude, an AI tool made by Anthropic, to help write the code and README and to help find and fix bugs. We reviewed the results and tested the project as a group before finishing it.
