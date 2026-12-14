// Kubus compiler tests. Run with: node tests.js
// Each test compiles a small program and checks the messages it gives.
// The browser files expect a "window" object. In Node we point it at the global object instead.
global.window = globalThis;
// load the cube model first, because the compiler needs it
require('./cube.js');
// the compiler we are testing
const K = require('./kubus.js');
// the example programs and the algorithm list (window.KUBUS_EXAMPLES, window.KUBUS_ALGSET)
require('./examples.js');

// counters for the summary at the end
let passed = 0, failed = 0;
// Records one test: prints PASS or FAIL, and the details when it fails.
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '\n      ' + detail}`);
}
// Compiles a program and returns its messages, leaving out the "expect ... holds" passes.
const messages = src => K.compile(src).diagnostics.filter(d => d.severity !== 'pass').map(d => d.message);

// [program, text the first message must contain] ('' = no messages expected)
// Each case is a small program and a piece of text its first message must contain.
const CASES = [
  // valid programs
  ['apply R U R\' U\'', ''],
  ['apply RUR\'U\'', ''],
  ['apply F2L', ''],
  ['let sexy = [R, U]\napply (sexy)6\nexpect solved', ''],
  ['let a1 = R\napply a1', ''],
  // lexer
  ['apply R / U', 'A single "/" is not allowed'],
  ['apply R {U}', '"{" is not used in Kubus'],
  ['apply R#', 'Unexpected character "#"'],
  ['Apply R', 'Keywords are lowercase. Did you mean apply?'],
  // parser
  ['aply R', 'Did you mean apply?'],
  ['sune', 'Write "apply sune"'],
  ['R U', '"apply" before these moves'],
  ['let r = R U', '"r" is a move'],
  ['let mySune = R U', 'Names must use lowercase'],
  ['let a == R\napply a', '"=" is only used once'],
  ['apply 2', 'must come after a move'],
  ['apply R U )', 'This ")" has no matching "("'],
  ['apply R,U', 'is only used inside [A, B]'],
  ['apply (R, U)', 'only works inside [ ]'],
  ['apply [R U]', 'Expected "," for a commutator'],
  ['apply (R U', 'Expected ")" to close'],
  ['expect sovled', 'Did you mean solved?'],
  ['expect solved solved', 'one state per line'],
  // checker
  ['apply sexyy', 'Unknown name sexyy'],
  ['let sexy = [R, U]\napply sexy6', 'write (sexy)6'],
  ['let a = R\nlet a = U\napply a', 'already defined'],
  ['let a = a R\napply a', 'cannot use itself'],
  ['let a = R', 'defined but never used'],
  ['apply (R U)\'2', ''],
  ['let sune = R U R\' U R U2 R\'\napply sune\'2 (sune)2\'', ''],
  ['apply sune\nlet sune = R U R\' U R U2 R\'', 'defined later, on line 2'],
  ['apply (R U R\' U\')7', 'so 7 repeats are the same as 1'],
  ['let sexy = [R, U]\napply (sexy)12', '12 repeats bring the cube back'],
  ['let six = (R U R\' U\')6\napply six', 'six brings the cube back'],
  ['apply R U\nR\' U\'', 'continues the apply on line 1'],
  ['let sune = R U R\'\nU R U2 R\'\napply sune', 'continues the let sune on line 1'],
  ['reset', 'already solved here'],
  ['apply R\nreset', ''],
  ['apply (R U)0', 'Repeating 0 times'],
  ['apply (R)1001', 'At most 1000 repeats'],
  ['apply ((R)1000)1000', 'more than 100000 moves'],
  // nested commutators grow 4x per level; the size check must stop them before expanding
  ["let a = (R U R' U')1000\nlet p = [a, a]\nlet q = [p, p]\napply [q, q]", 'would expand to 256,000 moves'],
  ['apply [[((R U)500)50, U], R]', 'would expand to 200,006 moves'],
  ["let a = (R U R' U')1000\nlet p = [a, a]\nlet q = [p, p]\nlet g = [q, q]\nlet h = [g, g]\nlet k = [h, h]\napply k", 'would expand to 256,000 moves'],
  ['apply R22', 'Did you mean R2?'],
  ['apply R\'\'', 'is the same as R'],
  ['apply ()', 'Empty brackets'],
  ['apply R R R', 'can be written as R\''],
  // optimizer and evaluation
  ['let sune = R U R\' U R U2 R\'\napply sune sune\'', 'All 14 moves cancel out'],
  ['apply R U R\' U R U2 R\'\nexpect oll', 'expect oll failed'],
];

// Part 1: every case above must give the expected message (or no message at all)
console.log('--- Error messages ---');
// run each case
for (const [src, want] of CASES) {
  // the messages we got
  let got;
  // a crash is a failed test, not the end of the run
  try { got = messages(src); } catch (e) { check(JSON.stringify(src), false, 'CRASH: ' + e.message); continue; }
  // '' means no messages; otherwise one of the messages must contain the wanted text
  const ok = want === '' ? got.length === 0 : got.length > 0 && got.some(m => m.includes(want));
  // record the result
  check(JSON.stringify(src), ok, `expected "${want || 'no messages'}", got ${JSON.stringify(got)}`);
}

// Part 2: every example program gives exactly the number of errors we expect
console.log('\n--- Example programs ---');
const EXPECTED_ERRORS = { oll: 1, errors: 4 };   // these two examples show errors on purpose
// compile each example
for (const e of window.KUBUS_EXAMPLES) {
  // errors we got, errors we want (0 unless listed above)
  const errors = K.compile(e.source).counts.errors, want = EXPECTED_ERRORS[e.id] || 0;
  check(e.label, errors === want, `expected ${want} errors, got ${errors}`);
}

// Part 3: the default algorithm list: only the typo on purpose (Jb-x) may fail
console.log('\n--- Algorithm set ---');
// check every line, and collect the names that failed
const rows = K.checkAlgs(window.KUBUS_ALGSET), bad = rows.filter(r => !r.ok).map(r => r.name);
check(`${rows.length} algorithms checked, only the deliberate typo Jb-x is flagged`,
  bad.length === 1 && bad[0] === 'Jb-x', `flagged: ${bad.join(', ')}`);

// Algorithm classes and cube rotations left at the end of an algorithm.
// Part 4: special cases for the Check algorithms feature
const ALG_CASES = [
  // [line, should pass?, text the reason must contain]
  ["E | PLL | U x' L' U L D' L' U' L D L' U' L D' L' U L D", true, 'add x at the end'],   // real SpeedCubeDB alg, missing final x
  ["U42 | ZBLL | U' l' U2 R' D2 R U2 R' D2 l2", true, 'add x at the end'],             // wide l leaves the cube turned
  ["T | OLL | R U R' U' R' F R2 U' R' U' R U R' F'", false, 'it is a PLL, not an OLL'],
  ["T-OLL | COLL | R U R' U' R' F R F'", false, 'Flips 2 edges'],
  ["Sune | ZBLL | R U R' U R U2 R'", true, 'every edge oriented'],
  ['Spin | ID | x y z', true, 'Returns to solved'],
  ['Big | ID | [[((R U)500)50, U], R]', false, 'more than 100,000 moves'],
  ['Odd | XYZ | R U', false, 'Unknown class']
];
// check each line on its own
for (const [line, pass, want] of ALG_CASES) {
  // the result for this line
  const r = K.checkAlgs(line)[0];
  // it must pass or fail as expected, and the reason must contain the wanted text
  check(`check algorithms: ${line.split('|')[0].trim()} (${line.split('|')[1].trim()})`, r.ok === pass && r.reason.includes(want),
    `expected ${pass ? 'pass' : 'fail'} with "${want}", got ${r.ok ? 'pass' : 'fail'}: ${r.reason}`);
}
// there are 24 ways to hold a cube; cube.js must find exactly that many
check('there are exactly 24 ways to hold a cube', Cube.ROTATIONS.length === 24, `found ${Cube.ROTATIONS.length}`);

// Part 5: crash test. Glue random pieces of Kubus together and check the compiler never throws.
console.log('\n--- Crash test ---');
// the pieces: keywords, moves, brackets, symbols, names, numbers, comments and some mistakes
const parts = ['let ', 'apply ', 'expect ', 'reset', '\n', 'R', 'U2', "'", 'r', 'x', '(', ')', '[', ']',
  ',', ':', '=', 'a', 'sune', '2', '0', ' ', '//c\n', 'solved', 'Apply', '#', '{', 'Rw', 'M'];
// fixed seed, so a failure can be reproduced; crash = the first program that crashed
let seed = 1, crash = null;
// a simple random number generator (32-bit LCG) that gives the same numbers every run
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
// up to 20,000 programs, stopping at the first crash
for (let n = 0; n < 20000 && !crash; n++) {
  // build a random program of 1 to 12 pieces
  let s = '';
  for (let i = 0, len = 1 + Math.floor(rnd() * 12); i < len; i++) s += parts[Math.floor(rnd() * parts.length)];
  // compile it; if it throws, save the program and the error
  try { K.compile(s); } catch (e) { crash = `${JSON.stringify(s)}: ${e.message}`; }
}
// pass if nothing crashed
check('20,000 random programs compile without crashing', !crash, crash);

// Before the size check, this 7-level program expanded to 16 million moves and took 7.5 s.
// Part 6: a program where each line doubles the size of the last one, 12 levels deep
let deep = "let a0 = (R U R' U')1000";
// each a(i) is a commutator of a(i-1) with itself: 4 times longer each level
for (let i = 1; i <= 12; i++) deep += `\nlet a${i} = [a${i - 1}, a${i - 1}]`;
// use the last one
deep += '\napply a12';
// time the compile
const tDeep = Date.now(); K.compile(deep); const msDeep = Date.now() - tDeep;
// the size check must reject it in well under half a second
check(`12 nested commutators are rejected quickly (${msDeep} ms)`, msDeep < 500, `took ${msDeep} ms`);

// Order of a sequence: how many repeats bring the cube back
console.log('\n--- Order of a sequence ---');
for (const [alg, want] of [['R', 4], ['R2', 2], ["R U R' U'", 6], ["R U R' U R U2 R'", 6], ['R U', 105], ['x', 4], ['', 1]]) {
  const got = K.order(K.compile(`apply ${alg}`).applies[0]?.raw || []);
  check(`order of ${alg || 'nothing'} is ${want}`, got === want, `got ${got}`);
}

// Move counts: the three metrics speedcubers use
console.log('\n--- Move counts (HTM, QTM, STM) ---');
// [moves, htm, qtm, stm]
for (const [alg, htm, qtm, stm] of [
  ["R U R' U'", 4, 4, 4],   // quarter turns only: all three agree
  ['R2', 1, 2, 1],          // a half turn is 2 in QTM
  ['M', 2, 2, 1],           // a middle slice is 2 face turns, but 1 slice turn
  ['M2', 2, 4, 1],
  ['Rw U', 2, 2, 2],        // a wide move is one turn
  ['x y R', 1, 1, 1],       // whole-cube turns are not counted
  ["R U2 R' U' R U' R'", 7, 8, 7]
]) {
  const m = K.metrics(K.compile(`apply ${alg}`).applies[0].raw);
  check(`${alg}: HTM ${htm}, QTM ${qtm}, STM ${stm}`, m.htm === htm && m.qtm === qtm && m.stm === stm, `got HTM ${m.htm}, QTM ${m.qtm}, STM ${m.stm}`);
}

// Inverses: a line followed by its inverse must do nothing. This also checks that
// toText writes moves the compiler can read back (the inverse is copied as text).
console.log('\n--- Inverses ---');
{
  const C = require('./cube.js');
  const inverseOf = moves => moves.slice().reverse().map(C.invert);
  const algs = ["R U R' U'", "R U R' U R U2 R'", 'M2 U M2 U2 M2 U M2', "Rw U x' y2 E S'", "(R U)3 [R, U] [F: R U]"];
  for (const alg of algs) {
    const opt = K.compile(`apply ${alg}`).applies[0].opt;
    const back = K.toText(inverseOf(opt));
    const r = K.compile(`apply ${alg}\napply ${back}\nexpect solved`);
    const ok = r.diagnostics.some(d => d.severity === 'pass') && !r.diagnostics.some(d => d.severity === 'error');
    check(`"${alg}" then its inverse "${back}" gives back the solved cube`, ok, r.diagnostics.map(d => d.message).join(' | '));
  }
}

// The cube model on its own. These are facts about the Rubik's Cube that any correct model must obey.
console.log('\n--- Cube model ---');
{
  const C = require('./cube.js');
  // "R U R'" -> list of move objects
  const moves = text => text.split(/\s+/).filter(Boolean).map(C.parseMove);
  // two cubes are the same if every sticker matches
  const same = (a, b) => a.every((v, i) => v === b[i]);
  const solved = C.solved();
  // a short random scramble, the same every run (simple seeded random numbers)
  let seed = 7;
  const rand = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const FACES = ['U', 'D', 'L', 'R', 'F', 'B', 'M', 'E', 'S', 'x', 'y', 'z', 'Rw', 'u'], SUFFIX = ['', "'", '2'];
  const scramble = Array.from({ length: 25 }, () => FACES[rand(FACES.length)] + SUFFIX[rand(3)]).join(' ');

  // every single turn done four times does nothing
  const four = FACES.filter(f => !same(C.applyAll(solved, moves(Array(4).fill(f).join(' '))), solved));
  check('every move done 4 times gives back the solved cube', four.length === 0, `failed for ${four.join(', ')}`);
  // a move then its inverse does nothing, for every move
  const undo = FACES.flatMap(f => SUFFIX.map(x => f + x)).filter(m => { const mv = C.parseMove(m); return !same(C.applyAll(solved, [mv, C.invert(mv)]), solved); });
  check('every move followed by its inverse does nothing', undo.length === 0, `failed for ${undo.join(', ')}`);
  // a whole scramble undone backwards gives back the solved cube
  const sm = moves(scramble);
  check('a scramble then its inverse gives back the solved cube', same(C.applyAll(C.applyAll(solved, sm), sm.slice().reverse().map(C.invert)), solved), scramble);
  // a move only moves stickers around: the cube still has 9 stickers of each colour
  const counts = Array(6).fill(0);
  for (const c of C.applyAll(solved, sm)) counts[c]++;
  check('a scrambled cube still has 9 stickers of each colour', counts.every(n => n === 9), counts.join(','));
  // R and L turn opposite sides, so the order does not matter
  check('opposite sides commute: R L = L R', same(C.applyAll(solved, moves('R L')), C.applyAll(solved, moves('L R'))), '');
  // R and U share stickers, so the order does matter
  check('neighbouring sides do not commute: R U is not U R', !same(C.applyAll(solved, moves('R U')), C.applyAll(solved, moves('U R'))), '');

  // the largest order a single sequence can have on a 3x3 (the other known orders are tested above)
  check('order of "R U2 D\' B D\'" is 1260', K.order(moves("R U2 D' B D'")) === 1260, `got ${K.order(moves("R U2 D' B D'"))}`);
  // order must agree with simply repeating the moves until the cube is solved again
  const brute = ms => { let s = C.applyAll(solved, ms), n = 1; while (!same(s, solved)) { s = C.applyAll(s, ms); n++; } return n; };
  const short = moves(scramble).slice(0, 6);
  check('order agrees with repeating the moves until solved', K.order(short) === brute(short), `order ${K.order(short)}, repeating ${brute(short)}`);
}

// Part 8: speed (only printed, not a pass/fail test)
console.log('\n--- Saved answers (tests/golden.json) ---');
// Compile the 69 saved programs again and compare with the answers saved in
// tests/golden.json. A difference means the compiler's behaviour changed. If the
// change was on purpose, run "node tools/make_golden.js" to save the new answers.
{
  const golden = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'tests', 'golden.json'), 'utf8'));
  const now = JSON.parse(require('child_process').execFileSync(process.execPath,
    [require('path').join(__dirname, 'tools', 'make_golden.js'), '--print'], { encoding: 'utf8', maxBuffer: 64 << 20 }));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // message wording may change, so only severity, stage and line are compared
  const msgs = p => p.diagnostics.map(d => [d.severity, d.stage, d.line]);
  golden.programs.forEach((g, i) => {
    const n = now.programs[i];
    if (!n || n.source !== g.source) { check(g.name, false, 'program missing or changed: run node tools/make_golden.js'); return; }
    const diff = ['tokens', 'tree', 'applies', 'expects', 'final_cube'].filter(f => !same(g[f], n[f]));
    if (!same(msgs(g), msgs(n))) diff.push('messages');
    check(`same answers: ${g.name}`, diff.length === 0, `different: ${diff.join(', ')}`);
  });
  const ga = golden.alg_check.results.map(r => [r.ok, r.turned, r.htm]);
  const na = now.alg_check.results.map(r => [r.ok, r.turned, r.htm]);
  check(`same answers: ${ga.length} algorithm checks`, same(ga, na), 'Check algorithms results changed');
}

console.log('\n--- Speed ---');
// compile 1,000 and 5,000 random scrambles and print how fast it went
for (const r of K.speedTest([1000, 5000]))
  console.log(`${r.scrambles} scrambles, ${r.moves} moves: ${r.ms.toFixed(0)} ms (${r.perSecond} scrambles/s)`);

// the summary line
console.log(`\n${passed} passed, ${failed} failed`);
// exit code 1 if anything failed, so other tools can tell the tests failed
process.exit(failed ? 1 : 0);