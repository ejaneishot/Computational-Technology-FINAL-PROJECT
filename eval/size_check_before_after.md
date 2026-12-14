# Size check: before and after the fix

Program used (one level shown; each level wraps the previous one in a commutator, which makes it 4 times longer):

```
let a0 = (R U R' U')1000
let a1 = [a0, a0]
apply a1
```

Before the fix, the 100,000-move limit was only checked for repeats `( )n`, so commutators, conjugates and
long sequences could still grow without limit. The original compiler expanded everything, measured on Node 22 with
a 4 GB memory limit (14 December 2026):

| Levels | Moves | Before: time | Before: memory | After the fix |
|---|---|---|---|---|
| 1 | 16,000 | 9 ms | 7 MB | runs, 4 ms |
| 2 | 64,000 | 25 ms | 14 MB | runs, 20 ms |
| 3 | 256,000 | 97 ms | 52 MB | rejected with an error, under 20 ms |
| 4 | 1,024,000 | 298 ms | 180 MB | rejected, under 20 ms |
| 5 | 4,096,000 | 1.6 s | 455 MB | rejected, under 20 ms |
| 6 | 16,384,000 | 6.3 s | 2.6 GB | rejected, under 20 ms |
| 7 | 65,536,000 | crashed: out of memory | over 4 GB | rejected, under 20 ms |

In the browser the page recompiles on every key press, so level 6 froze the page and level 7 crashed the tab.

The fix: before expanding a `let` or `apply` line, the checker computes its exact size with one walk over the
syntax tree (`sizeOf` in kubus.js):

- a move counts 1, a sequence is the sum of its parts
- a repeat `(A)n` is n × |A|
- a commutator `[A, B]` is 2|A| + 2|B|, a conjugate `[A: B]` is 2|A| + |B|
- an inverse or a group is the same size as its body; a name is the size stored when it was defined

A line over 100,000 moves gets one error and is never expanded. So the expanded output is at most 100,000 moves
per line, which makes expansion linear in the length of the program, and a few characters can no longer produce
millions of moves.
