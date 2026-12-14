// Makes tests/golden.json: test programs with the answers the JavaScript
// compiler gives, so the Python compiler can be checked against them.
//
//   node tools/make_golden.js           (saves tests/golden.json)
//   node tools/make_golden.js --print   (prints the answers; tests.js uses this)
//
// For each program the file stores the tokens, the syntax tree (as text), the
// messages, the moves of every apply line before and after the optimizer, the
// result of every expect line and the final cube. The Python version should give
// the same tokens, tree, moves, expect results and final cube, and the same
// message severity, stage and line. Message wording may differ.
// Written with AI help (Claude). See "Using AI tools" in README.md.
// strict mode: turns silent mistakes into errors
'use strict';
// fs: to write the output file
const fs = require('fs');
// path: to build file paths that work on every system
const path = require('path');
// ROOT = the project folder (one level above tools/)
const ROOT = path.join(__dirname, '..');
// the browser files expect a "window" object; in Node we use the global object
global.window = globalThis;
// load the cube model, the compiler and the examples
require(path.join(ROOT, 'cube.js'));
const K = require(path.join(ROOT, 'kubus.js'));
require(path.join(ROOT, 'examples.js'));

// The test programs: [a short name, the Kubus source]. They cover every stage and the common mistakes.
const PROGRAMS = [
  // lexer: longest match, wide moves, rotations, comments, curly apostrophes
  ['moves written together', "apply RUR'U'"],
  ['F2L is three moves', 'apply F2L'],
  ['wide, slice and rotation moves', "apply Rw r' M2 E S' x y2 z'"],
  ['lowercase moves next to capitals', "apply rU R'u'"],
  ['curly apostrophe', 'apply R’ U’'],
  ['comment', '// a note\napply R // another note\nexpect solved'],
  ['unexpected character', 'apply R#'],
  ['single slash', 'apply R / U'],
  ['curly brackets', 'apply R {U}'],
  ['capital keyword', 'Apply R'],
  ['bad capital letters', 'apply Q'],
  // parser
  ['misspelled keyword', 'aply R'],
  ['name without apply', 'sune'],
  ['moves without apply', 'R U'],
  ['move used as a name', 'let r = R U'],
  ['capital letter in a name', 'let mySune = R U'],
  ['double equals', 'let a == R\napply a'],
  ['number with no move', 'apply 2'],
  ['unmatched )', 'apply R U )'],
  ['comma outside brackets', 'apply R,U'],
  ['comma inside ( )', 'apply (R, U)'],
  ['[ ] without , or :', 'apply [R U]'],
  ['unclosed (', 'apply (R U'],
  ['misspelled state', 'expect sovled'],
  ['two states', 'expect solved solved'],
  ['expect at the end with no state', "apply R U R' U'\nexpect"],
  ['repeat then inverse', "apply (R U)2'"],
  ['inverse then number', "apply (R U)'2"],
  ['error recovery keeps going', 'apply R )\napply sexyy\nexpect sovled\napply U'],
  // checker
  ['unknown name', 'apply sexyy'],
  ['name with a number', "let sexy = [R, U]\napply sexy6"],
  ['defined twice', 'let a = R\nlet a = U\napply a'],
  ['uses itself', 'let a = a R\napply a'],
  ['never used', 'let a = R'],
  ['repeat 0 times', 'apply (R U)0'],
  ['too many repeats', 'apply (R)1001'],
  ['repeat too big', 'apply ((R)1000)1000'],
  ['nested commutators too big', "let a = (R U R' U')1000\nlet p = [a, a]\nlet q = [p, p]\napply [q, q]"],
  ['R22', 'apply R22'],
  ['R3', 'apply R3'],
  ["R''", "apply R''"],
  ['empty brackets', 'apply ()'],
  ['empty side of a commutator', 'apply [R, ]'],
  ['mergeable moves', 'apply R R R'],
  ['moves that cancel', "apply R R'"],
  // optimizer
  ['R L R\' becomes L', "apply R L R'"],
  ['chained cancelling', "apply R U U' R'"],
  ['sune then its inverse', "let sune = R U R' U R U2 R'\napply sune sune'"],
  ['conjugate', 'apply [R: U]'],
  ['inverse of a group', "apply (R U R')'"],
  ['repeats that cancel', "apply (R U)3 (U' R')3"],
  ['wide and face moves merge', "apply Rw2 r'"],
  // evaluation and expect states
  ['sexy move 6 times', 'let sexy = [R, U]\napply (sexy)6\nexpect solved'],
  ['sune fails oll', "apply R U R' U R U2 R'\nexpect f2l\nexpect oll"],
  ['rotation is still solved', 'apply x y z\nexpect solved'],
  ['M breaks solved', 'apply M\nexpect solved'],
  ['M keeps the Roux block', 'apply M\nexpect first_block'],
  ['T-perm keeps oll', "apply R U R' U' R' F R2 U' R' U' R U R' F'\nexpect oll\nexpect f2l\nexpect cross\nexpect solved"],
  ['reset', 'apply R U\nreset\nexpect solved'],
  ['edge orientation', "apply F\nexpect eo\nreset\napply R U R' U'\nexpect eo"],
  ['petrus blocks', "apply R U R'\nexpect block_222\nexpect block_223"],
  ['empty program', ''],
  ['only a comment', '// nothing here']
];
// the 6 example programs from the Load menu are added as tests too
for (const e of window.KUBUS_EXAMPLES) PROGRAMS.push([`example: ${e.label}`, e.source]);

