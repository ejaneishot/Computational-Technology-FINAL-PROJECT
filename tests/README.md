# Reference answers for the Python compiler

`golden.json` holds 69 test programs and the answers the JavaScript compiler gives for them. It was made with
`node tools/make_golden.js`; run that again whenever the JavaScript compiler changes on purpose.

Each entry in `programs` has:

| Field | What it is | Should the Python version match it exactly? |
|---|---|---|
| `source` | the Kubus program | (input) |
| `tokens` | `[kind, text, line, column]` for every token | yes |
| `tree` | the syntax tree as one line, e.g. `(Apply (Seq R (Repeat 6 (Group (Seq (Ref sexy))))))` | yes |
| `diagnostics` | every message: severity, stage, line, column, message | severity, stage and line: yes. Wording: no |
| `applies` | for every `apply` line, the moves before (`raw`) and after (`optimized`) the optimizer | yes |
| `expects` | for every `expect` line, the state and whether it passed | yes |
| `final_cube` | the cube at the end: 54 letters, faces in the order U R F D L B | yes |

`alg_check` has the input and results for the Check algorithms feature (`ok`, `turned` and `htm` should match).

A test that loops over `programs`, runs your `compile(source)` and compares these fields is a good first test file
for the Python version. Start with `tokens`, then `tree`, then the rest, as each stage gets written.
