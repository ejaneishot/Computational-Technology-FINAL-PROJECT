// Kubus compiler tests. Run with: node tests.js
// Each test compiles a small program and checks the messages it gives.
global.window = globalThis;
require('./cube.js');
const K = require('./kubus.js');
require('./examples.js');

let passed = 0, failed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '\n      ' + detail}`);
}
const messages = src => K.compile(src).diagnostics.filter(d => d.severity !== 'pass').map(d => d.message);

// [program, text the first message must contain] ('' = no messages expected)
const CASES = [
  // valid programs
  ['apply R U R\' U\'', ''],
  ['apply RUR\'U\'', ''],
  ['apply F2L', ''],
  ['let sexy = [R, U]\napply (sexy)6\nexpect solved', ''],
  ['let a1 = R\napply a1', ''],
  ['apply (R U)\'2', ''],
  ['let sune = R U R\' U R U2 R\'\napply sune\'2 (sune)2\'', ''],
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
  ['apply (R U)0', 'Repeating 0 times'],
  ['apply (R)1001', 'At most 1000 repeats'],
  ['apply ((R)1000)1000', 'more than 100000 moves'],
  ['let aa = (R U)500\nlet bb = (aa)100\napply bb bb', 'This line makes more than 100000 moves'],
  ['let aa = (R U)500\nlet bb = (aa)100\nlet cc = [bb, bb]\napply cc', 'cc makes more than 100000 moves'],
  ['apply sune\nlet sune = R U R\' U R U2 R\'', 'defined later, on line 2'],
  ['apply (R U R\' U\')7', 'so 7 repeats are the same as 1'],
  ['let sexy = [R, U]\napply (sexy)12', '12 repeats bring the cube back'],
  ['let six = (R U R\' U\')6\napply six', 'six brings the cube back'],
  ['apply R U\nR\' U\'', 'continues the apply on line 1'],
  ['let sune = R U R\'\nU R U2 R\'\napply sune', 'continues the let sune on line 1'],
  ['reset', 'already solved here'],
  ['apply R\nreset', ''],
  ['apply R22', 'Did you mean R2?'],
  ['apply R\'\'', 'is the same as R'],
  ['apply ()', 'Empty brackets'],
  ['apply R R R', 'can be written as R\''],
  // optimizer and evaluation
  ['let sune = R U R\' U R U2 R\'\napply sune sune\'', 'All 14 moves cancel out'],
  ['apply R U R\' U R U2 R\'\nexpect oll', 'expect oll failed'],
];

console.log('--- Error messages ---');
for (const [src, want] of CASES) {
  let got;
  try { got = messages(src); } catch (e) { check(JSON.stringify(src), false, 'CRASH: ' + e.message); continue; }
  const ok = want === '' ? got.length === 0 : got.length > 0 && got.some(m => m.includes(want));
  check(JSON.stringify(src), ok, `expected "${want || 'no messages'}", got ${JSON.stringify(got)}`);
}

console.log('\n--- Example programs ---');
const EXPECTED_ERRORS = { oll: 1, errors: 4 };   // these two examples show errors on purpose
for (const e of window.KUBUS_EXAMPLES) {
  const errors = K.compile(e.source).counts.errors, want = EXPECTED_ERRORS[e.id] || 0;
  check(e.label, errors === want, `expected ${want} errors, got ${errors}`);
}

console.log('\n--- Algorithm set ---');
const rows = K.checkAlgs(window.KUBUS_ALGSET), bad = rows.filter(r => !r.ok).map(r => r.name);
check(`${rows.length} algorithms checked, only the deliberate typo Jb-x is flagged`,
  bad.length === 1 && bad[0] === 'Jb-x', `flagged: ${bad.join(', ')}`);

console.log('\n--- Crash test ---');
const parts = ['let ', 'apply ', 'expect ', 'reset', '\n', 'R', 'U2', "'", 'r', 'x', '(', ')', '[', ']',
  ',', ':', '=', 'a', 'sune', '2', '0', ' ', '//c\n', 'solved', 'Apply', '#', '{', 'Rw', 'M'];
let seed = 1, crash = null;
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
for (let n = 0; n < 20000 && !crash; n++) {
  let s = '';
  for (let i = 0, len = 1 + Math.floor(rnd() * 12); i < len; i++) s += parts[Math.floor(rnd() * parts.length)];
  try { K.compile(s); } catch (e) { crash = `${JSON.stringify(s)}: ${e.message}`; }
}
check('20,000 random programs compile without crashing', !crash, crash);

console.log('\n--- Order of a sequence ---');
for (const [alg, want] of [['R', 4], ['R2', 2], ["R U R' U'", 6], ["R U R' U R U2 R'", 6], ['R U', 105], ['x', 4], ['', 1]]) {
  const got = K.order(K.compile(`apply ${alg}`).applies[0]?.raw || []);
  check(`order of ${alg || 'nothing'} is ${want}`, got === want, `got ${got}`);
}

console.log('\n--- Move limit ---');
{
  const t0 = Date.now();
  const r = K.compile('let aa = (R U)500\nlet bb = (aa)100\nlet cc = [bb, bb]\nlet dd = [cc, cc]\napply ' + Array(300).fill('bb').join(' ') + ' dd');
  const ms = Date.now() - t0;
  check(`Huge programs are stopped before they expand (${ms} ms)`, r.counts.rawMoves === 0 && ms < 1000,
    `expanded ${r.counts.rawMoves} moves in ${ms} ms`);
}

console.log('\n--- Speed ---');
for (const r of K.speedTest([1000, 5000]))
  console.log(`${r.scrambles} scrambles, ${r.moves} moves: ${r.ms.toFixed(0)} ms (${r.perSecond} scrambles/s)`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
