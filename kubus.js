/*
 * This is the Kubus compiler. It reads the user's program and turns it into
 * moves for the cube.
 *
 * The steps are: read the words, check the grammar, check for mistakes,
 * expand names and repeats, remove wasted moves, and run the result on the cube.
 * Pipeline: DFA lexer -> recursive descent LL(1) parser -> checker ->
 * expander (IR: a flat move list) -> peephole optimizer -> evaluation.
 */
// Wrapped in a function so our variables stay private. Only window.Kubus is shared at the end.
(function (root) {
  // strict mode: turns silent mistakes into errors
  'use strict';
  // the cube model: from the page (window.Cube) or, in Node, loaded with require()
  const Cube = root.Cube || (typeof require !== 'undefined' ? require('./cube.js') : null);

  // These are all the states that an `expect` line can check.
  const STATES = ['solved', 'cross', 'f2l', 'oll', 'eo', 'eoline', 'block_222', 'block_223', 'first_block', 'two_blocks', 'cmll'];
  // Reserved words: the 4 statement keywords plus every state name. They cannot be used as names.
  const KEYWORDS = new Set(['let', 'apply', 'expect', 'reset', ...STATES]);
  // lowercase moves (wide moves like r, rotations like x). They look like names, so the lexer re-checks them.
  const LOWER_MOVE = /^[udlrfbxyz]\d*$/;
  // the biggest number allowed in a repeat like (R U)1000
  const MAX_REPEAT = 1000;
  const MAX_MOVES = 100000;   // cap on moves one repeat may expand to

  // ---------------------------------------------------------------- lexer
  // The lexer is a hand-built DFA with longest match. It reads the text and
  // splits it into words called tokens.
  // Uppercase moves can be written together, like RUR'U'. Lowercase moves
  // are found as names first, then changed into moves like normal keywords.
  // DFA = deterministic finite automaton: a set of states, and for each state and character, one next state.
  // ACCEPT: the DFA states where a token may end, and which token kind they give.
  // States that are missing here (START, SLASH) cannot end a token.
  const ACCEPT = {
    // whitespace, // comments, numbers, the ' sign, lowercase names, and bad capital words like "Q"
    WS: 'WS', COMMENT: 'COMMENT', INT: 'INT', PRIME: 'PRIME', IDENT: 'IDENT', BADUP: 'BADUP',
    // all the ways a move can end: R, Rw, M, R2, R' ... all give the token kind MOVE
    UMOVE: 'MOVE', UWIDE: 'MOVE', SMOVE: 'MOVE', MDIG: 'MOVE', MPRIME: 'MOVE',
    // brackets
    LPAREN: 'LPAREN', RPAREN: 'RPAREN', LBRACK: 'LBRACK', RBRACK: 'RBRACK',
    // punctuation: , for commutators, : for conjugates, = for let
    COMMA: 'COMMA', COLON: 'COLON', ASSIGN: 'ASSIGN'
  };
  // Small helpers that sort a character into a group. "_" counts as a lowercase letter so names like my_sune work.
  const isDigit = c => c >= '0' && c <= '9';
  const isLower = c => (c >= 'a' && c <= 'z') || c === '_';
  const isUpper = c => c >= 'A' && c <= 'Z';
  const isSpace = c => c === ' ' || c === '\t' || c === '\r' || c === '\n';
  // both the normal ' and the curly ’ (phones often type the curly one)
  const isPrime = c => c === "'" || c === '’';

  // The DFA's transition function: from state s, reading character c, which state do we go to?
  // null means "no move possible": the token ends here.
  function step(s, c) {
    // one case for each state
    switch (s) {
      // START: the first character decides what kind of token this is
      case 'START':
        if (isSpace(c)) return 'WS';
        if (isDigit(c)) return 'INT';
        // a face letter: the start of a move like R, R2, R' or Rw
        if ('URFDLB'.includes(c) && c !== '') return 'UMOVE';
        // a middle slice letter: M, E or S
        if ('MES'.includes(c)) return 'SMOVE';
        // any other capital letter is not a move (kept as one bad word so we give one clear error)
        if (isUpper(c)) return 'BADUP';
        // a lowercase letter: a name, a keyword, or a lowercase move (decided after the token ends)
        if (isLower(c)) return 'IDENT';
        // a ' on its own: the inverse sign after a group, e.g. (R U)'
        if (isPrime(c)) return 'PRIME';
        // single-character symbols. A single "/" might be the start of a "//" comment.
        switch (c) {
          case '/': return 'SLASH'; case '(': return 'LPAREN'; case ')': return 'RPAREN';
          case '[': return 'LBRACK'; case ']': return 'RBRACK'; case ',': return 'COMMA';
          case ':': return 'COLON'; case '=': return 'ASSIGN';
        }
        // any other character is not allowed
        return null;
      // spaces keep going until something else appears
      case 'WS': return isSpace(c) ? 'WS' : null;
      // "/" must be followed by another "/" to start a comment
      case 'SLASH': return c === '/' ? 'COMMENT' : null;
      // a comment runs until the end of the line
      case 'COMMENT': return c !== '\n' ? 'COMMENT' : null;
      // a number keeps going while there are digits
      case 'INT': return isDigit(c) ? 'INT' : null;
      // after a face letter: w (wide), a digit (R2) or ' (R')
      case 'UMOVE': return c === 'w' ? 'UWIDE' : isDigit(c) ? 'MDIG' : isPrime(c) ? 'MPRIME' : null;
      // after Rw, a slice letter or a digit: more digits, or a final '
      case 'UWIDE': case 'SMOVE': case 'MDIG': return isDigit(c) ? 'MDIG' : isPrime(c) ? 'MPRIME' : null;
      // a bad capital word swallows following capitals and digits
      case 'BADUP': return isUpper(c) || isDigit(c) ? 'BADUP' : null;
      // names keep going while there are lowercase letters, digits or _
      case 'IDENT': return isLower(c) || isDigit(c) ? 'IDENT' : null;
      // the token cannot grow any more
      default: return null;
    }
  }

  // The lexer: turns the source text into a list of tokens, plus any lexer errors.
  function lex(src) {
    // tokens = the result, diags = the error messages
    const tokens = [], diags = [];
    // i = where we are in the text; line and col are for error messages
    let i = 0, line = 1, col = 1;
    // moves i forward by n characters, keeping line and column up to date
    const advance = n => { for (let k = 0; k < n; k++) { if (src[i] === '\n') { line++; col = 1; } else col++; i++; } };
    // records a lexer error at a given line and column
    const error = (msg, l, c) => diags.push({ severity: 'error', stage: 'lexer', line: l, col: c, message: msg });

    // keep making tokens until the end of the text
    while (i < src.length) {
      // A keyword written with capitals ("Apply") gets one clear error, and is
      // read as the keyword so the rest of the line still parses. Words that
      // are valid moves written together (like "F2L" = F2 L) are left alone.
      // the whole word starting here (letters, digits and _)
      const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      // only check at the start of a word, not halfway through one
      if (word && !/[A-Za-z0-9_]/.test(src[i - 1] || '')) {
        // w = the word as typed, low = the same word in lowercase
        const w = word[0], low = w.toLowerCase();
        // it has capitals, it is a keyword in lowercase, and it is not just moves written together
        if (w !== low && KEYWORDS.has(low) && !/^([URFDLBMES]w?\d*)+$/.test(w)) {
          // one helpful error message...
          error(`Keywords are lowercase. Did you mean ${low}?`, line, col);
          // ...but still treat it as the keyword, so the parser does not report a second error
          tokens.push({ kind: low, text: low, line, col });
          // skip past the word and carry on
          advance(w.length);
          continue;
        }
      }
      // Run the DFA from START. Longest match: remember the LAST place where the token could end.
      let s = 'START', j = i, kind = null, end = i;
      // read characters one at a time
      while (j < src.length) {
        // the next DFA state for this character
        const next = step(s, src[j]);
        // stuck: the token cannot get longer
        if (next === null) break;
        // move to the new state and to the next character
        s = next; j++;
        // this state can end a token: remember its kind and where it ends
        if (ACCEPT[s]) { kind = ACCEPT[s]; end = j; }
      }
      // remember where this token starts, for messages
      const l = line, c = col;
      // no token could be made from this character: report it
      if (kind === null) {
        // the bad character
        const ch = src[i];
        // give a friendlier message for the mistakes people make most often
        error(ch === '/' ? 'A single "/" is not allowed. Comments start with "//".'
          : ch === '{' || ch === '}' ? `"${ch}" is not used in Kubus. Group moves with ( ) and write commutators with [ ].`
          : `Unexpected character "${ch}".`, l, c);
        // skip the bad character and keep going, so we can find more mistakes
        advance(1);
        continue;
      }
      // the text of the token
      let text = src.slice(i, end);
      // lowercase words: decide if it is a keyword, a lowercase move or a name
      if (kind === 'IDENT') {
        // a keyword: the token kind is the keyword itself (e.g. 'apply')
        if (KEYWORDS.has(text)) kind = text;
        // a lowercase move like r, x or u2
        else if (LOWER_MOVE.test(text)) {
          kind = 'MOVE';
          // a ' right after it (r') belongs to the move
          if (isPrime(src[end] || '')) { end++; text += "'"; }
        }
      // a capital word that is not a move, like "Q"
      } else if (kind === 'BADUP') {
        error(`"${text}" is not a move. Moves are U D L R F B, M E S, wide moves like Rw or r, and rotations x y z.`, l, c);
        // still make a token, so the parser does not stumble on it
        kind = 'BADMOVE';
      }
      // store curly apostrophes as normal ones
      if (kind === 'MOVE') text = text.replace(/’/g, "'");
      // spaces and comments are not needed by the parser, so they are dropped here
      if (kind !== 'WS' && kind !== 'COMMENT') tokens.push({ kind, text, line: l, col: c });
      // move past this token
      advance(end - i);
    }
    // an EOF (end of file) token, so the parser always knows when the text is over
    tokens.push({ kind: 'EOF', text: '', line, col });
    return { tokens, diags };
  }

  // ---------------------------------------------------------------- parser
  // The parser is recursive descent over an LL(1) grammar: one function per
  // grammar rule and one token of lookahead. It checks the sentence pattern of
  // the program and builds a tree (the AST). If one line has an error, it skips
  // ahead to the next statement (panic-mode recovery).
  // A special error type, so we can tell our own parse errors apart from real crashes.
  class ParseError extends Error {}
  // the tokens that can start a statement (used to find a safe place to continue after an error)
  const STMT_START = ['let', 'apply', 'expect', 'reset'];
  // the tokens that can start an atom (a move, a name, ( or [)
  const ATOM_START = ['MOVE', 'IDENT', 'LPAREN', 'LBRACK', 'BADMOVE'];
  // Friendly words for token kinds, used in "Expected ..." messages.
  const DESCRIBE = {
    IDENT: 'a name', ASSIGN: '"="', RPAREN: '")"', RBRACK: '"]"', EOF: 'the end of the file'
  };

  // The parser. mode 'alg' parses only a list of moves (used by Check algorithms); otherwise a whole program.
  function parse(tokens, mode) {
    // p = the position of the current token
    let p = 0;
    // the parser's error messages
    const diags = [];
    // let lines that had an error, kept so their names still exist (see the 'let' case below)
    const brokenLets = [];
    // look at the current token without using it up (the "one token of lookahead" in LL(1))
    const peek = () => tokens[p];
    // how a token is shown in a message
    const shown = t => (t.kind === 'EOF' ? 'the end of the file' : `"${t.text}"`);
    // records an "Expected X, but found Y" error and jumps out to the error recovery in program()
    const fail = (expected, t = peek()) => {
      diags.push({ severity: 'error', stage: 'parser', line: t.line, col: t.col, message: `Expected ${expected}, but found ${shown(t)}.` });
      throw new ParseError();
    };
    // expect(kind): use up the current token if it is of this kind, otherwise it is an error
    const expect = kind => (peek().kind === kind ? tokens[p++] : fail(DESCRIBE[kind] || `"${kind}"`));
    // like fail(), but with our own message
    const failMsg = (message, t = peek()) => {
      diags.push({ severity: 'error', stage: 'parser', line: t.line, col: t.col, message });
      throw new ParseError();
    };
    // true if token b comes straight after token a, with no space between them
    const adjacent = (a, b) => b.line === a.line && b.col === a.col + a.text.length;
    // token kinds that look like part of a name
    const NAMEISH = ['IDENT', 'MOVE', 'BADMOVE'];

    // Grammar rule: Program -> Stmts. Reads statements until the end of the file.
    function program() {
      // the statements found so far
      const stmts = [];
      // keep going until the end of the file
      while (peek().kind !== 'EOF') {
        try {
          // read one statement
          stmts.push(statement());
        // panic-mode recovery: this statement had an error
        } catch (e) {
          // a real bug (not a parse error): let it crash so we notice
          if (!(e instanceof ParseError)) throw e;
          // keep any broken let, so later uses of its name are not reported as unknown too
          stmts.push(...brokenLets.splice(0));
          // skip at least one token so we never get stuck on the same one
          if (!STMT_START.includes(peek().kind) && peek().kind !== 'EOF') p++;   // never step past EOF
          // then skip ahead to the next let, apply, expect or reset
          while (!STMT_START.includes(peek().kind) && peek().kind !== 'EOF') p++;
        }
      }
      // the root of the syntax tree
      return { type: 'Program', stmts };
    }

    // Grammar rule: Stmt -> let IDENT = Alg | apply Alg | expect State | reset
    function statement() {
      // the first token decides which kind of statement this is (LL(1))
      const t = peek();
      switch (t.kind) {
        // let name = moves
        case 'let': {
          // use up "let"
          p++;
          // nt = the name token, after = the token after it
          const nt = peek(), after = tokens[p + 1];
          // "mySune" lexes as my + S + une: names cannot contain capitals.
          if (NAMEISH.includes(nt.kind) && after && NAMEISH.includes(after.kind) && adjacent(nt, after))
            failMsg('Names must use lowercase letters, digits or "_" (for example my_sune).', nt);
          // names like "r" or "x" are moves, so they cannot be names
          if (nt.kind === 'MOVE') failMsg(`"${nt.text}" is a move, so it cannot be used as a name.`, nt);
          // the name must come next
          const name = expect('IDENT');
          // If the body has a syntax error, keep the name so later uses of it
          // do not all report "unknown name" as well.
          const broken = { type: 'Let', name: name.text, nameTok: name, broken: true,
            alg: { type: 'Seq', items: [], line: t.line, col: t.col }, line: t.line, col: t.col };
          // the "=" and the body
          try {
            expect('ASSIGN');
            // a good let statement node
            return { type: 'Let', name: name.text, nameTok: name, alg: alg(), line: t.line, col: t.col };
          // the body had an error: keep the broken let, then pass the error on
          } catch (e) { brokenLets.push(broken); throw e; }
        }
        // apply moves: a node with the moves to run
        case 'apply': p++; return { type: 'Apply', alg: alg(), line: t.line, col: t.col };
        // reset: no body
        case 'reset': p++; return { type: 'Reset', line: t.line, col: t.col };
        // expect state
        case 'expect': {
          // use up "expect"
          p++;
          // the state token
          const s = peek();
          // a word that is not a known state: suggest the closest one (e.g. "sovled" -> solved)
          if (s.kind === 'IDENT') {
            // find the state with the smallest edit distance to what was typed
            const best = STATES.map(n => [n, levenshtein(n, s.text)]).sort((a, b) => a[1] - b[1])[0];
            // suggest it only if it is close (2 edits or fewer), otherwise list all states
            failMsg(`Unknown state "${s.text}".` + (best[1] <= 2 ? ` Did you mean ${best[0]}?` : ` States are: ${STATES.join(', ')}.`), s);
          }
          // nothing usable after expect
          if (!STATES.includes(s.kind)) fail(`a state after expect (${STATES.join(', ')})`);
          // use up the state
          p++;
          return { type: 'Expect', state: s.kind, line: t.line, col: t.col };
        }
      }
      // Nothing matched a statement start. The checks below give a helpful message for common mistakes.
      // Moves with no "apply" in front of them:
      if (t.kind === 'MOVE' || t.kind === 'LPAREN' || t.kind === 'LBRACK')
        fail('"apply" before these moves (or "let name =" to name them)');
      // a single word: a misspelled keyword ("aply"), or a name used without "apply"
      if (t.kind === 'IDENT') {
        const best = STMT_START.map(n => [n, levenshtein(n, t.text)]).sort((a, b) => a[1] - b[1])[0];
        if (best[1] <= 2) failMsg(`Unknown word "${t.text}". Did you mean ${best[0]}?`);
        failMsg(`Write "apply ${t.text}" to use a name.`);
      }
      // a state name where a statement should start (e.g. a second state on an expect line)
      if (STATES.includes(t.kind)) failMsg(`"${t.text}" must come right after "expect", with one state per line.`);
      // a stray "="
      if (t.kind === 'ASSIGN') failMsg('"=" is only used once, in "let name = moves".');
      // a number or ' with nothing before it
      if (t.kind === 'INT' || t.kind === 'PRIME')
        failMsg(`"${t.text}" must come after a move or a group, like R2, R' or (R U)2.`);
      // a closing bracket with no opening one
      if (t.kind === 'RPAREN' || t.kind === 'RBRACK')
        failMsg(`This "${t.text}" has no matching "${t.kind === 'RPAREN' ? '(' : '['}".`);
      // "," or ":" outside [ ]
      if (t.kind === 'COMMA' || t.kind === 'COLON')
        failMsg(`"${t.text}" is only used inside [A, B] or [A: B]. Separate moves with spaces.`);
      // none of the above: a general message
      return fail('a statement: "let", "apply", "expect" or "reset"');
    }

    // Grammar rule: Alg -> Term Alg | ε  (zero or more terms, one after another)
    function alg() {
      // remember where it starts, for messages
      const t = peek();
      // the parts of this sequence
      const items = [];
      // keep reading terms while the next token can start one
      while (ATOM_START.includes(peek().kind)) items.push(term());
      // a sequence node
      return { type: 'Seq', items, line: t.line, col: t.col };
    }

    // Grammar rule: Term -> Atom Suffix. A suffix is an optional repeat count and/or a '.
    function term() {
      // read the main part first
      let node = atom();
      // Suffix -> INT Prime | PRIME Count | ε, so (R U)2' and (R U)'2 both work
      // a number: wrap the atom in a Repeat node, e.g. (R U)3
      const repeat = () => {
        const n = tokens[p++];
        node = { type: 'Repeat', count: parseInt(n.text, 10), body: node, line: n.line, col: n.col };
      };
      // a ': wrap it in an Inverse node, e.g. (R U)' or sune'
      const invert = () => {
        const q = tokens[p++];
        node = { type: 'Inverse', body: node, line: q.line, col: q.col };
      };
      // number first, then an optional '
      if (peek().kind === 'INT') { repeat(); if (peek().kind === 'PRIME') invert(); }
      // ' first, then an optional number
      else if (peek().kind === 'PRIME') { invert(); if (peek().kind === 'INT') repeat(); }
      return node;
    }

    // Grammar rule: Atom -> MOVE | IDENT | ( Alg ) | [ Alg , Alg ] | [ Alg : Alg ]
    function atom() {
      const t = peek();
      // the next token decides which kind of atom this is
      switch (t.kind) {
        // a single move; Cube.parseMove works out its axis, layers and turns now
        case 'MOVE': p++; return { type: 'Move', text: t.text, move: Cube.parseMove(t.text), line: t.line, col: t.col };
        // a bad word like "Q": already reported by the lexer, kept as a placeholder
        case 'BADMOVE': p++; return { type: 'Bad', line: t.line, col: t.col };
        // a name defined with let (checked later by the checker)
        case 'IDENT': p++; return { type: 'Ref', name: t.text, line: t.line, col: t.col };
        // ( ... ) a group
        case 'LPAREN': {
          // use up "("
          p++;
          // the moves inside
          const body = alg();
          // "," or ":" only make sense inside [ ], so give a clear message
          if (peek().kind === 'COMMA' || peek().kind === 'COLON')
            failMsg(`"${peek().text}" only works inside [ ]. Write [A, B] for a commutator or [A: B] for a conjugate.`);
          // there must be a ")" to close it
          if (peek().kind !== 'RPAREN') fail(`")" to close the "(" on line ${t.line}`);
          // use up ")"
          p++;
          return { type: 'Group', body, line: t.line, col: t.col };
        }
        // [A, B] commutator or [A: B] conjugate
        case 'LBRACK': {
          // use up "["
          p++;
          // the A part
          const a = alg();
          // the separator decides which one it is
          const sep = peek();
          if (sep.kind !== 'COMMA' && sep.kind !== 'COLON') fail('"," for a commutator [A, B] or ":" for a conjugate [A: B]');
          // use up "," or ":"
          p++;
          // the B part
          const b = alg();
          // there must be a "]" to close it
          if (peek().kind !== 'RBRACK') fail(`"]" to close the "[" on line ${t.line}`);
          // use up "]"
          p++;
          // "," makes a commutator, ":" a conjugate
          return { type: sep.kind === 'COMMA' ? 'Comm' : 'Conj', a, b, line: t.line, col: t.col };
        }
      }
      // anything else cannot start an atom
      return fail('a move, a name, "(" or "["');
    }

    // 'alg' mode: the input is only moves (one line of the Check algorithms tab), no statements
    if (mode === 'alg') {
      let node = null;
      try {
        // read the moves
        node = alg();
        // anything left over is an error
        if (peek().kind !== 'EOF') fail('a move, "(" or "["');
      // on a parse error, return no tree (the error is in diags)
      } catch (e) { if (!(e instanceof ParseError)) throw e; node = null; }
      return { alg: node, diags };
    }
    // normal mode: parse the whole program
    return { ast: program(), diags };
  }

  // ---------------------------------------------------------------- expander (IR)
  // Turns an algorithm tree into a flat list of moves { axis, mask, q, line, col }.
  // lets = the names defined so far, with their moves already expanded
  function expand(node, lets) {
    // one case for each kind of tree node
    switch (node.type) {
      // a sequence: expand every part and join them
      case 'Seq': return node.items.flatMap(n => expand(n, lets));
      // a single move (a move with 0 turns, like R4, is dropped). line and col are kept for messages.
      case 'Move': return node.move && node.move.q ? [{ ...node.move, line: node.line, col: node.col }] : [];
      // a bad move gives no moves
      case 'Bad': return [];
      // a name: use the moves stored when it was defined (unknown names give nothing; the checker reports them)
      case 'Ref': { const d = lets.get(node.name); return d ? d.moves : []; }
      // brackets only group: just expand what is inside
      case 'Group': return expand(node.body, lets);
      // backwards: expand, then reverse the list and undo each move
      case 'Inverse': return inverse(expand(node.body, lets));
      // repeat the body "count" times
      case 'Repeat': {
        const once = expand(node.body, lets), out = [];
        // safety net: never build a repeat bigger than MAX_MOVES
        if (once.length * Math.min(node.count, MAX_REPEAT) > MAX_MOVES) return [];   // reported by the checker
        // copy the moves count times
        for (let k = 0; k < Math.min(node.count, MAX_REPEAT); k++) out.push(...once);
        return out;
      }
      // commutator [A, B] = A B A' B'
      case 'Comm': { const a = expand(node.a, lets), b = expand(node.b, lets); return [...a, ...b, ...inverse(a), ...inverse(b)]; }
      // conjugate [A: B] = A B A'
      case 'Conj': { const a = expand(node.a, lets), b = expand(node.b, lets); return [...a, ...b, ...inverse(a)]; }
    }
    // unknown node type: no moves
    return [];
  }
  // The inverse of a list of moves: reverse the order and undo each move (R U becomes U' R').
  const inverse = moves => moves.slice().reverse().map(m => ({ ...m, q: (4 - m.q) % 4 }));

  // The exact number of moves a tree will expand to, worked out WITHOUT
  // expanding it (one walk over the tree). The checker uses this to reject a
  // line that is too big before any memory is used. Without it, a few nested
  // commutators like [[[a, a], [a, a]], ...] grow 4 times per level and can
  // freeze the page.
  function sizeOf(node, lets) {
    // one case for each kind of tree node, matching expand() above
    switch (node.type) {
      // a sequence: add the sizes of the parts
      case 'Seq': return node.items.reduce((n, x) => n + sizeOf(x, lets), 0);
      // one move (or zero if it does nothing)
      case 'Move': return node.move && node.move.q ? 1 : 0;
      // a name: its size was saved when it was defined
      case 'Ref': { const d = lets.get(node.name); return d ? d.size : 0; }
      // brackets and inverse do not change the size
      case 'Group': case 'Inverse': return sizeOf(node.body, lets);
      // repeat: size times count
      case 'Repeat': return Math.min(node.count, MAX_REPEAT) * sizeOf(node.body, lets);
      // A B A' B' is twice the size of A plus B
      case 'Comm': return 2 * (sizeOf(node.a, lets) + sizeOf(node.b, lets));
      // A B A' is twice A plus B
      case 'Conj': return 2 * sizeOf(node.a, lets) + sizeOf(node.b, lets);
    }
    return 0;
  }
  // Prints a number with commas, e.g. 256000 -> "256,000", for error messages.
  const bigNumber = n => (n > 1e9 ? 'over a billion' : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','));

  // ---------------------------------------------------------------- optimizer
  // Peephole optimizer. This step removes moves that cancel or repeat. It puts moves on a stack
  // and combines turns about the same axis. For example, R L R' becomes L.
  // Quarter turns add up and cancel when they reach 0.
  // moves = the flat list from the expander. Returns the shorter list and how many were merged or cancelled.
  function optimize(moves) {
    // the output stack
    const out = [];
    // counters, shown to the user in the Step by step tab
    let merged = 0, cancelled = 0;
    // handle each move in order
    for (const m of moves) {
      // look back through the stack for a move on the same axis and the same layers
      let k = out.length - 1, hit = -1;
      // moves on the same axis (like R and L) do not affect each other, so we can look past them
      while (k >= 0 && out[k].axis === m.axis) {
        // found a move on the same layers: these two can be combined
        if (out[k].mask === m.mask) { hit = k; break; }
        k--;
      // nothing to combine with: just add the move
      }
      if (hit < 0) { out.push({ ...m }); continue; }
      // add the quarter turns together (R + R = R2, R + R' = 0)
      const q = (out[hit].q + m.q) % 4;
      // 0 turns: both moves cancel and are removed; otherwise replace the old move with the combined one
      if (q === 0) { out.splice(hit, 1); cancelled++; } else { out[hit] = { ...out[hit], q }; merged++; }
    }
    // the optimized moves and the counts
    return { moves: out, merged, cancelled };
  }

  // Move-count metrics used by speedcubers.
  // Counts moves in three common ways. Whole-cube rotations (x, y, z) are free in all of them.
  function metrics(moves) {
    // leave out whole-cube rotations
    const turns = moves.filter(m => m.mask !== 7);
    // a middle slice turn (M, E, S) is two face turns in HTM and QTM
    const slices = m => m.mask === 2;
    return {
      htm: turns.reduce((n, m) => n + (slices(m) ? 2 : 1), 0),   // half turn metric: slices count as 2
      // quarter turn metric: a half turn counts as 2
      qtm: turns.reduce((n, m) => n + (slices(m) ? 2 : 1) * (m.q === 2 ? 2 : 1), 0),
      stm: turns.length                                          // slice turn metric
    };
  }
  // Turns a list of moves back into text, e.g. "R U R' U'".
  const toText = moves => moves.map(Cube.moveName).join(' ');

  // ---------------------------------------------------------------- checker
  // Levenshtein (edit) distance: the number of single-letter changes to turn a into b.
  // Used for "Did you mean ...?" suggestions.
  function levenshtein(a, b) {
    // d[i][j] = distance between the first i letters of a and the first j letters of b
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    // from an empty a to the first j letters of b takes j inserts
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++)
        // the cheapest of: delete a letter, insert a letter, or change a letter (free if they already match)
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    // the distance between the full words
    return d[a.length][b.length];
  }

  // The checker (semantic analysis): finds mistakes the grammar cannot see,
  // like unknown names, names used before they are defined, and lines that are too big.
  function check(program) {
    // the checker's messages (errors and warnings)
    const diags = [];
    // the symbol table: name -> what it means (its moves, its size, where it was defined, if it was used)
    const lets = new Map();
    // adds a checker message
    const report = (severity, at, message) => diags.push({ severity, stage: 'checker', line: at.line, col: at.col, message });

    // Walks the tree of one let or apply line. ctx holds information about the line being checked.
    const visit = (node, ctx) => {
      switch (node.type) {
        // a sequence: check every part, then look for moves next to each other that could be combined
        case 'Seq': {
          node.items.forEach(n => visit(n, ctx));
          lintAdjacent(node.items);
          return;
        }
        // a name being used
        case 'Ref': {
          // a name inside its own definition would expand forever
          if (node.name === ctx.defining) { report('error', node, `${node.name} cannot use itself: that would repeat forever.`); return; }
          // look the name up in the symbol table
          const d = lets.get(node.name);
          // found: mark it as used (for the "never used" warning)
          if (d) { d.used = true; return; }
          // defined further down: say where, instead of "unknown name"
          if (later.has(node.name)) {
            report('error', node, `${node.name} is defined later, on line ${later.get(node.name)}. Move its "let" above this line.`);
            // so its let does not also get a "never used" warning
            usedEarly.add(node.name);
            return;
          }
          const rep = /^(.*?)(\d+)$/.exec(node.name);   // "sexy6" -> did they mean (sexy)6?
          // "sexy6" is not a name, but "sexy" is: they probably meant (sexy)6
          if (rep && lets.has(rep[1])) {
            report('error', node, `Unknown name ${node.name}. To repeat ${rep[1]}, write (${rep[1]})${rep[2]}.`);
            // count sexy as used, so it does not also get a "never used" warning
            lets.get(rep[1]).used = true;
            return;
          }
          // find the closest known name for a "Did you mean" suggestion
          const best = [...lets.keys()].map(n => [n, levenshtein(n, node.name)]).sort((a, b) => a[1] - b[1])[0];
          report('error', node, `Unknown name ${node.name}.` + (best && best[1] <= 2 ? ` Did you mean ${best[0]}?` : ' Define it first with "let".'));
          return;
        }
        // a single move: check for unusual numbers like R3 or R22
        case 'Move': {
          // the number in the move, if any
          const num = (/\d+/.exec(node.text) || [''])[0];
          // only 2 is normal. Others are allowed but get a warning.
          if (num && num !== '2' && node.move)
            // a number that is a multiple of 4 does nothing; any other one probably has a typo
            report('warning', node, node.move.q === 0
              ? `${node.text} does nothing. Moves take ', 2 or 2'.`
              : `${node.text} is unusual. Did you mean ${Cube.moveName(node.move)}?`);
          return;
        }
        // ( ) with nothing inside
        case 'Group':
          if (!node.body.items.length) report('warning', node, 'Empty brackets do nothing.');
          visit(node.body, ctx);
          return;
        // a ' after something
        case 'Inverse': {
          const b = node.body;
          // R'' is the same as R: probably a typo
          if (b.type === 'Move' && b.move && b.text.endsWith("'"))
            report('warning', node, `${b.text}' is the same as ${b.move.q ? Cube.moveName({ ...b.move, q: (4 - b.move.q) % 4 }) : 'no move'}.`);
          visit(b, ctx);
          return;
        }
        // a repeat: check the count and the size
        case 'Repeat':
          // 0 times: the group does nothing
          if (node.count === 0) report('warning', node, 'Repeating 0 times does nothing.');
          // more repeats than allowed
          if (node.count > MAX_REPEAT) report('error', node, `At most ${MAX_REPEAT} repeats are allowed.`);
          // the size is worked out WITHOUT expanding it, so even huge repeats are rejected quickly
          else if (sizeOf(node.body, lets) * node.count > MAX_MOVES) {
            report('error', node, `This repeat makes more than ${MAX_MOVES} moves. Use fewer repeats.`);
            // remember it was too big, so sizeCheck below does not report the same line again
            ctx.tooBig = true;
          } else if (node.count > 1) {
            // (sexy)7 is the same as (sexy)1, because the sexy move has order 6
            const ord = order(expand(node.body, lets));
            // only warn when the count goes past the order; (sexy)6 on purpose is fine
            if (ord > 1 && node.count > ord) {
              const left = node.count % ord;
              report('warning', node, left === 0
                ? `These moves repeat every ${ord} times, so ${node.count} repeats bring the cube back to where it started and do nothing.`
                : `These moves repeat every ${ord} times, so ${node.count} repeats are the same as ${left}. Write ${left === 1 ? 'it without the repeat' : left} instead.`);
            }
          }
          visit(node.body, ctx);
          return;
        // commutator or conjugate: check both sides
        case 'Comm': case 'Conj':
          visit(node.a, ctx); visit(node.b, ctx);
          // an empty side does nothing useful
          if (!node.a.items.length || !node.b.items.length)
            report('warning', node, `One side of this ${node.type === 'Comm' ? 'commutator' : 'conjugate'} is empty, so it does nothing useful.`);
          return;
      }
    };

    // Lint: moves written next to each other on the same axis and layers
    // (R R R, U U2, R R') are reported once per run.
    // items = the parts of one sequence
    function lintAdjacent(items) {
      // i = start of the current run
      let i = 0;
      while (i < items.length) {
        // the first move of the run
        const a = items[i];
        // j = one past the end of the run
        let j = i + 1;
        // grow the run while the next item is a move on the same axis and the same layers
        if (a.type === 'Move' && a.move) {
          while (j < items.length && items[j].type === 'Move' && items[j].move &&
                 items[j].move.axis === a.move.axis && items[j].move.mask === a.move.mask) j++;
        }
        // a run of 2 or more moves on the same layers
        if (j - i > 1) {
          // the moves in the run
          const run = items.slice(i, j);
          // their total turns: 0 means they cancel, anything else is one move
          const q = run.reduce((n, m) => n + m.move.q, 0) % 4;
          // how the user wrote them, for the message
          const written = run.map(m => m.text).join(' ');
          report('warning', run[1], q === 0
            ? `${written} cancel out. You can delete them.`
            : `${written} can be written as ${Cube.moveName({ ...a.move, q })}.`);
        }
        // move on to the next run
        i = j;
      }
    }

    // A whole let or apply line may not expand to more than MAX_MOVES moves.
    // A line that is too big gets one error and is never expanded, so the
    // output is at most MAX_MOVES moves per line: linear in the program length.
    // Checks the size of one whole statement. Returns true if it is small enough to expand.
    const sizeCheck = (s, ctx) => {
      // worked out from the tree, without expanding
      const n = sizeOf(s.alg, lets);
      // small enough
      if (n <= MAX_MOVES) return true;
      // report it, unless a repeat inside already reported this line
      if (!ctx.tooBig) report('error', s.type === 'Let' ? s.nameTok : s,
        `This line would expand to ${bigNumber(n)} moves. The limit is ${bigNumber(MAX_MOVES)} per line.`);
      return false;
    };

    // Names defined further down, so using one too early gets a clear message.
    const later = new Map(), usedEarly = new Set();
    for (const s of program.stmts) if (s.type === 'Let' && !later.has(s.name)) later.set(s.name, s.line);

    // Newlines do not end a statement, so "apply R" followed by "U" on the next
    // line is one statement. Point it out once, in case a keyword was forgotten.
    const continued = s => {
      const next = s.alg.items.find(it => it.line !== s.line);
      if (next) report('info', next, `This line continues the ${s.type === 'Let' ? `let ${s.name}` : 'apply'} on line ${s.line}. Start it with "apply" if you meant a new statement.`);
    };

    // Go through the statements in order, so a name must be defined before it is used.
    for (const s of program.stmts) {
      // from here on this name is defined, not "later"
      if (s.type === 'Let') later.delete(s.name);
      // a let with a syntax error: keep the name (with no moves) so later uses are not "unknown"
      if (s.type === 'Let' && s.broken) {
        if (!lets.has(s.name)) lets.set(s.name, { line: s.line, nameTok: s.nameTok, used: true, moves: [], size: 0, node: s });
        continue;
      }
      // a good let statement
      if (s.type === 'Let') {
        // the same name defined twice
        if (lets.has(s.name)) { report('error', s.nameTok, `${s.name} is already defined on line ${lets.get(s.name).line}.`); continue; }
        // defining: the name being defined, so "let a = a R" is caught
        const ctx = { defining: s.name };
        // check the body
        visit(s.alg, ctx);
        // expand it once now, so every later use can just copy the moves (if it is not too big)
        const moves = sizeCheck(s, ctx) ? expand(s.alg, lets) : [];
        // add it to the symbol table
        lets.set(s.name, { line: s.line, nameTok: s.nameTok, used: usedEarly.has(s.name), moves, size: moves.length, node: s });
        // a body spread over several lines
        continued(s);
        // a name whose moves bring the cube back to where it started
        if (moves.length && order(moves) === 1)
          report('info', s.nameTok, `${s.name} brings the cube back to where it started, so applying it changes nothing.`);
      // an apply statement
      } else if (s.type === 'Apply') {
        // a fresh context for this line
        const ctx = {};
        // check its moves
        visit(s.alg, ctx);
        // mark it too big, so the evaluator will not expand it
        if (!sizeCheck(s, ctx)) s.tooBig = true;
        // moves spread over several lines
        continued(s);
        // "apply" with nothing after it
        if (!s.alg.items.length) report('warning', s, '"apply" with no moves does nothing.');
      }
    }
    // After all statements: warn about names that were never used.
    for (const [name, d] of lets) if (!d.used) report('warning', d.nameTok, `${name} is defined but never used.`);
    // the messages, plus the symbol table for the next stages
    return { diags, lets };
  }

  // ---------------------------------------------------------------- order
  // The order of a move sequence: how many times it must be repeated before
  // the cube is back where it started. Follow each sticker location around
  // its cycle; the order is the LCM of the cycle lengths (sexy move = 6,
  // sune = 6, R U = 105).
  function order(moves) {
    // no moves: already back where it started
    if (!moves.length) return 1;
    // where[i] = which starting location ends up at location i
    const where = Cube.applyAll(Uint8Array.from({ length: 54 }, (_, i) => i), moves);
    // locations already counted in a cycle
    const seen = new Uint8Array(54);
    const gcd = (a, b) => (b ? gcd(b, a % b) : a);
    let n = 1;
    for (let i = 0; i < 54; i++) {
      if (seen[i]) continue;
      // walk this cycle and count its length
      let len = 0;
      for (let j = i; !seen[j]; j = where[j]) { seen[j] = 1; len++; }
      // n = LCM(n, len)
      n = n / gcd(n, len) * len;
    }
    return n;
  }

  // ---------------------------------------------------------------- evaluate
  // Runs the program on the cube model: every apply is expanded, optimized and
  // played; every expect is checked. This is how Kubus verifies algorithms.
  // program = the syntax tree, lets = the symbol table, diagsSoFar = the errors from earlier stages
  // a solved cube, to compare with
  const SOLVED = Cube.solved();
  function evaluate(program, lets, diagsSoFar) {
    // diags = messages; timeline = what happens line by line (for playback); applies = moves of each apply line
    const diags = [], timeline = [], applies = [];
    // every program starts from a solved cube
    let state = Cube.solved();
    // the lines that already have errors
    const brokenLines = new Set(diagsSoFar.filter(d => d.severity === 'error').map(d => d.line));
    // only names defined above the current line, so a name used too early does not run
    const seen = new Map();
    // run each statement in order
    for (const s of program.stmts) {
      if (s.type === 'Let' && lets.has(s.name) && lets.get(s.name).node === s) seen.set(s.name, lets.get(s.name));
      // apply: expand, optimize, then turn the cube
      if (s.type === 'Apply') {
        // raw = the expanded moves (none if the line was too big)
        const raw = s.tooBig ? [] : expand(s.alg, seen);
        // opt = the moves after the optimizer
        const opt = optimize(raw);
        // save both, so the page can show "before and after"
        applies.push({ line: s.line, raw, opt: opt.moves, merged: opt.merged, cancelled: opt.cancelled });
        // for the Play button
        timeline.push({ type: 'apply', line: s.line, raw, opt: opt.moves });
        // turn the cube
        state = Cube.applyAll(state, opt.moves);
        // everything cancelled: tell the user this line does nothing
        if (raw.length && !opt.moves.length)
          diags.push({ severity: 'info', stage: 'optimizer', line: s.line, col: s.col, message: `All ${raw.length} moves cancel out, so this line does nothing.` });
      // reset: back to a solved cube
      } else if (s.type === 'Reset') {
        // nothing to reset: tell the user
        if (state.every((v, i) => v === SOLVED[i]))
          diags.push({ severity: 'info', stage: 'checker', line: s.line, col: s.col, message: 'The cube is already solved here, so reset does nothing.' });
        state = Cube.solved();
        timeline.push({ type: 'reset', line: s.line });
      // expect: test the cube with one of the checks from cube.js
      } else if (s.type === 'Expect') {
        // c = the check, wrong = how many stickers are wrong (0 = pass)
        const c = Cube.CHECKS[s.state], wrong = c.test(state);
        const pass = wrong === 0;
        // saved for playback, even if there are errors
        timeline.push({ type: 'expect', line: s.line, state: s.state, pass });
        if (brokenLines.size) continue;   // results are meaningless while there are errors
        // a message for both a pass and a failure. For "eo" we count flipped edges instead of stickers.
        diags.push(pass
          ? { severity: 'pass', stage: 'checker', line: s.line, col: s.col, message: `expect ${s.state} holds: ${c.label}.` }
          : { severity: 'error', stage: 'checker', line: s.line, col: s.col, message: s.state === 'eo'
            ? `expect eo failed: ${wrong / 2} ${wrong === 2 ? 'edge is' : 'edges are'} flipped the wrong way (${c.label}).`
            : `expect ${s.state} failed: ${wrong} ${wrong === 1 ? 'sticker is' : 'stickers are'} not ${s.state === 'solved' ? (wrong === 1 ? 'on its face' : 'on their face') : (wrong === 1 ? 'where it should be' : 'where they should be')} (${c.label}).` });
      }
    }
    // the messages, the playback timeline, the moves of each apply, and the final cube
    return { diags, timeline, applies, state };
  }

  // ---------------------------------------------------------------- compile
  // compile() runs every stage in order. This is the one function the page calls on every key press.
  function compile(source) {
    // start the timer
    const t0 = now();
    // stage 1: text -> tokens
    const lexed = lex(source);
    // stage 2: tokens -> syntax tree
    const parsed = parse(lexed.tokens);
    // stage 3: check for mistakes and build the symbol table
    const checked = check(parsed.ast);
    // all the messages so far
    const early = [...lexed.diags, ...parsed.diags, ...checked.diags];
    // stage 4 and 5: expand, optimize and run on the cube
    const ran = evaluate(parsed.ast, checked.lets, early);
    // used to sort messages from the same spot by stage
    const order = { lexer: 0, parser: 1, checker: 2, optimizer: 3 };
    // sort all messages by line, then column, then stage
    const diagnostics = [...early, ...ran.diags].sort((a, b) => a.line - b.line || a.col - b.col || order[a.stage] - order[b.stage]);
    // total moves before the optimizer...
    const raw = ran.applies.reduce((n, a) => n + a.raw.length, 0);
    // ...and after it
    const opt = ran.applies.reduce((n, a) => n + a.opt.length, 0);
    // everything the page needs to show the result
    return {
      // leave out the EOF token
      tokens: lexed.tokens.slice(0, -1),
      ast: parsed.ast,
      lets: checked.lets,
      diagnostics,
      timeline: ran.timeline,
      applies: ran.applies,
      finalState: ran.state,
      // numbers for the summary at the top of the page
      counts: {
        lexer: lexed.diags.length, parser: parsed.diags.length,
        errors: diagnostics.filter(d => d.severity === 'error').length,
        warnings: diagnostics.filter(d => d.severity === 'warning').length,
        rawMoves: raw, optMoves: opt
      },
      // how long the whole compile took
      ms: now() - t0
    };
  }
  // a millisecond clock that works in the browser and in Node
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  // ---------------------------------------------------------------- algorithm checking (dataset)
  // Each line: name | class | algorithm, where class is PLL, OLL, ZBLL, COLL or ID.
  // PLL:  keeps the first two layers and the top colour, and is not a no-op.
  // OLL:  keeps the first two layers and changes the top colour (otherwise it is a PLL).
  // ZBLL, COLL: keep the first two layers and every edge oriented, and are not no-ops.
  // ID:   returns the cube to solved.
  // Before checking, a cube left turned (x, y, z) is turned back, and a note says so.
  // Compiles one algorithm (just moves, no statements) and runs it on a solved cube.
  function compileAlg(text) {
    // the same lexer as for full programs
    const lexed = lex(text);
    // parse in 'alg' mode
    const parser = parse(lexed.tokens, 'alg');
    const node = parser.alg;
    // lexer and parser errors
    const errors = [...lexed.diags, ...parser.diags];
    // it does not compile: return the first error
    if (!node || errors.length) return { error: errors.length ? errors[0].message : 'Could not parse this algorithm.' };
    // names are not allowed here (there is no let in this tab), so look for any
    const refs = [];
    // walk the tree and collect every name
    (function walk(n) {
      if (!n) return;
      if (n.type === 'Ref') refs.push(n.name);
      // look inside sequences...
      ['items'].forEach(k => n[k] && n[k].forEach(walk));
      // ...and inside groups, inverses, repeats, commutators and conjugates
      ['body', 'a', 'b'].forEach(k => n[k] && walk(n[k]));
    })(node);
    if (refs.length) return { error: `Names like ${refs[0]} cannot be used here: write the moves out.` };
    // the same size check as in the checker
    if (sizeOf(node, new Map()) > MAX_MOVES) return { error: `This algorithm would expand to more than ${bigNumber(MAX_MOVES)} moves.` };
    // expand with an empty symbol table
    const raw = expand(node, new Map());
    // optimize
    const opt = optimize(raw).moves;
    // the moves, and the cube after running them from solved
    return { raw, opt, state: Cube.applyAll(Cube.solved(), opt) };
  }

  // The "Check algorithms" tab: checks each line against what its class promises.
  function checkAlgs(text) {
    // one result row per line
    const rows = [];
    // each line of the text box
    text.split('\n').forEach((line, i) => {
      // remove // comments and spaces at both ends
      const clean = line.replace(/\/\/.*$/, '').trim();
      // skip empty lines
      if (!clean) return;
      // split "name | class | moves" into 3 parts
      const parts = clean.split('|').map(s => s.trim());
      // not 3 parts: explain the format
      if (parts.length !== 3) { rows.push({ line: i + 1, name: clean.slice(0, 24), ok: false, reason: 'Write each line as: name | PLL, OLL, ZBLL, COLL or ID | moves' }); return; }
      const [name, cls, algText] = parts;
      // the class in capitals (pll -> PLL)
      const kind = cls.toUpperCase();
      // compile the moves
      const c = compileAlg(algText);
      // it does not compile: show the error
      if (c.error) { rows.push({ line: i + 1, name, cls: kind, ok: false, reason: c.error }); return; }
      // if the algorithm leaves the whole cube turned, turn it back before checking
      const norm = Cube.normalize(c.state), s = norm.state;
      // a note telling the user which rotation to add
      const turned = norm.rotation ? ` Note: it ends with the whole cube turned, so add ${norm.rotation} at the end to hold it the usual way.` : '';
      // run the checks we need. Each gives the number of wrong stickers (0 = pass).
      const solved = Cube.CHECKS.solved.test(s), f2l = Cube.CHECKS.f2l.test(s), oll = Cube.CHECKS.oll.test(s), eo = Cube.CHECKS.eo.test(s);
      // two messages used by several classes
      const breaks = `Breaks the first two layers: ${f2l} stickers out of place.`, noop = 'Does nothing: the cube stays solved.';
      // ok = pass or fail, reason = the explanation shown to the user
      let ok, reason;
      // ID: the cube must end solved
      if (kind === 'ID') { ok = solved === 0; reason = ok ? 'Returns to solved.' : `Does not return to solved: ${solved} stickers out of place.`; }
      // OLL: keep the first two layers, and must change the top (otherwise it is really a PLL)
      else if (kind === 'OLL') { ok = f2l === 0 && oll > 0; reason = f2l ? breaks : solved === 0 ? noop : oll === 0 ? 'Keeps the top colour, so it is a PLL, not an OLL.' : 'Keeps the first two layers and changes the top.'; }
      // PLL: keep the first two layers and the top colour, and must do something
      else if (kind === 'PLL') { ok = oll === 0 && solved > 0; reason = f2l ? breaks : oll ? `Twists the top layer: ${oll} top stickers change colour.` : solved === 0 ? noop : 'Keeps the first two layers and the top colour.'; }
      // ZBLL and COLL: keep the first two layers and every edge oriented, and must do something
      else if (kind === 'ZBLL' || kind === 'COLL') { ok = f2l === 0 && eo === 0 && solved > 0; reason = f2l ? breaks : eo ? `Flips ${eo / 2} edges, but a ${kind} algorithm must keep every edge oriented.` : solved === 0 ? noop : 'Keeps the first two layers and every edge oriented.'; }
      // any other class name
      else { ok = false; reason = `Unknown class "${cls}". Use PLL, OLL, ZBLL, COLL or ID.`; }
      // move counts for the table
      const m = metrics(c.opt);
      // save the result row
      rows.push({ line: i + 1, name, cls: kind, ok, reason: reason + turned, turned: norm.rotation || '', htm: m.htm, stm: m.stm, written: c.raw.length });
    });
    return rows;
  }

  // Random-move scrambles for the speed test: no two moves in a row on the same axis.
  // len = how many moves, rnd = the random number function to use
  function randomScramble(len, rnd) {
    // which axis each face turns around
    const faces = ['U', 'D', 'R', 'L', 'F', 'B'], axisOf = { U: 1, D: 1, R: 0, L: 0, F: 2, B: 2 };
    // the scramble being built
    const out = [];
    // the axis of the last move
    let last = -1;
    // keep adding moves until it is long enough
    while (out.length < len) {
      // pick a random face
      const f = faces[Math.floor(rnd() * 6)];
      // same axis as the last move: try again (R L R would be wasteful)
      if (axisOf[f] === last) continue;
      last = axisOf[f];
      // add the move with a random suffix: none, 2 or '
      out.push(f + ['', '2', "'"][Math.floor(rnd() * 3)]);
    }
    // e.g. "R U2 F' D ..."
    return out.join(' ');
  }

  // Times the whole compiler on programs of growing size, to show it stays linear (O(n)).
  function speedTest(sizes) {
    // fixed seed, so every run uses the same scrambles
    let seed = 12345;
    // 32-bit LCG; Math.imul keeps the multiply exact (a plain * loses precision above 2^53).
    const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
    // one test for each size
    return sizes.map(n => {
      // n apply lines with a 20-move scramble each
      const algs = Array.from({ length: n }, () => `apply ${randomScramble(20, rnd)}`);
      const src = algs.join('\n');
      // start the timer
      const t0 = now();
      // run every stage
      const r = compile(src);
      // stop the timer
      const ms = now() - t0;
      // the numbers shown in the speed test table
      return { scrambles: n, tokens: r.tokens.length, moves: r.counts.rawMoves, ms, perSecond: Math.round((n / ms) * 1000) };
    });
  }

  // ---------------------------------------------------------------- grammar
  // The grammar of Kubus in BNF form. The page shows it in the Grammar tab, and analyseGrammar()
  // below checks that it is LL(1). ε means "nothing" (the rule may be empty).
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

  // Works out the FIRST and FOLLOW sets and the LL(1) parse table, and finds any conflicts.
  // This proves the grammar can be parsed with one token of lookahead.
  function analyseGrammar() {
    // rules = each non-terminal's alternatives, order = the non-terminals in the order written
    const rules = {}, order = [];
    // read each BNF line
    for (const line of BNF) {
      // the left side ends at " -> "
      const cut = line.indexOf(' -> ');
      // the non-terminal on the left
      const lhs = line.slice(0, cut);
      order.push(lhs);
      // split the right side into alternatives (|), and each alternative into symbols
      rules[lhs] = line.slice(cut + 4).split(' | ').map(a => a.split(' '));
    }
    // NT = the set of non-terminals; EPS = the empty-string symbol
    const NT = new Set(order), EPS = 'ε';
    // first[A] = tokens that can start A; follow[A] = tokens that can come right after A
    const first = {}, follow = {};
    // start with empty sets
    order.forEach(A => { first[A] = new Set(); follow[A] = new Set(); });
    // $ = end of input, which comes after the whole program
    follow.Program.add('$');
    // FIRST of a list of symbols, e.g. FIRST(Atom Suffix)
    const firstSeq = seq => {
      const out = new Set();
      // go along the symbols
      for (const X of seq) {
        // an empty rule
        if (X === EPS) { out.add(EPS); return out; }
        // a terminal's FIRST set is just itself
        const f = NT.has(X) ? first[X] : new Set([X]);
        // add everything except ε
        f.forEach(t => t !== EPS && out.add(t));
        // this symbol cannot be empty, so later symbols do not matter
        if (!f.has(EPS)) return out;
      }
      // every symbol could be empty, so the whole list can be empty
      out.add(EPS);
      return out;
    };
    // FIRST sets: keep adding until nothing changes (a fixed-point loop)
    let changed = true, passes = 0;
    // repeat while something changed in the last pass
    while (changed) {
      changed = false; passes++;
      // for each rule A -> alt, FIRST(alt) goes into FIRST(A)
      for (const A of order) for (const alt of rules[A]) {
        const before = first[A].size;
        firstSeq(alt).forEach(t => first[A].add(t));
        if (first[A].size !== before) changed = true;
      }
    }
    // FOLLOW sets: also a fixed-point loop
    changed = true;
    while (changed) {
      changed = false;
      // for each non-terminal X inside a rule A -> ... X rest
      for (const A of order) for (const alt of rules[A]) alt.forEach((X, i) => {
        // terminals have no FOLLOW set
        if (!NT.has(X)) return;
        // what can come after X in this rule
        const f = i + 1 < alt.length ? firstSeq(alt.slice(i + 1)) : new Set([EPS]);
        const before = follow[X].size;
        // FIRST(rest) goes into FOLLOW(X)
        f.forEach(t => t !== EPS && follow[X].add(t));
        // if rest can be empty, whatever follows A can also follow X
        if (f.has(EPS)) follow[A].forEach(t => follow[X].add(t));
        if (follow[X].size !== before) changed = true;
      });
    }
    // The parse table: for (non-terminal, next token), which alternative to use. Two entries in one cell = conflict.
    const table = new Map(), conflicts = [];
    for (const A of order) for (const alt of rules[A]) {
      // FIRST of this alternative
      const f = firstSeq(alt);
      // the tokens that choose this alternative
      const look = new Set([...f].filter(t => t !== EPS));
      // if it can be empty, the tokens in FOLLOW(A) choose it too
      if (f.has(EPS)) follow[A].forEach(t => look.add(t));
      // put it in the table
      look.forEach(a => {
        const k = A + ' ' + a;
        // the cell is already full: the grammar is not LL(1) here
        if (table.has(k)) conflicts.push({ nonterminal: A, token: a });
        table.set(k, alt.join(' '));
      });
    }
    // everything the Grammar tab shows
    return { bnf: BNF, order, first, follow, entries: table.size, conflicts, passes };
  }

  // Everything other files can use: app.js, tests.js and the tools. The grammar is analysed once, here.
  root.Kubus = { compile, lex, parse, expand, optimize, order, metrics, toText, checkAlgs, speedTest, randomScramble, STATES, grammar: analyseGrammar() };
  // in Node, also export it with require()
  if (typeof module !== 'undefined') module.exports = root.Kubus;
// run the function right away, passing window (browser) or globalThis (Node)
})(typeof window !== 'undefined' ? window : globalThis);
