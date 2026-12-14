/*
 * This is the Kubus compiler. It reads the user's program and turns it into
 * moves for the cube.
 *
 * The steps are: read the words, check the grammar, check for mistakes,
 * expand names and repeats, remove wasted moves, and run the result on the cube.
 * Pipeline: DFA lexer -> recursive descent LL(1) parser -> checker ->
 * expander (IR: a flat move list) -> peephole optimizer -> evaluation.
 */
(function (root) {
  'use strict';
  const Cube = root.Cube || (typeof require !== 'undefined' ? require('./cube.js') : null);

  // These are all the states that an `expect` line can check.
  const STATES = ['solved', 'cross', 'f2l', 'oll', 'eo', 'eoline', 'block_222', 'block_223', 'first_block', 'two_blocks', 'cmll'];
  const KEYWORDS = new Set(['let', 'apply', 'expect', 'reset', ...STATES]);
  const LOWER_MOVE = /^[udlrfbxyz]\d*$/;
  const MAX_REPEAT = 1000;
  const MAX_MOVES = 100000;   // cap on moves one repeat, name or apply line may expand to

  // ---------------------------------------------------------------- lexer
  // The lexer is a hand-built DFA with longest match. It reads the text and
  // splits it into words called tokens.
  // Uppercase moves can be written together, like RUR'U'. Lowercase moves
  // are found as names first, then changed into moves like normal keywords.
  const ACCEPT = {
    WS: 'WS', COMMENT: 'COMMENT', INT: 'INT', PRIME: 'PRIME', IDENT: 'IDENT', BADUP: 'BADUP',
    UMOVE: 'MOVE', UWIDE: 'MOVE', SMOVE: 'MOVE', MDIG: 'MOVE', MPRIME: 'MOVE',
    LPAREN: 'LPAREN', RPAREN: 'RPAREN', LBRACK: 'LBRACK', RBRACK: 'RBRACK',
    COMMA: 'COMMA', COLON: 'COLON', ASSIGN: 'ASSIGN'
  };
  const isDigit = c => c >= '0' && c <= '9';
  const isLower = c => (c >= 'a' && c <= 'z') || c === '_';
  const isUpper = c => c >= 'A' && c <= 'Z';
  const isSpace = c => c === ' ' || c === '\t' || c === '\r' || c === '\n';
  const isPrime = c => c === "'" || c === '’';

  function step(s, c) {
    switch (s) {
      case 'START':
        if (isSpace(c)) return 'WS';
        if (isDigit(c)) return 'INT';
        if ('URFDLB'.includes(c) && c !== '') return 'UMOVE';
        if ('MES'.includes(c)) return 'SMOVE';
        if (isUpper(c)) return 'BADUP';
        if (isLower(c)) return 'IDENT';
        if (isPrime(c)) return 'PRIME';
        switch (c) {
          case '/': return 'SLASH'; case '(': return 'LPAREN'; case ')': return 'RPAREN';
          case '[': return 'LBRACK'; case ']': return 'RBRACK'; case ',': return 'COMMA';
          case ':': return 'COLON'; case '=': return 'ASSIGN';
        }
        return null;
      case 'WS': return isSpace(c) ? 'WS' : null;
      case 'SLASH': return c === '/' ? 'COMMENT' : null;
      case 'COMMENT': return c !== '\n' ? 'COMMENT' : null;
      case 'INT': return isDigit(c) ? 'INT' : null;
      case 'UMOVE': return c === 'w' ? 'UWIDE' : isDigit(c) ? 'MDIG' : isPrime(c) ? 'MPRIME' : null;
      case 'UWIDE': case 'SMOVE': case 'MDIG': return isDigit(c) ? 'MDIG' : isPrime(c) ? 'MPRIME' : null;
      case 'BADUP': return isUpper(c) || isDigit(c) ? 'BADUP' : null;
      case 'IDENT': return isLower(c) || isDigit(c) ? 'IDENT' : null;
      default: return null;
    }
  }

  function lex(src) {
    const tokens = [], diags = [];
    let i = 0, line = 1, col = 1;
    const advance = n => { for (let k = 0; k < n; k++) { if (src[i] === '\n') { line++; col = 1; } else col++; i++; } };
    const error = (msg, l, c) => diags.push({ severity: 'error', stage: 'lexer', line: l, col: c, message: msg });

    while (i < src.length) {
      // A keyword written with capitals ("Apply") gets one clear error, and is
      // read as the keyword so the rest of the line still parses. Words that
      // are valid moves written together (like "F2L" = F2 L) are left alone.
      const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      if (word && !/[A-Za-z0-9_]/.test(src[i - 1] || '')) {
        const w = word[0], low = w.toLowerCase();
        if (w !== low && KEYWORDS.has(low) && !/^([URFDLBMES]w?\d*)+$/.test(w)) {
          error(`Keywords are lowercase. Did you mean ${low}?`, line, col);
          tokens.push({ kind: low, text: low, line, col });
          advance(w.length);
          continue;
        }
      }
      let s = 'START', j = i, kind = null, end = i;
      while (j < src.length) {
        const next = step(s, src[j]);
        if (next === null) break;
        s = next; j++;
        if (ACCEPT[s]) { kind = ACCEPT[s]; end = j; }
      }
      const l = line, c = col;
      if (kind === null) {
        const ch = src[i];
        error(ch === '/' ? 'A single "/" is not allowed. Comments start with "//".'
          : ch === '{' || ch === '}' ? `"${ch}" is not used in Kubus. Group moves with ( ) and write commutators with [ ].`
          : `Unexpected character "${ch}".`, l, c);
        advance(1);
        continue;
      }
      let text = src.slice(i, end);
      if (kind === 'IDENT') {
        if (KEYWORDS.has(text)) kind = text;
        else if (LOWER_MOVE.test(text)) {
          kind = 'MOVE';
          if (isPrime(src[end] || '')) { end++; text += "'"; }
        }
      } else if (kind === 'BADUP') {
        error(`"${text}" is not a move. Moves are U D L R F B, M E S, wide moves like Rw or r, and rotations x y z.`, l, c);
        kind = 'BADMOVE';
      }
      if (kind === 'MOVE') text = text.replace(/’/g, "'");
      if (kind !== 'WS' && kind !== 'COMMENT') tokens.push({ kind, text, line: l, col: c });
      advance(end - i);
    }
    tokens.push({ kind: 'EOF', text: '', line, col });
    return { tokens, diags };
  }

  // ---------------------------------------------------------------- parser
  // The parser is recursive descent over an LL(1) grammar: one function per
  // grammar rule and one token of lookahead. It checks the sentence pattern of
  // the program and builds a tree (the AST). If one line has an error, it skips
  // ahead to the next statement (panic-mode recovery).
  class ParseError extends Error {}
  const STMT_START = ['let', 'apply', 'expect', 'reset'];
  const ATOM_START = ['MOVE', 'IDENT', 'LPAREN', 'LBRACK', 'BADMOVE'];
  const DESCRIBE = {
    IDENT: 'a name', ASSIGN: '"="', RPAREN: '")"', RBRACK: '"]"', EOF: 'the end of the file'
  };

  function parse(tokens, mode) {
    let p = 0;
    const diags = [];
    const brokenLets = [];
    const peek = () => tokens[p];
    const shown = t => (t.kind === 'EOF' ? 'the end of the file' : `"${t.text}"`);
    const fail = (expected, t = peek()) => {
      diags.push({ severity: 'error', stage: 'parser', line: t.line, col: t.col, message: `Expected ${expected}, but found ${shown(t)}.` });
      throw new ParseError();
    };
    const expect = kind => (peek().kind === kind ? tokens[p++] : fail(DESCRIBE[kind] || `"${kind}"`));
    const failMsg = (message, t = peek()) => {
      diags.push({ severity: 'error', stage: 'parser', line: t.line, col: t.col, message });
      throw new ParseError();
    };
    const adjacent = (a, b) => b.line === a.line && b.col === a.col + a.text.length;
    const NAMEISH = ['IDENT', 'MOVE', 'BADMOVE'];

    function program() {
      const stmts = [];
      while (peek().kind !== 'EOF') {
        try {
          stmts.push(statement());
        } catch (e) {
          if (!(e instanceof ParseError)) throw e;
          stmts.push(...brokenLets.splice(0));
          if (!STMT_START.includes(peek().kind) && peek().kind !== 'EOF') p++;   // never step past EOF
          while (!STMT_START.includes(peek().kind) && peek().kind !== 'EOF') p++;
        }
      }
      return { type: 'Program', stmts };
    }

    function statement() {
      const t = peek();
      switch (t.kind) {
        case 'let': {
          p++;
          const nt = peek(), after = tokens[p + 1];
          // "mySune" lexes as my + S + une: names cannot contain capitals.
          if (NAMEISH.includes(nt.kind) && after && NAMEISH.includes(after.kind) && adjacent(nt, after))
            failMsg('Names must use lowercase letters, digits or "_" (for example my_sune).', nt);
          if (nt.kind === 'MOVE') failMsg(`"${nt.text}" is a move, so it cannot be used as a name.`, nt);
          const name = expect('IDENT');
          // If the body has a syntax error, keep the name so later uses of it
          // do not all report "unknown name" as well.
          const broken = { type: 'Let', name: name.text, nameTok: name, broken: true,
            alg: { type: 'Seq', items: [], line: t.line, col: t.col }, line: t.line, col: t.col };
          try {
            expect('ASSIGN');
            return { type: 'Let', name: name.text, nameTok: name, alg: alg(), line: t.line, col: t.col };
          } catch (e) { brokenLets.push(broken); throw e; }
        }
        case 'apply': p++; return { type: 'Apply', alg: alg(), line: t.line, col: t.col };
        case 'reset': p++; return { type: 'Reset', line: t.line, col: t.col };
        case 'expect': {
          p++;
          const s = peek();
          if (s.kind === 'IDENT') {
            const best = STATES.map(n => [n, levenshtein(n, s.text)]).sort((a, b) => a[1] - b[1])[0];
            failMsg(`Unknown state "${s.text}".` + (best[1] <= 2 ? ` Did you mean ${best[0]}?` : ` States are: ${STATES.join(', ')}.`), s);
          }
          if (!STATES.includes(s.kind)) fail(`a state after expect (${STATES.join(', ')})`);
          p++;
          return { type: 'Expect', state: s.kind, line: t.line, col: t.col };
        }
      }
      if (t.kind === 'MOVE' || t.kind === 'LPAREN' || t.kind === 'LBRACK')
        fail('"apply" before these moves (or "let name =" to name them)');
      if (t.kind === 'IDENT') {
        const best = STMT_START.map(n => [n, levenshtein(n, t.text)]).sort((a, b) => a[1] - b[1])[0];
        if (best[1] <= 2) failMsg(`Unknown word "${t.text}". Did you mean ${best[0]}?`);
        failMsg(`Write "apply ${t.text}" to use a name.`);
      }
      if (STATES.includes(t.kind)) failMsg(`"${t.text}" must come right after "expect", with one state per line.`);
      if (t.kind === 'ASSIGN') failMsg('"=" is only used once, in "let name = moves".');
      if (t.kind === 'INT' || t.kind === 'PRIME')
        failMsg(`"${t.text}" must come after a move or a group, like R2, R' or (R U)2.`);
      if (t.kind === 'RPAREN' || t.kind === 'RBRACK')
        failMsg(`This "${t.text}" has no matching "${t.kind === 'RPAREN' ? '(' : '['}".`);
      if (t.kind === 'COMMA' || t.kind === 'COLON')
        failMsg(`"${t.text}" is only used inside [A, B] or [A: B]. Separate moves with spaces.`);
      return fail('a statement: "let", "apply", "expect" or "reset"');
    }

    function alg() {
      const t = peek();
      const items = [];
      while (ATOM_START.includes(peek().kind)) items.push(term());
      return { type: 'Seq', items, line: t.line, col: t.col };
    }

    function term() {
      let node = atom();
      // Suffix -> INT Prime | PRIME Count | ε, so (R U)2' and (R U)'2 both work.
      const repeat = () => {
        const n = tokens[p++];
        node = { type: 'Repeat', count: parseInt(n.text, 10), body: node, line: n.line, col: n.col };
      };
      const invert = () => {
        const q = tokens[p++];
        node = { type: 'Inverse', body: node, line: q.line, col: q.col };
      };
      if (peek().kind === 'INT') { repeat(); if (peek().kind === 'PRIME') invert(); }
      else if (peek().kind === 'PRIME') { invert(); if (peek().kind === 'INT') repeat(); }
      return node;
    }

    function atom() {
      const t = peek();
      switch (t.kind) {
        case 'MOVE': p++; return { type: 'Move', text: t.text, move: Cube.parseMove(t.text), line: t.line, col: t.col };
        case 'BADMOVE': p++; return { type: 'Bad', line: t.line, col: t.col };
        case 'IDENT': p++; return { type: 'Ref', name: t.text, line: t.line, col: t.col };
        case 'LPAREN': {
          p++;
          const body = alg();
          if (peek().kind === 'COMMA' || peek().kind === 'COLON')
            failMsg(`"${peek().text}" only works inside [ ]. Write [A, B] for a commutator or [A: B] for a conjugate.`);
          if (peek().kind !== 'RPAREN') fail(`")" to close the "(" on line ${t.line}`);
          p++;
          return { type: 'Group', body, line: t.line, col: t.col };
        }
        case 'LBRACK': {
          p++;
          const a = alg();
          const sep = peek();
          if (sep.kind !== 'COMMA' && sep.kind !== 'COLON') fail('"," for a commutator [A, B] or ":" for a conjugate [A: B]');
          p++;
          const b = alg();
          if (peek().kind !== 'RBRACK') fail(`"]" to close the "[" on line ${t.line}`);
          p++;
          return { type: sep.kind === 'COMMA' ? 'Comm' : 'Conj', a, b, line: t.line, col: t.col };
        }
      }
      return fail('a move, a name, "(" or "["');
    }

    if (mode === 'alg') {
      let node = null;
      try {
        node = alg();
        if (peek().kind !== 'EOF') fail('a move, "(" or "["');
      } catch (e) { if (!(e instanceof ParseError)) throw e; node = null; }
      return { alg: node, diags };
    }
    return { ast: program(), diags };
  }

  // ---------------------------------------------------------------- expander (IR)
  // Turns an algorithm tree into a flat list of moves { axis, mask, q, line, col }.
  function expand(node, lets) {
    switch (node.type) {
      case 'Seq': return node.items.flatMap(n => expand(n, lets));
      case 'Move': return node.move && node.move.q ? [{ ...node.move, line: node.line, col: node.col }] : [];
      case 'Bad': return [];
      case 'Ref': { const d = lets.get(node.name); return d ? d.moves : []; }
      case 'Group': return expand(node.body, lets);
      case 'Inverse': return inverse(expand(node.body, lets));
      case 'Repeat': {
        const once = expand(node.body, lets), out = [];
        if (once.length * Math.min(node.count, MAX_REPEAT) > MAX_MOVES) return [];   // reported by the checker
        for (let k = 0; k < Math.min(node.count, MAX_REPEAT); k++) out.push(...once);
        return out;
      }
      case 'Comm': { const a = expand(node.a, lets), b = expand(node.b, lets); return [...a, ...b, ...inverse(a), ...inverse(b)]; }
      case 'Conj': { const a = expand(node.a, lets), b = expand(node.b, lets); return [...a, ...b, ...inverse(a)]; }
    }
    return [];
  }
  const inverse = moves => moves.slice().reverse().map(m => ({ ...m, q: (4 - m.q) % 4 }));

  // How many moves expand() would produce, worked out without building the
  // list. Names and commutators can multiply the length just like repeats, so
  // every let and apply is checked against MAX_MOVES before it is expanded.
  function size(node, lets) {
    switch (node.type) {
      case 'Seq': return node.items.reduce((n, x) => n + size(x, lets), 0);
      case 'Move': return node.move && node.move.q ? 1 : 0;
      case 'Ref': { const d = lets.get(node.name); return d ? d.moves.length : 0; }
      case 'Group': case 'Inverse': return size(node.body, lets);
      case 'Repeat': {
        const total = size(node.body, lets) * Math.min(node.count, MAX_REPEAT);
        return total > MAX_MOVES ? 0 : total;   // expand() drops it; the checker reports it
      }
      case 'Comm': return 2 * (size(node.a, lets) + size(node.b, lets));
      case 'Conj': return 2 * size(node.a, lets) + size(node.b, lets);
    }
    return 0;
  }

  // ---------------------------------------------------------------- optimizer
  // Peephole optimizer. This step removes moves that cancel or repeat. It puts moves on a stack
  // and combines turns about the same axis. For example, R L R' becomes L.
  // Quarter turns add up and cancel when they reach 0.
  function optimize(moves) {
    const out = [];
    let merged = 0, cancelled = 0;
    for (const m of moves) {
      let k = out.length - 1, hit = -1;
      while (k >= 0 && out[k].axis === m.axis) {
        if (out[k].mask === m.mask) { hit = k; break; }
        k--;
      }
      if (hit < 0) { out.push({ ...m }); continue; }
      const q = (out[hit].q + m.q) % 4;
      if (q === 0) { out.splice(hit, 1); cancelled++; } else { out[hit] = { ...out[hit], q }; merged++; }
    }
    return { moves: out, merged, cancelled };
  }

  // ---------------------------------------------------------------- order
  // The order of a move sequence: how many times it must be repeated before
  // the cube is back where it started. Follow each sticker location around
  // its cycle; the order is the LCM of the cycle lengths (sexy move = 6,
  // sune = 6, R U = 105).
  function order(moves) {
    if (!moves.length) return 1;
    const where = Cube.applyAll(Uint8Array.from({ length: 54 }, (_, i) => i), moves);
    const seen = new Uint8Array(54);
    const gcd = (a, b) => (b ? gcd(b, a % b) : a);
    let n = 1;
    for (let i = 0; i < 54; i++) {
      if (seen[i]) continue;
      let len = 0;
      for (let j = i; !seen[j]; j = where[j]) { seen[j] = 1; len++; }
      n = n / gcd(n, len) * len;
    }
    return n;
  }

  // Move-count metrics used by speedcubers.
  function metrics(moves) {
    const turns = moves.filter(m => m.mask !== 7);
    const slices = m => m.mask === 2;
    return {
      htm: turns.reduce((n, m) => n + (slices(m) ? 2 : 1), 0),   // half turn metric: slices count as 2
      qtm: turns.reduce((n, m) => n + (slices(m) ? 2 : 1) * (m.q === 2 ? 2 : 1), 0),
      stm: turns.length                                          // slice turn metric
    };
  }
  const toText = moves => moves.map(Cube.moveName).join(' ');

  // ---------------------------------------------------------------- checker
  function levenshtein(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++)
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }

  function check(program) {
    const diags = [];
    const lets = new Map();
    const report = (severity, at, message) => diags.push({ severity, stage: 'checker', line: at.line, col: at.col, message });

    const visit = (node, ctx) => {
      switch (node.type) {
        case 'Seq': {
          node.items.forEach(n => visit(n, ctx));
          lintAdjacent(node.items);
          return;
        }
        case 'Ref': {
          if (node.name === ctx.defining) { report('error', node, `${node.name} cannot use itself: that would repeat forever.`); return; }
          const d = lets.get(node.name);
          if (d) { d.used = true; return; }
          if (later.has(node.name)) {
            report('error', node, `${node.name} is defined later, on line ${later.get(node.name)}. Move its "let" above this line.`);
            usedEarly.add(node.name);
            return;
          }
          const rep = /^(.*?)(\d+)$/.exec(node.name);   // "sexy6" -> did they mean (sexy)6?
          if (rep && lets.has(rep[1])) {
            report('error', node, `Unknown name ${node.name}. To repeat ${rep[1]}, write (${rep[1]})${rep[2]}.`);
            lets.get(rep[1]).used = true;
            return;
          }
          const best = [...lets.keys()].map(n => [n, levenshtein(n, node.name)]).sort((a, b) => a[1] - b[1])[0];
          report('error', node, `Unknown name ${node.name}.` + (best && best[1] <= 2 ? ` Did you mean ${best[0]}?` : ' Define it first with "let".'));
          return;
        }
        case 'Move': {
          const num = (/\d+/.exec(node.text) || [''])[0];
          if (num && num !== '2' && node.move)
            report('warning', node, node.move.q === 0
              ? `${node.text} does nothing. Moves take ', 2 or 2'.`
              : `${node.text} is unusual. Did you mean ${Cube.moveName(node.move)}?`);
          return;
        }
        case 'Group':
          if (!node.body.items.length) report('warning', node, 'Empty brackets do nothing.');
          visit(node.body, ctx);
          return;
        case 'Inverse': {
          const b = node.body;
          if (b.type === 'Move' && b.move && b.text.endsWith("'"))
            report('warning', node, `${b.text}' is the same as ${b.move.q ? Cube.moveName({ ...b.move, q: (4 - b.move.q) % 4 }) : 'no move'}.`);
          visit(b, ctx);
          return;
        }
        case 'Repeat':
          if (node.count === 0) report('warning', node, 'Repeating 0 times does nothing.');
          if (node.count > MAX_REPEAT) report('error', node, `At most ${MAX_REPEAT} repeats are allowed.`);
          else if (size(node.body, lets) * node.count > MAX_MOVES)
            report('error', node, `This repeat makes more than ${MAX_MOVES} moves. Use fewer repeats.`);
          else if (node.count > 1) {
            // (sexy)7 is the same as (sexy)1, because the sexy move has order 6.
            const ord = order(expand(node.body, lets));
            if (ord > 1 && node.count > ord) {
              const left = node.count % ord;
              report('warning', node, left === 0
                ? `These moves repeat every ${ord} times, so ${node.count} repeats bring the cube back to where it started and do nothing.`
                : `These moves repeat every ${ord} times, so ${node.count} repeats are the same as ${left}. Write ${left === 1 ? 'it without the repeat' : left} instead.`);
            }
          }
          visit(node.body, ctx);
          return;
        case 'Comm': case 'Conj':
          visit(node.a, ctx); visit(node.b, ctx);
          if (!node.a.items.length || !node.b.items.length)
            report('warning', node, `One side of this ${node.type === 'Comm' ? 'commutator' : 'conjugate'} is empty, so it does nothing useful.`);
          return;
      }
    };

    // Lint: moves written next to each other on the same axis and layers
    // (R R R, U U2, R R') are reported once per run.
    function lintAdjacent(items) {
      let i = 0;
      while (i < items.length) {
        const a = items[i];
        let j = i + 1;
        if (a.type === 'Move' && a.move) {
          while (j < items.length && items[j].type === 'Move' && items[j].move &&
                 items[j].move.axis === a.move.axis && items[j].move.mask === a.move.mask) j++;
        }
        if (j - i > 1) {
          const run = items.slice(i, j);
          const q = run.reduce((n, m) => n + m.move.q, 0) % 4;
          const written = run.map(m => m.text).join(' ');
          report('warning', run[1], q === 0
            ? `${written} cancel out. You can delete them.`
            : `${written} can be written as ${Cube.moveName({ ...a.move, q })}.`);
        }
        i = j;
      }
    }

    // Names defined further down, so using one too early gets a clear message.
    const later = new Map(), usedEarly = new Set();
    for (const s of program.stmts) if (s.type === 'Let' && !later.has(s.name)) later.set(s.name, s.line);
    // Newlines do not end a statement, so "apply R" followed by "U" on the next
    // line is one statement. Point it out once, in case a keyword was forgotten.
    const continued = s => {
      const next = s.alg.items.find(it => it.line !== s.line);
      if (next) report('info', next, `This line continues the ${s.type === 'Let' ? `let ${s.name}` : 'apply'} on line ${s.line}. Start it with "apply" if you meant a new statement.`);
    };
    const tooBig = (at, what) => report('error', at, `${what} makes more than ${MAX_MOVES} moves. Use fewer names, repeats or commutators.`);

    for (const s of program.stmts) {
      if (s.type === 'Let') later.delete(s.name);
      if (s.type === 'Let' && s.broken) {
        if (!lets.has(s.name)) lets.set(s.name, { line: s.line, nameTok: s.nameTok, used: true, moves: [], node: s });
        continue;
      }
      if (s.type === 'Let') {
        if (lets.has(s.name)) { report('error', s.nameTok, `${s.name} is already defined on line ${lets.get(s.name).line}.`); continue; }
        visit(s.alg, { defining: s.name });
        const big = size(s.alg, lets) > MAX_MOVES;
        if (big) tooBig(s.nameTok, s.name);
        const moves = big ? [] : expand(s.alg, lets);
        lets.set(s.name, { line: s.line, nameTok: s.nameTok, used: usedEarly.has(s.name), moves, node: s });
        continued(s);
        if (moves.length && order(moves) === 1)
          report('info', s.nameTok, `${s.name} brings the cube back to where it started, so applying it changes nothing.`);
      } else if (s.type === 'Apply') {
        visit(s.alg, {});
        if (size(s.alg, lets) > MAX_MOVES) tooBig(s, 'This line');
        continued(s);
        if (!s.alg.items.length) report('warning', s, '"apply" with no moves does nothing.');
      }
    }
    for (const [name, d] of lets) if (!d.used) report('warning', d.nameTok, `${name} is defined but never used.`);
    return { diags, lets };
  }

  // ---------------------------------------------------------------- evaluate
  // Runs the program on the cube model: every apply is expanded, optimized and
  // played; every expect is checked. This is how Kubus verifies algorithms.
  const SOLVED = Cube.solved();
  function evaluate(program, lets, diagsSoFar) {
    const diags = [], timeline = [], applies = [];
    let state = Cube.solved();
    const brokenLines = new Set(diagsSoFar.filter(d => d.severity === 'error').map(d => d.line));
    const seen = new Map();   // only names defined above the current line
    for (const s of program.stmts) {
      if (s.type === 'Let' && lets.has(s.name) && lets.get(s.name).node === s) seen.set(s.name, lets.get(s.name));
      if (s.type === 'Apply') {
        const raw = size(s.alg, seen) > MAX_MOVES ? [] : expand(s.alg, seen);   // reported by the checker
        const opt = optimize(raw);
        applies.push({ line: s.line, raw, opt: opt.moves, merged: opt.merged, cancelled: opt.cancelled });
        timeline.push({ type: 'apply', line: s.line, raw, opt: opt.moves });
        state = Cube.applyAll(state, opt.moves);
        if (raw.length && !opt.moves.length)
          diags.push({ severity: 'info', stage: 'optimizer', line: s.line, col: s.col, message: `All ${raw.length} moves cancel out, so this line does nothing.` });
      } else if (s.type === 'Reset') {
        if (state.every((v, i) => v === SOLVED[i]))
          diags.push({ severity: 'info', stage: 'checker', line: s.line, col: s.col, message: 'The cube is already solved here, so reset does nothing.' });
        state = Cube.solved();
        timeline.push({ type: 'reset', line: s.line });
      } else if (s.type === 'Expect') {
        const c = Cube.CHECKS[s.state], wrong = c.test(state);
        const pass = wrong === 0;
        timeline.push({ type: 'expect', line: s.line, state: s.state, pass });
        if (brokenLines.size) continue;   // results are meaningless while there are errors
        diags.push(pass
          ? { severity: 'pass', stage: 'checker', line: s.line, col: s.col, message: `expect ${s.state} holds: ${c.label}.` }
          : { severity: 'error', stage: 'checker', line: s.line, col: s.col, message: s.state === 'eo'
            ? `expect eo failed: ${wrong / 2} ${wrong === 2 ? 'edge is' : 'edges are'} flipped the wrong way (${c.label}).`
            : `expect ${s.state} failed: ${wrong} ${wrong === 1 ? 'sticker is' : 'stickers are'} not ${s.state === 'solved' ? 'on their face' : 'where they should be'} (${c.label}).` });
      }
    }
    return { diags, timeline, applies, state };
  }

  // ---------------------------------------------------------------- compile
  function compile(source) {
    const t0 = now();
    const lexed = lex(source);
    const parsed = parse(lexed.tokens);
    const checked = check(parsed.ast);
    const early = [...lexed.diags, ...parsed.diags, ...checked.diags];
    const ran = evaluate(parsed.ast, checked.lets, early);
    const order = { lexer: 0, parser: 1, checker: 2, optimizer: 3 };
    const diagnostics = [...early, ...ran.diags].sort((a, b) => a.line - b.line || a.col - b.col || order[a.stage] - order[b.stage]);
    const raw = ran.applies.reduce((n, a) => n + a.raw.length, 0);
    const opt = ran.applies.reduce((n, a) => n + a.opt.length, 0);
    return {
      tokens: lexed.tokens.slice(0, -1),
      ast: parsed.ast,
      lets: checked.lets,
      diagnostics,
      timeline: ran.timeline,
      applies: ran.applies,
      finalState: ran.state,
      counts: {
        lexer: lexed.diags.length, parser: parsed.diags.length,
        errors: diagnostics.filter(d => d.severity === 'error').length,
        warnings: diagnostics.filter(d => d.severity === 'warning').length,
        rawMoves: raw, optMoves: opt
      },
      ms: now() - t0
    };
  }
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  // ---------------------------------------------------------------- algorithm checking (dataset)
  // Each line: name | class | algorithm, where class is PLL, OLL or ID (identity).
  // PLL: keeps the first two layers and the top colour, and is not a no-op.
  // OLL: keeps the first two layers, and is not a no-op.
  // ID:  returns the cube to solved.
  function compileAlg(text) {
    const lexed = lex(text);
    const parser = parse(lexed.tokens, 'alg');
    const node = parser.alg;
    const errors = [...lexed.diags, ...parser.diags];
    if (!node || errors.length) return { error: errors.length ? errors[0].message : 'Could not parse this algorithm.' };
    const refs = [];
    (function walk(n) {
      if (!n) return;
      if (n.type === 'Ref') refs.push(n.name);
      ['items'].forEach(k => n[k] && n[k].forEach(walk));
      ['body', 'a', 'b'].forEach(k => n[k] && walk(n[k]));
    })(node);
    if (refs.length) return { error: `Names like ${refs[0]} cannot be used here: write the moves out.` };
    const raw = expand(node, new Map());
    const opt = optimize(raw).moves;
    return { raw, opt, state: Cube.applyAll(Cube.solved(), opt) };
  }

  function checkAlgs(text) {
    const rows = [];
    text.split('\n').forEach((line, i) => {
      const clean = line.replace(/\/\/.*$/, '').trim();
      if (!clean) return;
      const parts = clean.split('|').map(s => s.trim());
      if (parts.length !== 3) { rows.push({ line: i + 1, name: clean.slice(0, 24), ok: false, reason: 'Write each line as: name | PLL, OLL or ID | moves' }); return; }
      const [name, cls, algText] = parts;
      const kind = cls.toUpperCase();
      const c = compileAlg(algText);
      if (c.error) { rows.push({ line: i + 1, name, cls: kind, ok: false, reason: c.error }); return; }
      const solved = Cube.CHECKS.solved.test(c.state), f2l = Cube.CHECKS.f2l.test(c.state), oll = Cube.CHECKS.oll.test(c.state);
      let ok, reason;
      if (kind === 'ID') { ok = solved === 0; reason = ok ? 'Returns to solved.' : `Does not return to solved: ${solved} stickers out of place.`; }
      else if (kind === 'OLL') { ok = f2l === 0 && solved > 0; reason = f2l ? `Breaks the first two layers: ${f2l} stickers out of place.` : solved === 0 ? 'Does nothing: the cube stays solved.' : 'Keeps the first two layers.'; }
      else if (kind === 'PLL') { ok = oll === 0 && solved > 0; reason = f2l ? `Breaks the first two layers: ${f2l} stickers out of place.` : oll ? `Twists the top layer: ${oll} top stickers change colour.` : solved === 0 ? 'Does nothing: the cube stays solved.' : 'Keeps the first two layers and the top colour.'; }
      else { ok = false; reason = `Unknown class "${cls}". Use PLL, OLL or ID.`; }
      const m = metrics(c.opt);
      rows.push({ line: i + 1, name, cls: kind, ok, reason, htm: m.htm, stm: m.stm, written: c.raw.length });
    });
    return rows;
  }

  // Random-move scrambles for the speed test: no two moves in a row on the same axis.
  function randomScramble(len, rnd) {
    const faces = ['U', 'D', 'R', 'L', 'F', 'B'], axisOf = { U: 1, D: 1, R: 0, L: 0, F: 2, B: 2 };
    const out = [];
    let last = -1;
    while (out.length < len) {
      const f = faces[Math.floor(rnd() * 6)];
      if (axisOf[f] === last) continue;
      last = axisOf[f];
      out.push(f + ['', '2', "'"][Math.floor(rnd() * 3)]);
    }
    return out.join(' ');
  }

  function speedTest(sizes) {
    let seed = 12345;
    // 32-bit LCG; Math.imul keeps the multiply exact (a plain * loses precision above 2^53).
    const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
    return sizes.map(n => {
      const algs = Array.from({ length: n }, () => `apply ${randomScramble(20, rnd)}`);
      const src = algs.join('\n');
      const t0 = now();
      const r = compile(src);
      const ms = now() - t0;
      return { scrambles: n, tokens: r.tokens.length, moves: r.counts.rawMoves, ms, perSecond: Math.round((n / ms) * 1000) };
    });
  }

  // ---------------------------------------------------------------- grammar
  const BNF = [
    'Program -> Stmts',
    'Stmts -> Stmt Stmts | ε',
    'Stmt -> let IDENT = Alg | apply Alg | expect State | reset',
    'State -> ' + STATES.join(' | '),
    'Alg -> Term Alg | ε',
    'Term -> Atom Suffix',
    'Atom -> MOVE | IDENT | ( Alg ) | [ Alg BrTail',
    'BrTail -> , Alg ] | : Alg ]',
    'Suffix -> INT Prime | PRIME Count | ε',
    'Prime -> PRIME | ε',
    'Count -> INT | ε'
  ];

  function analyseGrammar() {
    const rules = {}, order = [];
    for (const line of BNF) {
      const cut = line.indexOf(' -> ');
      const lhs = line.slice(0, cut);
      order.push(lhs);
      rules[lhs] = line.slice(cut + 4).split(' | ').map(a => a.split(' '));
    }
    const NT = new Set(order), EPS = 'ε';
    const first = {}, follow = {};
    order.forEach(A => { first[A] = new Set(); follow[A] = new Set(); });
    follow.Program.add('$');
    const firstSeq = seq => {
      const out = new Set();
      for (const X of seq) {
        if (X === EPS) { out.add(EPS); return out; }
        const f = NT.has(X) ? first[X] : new Set([X]);
        f.forEach(t => t !== EPS && out.add(t));
        if (!f.has(EPS)) return out;
      }
      out.add(EPS);
      return out;
    };
    let changed = true, passes = 0;
    while (changed) {
      changed = false; passes++;
      for (const A of order) for (const alt of rules[A]) {
        const before = first[A].size;
        firstSeq(alt).forEach(t => first[A].add(t));
        if (first[A].size !== before) changed = true;
      }
    }
    changed = true;
    while (changed) {
      changed = false;
      for (const A of order) for (const alt of rules[A]) alt.forEach((X, i) => {
        if (!NT.has(X)) return;
        const f = i + 1 < alt.length ? firstSeq(alt.slice(i + 1)) : new Set([EPS]);
        const before = follow[X].size;
        f.forEach(t => t !== EPS && follow[X].add(t));
        if (f.has(EPS)) follow[A].forEach(t => follow[X].add(t));
        if (follow[X].size !== before) changed = true;
      });
    }
    const table = new Map(), conflicts = [];
    for (const A of order) for (const alt of rules[A]) {
      const f = firstSeq(alt);
      const look = new Set([...f].filter(t => t !== EPS));
      if (f.has(EPS)) follow[A].forEach(t => look.add(t));
      look.forEach(a => {
        const k = A + ' ' + a;
        if (table.has(k)) conflicts.push({ nonterminal: A, token: a });
        table.set(k, alt.join(' '));
      });
    }
    return { bnf: BNF, order, first, follow, entries: table.size, conflicts, passes };
  }

  root.Kubus = { compile, lex, parse, expand, optimize, order, metrics, toText, checkAlgs, speedTest, randomScramble, STATES, grammar: analyseGrammar() };
  if (typeof module !== 'undefined') module.exports = root.Kubus;
})(typeof window !== 'undefined' ? window : globalThis);