// Lines for the Check algorithms test: the default list plus some special cases
// (missing rotations, wrong classes, a huge algorithm, an unknown class, a line with missing parts).
const ALG_LINES = window.KUBUS_ALGSET.split('\n').concat([
  "E no final x | PLL | U x' L' U L D' L' U' L D L' U' L D' L' U L D",
  "T as OLL | OLL | R U R' U' R' F R2 U' R' U' R U R' F'",
  "T-OLL as COLL | COLL | R U R' U' R' F R F'",
  "Sune as ZBLL | ZBLL | R U R' U R U2 R'",
  'Spin | ID | x y z',
  'Big | ID | [[((R U)500)50, U], R]',
  'Odd | XYZ | R U',
  'Missing parts | PLL'
]).join('\n');

// The syntax tree as one line of text, for example (Apply (Seq R (Repeat 6 (Group (Seq (Ref sexy)))))).
// The tree is written in a fixed text form, so the Python version can compare it as one string.
function tree(n) {
  // an empty or missing node
  if (!n) return '()';
  // one case for each kind of node, matching the node types in kubus.js
  switch (n.type) {
    // the whole program
    case 'Program': return `(Program${n.stmts.map(s => ' ' + tree(s)).join('')})`;
    // a let; a broken let (one with a syntax error) is marked as broken
    case 'Let': return n.broken ? `(Let ${n.name} broken)` : `(Let ${n.name} ${tree(n.alg)})`;
    case 'Apply': return `(Apply ${tree(n.alg)})`;
    case 'Expect': return `(Expect ${n.state})`;
    case 'Reset': return '(Reset)';
    case 'Seq': return `(Seq${n.items.map(x => ' ' + tree(x)).join('')})`;
    // a move is written as plain text, e.g. R2
    case 'Move': return n.text;
    case 'Ref': return `(Ref ${n.name})`;
    case 'Bad': return '(Bad)';
    case 'Group': return `(Group ${tree(n.body)})`;
    case 'Inverse': return `(Inverse ${tree(n.body)})`;
    case 'Repeat': return `(Repeat ${n.count} ${tree(n.body)})`;
    case 'Comm': return `(Comm ${tree(n.a)} ${tree(n.b)})`;
    case 'Conj': return `(Conj ${tree(n.a)} ${tree(n.b)})`;
  }
  // should never happen: show the unknown type
  return `(? ${n.type})`;
}
// the cube as 54 letters (the face colour of each sticker), e.g. "UUUUUUUUURRR..."
const cubeText = s => Array.from(s, i => Cube.FACES[i]).join('');

// Compile every test program and save what the JavaScript compiler gave.
const programs = PROGRAMS.map(([name, source]) => {
  // compile it
  const r = K.compile(source);
  return {
    name,
    source,
    // every token as [kind, text, line, column]
    tokens: r.tokens.map(t => [t.kind, t.text, t.line, t.col]),
    // the syntax tree as text
    tree: tree(r.ast),
    // every message
    diagnostics: r.diagnostics.map(d => ({ severity: d.severity, stage: d.stage, line: d.line, col: d.col, message: d.message })),
    // the moves of every apply line, before and after the optimizer
    applies: r.applies.map(a => ({ line: a.line, raw: K.toText(a.raw), optimized: K.toText(a.opt) })),
    // the result of every expect line
    expects: r.timeline.filter(e => e.type === 'expect').map(e => ({ line: e.line, state: e.state, pass: e.pass })),
    // the cube at the end
    final_cube: cubeText(r.finalState)
  };
});
// the Check algorithms results for the lines above
const algChecks = K.checkAlgs(ALG_LINES).map(r => ({ line: r.line, name: r.name, class: r.cls || '', ok: r.ok, turned: r.turned || '', htm: r.htm ?? null, reason: r.reason }));

// Everything that goes into the file, with a note at the top that explains it.
const out = {
  about: 'Expected compiler output, made by tools/make_golden.js from the JavaScript compiler. ' +
    'The cube is 54 letters: the face colour of each sticker, faces in the order U R F D L B, 9 stickers each, ' +
    'read row by row as you look at the face. Moves are written in standard notation.',
  programs,
  alg_check: { input: ALG_LINES, results: algChecks }
};
// with --print (used by tests.js), print the answers instead of saving them
if (process.argv.includes('--print')) {
  process.stdout.write(JSON.stringify(out));
} else {
  // write it (one space indent keeps the file readable but not too big)
  fs.writeFileSync(path.join(ROOT, 'tests', 'golden.json'), JSON.stringify(out, null, 1) + '\n');
  // a short summary so we can see it worked
  console.log(`Wrote tests/golden.json: ${programs.length} programs, ${algChecks.length} algorithm checks.`);
}
